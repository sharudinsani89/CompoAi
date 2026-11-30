# CompoAI: Project Plan (Cloudflare edition)

CompoAI is a progressive web app (PWA). Signed-in teachers photograph a composition question paper and a batch of student scripts. Claude marks each script against the agreed rubric and saves one report per student in a project folder.

Everything is hosted on **your Cloudflare account**.

---

## 1. Screen map

```
┌──────────────┐     ┌────────────────────────────┐     ┌──────────────────────────────┐
│  /login      │ ──▶ │  /  (Projects)             │ ──▶ │  /projects/:id               │
│  email +     │     │  [ + New ]  (top)          │     │  one row per student report  │
│  one-time    │     │  ┌──────────┐ ┌──────────┐ │     │  status: queued / marking /  │
│  code        │     │  │ Title    │ │ Title    │ │     │  done / failed               │
└──────────────┘     │  │ 24 comps │ │ 31 comps │ │     │  tap → report / print PDF    │
                     │  └──────────┘ └──────────┘ │     └──────────────────────────────┘
                     └─────────────┬──────────────┘
                                   │ New
                                   ▼
                     ┌────────────────────────────────────────┐
                     │  /new  (Input page)                    │
                     │  Project: (•) existing [dropdown]      │
                     │           ( ) new → Title [_______]    │
                     │  Question paper: [📷 Camera] [🖼 Library]│
                     │  Student scripts: [📷 Camera] [🖼 Library]│
                     │     → grouped per student (see §4)     │
                     │  [ Submit ]                            │
                     └─────────────┬──────────────────────────┘
                                   ▼
                     redirect to /projects/:id, with live progress
```

| # | Your requirement | How it's built |
|---|---|---|
| 1 | Login, authorised users only | `/login` page. Email one-time code or password. Only emails on an allow-list can sign in (see §6, decision 5) |
| 2 | Help teachers mark compositions | Background marking job calls the Claude API with images (vision) |
| 3 | Landing page: project title + number of compositions, **New** button at top | `/` reads `projects` joined to a count of `scripts` from D1 |
| 4 | Input page: existing or new project, title, question paper camera/upload, separate scripts camera/upload | `/new`. Two file inputs, each with **Camera** (`capture="environment"`) and **Library** buttons |
| 5 | On Submit, Claude marks using the rubric agreed in Cowork | API Worker → Cloudflare Queue → consumer Worker calls Claude with **your rubric** (see §6) |
| 6 | Create the folder if it doesn't exist, put individual reports in it | A new project row is created on submit. Each report is saved in D1 and as a file at `reports/{projectId}/{student}.html` (and `.pdf`) in R2 |

---

## 2. Tech stack (all on Cloudflare)

| Layer | Choice | Why |
|---|---|---|
| Frontend | **React + Vite + TypeScript**, Tailwind CSS | Fast, mobile-first, simple to host as static files |
| PWA | `vite-plugin-pwa` (manifest + service worker) | Installs on iPhone/Android home screens; camera via file input |
| API | **Cloudflare Worker** with **Hono** router, same Worker serves the static app (Workers Static Assets) | One deploy, one domain, no CORS |
| Auth | **Option A (recommended): in-app login**, email one-time code or password, sessions in D1, allow-list of teacher emails. **Option B: Cloudflare Access** (Zero Trust, free up to 50 users) in front of the whole site | A gives you your own branded login page. B needs no auth code, but uses Cloudflare's login screen |
| Database | **Cloudflare D1** (SQLite) | Projects, scripts, reports, users |
| File storage | **Cloudflare R2** (private bucket) | Question-paper photos, script photos, report files |
| Background jobs | **Cloudflare Queues** (or Workflows) | Marking 30 scripts takes minutes, too long for one web request. One message per student, retried on failure |
| AI | **Claude API** via the Anthropic TypeScript SDK, image input, structured JSON output | Reads handwriting and marks against the rubric |
| Reports | Structured JSON → HTML report page → "Print / Save as PDF". Server-side PDF via Cloudflare Browser Rendering is optional | Viewable in the app, printable and shareable |
| Deploy | `wrangler` + GitHub Actions (deploy on merge to `main`) | Every merged change goes live automatically |

> **Cloudflare plan:** Queues and Browser Rendering need the **Workers Paid plan** (about US$5/month). Everything else fits the free tier at pilot volume.

---

## 3. Data model (D1)

```
users        (id, email, name, role: teacher|admin, created_at)
sessions     (id, user_id, expires_at)                       ← only for auth option A
projects     (id, user_id, title, created_at)                ← the "folder"
submissions  (id, project_id, question_paper_keys JSON, status, created_at)
scripts      (id, submission_id, project_id, student_label,
              image_keys JSON, status: queued|marking|done|failed, error, updated_at)
reports      (id, script_id, project_id, student_label,
              transcription, scores JSON, total, feedback_md,
              edited_by_teacher BOOL, r2_key, model, rubric_version, created_at)
```

- **Composition count** on the landing page is `SELECT COUNT(*) FROM scripts WHERE project_id = ?`.
- R2 layout (private bucket `compoai-files`):
  ```
  question-papers/{submissionId}/p1.jpg …
  scripts/{scriptId}/p1.jpg …
  reports/{projectId}/{studentLabel}.html | .pdf
  ```
- Every query is filtered by the signed-in user's `user_id`, so teachers only ever see their own projects.

---

## 4. Key design decision: one student = several photos

A composition is often 2–4 pages, so scripts are entered **per student** on the input page:

```
Student 1  [name/ID optional]  [📷 add page] [🖼 add pages]   p1 p2 p3
Student 2  …
[ + Add student ]
```

Alternatives (pick one in §6):
- **A. Per-student grouping in the UI** (recommended, most reliable)
- B. Upload everything in order, tapping "next student" between scripts
- C. Let Claude detect where each script starts (convenient, but error-prone)

Images are compressed on the phone (about 1600px long edge, JPEG) before upload, so they upload quickly on school Wi-Fi and stay within API limits. Uploads go straight to R2 from the browser.

---

## 5. Marking pipeline

```
Submit (browser)
  │
  ├─ 1. POST /api/submissions  { projectId | newTitle, students[] }
  │      → creates project if new  (requirement 6: "create the folder")
  │      → creates submission + one scripts row per student (status = queued)
  │      → returns upload URLs
  ├─ 2. Browser uploads question paper + script images to R2
  ├─ 3. POST /api/submissions/:id/start → one Queue message per script
  └─ 4. Redirect to /projects/:id (polls status every few seconds)
                     │
        Queue consumer Worker (per script, limited concurrency, auto-retry)
                     │
  ├─ a. Load rubric (versioned file in repo) + question paper + script images from R2
  ├─ b. Call Claude:
  │       system = rubric + marking instructions + output schema
  │       user   = [question paper images] + [script page images]
  │       → transcription, per-criterion scores, total, strengths,
  │         areas to improve, error annotations, teacher comments
  ├─ c. Validate JSON against the schema (retry once if invalid)
  ├─ d. Save report row in D1 + write report file to reports/{projectId}/ in R2
  └─ e. Set script status = done (or failed + reason). The UI updates
```

Notes:
- **Prompt caching** on the rubric and question paper makes the 2nd to 30th student cheaper and faster.
- **Structured output** (tool / JSON schema) gives every report the same shape.
- Reports are labelled "AI draft". The teacher can adjust scores and comments before printing.
- Model: Claude Sonnet for cost-effective batch marking, or Claude Opus for the best handwriting reading and judgement. The model is a config setting, so it's easy to switch after the pilot.

---

## 6. Inputs needed from you

### Must-have
1. **The marking rubric from your Cowork chats.** I can't see Cowork conversations from here: they live in the Claude desktop app and aren't shared with this coding session. Copy the final agreed version into a message, or save it as `docs/rubric.md` in the repo. It should include:
   - criteria and band descriptors (e.g. Content, Organisation, Language, Grammar, Mechanics)
   - marks per criterion and the total
   - exam level/syllabus and the language of instruction
   - the exact report layout per student (sections, tone, length, whether comments are for the teacher or for the student)
   - special rules (word-count limits, off-topic handling, error codes such as `SP` for spelling)
2. **2–3 sample scripts you've already marked**: photos plus your marks and comments. I use them to check that Claude's marking matches yours.
3. **Anthropic API key** from console.anthropic.com. You'll store it yourself with `wrangler secret put ANTHROPIC_API_KEY`. Never paste it in chat or commit it.
4. **Cloudflare details**:
   - Account ID (Cloudflare dashboard → Workers & Pages → right sidebar)
   - An **API token** with *Workers Scripts: Edit*, *D1: Edit*, *R2: Edit*, *Queues: Edit* permissions, added as GitHub repository secret `CLOUDFLARE_API_TOKEN` (with `CLOUDFLARE_ACCOUNT_ID`) so GitHub Actions can deploy
   - Upgrade to Workers Paid if you want Queues (recommended)
   - The domain or subdomain to use (e.g. `compo.yourschool.com`), or use the free `*.workers.dev` URL
5. **Email sending** (only for auth option A with one-time codes): a sender such as Resend or Cloudflare Email Routing, plus its API key stored as a secret. Not needed if you choose passwords or Cloudflare Access.

### Decisions
6. **Login method**: A (own login page, one-time code), A (own login page, password), or B (Cloudflare Access).
7. **Who can log in**: just you, a fixed list of teachers (send me the emails), or a school-wide admin who invites teachers?
8. **Script grouping**: option A, B or C from §4.
9. **Student names**: typed by the teacher, read from the script by Claude, or anonymous "Student 1…"?
10. **Report output**: in-app view + print to PDF, or also a downloadable PDF/Word per student? A ZIP of the whole project?
11. **Teacher editing** of AI marks before finalising (recommended: yes)?
12. **Privacy and retention**: student work is personal data. How long should photos be kept (e.g. delete after 30 days, keep reports)? Any rules your school or ministry sets on where data is stored?

### Nice-to-have
13. App name, logo and colours (otherwise I'll design a clean default).
14. Expected volume (teachers × scripts per month), so I can estimate Claude API cost.

---

## 7. Build workflow

Each phase is its own pull request, so you can review and test it on a preview URL before it goes live.

| Phase | Deliverable | Done when | Needs from you |
|---|---|---|---|
| **0. Setup** | Vite + React + TS + Tailwind, Hono Worker, `wrangler.toml` with D1/R2/Queue bindings, lint/typecheck/test CI, GitHub Action deploy | "Hello" page live on your workers.dev URL | #4 |
| **1. Auth** | `/login`, allow-list, sessions, logout, every route protected | An email not on the list can't get in | #5, #6, #7 |
| **2. Data + storage** | D1 migrations, R2 bucket, access checks in every API route | Teacher A can't see Teacher B's projects (tested) | — |
| **3. Landing page** | Project cards (title + composition count), **New** button at top, empty state | Matches §1 on phone and desktop | #13 |
| **4. Input page** | Existing/new project selector, title, question paper + per-student script capture, compression, upload progress, validation | A 30-student batch can be submitted from a phone | #8, #9 |
| **5. Marking engine** | Rubric prompt, Claude call with images, JSON schema, Queue consumer, retries, status updates | Sample scripts land within an agreed tolerance of your own marks | #1, #2, #3 |
| **6. Reports + folders** | Project page with live status, report view, teacher edits, print/PDF, files in `reports/{projectId}/` | Each student has a report in the project folder | #10, #11 |
| **7. PWA polish** | Manifest, icons, service worker, install prompt, offline shell, uploads resume after a dropped connection | Installs on iOS and Android home screens | — |
| **8. Hardening** | Error states, rate limits, monthly cost cap, photo-retention cron job, accessibility pass, Playwright end-to-end tests | The full flow passes end-to-end tests | #12, #14 |
| **9. Pilot** | You mark one real class with CompoAI and compare with your own marks; I tune the rubric prompt | You're happy with the accuracy | Your feedback |

---

## 8. Proposed folder structure

```
compoai/
├─ web/                              # React PWA (Vite)
│  ├─ src/pages/Login.tsx
│  ├─ src/pages/Projects.tsx         # landing
│  ├─ src/pages/NewSubmission.tsx    # input page
│  ├─ src/pages/Project.tsx          # reports list
│  ├─ src/pages/Report.tsx           # single report (printable)
│  └─ src/lib/compress-image.ts
├─ worker/                           # Cloudflare Worker (Hono)
│  ├─ src/index.ts                   # routes + static assets
│  ├─ src/auth.ts
│  ├─ src/routes/projects.ts
│  ├─ src/routes/submissions.ts
│  ├─ src/queue/mark-script.ts       # Queue consumer → Claude
│  └─ src/marking/
│     ├─ rubric.md                   # ← your Cowork rubric goes here
│     ├─ prompt.ts
│     └─ schema.ts                   # report JSON schema
├─ migrations/*.sql                  # D1
├─ wrangler.toml
├─ .github/workflows/deploy.yml
└─ tests/ (unit + e2e)
```

---

## 9. Rough running costs

- **Cloudflare**: free tier, or about US$5/month on Workers Paid (needed for Queues).
- **Claude API**: billed per script, based on the number of photo pages and the length of the report. I'll measure the real cost per script on your samples in Phase 5 and give you a per-class figure before the pilot.

---

## 10. Decisions made (29 Nov 2026)

| Topic | Decision |
|---|---|
| Hosting | Cloudflare Workers at `marking.maviseng.workers.dev`, deployed from `main` with Cloudflare's Git integration |
| Login | Username + password. Teacher list in the `USERS` secret (hashed) |
| Photo storage | **R2**. Photos are kept, because photo underlining and on-image corrections are planned later |
| Marking guides | Three: **P3/P4 composition** (20 marks), **P5/P6 continuous writing** (36 marks), **situational writing** (rubric to come). See `marking-guides/` |
| Splitting scripts | **Claude splits** the uploaded pages into individual scripts and **reads each pupil's name** from the paper |
| Cost controls | Prompt caching of guide + question paper; images resized on the phone; model chosen after pilot comparison against teacher marks |
| Background marking | Free plan: **Cron Trigger every minute** + Claude **Message Batches** (no Queues). Claude reads photos through signed links. Results in minutes, up to an hour; batches cost half price |
| Default model | `claude-haiku-5-5` (cheapest first), to be confirmed by calibration against the teacher's marks |
