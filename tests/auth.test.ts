import { describe, expect, it } from "vitest";
import { app } from "../worker/src/index";
import { createSessionToken, readSessionToken } from "../worker/src/auth";
import { hashPassword, verifyPassword } from "../worker/src/password";
import type { Env } from "../worker/src/types";
import { fakeD1 } from "./helpers/fake-d1";

const SECRET = "test-secret";
const env = async (): Promise<Partial<Env>> => ({
  USERS: JSON.stringify({ cikgu1: await hashPassword("correct horse") }),
  SESSION_SECRET: SECRET,
  DB: fakeD1(),
});

const login = async (e: Partial<Env>, username: string, password: string) =>
  app.request("/api/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password }),
  }, e);

describe("password hashing", () => {
  it("verifies the right password and rejects the wrong one", async () => {
    const h = await hashPassword("secret");
    expect(await verifyPassword("secret", h)).toBe(true);
    expect(await verifyPassword("Secret", h)).toBe(false);
    expect(await verifyPassword("secret", "garbage")).toBe(false);
  });
});

describe("session tokens", () => {
  it("round-trips, rejects tampering, wrong secret and expiry", async () => {
    const t = await createSessionToken(SECRET, "cikgu1");
    expect(await readSessionToken(SECRET, t)).toBe("cikgu1");
    expect(await readSessionToken("other", t)).toBeNull();
    const forged = (await createSessionToken("attacker", "cikgu1"));
    expect(await readSessionToken(SECRET, forged)).toBeNull();
    expect(await readSessionToken(SECRET, t, Date.now() + 31 * 86_400_000)).toBeNull();
    expect(await readSessionToken(SECRET, "not-a-token")).toBeNull();
  });
});

describe("login flow", () => {
  it("signs in with correct credentials (username case-insensitive) and reaches /me", async () => {
    const e = await env();
    const res = await login(e, " Cikgu1 ", "correct horse");
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/compoai_session=.+HttpOnly/i);
    const me = await app.request("/api/me", { headers: { cookie: cookie.split(";")[0] } }, e);
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ username: "cikgu1" });
  });

  it("rejects wrong password and unknown user with the same message", async () => {
    const e = await env();
    const a = await login(e, "cikgu1", "nope");
    const b = await login(e, "nobody", "nope");
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(await a.json()).toEqual(await b.json());
  });

  it("blocks protected routes without a session", async () => {
    const res = await app.request("/api/me", {}, await env());
    expect(res.status).toBe(401);
  });

  it("drops sessions for users removed from USERS", async () => {
    const e = await env();
    const token = await createSessionToken(SECRET, "ex-teacher");
    const res = await app.request("/api/me", { headers: { cookie: `compoai_session=${token}` } }, e);
    expect(res.status).toBe(401);
  });

  it("explains when login is not configured", async () => {
    const res = await login({}, "a", "b");
    expect(res.status).toBe(503);
  });
});

describe("basic-header login", () => {
  it("signs in with an Authorization: Basic header and rejects a wrong password", async () => {
    const e = await env();
    const basic = (u: string, p: string) => ({ method: "POST", headers: { authorization: `Basic ${btoa(`${u}:${p}`)}` } });
    const ok = await app.request("/api/login", basic("Cikgu1", "correct horse"), e);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("set-cookie")).toMatch(/compoai_session=/);
    expect((await app.request("/api/login", basic("cikgu1", "nope"), e)).status).toBe(401);
    expect((await app.request("/api/login", { method: "POST", headers: { authorization: "Basic !!!" } }, e)).status).toBe(400);
  });
});
