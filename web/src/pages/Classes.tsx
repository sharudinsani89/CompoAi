import { ChevronRight, Plus, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { api, OTHERS, type ClassSummary } from "../api";
import { ClassIcon } from "../components/ClassIcon";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Home page: the teacher's classes as an iOS inset grouped list, with untagged projects under "Others". */
export function Classes() {
  const [data, setData] = useState<{ classes: ClassSummary[]; othersCount: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.classes().then(setData, (e: Error) => setError(e.message));
  }, []);

  const mine = data?.classes.filter((c) => c.role === "owner") ?? [];
  const shared = data?.classes.filter((c) => c.role === "member") ?? [];

  return (
    <div className="mx-auto max-w-3xl">
      <div className="flex items-end justify-between gap-4">
        <h1 className="title-large">Classes</h1>
        <Link to="/classes/new" className="btn btn-secondary btn-sm">
          <Plus className="h-4 w-4" aria-hidden />
          New class
        </Link>
      </div>
      <p className="mt-1 text-slate-500">Each class holds its pupils and its marking projects.</p>

      {error && <p role="alert" className="mt-6 rounded-xl bg-red-50 px-4 py-3 text-red-800">{error}</p>}

      {!data && !error && (
        <div className="list-group mt-6" aria-label="Loading classes">
          {[0, 1, 2].map((i) => (
            <div key={i} className="list-row" style={{ ["--row-inset" as string]: "4rem" }}>
              <span className="h-9 w-9 animate-pulse rounded-[0.55rem] bg-slate-200" />
              <span className="h-4 w-40 animate-pulse rounded bg-slate-200" />
            </div>
          ))}
        </div>
      )}

      {data && data.classes.length === 0 && (
        <div className="card mt-6 flex flex-col items-center px-6 py-12 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-50 text-brand-800">
            <Users className="h-7 w-7" aria-hidden />
          </span>
          <p className="mt-4 text-lg font-semibold">Set up your first class</p>
          <p className="mt-1 max-w-sm text-slate-500">
            Add a class and its pupils' names, typed in or from an Excel file. Then start a marking project for it.
          </p>
          <Link to="/classes/new" className="btn btn-primary mt-6">
            <Plus className="h-4 w-4" aria-hidden />
            New class
          </Link>
        </div>
      )}

      {data && mine.length > 0 && <ClassList title="My classes" classes={mine} />}
      {data && shared.length > 0 && <ClassList title="Shared with me" classes={shared} />}

      {data && data.othersCount > 0 && (
        <section className="mt-8">
          <div className="list-group" style={{ ["--row-inset" as string]: "4rem" }}>
            <Link to={`/classes/${OTHERS}`} className="list-row">
              <ClassIcon name="Others" others />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-slate-900">Others</span>
                <span className="block text-sm text-slate-500">Projects without a class</span>
              </span>
              <span className="num text-slate-500">{data.othersCount}</span>
              <ChevronRight className="chevron" aria-hidden />
            </Link>
          </div>
          <p className="list-footer">Open a project and choose its class to move it out of Others.</p>
        </section>
      )}
    </div>
  );
}

function ClassList({ title, classes }: { title: string; classes: ClassSummary[] }) {
  return (
    <section className="mt-8" aria-label={title}>
      <h2 className="list-header">{title}</h2>
      <ul className="list-group" style={{ ["--row-inset" as string]: "4rem" }}>
        {classes.map((c) => (
          <li key={c.id}>
            <Link to={`/classes/${c.id}`} className="list-row">
              <ClassIcon name={c.name} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-slate-900">{c.name}</span>
                <span className="block text-sm text-slate-500">
                  {plural(c.studentCount, "pupil")} · {plural(c.projectCount, "project")}
                  {c.role === "member" && ` · ${c.owner}`}
                </span>
              </span>
              <ChevronRight className="chevron" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
