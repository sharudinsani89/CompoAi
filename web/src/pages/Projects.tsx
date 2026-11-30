import { FolderOpen, Plus, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { api, type Guide, type Project } from "../api";

const dateFmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

export function Projects() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.projects().then(setProjects, (e: Error) => setError(e.message));
    api.guides().then(setGuides, () => {});
  }, []);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Projects</h1>
          <p className="mt-1 text-slate-600">Each project is one class's set of compositions.</p>
        </div>
        <Link to="/new" className="btn btn-primary">
          <Plus className="h-4 w-4" aria-hidden />
          New marking
        </Link>
      </div>

      {error && <p role="alert" className="mt-6 rounded-lg bg-red-50 px-4 py-3 text-red-800">{error}</p>}

      {!projects && !error && (
        <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Loading projects">
          {[0, 1, 2].map((i) => (
            <li key={i} className="h-36 animate-pulse rounded-2xl bg-slate-200/70" />
          ))}
        </ul>
      )}

      {projects?.length === 0 && (
        <div className="card mt-8 flex flex-col items-center px-6 py-14 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-50 text-brand-700"><FolderOpen className="h-6 w-6" aria-hidden /></span>
          <p className="mt-4 text-lg font-semibold">No projects yet</p>
          <p className="mt-1 max-w-sm text-slate-600">Start a new marking to upload a question paper and your pupils' compositions.</p>
          <Link to="/new" className="btn btn-primary mt-6"><Plus className="h-4 w-4" aria-hidden />New marking</Link>
        </div>
      )}

      {projects && projects.length > 0 && (
        <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((p) => (
            <li key={p.id}>
              <Link to={`/projects/${p.id}`} className="card card-hover group flex h-full flex-col p-5">
                <div className="flex items-start justify-between gap-3">
                  <h2 className="line-clamp-2 text-lg font-semibold text-slate-900 group-hover:text-brand-800">{p.title}</h2>
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700 transition-colors group-hover:bg-brand-900 group-hover:text-white">
                    <FolderOpen className="h-4.5 w-4.5" aria-hidden />
                  </span>
                </div>
                {p.guideId && <p className="mt-1 text-sm text-slate-500">{guides.find((g) => g.id === p.guideId)?.name}</p>}
                {p.role === "member" && <p className="mt-1 text-sm font-medium text-amber-800">Shared by {p.owner}</p>}
                <div className="mt-auto flex items-end justify-between pt-5">
                  <p className="flex items-center gap-1.5 text-sm text-slate-600">
                    <Users className="h-4 w-4 text-slate-400" aria-hidden />
                    <span className="font-semibold tabular-nums text-slate-900">{p.compositionCount}</span>
                    {p.compositionCount === 1 ? "pupil" : "pupils"}
                  </p>
                  <p className="text-xs text-slate-500">{dateFmt.format(new Date(p.createdAt))}</p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
