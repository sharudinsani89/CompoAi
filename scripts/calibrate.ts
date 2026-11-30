// Calibration: run the split + marking steps on teacher-marked sample scripts and compare.
//
//   npx tsx scripts/calibrate.ts <manifest.json> [--model claude-haiku-5-5] [--effort medium] [--out dir]
//
// manifest.json (keep it and the photos OUT of the repo; they are pupils' work):
// {
//   "guide": "p5-p6-continuous-writing",
//   "questionPages": ["question.jpg"],            // paths relative to the manifest
//   "pages": ["a.jpg", "b.jpg", ...],              // script photos in upload order
//   "expected": [{ "name": "Alishah", "pages": [3, 2, 1], "content": 14, "language": 14 }]
// }
//
// Needs ANTHROPIC_API_KEY in the environment.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { BANDS, combineParts } from "../worker/src/marking/combine";
import { buildMarkRequest, buildSplitRequest, type ImageSource, type MarkPart } from "../worker/src/marking/prompts";
import { AnnotationsPart, AssessmentPart, MarkingReport, SplitResult } from "../worker/src/marking/schema";

type Expected = { name: string; pages: number[]; content: number; language: number };
type Manifest = { guide: string; questionPages: string[]; pages: string[]; expected: Expected[] };

const GUIDES: Record<string, { name: string; file: string; components: { name: string; marks: number }[] }> = {
  "p3-p4-composition": {
    name: "P3/P4 Composition",
    file: "marking-guides/p3-p4-composition.md",
    components: [{ name: "Content", marks: 10 }, { name: "Language & Organisation", marks: 10 }],
  },
  "p5-p6-continuous-writing": {
    name: "P5/P6 Continuous Writing",
    file: "marking-guides/p5-p6-continuous-writing.md",
    components: [{ name: "Content", marks: 18 }, { name: "Language & Organisation", marks: 18 }],
  },
};

// USD per million tokens (input, output). Cache reads 0.1x input, 5-minute cache writes 1.25x input.
const PRICES: Record<string, [number, number]> = {
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-sonnet-5-5": [2, 10],
  "claude-opus-5-5": [4, 20],
};

function arg(name: string, fallback: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}

const manifestPath = resolve(process.argv[2] ?? "");
const model = arg("model", "claude-haiku-5-5");
const effort = arg("effort", "medium") as "low" | "medium" | "high";
const outDir = resolve(arg("out", join(dirname(manifestPath), `results-${model}-${effort}`)));
const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest;
const guideMeta = GUIDES[manifest.guide];
if (!guideMeta) throw new Error(`Unknown guide ${manifest.guide}`);
const guide = { ...guideMeta, text: readFileSync(guideMeta.file, "utf8") };

const load = (p: string): ImageSource => {
  const ext = extname(p).toLowerCase();
  const media_type = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
  return { type: "base64", media_type, data: readFileSync(join(dirname(manifestPath), p)).toString("base64") };
};
const questionPages = manifest.questionPages.map(load);
const pages = manifest.pages.map(load);

// An explicit timeout is required: without one the SDK refuses non-streaming calls with a large max_tokens.
const client = new Anthropic({ timeout: 15 * 60 * 1000 });
const usageTotals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
function addUsage(u: Anthropic.Usage) {
  usageTotals.input += u.input_tokens;
  usageTotals.output += u.output_tokens;
  usageTotals.cacheRead += u.cache_read_input_tokens ?? 0;
  usageTotals.cacheWrite += u.cache_creation_input_tokens ?? 0;
}
const cost = () => {
  const [i, o] = PRICES[model] ?? [NaN, NaN];
  return ((usageTotals.input + usageTotals.cacheRead * 0.1 + usageTotals.cacheWrite * 1.25) * i + usageTotals.output * o) / 1e6;
};

function unwrap<T>(res: { parsed_output: T | null; stop_reason: string | null; content: Anthropic.ContentBlock[] }, what: string): T {
  if (res.parsed_output) return res.parsed_output;
  const text = res.content.find((b) => b.type === "text");
  throw new Error(`${what}: no valid output (stop_reason=${res.stop_reason}). ${text && "text" in text ? text.text.slice(0, 500) : ""}`);
}

const nameMatches = (a: string | null, b: string) => !!a && a.toLowerCase().includes(b.toLowerCase().split(/\s+/)[0]);

async function main() {
  mkdirSync(outDir, { recursive: true });
  console.log(`Model ${model} · effort ${effort} · guide ${guide.name} · ${pages.length} pages\n`);

  // ---- Step 1: split
  const t0 = Date.now();
  const splitRes = await client.messages.parse({
    ...buildSplitRequest(pages, model, effort),
    output_config: { effort, format: zodOutputFormat(SplitResult) },
  });
  addUsage(splitRes.usage);
  const split = unwrap(splitRes, "split");
  writeFileSync(join(outDir, "split.json"), JSON.stringify(split, null, 2));
  console.log(`SPLIT (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  for (const exp of manifest.expected) {
    const got = split.pupils.find((p) => nameMatches(p.name, exp.name));
    const ok = got && JSON.stringify(got.pages) === JSON.stringify(exp.pages);
    console.log(`  ${ok ? "✓" : "✗"} ${exp.name}: expected pages ${exp.pages.join(",")}  got ${got ? `${got.pages.join(",")} as "${got.name}" (${got.confidence})` : "not found"}`);
  }
  if (split.unassigned_pages.length) console.log(`  unassigned: ${split.unassigned_pages.join(",")}`);
  console.log(`  notes: ${split.notes}\n`);

  // ---- Step 2: mark each pupil (using the teacher's page order, so marking is judged on its own)
  const rows = await Promise.all(
    manifest.expected.map(async (exp) => {
      const t = Date.now();
      // Same as the live pipeline: two strict structured requests, combined with the computed marks.
      const markPart = <T>(part: MarkPart, schema: Parameters<typeof zodOutputFormat>[0]) =>
        client.messages
          .parse({
            ...buildMarkRequest({ guide, questionPages, scriptPages: exp.pages.map((n) => pages[n - 1]), pupilName: exp.name, model, effort, part }),
            output_config: { effort, format: zodOutputFormat(schema) },
          })
          .then((res) => {
            addUsage(res.usage);
            return { out: unwrap(res, `mark ${exp.name} (${part})`) as T, usage: res.usage };
          });
      const [a, b] = await Promise.all([
        markPart<AssessmentPart>("assessment", AssessmentPart),
        markPart<AnnotationsPart>("annotations", AnnotationsPart),
      ]);
      const combined = combineParts({ components: guide.components, bands: BANDS[manifest.guide] }, a.out, b.out);
      if (typeof combined === "string") throw new Error(`mark ${exp.name}: ${combined}`);
      const report = combined;
      const res = { usage: a.usage };
      writeFileSync(join(outDir, `${exp.name}.json`), JSON.stringify(report, null, 2));
      writeFileSync(join(outDir, `${exp.name}.md`), renderMarkdown(report, guide.components));
      return { exp, report, secs: (Date.now() - t) / 1000, usage: res.usage };
    }),
  );

  console.log("MARKS              teacher C/L/T     model C/L/T      diff C/L/T");
  for (const { exp, report, secs } of rows) {
    const tT = exp.content + exp.language;
    const mT = report.content.mark + report.language.mark;
    const d = (a: number, b: number) => (a - b >= 0 ? "+" : "") + (a - b);
    console.log(
      `  ${exp.name.padEnd(16)} ${`${exp.content}/${exp.language}/${tT}`.padEnd(17)} ${`${report.content.mark}/${report.language.mark}/${mT}`.padEnd(16)} ${d(report.content.mark, exp.content)}/${d(report.language.mark, exp.language)}/${d(mT, tT)}   (${secs.toFixed(0)}s, ${report.corrections.length} corrections, ${report.positives.length} positives)`,
    );
  }
  console.log(
    `\nTOKENS input ${usageTotals.input} · cache read ${usageTotals.cacheRead} · cache write ${usageTotals.cacheWrite} · output ${usageTotals.output}`,
  );
  console.log(`COST ≈ US$${cost().toFixed(4)} for this run (${manifest.expected.length} scripts + split)`);
  console.log(`Reports: ${outDir}`);
}

function renderMarkdown(r: MarkingReport, components: { name: string; marks: number }[]) {
  const total = components.reduce((s, c) => s + c.marks, 0);
  const lines = [
    `# ${r.pupil_name ?? "Pupil"}: ${r.content.mark + r.language.mark} / ${total}`,
    r.provisional_note ? `\n> Provisional: ${r.provisional_note}\n` : "",
    `| Component | Mark | Band | Reason |`,
    `| --- | --- | --- | --- |`,
    `| Content | ${r.content.mark} / ${components[0].marks} | ${r.content.band} | ${r.content.reason} |`,
    `| Language & Organisation | ${r.language.mark} / ${components[1].marks} | ${r.language.band} | ${r.language.reason} |`,
    `\n## Content\n${r.content.theme_and_requirements}\n\nPicture use: ${r.content.picture_use}\n`,
    ...r.content.strengths.map((s) => `- ✓ ${s.ref}: ${s.point}`),
    ...r.content.gaps.map((g) => `- ${g.id} ${g.ref}: ${g.missing} (${g.why_it_matters}). Try: ${g.feasible_revision}`),
    `\n## Positive language evidence\n| ID | Ref | Quote | Effect |\n| --- | --- | --- | --- |`,
    ...r.positives.map((p) => `| ${p.id} | ${p.ref} | ${p.quote} | ${p.effect} |`),
    `\n## Corrections\n| ID | Refs | Original | Correction | Category | M/S |\n| --- | --- | --- | --- | --- | --- |`,
    ...r.corrections.map((c) => `| ${c.id} | ${c.refs.join(", ")} | ${c.original} | ${c.correction} | ${c.category} | ${c.severity} |`),
    `\n## Uncertain readings`,
    ...r.uncertain_readings.map((u) => `- ${u.id} ${u.ref}: ${u.possible_readings.join(" / ")}`),
    ...(["content", "language"] as const).flatMap((k) => [
      `\n## ${k === "content" ? "Content" : "Language"} comment`,
      ...r[k].comment.good.map((x) => `- Good: ${x}`),
      ...r[k].comment.improve.map((x) => `- Improve: ${x}`),
      ...r[k].comment.suggestions.map((x) => `- Suggestion: ${x}`),
    ]),
  ];
  return lines.join("\n") + "\n";
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
