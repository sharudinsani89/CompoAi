import { ChevronRight, FileText } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { api, type ClassScript, type ClassSummary, type Guide } from "../api";
import { BackLink } from "../components/Layout";
import { Avatar, Chip, type ChipKind } from "../components/StudentBits";

const dateFmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

type Data = { class: ClassSummary; student: string; scripts: ClassScript[] };

const chipOf = (s: ClassScript): ChipKind =>
  s.status === "done" ? (s.approved ? "approved" : "review") : s.status === "failed" ? "failed" : s.status === "marking" ? "marking" : "queued";

/** One pupil in a class: every composition matched to them, across the class's projects. */
export function PupilDetail() {
  const { id = "", name = "" } = useParams();
  const [data, setData] = useState<Data | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setError(null);
    api.pupil(id, name).then(setData, (e: Error) => setError(e.message));
    api.guides().then(setGuides, () => {});
  }, [id, name]);

  const marked = data?.scripts.filter((s) => s.status === "done" && s.scores) ?? [];

  return (
    <div className="mx-auto max-w-3xl">
      <BackLink to={`/classes/${id}`}>{data?.class.name ?? "Class"}</BackLink>

      <div className="mt-2 flex items-center gap-4">
        <Avatar name={data?.student ?? name} tone="slate" size="lg" />
        <div className="min-w-0">
          <h1 className="title-large break-words">{data?.student ?? name}</h1>
          {data && (
            <p className="text-slate-500">
              {data.scripts.length} {data.scripts.length === 1 ? "composition" : "compositions"} · {marked.length} marked
            </p>
          )}
        </div>
      </div>

      {error && <p role="alert" className="mt-6 rounded-xl bg-red-50 px-4 py-3 text-red-800">{error}</p>}

      <section className="mt-8" aria-label="Compositions">
        <h2 className="list-header">Compositions</h2>
        {!data && !error && <div className="list-group h-32 animate-pulse" />}
        {data && data.scripts.length === 0 && (
          <div className="card flex flex-col items-center px-6 py-10 text-center">
            <FileText className="h-8 w-8 text-slate-400" aria-hidden />
            <p className="mt-3 font-semibold">No compositions yet</p>
            <p className="mt-1 max-w-sm text-sm text-slate-500">
              Scripts appear here once their name matches this pupil, or once you match them on a project's results page.
            </p>
          </div>
        )}
        {data && data.scripts.length > 0 && (
          <ul className="list-group">
            {data.scripts.map((s) => {
              const outOf = s.scores ? s.scores.content.outOf + s.scores.language.outOf : null;
              return (
                <li key={s.id}>
                  <Link to={`/scripts/${s.id}`} className="list-row">
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-slate-900">{s.projectTitle}</span>
                      <span className="block text-sm text-slate-500">
                        {[guides.find((g) => g.id === s.guideId)?.name, dateFmt.format(new Date(s.gradedAt ?? s.createdAt))].filter(Boolean).join(" · ")}
                      </span>
                      {s.scores && (
                        <span className="num block text-sm text-slate-600">
                          Content {s.scores.content.mark}/{s.scores.content.outOf} · Language {s.scores.language.mark}/{s.scores.language.outOf}
                        </span>
                      )}
                      <span className="mt-1 inline-block"><Chip kind={chipOf(s)} /></span>
                    </span>
                    {s.total != null && outOf != null && (
                      <span className="num text-lg font-semibold text-slate-900">
                        {s.total}
                        <span className="text-xs font-medium text-slate-500">/{outOf}</span>
                      </span>
                    )}
                    <ChevronRight className="chevron" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
