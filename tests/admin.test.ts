import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../worker/src/index";
import type { Env } from "../worker/src/types";
import { as, testEnv } from "./helpers/session";

let env: Partial<Env>;
beforeEach(async () => {
  env = await testEnv();
});
async function call(user: string, method: string, path: string, body?: unknown) {
  return app.request(`/api${path}`, await as(user, { method, body: body === undefined ? undefined : JSON.stringify(body) }), env);
}
const login = (username: string, password: string) =>
  app.request("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password }) }, env);

describe("users and roles", () => {
  it("imports the USERS secret once, with SUPERADMINS as superadmin", async () => {
    expect(await (await call("alice", "GET", "/me")).json()).toMatchObject({ username: "alice", role: "superadmin" });
    expect(await (await call("bob", "GET", "/me")).json()).toMatchObject({ username: "bob", role: "user" });
    const { users } = (await (await call("alice", "GET", "/admin/users")).json()) as { users: { username: string; role: string; fixed: boolean }[] };
    expect(users.map((u) => [u.username, u.role, u.fixed])).toEqual([
      ["alice", "superadmin", true],
      ["bob", "user", false],
    ]);
  });

  it("only lets a superadmin manage users", async () => {
    expect((await call("bob", "GET", "/admin/users")).status).toBe(403);
    expect((await call("bob", "POST", "/admin/users", { username: "eve", password: "password1" })).status).toBe(403);
  });

  it("adds a user who can then sign in, changes role and password, and removes them", async () => {
    expect((await call("alice", "POST", "/admin/users", { username: "Yeehui", password: "short" })).status).toBe(400);
    expect((await call("alice", "POST", "/admin/users", { username: "bad name!", password: "password1" })).status).toBe(400);
    expect((await call("alice", "POST", "/admin/users", { username: "Yeehui", password: "password1", role: "user" })).status).toBe(201);
    expect((await call("alice", "POST", "/admin/users", { username: "yeehui", password: "password1" })).status).toBe(409);
    expect((await login("yeehui", "password1")).status).toBe(200);

    expect((await call("alice", "PATCH", "/admin/users/yeehui", { role: "superadmin" })).status).toBe(200);
    expect(await (await call("yeehui", "GET", "/me")).json()).toMatchObject({ role: "superadmin" });
    expect((await call("alice", "PATCH", "/admin/users/yeehui", { role: "user", password: "new-password" })).status).toBe(200);
    expect((await login("yeehui", "password1")).status).toBe(401);
    expect((await login("yeehui", "new-password")).status).toBe(200);

    expect((await call("alice", "DELETE", "/admin/users/yeehui")).status).toBe(200);
    expect((await call("yeehui", "GET", "/me")).status).toBe(401); // signed out at once
    expect((await login("yeehui", "new-password")).status).toBe(401);
  });

  it("protects fixed superadmins and the signed-in admin from lock-out", async () => {
    expect((await call("alice", "PATCH", "/admin/users/alice", { role: "user" })).status).toBe(400);
    expect((await call("alice", "DELETE", "/admin/users/alice")).status).toBe(400);
    await call("alice", "PATCH", "/admin/users/bob", { role: "superadmin" });
    expect((await call("bob", "DELETE", "/admin/users/alice")).status).toBe(400);
    expect((await call("bob", "PATCH", "/admin/users/bob", { role: "user" })).status).toBe(400);
  });
});
