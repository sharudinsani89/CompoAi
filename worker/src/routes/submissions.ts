import { Hono } from "hono";
import { getGuide } from "../marking/guides";
import { MAX_SPLIT_PAGES } from "../marking/pipeline";
import type { AppEnv } from "../types";
import { createProject, getOwnedProject } from "./projects";

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_PAGES = 200;
const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const KINDS = ["question", "page"] as const;
type Kind = (typeof KINDS)[number];

const keyPrefix = (submissionId: string, kind?: Kind) => `submissions/${submissionId}/${kind ? `${kind}/` : ""}`;
const pad = (n: number) => String(n).padStart(3, "0");

type Submission = { id: string; project_id: string; owner: string; status: string; guide_id: string | null };

async function getOwnedSubmission(db: D1Database, owner: string, id: string) {
  return db
    .prepare("SELECT id, project_id, owner, status, guide_id FROM submissions WHERE id = ? AND owner = ?")
    .bind(id, owner)
    .first<Submission>();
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
    .json<{ projectId?: unknown; newProjectTitle?: unknown; guideId?: unknown }>()
    .catch(() => ({}) as Record<string, unknown>);
  const owner = c.var.username;
  const requestedGuide = body.guideId == null ? null : getGuide(body.guideId);
  if (body.guideId != null && !requestedGuide) return c.json({ error: "Unknown marking guide." }, 400);

  let projectId: string;
  let guideId: string;
  if (typeof body.projectId === "string" && body.projectId) {
    const project = await getOwnedProject(c.env.DB, owner, body.projectId);
    if (!project) return c.json({ error: "Project not found" }, 404);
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
    const created = await createProject(c.env.DB, owner, body.newProjectTitle, requestedGuide.id);
    if (!created.ok) return c.json({ error: created.error, id: created.id }, created.status);
    projectId = created.project.id;
    guideId = requestedGuide.id;
  }

  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    "INSERT INTO submissions (id, project_id, owner, guide_id, status, created_at) VALUES (?, ?, ?, ?, 'uploading', ?)",
  )
    .bind(id, projectId, owner, guideId, new Date().toISOString())
    .run();
  return c.json({ submission: { id, projectId, guideId } }, 201);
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

/** Step 3: confirm every page arrived, then hand the submission over for marking. */
submissions.post("/:id/submit", async (c) => {
  const sub = await getOwnedSubmission(c.env.DB, c.var.username, c.req.param("id"));
  if (!sub) return c.json({ error: "Upload not found" }, 404);
  if (sub.status !== "uploading") return c.json({ error: "This upload has already been submitted." }, 409);
  const body = await c.req.json<{ questionPages?: unknown; scriptPages?: unknown }>().catch(() => ({}) as Record<string, unknown>);
  const expected = { question: Number(body.questionPages), page: Number(body.scriptPages) };
  if (!Number.isInteger(expected.question) || expected.question < 1) return c.json({ error: "Add the question paper." }, 400);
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
