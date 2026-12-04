// Background marking, driven by a Cron Trigger every minute (Workers free plan: no Queues).
//
// Each tick does only quick work: it submits Claude Message Batches and checks on earlier ones.
// It never waits for Claude to finish, so it fits the free plan's limits on CPU and run time,
// and batches cost half as much as ordinary requests.
//
//   submission: submitted ──split batch──▶ splitting ──results──▶ split ──all scripts finished──▶ done
//   script:     queued ──mark batch──▶ marking ──results──▶ done | (retry) queued | failed
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { jsonrepair } from "jsonrepair";
import { ensureSchema } from "../db/schema";
import type { Env } from "../types";
import { combineParts } from "./combine";
import { getGuide, type Guide } from "./guides";
import { buildMarkRequest, buildSplitRequest, type MarkPart } from "./prompts";
import { AnnotationsPart, AssessmentPart, MarkingReport, SplitResult, type Comment } from "./schema";
import { storedImageSize } from "./image-size";
import { signedFileUrl } from "./signed-url";

export type Effort = "low" | "medium" | "high";
export type BatchRequest = Anthropic.Messages.Batches.BatchCreateParams.Request;
export type BatchResult = Anthropic.Messages.Batches.MessageBatchIndividualResponse;

/** The slice of the Message Batches API the pipeline uses (swapped for a fake in tests). */
export interface BatchClient {
  create(requests: BatchRequest[]): Promise<{ id: string }>;
  status(batchId: string): Promise<"in_progress" | "canceling" | "ended">;
  results(batchId: string): Promise<AsyncIterable<BatchResult>>;
}

export function sdkBatchClient(apiKey: string): BatchClient {
  const client = new Anthropic({ apiKey, maxRetries: 1 });
  return {
    create: (requests) => client.messages.batches.create({ requests }),
    status: async (id) => (await client.messages.batches.retrieve(id)).processing_status,
    results: (id) => client.messages.batches.results(id),
  };
}

export type MarkingConfig = { model: string; effort: Effort; publicUrl: string; secret: string };

export function configFromEnv(env: Env): MarkingConfig | null {
  if (!env.ANTHROPIC_API_KEY || !env.SESSION_SECRET || !env.PUBLIC_URL) return null;
  const effort = (["low", "medium", "high"] as const).find((e) => e === env.MARKING_EFFORT) ?? "medium";
  return { model: env.MARKING_MODEL || "claude-haiku-5-5", effort, publicUrl: env.PUBLIC_URL, secret: env.SESSION_SECRET };
}

export const MAX_ATTEMPTS = 3;
/** Claude reads at most 100 images per request, and splitting needs every page in one request. */
export const MAX_SPLIT_PAGES = 100;
/** Workers free plan allows 50 outgoing requests per run; keep a margin. */
const API_CALL_BUDGET = 40;
/** A row claimed by a run that then died is released after this long. */
const STALE_CLAIM_MS = 10 * 60_000;

// JSON schemas for structured output, built once per Worker instance.
const SPLIT_FORMAT = (({ type, schema }) => ({ type, schema }))(zodOutputFormat(SplitResult));
// The full report is too large for one strict structured output ("compiled grammar is too large"), so it is
// written in two parts, each with its own strict schema: the model can't stop early or break the JSON.
const PART_FORMATS = {
  assessment: (({ type, schema }) => ({ type, schema }))(zodOutputFormat(AssessmentPart)),
  annotations: (({ type, schema }) => ({ type, schema }))(zodOutputFormat(AnnotationsPart)),
};
const PARTS = ["assessment", "annotations"] as const;
/** Batch custom_id of one part of a pupil's marking (custom_id allows only letters, digits, - and _). */
const partId = (scriptId: string, part: MarkPart) => `${scriptId}_${part === "assessment" ? "a" : "b"}`;

export type TickSummary = { splitsStarted: number; marksStarted: number; splitsFinished: number; marksFinished: number; errors: string[] };

type SubmissionRow = {
  id: string;
  project_id: string;
  owner: string;
  guide_id: string | null;
  question_paper_keys: string;
  page_keys: string;
  batch_id: string | null;
  attempts: number;
};
type ScriptRow = {
  id: string;
  submission_id: string;
  project_id: string;
  owner: string;
  student_label: string;
  image_keys: string;
  batch_id: string | null;
  attempts: number;
  guide_id: string | null;
  question_paper_keys: string;
  coord_unit: string | null;
  use_teacher_marks: number | null;
};

const SCRIPT_SELECT = `SELECT s.id, s.submission_id, s.project_id, s.owner, s.student_label, s.image_keys, s.batch_id, s.attempts, s.coord_unit,
                              sub.guide_id, sub.question_paper_keys, sub.use_teacher_marks
                       FROM scripts s JOIN submissions sub ON sub.id = s.submission_id`;

class Budget {
  constructor(public left: number) {}
  take() {
    if (this.left <= 0) return false;
    this.left--;
    return true;
  }
}

/** True for errors worth retrying without counting an attempt (rate limits, overload, network). */
function isTransient(err: unknown) {
  if (err instanceof Anthropic.APIError) return err.status === undefined || err.status === 429 || err.status >= 500;
  return true;
}
const message = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 500);

export async function runMarkingTick(env: Env, client: BatchClient, cfg: MarkingConfig, now = () => Date.now()): Promise<TickSummary> {
  const db = env.DB;
  await ensureSchema(db);
  const summary: TickSummary = { splitsStarted: 0, marksStarted: 0, splitsFinished: 0, marksFinished: 0, errors: [] };
  const budget = new Budget(API_CALL_BUDGET);
  const iso = () => new Date(now()).toISOString();
  const stale = new Date(now() - STALE_CLAIM_MS).toISOString();

  // 1. Release claims left behind by a run that stopped before its batch was created.
  await db.batch([
    db
      .prepare("UPDATE submissions SET status = 'submitted', updated_at = ? WHERE status = 'splitting' AND batch_id IS NULL AND updated_at < ?")
      .bind(iso(), stale),
    db
      .prepare("UPDATE scripts SET status = 'queued', updated_at = ? WHERE status = 'marking' AND batch_id IS NULL AND updated_at < ?")
      .bind(iso(), stale),
  ]);

  // 2. Collect finished batches (oldest-checked first, so every batch gets its turn).
  const splitting = await db
    .prepare(
      `SELECT id, project_id, owner, guide_id, question_paper_keys, page_keys, batch_id, attempts FROM submissions
       WHERE status = 'splitting' AND batch_id IS NOT NULL ORDER BY COALESCE(checked_at, '') LIMIT 5`,
    )
    .all<SubmissionRow>();
  for (const sub of splitting.results) {
    try {
      if (!(await collect(sub.batch_id!, "submissions", sub.id, (rs) => applySplit(db, sub, rs[0], iso())))) continue;
      summary.splitsFinished++;
    } catch (err) {
      summary.errors.push(`split ${sub.id}: ${message(err)}`);
    }
  }
  const marking = await db
    .prepare(`${SCRIPT_SELECT} WHERE s.status = 'marking' AND s.batch_id IS NOT NULL ORDER BY COALESCE(s.checked_at, '') LIMIT 12`)
    .all<ScriptRow>();
  for (const script of marking.results) {
    try {
      if (!(await collect(script.batch_id!, "scripts", script.id, (rs) => applyMark(env, cfg, script, rs, iso())))) continue;
      summary.marksFinished++;
      await finishSubmissionIfDone(db, script.submission_id, iso());
    } catch (err) {
      summary.errors.push(`mark ${script.id}: ${message(err)}`);
    }
  }

  // 3. Start splitting newly submitted uploads.
  const submitted = await db
    .prepare(
      `SELECT id, project_id, owner, guide_id, question_paper_keys, page_keys, batch_id, attempts FROM submissions
       WHERE status = 'submitted' ORDER BY submitted_at LIMIT 3`,
    )
    .all<SubmissionRow>();
  for (const sub of submitted.results) {
    if (budget.left <= 0) break;
    const pageKeys = JSON.parse(sub.page_keys) as string[];
    if (pageKeys.length > MAX_SPLIT_PAGES) {
      await failSubmission(db, sub.id, `Too many pages in one upload (${pageKeys.length}). Upload at most ${MAX_SPLIT_PAGES} pages at a time.`, iso());
      continue;
    }
    if (!(await claim(db, "submissions", sub.id, "submitted", "splitting", iso()))) continue;
    const pages = await Promise.all(pageKeys.map(async (k) => ({ type: "url" as const, url: await signedFileUrl(cfg.publicUrl, cfg.secret, k, now()) })));
    const req = buildSplitRequest(pages, cfg.model, cfg.effort);
    if (await startBatch("submissions", sub.id, [{ custom_id: sub.id, params: { ...req, output_config: { effort: cfg.effort, format: SPLIT_FORMAT } } }]))
      summary.splitsStarted++;
  }

  // 4. Start marking queued scripts.
  const queued = await db.prepare(`${SCRIPT_SELECT} WHERE s.status = 'queued' ORDER BY s.created_at LIMIT 15`).all<ScriptRow>();
  for (const script of queued.results) {
    if (budget.left <= 0) break;
    const guide = getGuide(script.guide_id);
    if (!guide) {
      await failRow(db, "scripts", script.id, "This upload has no marking guide.", iso());
      continue;
    }
    if (!(await claim(db, "scripts", script.id, "queued", "marking", iso()))) continue;
    const url = (k: string) => signedFileUrl(cfg.publicUrl, cfg.secret, k, now()).then((u) => ({ type: "url" as const, url: u }));
    const pageKeys = JSON.parse(script.image_keys) as string[];
    const sizes = await Promise.all(pageKeys.map((k) => storedImageSize(env.FILES, k).catch(() => null)));
    // Pixels when every page's size is known (stated in the prompt), else thousandths of the page.
    const unit = sizes.every(Boolean) ? "px" : "permille";
    await db.prepare("UPDATE scripts SET coord_unit = ? WHERE id = ?").bind(unit, script.id).run();
    const questionPages = await Promise.all((JSON.parse(script.question_paper_keys) as string[]).map(url));
    const scriptPages = await Promise.all(pageKeys.map(url));
    const requests = PARTS.map((part) => {
      const req = buildMarkRequest({
        guide,
        questionPages,
        scriptPages,
        scriptPageSizes: unit === "px" ? sizes : undefined,
        pupilName: script.student_label,
        model: cfg.model,
        effort: cfg.effort,
        part,
        useTeacherMarks: script.use_teacher_marks === 1,
      });
      return { custom_id: partId(script.id, part), params: { ...req, output_config: { effort: cfg.effort, format: PART_FORMATS[part] } } };
    });
    if (await startBatch("scripts", script.id, requests)) summary.marksStarted++;
  }

  return summary;

  // ---- helpers that share the run's budget and summary

  /** Checks one batch. Returns true once its results (one per request in it) have been applied. */
  async function collect(batchId: string, table: "submissions" | "scripts", id: string, apply: (r: BatchResult[]) => Promise<void>) {
    if (!budget.take()) return false;
    await db.prepare(`UPDATE ${table} SET checked_at = ? WHERE id = ?`).bind(iso(), id).run();
    if ((await client.status(batchId)) !== "ended") return false;
    if (!budget.take()) return false;
    const mine: BatchResult[] = [];
    for await (const r of await client.results(batchId)) {
      if (r.custom_id === id || r.custom_id.startsWith(`${id}_`)) mine.push(r);
    }
    if (mine.length) await apply(mine);
    else await retryOrFail(db, table, id, batchId, "Claude returned no result for this item.", iso());
    return true;
  }

  async function startBatch(table: "submissions" | "scripts", id: string, requests: BatchRequest[]) {
    if (!budget.take()) {
      await release(db, table, id, null, iso());
      return false;
    }
    try {
      const batch = await client.create(requests);
      await db.prepare(`UPDATE ${table} SET batch_id = ?, updated_at = ? WHERE id = ?`).bind(batch.id, iso(), id).run();
      return true;
    } catch (err) {
      summary.errors.push(`start ${table} ${id}: ${message(err)}`);
      if (isTransient(err)) await release(db, table, id, message(err), iso());
      else await retryOrFail(db, table, id, null, `Could not send to Claude: ${message(err)}`, iso());
      return false;
    }
  }
}

// ---------------------------------------------------------------- state changes

async function claim(db: D1Database, table: "submissions" | "scripts", id: string, from: string, to: string, at: string) {
  const res = await db
    .prepare(`UPDATE ${table} SET status = ?, batch_id = NULL, updated_at = ? WHERE id = ? AND status = ?`)
    .bind(to, at, id, from)
    .run();
  return (res.meta?.changes ?? 0) === 1;
}

/** Hand a claimed row back to the queue without using up an attempt. */
async function release(db: D1Database, table: "submissions" | "scripts", id: string, error: string | null, at: string) {
  const back = table === "submissions" ? "submitted" : "queued";
  const busy = table === "submissions" ? "splitting" : "marking";
  await db
    .prepare(`UPDATE ${table} SET status = ?, batch_id = NULL, error = COALESCE(?, error), updated_at = ? WHERE id = ? AND status = ?`)
    .bind(back, error, at, id, busy)
    .run();
}

/** Count a failed attempt: queue again, or give up after MAX_ATTEMPTS. */
async function retryOrFail(db: D1Database, table: "submissions" | "scripts", id: string, batchId: string | null, error: string, at: string) {
  const back = table === "submissions" ? "submitted" : "queued";
  const busy = table === "submissions" ? "splitting" : "marking";
  await db
    .prepare(
      `UPDATE ${table} SET attempts = attempts + 1, error = ?, batch_id = NULL, updated_at = ?,
              status = CASE WHEN attempts + 1 >= ? THEN 'failed' ELSE ? END
       WHERE id = ? AND status = ? AND batch_id IS ?`,
    )
    .bind(error, at, MAX_ATTEMPTS, back, id, busy, batchId)
    .run();
}

async function failRow(db: D1Database, table: "submissions" | "scripts", id: string, error: string, at: string) {
  await db.prepare(`UPDATE ${table} SET status = 'failed', error = ?, updated_at = ? WHERE id = ?`).bind(error, at, id).run();
}
const failSubmission = (db: D1Database, id: string, error: string, at: string) => failRow(db, "submissions", id, error, at);

async function finishSubmissionIfDone(db: D1Database, submissionId: string, at: string) {
  await db
    .prepare(
      `UPDATE submissions SET status = 'done', updated_at = ?
       WHERE id = ? AND status = 'split'
         AND NOT EXISTS (SELECT 1 FROM scripts WHERE submission_id = ? AND status IN ('queued', 'marking'))`,
    )
    .bind(at, submissionId, submissionId)
    .run();
}

/** Where a pupil's report versions are stored. Reports from before versioning sit at `${prefix}.json`. */
export const reportPrefix = (projectId: string, scriptId: string) => `reports/${projectId}/${scriptId}`;

/** The JSON object in a reply, ignoring any code fence or stray text around it. */
export function extractJson(text: string) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  return start >= 0 && end > start ? text.slice(start, end + 1) : text;
}

/** Pulls the structured JSON out of a batch result, or explains why there isn't any. */
function readOutput(r: BatchResult): { ok: true; json: unknown } | { ok: false; error: string; retry: boolean } {
  const res = r.result;
  if (res.type === "expired") return { ok: false, error: "Claude did not get to this within 24 hours.", retry: true };
  if (res.type === "canceled") return { ok: false, error: "The marking request was cancelled.", retry: true };
  if (res.type === "errored") {
    const e = res.error.error;
    return { ok: false, error: `Claude error: ${e.type}: ${e.message}`, retry: true };
  }
  const msg = res.message;
  if (msg.stop_reason === "refusal") return { ok: false, error: "Claude declined to process these pages.", retry: false };
  if (msg.stop_reason === "max_tokens") return { ok: false, error: "Claude's answer was cut off (too long).", retry: true };
  const text = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  return parseJsonReply(text);
}

/** Parses the JSON in a reply; small slips (e.g. an unescaped quote) are repaired before giving up. */
export function parseJsonReply(text: string): { ok: true; json: unknown } | { ok: false; error: string; retry: boolean } {
  const body = extractJson(text);
  try {
    return { ok: true, json: JSON.parse(body) };
  } catch {
    try {
      const json: unknown = JSON.parse(jsonrepair(body));
      if (json && typeof json === "object") return { ok: true, json };
    } catch {
      // not repairable
    }
    return { ok: false, error: "Claude's answer was not valid JSON.", retry: true };
  }
}

function sumUsage(list: Anthropic.Usage[]) {
  const n = (v: number | null | undefined) => v ?? 0;
  return {
    input_tokens: list.reduce((a, u) => a + n(u.input_tokens), 0),
    output_tokens: list.reduce((a, u) => a + n(u.output_tokens), 0),
    cache_creation_input_tokens: list.reduce((a, u) => a + n(u.cache_creation_input_tokens), 0),
    cache_read_input_tokens: list.reduce((a, u) => a + n(u.cache_read_input_tokens), 0),
    output_tokens_details: {
      thinking_tokens: list.reduce((a, u) => a + n((u as { output_tokens_details?: { thinking_tokens?: number } }).output_tokens_details?.thinking_tokens), 0),
    },
    parts: list.length,
  };
}

/** Keeps the raw reply of a failed attempt, so failures can be diagnosed (GET /api/scripts/:id/debug). */
async function saveFailedReply(env: Env, scriptId: string, owner: string, r: BatchResult, error: string) {
  const res = r.result;
  const meta = res.type === "succeeded" ? { stop_reason: res.message.stop_reason, usage: res.message.usage } : { result: res.type };
  const text = res.type === "succeeded" ? res.message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("") : "";
  await env.FILES.put(`debug/scripts/${scriptId}.txt`, `${new Date().toISOString()}\n${error}\n${JSON.stringify(meta)}\n\n${text}`, {
    httpMetadata: { contentType: "text/plain; charset=utf-8" },
    customMetadata: { owner },
  });
}

async function applySplit(db: D1Database, sub: SubmissionRow, r: BatchResult, at: string) {
  const out = readOutput(r);
  const parsed = out.ok ? SplitResult.safeParse(out.json) : null;
  if (!out.ok || !parsed?.success) {
    const error = out.ok ? "Claude's page sorting did not match the expected format." : out.error;
    if (out.ok || out.retry) await retryOrFail(db, "submissions", sub.id, sub.batch_id, error, at);
    else await failRow(db, "submissions", sub.id, error, at);
    return;
  }
  const split = parsed.data;
  const pageKeys = JSON.parse(sub.page_keys) as string[];
  const used = new Set<number>();
  const pupils = split.pupils
    .map((p) => {
      // Keep only real page numbers, each used once, in Claude's reading order.
      const pages = p.pages.filter((n) => {
        if (!Number.isInteger(n) || n < 1 || n > pageKeys.length || used.has(n)) return false;
        used.add(n);
        return true;
      });
      return { ...p, pages };
    })
    .filter((p) => p.pages.length > 0);
  if (pupils.length === 0) {
    await retryOrFail(db, "submissions", sub.id, sub.batch_id, "Claude could not find any pupil's script in these pages.", at);
    return;
  }

  const notes = [split.notes.trim()];
  const leftOver = pageKeys.map((_, i) => i + 1).filter((n) => !used.has(n));
  if (leftOver.length) notes.push(`Pages not given to any pupil: ${leftOver.join(", ")}.`);
  const lowConfidence = pupils.filter((p) => p.confidence === "low").length;
  if (lowConfidence) notes.push(`${lowConfidence} pupil${lowConfidence === 1 ? "'s" : "s'"} pages or name need checking.`);

  // One atomic batch; every insert only happens if the submission is still waiting on this split.
  const guard = "WHERE EXISTS (SELECT 1 FROM submissions WHERE id = ? AND status = 'splitting' AND batch_id = ?)";
  await db.batch([
    ...pupils.map((p, i) =>
      db
        .prepare(
          `INSERT INTO scripts (id, submission_id, project_id, owner, student_label, class_label, image_keys, page_numbers,
                                split_confidence, status, created_at, updated_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ? ${guard}`,
        )
        .bind(
          crypto.randomUUID(),
          sub.id,
          sub.project_id,
          sub.owner,
          p.name?.trim() || `Pupil ${i + 1}`,
          p.class?.trim() || null,
          JSON.stringify(p.pages.map((n) => pageKeys[n - 1])),
          JSON.stringify(p.pages),
          p.confidence,
          // created_at keeps the pupils in the order Claude listed them.
          new Date(Date.parse(at) + i).toISOString(),
          at,
          sub.id,
          sub.batch_id,
        ),
    ),
    db
      .prepare("UPDATE submissions SET status = 'split', split_notes = ?, error = NULL, updated_at = ? WHERE id = ? AND status = 'splitting' AND batch_id = ?")
      .bind(notes.filter(Boolean).join(" "), at, sub.id, sub.batch_id),
  ]);
}

async function applyMark(env: Env, cfg: MarkingConfig, script: ScriptRow, results: BatchResult[], at: string) {
  const db = env.DB;
  const guide = getGuide(script.guide_id) as Guide;
  const [c, l] = guide.components;
  const byPart = (part: MarkPart) => results.find((x) => x.custom_id === partId(script.id, part)) ?? null;

  // Read both parts; the first problem found decides what happens (one failed part means re-marking both).
  let error: string | null = null;
  let retry = true;
  let failed: BatchResult | null = null;
  const parse = <T>(part: MarkPart, schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false } }): T | null => {
    const r = byPart(part);
    if (error) return null;
    if (!r) {
      error = "Claude returned only part of the report.";
      return null;
    }
    const out = readOutput(r);
    if (!out.ok) {
      ({ error, retry } = out);
      failed = r;
      return null;
    }
    const parsed = schema.safeParse(out.json);
    if (!parsed.success) {
      error = "Claude's report did not match the expected format.";
      failed = r;
      return null;
    }
    return parsed.data;
  };
  const assessment = parse<AssessmentPart>("assessment", AssessmentPart);
  const annotations = parse<AnnotationsPart>("annotations", AnnotationsPart);

  let report: MarkingReport | null = null;
  if (assessment && annotations) {
    const combined = combineParts(guide, assessment, annotations);
    if (typeof combined === "string") error = combined;
    else report = combined;
  }
  if (error || !report) {
    const show = failed ?? results[0];
    if (show) await saveFailedReply(env, script.id, script.owner, show, error ?? "Unknown error").catch(() => {});
    if (retry) await retryOrFail(db, "scripts", script.id, script.batch_id, error ?? "Unknown error", at);
    else await failRow(db, "scripts", script.id, error ?? "Unknown error", at);
    return;
  }

  // Token usage of both parts together.
  const usage = sumUsage(results.flatMap((x) => (x.result.type === "succeeded" ? [x.result.message.usage] : [])));
  // Every marking is kept as its own version; the reports row points at the latest.
  const fileKey = `${reportPrefix(script.project_id, script.id)}/${at.replace(/[:.]/g, "-")}.json`;
  await env.FILES.put(
    fileKey,
    JSON.stringify({ model: cfg.model, effort: cfg.effort, guideId: guide.id, guideVersion: guide.version, markedAt: at, coordinates: script.coord_unit ?? undefined, usage, report }),
    {
      httpMetadata: { contentType: "application/json" },
      customMetadata: {
        owner: script.owner,
        model: cfg.model,
        markedAt: at,
        content: String(report.content.mark),
        language: String(report.language.mark),
      },
    },
  );
  const scores = {
    content: { mark: report.content.mark, outOf: c.marks, band: report.content.band },
    language: { mark: report.language.mark, outOf: l.marks, band: report.language.band },
  };
  const comments = { content: report.content.comment, language: report.language.comment };
  const asText = (title: string, c: Comment) =>
    [`${title}`, ...c.good.map((g) => `+ ${g}`), ...c.improve.map((i) => `- ${i}`), ...c.suggestions.map((s) => `> ${s}`)].join("\n");
  const feedback = [asText("Content", comments.content), asText("Language", comments.language)].join("\n\n");
  await db.batch([
    db
      .prepare(
        `INSERT INTO reports (id, script_id, project_id, owner, student_label, scores, total, feedback_md, comments, summary, file_key, model, rubric_version, created_at, updated_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM scripts WHERE id = ? AND status = 'marking' AND batch_id = ?)
         ON CONFLICT (script_id) DO UPDATE SET scores = excluded.scores, total = excluded.total, feedback_md = excluded.feedback_md, comments = excluded.comments,
           summary = excluded.summary, approved_at = NULL,
           file_key = excluded.file_key, model = excluded.model, rubric_version = excluded.rubric_version,
           edited_by_teacher = 0, updated_at = excluded.updated_at`,
      )
      .bind(
        crypto.randomUUID(),
        script.id,
        script.project_id,
        script.owner,
        script.student_label,
        JSON.stringify(scores),
        report.content.mark + report.language.mark,
        feedback,
        JSON.stringify(comments),
        report.summary,
        fileKey,
        cfg.model,
        guide.version,
        at,
        at,
        script.id,
        script.batch_id,
      ),
    db
      .prepare("UPDATE scripts SET status = 'done', error = NULL, updated_at = ? WHERE id = ? AND status = 'marking' AND batch_id = ?")
      .bind(at, script.id, script.batch_id),
  ]);
}
