# Handoff notes (for the next Claude Code session)

_Last updated: 30 Nov 2026_

## Where things stand
- Live at `marking.maviseng.workers.dev` (Worker renamed from "compoai" to "marking" on 30 Nov 2026; Cloudflare Workers **free plan**, deployed from `main` via Cloudflare Git integration).
- Done and merged: Phase 0 (scaffold), 1 (login), 2–3 (D1, projects page), 4 (input page + R2 uploads), marking guides.
- **Phase 5 (marking engine) is built** on branch `claude/bold-cori-y142sl` (draft PR). **Calibration has NOT been run yet** (see below).
- Situational writing guide comes later. Phase 6 (report view, teacher edits, print) is next after calibration.

## How marking works (Phase 5)
- A **Cron Trigger every minute** (`wrangler.jsonc` → `triggers.crons`) runs `runMarkingTick` (`worker/src/marking/pipeline.ts`).
- Each tick only does quick work: it sends Claude **Message Batches** and checks on earlier ones. It never waits for Claude, so it
  fits the free plan's CPU and run-time limits whatever they are for crons, and batches cost **50% less**. Trade-off: results
  usually take a few minutes, occasionally up to an hour.
- Flow: submission `submitted → splitting → split → done`; each pupil's script `queued → marking → done | failed`.
  - Split: one batch per upload; Claude sorts pages into pupils and reads names (`buildSplitRequest`). Bad page numbers and
    duplicates are dropped; left-over pages and low-confidence pupils go into `split_notes` (shown to the teacher as "Check: …").
  - Mark: one batch per pupil (`buildMarkRequest`, guide + question paper are prompt-cached).
  - Report JSON → R2 `reports/{projectId}/{scriptId}.json`; marks/bands/feedback summary → D1 `reports`.
  - Errors (invalid JSON, cut off, mark out of range, Claude error, expired) retry up to 3 attempts; send failures from
    rate limits/network don't use an attempt.
- Claude fetches photos through **signed links** `/api/signed/<token>` (HMAC with `SESSION_SECRET`, valid 48 h because a batch
  can wait up to 24 h).
- Max **100 script pages per upload** (Claude's image limit for one split request).
- Settings in `wrangler.jsonc` `vars`: `PUBLIC_URL`, `MARKING_MODEL` (default `claude-haiku-5-5`), `MARKING_EFFORT` (default `medium`).
- Cloudflare dashboard needs the **`ANTHROPIC_API_KEY` secret** on the Worker, or the cron logs "Marking skipped".

## Review screens and annotated PDF (Phase 6, first cut)
- `/projects/:id` is the **Results** page: class switcher, then To Review / In Progress (queue, incl. uploads being sorted) /
  Needs Attention / Approved, plus the raw uploads.
- `/scripts/:id` is the **report**: score card with bars, summary, Approve (toggle), "Print: Annotated Script (PDF)", pupil comments,
  next steps, and teacher-only details (corrections, good language, marker's reasoning, transcript).
- The annotated script is drawn **in the browser** (`web/src/lib/annotate.ts`) from the photos plus the report: each correction (red),
  optional refinement and content gap (orange) has `locations` boxes (thousandths of the photo) from Claude. Short boxes become
  underlines; tall boxes become margin brackets. Notes without a location go under "Also look at". The PDF is built with pdf-lib
  (loaded only on print); on phones it opens the share sheet.
- **Check during calibration how accurately the model places the boxes.** If Haiku's placement is poor, that's another reason to try Sonnet.
- Not built yet: teacher editing of marks/comments, a project-wide PDF/ZIP.

## Current state (30 Nov 2026, end of day) — read this first
- Site: `marking.maviseng.workers.dev` (Worker renamed from "compoai"; old address returns 1042). Model: **Sonnet 5.5**, effort medium.
- **Marking method = guides v1.5** (teacher's own method, both P5/P6 and P3/P4):
  - Content = average of relevance + development & interest (halves round up). Set-up/build-up counts as relevant.
    Development & interest is judged on the key moment: well developed 14–15/Band 5 (P3/P4: 8/9–10); thin but with some
    reasons/feelings 13 (P3/P4: 7); barely there (one sentence, no reason, no feelings) Band 3 9–12 (P3/P4: 5–6).
  - **Both guides are now v1.7 (4 Dec)**, and supersede the key-moment-only rule above. Development and interest is judged
    across EVERY part of the story:
    - A problem story has five parts: beginning, build-up and problem, climax, resolution, ending. Non-problem, reflective
      or descriptive routes are judged on their own stages.
    - Each part needs descriptive details, not just telling; the top ranges need all parts roughly equal.
    - Mostly told: P3/P4 5–6, P5/P6 10–12. Mostly told AND a barely-there key moment: P3/P4 4, P5/P6 9.
    - Otherwise the key moment caps it: thin ≤7 / ≤13; barely there ≤6 / ≤12.
    - Teacher calibration: Janele Tay (P4 "Being Forgetful") Content 6 = relevance 7 + development 4.
  - Language = average of accuracy (only place errors count), vocabulary & range (ambitious words credited), organisation.
  - Marks are computed by the app from the sub-marks (`worker/src/marking/combine.ts`); the model only gives sub-marks.
- Report = two strict structured-output requests per pupil (assessment + annotations) in one batch; no transcript; merged
  comments (good / improve / suggestions); every marking kept as a version (R2), owner can delete earlier versions.
- Calibration (project "test"): teacher vs v1.5 — Alishah 28 vs 26, Genevieve 26 vs 26, Cyllee 23 vs 26. Teacher said
  "keep this for now". Known open point (not applied, teacher declined for now): Cyllee's weighing of the temptation is
  build-up, so her one-line decision would be "barely there" → Content ≈12.
- Kept report versions in "test": latest Sonnet + the Haiku report (Alishah 29, Genevieve 30). Other Sonnet versions deleted.
- Also live: users/roles + Admin page, project sharing (test shared with yeehui), Students' comments print sheet, PDF upload,
  in-app multi-photo camera, Retry / Re-mark / Delete.
- Since 1 Dec: MarkingPod redesign (sortable pupil rows), Students' comments as Word (.docx) built in the browser,
  the upload option "Use my red-pen marks as a guide" (`submissions.use_teacher_marks`; red marks = confirmed errors),
  and renaming a pupil on the report page (`PATCH /api/scripts/:id`).
- GitHub: the built-in GitHub MCP tools are retired for this org; use `gh api` (REST) for PRs and merges.

## State on 30 Nov 2026
- Live with: background marking (cron + Message Batches), results page, pupil report with **report versions** (every
  re-mark is kept; switch on the report page), annotated PDF, **sharing** projects with other teachers, delete pupils/uploads,
  Retry / Re-mark, **user roles + Admin page** (`/admin`; `SUPERADMINS` = sharudin; accounts in the D1 `users` table),
  **PDF upload** (pdf.js in the browser) and an **in-app multi-photo camera**.
- The report no longer includes a transcript (cost); older reports still show theirs.
- **Marking model is currently `claude-sonnet-5-5`** (`wrangler.jsonc` → `MARKING_MODEL`), set for the calibration comparison.
  The teacher hasn't decided between Haiku and Sonnet yet.
- Logins for automated checks: the "Compo Ai marker" environment has a Basic-auth network secret for
  `marking.maviseng.workers.dev` (user sharudin). `POST /api/login` with no body signs in.

## Calibration results so far (project "test", shared with yeehui)
| Pupil | Teacher C/L/T | Haiku 5.5 | Sonnet 5.5 (medium effort, no thinking used) |
| --- | --- | --- | --- |
| Alishah | 14/14/28 | 15/14/29 | 12/12/24 |
| Genevieve | 14/12/26 | 14/14/28, then 16/14/30 on re-mark | 13/12/25 |
- Page sorting: correct (after the "several header sheets" prompt fix). Box positions: accurate on both models.
- Haiku ≈ US$0.008–0.015 per pupil (thinking-heavy); Sonnet ≈ $0.06–0.07 per attempt. Both sometimes return
  malformed JSON (report too large for strict output); retries cover it. Splitting the report into two strict parts would fix it.
- Teacher seems to credit ambitious-but-imperfect phrasing more than the models (Alishah L14 vs 12). Consider adding that to the guide.
- Next: more teacher-marked scripts (5–10) before choosing the model; optionally Sonnet at high effort.

## Calibration (still to do: needs `ANTHROPIC_API_KEY` in the session)
The previous session could not run it: the `ANTHROPIC_API_KEY` env var on the "Compo Ai marker" environment is only loaded
when a session **starts**, and it wasn't present in that session's shell. Start a **new** session on that environment and check
`echo ${ANTHROPIC_API_KEY:+set}` first. (Network secrets can't be used for api.anthropic.com.)

```bash
npx tsx scripts/calibrate.ts <folder>/manifest.json --model claude-haiku-5-5 --effort medium
npx tsx scripts/calibrate.ts <folder>/manifest.json --model claude-sonnet-5-5 --effort medium   # only if Haiku isn't close
```

(Fixed: the script now sets an explicit SDK timeout. Without it the SDK refuses non-streaming calls with `max_tokens: 32000`.)

Sample set (photos are pupils' work, NOT in the repo; the teacher re-attaches them in chat):
- Question: P5 continuous writing, "at least 150 words about being honest"; pictures: wallet with money, exam answer sheet, broken skateboard.
- Pupil A **Alishah**: 3 pages. Teacher marks **C 14 / L 14** (28/36). **Photos still needed** (not attached last time).
- Pupil B **Genevieve**: 4 pages. Teacher marks **C 14 / L 12** (26/36). If attached in the same order as last time
  (images 1–4 = her P4, P3, P2, P1, then the question paper as image 5), the expected page order is `[4, 3, 2, 1]`.
- Shuffle the pages of both pupils together in `pages` to test the split as well, e.g.:

```json
{
  "guide": "p5-p6-continuous-writing",
  "questionPages": ["question.jpg"],
  "pages": ["g-p4.jpg", "a-p2.jpg", "g-p3.jpg", "a-p1.jpg", "g-p2.jpg", "a-p3.jpg", "g-p1.jpg"],
  "expected": [
    { "name": "Alishah", "pages": [4, 2, 6], "content": 14, "language": 14 },
    { "name": "Genevieve", "pages": [7, 5, 3, 1], "content": 14, "language": 12 }
  ]
}
```

- Photos carry the teacher's red-pen marks; the marking prompt tells the model to ignore them.
- After calibrating, set `MARKING_MODEL` in `wrangler.jsonc` to the chosen model and record the result here.
