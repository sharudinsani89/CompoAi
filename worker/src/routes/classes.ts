import { Hono } from "hono";
import type { AppEnv } from "../types";
import { CAN_ACCESS } from "./access";
import { listProjects } from "./projects";

/** A class as listed on the home page. Teachers see their own classes, plus the classes of projects shared with them. */
export type ClassSummary = {
  id: string;
  name: string;
  owner: string;
  role: "owner" | "member";
  studentCount: number;
  projectCount: number;
  createdAt: string;
};

/** Projects with no class are listed under this id. */
export const OTHERS = "others";
export const MAX_CLASS_NAME = 80;
export const MAX_STUDENTS = 200;
export const MAX_STUDENT_NAME = 80;

type Row = { id: string; owner: string; name: string; students: string; created_at: string; project_count: number };

const toSummary = (r: Row, user: string): ClassSummary => ({
  id: r.id,
  name: r.name,
  owner: r.owner,
  role: r.owner === user ? "owner" : "member",
  studentCount: (JSON.parse(r.students) as string[]).length,
  projectCount: Number(r.project_count),
  createdAt: r.created_at,
});

/** Classes the user owns, or that hold a project shared with them. Bind the user four times. */
const VISIBLE = `(c.owner = ? OR EXISTS (SELECT 1 FROM projects p WHERE p.class_id = c.id AND ${CAN_ACCESS}))`;
const SELECT = `
  SELECT c.id, c.owner, c.name, c.students, c.created_at,
         (SELECT COUNT(*) FROM projects p WHERE p.class_id = c.id AND ${CAN_ACCESS}) AS project_count
  FROM classes c`;

export async function getVisibleClass(db: D1Database, user: string, id: string) {
  return db.prepare(`${SELECT} WHERE c.id = ? AND ${VISIBLE}`).bind(user, user, id, user, user, user).first<Row>();
}

const cleanName = (t: unknown) => (typeof t === "string" ? t.replace(/\s+/g, " ").trim() : "");

/** Validates a class body. Pupil names are trimmed; blanks and repeats (ignoring case) are dropped. */
function parseBody(body: Record<string, unknown>, partial: boolean): { name?: string; students?: string[] } | { error: string } {
  const out: { name?: string; students?: string[] } = {};
  if (!partial || body.name !== undefined) {
    const name = cleanName(body.name);
    if (!name) return { error: "Enter a class name." };
    if (name.length > MAX_CLASS_NAME) return { error: `Keep the class name under ${MAX_CLASS_NAME} characters.` };
    out.name = name;
  }
  if (!partial || body.students !== undefined) {
    const raw = body.students ?? [];
    if (!Array.isArray(raw)) return { error: "Pupils must be a list of names." };
    const seen = new Set<string>();
    const students: string[] = [];
    for (const s of raw) {
      const n = cleanName(s);
      if (!n || seen.has(n.toLowerCase())) continue;
      if (n.length > MAX_STUDENT_NAME) return { error: `"${n.slice(0, 30)}…" is too long for a name.` };
      seen.add(n.toLowerCase());
      students.push(n);
    }
    if (students.length > MAX_STUDENTS) return { error: `Up to ${MAX_STUDENTS} pupils per class.` };
    out.students = students;
  }
  return out;
}

export const classes = new Hono<AppEnv>();

classes.get("/", async (c) => {
  const user = c.var.username;
  const { results } = await c.env.DB.prepare(`${SELECT} WHERE ${VISIBLE} ORDER BY c.name COLLATE NOCASE`)
    .bind(user, user, user, user, user)
    .all<Row>();
  const others = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM projects p WHERE p.class_id IS NULL AND ${CAN_ACCESS}`)
    .bind(user, user)
    .first<{ n: number }>();
  return c.json({ classes: results.map((r) => toSummary(r, user)), othersCount: Number(others?.n ?? 0) });
});

classes.post("/", async (c) => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => ({}));
  const parsed = parseBody(body, false);
  if ("error" in parsed) return c.json({ error: parsed.error }, 400);
  const user = c.var.username;
  const existing = await c.env.DB.prepare("SELECT id FROM classes WHERE owner = ? AND name_key = ?")
    .bind(user, parsed.name!.toLowerCase())
    .first<{ id: string }>();
  if (existing) return c.json({ error: "You already have a class with this name.", id: existing.id }, 409);
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO classes (id, owner, name, name_key, students, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, user, parsed.name!, parsed.name!.toLowerCase(), JSON.stringify(parsed.students), now, now)
    .run();
  const row = await getVisibleClass(c.env.DB, user, id);
  return c.json({ class: toSummary(row!, user) }, 201);
});

/** One class: its pupils and the projects the user can see. "others" lists projects with no class. */
classes.get("/:id", async (c) => {
  const user = c.var.username;
  const id = c.req.param("id");
  if (id === OTHERS) {
    const projects = await listProjects(c.env.DB, user, "p.class_id IS NULL");
    return c.json({ class: null, students: [], projects });
  }
  const row = await getVisibleClass(c.env.DB, user, id);
  if (!row) return c.json({ error: "Class not found" }, 404);
  const projects = await listProjects(c.env.DB, user, "p.class_id = ?", [id]);
  return c.json({ class: toSummary(row, user), students: JSON.parse(row.students) as string[], projects });
});

/** Rename a class or replace its pupil list (owner only). */
classes.patch("/:id", async (c) => {
  const user = c.var.username;
  const row = await getVisibleClass(c.env.DB, user, c.req.param("id"));
  if (!row) return c.json({ error: "Class not found" }, 404);
  if (row.owner !== user) return c.json({ error: "Only the class's owner can change it." }, 403);
  const body = await c.req.json<Record<string, unknown>>().catch(() => ({}));
  const parsed = parseBody(body, true);
  if ("error" in parsed) return c.json({ error: parsed.error }, 400);
  if (parsed.name && parsed.name.toLowerCase() !== row.name.toLowerCase()) {
    const clash = await c.env.DB.prepare("SELECT id FROM classes WHERE owner = ? AND name_key = ? AND id != ?")
      .bind(user, parsed.name.toLowerCase(), row.id)
      .first();
    if (clash) return c.json({ error: "You already have a class with this name." }, 409);
  }
  const name = parsed.name ?? row.name;
  const students = parsed.students ?? (JSON.parse(row.students) as string[]);
  await c.env.DB.prepare("UPDATE classes SET name = ?, name_key = ?, students = ?, updated_at = ? WHERE id = ?")
    .bind(name, name.toLowerCase(), JSON.stringify(students), new Date().toISOString(), row.id)
    .run();
  const updated = await getVisibleClass(c.env.DB, user, row.id);
  return c.json({ class: toSummary(updated!, user), students });
});

/** Delete a class (owner only). Its projects are kept and move to "Others". */
classes.delete("/:id", async (c) => {
  const user = c.var.username;
  const row = await c.env.DB.prepare("SELECT id FROM classes WHERE id = ? AND owner = ?").bind(c.req.param("id"), user).first<{ id: string }>();
  if (!row) return c.json({ error: "Class not found" }, 404);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE projects SET class_id = NULL WHERE class_id = ?").bind(row.id),
    c.env.DB.prepare("DELETE FROM classes WHERE id = ?").bind(row.id),
  ]);
  return c.json({ ok: true });
});
