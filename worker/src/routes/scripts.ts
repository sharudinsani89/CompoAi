import { Hono, type Context } from "hono";
import { matchName, normaliseName } from "../lib/names";
import { getGuide } from "../marking/guides";
import { reportPrefix } from "../marking/pipeline";
import { MarkingReport } from "../marking/schema";
import type { AppEnv } from "../types";
import { CAN_ACCESS, classRoster } from "./access";
import { deleteScriptFiles } from "./submissions";

export const scripts = new Hono<AppEnv>();

type Row = {
  id: string;
  project_id: string;
  project_title: string;
  guide_id: string | null;
  student_label: string;
  student: string | null;
  class_id: string | null;
  class_label: string | null;
  image_keys: string;
  page_numbers: string;
  split_confidence: string | null;
  status: string;
  error: string | null;
  file_key: string | null;
  approved_at: string | null;
  model: string | null;
  use_teacher_marks: number | null;
  submission_id: string;
  project_owner: string;
};

/** The pupil's script if its project is owned by, or shared with, the user. */
const getOwnedScript = (db: D1Database, user: string, id: string) =>
  db
    .prepare(
      `SELECT s.id, s.project_id, p.title AS project_title, sub.guide_id, s.student_label, s.student, p.class_id, s.class_label, s.image_keys,
              s.page_numbers, s.split_confidence, s.status, s.error, r.file_key, r.approved_at, r.model,
              s.submission_id, p.owner AS project_owner, sub.use_teacher_marks
       FROM scripts s JOIN projects p ON p.id = s.project_id JOIN submissions sub ON sub.id = s.submission_id
       LEFT JOIN reports r ON r.script_id = s.id
       WHERE s.id = ? AND ${CAN_ACCESS}`,
    )
    .bind(id, user, user)
    .first<Row>();

/** One pupil: details plus the full marking report (null until marked). */
scripts.get("/:id", async (c) => {
  const row = await getOwnedScript(c.env.DB, c.var.username, c.req.param("id"));
  if (!row) return c.json({ error: "Not found" }, 404);
  const guide = getGuide(row.guide_id);
  const roster = row.class_id ? await classRoster(c.env.DB, row.class_id) : null;
  const script = {
    id: row.id,
    projectId: row.project_id,
    projectTitle: row.project_title,
    guide: guide && { id: guide.id, name: guide.name, totalMarks: guide.totalMarks, components: guide.components },
    name: row.student_label,
    ...(roster ? matchName(row.student_label, roster, row.student) : { student: null, match: null, suggestions: [] }),
    classId: row.class_id,
    roster,
    classLabel: row.class_label,
    pageCount: (JSON.parse(row.image_keys) as string[]).length,
    uploadedPages: JSON.parse(row.page_numbers) as number[],
    splitConfidence: row.split_confidence,
    status: row.status,
    error: row.error,
    approvedAt: row.approved_at,
    model: row.model,
    role: row.project_owner === c.var.username ? "owner" : "member",
    usesTeacherMarks: row.use_teacher_marks === 1,
  };
  // ?version=<name> shows an earlier report; otherwise the latest.
  const version = c.req.query("version");
  if (version && !/^[\w.-]+$/.test(version)) return c.json({ error: "Unknown version" }, 400);
  const key = version ? versionKey(row.project_id, row.id, version) : row.file_key;
  const obj = key ? await c.env.FILES.get(key) : null;
  if (version && !obj) return c.json({ error: "Unknown version" }, 404);
  // The stored report is passed through as-is (no parse/re-encode: saves Worker CPU).
  const stored = obj ? await obj.text() : "null";
  return new Response(`{"script":${JSON.stringify(script)},"marking":${stored}}`, {
    headers: { "content-type": "application/json", "cache-control": "private, no-store" },
  });
});

/**
 * Correct the name read from the script ({ name }), or match the script to a pupil on its class list
 * ({ student: "<listed name>" }; null goes back to matching automatically).
 */
scripts.patch("/:id", async (c) => {
  const row = await getOwnedScript(c.env.DB, c.var.username, c.req.param("id"));
  if (!row) return c.json({ error: "Not found" }, 404);
  const body = await c.req.json<{ name?: unknown; student?: unknown }>().catch(() => ({}) as Record<string, unknown>);
  const now = new Date().toISOString();
  if (body.name !== undefined) {
    const name = typeof body.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
    if (!name || name.length > 80) return c.json({ error: "Enter a name of 1 to 80 characters." }, 400);
    await c.env.DB.prepare("UPDATE scripts SET student_label = ?, updated_at = ? WHERE id = ?").bind(name, now, row.id).run();
    row.student_label = name;
  }
  if (body.student !== undefined) {
    if (!row.class_id) return c.json({ error: "Put this project in a class first." }, 400);
    const roster = await classRoster(c.env.DB, row.class_id);
    let student: string | null = null;
    if (body.student !== null && body.student !== "") {
      student = typeof body.student === "string" ? (roster.find((r) => normaliseName(r) === normaliseName(body.student as string)) ?? null) : null;
      if (!student) return c.json({ error: "Choose a pupil from the class list." }, 400);
    }
    await c.env.DB.prepare("UPDATE scripts SET student = ?, updated_at = ? WHERE id = ?").bind(student, now, row.id).run();
    row.student = student;
  }
  const roster = row.class_id ? await classRoster(c.env.DB, row.class_id) : null;
  return c.json({ name: row.student_label, ...(roster ? matchName(row.student_label, roster, row.student) : { student: null, match: null, suggestions: [] }) });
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
  if (!(await getOwnedScript(c.env.DB, c.var.username, c.req.param("id")))) return c.json({ error: "Not found" }, 404);
  const res = await c.env.DB.prepare(`UPDATE reports SET approved_at = ?, updated_at = ? WHERE script_id = ?`)
    .bind(approved ? new Date().toISOString() : null, new Date().toISOString(), c.req.param("id"))
    .run();
  if ((res.meta?.changes ?? 0) === 0) return c.json({ error: "This script hasn't been marked yet." }, 404);
  return c.json({ approved });
});

/** Send a pupil back to the marking queue with a fresh set of attempts: Retry (failed) or Re-mark (done). */
async function requeue(c: Context<AppEnv>, from: string[], refusal: string) {
  const now = new Date().toISOString();
  if (!(await getOwnedScript(c.env.DB, c.var.username, c.req.param("id") ?? ""))) return c.json({ error: refusal }, 409);
  const res = await c.env.DB.prepare(
    `UPDATE scripts SET status = 'queued', attempts = 0, error = NULL, batch_id = NULL, updated_at = ?
     WHERE id = ? AND status IN (${from.map(() => "?").join(", ")})`,
  )
    .bind(now, c.req.param("id"), ...from)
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

/** Delete one pupil's script and report (project owner only; not while it is being marked). */
scripts.delete("/:id", async (c) => {
  const row = await getOwnedScript(c.env.DB, c.var.username, c.req.param("id"));
  if (!row) return c.json({ error: "Not found" }, 404);
  if (row.project_owner !== c.var.username) return c.json({ error: "Only the project's owner can delete pupils." }, 403);
  if (row.status === "marking") return c.json({ error: "This pupil is being marked. Delete once marking finishes." }, 409);
  await deleteScriptFiles(c.env.FILES, [{ id: row.id, project_id: row.project_id }]);
  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM reports WHERE script_id = ?").bind(row.id),
    c.env.DB.prepare("DELETE FROM scripts WHERE id = ?").bind(row.id),
    // If the pupils left in this upload are all finished, so is the upload.
    c.env.DB.prepare(
      `UPDATE submissions SET status = 'done', updated_at = ? WHERE id = ? AND status = 'split'
         AND NOT EXISTS (SELECT 1 FROM scripts WHERE submission_id = ? AND status IN ('queued', 'marking'))`,
    ).bind(now, row.submission_id, row.submission_id),
  ]);
  return c.json({ ok: true });
});

/** "legacy" is the single report file from before versioning; other names are files in the pupil's report folder. */
const versionKey = (projectId: string, scriptId: string, version: string) =>
  version === "legacy" ? `${reportPrefix(projectId, scriptId)}.json` : `${reportPrefix(projectId, scriptId)}/${version}.json`;

/** Every report version for this pupil, newest first. */
scripts.get("/:id/versions", async (c) => {
  const row = await getOwnedScript(c.env.DB, c.var.username, c.req.param("id"));
  if (!row) return c.json({ error: "Not found" }, 404);
  const prefix = reportPrefix(row.project_id, row.id);
  const listed = await c.env.FILES.list({ prefix, limit: 1000, include: ["customMetadata"] });
  const versions = await Promise.all(
    listed.objects.map(async (o) => {
      const name = o.key === `${prefix}.json` ? "legacy" : o.key.slice(prefix.length + 1).replace(/\.json$/, "");
      let meta = o.customMetadata ?? {};
      if (!meta.model) {
        // Older files have no metadata: read it from the report itself.
        const obj = await c.env.FILES.get(o.key);
        const d = obj ? ((await obj.json()) as { model?: string; markedAt?: string; report?: { content: { mark: number }; language: { mark: number } } }) : {};
        meta = { model: d.model ?? "", markedAt: d.markedAt ?? "", content: String(d.report?.content.mark ?? ""), language: String(d.report?.language.mark ?? "") };
      }
      return {
        version: name,
        model: meta.model,
        markedAt: meta.markedAt,
        content: Number(meta.content),
        language: Number(meta.language),
        current: o.key === row.file_key,
      };
    }),
  );
  versions.sort((a, b) => b.markedAt.localeCompare(a.markedAt));
  return c.json({ versions });
});

/**
 * Restore a saved report as an earlier version (project owner only), e.g. one downloaded before re-marking.
 * It never becomes the current report; marks on the results page are unchanged.
 */
scripts.post("/:id/versions", async (c) => {
  const row = await getOwnedScript(c.env.DB, c.var.username, c.req.param("id"));
  if (!row) return c.json({ error: "Not found" }, 404);
  if (row.project_owner !== c.var.username) return c.json({ error: "Only the project's owner can restore reports." }, 403);
  const body = await c.req.json<{ model?: unknown; markedAt?: unknown; report?: unknown; [k: string]: unknown }>().catch(() => null);
  const parsed = MarkingReport.safeParse(body?.report);
  const markedAt = typeof body?.markedAt === "string" && !Number.isNaN(Date.parse(body.markedAt)) ? new Date(body.markedAt).toISOString() : null;
  if (!body || !parsed.success || typeof body.model !== "string" || !markedAt) {
    return c.json({ error: "Send a saved report: { model, markedAt, report, ... }." }, 400);
  }
  const key = `${reportPrefix(row.project_id, row.id)}/${markedAt.replace(/[:.]/g, "-")}.json`;
  if (await c.env.FILES.head(key)) return c.json({ error: "That version is already stored." }, 409);
  await c.env.FILES.put(key, JSON.stringify({ ...body, markedAt, report: parsed.data, restored: true }), {
    httpMetadata: { contentType: "application/json" },
    customMetadata: {
      owner: row.project_owner,
      model: body.model,
      markedAt,
      content: String(parsed.data.content.mark),
      language: String(parsed.data.language.mark),
    },
  });
  return c.json({ version: key.slice(reportPrefix(row.project_id, row.id).length + 1).replace(/\.json$/, "") }, 201);
});

/** Delete one earlier report version (project owner only). The current version can't be deleted. */
scripts.delete("/:id/versions/:version", async (c) => {
  const row = await getOwnedScript(c.env.DB, c.var.username, c.req.param("id"));
  if (!row) return c.json({ error: "Not found" }, 404);
  if (row.project_owner !== c.var.username) return c.json({ error: "Only the project's owner can delete reports." }, 403);
  const version = c.req.param("version");
  if (!/^[\w.-]+$/.test(version)) return c.json({ error: "Unknown version" }, 400);
  const key = versionKey(row.project_id, row.id, version);
  if (key === row.file_key) return c.json({ error: "This is the current report. Re-mark first, or delete the pupil." }, 409);
  if (!(await c.env.FILES.head(key))) return c.json({ error: "Unknown version" }, 404);
  await c.env.FILES.delete(key);
  return c.json({ ok: true });
});

/** Delete the saved raw reply of this pupil's last failed marking attempt (project owner only). */
scripts.delete("/:id/debug", async (c) => {
  const row = await getOwnedScript(c.env.DB, c.var.username, c.req.param("id"));
  if (!row) return c.json({ error: "Not found" }, 404);
  if (row.project_owner !== c.var.username) return c.json({ error: "Only the project's owner can delete this." }, 403);
  await c.env.FILES.delete(`debug/scripts/${row.id}.txt`);
  return c.json({ ok: true });
});
