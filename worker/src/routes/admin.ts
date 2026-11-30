import { Hono } from "hono";
import { fixedSuperadmins, getUser, requireSuperadmin } from "../auth";
import { hashPassword } from "../password";
import type { AppEnv, Role } from "../types";

/** Superadmin-only user management: add, edit (role, password) and remove teacher accounts. */
export const admin = new Hono<AppEnv>();
admin.use("/*", requireSuperadmin);

const ROLES: Role[] = ["superadmin", "user"];
const USERNAME = /^[a-z0-9][a-z0-9._-]{1,31}$/;
const MIN_PASSWORD = 8;

const passwordError = (p: unknown) =>
  typeof p !== "string" || p.length < MIN_PASSWORD ? `Passwords need at least ${MIN_PASSWORD} characters.` : p.length > 200 ? "That password is too long." : null;

admin.get("/users", async (c) => {
  const fixed = fixedSuperadmins(c.env);
  const { results } = await c.env.DB.prepare("SELECT username, role, created_at, updated_at FROM users ORDER BY username").all<{
    username: string;
    role: Role;
    created_at: string;
    updated_at: string;
  }>();
  const counts = await c.env.DB.prepare("SELECT owner, COUNT(*) AS n FROM projects GROUP BY owner").all<{ owner: string; n: number }>();
  const projects = new Map(counts.results.map((r) => [r.owner, Number(r.n)]));
  return c.json({
    users: results.map((u) => ({
      username: u.username,
      role: fixed.has(u.username) ? "superadmin" : u.role,
      fixed: fixed.has(u.username),
      createdAt: u.created_at,
      updatedAt: u.updated_at,
      projects: projects.get(u.username) ?? 0,
    })),
    roles: ROLES,
  });
});

admin.post("/users", async (c) => {
  const body = await c.req.json<{ username?: unknown; password?: unknown; role?: unknown }>().catch(() => ({}) as Record<string, unknown>);
  const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  if (!USERNAME.test(username)) return c.json({ error: "Usernames are 2–32 characters: letters, numbers, dot, dash or underscore." }, 400);
  const role = (body.role ?? "user") as Role;
  if (!ROLES.includes(role)) return c.json({ error: "Unknown role." }, 400);
  const bad = passwordError(body.password);
  if (bad) return c.json({ error: bad }, 400);
  if (await getUser(c.env, username)) return c.json({ error: "That username is taken." }, 409);
  const now = new Date().toISOString();
  await c.env.DB.prepare("INSERT INTO users (username, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
    .bind(username, await hashPassword(body.password as string), role, now, now)
    .run();
  return c.json({ user: { username, role } }, 201);
});

admin.patch("/users/:username", async (c) => {
  const username = c.req.param("username").toLowerCase();
  const user = await getUser(c.env, username);
  if (!user) return c.json({ error: "User not found." }, 404);
  const body = await c.req.json<{ role?: unknown; password?: unknown }>().catch(() => ({}) as Record<string, unknown>);
  const now = new Date().toISOString();
  if (body.role !== undefined) {
    const role = body.role as Role;
    if (!ROLES.includes(role)) return c.json({ error: "Unknown role." }, 400);
    if (role !== "superadmin" && fixedSuperadmins(c.env).has(username)) return c.json({ error: `${username} is always a superadmin.` }, 400);
    if (role !== "superadmin" && username === c.var.username) return c.json({ error: "You can't remove your own superadmin role." }, 400);
    await c.env.DB.prepare("UPDATE users SET role = ?, updated_at = ? WHERE username = ?").bind(role, now, username).run();
  }
  if (body.password !== undefined) {
    const bad = passwordError(body.password);
    if (bad) return c.json({ error: bad }, 400);
    await c.env.DB.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE username = ?")
      .bind(await hashPassword(body.password as string), now, username)
      .run();
  }
  return c.json({ ok: true });
});

/** Removes the account (they are signed out at once). Their projects stay, and stay shared as before. */
admin.delete("/users/:username", async (c) => {
  const username = c.req.param("username").toLowerCase();
  if (username === c.var.username) return c.json({ error: "You can't remove your own account." }, 400);
  if (fixedSuperadmins(c.env).has(username)) return c.json({ error: `${username} is always a superadmin and can't be removed.` }, 400);
  const res = await c.env.DB.prepare("DELETE FROM users WHERE username = ?").bind(username).run();
  if ((res.meta?.changes ?? 0) === 0) return c.json({ error: "User not found." }, 404);
  await c.env.DB.prepare("DELETE FROM project_members WHERE username = ?").bind(username).run();
  return c.json({ ok: true });
});
