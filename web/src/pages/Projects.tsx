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
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Projects</h1>
        <Link
          to="/new"
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-900 px-4 py-2.5 font-semibold text-white shadow-sm hover:bg-blue-800"
        >
          <span aria-hidden className="text-lg leading-none">+</span> New
        </Link>
      </div>

      {error && <p role="alert" className="mt-6 rounded-lg bg-red-50 px-4 py-3 text-red-800">{error}</p>}

      {!projects && !error && (
        <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Loading projects">
          {[0, 1, 2].map((i) => (
            <li key={i} className="h-28 animate-pulse rounded-xl bg-slate-200/70" />
          ))}
        </ul>
      )}

      {projects?.length === 0 && (
        <div className="mt-10 rounded-xl border-2 border-dashed border-slate-300 px-6 py-12 text-center">
          <p className="text-lg font-medium">No projects yet</p>
          <p className="mt-1 text-slate-600">Tap <strong>New</strong> to upload a question paper and your students' compositions.</p>
        </div>
      )}

      {projects && projects.length > 0 && (
        <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((p) => (
            <li key={p.id}>
              <Link
                to={`/projects/${p.id}`}
                className="block h-full rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200 transition hover:shadow-md hover:ring-blue-300"
              >
                <h2 className="line-clamp-2 text-lg font-semibold text-slate-900">{p.title}</h2>
                {p.role === "member" && <p className="mt-1 text-sm font-medium text-amber-800">Shared by {p.owner}</p>}
                {p.guideId && (
                  <p className="mt-1 text-sm text-slate-500">{guides.find((g) => g.id === p.guideId)?.name}</p>
                )}
                <p className="mt-3 text-3xl font-bold text-blue-900">{p.compositionCount}</p>
                <p className="text-sm text-slate-600">
                  {p.compositionCount === 1 ? "composition" : "compositions"} · {dateFmt.format(new Date(p.createdAt))}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
