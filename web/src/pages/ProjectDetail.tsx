import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { api, type Project } from "../api";

export function ProjectDetail() {
  const { id = "" } = useParams();
  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.project(id).then(setProject, (e: Error) => setError(e.message));
  }, [id]);

  return (
    <>
      <Link to="/" className="text-sm font-medium text-blue-900 hover:underline">← Projects</Link>
      {error && <p role="alert" className="mt-6 rounded-lg bg-red-50 px-4 py-3 text-red-800">{error}</p>}
      {project && (
        <>
          <h1 className="mt-2 text-2xl font-semibold">{project.title}</h1>
          <p className="mt-1 text-slate-600">
            {project.compositionCount} {project.compositionCount === 1 ? "composition" : "compositions"}
          </p>
          <p className="mt-6 text-slate-600">Student reports will be listed here.</p>
        </>
      )}
    </>
  );
}
