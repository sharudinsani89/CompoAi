import { Camera, FileImage } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { api, ApiError, fileUrl, OTHERS, type ClassSummary, type FileKind, type Guide, type Project } from "../api";
import { CameraCapture, cameraSupported } from "../components/CameraCapture";
import { BackLink } from "../components/Layout";
import { compressImage } from "../lib/compress-image";
import { isPdf, pdfToImages } from "../lib/pdf-pages";

/** One page. url is empty while a PDF page is still being drawn; note says where it came from. */
type Page = { id: string; url: string; blob: Blob | null; error?: string; note?: string };
type Phase = { step: "idle" } | { step: "uploading"; done: number; total: number } | { step: "submitting" };

const UPLOAD_CONCURRENCY = 3;
const MAX_PAGES = 100; // Claude sorts all of an upload's script pages in one request

/** A list of photographed/selected pages, resized on the phone as soon as they're added. */
function usePages() {
  const [pages, setPages] = useState<Page[]>([]);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;

  useEffect(() => () => pagesRef.current.forEach((p) => p.url && URL.revokeObjectURL(p.url)), []);

  const update = (id: string, change: (p: Page) => Page) => setPages((ps) => ps.map((p) => (p.id === id ? change(p) : p)));
  const ready = (id: string, blob: Blob) =>
    update(id, (p) => {
      if (p.url) URL.revokeObjectURL(p.url);
      return { ...p, blob, url: URL.createObjectURL(blob) };
    });

  /** Adds photos and PDFs in the order chosen. Each PDF page becomes its own page. */
  async function add(files: FileList | File[] | null) {
    if (!files?.length) return;
    const list = [...files];
    // Placeholders first, so pages keep the chosen order however long each takes to prepare.
    const slots: Page[] = list.map((f) => ({
      id: crypto.randomUUID(),
      url: isPdf(f) ? "" : URL.createObjectURL(f),
      blob: null,
      note: isPdf(f) ? `Reading ${f.name}…` : undefined,
    }));
    setPages((ps) => [...ps, ...slots]);
    const pdfJobs: (() => Promise<void>)[] = [];
    await Promise.all(
      list.map(async (file, i) => {
        const slot = slots[i];
        if (isPdf(file)) {
          // PDFs are drawn one after another: rendering several at once can run a phone out of memory.
          pdfJobs.push(() => addPdf(file, slot.id));
          return;
        }
        try {
          ready(slot.id, await compressImage(file));
        } catch (e) {
          update(slot.id, (p) => ({ ...p, error: (e as Error).message }));
        }
      }),
    );
    for (const job of pdfJobs) await job();
  }

  async function addPdf(file: File, slotId: string) {
    let ids: string[] = [];
    try {
      await pdfToImages(
        file,
        (count) => {
          ids = Array.from({ length: count }, () => crypto.randomUUID());
          const pageSlots = ids.map((id, n) => ({ id, url: "", blob: null, note: `${file.name} · p${n + 1}` }));
          setPages((ps) => ps.flatMap((p) => (p.id === slotId ? pageSlots : [p])));
        },
        (index, blob) => ready(ids[index], blob),
      );
    } catch (e) {
      const message = (e as Error).message;
      setPages((ps) => ps.map((p) => (p.id === slotId || (ids.includes(p.id) && !p.blob) ? { ...p, error: message } : p)));
    }
  }

  function remove(id: string) {
    setPages((ps) => {
      const gone = ps.find((p) => p.id === id);
      if (gone?.url) URL.revokeObjectURL(gone.url);
      return ps.filter((p) => p.id !== id);
    });
  }

  function move(id: string, delta: -1 | 1) {
    setPages((ps) => {
      const i = ps.findIndex((p) => p.id === id);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= ps.length) return ps;
      const next = [...ps];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }

  return { pages, add, remove, move };
}

export function NewSubmission() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [classes, setClasses] = useState<ClassSummary[] | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  // The class comes first; "" until chosen, OTHERS for projects without a class.
  const [classId, setClassId] = useState(params.get("class") ?? "");
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [projectId, setProjectId] = useState(params.get("project") ?? "");
  const [title, setTitle] = useState("");
  const [guideId, setGuideId] = useState("");
  const question = usePages();
  const scripts = usePages();
  const [phase, setPhase] = useState<Phase>({ step: "idle" });
  const [error, setError] = useState<string | null>(null);
  // Remembered across retries so a failed batch resumes instead of starting over.
  const submissionRef = useRef<{ id: string; projectId: string; uploaded: Set<string> } | null>(null);

  useEffect(() => {
    Promise.all([api.projects(), api.guides(), api.classes()]).then(
      ([ps, gs, cs]) => {
        setProjects(ps);
        setGuides(gs);
        setClasses(cs.classes);
        // Adding scripts to a project: its class is chosen for the teacher.
        const preset = ps.find((p) => p.id === params.get("project"));
        if (preset) setClassId(preset.classId ?? OTHERS);
      },
      (e: Error) => setError(e.message),
    );
  }, [params]);

  const selectedClass = classes?.find((c) => c.id === classId) ?? null;
  const classProjects = useMemo(
    () => (classId ? (projects ?? []).filter((p) => (p.classId ?? OTHERS) === classId) : []),
    [projects, classId],
  );
  // A class with no projects yet starts on "New project".
  useEffect(() => {
    if (projects && classId) setMode((m) => (classProjects.length === 0 ? "new" : m));
  }, [projects, classId, classProjects.length]);
  const selectedProject = useMemo(() => classProjects.find((p) => p.id === projectId) ?? null, [classProjects, projectId]);
  const lockedGuide = mode === "existing" ? selectedProject?.guideId ?? null : null;
  const effectiveGuide = lockedGuide ?? guideId;
  const [useTeacherMarks, setUseTeacherMarks] = useState(false);
  // Adding scripts to a project reuses its question paper unless the teacher chooses to upload another.
  const [newQuestion, setNewQuestion] = useState(false);
  const savedQuestion = mode === "existing" ? (selectedProject?.questionPaper ?? null) : null;
  const reuseQuestion = savedQuestion !== null && !newQuestion;
  const questionPages = reuseQuestion ? [] : question.pages;
  const busy = phase.step !== "idle";
  const preparing = [...questionPages, ...scripts.pages].some((p) => !p.blob && !p.error);
  const broken = [...questionPages, ...scripts.pages].some((p) => p.error);

  function problem(): string | null {
    if (!classId) return "Choose a class.";
    if (mode === "new" && selectedClass?.role === "member") return `Only ${selectedClass.owner} can start new projects in ${selectedClass.name}.`;
    if (mode === "existing" && !selectedProject) return "Choose a project.";
    if (mode === "new" && !title.trim()) return "Enter a title for the new project.";
    if (!effectiveGuide) return "Choose a marking guide.";
    if (!reuseQuestion && question.pages.length === 0) return "Add the question paper.";
    if (scripts.pages.length === 0) return "Add the pupils' scripts.";
    if (scripts.pages.length > MAX_PAGES || question.pages.length > MAX_PAGES) return `Up to ${MAX_PAGES} pages per upload.`;
    if (broken) return "Remove the photos marked with a problem.";
    if (preparing) return "Still preparing photos…";
    return null;
  }

  async function submit() {
    const p = problem();
    if (p) return setError(p);
    setError(null);
    try {
      // Changing the project details after a failed attempt starts a fresh upload.
      const target =
        mode === "existing" ? { projectId } : { newProjectTitle: title, guideId, classId: classId === OTHERS ? undefined : classId };
      if (!submissionRef.current) {
        const sub = await api.openSubmission({
          ...target,
          guideId: target.projectId && lockedGuide ? undefined : effectiveGuide,
          useTeacherMarks,
        });
        submissionRef.current = { id: sub.id, projectId: sub.projectId, uploaded: new Set() };
      }
      const sub = submissionRef.current;
      const jobs: { kind: FileKind; index: number; page: Page }[] = [
        ...questionPages.map((page, i) => ({ kind: "question" as const, index: i + 1, page })),
        ...scripts.pages.map((page, i) => ({ kind: "page" as const, index: i + 1, page })),
      ];
      const slot = (j: (typeof jobs)[number]) => `${j.kind}/${j.index}/${j.page.id}`;
      let done = jobs.filter((j) => sub.uploaded.has(slot(j))).length;
      setPhase({ step: "uploading", done, total: jobs.length });

      const queue = jobs.filter((j) => !sub.uploaded.has(slot(j)));
      async function worker() {
        for (let job = queue.shift(); job; job = queue.shift()) {
          for (let attempt = 1; ; attempt++) {
            try {
              await api.uploadFile(sub.id, job.kind, job.index, job.page.blob!);
              break;
            } catch (e) {
              if (attempt >= 3 || (e instanceof ApiError && e.status >= 400 && e.status < 500)) throw e;
              await new Promise((r) => setTimeout(r, 1000 * attempt));
            }
          }
          sub.uploaded.add(slot(job));
          setPhase({ step: "uploading", done: ++done, total: jobs.length });
        }
      }
      await Promise.all(Array.from({ length: UPLOAD_CONCURRENCY }, worker));

      setPhase({ step: "submitting" });
      // 0 question pages: the server copies the project's latest question paper.
      await api.submit(sub.id, questionPages.length, scripts.pages.length);
      navigate(`/projects/${sub.projectId}`, { replace: true });
    } catch (e) {
      setPhase({ step: "idle" });
      if (e instanceof ApiError && e.status === 409 && !submissionRef.current) {
        setError(`${e.message}`);
      } else {
        setError(`${(e as Error).message} Your photos are still here. Tap Submit to try again.`);
      }
    }
  }

  // If the teacher edits the project details after a failed attempt, don't reuse that upload.
  useEffect(() => {
    submissionRef.current = null;
    setError(null);
  }, [mode, projectId, title, guideId, classId]);

  return (
    <div className="pb-28">
      <BackLink to={classId && classId !== OTHERS ? `/classes/${classId}` : "/"}>{selectedClass?.name ?? "Classes"}</BackLink>
      <h1 className="title-large mt-2">New marking</h1>

      <Section n={1} title="Class" hint="Which class are these compositions from?">
        <div className="flex flex-wrap gap-2">
          <select
            aria-label="Class"
            value={classId}
            disabled={busy || !classes}
            onChange={(e) => {
              setClassId(e.target.value);
              setProjectId("");
            }}
            className="input min-w-0 flex-1 sm:max-w-md"
          >
            <option value="">{classes ? "Choose a class…" : "Loading…"}</option>
            {classes?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.role === "member" ? ` (${c.owner})` : ""}
              </option>
            ))}
            <option value={OTHERS}>Others (no class)</option>
          </select>
          <Link to="/classes/new?next=new" className="btn btn-secondary">New class</Link>
        </div>
      </Section>

      <Section n={2} title="Project">
        {!classId ? (
          <p className="text-slate-500">Choose a class first.</p>
        ) : (
          <>
            {classProjects.length > 0 && (
              <div className="segmented mb-3" role="radiogroup" aria-label="Project">
                {(["existing", "new"] as const).map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={mode === m} disabled={busy} onClick={() => setMode(m)}>
                    {m === "existing" ? "Existing project" : "New project"}
                  </button>
                ))}
              </div>
            )}
            {mode === "existing" ? (
              <select
                aria-label="Project"
                value={projectId}
                disabled={busy || !projects}
                onChange={(e) => setProjectId(e.target.value)}
                className="input"
              >
                <option value="">{projects ? "Choose a project…" : "Loading…"}</option>
                {classProjects.map((p) => (
                  <option key={p.id} value={p.id}>{p.title}</option>
                ))}
              </select>
            ) : (
              <input
                aria-label="New project title"
                placeholder="e.g. Being honest – Term 4"
                value={title}
                maxLength={120}
                disabled={busy}
                onChange={(e) => setTitle(e.target.value)}
                className="input"
              />
            )}
          </>
        )}
      </Section>

      <Section n={3} title="Marking guide">
        {lockedGuide ? (
          <p className="card px-4 py-3">
            This project is marked with <strong>{guides.find((g) => g.id === lockedGuide)?.name ?? lockedGuide}</strong>.
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Marking guide">
            {guides.map((g) => (
              <button
                key={g.id}
                type="button"
                role="radio"
                aria-checked={guideId === g.id}
                disabled={busy}
                onClick={() => setGuideId(g.id)}
                className={`rounded-[var(--radius-card)] bg-white px-4 py-3 text-left transition ${
                  guideId === g.id ? "ring-2 ring-brand-700" : "ring-1 ring-transparent hover:ring-slate-300"
                }`}
              >
                <span className="block font-semibold">{g.name}</span>
                <span className="text-sm text-slate-600">{g.levels} · out of {g.totalMarks}</span>
              </button>
            ))}
          </div>
        )}
        <label className="card mt-3 flex items-start gap-3 px-4 py-3">
          <input
            type="checkbox"
            className="mt-1 size-4 accent-brand-800"
            checked={useTeacherMarks}
            disabled={busy}
            onChange={(e) => setUseTeacherMarks(e.target.checked)}
          />
          <span>
            <span className="block font-semibold">Use my red-pen marks as a guide</span>
            <span className="text-sm text-slate-600">
              Tick this if the scripts already carry your red corrections. Each red mark counts as a confirmed mistake.
              Leave it unticked for clean scripts: red marks are then ignored.
            </span>
          </span>
        </label>
      </Section>

      <Section
        n={4}
        title="Question paper"
        hint={reuseQuestion ? "These scripts are marked against this project's question paper." : "Every page of the question, including the pictures."}
      >
        {reuseQuestion && savedQuestion ? (
          <div className="card p-4">
            <div className="flex gap-2 overflow-x-auto pb-1">
              {Array.from({ length: savedQuestion.pages }, (_, i) => (
                <a
                  key={i}
                  href={fileUrl(savedQuestion.submissionId, "question", i + 1)}
                  target="_blank"
                  rel="noreferrer"
                  className="relative shrink-0 rounded-md"
                >
                  <img
                    src={fileUrl(savedQuestion.submissionId, "question", i + 1)}
                    alt={`Question paper page ${i + 1}`}
                    loading="lazy"
                    className="h-24 w-[72px] rounded-md object-cover ring-1 ring-slate-200"
                  />
                  <span className="absolute left-1 top-1 rounded bg-black/70 px-1 text-[10px] font-semibold text-white">Q{i + 1}</span>
                </a>
              ))}
            </div>
            <p className="mt-2 text-sm text-slate-600">
              Using the question paper already in this project ({savedQuestion.pages} {savedQuestion.pages === 1 ? "page" : "pages"}).
            </p>
            <button type="button" disabled={busy} onClick={() => setNewQuestion(true)} className="btn btn-secondary btn-sm mt-3">
              Upload a different question paper
            </button>
          </div>
        ) : (
          <>
            <PagePicker label="question paper" pages={question} disabled={busy} />
            {savedQuestion && (
              <button type="button" disabled={busy} onClick={() => setNewQuestion(false)} className="mt-3 text-sm font-medium text-brand-800">
                Use this project's question paper instead
              </button>
            )}
          </>
        )}
      </Section>

      <Section
        n={5}
        title="Pupils' scripts"
        hint="Add every page for the whole class, in order. Claude splits them into individual pupils and reads each name from the paper."
      >
        <PagePicker label="script" pages={scripts} disabled={busy} numbered />
      </Section>

      <div className="bar fixed inset-x-0 bottom-0 z-20 border-t border-[var(--color-line)] px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto max-w-5xl">
          {error && <p role="alert" className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
          {phase.step === "uploading" && (
            <div className="mb-2" aria-live="polite">
              <div className="h-2 overflow-hidden rounded-full bg-slate-200">
                <div className="h-full bg-brand-800 transition-all" style={{ width: `${(phase.done / phase.total) * 100}%` }} />
              </div>
              <p className="mt-1 text-sm text-slate-600">Uploading {phase.done} of {phase.total} pages… keep this page open.</p>
            </div>
          )}
          <button
            type="button"
            onClick={submit}
            disabled={busy}
            className="btn btn-primary w-full py-3 text-base"
          >
            {phase.step === "submitting"
              ? "Finishing…"
              : phase.step === "uploading"
                ? "Uploading…"
                : `Submit ${scripts.pages.length ? `${scripts.pages.length} script page${scripts.pages.length === 1 ? "" : "s"}` : ""} for marking`}
          </button>
        </div>
      </div>
    </div>
  );
}

function Section({ n, title, hint, children }: { n: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="mt-6">
      <h2 className="text-lg font-semibold">
        <span className="mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-brand-700 text-sm text-white">{n}</span>
        {title}
      </h2>
      {hint && <p className="mt-1 text-sm text-slate-600">{hint}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function PagePicker({
  label,
  pages,
  disabled,
  numbered,
}: {
  label: string;
  pages: ReturnType<typeof usePages>;
  disabled: boolean;
  numbered?: boolean;
}) {
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraNote, setCameraNote] = useState<string | null>(null);
  const openCamera = () => {
    setCameraNote(null);
    if (cameraSupported()) setCameraOpen(true);
    else camera.current?.click(); // older browsers: the phone's own camera, one photo at a time
  };
  const onFiles = (input: HTMLInputElement) => {
    void pages.add(input.files);
    input.value = ""; // allow picking the same file again
  };

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={openCamera}
          className="btn btn-secondary flex-1 sm:flex-none"
        >
          <Camera className="h-4 w-4" aria-hidden />
          Take photos
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => library.current?.click()}
          className="btn btn-secondary flex-1 sm:flex-none"
        >
          <FileImage className="h-4 w-4" aria-hidden />
          Choose photos or PDFs
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => camera.current?.click()}
          className="w-full text-left text-sm text-slate-600 underline-offset-2 hover:underline sm:w-auto"
        >
          or use the phone's camera app (one photo at a time)
        </button>
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-label={`Take a photo of the ${label}`} onChange={(e) => onFiles(e.currentTarget)} />
        <input ref={library} type="file" accept="image/*,application/pdf,.pdf" multiple hidden aria-label={`Choose ${label} photos or PDFs`} onChange={(e) => onFiles(e.currentTarget)} />
      </div>

      {cameraNote && <p className="mt-2 text-sm text-amber-800">{cameraNote}</p>}
      {cameraOpen && (
        <CameraCapture
          label={label}
          onPhoto={(file) => void pages.add([file])}
          onClose={() => setCameraOpen(false)}
          onUnavailable={(reason) => {
            setCameraOpen(false);
            setCameraNote(`${reason} Using the phone's camera app instead.`);
            camera.current?.click();
          }}
        />
      )}

      {pages.pages.length > 0 && (
        <ol className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-6">
          {pages.pages.map((p, i) => (
            <li key={p.id} className="relative overflow-hidden rounded-lg bg-white ring-1 ring-slate-200">
              {p.url ? (
                <img src={p.url} alt={`${label} page ${i + 1}`} className={`aspect-[3/4] w-full object-cover ${p.blob ? "" : "opacity-50"}`} />
              ) : (
                <div className="flex aspect-[3/4] w-full items-center justify-center bg-slate-100 p-2 text-center text-xs text-slate-500">
                  {p.note ?? "Preparing…"}
                </div>
              )}
              <span className="absolute left-1 top-1 rounded bg-black/70 px-1.5 text-xs font-semibold text-white">
                {numbered ? i + 1 : `p${i + 1}`}
              </span>
              {!disabled && (
                <button
                  type="button"
                  onClick={() => pages.remove(p.id)}
                  aria-label={`Remove page ${i + 1}`}
                  className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white"
                >
                  ×
                </button>
              )}
              {!disabled && pages.pages.length > 1 && (
                <div className="absolute inset-x-1 bottom-1 flex justify-between">
                  <button type="button" aria-label={`Move page ${i + 1} earlier`} disabled={i === 0} onClick={() => pages.move(p.id, -1)} className="h-7 w-7 rounded-full bg-black/60 text-white disabled:invisible">‹</button>
                  <button type="button" aria-label={`Move page ${i + 1} later`} disabled={i === pages.pages.length - 1} onClick={() => pages.move(p.id, 1)} className="h-7 w-7 rounded-full bg-black/60 text-white disabled:invisible">›</button>
                </div>
              )}
              {!p.blob && !p.error && <span className="absolute inset-x-0 top-1/2 text-center text-xs font-medium text-slate-700">Preparing…</span>}
              {p.error && <span className="absolute inset-0 flex items-center bg-red-50/90 p-2 text-xs text-red-800">{p.error}</span>}
            </li>
          ))}
        </ol>
      )}
      {pages.pages.length > 0 && (
        <p className="mt-2 text-sm text-slate-600">
          {pages.pages.length} page{pages.pages.length === 1 ? "" : "s"}
        </p>
      )}
    </>
  );
}
