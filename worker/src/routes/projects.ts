import { Hono } from "hono";
import { getUser } from "../auth";
import { matchName } from "../lib/names";
import { getGuide } from "../marking/guides";
import type { AppEnv } from "../types";
import { CAN_ACCESS, classRoster, getOwnClass } from "./access";

export type ProjectSummary = {
  id: string;
  title: string;
  guideId: string | null;
  createdAt: string;
  compositionCount: number;
  owner: string;
  /** "owner" can share and delete; "member" (shared with) can do everything else. */
  role: "owner" | "member";
  /** The class the project is tagged to; null means "Others". */
  classId: string | null;
  className: string | null;
  /** The question paper new scripts are marked against unless the teacher uploads another: the latest one uploaded. */
  questionPaper: { submissionId: string; pages: number } | null;
};

type Row = {
  id: string;
  owner: string;
  title: string;
  guide_id: string | null;
  created_at: string;
  composition_count: number;
  class_id: string | null;
  class_name: string | null;
  qp_submission: string | null;
  qp_pages: number | null;
};
const toSummary = (r: Row, user: string): ProjectSummary => ({
  id: r.id,
  title: r.title,
  guideId: r.guide_id,
  createdAt: r.created_at,
  compositionCount: Number(r.composition_count),
  owner: r.owner,
  role: r.owner === user ? "owner" : "member",
  classId: r.class_id,
  className: r.class_name,
  questionPaper: r.qp_submission ? { submissionId: r.qp_submission, pages: Number(r.qp_pages) } : null,
});

/** SQL: the id of project p's latest submitted upload that has a question paper. */
export const LATEST_QUESTION_PAPER = `SELECT q.id FROM submissions q
   WHERE q.project_id = p.id AND q.status != 'uploading' AND q.question_paper_keys != '[]'
   ORDER BY q.submitted_at DESC, q.created_at DESC LIMIT 1`;

const SELECT_SUMMARY = `
  SELECT p.id, p.owner, p.title, p.guide_id, p.created_at, p.class_id, cl.name AS class_name,
         (SELECT COUNT(*) FROM scripts s WHERE s.project_id = p.id) AS composition_count,
         qp.id AS qp_submission, json_array_length(qp.question_paper_keys) AS qp_pages
  FROM projects p LEFT JOIN classes cl ON cl.id = p.class_id
  LEFT JOIN submissions qp ON qp.id = (${LATEST_QUESTION_PAPER})`;

export { CAN_ACCESS };

export const MAX_TITLE = 120;
export const normaliseTitle = (t: string) => t.replace(/\s+/g, " ").trim();

/** The project if the user owns it or it is shared with them, else null. */
export async function getAccessibleProject(db: D1Database, user: string, id: string) {
  const row = await db.prepare(`${SELECT_SUMMARY} WHERE p.id = ? AND ${CAN_ACCESS}`).bind(id, user, user).first<Row>();
  return row ? toSummary(row, user) : null;
}

/** Projects the user can see that match an extra SQL condition on p, newest first. */
export async function listProjects(db: D1Database, user: string, where = "1 = 1", params: string[] = []) {
  const { results } = await db.prepare(`${SELECT_SUMMARY} WHERE ${CAN_ACCESS} AND ${where} ORDER BY p.created_at DESC`)
    .bind(user, user, ...params)
    .all<Row>();
  return results.map((r) => toSummary(r, user));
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
  rawClassId: unknown = null,
): Promise<CreateResult> {
  const title = typeof rawTitle === "string" ? normaliseTitle(rawTitle) : "";
  if (!title) return { ok: false, status: 400, error: "Enter a project title." };
  if (title.length > MAX_TITLE) return { ok: false, status: 400, error: `Keep the title under ${MAX_TITLE} characters.` };
  let cls: { id: string; name: string } | null = null;
  if (typeof rawClassId === "string" && rawClassId) {
    cls = await getOwnClass(db, owner, rawClassId);
    if (!cls) return { ok: false, status: 400, error: "Choose one of your classes." };
  }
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
    owner,
    role: "owner",
    classId: cls?.id ?? null,
    className: cls?.name ?? null,
    questionPaper: null,
  };
  await db
    .prepare("INSERT INTO projects (id, owner, title, title_key, guide_id, class_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(project.id, owner, title, titleKey, guideId, project.classId, project.createdAt)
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
  student: string | null;
  class_label: string | null;
  page_numbers: string;
  split_confidence: string | null;
  status: string;
  error: string | null;
  scores: string | null;
  total: number | null;
  summary: string | null;
  approved_at: string | null;
  graded_at: string | null;
};

export const projects = new Hono<AppEnv>();

projects.get("/", async (c) => c.json({ projects: await listProjects(c.env.DB, c.var.username) }));

/** Rename a project or move it to another class (owner only). classId null moves it to "Others". */
projects.patch("/:id", async (c) => {
  const user = c.var.username;
  const project = await getAccessibleProject(c.env.DB, user, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  if (project.role !== "owner") return c.json({ error: "Only the project's owner can change it." }, 403);
  const body = await c.req.json<{ title?: unknown; classId?: unknown }>().catch(() => ({}) as Record<string, unknown>);
  if (body.classId !== undefined) {
    let classId: string | null = null;
    if (body.classId !== null && body.classId !== "") {
      const cls = typeof body.classId === "string" ? await getOwnClass(c.env.DB, user, body.classId) : null;
      if (!cls) return c.json({ error: "Choose one of your classes." }, 400);
      classId = cls.id;
    }
    await c.env.DB.prepare("UPDATE projects SET class_id = ? WHERE id = ?").bind(classId, project.id).run();
  }
  if (body.title !== undefined) {
    const title = typeof body.title === "string" ? normaliseTitle(body.title) : "";
    if (!title) return c.json({ error: "Enter a project title." }, 400);
    if (title.length > MAX_TITLE) return c.json({ error: `Keep the title under ${MAX_TITLE} characters.` }, 400);
    const clash = await c.env.DB.prepare("SELECT id FROM projects WHERE owner = ? AND title_key = ? AND id != ?")
      .bind(user, title.toLowerCase(), project.id)
      .first();
    if (clash) return c.json({ error: "You already have a project with this title." }, 409);
    await c.env.DB.prepare("UPDATE projects SET title = ?, title_key = ? WHERE id = ?").bind(title, title.toLowerCase(), project.id).run();
  }
  return c.json({ project: await getAccessibleProject(c.env.DB, user, project.id) });
});

projects.get("/:id", async (c) => {
  const project = await getAccessibleProject(c.env.DB, c.var.username, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  const { results } = await c.env.DB.prepare(
    `SELECT id, status, guide_id, question_paper_keys, page_keys, created_at, submitted_at, split_notes, error
     FROM submissions WHERE project_id = ? ORDER BY created_at DESC`,
  )
    .bind(project.id)
    .all<SubmissionRow>();
  const scriptRows = await c.env.DB.prepare(
    `SELECT s.id, s.submission_id, s.student_label, s.student, s.class_label, s.page_numbers, s.split_confidence, s.status, s.error,
            r.scores, r.total, r.summary, r.approved_at,
            CASE WHEN s.status = 'done' THEN s.updated_at END AS graded_at
     FROM scripts s LEFT JOIN reports r ON r.script_id = s.id
     WHERE s.project_id = ? ORDER BY s.created_at`,
  )
    .bind(project.id)
    .all<ScriptRow>();
  // The class list, for matching each script to a pupil (null when the project has no class).
  const roster = project.classId ? await classRoster(c.env.DB, project.classId) : null;
  const scriptsBySubmission = new Map<string, unknown[]>();
  for (const r of scriptRows.results) {
    const list = scriptsBySubmission.get(r.submission_id) ?? [];
    list.push({
      id: r.id,
      name: r.student_label,
      ...(roster ? matchName(r.student_label, roster, r.student) : { student: null, match: null, suggestions: [] }),
      classLabel: r.class_label,
      pages: JSON.parse(r.page_numbers) as number[],
      splitConfidence: r.split_confidence,
      status: r.status,
      error: r.error,
      scores: r.scores ? JSON.parse(r.scores) : null,
      total: r.total,
      summary: r.summary,
      approved: Boolean(r.approved_at),
      gradedAt: r.graded_at,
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
  const members = await c.env.DB.prepare("SELECT username FROM project_members WHERE project_id = ? ORDER BY added_at")
    .bind(project.id)
    .all<{ username: string }>();
  return c.json({ project, submissions, members: members.results.map((m) => m.username), roster });
});

/** Share a project with another teacher (owner only). */
projects.post("/:id/members", async (c) => {
  const project = await getAccessibleProject(c.env.DB, c.var.username, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  if (project.role !== "owner") return c.json({ error: "Only the project's owner can share it." }, 403);
  const body = await c.req.json<{ username?: unknown }>().catch(() => ({}) as Record<string, unknown>);
  const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  if (!username || !(await getUser(c.env, username))) return c.json({ error: "There's no teacher with that username." }, 400);
  if (username === project.owner) return c.json({ error: "That's the project's owner." }, 400);
  await c.env.DB.prepare(
    "INSERT INTO project_members (project_id, username, added_by, added_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING",
  )
    .bind(project.id, username, c.var.username, new Date().toISOString())
    .run();
  return c.json({ shared: username }, 201);
});

/** Stop sharing (owner only). */
projects.delete("/:id/members/:username", async (c) => {
  const project = await getAccessibleProject(c.env.DB, c.var.username, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  if (project.role !== "owner") return c.json({ error: "Only the project's owner can change sharing." }, 403);
  await c.env.DB.prepare("DELETE FROM project_members WHERE project_id = ? AND username = ?")
    .bind(project.id, c.req.param("username").toLowerCase())
    .run();
  return c.json({ ok: true });
});

projects.post("/", async (c) => {
  const body = await c.req.json<{ title?: unknown; guideId?: unknown; classId?: unknown }>().catch(() => ({}) as Record<string, unknown>);
  const guide = body.guideId === undefined || body.guideId === null ? null : getGuide(body.guideId);
  if (body.guideId != null && !guide) return c.json({ error: "Unknown marking guide." }, 400);
  const result = await createProject(c.env.DB, c.var.username, body.title, guide?.id ?? null, body.classId);
  if (!result.ok) return c.json({ error: result.error, id: result.id }, result.status);
  return c.json({ project: result.project }, 201);
});

type CommentRow = { id: string; student_label: string; student: string | null; class_label: string | null; comments: string | null; file_key: string | null };

/**
 * Every marked pupil's current comments (no marks), for the printable Students' comments sheet.
 * Reports from before comments were stored in D1 are read from their file and shown as plain text.
 */
projects.get("/:id/comments", async (c) => {
  const project = await getAccessibleProject(c.env.DB, c.var.username, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  const { results } = await c.env.DB.prepare(
    `SELECT s.id, s.student_label, s.student, s.class_label, r.comments, r.file_key
     FROM scripts s JOIN reports r ON r.script_id = s.id
     WHERE s.project_id = ? AND s.status = 'done' AND r.approved_at IS NOT NULL ORDER BY s.created_at`,
  )
    .bind(project.id)
    .all<CommentRow>();
  // Marked pupils whose report isn't approved yet: left off the sheet until the teacher approves them.
  const waiting = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM scripts s JOIN reports r ON r.script_id = s.id
     WHERE s.project_id = ? AND s.status = 'done' AND r.approved_at IS NULL`,
  )
    .bind(project.id)
    .first<{ n: number }>();
  const roster = project.classId ? await classRoster(c.env.DB, project.classId) : [];
  const pupils = await Promise.all(
    results.map(async (r) => {
      let comments: unknown = r.comments ? JSON.parse(r.comments) : null;
      if (!comments && r.file_key) {
        const obj = await c.env.FILES.get(r.file_key);
        const old = obj ? ((await obj.json()) as { report?: { content?: { student_comment?: string }; language?: { student_comment?: string } } }) : null;
        comments = { content: { text: old?.report?.content?.student_comment ?? "" }, language: { text: old?.report?.language?.student_comment ?? "" } };
      }
      return { scriptId: r.id, name: matchName(r.student_label, roster, r.student).student ?? r.student_label, classLabel: r.class_label, comments };
    }),
  );
  return c.json({ project, pupils, awaitingApproval: waiting?.n ?? 0 });
});
