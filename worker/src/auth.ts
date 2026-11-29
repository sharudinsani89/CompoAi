import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { timingSafeEqual, verifyPassword } from "./password";
import type { AppEnv, Env } from "./types";

export const SESSION_COOKIE = "compoai_session";
const SESSION_DAYS = 30;

/** USERS secret: JSON object { "username": "pbkdf2$..." }. Usernames are case-insensitive. */
export function loadUsers(env: Env): Map<string, string> | null {
  if (!env.USERS) return null;
  try {
    const parsed = JSON.parse(env.USERS) as Record<string, string>;
    return new Map(Object.entries(parsed).map(([u, h]) => [u.trim().toLowerCase(), h]));
  } catch {
    return null;
  }
}

// A real hash to compare against when the username is unknown, so response time
// doesn't reveal which usernames exist.
const DUMMY_HASH = "pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

export async function checkCredentials(env: Env, username: string, password: string): Promise<string | null> {
  const users = loadUsers(env);
  if (!users) throw new Error("USERS secret missing or invalid");
  const name = username.trim().toLowerCase();
  const stored = users.get(name);
  const ok = await verifyPassword(password, stored ?? DUMMY_HASH);
  return ok && stored ? name : null;
}

// ---- Signed session tokens: base64url(payload).base64url(HMAC-SHA256) ----
const enc = new TextEncoder();
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

export async function createSessionToken(secret: string, username: string, now = Date.now()): Promise<string> {
  const payload = b64url(enc.encode(JSON.stringify({ u: username, exp: now + SESSION_DAYS * 86_400_000 })));
  return `${payload}.${b64url(await hmac(secret, payload))}`;
}

export async function readSessionToken(secret: string, token: string, now = Date.now()): Promise<string | null> {
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  try {
    if (!timingSafeEqual(fromB64url(sig), await hmac(secret, payload))) return null;
    const { u, exp } = JSON.parse(new TextDecoder().decode(fromB64url(payload))) as { u: string; exp: number };
    return typeof u === "string" && typeof exp === "number" && exp > now ? u : null;
  } catch {
    return null;
  }
}

export function setSessionCookie(c: Context<AppEnv>, token: string) {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_DAYS * 86_400,
  });
}

export function clearSessionCookie(c: Context<AppEnv>) {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

/** Rejects requests without a valid session; sets c.var.username otherwise. */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE);
  const secret = c.env.SESSION_SECRET;
  const username = token && secret ? await readSessionToken(secret, token) : null;
  // Also drop sessions for users who have since been removed from USERS.
  if (!username || !loadUsers(c.env)?.has(username)) return c.json({ error: "Not signed in" }, 401);
  c.set("username", username);
  await next();
};
