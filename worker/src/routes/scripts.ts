import { Hono, type Context } from "hono";
import { getGuide } from "../marking/guides";
import type { AppEnv } from "../types";

export const scripts = new Hono<AppEnv>();

type Row = {
  id: string;
  project_id: string;
  project_title: string;
  guide_id: string | null;
  student_label: string;
  class_label: string | null;
  image_keys: string;
  page_numbers: string;
  split_confidence: string | null;
  status: string;
  error: string | null;
  file_key: string | null;
  approved_at: string | null;
  model: string | null;
};

const getOwnedScript = (db: D1Database, owner: string, id: string) =>
  db
    .prepare(
      `SELECT s.id, s.project_id, p.title AS project_title, sub.guide_id, s.student_label, s.class_label, s.image_keys,
              s.page_numbers, s.split_confidence, s.status, s.error, r.file_key, r.approved_at, r.model
       FROM scripts s JOIN projects p ON p.id = s.project_id JOIN submissions sub ON sub.id = s.submission_id
       LEFT JOIN reports r ON r.script_id = s.id
       WHERE s.id = ? AND s.owner = ?`,
    )
    .bind(id, owner)
    .first<Row>();

/** One pupil: details plus the full marking report (null until marked). */
scripts.get("/:id", async (c) => {
  const row = await getOwnedScript(c.env.DB, c.var.username, c.req.param("id"));
  if (!row) return c.json({ error: "Not found" }, 404);
  const guide = getGuide(row.guide_id);
  const script = {
    id: row.id,
    projectId: row.project_id,
    projectTitle: row.project_title,
    guide: guide && { id: guide.id, name: guide.name, totalMarks: guide.totalMarks, components: guide.components },
    name: row.student_label,
    classLabel: row.class_label,
    pageCount: (JSON.parse(row.image_keys) as string[]).length,
    uploadedPages: JSON.parse(row.page_numbers) as number[],
    splitConfidence: row.split_confidence,
    status: row.status,
    error: row.error,
    approvedAt: row.approved_at,
    model: row.model,
  };
  const obj = row.file_key ? await c.env.FILES.get(row.file_key) : null;
  // The stored report is passed through as-is (no parse/re-encode: saves Worker CPU).
  const stored = obj ? await obj.text() : "null";
  return new Response(`{"script":${JSON.stringify(script)},"marking":${stored}}`, {
    headers: { "content-type": "application/json", "cache-control": "private, no-store" },
  });
});

/** Script page photo n (1 = first page in reading order). */
scripts.get("/:id/pages/:n", async (c) => {
  const row = await getOwnedScript(c.env.DB, c.var.username, c.req.param("id"));
  const keys = row ? (JSON.parse(row.image_keys) as string[]) : [];
  const key = keys[Number(c.req.param("n")) - 1];
  const obj = key ? await c.env.FILES.get(key) : null;
  if (!obj) return c.json({ error: "Not found" }, 404);
  return new Response(obj.body, {
    headers: { "content-type": obj.httpMetadata?.contentType ?? "image/jpeg", "cache-control": "private, max-age=86400" },
  });
});

/** Teacher approves (or un-approves) the AI draft. */
scripts.post("/:id/approve", async (c) => {
  const body = await c.req.json<{ approved?: unknown }>().catch(() => ({}) as Record<string, unknown>);
  const approved = body.approved !== false;
  const res = await c.env.DB.prepare(
    `UPDATE reports SET approved_at = ?, updated_at = ? WHERE script_id = ? AND owner = ?`,
  )
    .bind(approved ? new Date().toISOString() : null, new Date().toISOString(), c.req.param("id"), c.var.username)
    .run();
  if ((res.meta?.changes ?? 0) === 0) return c.json({ error: "This script hasn't been marked yet." }, 404);
  return c.json({ approved });
});

/** Send a pupil back to the marking queue with a fresh set of attempts: Retry (failed) or Re-mark (done). */
async function requeue(c: Context<AppEnv>, from: string[], refusal: string) {
  const now = new Date().toISOString();
  const res = await c.env.DB.prepare(
    `UPDATE scripts SET status = 'queued', attempts = 0, error = NULL, batch_id = NULL, updated_at = ?
     WHERE id = ? AND owner = ? AND status IN (${from.map(() => "?").join(", ")})`,
  )
    .bind(now, c.req.param("id"), c.var.username, ...from)
    .run();
  if ((res.meta?.changes ?? 0) === 0) return c.json({ error: refusal }, 409);
  // Its upload is "in progress" again until this pupil is marked.
  await c.env.DB.prepare(
    `UPDATE submissions SET status = 'split', updated_at = ?
     WHERE id = (SELECT submission_id FROM scripts WHERE id = ?) AND status = 'done'`,
  )
    .bind(now, c.req.param("id"))
    .run();
  return c.json({ status: "queued" });
}

scripts.post("/:id/retry", (c) => requeue(c, ["failed"], "Only a failed script can be retried."));
/** Mark again from scratch. The current report stays visible until the new one replaces it. */
scripts.post("/:id/remark", (c) => requeue(c, ["done", "failed"], "This script is already waiting to be marked."));

/** The raw reply of this pupil's last failed marking attempt, for diagnosing failures (owner only). */
scripts.get("/:id/debug", async (c) => {
  const row = await getOwnedScript(c.env.DB, c.var.username, c.req.param("id"));
  const obj = row ? await c.env.FILES.get(`debug/scripts/${row.id}.txt`) : null;
  if (!obj) return c.json({ error: "No failed attempt recorded." }, 404);
  return new Response(obj.body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "private, no-store" } });
});
