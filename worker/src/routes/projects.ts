import { Hono } from "hono";
import type { AppEnv } from "../types";

export type ProjectSummary = { id: string; title: string; createdAt: string; compositionCount: number };

type Row = { id: string; title: string; created_at: string; composition_count: number };
const toSummary = (r: Row): ProjectSummary => ({
  id: r.id,
  title: r.title,
  createdAt: r.created_at,
  compositionCount: Number(r.composition_count),
});

const SELECT_SUMMARY = `
  SELECT p.id, p.title, p.created_at,
         (SELECT COUNT(*) FROM scripts s WHERE s.project_id = p.id) AS composition_count
  FROM projects p`;

export const MAX_TITLE = 120;
export const normaliseTitle = (t: string) => t.replace(/\s+/g, " ").trim();

export const projects = new Hono<AppEnv>();

projects.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(`${SELECT_SUMMARY} WHERE p.owner = ? ORDER BY p.created_at DESC`)
    .bind(c.var.username)
    .all<Row>();
  return c.json({ projects: results.map(toSummary) });
});

projects.get("/:id", async (c) => {
  const row = await c.env.DB.prepare(`${SELECT_SUMMARY} WHERE p.id = ? AND p.owner = ?`)
    .bind(c.req.param("id"), c.var.username)
    .first<Row>();
  return row ? c.json({ project: toSummary(row) }) : c.json({ error: "Project not found" }, 404);
});

projects.post("/", async (c) => {
  const body = await c.req.json<{ title?: unknown }>().catch(() => ({}) as { title?: unknown });
  const title = typeof body.title === "string" ? normaliseTitle(body.title) : "";
  if (!title) return c.json({ error: "Enter a project title." }, 400);
  if (title.length > MAX_TITLE) return c.json({ error: `Keep the title under ${MAX_TITLE} characters.` }, 400);

  const owner = c.var.username;
  const titleKey = title.toLowerCase();
  const existing = await c.env.DB.prepare("SELECT id FROM projects WHERE owner = ? AND title_key = ?")
    .bind(owner, titleKey)
    .first<{ id: string }>();
  if (existing) return c.json({ error: "You already have a project with this title.", id: existing.id }, 409);

  const project: ProjectSummary = { id: crypto.randomUUID(), title, createdAt: new Date().toISOString(), compositionCount: 0 };
  await c.env.DB.prepare("INSERT INTO projects (id, owner, title, title_key, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(project.id, owner, title, titleKey, project.createdAt)
    .run();
  return c.json({ project }, 201);
});
