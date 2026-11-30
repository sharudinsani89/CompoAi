import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { timingSafeEqual, verifyPassword } from "./password";
import { ensureSchema } from "./db/schema";
import type { AppEnv, Env, Role } from "./types";

export const SESSION_COOKIE = "compoai_session";
const SESSION_DAYS = 30;

/** USERS secret: JSON object { "username": "pbkdf2$..." }. Usernames are case-insensitive. */
export function loadUsersSecret(env: Env): Map<string, string> | null {
  if (!env.USERS) return null;
  try {
    const parsed = JSON.parse(env.USERS) as Record<string, string>;
    return new Map(Object.entries(parsed).map(([u, h]) => [u.trim().toLowerCase(), h]));
  } catch {
    return null;
  }
}

/** Usernames in the SUPERADMINS setting: always superadmin, never demoted or removed. */
export const fixedSuperadmins = (env: Env) =>
  new Set((env.SUPERADMINS ?? "").split(",").map((u) => u.trim().toLowerCase()).filter(Boolean));

export type UserRow = { username: string; password_hash: string; role: Role; created_at: string; updated_at: string };

const seeded = new WeakSet<D1Database>();

/** Prepares the users table: schema, then a one-off import from the USERS secret if the table is empty. */
export async function ensureUsers(env: Env): Promise<void> {
  if (seeded.has(env.DB)) return;
  await ensureSchema(env.DB);
  const any = await env.DB.prepare("SELECT 1 FROM users LIMIT 1").first();
  const fromSecret = loadUsersSecret(env);
  if (!any && fromSecret?.size) {
    const now = new Date().toISOString();
    const admins = fixedSuperadmins(env);
    await env.DB.batch(
      [...fromSecret].map(([u, h]) =>
        env.DB.prepare("INSERT OR IGNORE INTO users (username, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").bind(
          u,
          h,
          admins.has(u) ? "superadmin" : "user",
          now,
          now,
        ),
      ),
    );
  }
  seeded.add(env.DB);
}

export async function getUser(env: Env, username: string): Promise<UserRow | null> {
  const row = await env.DB.prepare("SELECT username, password_hash, role, created_at, updated_at FROM users WHERE username = ?")
    .bind(username.trim().toLowerCase())
    .first<UserRow>();
  if (!row) return null;
  return fixedSuperadmins(env).has(row.username) ? { ...row, role: "superadmin" } : row;
}

// A real hash to compare against when the username is unknown, so response time
// doesn't reveal which usernames exist.
const DUMMY_HASH = "pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

export async function checkCredentials(env: Env, username: string, password: string): Promise<string | null> {
  const user = await getUser(env, username);
  const ok = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH);
  return ok && user ? user.username : null;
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

/** Rejects requests without a valid session; sets c.var.username and c.var.role otherwise. */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE);
  const secret = c.env.SESSION_SECRET;
  const username = token && secret ? await readSessionToken(secret, token) : null;
  if (!username || !c.env.DB) return c.json({ error: "Not signed in" }, 401);
  await ensureUsers(c.env);
  // Also drops sessions of removed users; role changes apply on their next request.
  const user = await getUser(c.env, username);
  if (!user) return c.json({ error: "Not signed in" }, 401);
  c.set("username", user.username);
  c.set("role", user.role);
  await next();
};

export const requireSuperadmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.var.role !== "superadmin") return c.json({ error: "Only a superadmin can do this." }, 403);
  await next();
};
