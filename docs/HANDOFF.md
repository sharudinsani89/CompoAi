# Handoff notes (for the next Claude Code session)

_Last updated: 29 Nov 2026_

## Where things stand
- Live at `compoai.maviseng.workers.dev` (Cloudflare Workers **free plan**, deployed from `main` via Cloudflare Git integration).
- Done and merged: Phase 0 (scaffold), 1 (username/password login), 2–3 (D1 database, projects page), marking guides.
- Phase 4 (input page + R2 uploads) is on branch `claude/lucid-sagan-u495gu`, PR #4. Merge it before testing uploads live.
- **Phase 5 (marking) is next.** Decisions:
  - Stay on the **free plan**: background marking via a **Cron Trigger every minute** (no Queues). Claude fetches photos through **short-lived signed URLs** served by the Worker (avoids base64 CPU cost on the free plan's 10 ms CPU limit).
  - **Claude splits** uploaded pages into pupils and **reads names** from the paper (`buildSplitRequest`).
  - Default model: **`claude-haiku-5-5`** (teacher's request: cheapest first). Compare with `claude-sonnet-5-5` / `claude-opus-5-5` if Haiku isn't close to the teacher's marks.
  - Situational writing guide comes later.

## Calibration (do this first in a session that has `ANTHROPIC_API_KEY`)
The teacher added `ANTHROPIC_API_KEY` as an environment variable on the "Compo Ai marker" environment. Check with `echo ${ANTHROPIC_API_KEY:+set}`.

Harness: `scripts/calibrate.ts` (shared prompt/schema code in `worker/src/marking/`).

```bash
npx tsx scripts/calibrate.ts <folder>/manifest.json --model claude-haiku-5-5 --effort medium
```

Sample set (photos are pupils' work, so they are NOT in the repo; the teacher re-attaches them in chat):
- Question: P5 continuous writing, "at least 150 words about being honest", pictures: wallet with money, exam answer sheet, broken skateboard; one or more pictures.
- Pupil A: 3 pages. Teacher marks **C 14 / L 14** (28/36).
- Pupil B: 4 pages. Teacher marks **C 14 / L 12** (26/36).
- Photos carry the teacher's red-pen marks; the marking prompt tells the model to ignore them.
- Use a manifest like `scripts/calibrate.ts` describes, with pages in a mixed upload order, to test the split as well.
