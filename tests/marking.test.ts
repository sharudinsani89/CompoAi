import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../worker/src/index";
import type { BatchClient, BatchRequest, BatchResult, MarkingConfig } from "../worker/src/marking/pipeline";
import { MAX_ATTEMPTS, parseJsonReply, runMarkingTick } from "../worker/src/marking/pipeline";
import type { MarkingReport, SplitResult } from "../worker/src/marking/schema";
import { signedFileUrl, verifyFileToken } from "../worker/src/marking/signed-url";
import type { Env } from "../worker/src/types";
import { as, SECRET, testEnv } from "./helpers/session";

const P56 = "p5-p6-continuous-writing";
const cfg: MarkingConfig = { model: "claude-haiku-5-5", effort: "medium", publicUrl: "https://compo.test", secret: SECRET };

/** In-memory Message Batches API. Tests decide each batch's outcome with `finish`. */
class FakeBatches implements BatchClient {
  batches = new Map<string, { requests: BatchRequest[]; ended: boolean; results: BatchResult[] }>();
  n = 0;
  failNextCreate: Error | null = null;
  async create(requests: BatchRequest[]) {
    if (this.failNextCreate) {
      const e = this.failNextCreate;
      this.failNextCreate = null;
      throw e;
    }
    const id = `batch_${++this.n}`;
    this.batches.set(id, { requests, ended: false, results: [] });
    return { id };
  }
  async status(id: string) {
    return this.batches.get(id)!.ended ? ("ended" as const) : ("in_progress" as const);
  }
  async results(id: string) {
    const results = this.batches.get(id)!.results;
    return (async function* () {
      yield* results;
    })();
  }
  pending() {
    return [...this.batches.entries()].filter(([, b]) => !b.ended);
  }
  /** Ends a batch. A full report is split into the two parts its requests ask for (custom_id _a / _b). */
  finish(id: string, output: unknown, stop: "end_turn" | "max_tokens" = "end_turn") {
    const b = this.batches.get(id)!;
    b.ended = true;
    b.results = b.requests.map((req) => this.result(req.custom_id, partOf(req.custom_id, output), stop));
  }
  private result(custom_id: string, output: unknown, stop: "end_turn" | "max_tokens") {
    return {
        custom_id,
        result: {
          type: "succeeded",
          message: {
            id: "msg",
            type: "message",
            role: "assistant",
            model: cfg.model,
            stop_reason: stop,
            stop_sequence: null,
            content: [{ type: "text", text: typeof output === "string" ? output : JSON.stringify(output), citations: null }],
            usage: { input_tokens: 10, output_tokens: 20 },
          },
        },
      } as unknown as BatchResult;
  }
  error(id: string) {
    const b = this.batches.get(id)!;
    b.ended = true;
    b.results = [
      { custom_id: b.requests[0].custom_id, result: { type: "errored", error: { type: "error", error: { type: "overloaded_error", message: "busy" } } } } as unknown as BatchResult,
    ];
  }
}

/** What a part request would return, given a full report: _a = assessment, _b = annotations, else everything. */
function partOf(customId: string, output: unknown) {
  if (typeof output !== "object" || output === null || !("content" in output)) return output;
  const r = output as MarkingReport;
  if (customId.endsWith("_a")) {
    const content: Partial<MarkingReport["content"]> = { ...r.content };
    const language: Partial<MarkingReport["language"]> = { ...r.language };
    delete content.mark;
    delete content.band;
    delete language.mark;
    delete language.band;
    return { pupil_name: r.pupil_name, summary: r.summary, provisional_note: r.provisional_note, content, language };
  }
  if (customId.endsWith("_b")) {
    return { positives: r.positives, corrections: r.corrections, optional_refinements: r.optional_refinements, uncertain_readings: r.uncertain_readings };
  }
  return output;
}

const strand = (mark: number) => ({ mark, reason: "r" });
const report = (name: string, content: number, language: number): MarkingReport => ({
  pupil_name: name,
  summary: "A complete story held back by tense slips.",
  provisional_note: null,
  content: { mark: content, band: "B3", strands: { relevance: strand(content), development_and_interest: strand(content) }, reason: "r", comment: { good: ["Clear plot."], improve: ["The ending is rushed."], suggestions: ["In the last paragraph, add how Ann felt."] }, theme_and_requirements: "t", picture_use: "wallet", strengths: [], gaps: [] },
  language: { mark: language, band: "B3", strands: { accuracy: strand(language), range: strand(language), organisation: strand(language) }, reason: "r", comment: { good: ["Vivid verbs."], improve: ["Tense slips."], suggestions: ["Check every verb is in the past tense."] } },
  positives: [],
  corrections: [
    {
      id: "E01",
      refs: ["P1 L2"],
      original: "walk",
      correction: "walked",
      category: "tense",
      severity: "M",
      effect: "e",
      student_note: "'walk' → 'walked'.",
      locations: [{ page: 1, x0: 100, y0: 200, x1: 300, y1: 230 }],
    },
  ],
  optional_refinements: [],
  uncertain_readings: [],
});

let env: Partial<Env>;
let fake: FakeBatches;
beforeEach(async () => {
  env = await testEnv();
  fake = new FakeBatches();
});

const tick = () => runMarkingTick(env as Env, fake, cfg);
async function call(method: string, path: string, body?: unknown, user = "alice") {
  return app.request(`/api${path}`, await as(user, { method, body: body === undefined ? undefined : JSON.stringify(body) }), env);
}
async function submitUpload(pages: number) {
  const open = (await (await call("POST", "/submissions", { newProjectTitle: "5A Honesty", guideId: P56 })).json()) as {
    submission: { id: string; projectId: string };
  };
  const { id, projectId } = open.submission;
  const put = async (kind: string, i: number) =>
    app.request(`/api/submissions/${id}/files/${kind}/${i}`, await as("alice", { method: "PUT", body: new Uint8Array([0xff, 0xd8, i]), headers: { "content-type": "image/jpeg" } }), env);
  await put("question", 1);
  for (let i = 1; i <= pages; i++) await put("page", i);
  expect((await call("POST", `/submissions/${id}/submit`, { questionPages: 1, scriptPages: pages })).status).toBe(200);
  return { id, projectId };
}
type Detail = {
  project: { compositionCount: number };
  submissions: {
    status: string;
    splitNotes: string | null;
    error: string | null;
    scripts: { id: string; name: string; pages: number[]; status: string; total: number | null; error: string | null; scores: { content: { mark: number } } | null; approved?: boolean; summary?: string | null }[];
  }[];
};
const detail = async (projectId: string) => (await (await call("GET", `/projects/${projectId}`)).json()) as Detail;

describe("marking pipeline", () => {
  it("splits a shuffled upload into pupils, marks each, and stores reports", async () => {
    const { projectId } = await submitUpload(7);

    // Tick 1: the split batch goes out with every page as a signed link.
    expect(await tick()).toMatchObject({ splitsStarted: 1, marksStarted: 0 });
    const [[splitId, splitBatch]] = fake.pending();
    const req = splitBatch.requests[0].params;
    expect(req.model).toBe("claude-haiku-5-5");
    expect(req.output_config).toMatchObject({ effort: "medium", format: { type: "json_schema" } });
    const images = (req.messages[0].content as { type: string; source?: { type: string; url: string } }[]).filter((b) => b.type === "image");
    expect(images).toHaveLength(7);
    expect(images[0].source!.url).toMatch(/^https:\/\/compo\.test\/api\/signed\//);
    expect((await detail(projectId)).submissions[0].status).toBe("splitting");

    // Nothing changes while the batch runs.
    expect(await tick()).toMatchObject({ splitsStarted: 0, splitsFinished: 0 });

    const split: SplitResult = {
      pupils: [
        { name: "Alishah", class: "5RP", pages: [6, 2, 5], confidence: "high", evidence: "header on 6" },
        { name: "Genevieve", class: "5RP", pages: [4, 3, 1, 7, 99, 3], confidence: "low", evidence: "header on 4" },
      ],
      unassigned_pages: [],
      notes: "",
    };
    fake.finish(splitId, split);

    // Tick 2: the split is applied and both scripts go out for marking.
    expect(await tick()).toMatchObject({ splitsFinished: 1, marksStarted: 2 });
    let d = await detail(projectId);
    expect(d.project.compositionCount).toBe(2);
    expect(d.submissions[0].status).toBe("split");
    // Invalid (99) and repeated (3) page numbers are dropped.
    expect(d.submissions[0].scripts.map((s) => [s.name, s.pages, s.status])).toEqual([
      ["Alishah", [6, 2, 5], "marking"],
      ["Genevieve", [4, 3, 1, 7], "marking"],
    ]);
    expect(d.submissions[0].splitNotes).toMatch(/1 pupil's pages or name need checking/);

    // Marking request: question paper first (cached), then the pupil's pages in reading order.
    const markBatches = fake.pending();
    const markReq = markBatches.find(([, b]) => b.requests[0].custom_id.startsWith(d.submissions[0].scripts[0].id))![1].requests[0].params;
    const urls = (markReq.messages[0].content as { type: string; source?: { url: string } }[]).flatMap((b) => (b.type === "image" ? [b.source!.url] : []));
    const keys = await Promise.all(urls.map((u) => verifyFileToken(SECRET, u.split("/api/signed/")[1])));
    expect(keys.map((k) => k!.split("/").slice(-2).join("/"))).toEqual(["question/001.jpg", "page/006.jpg", "page/002.jpg", "page/005.jpg"]);

    for (const [bid, b] of markBatches) {
      const name = d.submissions[0].scripts.find((s) => b.requests[0].custom_id.startsWith(s.id))!.name;
      fake.finish(bid, name === "Alishah" ? report(name, 14, 14) : report(name, 13, 12));
    }
    expect(await tick()).toMatchObject({ marksFinished: 2 });
    d = await detail(projectId);
    expect(d.submissions[0].status).toBe("done");
    expect(d.submissions[0].scripts.map((s) => [s.name, s.status, s.total, s.scores?.content.mark])).toEqual([
      ["Alishah", "done", 28, 14],
      ["Genevieve", "done", 25, 13],
    ]);

    // The full report, page photos and approval are available to the owner only.
    const sid = d.submissions[0].scripts[0].id;
    const res = await call("GET", `/scripts/${sid}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      script: { name: string; pageCount: number; uploadedPages: number[]; guide: { totalMarks: number }; approvedAt: string | null };
      marking: { report: MarkingReport; model: string };
    };
    expect(body.script).toMatchObject({ name: "Alishah", pageCount: 3, uploadedPages: [6, 2, 5], guide: { totalMarks: 36 }, approvedAt: null });
    expect(body.marking.report.content.mark).toBe(14);
    expect(body.marking.report.corrections[0].locations[0]).toEqual({ page: 1, x0: 100, y0: 200, x1: 300, y1: 230 });
    expect(body.marking.model).toBe("claude-haiku-5-5");

    const page1 = await call("GET", `/scripts/${sid}/pages/1`); // reading order: uploaded page 6
    expect(new Uint8Array(await page1.arrayBuffer())).toEqual(new Uint8Array([0xff, 0xd8, 6]));
    expect((await call("GET", `/scripts/${sid}/pages/4`)).status).toBe(404);

    expect((await call("POST", `/scripts/${sid}/approve`, { approved: true }, "bob")).status).toBe(404);
    expect((await call("POST", `/scripts/${sid}/approve`, { approved: true })).status).toBe(200);
    expect((await detail(projectId)).submissions[0].scripts[0]).toMatchObject({ approved: true, summary: expect.stringMatching(/complete story/) });
    for (const path of [`/scripts/${sid}`, `/scripts/${sid}/pages/1`]) expect((await call("GET", path, undefined, "bob")).status).toBe(404);
  });

  it("retries bad or failed results, then gives up after the attempt limit", async () => {
    const { projectId } = await submitUpload(1);
    await tick();
    fake.finish(fake.pending()[0][0], { pupils: [{ name: "Ann", class: null, pages: [1], confidence: "high", evidence: "" }], unassigned_pages: [], notes: "" });
    await tick();

    // Attempt 1: invalid JSON. Attempt 2: cut off. Attempt 3: mark out of range.
    const outcomes: ((id: string) => void)[] = [
      (id) => fake.finish(id, "not json"),
      (id) => fake.finish(id, report("Ann", 10, 10), "max_tokens"),
      (id) => fake.finish(id, report("Ann", 30, 10)),
    ];
    for (const [i, outcome] of outcomes.entries()) {
      const pending = fake.pending();
      expect(pending).toHaveLength(1);
      outcome(pending[0][0]);
      await tick();
      const s = (await detail(projectId)).submissions[0].scripts[0];
      expect(s.status).toBe(i + 1 >= MAX_ATTEMPTS ? "failed" : "marking"); // re-queued and re-sent in the same tick
    }
    const s = (await detail(projectId)).submissions[0].scripts[0];
    expect(s.error).toMatch(/outside the allowed range/);
    expect(fake.pending()).toHaveLength(0);
  });

  it("re-queues after a Claude error and keeps going after a temporary send failure", async () => {
    const { projectId } = await submitUpload(1);
    fake.failNextCreate = new Error("network down");
    expect(await tick()).toMatchObject({ splitsStarted: 0 });
    expect((await detail(projectId)).submissions[0].status).toBe("submitted");

    await tick();
    fake.error(fake.pending()[0][0]);
    await tick(); // errored → re-queued → re-sent
    expect(fake.pending()).toHaveLength(1);
    expect((await detail(projectId)).submissions[0]).toMatchObject({ status: "splitting", error: expect.stringMatching(/overloaded/) });
  });

  it("does nothing for uploads that are still in progress", async () => {
    await call("POST", "/submissions", { newProjectTitle: "Unfinished", guideId: P56 });
    expect(await tick()).toEqual({ splitsStarted: 0, marksStarted: 0, splitsFinished: 0, marksFinished: 0, errors: [] });
  });
});

describe("signed photo links", () => {
  it("serve the photo without a login, and reject tampered or expired links", async () => {
    const { id } = await submitUpload(1);
    const key = `submissions/${id}/page/001.jpg`;
    const url = await signedFileUrl("https://compo.test/", SECRET, key);
    const token = url.split("/api/signed/")[1];
    const ok = await app.request(`/api/signed/${token}`, {}, env);
    expect(ok.status).toBe(200);
    expect(new Uint8Array(await ok.arrayBuffer())).toEqual(new Uint8Array([0xff, 0xd8, 1]));

    const [k, exp, sig] = token.split(".");
    const other = btoa(`submissions/${id}/question/001.jpg`).replace(/=+$/, "");
    expect((await app.request(`/api/signed/${other}.${exp}.${sig}`, {}, env)).status).toBe(403);
    expect((await app.request(`/api/signed/${k}.${Number(exp) + 1}.${sig}`, {}, env)).status).toBe(403);
    expect(await verifyFileToken(SECRET, token, Number(exp) + 1)).toBeNull();
  });

  it("refuses more script pages than Claude can sort in one go", async () => {
    const open = (await (await call("POST", "/submissions", { newProjectTitle: "Big", guideId: P56 })).json()) as { submission: { id: string } };
    const res = await call("POST", `/submissions/${open.submission.id}/submit`, { questionPages: 1, scriptPages: 101 });
    expect(res.status).toBe(400);
  });
});

describe("retry", () => {
  it("re-queues a failed pupil and sends it again, and marking prompts carry the report schema", async () => {
    const { projectId } = await submitUpload(1);
    await tick();
    fake.finish(fake.pending()[0][0], { pupils: [{ name: "Ann", class: null, pages: [1], confidence: "high", evidence: "" }], unassigned_pages: [], notes: "" });
    await tick();
    // Two strict structured requests per pupil: the assessment and the annotations.
    const reqs = fake.pending()[0][1].requests;
    expect(reqs.map((r) => r.custom_id.slice(-2))).toEqual(["_a", "_b"]);
    expect(reqs.every((r) => (r.params.output_config as { format?: { type: string } }).format?.type === "json_schema")).toBe(true);
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      fake.finish(fake.pending()[0][0], "nope");
      await tick();
    }
    const sid = (await detail(projectId)).submissions[0].scripts[0].id;
    expect((await detail(projectId)).submissions[0].scripts[0].status).toBe("failed");
    expect((await call("POST", `/scripts/${sid}/retry`, undefined, "bob")).status).toBe(409);
    expect((await call("POST", `/scripts/${sid}/retry`)).status).toBe(200);
    await tick();
    fake.finish(fake.pending()[0][0], "```json\n" + JSON.stringify(report("Ann", 12, 11)) + "\n```");
    await tick();
    expect((await detail(projectId)).submissions[0]).toMatchObject({ status: "done", scripts: [expect.objectContaining({ status: "done", total: 23 })] });
  });
});

describe("reading replies", () => {
  it("repairs a pupil's unescaped speech marks and ignores a code fence", () => {
    const bad = '```json\n{"quote": "Lily asked "Is this yours?" softly", "n": 1}\n```';
    expect(parseJsonReply(bad)).toMatchObject({ ok: true, json: { n: 1 } });
    expect(parseJsonReply("no json here")).toMatchObject({ ok: false, retry: true });
  });

  it("keeps the raw reply of a failed attempt for the owner to inspect", async () => {
    const { projectId } = await submitUpload(1);
    await tick();
    fake.finish(fake.pending()[0][0], { pupils: [{ name: "Ann", class: null, pages: [1], confidence: "high", evidence: "" }], unassigned_pages: [], notes: "" });
    await tick();
    fake.finish(fake.pending()[0][0], '{"content": {"mark": ');
    await tick();
    const sid = (await detail(projectId)).submissions[0].scripts[0].id;
    const res = await call("GET", `/scripts/${sid}/debug`);
    expect(res.status).toBe(200);
    expect(await res.text()).toMatch(/report did not match|not valid JSON[\s\S]*"content"/);
    expect((await call("GET", `/scripts/${sid}/debug`, undefined, "bob")).status).toBe(404);
  });
});

describe("photo positions", () => {
  it("reads photo sizes from file headers", async () => {
    const { imageSize } = await import("../worker/src/marking/image-size");
    // Minimal JPEG: SOI, APP0 (len 16), SOF0 with height 2000 and width 1125.
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...new Array(14).fill(0), 0xff, 0xc0, 0, 17, 8, 0x07, 0xd0, 0x04, 0x65, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(imageSize(jpeg)).toEqual({ width: 1125, height: 2000 });
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47]);
    new DataView(png.buffer).setUint32(16, 800);
    new DataView(png.buffer).setUint32(20, 600);
    expect(imageSize(png)).toEqual({ width: 800, height: 600 });
    expect(imageSize(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it("normalises pixel boxes to the page and detects the unit of older reports", async () => {
    const { collectNotes, coordinateUnit } = await import("../web/src/lib/annotate");
    const r = report("Ann", 10, 10);
    r.corrections[0].locations = [{ page: 1, x0: 40, y0: 845, x1: 195, y1: 1890 }];
    expect(coordinateUnit(r)).toBe("px");
    expect(coordinateUnit(r, "permille")).toBe("permille");
    const { placed } = collectNotes(r, [{ width: 1125, height: 2000 }], "px");
    expect(placed[0].loc).toMatchObject({ x0: 1000 * (40 / 1125), y0: 422.5, y1: 945 });
  });
});

describe("re-mark", () => {
  it("re-queues a marked pupil, keeps the old report until replaced, and records the box unit", async () => {
    const { projectId } = await submitUpload(1);
    await tick();
    fake.finish(fake.pending()[0][0], { pupils: [{ name: "Ann", class: null, pages: [1], confidence: "high", evidence: "" }], unassigned_pages: [], notes: "" });
    await tick();
    fake.finish(fake.pending()[0][0], report("Ann", 10, 10));
    await tick();
    const sid = (await detail(projectId)).submissions[0].scripts[0].id;
    // The fake photo has no readable size, so boxes were asked for in thousandths.
    expect(((await (await call("GET", `/scripts/${sid}`)).json()) as { marking: { coordinates: string } }).marking.coordinates).toBe("permille");
    expect((await call("POST", `/scripts/${sid}/remark`, undefined, "bob")).status).toBe(409);
    expect((await call("POST", `/scripts/${sid}/remark`)).status).toBe(200);
    expect((await call("POST", `/scripts/${sid}/remark`)).status).toBe(409); // already queued
    expect((await call("GET", `/scripts/${sid}`)).status).toBe(200); // old report still readable
    await tick();
    fake.finish(fake.pending()[0][0], report("Ann", 12, 13));
    await tick();
    expect((await detail(projectId)).submissions[0].scripts[0]).toMatchObject({ status: "done", total: 25 });
  });
});

describe("sharing and deleting", () => {
  async function markedProject() {
    const { id, projectId } = await submitUpload(2);
    await tick();
    fake.finish(fake.pending()[0][0], {
      pupils: [
        { name: "Ann", class: null, pages: [1], confidence: "high", evidence: "" },
        { name: "Ben", class: null, pages: [2], confidence: "high", evidence: "" },
      ],
      unassigned_pages: [],
      notes: "",
    });
    await tick();
    for (const [bid] of fake.pending()) fake.finish(bid, report("X", 10, 10));
    await tick();
    const scripts = (await detail(projectId)).submissions[0].scripts;
    return { id, projectId, scripts };
  }

  it("lets a teacher it's shared with view, approve and re-mark, but only the owner shares and deletes", async () => {
    const { id, projectId, scripts } = await markedProject();
    expect((await call("GET", `/projects/${projectId}`, undefined, "bob")).status).toBe(404);
    expect((await call("POST", `/projects/${projectId}/members`, { username: "nobody" })).status).toBe(400);
    expect((await call("POST", `/projects/${projectId}/members`, { username: "Bob" })).status).toBe(201);

    const list = (await (await call("GET", "/projects", undefined, "bob")).json()) as { projects: { id: string; role: string; owner: string }[] };
    expect(list.projects).toEqual([expect.objectContaining({ id: projectId, role: "member", owner: "alice" })]);
    const d = (await (await call("GET", `/projects/${projectId}`)).json()) as { members: string[] };
    expect(d.members).toEqual(["bob"]);

    const sid = scripts[0].id;
    expect((await call("GET", `/scripts/${sid}`, undefined, "bob")).status).toBe(200);
    expect((await call("GET", `/scripts/${sid}/pages/1`, undefined, "bob")).status).toBe(200);
    expect((await call("GET", `/submissions/${id}/files/page/1`, undefined, "bob")).status).toBe(200);
    expect((await call("POST", `/scripts/${sid}/approve`, { approved: true }, "bob")).status).toBe(200);
    expect((await call("POST", `/scripts/${sid}/remark`, undefined, "bob")).status).toBe(200);
    // Bob can add scripts to the shared project; the upload belongs to the project.
    expect((await call("POST", "/submissions", { projectId }, "bob")).status).toBe(201);

    expect((await call("POST", `/projects/${projectId}/members`, { username: "alice" }, "bob")).status).toBe(403);
    expect((await call("DELETE", `/scripts/${scripts[1].id}`, undefined, "bob")).status).toBe(403);
    expect((await call("DELETE", `/submissions/${id}`, undefined, "bob")).status).toBe(403);

    expect((await call("DELETE", `/projects/${projectId}/members/bob`)).status).toBe(200);
    expect((await call("GET", `/scripts/${sid}`, undefined, "bob")).status).toBe(404);
  });

  it("deletes a pupil, and a whole upload with its photos and reports", async () => {
    const { id, projectId, scripts } = await markedProject();
    const files = () => [...(env.FILES as unknown as { store: Map<string, unknown> }).store.keys()];
    expect(files().filter((k) => k.startsWith("reports/"))).toHaveLength(2);

    expect((await call("DELETE", `/scripts/${scripts[0].id}`)).status).toBe(200);
    let d = await detail(projectId);
    expect(d.submissions[0].scripts.map((s) => s.name)).toEqual(["Ben"]);
    expect(files().filter((k) => k.startsWith("reports/"))).toHaveLength(1);

    expect((await call("DELETE", `/submissions/${id}`)).status).toBe(200);
    d = await detail(projectId);
    expect(d.submissions).toEqual([]);
    expect(files().filter((k) => k.includes(id) || k.startsWith("reports/"))).toEqual([]);
  });
});

describe("report versions", () => {
  it("keeps every marking as a version and can show an earlier one", async () => {
    const { projectId } = await submitUpload(1);
    await tick();
    fake.finish(fake.pending()[0][0], { pupils: [{ name: "Ann", class: null, pages: [1], confidence: "high", evidence: "" }], unassigned_pages: [], notes: "" });
    await tick();
    fake.finish(fake.pending()[0][0], report("Ann", 10, 11));
    await tick();
    const sid = (await detail(projectId)).submissions[0].scripts[0].id;
    await call("POST", `/scripts/${sid}/remark`);
    await tick();
    fake.finish(fake.pending()[0][0], report("Ann", 13, 12));
    await tick();

    const { versions } = (await (await call("GET", `/scripts/${sid}/versions`)).json()) as {
      versions: { version: string; content: number; language: number; current: boolean; model: string }[];
    };
    expect(versions.map((v) => [v.content, v.language, v.current])).toEqual([
      [13, 12, true],
      [10, 11, false],
    ]);
    const old = (await (await call("GET", `/scripts/${sid}?version=${versions[1].version}`)).json()) as { marking: { report: MarkingReport } };
    expect(old.marking.report.content.mark).toBe(10);
    expect((await call("GET", `/scripts/${sid}?version=../x`)).status).toBe(400);
    expect((await call("GET", `/scripts/${sid}/versions`, undefined, "bob")).status).toBe(404);
    expect((await detail(projectId)).submissions[0].scripts[0].total).toBe(25);
  });
});

describe("restoring a saved report", () => {
  it("adds it as an earlier version without changing the current marks (owner only)", async () => {
    const { projectId } = await submitUpload(1);
    await tick();
    fake.finish(fake.pending()[0][0], { pupils: [{ name: "Ann", class: null, pages: [1], confidence: "high", evidence: "" }], unassigned_pages: [], notes: "" });
    await tick();
    fake.finish(fake.pending()[0][0], report("Ann", 12, 12));
    await tick();
    const sid = (await detail(projectId)).submissions[0].scripts[0].id;
    const saved = { model: "claude-haiku-5-5", markedAt: "2026-11-29T16:24:00Z", report: report("Ann", 15, 14) };
    expect((await call("POST", `/scripts/${sid}/versions`, { ...saved, report: { nope: 1 } })).status).toBe(400);
    await call("POST", `/projects/${projectId}/members`, { username: "bob" });
    expect((await call("POST", `/scripts/${sid}/versions`, saved, "bob")).status).toBe(403);
    expect((await call("POST", `/scripts/${sid}/versions`, saved)).status).toBe(201);
    expect((await call("POST", `/scripts/${sid}/versions`, saved)).status).toBe(409);
    const { versions } = (await (await call("GET", `/scripts/${sid}/versions`)).json()) as { versions: { model: string; content: number; current: boolean }[] };
    expect(versions.map((v) => [v.model, v.content, v.current])).toEqual([
      ["claude-haiku-5-5", 12, true],
      ["claude-haiku-5-5", 15, false],
    ]);
    expect((await detail(projectId)).submissions[0].scripts[0].total).toBe(24);
  });
});

describe("students' comments sheet", () => {
  it("lists approved pupils' current comments without marks", async () => {
    const { projectId } = await submitUpload(2);
    await tick();
    fake.finish(fake.pending()[0][0], {
      pupils: [
        { name: "Ann", class: "5A", pages: [1], confidence: "high", evidence: "" },
        { name: "Ben", class: "5A", pages: [2], confidence: "high", evidence: "" },
      ],
      unassigned_pages: [],
      notes: "",
    });
    await tick();
    fake.finish(fake.pending()[0][0], report("Ann", 10, 10)); // only Ann is marked so far
    await tick();
    type Sheet = { awaitingApproval: number; pupils: { name: string; comments: { content: { good: string[] }; language: { suggestions: string[] } } }[] };
    // Only approved reports go on the sheet.
    const before = (await (await call("GET", `/projects/${projectId}/comments`)).json()) as Sheet;
    expect(before).toMatchObject({ pupils: [], awaitingApproval: 1 });
    const sid = (await detail(projectId)).submissions[0].scripts.find((s) => s.status === "done")!.id;
    expect((await call("POST", `/scripts/${sid}/approve`, { approved: true })).status).toBe(200);
    const res = await call("GET", `/projects/${projectId}/comments`);
    const body = (await res.json()) as Sheet;
    expect(body.awaitingApproval).toBe(0);
    expect(body.pupils).toHaveLength(1);
    expect(body.pupils[0]).toMatchObject({ name: expect.any(String), comments: { content: { good: ["Clear plot."] }, language: { suggestions: ["Check every verb is in the past tense."] } } });
    expect(JSON.stringify(body)).not.toMatch(/"mark"|"total"/);
    expect((await call("GET", `/projects/${projectId}/comments`, undefined, "bob")).status).toBe(404);
  });
});

describe("strand marks (option C)", () => {
  it("sets each component's mark to the rounded average of its strands, with the guide's band", async () => {
    const { combineParts, BANDS } = await import("../worker/src/marking/combine");
    const scale = { components: [{ name: "Content", marks: 18 }, { name: "Language", marks: 18 }], bands: BANDS["p5-p6-continuous-writing"] };
    const r = report("Ann", 0, 0);
    const a = partOf("x_a", r) as Parameters<typeof combineParts>[1];
    a.content.strands = { relevance: strand(15), development_and_interest: strand(12) }; // 13.5 → 14 (halves round up)
    a.language.strands = { accuracy: strand(10), range: strand(13), organisation: strand(12) }; // 11.67 → 12
    const out = combineParts(scale, a, partOf("x_b", r) as Parameters<typeof combineParts>[2]);
    expect(typeof out === "object" && [out.content.mark, out.content.band, out.language.mark, out.language.band]).toEqual([14, "Band 4 (13–15)", 12, "Band 3 (9–12)"]);
    a.language.strands.range = strand(19);
    expect(combineParts(scale, a, partOf("x_b", r) as Parameters<typeof combineParts>[2])).toMatch(/outside the allowed range/);
  });
});

describe("deleting report versions", () => {
  it("deletes an earlier version (owner only) but never the current one", async () => {
    const { projectId } = await submitUpload(1);
    await tick();
    fake.finish(fake.pending()[0][0], { pupils: [{ name: "Ann", class: null, pages: [1], confidence: "high", evidence: "" }], unassigned_pages: [], notes: "" });
    await tick();
    fake.finish(fake.pending()[0][0], report("Ann", 10, 10));
    await tick();
    const sid = (await detail(projectId)).submissions[0].scripts[0].id;
    await call("POST", `/scripts/${sid}/remark`);
    await tick();
    fake.finish(fake.pending()[0][0], report("Ann", 12, 12));
    await tick();
    const list = async () => ((await (await call("GET", `/scripts/${sid}/versions`)).json()) as { versions: { version: string; current: boolean }[] }).versions;
    const [current, old] = await list();
    await call("POST", `/projects/${projectId}/members`, { username: "bob" });
    expect((await call("DELETE", `/scripts/${sid}/versions/${old.version}`, undefined, "bob")).status).toBe(403);
    expect((await call("DELETE", `/scripts/${sid}/versions/${current.version}`)).status).toBe(409);
    expect((await call("DELETE", `/scripts/${sid}/versions/${old.version}`)).status).toBe(200);
    expect((await list()).map((v) => v.version)).toEqual([current.version]);
    expect((await call("DELETE", `/scripts/${sid}/versions/nope`)).status).toBe(404);
  });
});

describe("teacher's red-pen marks", () => {
  it("ignores red marks by default and uses them as confirmed errors when the upload asks", async () => {
    const { markingSystem } = await import("../worker/src/marking/prompts");
    const { getGuide } = await import("../worker/src/marking/guides");
    const guide = getGuide(P56)!;
    expect(markingSystem(guide)).toContain("Ignore them completely");
    const withMarks = markingSystem(guide, { useTeacherMarks: true });
    expect(withMarks).toContain("CONFIRMED");
    expect(withMarks).not.toContain("Ignore them completely");
  });

  it("stores the choice on the upload", async () => {
    const res = await call("POST", "/submissions", { newProjectTitle: "Red pen", guideId: P56, useTeacherMarks: true });
    const { submission } = (await res.json()) as { submission: { id: string; useTeacherMarks: boolean } };
    expect(submission.useTeacherMarks).toBe(true);
    const row = await env.DB!.prepare("SELECT use_teacher_marks FROM submissions WHERE id = ?").bind(submission.id).first<{ use_teacher_marks: number }>();
    expect(row?.use_teacher_marks).toBe(1);
  });
});

describe("renaming a pupil", () => {
  it("corrects the name read from handwriting and rejects a blank one", async () => {
    const { projectId } = await submitUpload(1);
    await tick();
    fake.finish(fake.pending()[0][0], { pupils: [{ name: "Jarene Tay", class: null, pages: [1], confidence: "high", evidence: "" }], unassigned_pages: [], notes: "" });
    await tick();
    const d = await detail(projectId);
    const scriptId = d.submissions[0].scripts[0].id;
    expect((await call("PATCH", `/scripts/${scriptId}`, { name: "  Janele   Tay " })).status).toBe(200);
    expect(((await (await call("GET", `/scripts/${scriptId}`)).json()) as { script: { name: string } }).script.name).toBe("Janele Tay");
    expect((await call("PATCH", `/scripts/${scriptId}`, { name: " " })).status).toBe(400);
    expect((await call("PATCH", `/scripts/${scriptId}`, { name: "X" }, "bob")).status).toBe(404);
  });
});

describe("students' comments Word file", () => {
  it("puts two pupils on each A4 landscape page, with the odd one out on its own", async () => {
    const { pairUp } = await import("../web/src/lib/comments-export");
    expect(pairUp(["A", "B", "C"])).toEqual([["A", "B"], ["C", null]]);
    expect(pairUp([])).toEqual([]);
  });
});

describe("students' comments PDF", () => {
  it("wraps text to the column width and breaks very long words", async () => {
    const { wrapText } = await import("../web/src/lib/comments-export");
    const measure = (s: string) => s.length; // one unit per character
    expect(wrapText("the quick brown fox jumps", 10, measure)).toEqual(["the quick", "brown fox", "jumps"]);
    expect(wrapText("abcdefghijklmnop", 6, measure)).toEqual(["abcdef", "ghijkl", "mnop"]);
    expect(wrapText("", 6, measure)).toEqual([""]);
  });
});
