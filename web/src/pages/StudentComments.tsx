import { Printer } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { api, type Project } from "../api";
import { CommentBody } from "../components/CommentBody";
import type { CommentView } from "../lib/comments";

type Pupil = { scriptId: string; name: string; classLabel: string | null; comments: { content: CommentView; language: CommentView } | null };

/**
 * Printable sheet: one table per pupil (name above Content | Language comments, no marks),
 * with dashed cut lines so the teacher can cut each out and attach it to the script.
 */
export function StudentComments() {
  const { id = "" } = useParams();
  const [data, setData] = useState<{ project: Project; pupils: Pupil[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<"upload" | "name">("upload");

  useEffect(() => {
    api.projectComments(id).then(setData, (e: Error) => setError(e.message));
  }, [id]);

  const pupils = useMemo(() => {
    const list = [...(data?.pupils ?? [])];
    if (order === "name") list.sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }, [data, order]);

  return (
    <>
      <div className="print:hidden">
        <Link to={`/projects/${id}`} className="text-sm font-medium text-slate-500 hover:text-brand-800">← Results</Link>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Students' comments</h1>
            {data && <p className="mt-1 text-slate-600">{data.project.title} · {pupils.length} marked pupil{pupils.length === 1 ? "" : "s"}</p>}
          </div>
          <div className="flex items-center gap-2">
            <select value={order} onChange={(e) => setOrder(e.target.value as "upload" | "name")} aria-label="Order" className="rounded-lg border border-slate-300 bg-white px-3 py-2">
              <option value="upload">Upload order</option>
              <option value="name">Name A–Z</option>
            </select>
            <button onClick={() => window.print()} disabled={!pupils.length} className="btn btn-primary">
              <Printer className="h-4 w-4" aria-hidden />
            Print
            </button>
          </div>
        </div>
        <p className="mt-2 text-sm text-slate-600">Cut along the dashed lines and attach each table to the pupil's script.</p>
      </div>

      {error && <p role="alert" className="mt-6 rounded-lg bg-red-50 px-4 py-3 text-red-800">{error}</p>}
      {!data && !error && <p className="mt-8 text-slate-500">Loading…</p>}
      {data && pupils.length === 0 && <p className="mt-8 text-slate-600">No pupils have been marked yet.</p>}

      <div className="mt-6 space-y-6 print:mt-0 print:space-y-0">
        {pupils.map((p) => (
          <table key={p.scriptId} className="w-full break-inside-avoid border-2 border-dashed border-slate-400 bg-white text-left print:mb-4">
            <thead>
              <tr>
                <th colSpan={2} className="border-b border-slate-300 px-3 py-2 text-lg">
                  {p.name}
                  {p.classLabel && <span className="ml-2 text-sm font-normal text-slate-500">{p.classLabel}</span>}
                </th>
              </tr>
              <tr className="bg-slate-50 text-sm">
                <th className="w-1/2 border-b border-r border-slate-300 px-3 py-1.5">Content</th>
                <th className="w-1/2 border-b border-slate-300 px-3 py-1.5">Language</th>
              </tr>
            </thead>
            <tbody>
              <tr className="align-top">
                <td className="border-r border-slate-300 px-3 py-2">
                  <CommentBody comment={p.comments?.content ?? null} compact />
                </td>
                <td className="px-3 py-2">
                  <CommentBody comment={p.comments?.language ?? null} compact />
                </td>
              </tr>
            </tbody>
          </table>
        ))}
      </div>
    </>
  );
}
