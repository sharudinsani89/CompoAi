import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, fileUrl, type Guide, type Project, type Script, type Submission } from "../api";
import { Avatar, Chip, type ChipKind } from "../components/StudentBits";

const when = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const UPLOAD_STATUS: Record<string, { label: string; tone: string }> = {
  uploading: { label: "Upload not finished", tone: "bg-amber-100 text-amber-900" },
  submitted: { label: "Waiting to start", tone: "bg-blue-100 text-blue-900" },
  splitting: { label: "Sorting pages into pupils", tone: "bg-blue-100 text-blue-900" },
  split: { label: "Marking", tone: "bg-blue-100 text-blue-900" },
  done: { label: "Marked", tone: "bg-emerald-100 text-emerald-900" },
  failed: { label: "Couldn't sort pages", tone: "bg-red-100 text-red-900" },
};
const IN_PROGRESS = new Set(["submitted", "splitting", "split"]);
const POLL_MS = 15_000;
const PREVIEW = 8;

type Data = { project: Project; submissions: Submission[]; members: string[] };

/** Results for one project ("class"): pupils to review, the marking queue, and approved reports. */
export function ProjectDetail() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<Data | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    api.project(id).then(setData, (e: Error) => setError(e.message));
  }, [id]);
  useEffect(() => {
    api.projects().then(setProjects, () => {});
    api.guides().then(setGuides, () => {});
  }, []);

  // Marking runs in the background; refresh while anything is still in progress.
  const busy = data?.submissions.some((s) => IN_PROGRESS.has(s.status)) ?? false;
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") api.project(id).then(setData, () => {});
    }, POLL_MS);
    return () => clearInterval(t);
  }, [id, busy]);

  const groups = useMemo(() => {
    const g = { review: [] as Script[], progress: [] as Script[], approved: [] as Script[], failed: [] as Script[] };
    for (const sub of data?.submissions ?? []) {
      for (const s of sub.scripts) {
        if (s.status === "done") (s.approved ? g.approved : g.review).push(s);
        else if (s.status === "failed") g.failed.push(s);
        else g.progress.push(s);
      }
    }
    return g;
  }, [data]);

  const guide = guides.find((g) => g.id === data?.project.guideId);
  const isOwner = data?.project.role === "owner";
  const reload = () => api.project(id).then(setData, (e: Error) => setError(e.message));
  const act = (p: Promise<unknown>) => p.then(reload, (e: Error) => setError(e.message));
  const sorting = data?.submissions.filter((s) => s.status === "submitted" || s.status === "splitting") ?? [];
  const failedUploads = data?.submissions.filter((s) => s.status === "failed") ?? [];

  return (
    <>
      <Link to="/" className="text-sm font-medium text-blue-900 hover:underline">← Projects</Link>
      {error && <p role="alert" className="mt-6 rounded-lg bg-red-50 px-4 py-3 text-red-800">{error}</p>}

      <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-semibold">Results</h1>
        <div className="flex flex-wrap gap-2">
        <Link
          to={`/projects/${id}/comments`}
          className="rounded-lg bg-white px-4 py-2.5 font-semibold text-blue-900 shadow-sm ring-1 ring-slate-300 hover:bg-slate-50"
        >
          Students' comments
        </Link>
        <Link
          to={`/new?project=${id}`}
          className="rounded-lg bg-blue-900 px-4 py-2.5 font-semibold text-white shadow-sm hover:bg-blue-800"
        >
          + Add scripts
        </Link>
        </div>
      </div>

      <label className="mt-4 flex items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 shadow-sm ring-1 ring-slate-200">
        <span className="font-medium text-slate-700">Class</span>
        <select
          value={id}
          onChange={(e) => navigate(`/projects/${e.target.value}`)}
          className="min-w-0 flex-1 truncate bg-transparent text-right text-slate-900 focus:outline-none"
        >
          {projects.length === 0 && data && <option value={id}>{data.project.title}</option>}
          {projects.map((p) => (
            <option key={p.id} value={p.id}>{p.title}</option>
          ))}
        </select>
      </label>
      {data && (
        <p className="mt-2 text-sm text-slate-600">
          {guide?.name ?? "No guide chosen yet"} · {data.project.compositionCount} {data.project.compositionCount === 1 ? "pupil" : "pupils"}
          {!isOwner && ` · shared by ${data.project.owner}`}
        </p>
      )}
      {data && isOwner && <Sharing members={data.members} onShare={(u) => act(api.share(id, u))} onUnshare={(u) => act(api.unshare(id, u))} />}

      {!data && !error && <p className="mt-8 text-slate-500">Loading…</p>}
      {data && (
        <>
          {data.submissions.length === 0 && (
            <p className="mt-8 rounded-xl bg-white p-6 text-center text-slate-600 ring-1 ring-slate-200">
              Nothing uploaded yet. Tap <strong>+ Add scripts</strong> to photograph the question paper and the pupils' scripts.
            </p>
          )}

          <Section title="To Review" count={groups.review.length}>
            {groups.review.map((s) => <PupilCard key={s.id} s={s} chip="review" />)}
          </Section>

          <Section title="In Progress" count={groups.progress.length + sorting.length}>
            {sorting.map((u) => (
              <li key={u.id} className="flex items-center gap-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
                <Avatar name="…" tone="slate" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{u.scriptPages} script page{u.scriptPages === 1 ? "" : "s"}</p>
                  <p className="text-sm text-slate-600">Uploaded {when.format(new Date(u.submittedAt ?? u.createdAt))}</p>
                </div>
                <Chip kind={u.status === "splitting" ? "sorting" : "queued"} />
              </li>
            ))}
            {groups.progress.map((s) => <PupilCard key={s.id} s={s} chip={s.status === "marking" ? "marking" : "queued"} />)}
          </Section>
          {busy && (
            <p className="mt-3 text-sm text-slate-600">
              Marking runs in the background, usually within a few minutes (occasionally up to an hour). You can close this page.
            </p>
          )}

          <Section title="Needs Attention" count={groups.failed.length + failedUploads.length}>
            {failedUploads.map((u) => (
              <li key={u.id} className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-red-200">
                <p className="font-semibold">Upload of {when.format(new Date(u.submittedAt ?? u.createdAt))}</p>
                <p className="mt-1 text-sm text-red-800">{u.error ?? "The pages couldn't be sorted into pupils."}</p>
              </li>
            ))}
            {groups.failed.map((s) => (
              <PupilCard
                key={s.id}
                s={s}
                chip="failed"
                onRetry={() => act(api.retry(s.id))}
                onDelete={isOwner ? () => window.confirm(`Delete ${s.name}? This can't be undone.`) && act(api.deleteScript(s.id)) : undefined}
              />
            ))}
          </Section>

          <Section title="Approved" count={groups.approved.length}>
            {groups.approved.map((s) => <PupilCard key={s.id} s={s} chip="approved" />)}
          </Section>

          <details className="mt-10">
            <summary className="cursor-pointer text-lg font-semibold">Uploads ({data.submissions.length})</summary>
            <ul className="mt-3 space-y-4">
              {data.submissions.map((s) => (
                <UploadCard
                  key={s.id}
                  s={s}
                  onDelete={
                    isOwner
                      ? () =>
                          window.confirm("Delete this upload, its photos and every pupil's report from it? This can't be undone.") &&
                          act(api.deleteSubmission(s.id))
                      : undefined
                  }
                />
              ))}
            </ul>
          </details>
        </>
      )}
    </>
  );
}

function Section({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  if (count === 0) return null;
  return (
    <section className="mt-8">
      <h2 className="flex items-center justify-between px-1 text-sm font-semibold uppercase tracking-wide text-slate-500">
        <span>{title}</span>
        <span>{count}</span>
      </h2>
      <ul className="mt-3 space-y-3">{children}</ul>
    </section>
  );
}

function PupilCard({ s, chip, onRetry, onDelete }: { s: Script; chip: ChipKind; onRetry?: () => void; onDelete?: () => void }) {
  const outOf = s.scores ? s.scores.content.outOf + s.scores.language.outOf : null;
  const tone = chip === "review" ? "amber" : chip === "approved" ? "emerald" : chip === "failed" ? "red" : "slate";
  const body = (
    <>
      <Avatar name={s.name} tone={tone} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-lg font-semibold">
          {s.name}
          {s.splitConfidence === "low" && (
            <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 align-middle text-xs font-medium text-amber-900" title="Check the name and pages">
              check
            </span>
          )}
        </p>
        <p className="truncate text-sm text-slate-600">
          {s.status === "failed" ? s.error : s.summary ?? `${s.pages.length} page${s.pages.length === 1 ? "" : "s"}${s.classLabel ? ` · ${s.classLabel}` : ""}`}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {s.total != null && outOf != null && (
          <p className="text-2xl font-bold tabular-nums">
            {s.total}
            <span className="text-base font-medium text-slate-500">/{outOf}</span>
          </p>
        )}
        <Chip kind={chip} />
        {onRetry && (
          <button onClick={onRetry} className="rounded-lg px-2.5 py-1 text-sm font-medium text-blue-900 ring-1 ring-slate-300 hover:bg-slate-100">
            Retry
          </button>
        )}
        {onDelete && (
          <button onClick={onDelete} className="rounded-lg px-2.5 py-1 text-sm font-medium text-red-800 ring-1 ring-red-200 hover:bg-red-50">
            Delete
          </button>
        )}
      </div>
    </>
  );
  const cls = "flex items-center gap-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200";
  return (
    <li>
      {s.status === "done" ? (
        <Link to={`/scripts/${s.id}`} className={`${cls} hover:ring-blue-300`}>{body}</Link>
      ) : (
        <div className={cls}>{body}</div>
      )}
    </li>
  );
}

function UploadCard({ s, onDelete }: { s: Submission; onDelete?: () => void }) {
  const status = UPLOAD_STATUS[s.status] ?? { label: s.status, tone: "bg-slate-100 text-slate-800" };
  return (
    <li className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">{when.format(new Date(s.submittedAt ?? s.createdAt))}</p>
        <span className={`rounded-full px-2.5 py-0.5 text-sm font-medium ${status.tone}`}>{status.label}</span>
      </div>
      <p className="mt-1 text-sm text-slate-600">
        {s.questionPages} question page{s.questionPages === 1 ? "" : "s"} · {s.scriptPages} script page{s.scriptPages === 1 ? "" : "s"}
        {s.scripts.length > 0 && ` · ${s.scripts.length} pupil${s.scripts.length === 1 ? "" : "s"}`}
      </p>
      {s.splitNotes && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Check: {s.splitNotes}</p>}
      {onDelete && s.status !== "splitting" && (
        <button onClick={onDelete} className="mt-3 text-sm font-medium text-red-800 hover:underline">
          Delete upload
        </button>
      )}
      {s.status !== "uploading" && (
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
          {Array.from({ length: s.questionPages }, (_, i) => (
            <Thumb key={`q${i}`} src={fileUrl(s.id, "question", i + 1)} label={`Q${i + 1}`} />
          ))}
          {Array.from({ length: Math.min(PREVIEW, s.scriptPages) }, (_, i) => (
            <Thumb key={`p${i}`} src={fileUrl(s.id, "page", i + 1)} label={String(i + 1)} />
          ))}
          {s.scriptPages > PREVIEW && (
            <span className="flex h-24 w-[72px] shrink-0 items-center justify-center rounded-md bg-slate-100 text-sm text-slate-600">
              +{s.scriptPages - PREVIEW}
            </span>
          )}
        </div>
      )}
    </li>
  );
}

function Thumb({ src, label }: { src: string; label: string }) {
  return (
    <a href={src} target="_blank" rel="noreferrer" className="relative shrink-0">
      <img src={src} alt={`Page ${label}`} loading="lazy" className="h-24 w-[72px] rounded-md object-cover ring-1 ring-slate-200" />
      <span className="absolute left-1 top-1 rounded bg-black/70 px-1 text-[10px] font-semibold text-white">{label}</span>
    </a>
  );
}

function Sharing({ members, onShare, onUnshare }: { members: string[]; onShare: (u: string) => void; onUnshare: (u: string) => void }) {
  const [name, setName] = useState("");
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
      <span className="text-slate-600">Shared with:</span>
      {members.length === 0 && <span className="text-slate-500">nobody</span>}
      {members.map((m) => (
        <span key={m} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5">
          {m}
          <button aria-label={`Stop sharing with ${m}`} onClick={() => onUnshare(m)} className="text-slate-500 hover:text-red-700">×</button>
        </span>
      ))}
      <form
        className="inline-flex gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onShare(name.trim());
          setName("");
        }}
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="username"
          aria-label="Share with teacher (username)"
          className="w-32 rounded-lg border border-slate-300 px-2 py-1"
        />
        <button className="rounded-lg px-2.5 py-1 font-medium text-blue-900 ring-1 ring-slate-300 hover:bg-slate-100">Share</button>
      </form>
    </div>
  );
}
