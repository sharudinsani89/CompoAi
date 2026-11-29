// Short-lived signed links to uploaded photos, so Claude can fetch them without a login cookie.
// Sending URLs instead of base64 keeps the Worker well inside the free plan's CPU limit.

const enc = new TextEncoder();
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));

// Batch requests can wait up to 24 hours before they run, so links must outlive that.
export const SIGNED_URL_TTL_MS = 48 * 3_600_000;

async function sign(secret: string, key: string, exp: number) {
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  // Prefixed so a file signature can never be confused with a session token.
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(`file\n${key}\n${exp}`))));
}

export async function signedFileUrl(baseUrl: string, secret: string, key: string, now = Date.now()) {
  const exp = now + SIGNED_URL_TTL_MS;
  const token = `${b64url(enc.encode(key))}.${exp}.${await sign(secret, key, exp)}`;
  return `${baseUrl.replace(/\/+$/, "")}/api/signed/${token}`;
}

/** Returns the R2 key if the token is genuine and unexpired, else null. */
export async function verifyFileToken(secret: string, token: string, now = Date.now()): Promise<string | null> {
  const [k, expStr, sig] = token.split(".");
  if (!k || !expStr || !sig) return null;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < now) return null;
  let key: string;
  try {
    key = fromB64url(k);
  } catch {
    return null;
  }
  const expected = await sign(secret, key, exp);
  if (expected.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0 ? key : null;
}
