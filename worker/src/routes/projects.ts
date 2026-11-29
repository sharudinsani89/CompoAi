import { Hono } from "hono";
import { getGuide } from "../marking/guides";
import type { AppEnv } from "../types";

export type ProjectSummary = {
  id: string;
  title: string;
  guideId: string | null;
  createdAt: string;
  compositionCount: number;
};

type Row = { id: string; title: string; guide_id: string | null; created_at: string; composition_count: number };
const toSummary = (r: Row): ProjectSummary => ({
  id: r.id,
  title: r.title,
  guideId: r.guide_id,
  createdAt: r.created_at,
  compositionCount: Number(r.composition_count),
});

const SELECT_SUMMARY = `
  SELECT p.id, p.title, p.guide_id, p.created_at,
         (SELECT COUNT(*) FROM scripts s WHERE s.project_id = p.id) AS composition_count
  FROM projects p`;

export const MAX_TITLE = 120;
export const normaliseTitle = (t: string) => t.replace(/\s+/g, " ").trim();

export async function getOwnedProject(db: D1Database, owner: string, id: string) {
  const row = await db.prepare(`${SELECT_SUMMARY} WHERE p.id = ? AND p.owner = ?`).bind(id, owner).first<Row>();
  return row ? toSummary(row) : null;
}

type CreateResult =
  | { ok: true; project: ProjectSummary }
  | { ok: false; status: 400 | 409; error: string; id?: string };

/** Creates a project ("folder") for a teacher. Titles are unique per teacher, ignoring case. */
export async function createProject(
  db: D1Database,
  owner: string,
  rawTitle: unknown,
  guideId: string | null,
): Promise<CreateResult> {
  const title = typeof rawTitle === "string" ? normaliseTitle(rawTitle) : "";
  if (!title) return { ok: false, status: 400, error: "Enter a project title." };
  if (title.length > MAX_TITLE) return { ok: false, status: 400, error: `Keep the title under ${MAX_TITLE} characters.` };
  const titleKey = title.toLowerCase();
  const existing = await db
    .prepare("SELECT id FROM projects WHERE owner = ? AND title_key = ?")
    .bind(owner, titleKey)
    .first<{ id: string }>();
  if (existing) {
    return { ok: false, status: 409, error: "You already have a project with this title. Choose it as an existing project instead.", id: existing.id };
  }
  const project: ProjectSummary = {
    id: crypto.randomUUID(),
    title,
    guideId,
    createdAt: new Date().toISOString(),
    compositionCount: 0,
  };
  await db
    .prepare("INSERT INTO projects (id, owner, title, title_key, guide_id, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(project.id, owner, title, titleKey, guideId, project.createdAt)
    .run();
  return { ok: true, project };
}

type SubmissionRow = {
  id: string;
  status: string;
  guide_id: string | null;
  question_paper_keys: string;
  page_keys: string;
  created_at: string;
  submitted_at: string | null;
  split_notes: string | null;
  error: string | null;
};
type ScriptRow = {
  id: string;
  submission_id: string;
  student_label: string;
  class_label: string | null;
  page_numbers: string;
  split_confidence: string | null;
  status: string;
  error: string | null;
  scores: string | null;
  total: number | null;
  summary: string | null;
  approved_at: string | null;
};

export const projects = new Hono<AppEnv>();

projects.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(`${SELECT_SUMMARY} WHERE p.owner = ? ORDER BY p.created_at DESC`)
    .bind(c.var.username)
    .all<Row>();
  return c.json({ projects: results.map(toSummary) });
});

projects.get("/:id", async (c) => {
  const project = await getOwnedProject(c.env.DB, c.var.username, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  const { results } = await c.env.DB.prepare(
    `SELECT id, status, guide_id, question_paper_keys, page_keys, created_at, submitted_at, split_notes, error
     FROM submissions WHERE project_id = ? AND owner = ? ORDER BY created_at DESC`,
  )
    .bind(project.id, c.var.username)
    .all<SubmissionRow>();
  const scriptRows = await c.env.DB.prepare(
    `SELECT s.id, s.submission_id, s.student_label, s.class_label, s.page_numbers, s.split_confidence, s.status, s.error,
            r.scores, r.total, r.summary, r.approved_at
     FROM scripts s LEFT JOIN reports r ON r.script_id = s.id
     WHERE s.project_id = ? AND s.owner = ? ORDER BY s.created_at`,
  )
    .bind(project.id, c.var.username)
    .all<ScriptRow>();
  const scriptsBySubmission = new Map<string, unknown[]>();
  for (const r of scriptRows.results) {
    const list = scriptsBySubmission.get(r.submission_id) ?? [];
    list.push({
      id: r.id,
      name: r.student_label,
      classLabel: r.class_label,
      pages: JSON.parse(r.page_numbers) as number[],
      splitConfidence: r.split_confidence,
      status: r.status,
      error: r.error,
      scores: r.scores ? JSON.parse(r.scores) : null,
      total: r.total,
      summary: r.summary,
      approved: Boolean(r.approved_at),
    });
    scriptsBySubmission.set(r.submission_id, list);
  }
  const submissions = results.map((s) => ({
    id: s.id,
    status: s.status,
    guideId: s.guide_id,
    questionPages: (JSON.parse(s.question_paper_keys) as string[]).length,
    scriptPages: (JSON.parse(s.page_keys) as string[]).length,
    createdAt: s.created_at,
    submittedAt: s.submitted_at,
    splitNotes: s.split_notes,
    error: s.error,
    scripts: scriptsBySubmission.get(s.id) ?? [],
  }));
  return c.json({ project, submissions });
});

projects.post("/", async (c) => {
  const body = await c.req.json<{ title?: unknown; guideId?: unknown }>().catch(() => ({}) as Record<string, unknown>);
  const guide = body.guideId === undefined || body.guideId === null ? null : getGuide(body.guideId);
  if (body.guideId != null && !guide) return c.json({ error: "Unknown marking guide." }, 400);
  const result = await createProject(c.env.DB, c.var.username, body.title, guide?.id ?? null);
  if (!result.ok) return c.json({ error: result.error, id: result.id }, result.status);
  return c.json({ project: result.project }, 201);
});
