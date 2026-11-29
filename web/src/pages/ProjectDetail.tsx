import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { api, fileUrl, type Guide, type Project, type Script, type Submission } from "../api";

const when = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const STATUS: Record<string, { label: string; tone: string }> = {
  uploading: { label: "Upload not finished", tone: "bg-amber-100 text-amber-900" },
  submitted: { label: "Waiting to start", tone: "bg-blue-100 text-blue-900" },
  splitting: { label: "Sorting pages into pupils", tone: "bg-blue-100 text-blue-900" },
  split: { label: "Marking", tone: "bg-blue-100 text-blue-900" },
  done: { label: "Marked", tone: "bg-emerald-100 text-emerald-900" },
  failed: { label: "Couldn't sort pages", tone: "bg-red-100 text-red-900" },
};
const SCRIPT_STATUS: Record<Script["status"], { label: string; tone: string }> = {
  queued: { label: "Waiting", tone: "text-slate-600" },
  marking: { label: "Marking…", tone: "text-blue-900" },
  done: { label: "Marked", tone: "text-emerald-800" },
  failed: { label: "Failed", tone: "text-red-800" },
};
const IN_PROGRESS = new Set(["submitted", "splitting", "split"]);
const POLL_MS = 15_000;
const PREVIEW = 8;

export function ProjectDetail() {
  const { id = "" } = useParams();
  const [data, setData] = useState<{ project: Project; submissions: Submission[] } | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.project(id).then(setData, (e: Error) => setError(e.message));
    api.guides().then(setGuides, () => {});
  }, [id]);

  // Marking runs in the background; refresh while anything is still in progress.
  const busy = data?.submissions.some((s) => IN_PROGRESS.has(s.status)) ?? false;
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") api.project(id).then(setData, () => {});
    }, POLL_MS);
    return () => clearInterval(t);
  }, [id, busy]);

  const guideName = (gid: string | null) => guides.find((g) => g.id === gid)?.name ?? "No guide chosen yet";

  return (
    <>
      <Link to="/" className="text-sm font-medium text-blue-900 hover:underline">← Projects</Link>
      {error && <p role="alert" className="mt-6 rounded-lg bg-red-50 px-4 py-3 text-red-800">{error}</p>}
      {data && (
        <>
          <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold">{data.project.title}</h1>
              <p className="mt-1 text-slate-600">
                {guideName(data.project.guideId)} · {data.project.compositionCount}{" "}
                {data.project.compositionCount === 1 ? "composition" : "compositions"}
              </p>
            </div>
            <Link
              to={`/new?project=${data.project.id}`}
              className="rounded-lg bg-blue-900 px-4 py-2.5 font-semibold text-white shadow-sm hover:bg-blue-800"
            >
              + Add scripts
            </Link>
          </div>

          <h2 className="mt-8 text-lg font-semibold">Uploads</h2>
          {data.submissions.length === 0 && <p className="mt-2 text-slate-600">Nothing uploaded yet.</p>}
          <ul className="mt-3 space-y-4">
            {data.submissions.map((s) => {
              const status = STATUS[s.status] ?? { label: s.status, tone: "bg-slate-100 text-slate-800" };
              return (
                <li key={s.id} className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium">{when.format(new Date(s.submittedAt ?? s.createdAt))}</p>
                    <span className={`rounded-full px-2.5 py-0.5 text-sm font-medium ${status.tone}`}>{status.label}</span>
                  </div>
                  <p className="mt-1 text-sm text-slate-600">
                    {s.questionPages} question page{s.questionPages === 1 ? "" : "s"} · {s.scriptPages} script page
                    {s.scriptPages === 1 ? "" : "s"}
                  </p>
                  {s.error && s.status === "failed" && <p className="mt-2 text-sm text-red-800">{s.error}</p>}
                  {s.scripts.length > 0 && <ScriptTable scripts={s.scripts} />}
                  {s.splitNotes && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Check: {s.splitNotes}</p>}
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
            })}
          </ul>
          {busy && (
            <p className="mt-6 rounded-lg bg-blue-50 px-4 py-3 text-sm text-blue-900">
              Marking runs in the background, usually within a few minutes (occasionally up to an hour). You can close this page;
              results will be here when you come back.
            </p>
          )}
        </>
      )}
    </>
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

function ScriptTable({ scripts }: { scripts: Script[] }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-slate-500">
          <tr>
            <th className="py-1.5 pr-3 font-medium">Pupil</th>
            <th className="py-1.5 pr-3 font-medium">Pages</th>
            <th className="py-1.5 pr-3 text-right font-medium">Content</th>
            <th className="py-1.5 pr-3 text-right font-medium">Language</th>
            <th className="py-1.5 text-right font-medium">Total</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {scripts.map((sc) => {
            const st = SCRIPT_STATUS[sc.status];
            return (
              <tr key={sc.id}>
                <td className="py-2 pr-3">
                  <span className="font-medium">{sc.name}</span>
                  {sc.splitConfidence === "low" && (
                    <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900" title="Check the name and pages">check</span>
                  )}
                  {sc.status !== "done" && <span className={`block text-xs ${st.tone}`}>{st.label}{sc.error && sc.status === "failed" ? `: ${sc.error}` : ""}</span>}
                </td>
                <td className="py-2 pr-3 text-slate-600">{sc.pages.join(", ")}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{sc.scores ? `${sc.scores.content.mark}/${sc.scores.content.outOf}` : "–"}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{sc.scores ? `${sc.scores.language.mark}/${sc.scores.language.outOf}` : "–"}</td>
                <td className="py-2 text-right font-semibold tabular-nums">
                  {sc.scores ? `${sc.total}/${sc.scores.content.outOf + sc.scores.language.outOf}` : "–"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
