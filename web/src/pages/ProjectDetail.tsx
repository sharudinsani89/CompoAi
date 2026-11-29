import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { api, fileUrl, type Guide, type Project, type Submission } from "../api";

const when = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const STATUS: Record<string, { label: string; tone: string }> = {
  uploading: { label: "Upload not finished", tone: "bg-amber-100 text-amber-900" },
  submitted: { label: "Waiting for marking", tone: "bg-blue-100 text-blue-900" },
};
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
          {data.submissions.some((s) => s.status === "submitted") && (
            <p className="mt-6 rounded-lg bg-blue-50 px-4 py-3 text-sm text-blue-900">
              Automatic marking is being built next. Uploaded scripts are stored safely and will be marked once it's ready.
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
