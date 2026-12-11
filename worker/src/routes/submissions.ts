import { Hono } from "hono";
import { getGuide } from "../marking/guides";
import { MAX_SPLIT_PAGES, reportPrefix } from "../marking/pipeline";
import type { AppEnv } from "../types";
import { CAN_ACCESS, createProject, getAccessibleProject, LATEST_QUESTION_PAPER } from "./projects";

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_PAGES = 200;
const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const KINDS = ["question", "page"] as const;
type Kind = (typeof KINDS)[number];

const keyPrefix = (submissionId: string, kind?: Kind) => `submissions/${submissionId}/${kind ? `${kind}/` : ""}`;
const pad = (n: number) => String(n).padStart(3, "0");

type Submission = { id: string; project_id: string; owner: string; status: string; guide_id: string | null };

/** The submission if its project is owned by, or shared with, the user. */
async function getOwnedSubmission(db: D1Database, user: string, id: string) {
  return db
    .prepare(
      `SELECT sub.id, sub.project_id, sub.owner, sub.status, sub.guide_id, p.owner AS project_owner
       FROM submissions sub JOIN projects p ON p.id = sub.project_id WHERE sub.id = ? AND ${CAN_ACCESS}`,
    )
    .bind(id, user, user)
    .first<Submission & { project_owner: string }>();
}

function parseFileParams(kind: string, index: string): { kind: Kind; index: number } | null {
  const n = Number(index);
  if (!(KINDS as readonly string[]).includes(kind) || !Number.isInteger(n) || n < 1 || n > MAX_PAGES) return null;
  return { kind: kind as Kind, index: n };
}

export const submissions = new Hono<AppEnv>();

/** Step 1: choose (or create) the project and guide, and open a submission for uploads. */
submissions.post("/", async (c) => {
  const body = await c.req
    .json<{ projectId?: unknown; newProjectTitle?: unknown; guideId?: unknown; classId?: unknown; useTeacherMarks?: unknown }>()
    .catch(() => ({}) as Record<string, unknown>);
  // Uploads belong to the project's owner, even when a teacher it's shared with adds them.
  let owner = c.var.username;
  const requestedGuide = body.guideId == null ? null : getGuide(body.guideId);
  if (body.guideId != null && !requestedGuide) return c.json({ error: "Unknown marking guide." }, 400);

  let projectId: string;
  let guideId: string;
  if (typeof body.projectId === "string" && body.projectId) {
    const project = await getAccessibleProject(c.env.DB, c.var.username, body.projectId);
    if (!project) return c.json({ error: "Project not found" }, 404);
    owner = project.owner;
    if (project.guideId) {
      if (requestedGuide && requestedGuide.id !== project.guideId) {
        return c.json({ error: `This project is marked with the ${getGuide(project.guideId)?.name ?? project.guideId} guide.` }, 400);
      }
      guideId = project.guideId;
    } else {
      // Projects created before guides existed pick one up on their first upload.
      if (!requestedGuide) return c.json({ error: "Choose a marking guide." }, 400);
      guideId = requestedGuide.id;
      await c.env.DB.prepare("UPDATE projects SET guide_id = ? WHERE id = ? AND owner = ?").bind(guideId, project.id, owner).run();
    }
    projectId = project.id;
  } else {
    if (!requestedGuide) return c.json({ error: "Choose a marking guide." }, 400);
    const created = await createProject(c.env.DB, owner, body.newProjectTitle, requestedGuide.id, body.classId);
    if (!created.ok) return c.json({ error: created.error, id: created.id }, created.status);
    projectId = created.project.id;
    guideId = requestedGuide.id;
  }

  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    "INSERT INTO submissions (id, project_id, owner, guide_id, use_teacher_marks, status, created_at) VALUES (?, ?, ?, ?, ?, 'uploading', ?)",
  )
    .bind(id, projectId, owner, guideId, body.useTeacherMarks === true ? 1 : 0, new Date().toISOString())
    .run();
  return c.json({ submission: { id, projectId, guideId, useTeacherMarks: body.useTeacherMarks === true } }, 201);
});

/** Step 2: upload each page (already resized on the phone). Re-uploading the same slot replaces it. */
submissions.put("/:id/files/:kind/:index", async (c) => {
  const params = parseFileParams(c.req.param("kind"), c.req.param("index"));
  if (!params) return c.json({ error: "Invalid file slot." }, 400);
  const sub = await getOwnedSubmission(c.env.DB, c.var.username, c.req.param("id"));
  if (!sub) return c.json({ error: "Upload not found" }, 404);
  if (sub.status !== "uploading") return c.json({ error: "This upload has already been submitted." }, 409);

  const type = (c.req.header("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const ext = TYPES[type];
  if (!ext) return c.json({ error: "Only JPEG, PNG or WebP photos can be uploaded." }, 415);
  const declared = Number(c.req.header("content-length") ?? 0);
  if (declared > MAX_FILE_BYTES) return c.json({ error: "Photo is too large (max 10 MB)." }, 413);
  const body = await c.req.arrayBuffer();
  if (body.byteLength === 0) return c.json({ error: "Empty file." }, 400);
  if (body.byteLength > MAX_FILE_BYTES) return c.json({ error: "Photo is too large (max 10 MB)." }, 413);

  // Remove any earlier upload in this slot with a different file type.
  const slot = `${keyPrefix(sub.id, params.kind)}${pad(params.index)}.`;
  const stale = Object.values(TYPES).filter((e) => e !== ext).map((e) => slot + e);
  await c.env.FILES.delete(stale);

  const key = slot + ext;
  await c.env.FILES.put(key, body, {
    httpMetadata: { contentType: type },
    customMetadata: { owner: sub.owner, submission: sub.id },
  });
  return c.json({ key });
});

/**
 * Copies the project's latest question paper into this upload, so later uploads to a project needn't repeat it.
 * Copied (not shared) so deleting the earlier upload doesn't break this one.
 */
async function reuseQuestionPaper(env: AppEnv["Bindings"], sub: Submission): Promise<string[] | null> {
  const src = await env.DB.prepare(
    `SELECT question_paper_keys FROM submissions WHERE id = (${LATEST_QUESTION_PAPER.replaceAll("p.id", "?")})`,
  )
    .bind(sub.project_id)
    .first<{ question_paper_keys: string }>();
  const from = src ? (JSON.parse(src.question_paper_keys) as string[]) : [];
  if (!from.length) return null;
  const keys: string[] = [];
  for (const [i, key] of from.entries()) {
    const obj = await env.FILES.get(key);
    if (!obj) return null;
    const to = `${keyPrefix(sub.id, "question")}${pad(i + 1)}.${key.split(".").pop()}`;
    await env.FILES.put(to, await obj.arrayBuffer(), { httpMetadata: obj.httpMetadata, customMetadata: { owner: sub.owner, submission: sub.id } });
    keys.push(to);
  }
  return keys;
}

/**
 * Step 3: confirm every page arrived, then hand the submission over for marking.
 * questionPages 0 reuses the project's latest question paper.
 */
submissions.post("/:id/submit", async (c) => {
  const sub = await getOwnedSubmission(c.env.DB, c.var.username, c.req.param("id"));
  if (!sub) return c.json({ error: "Upload not found" }, 404);
  if (sub.status !== "uploading") return c.json({ error: "This upload has already been submitted." }, 409);
  const body = await c.req.json<{ questionPages?: unknown; scriptPages?: unknown }>().catch(() => ({}) as Record<string, unknown>);
  const expected = { question: Number(body.questionPages), page: Number(body.scriptPages) };
  if (!Number.isInteger(expected.question) || expected.question < 0) return c.json({ error: "Add the question paper." }, 400);
  if (!Number.isInteger(expected.page) || expected.page < 1) return c.json({ error: "Add the pupils' scripts." }, 400);
  if (expected.page > MAX_SPLIT_PAGES) {
    return c.json({ error: `Up to ${MAX_SPLIT_PAGES} script pages per upload. Split the class into two uploads.` }, 400);
  }

  const listed = await c.env.FILES.list({ prefix: keyPrefix(sub.id), limit: 1000 });
  const keys = { question: [] as string[], page: [] as string[] };
  for (const kind of KINDS) {
    const prefix = keyPrefix(sub.id, kind);
    const bySlot = new Map(
      listed.objects.filter((o) => o.key.startsWith(prefix)).map((o) => [Number(o.key.slice(prefix.length).split(".")[0]), o.key]),
    );
    for (let i = 1; i <= expected[kind]; i++) {
      const key = bySlot.get(i);
      if (!key) return c.json({ error: `A ${kind === "question" ? "question paper" : "script"} page (${i}) did not upload. Please submit again.` }, 400);
      keys[kind].push(key);
    }
  }

  if (expected.question === 0) {
    const reused = await reuseQuestionPaper(c.env, sub);
    if (!reused) return c.json({ error: "This project has no question paper yet. Add the question paper." }, 400);
    keys.question = reused;
  }

  const now = new Date().toISOString();
  await c.env.DB.prepare(
    `UPDATE submissions SET question_paper_keys = ?, page_keys = ?, status = 'submitted', submitted_at = ?, updated_at = ?
     WHERE id = ? AND owner = ? AND status = 'uploading'`,
  )
    .bind(JSON.stringify(keys.question), JSON.stringify(keys.page), now, now, sub.id, sub.owner)
    .run();
  return c.json({ submission: { id: sub.id, projectId: sub.project_id, status: "submitted" } });
});

/** View an uploaded page (owner only). */
submissions.get("/:id/files/:kind/:index", async (c) => {
  const params = parseFileParams(c.req.param("kind"), c.req.param("index"));
  if (!params) return c.json({ error: "Invalid file slot." }, 400);
  const sub = await getOwnedSubmission(c.env.DB, c.var.username, c.req.param("id"));
  if (!sub) return c.json({ error: "Not found" }, 404);
  const slot = `${keyPrefix(sub.id, params.kind)}${pad(params.index)}.`;
  for (const ext of Object.values(TYPES)) {
    const obj = await c.env.FILES.get(slot + ext);
    if (obj) {
      return new Response(obj.body, {
        headers: {
          "content-type": obj.httpMetadata?.contentType ?? "application/octet-stream",
          "cache-control": "private, max-age=3600",
        },
      });
    }
  }
  return c.json({ error: "Not found" }, 404);
});

/** Delete an upload with its photos, pupils and reports (project owner only; not while sorting pages). */
submissions.delete("/:id", async (c) => {
  const sub = await getOwnedSubmission(c.env.DB, c.var.username, c.req.param("id"));
  if (!sub) return c.json({ error: "Upload not found" }, 404);
  if (sub.project_owner !== c.var.username) return c.json({ error: "Only the project's owner can delete uploads." }, 403);
  if (sub.status === "splitting") return c.json({ error: "Wait until the pages have been sorted, then delete." }, 409);
  const busy = await c.env.DB.prepare("SELECT 1 FROM scripts WHERE submission_id = ? AND status = 'marking'").bind(sub.id).first();
  if (busy) return c.json({ error: "A pupil in this upload is being marked. Delete once marking finishes." }, 409);
  const { results } = await c.env.DB.prepare("SELECT id, project_id FROM scripts WHERE submission_id = ?").bind(sub.id).all<{ id: string; project_id: string }>();
  await deleteScriptFiles(c.env.FILES, results);
  for (let cursor: string | undefined, more = true; more; ) {
    const page = await c.env.FILES.list({ prefix: keyPrefix(sub.id), cursor, limit: 1000 });
    if (page.objects.length) await c.env.FILES.delete(page.objects.map((o) => o.key));
    more = page.truncated;
    cursor = page.truncated ? page.cursor : undefined;
  }
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM reports WHERE script_id IN (SELECT id FROM scripts WHERE submission_id = ?)").bind(sub.id),
    c.env.DB.prepare("DELETE FROM scripts WHERE submission_id = ?").bind(sub.id),
    c.env.DB.prepare("DELETE FROM submissions WHERE id = ?").bind(sub.id),
  ]);
  return c.json({ ok: true });
});

/** Removes a pupil's stored report and debug files. */
export async function deleteScriptFiles(bucket: R2Bucket, scripts: { id: string; project_id: string }[]) {
  for (const s of scripts) {
    // Every report version (and the pre-versioning file) shares this prefix.
    const listed = await bucket.list({ prefix: reportPrefix(s.project_id, s.id), limit: 1000 });
    const keys = [...listed.objects.map((o) => o.key), `debug/scripts/${s.id}.txt`];
    await bucket.delete(keys);
  }
}
