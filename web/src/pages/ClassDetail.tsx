import { ChevronRight, FolderOpen, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { api, OTHERS, type ClassDetailData, type Guide } from "../api";
import { ClassIcon } from "../components/ClassIcon";
import { BackLink } from "../components/Layout";

const dateFmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

type Data = ClassDetailData;

/** One class: its marking projects and its pupils. The "others" id lists projects without a class. */
export function ClassDetail() {
  const { id = "" } = useParams();
  const others = id === OTHERS;
  const [data, setData] = useState<Data | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setError(null);
    api.class(id).then(setData, (e: Error) => setError(e.message));
    api.guides().then(setGuides, () => {});
  }, [id]);

  const cls = data?.class;
  const name = others ? "Others" : (cls?.name ?? "");
  const isOwner = others || cls?.role === "owner";

  return (
    <div className="mx-auto max-w-3xl">
      <div className="flex items-center justify-between gap-3">
        <BackLink to="/">Classes</BackLink>
        {cls && cls.role === "owner" && (
          <Link to={`/classes/${id}/edit`} className="btn btn-ghost btn-sm text-[1.0625rem] font-normal">
            Edit
          </Link>
        )}
      </div>

      <div className="mt-2 flex items-center gap-4">
        {(data || others) && <ClassIcon name={name} size={56} others={others} />}
        <div className="min-w-0">
          <h1 className="title-large break-words">{name || " "}</h1>
          {data && (
            <p className="text-slate-500">
              {others
                ? "Projects not tagged to a class"
                : `${data.students.length} ${data.students.length === 1 ? "pupil" : "pupils"}${cls && cls.role === "member" ? ` · ${cls.owner}'s class` : ""}`}
            </p>
          )}
        </div>
      </div>

      {error && <p role="alert" className="mt-6 rounded-xl bg-red-50 px-4 py-3 text-red-800">{error}</p>}

      {isOwner && data && (
        <Link to={others ? "/new" : `/new?class=${id}`} className="btn btn-primary mt-6 w-full sm:w-auto">
          <Plus className="h-4 w-4" aria-hidden />
          New marking for {others ? "a project" : "this class"}
        </Link>
      )}

      <section className="mt-8" aria-label="Projects">
        <h2 className="list-header">Projects</h2>
        {!data && !error && <div className="list-group h-32 animate-pulse" />}
        {data && data.projects.length === 0 && (
          <div className="card flex flex-col items-center px-6 py-10 text-center">
            <FolderOpen className="h-8 w-8 text-slate-400" aria-hidden />
            <p className="mt-3 font-semibold">No projects yet</p>
            <p className="mt-1 max-w-sm text-sm text-slate-500">Start a new marking to upload a question paper and this class's compositions.</p>
          </div>
        )}
        {data && data.projects.length > 0 && (
          <ul className="list-group">
            {data.projects.map((p) => (
              <li key={p.id}>
                <Link to={`/projects/${p.id}`} className="list-row">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-slate-900">{p.title}</span>
                    <span className="block text-sm text-slate-500">
                      {[guides.find((g) => g.id === p.guideId)?.name, `${p.compositionCount} ${p.compositionCount === 1 ? "script" : "scripts"}`, dateFmt.format(new Date(p.createdAt))]
                        .filter(Boolean)
                        .join(" · ")}
                      {p.role === "member" && ` · shared by ${p.owner}`}
                    </span>
                  </span>
                  <ChevronRight className="chevron" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {data && !others && (data.unmatched?.length ?? 0) > 0 && (
        <section className="mt-8" aria-label="Scripts not matched to a pupil">
          <h2 className="list-header">Not on the class list ({data.unmatched!.length})</h2>
          <p className="mb-2 px-4 text-sm text-slate-500">
            The name read from these scripts didn't match a pupil. Open each one to choose the right pupil.
          </p>
          <ul className="list-group">
            {data.unmatched!.map((u) => (
              <li key={u.id}>
                <Link to={`/scripts/${u.id}`} className="list-row">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-slate-900">“{u.name}”</span>
                    <span className="block text-sm text-slate-500">
                      {u.projectTitle}
                      {u.suggestions.length > 0 && ` · maybe ${u.suggestions.join(" or ")}`}
                    </span>
                  </span>
                  <ChevronRight className="chevron" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data && !others && (
        <section className="mt-8" aria-label="Pupils">
          <h2 className="list-header">Pupils ({data.students.length})</h2>
          {data.students.length === 0 ? (
            <div className="card px-4 py-4 text-slate-500">
              No pupils yet.{" "}
              {cls?.role === "owner" && <Link to={`/classes/${id}/edit`} className="font-medium text-brand-800">Add pupils</Link>}
            </div>
          ) : (
            <ol className="list-group sm:columns-2 sm:gap-0" style={{ ["--row-inset" as string]: "3.25rem" }}>
              {data.students.map((s, i) => {
                const n = data.scriptCounts?.[i] ?? 0;
                return (
                  <li key={s} className="break-inside-avoid">
                    <Link to={`/classes/${id}/pupils/${encodeURIComponent(s)}`} className="list-row min-h-11 py-2">
                      <span className="num w-6 text-right text-sm text-slate-500">{i + 1}</span>
                      <span className="min-w-0 flex-1 break-words">{s}</span>
                      <span className="num text-sm text-slate-500" aria-label={`${n} ${n === 1 ? "composition" : "compositions"}`}>{n}</span>
                      <ChevronRight className="chevron" aria-hidden />
                    </Link>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      )}
    </div>
  );
}
