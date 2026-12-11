import { ArrowDown, ArrowUp, ChevronRight, ChevronsUpDown, MessageSquareText, Pencil, Plus, RotateCw, Trash2, Users, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, fileUrl, OTHERS, type ClassSummary, type Guide, type Project, type Script, type Submission } from "../api";
import { BackLink } from "../components/Layout";
import { Avatar, Chip, PupilPicker, type ChipKind } from "../components/StudentBits";

const when = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const graded = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const UPLOAD_STATUS: Record<string, { label: string; tone: string }> = {
  uploading: { label: "Upload not finished", tone: "bg-amber-50 text-amber-900 ring-amber-200" },
  submitted: { label: "Waiting to start", tone: "bg-brand-50 text-brand-900 ring-brand-200" },
  splitting: { label: "Sorting pages into pupils", tone: "bg-brand-50 text-brand-900 ring-brand-200" },
  split: { label: "Marking", tone: "bg-brand-50 text-brand-900 ring-brand-200" },
  done: { label: "Marked", tone: "bg-emerald-50 text-emerald-900 ring-emerald-200" },
  failed: { label: "Couldn't sort pages", tone: "bg-red-50 text-red-900 ring-red-200" },
};
const normal = (n: string) => n.toLowerCase().replace(/\s+/g, " ").trim();
const IN_PROGRESS = new Set(["submitted", "splitting", "split"]);
const POLL_MS = 15_000;
const PREVIEW = 8;

type Data = { project: Project; submissions: Submission[]; members: string[]; roster: string[] | null };
type Filter = "all" | "review" | "progress" | "attention" | "approved" | "unmatched";

/** The class-list name once matched, else the name read from the script. */
const shown = (s: Script) => s.student ?? s.name;
type SortKey = "name" | "score" | "graded";
type Sort = { key: SortKey; dir: "asc" | "desc" };

const chipOf = (s: Script): ChipKind =>
  s.status === "done" ? (s.approved ? "approved" : "review") : s.status === "failed" ? "failed" : s.status === "marking" ? "marking" : "queued";
const filterOf = (s: Script): Exclude<Filter, "all" | "unmatched"> =>
  s.status === "done" ? (s.approved ? "approved" : "review") : s.status === "failed" ? "attention" : "progress";

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "review", label: "To review" },
  { key: "progress", label: "In progress" },
  { key: "attention", label: "Needs attention" },
  { key: "approved", label: "Approved" },
  { key: "unmatched", label: "Not on class list" },
];
const SORT_OPTIONS: { value: string; label: string; sort: Sort }[] = [
  { value: "name-asc", label: "Name (A–Z)", sort: { key: "name", dir: "asc" } },
  { value: "name-desc", label: "Name (Z–A)", sort: { key: "name", dir: "desc" } },
  { value: "score-desc", label: "Score (high to low)", sort: { key: "score", dir: "desc" } },
  { value: "score-asc", label: "Score (low to high)", sort: { key: "score", dir: "asc" } },
  { value: "graded-desc", label: "Date graded (newest)", sort: { key: "graded", dir: "desc" } },
  { value: "graded-asc", label: "Date graded (oldest)", sort: { key: "graded", dir: "asc" } },
];

/** Pupils without a score or graded date always sort to the bottom, whichever direction. */
function sortPupils(list: Script[], { key, dir }: Sort) {
  const sign = dir === "asc" ? 1 : -1;
  const value = (s: Script) => (key === "name" ? shown(s).toLowerCase() : key === "score" ? s.total : s.gradedAt);
  return [...list].sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    if (va == null && vb == null) return shown(a).localeCompare(shown(b));
    if (va == null) return 1;
    if (vb == null) return -1;
    const cmp = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb));
    return cmp * sign || shown(a).localeCompare(shown(b));
  });
}

/** Results for one project ("class"): every pupil as a sortable row, the marking queue, and the uploads. */
export function ProjectDetail() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<Data | null>(null);
  const [classes, setClasses] = useState<ClassSummary[]>([]);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>({ key: "name", dir: "asc" });

  useEffect(() => {
    setData(null);
    api.project(id).then(setData, (e: Error) => setError(e.message));
  }, [id]);
  useEffect(() => {
    api.classes().then((r) => setClasses(r.classes.filter((c) => c.role === "owner")), () => {});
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

  const pupils = useMemo(() => data?.submissions.flatMap((s) => s.scripts) ?? [], [data]);
  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: pupils.length, review: 0, progress: 0, attention: 0, approved: 0, unmatched: 0 };
    for (const p of pupils) {
      c[filterOf(p)]++;
      if (data?.roster && !p.student) c.unmatched++;
    }
    return c;
  }, [pupils, data?.roster]);
  const rows = useMemo(
    () =>
      sortPupils(
        filter === "all" ? pupils : pupils.filter((p) => (filter === "unmatched" ? !p.student : filterOf(p) === filter)),
        sort,
      ),
    [pupils, filter, sort],
  );

  const guide = guides.find((g) => g.id === data?.project.guideId);
  const isOwner = data?.project.role === "owner";
  const sorting = data?.submissions.filter((s) => s.status === "submitted" || s.status === "splitting") ?? [];
  const failedUploads = data?.submissions.filter((s) => s.status === "failed") ?? [];
  const reload = () => api.project(id).then(setData, (e: Error) => setError(e.message));
  const act = (p: Promise<unknown>) => p.then(reload, (e: Error) => setError(e.message));
  const rename = async () => {
    if (!data) return;
    const title = window.prompt("Project name", data.project.title)?.trim();
    if (!title || title === data.project.title) return;
    try {
      const project = await api.updateProject(id, { title });
      setData((d) => (d ? { ...d, project } : d));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const moveToClass = (classId: string) =>
    api.updateProject(id, { classId: classId === OTHERS ? null : classId }).then(
      (project) => setData((d) => (d ? { ...d, project } : d)),
      (e: Error) => setError(e.message),
    );
  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "name" ? "asc" : "desc" }));

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-w-full">
          <BackLink to={`/classes/${data?.project.classId ?? OTHERS}`}>{data ? (data.project.className ?? "Others") : "Class"}</BackLink>
          <div className="mt-1 flex items-center gap-1">
            <h1 className="title-large min-w-0 break-words">{data?.project.title ?? "Results"}</h1>
            {isOwner && (
              <button type="button" onClick={rename} className="btn btn-ghost min-h-10 shrink-0 rounded-lg px-2.5" aria-label="Rename this project" title="Rename">
                <Pencil className="h-4 w-4" aria-hidden />
              </button>
            )}
          </div>
          {data && (
            <p className="mt-1 text-sm text-slate-600">
              {guide?.name ?? "No guide chosen yet"} · {data.project.compositionCount} {data.project.compositionCount === 1 ? "pupil" : "pupils"}
              {!isOwner && ` · shared by ${data.project.owner}`}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to={`/projects/${id}/comments`} className="btn btn-secondary">
            <MessageSquareText className="h-4 w-4" aria-hidden />
            Students' comments
          </Link>
          <Link to={`/new?project=${id}`} className="btn btn-primary">
            <Plus className="h-4 w-4" aria-hidden />
            Add scripts
          </Link>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        {data && isOwner && (
          <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-[0.625rem] bg-white px-3 text-[0.9375rem] sm:max-w-sm">
            <span className="text-slate-500">Class</span>
            <select
              value={data.project.classId ?? OTHERS}
              onChange={(e) => void moveToClass(e.target.value)}
              aria-label="Change this project's class"
              className="min-w-0 flex-1 truncate bg-transparent text-right font-medium text-brand-800 focus:outline-none sm:text-left"
            >
              {classes.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
              {data.project.classId && !classes.some((c) => c.id === data.project.classId) && (
                <option value={data.project.classId}>{data.project.className}</option>
              )}
              <option value={OTHERS}>Others (no class)</option>
            </select>
          </label>
        )}
        {data && isOwner && <Sharing members={data.members} onShare={(u) => act(api.share(id, u))} onUnshare={(u) => act(api.unshare(id, u))} />}
      </div>

      {error && <p role="alert" className="mt-6 rounded-lg bg-red-50 px-4 py-3 text-red-800">{error}</p>}
      {!data && !error && <TableSkeleton />}

      {data && (
        <>
          {sorting.map((u) => (
            <div key={u.id} className="mt-6 flex items-center gap-3 rounded-xl bg-brand-50 px-4 py-3 text-sm text-brand-900 ring-1 ring-brand-100">
              <Chip kind={u.status === "splitting" ? "sorting" : "queued"} />
              <span>
                {u.scriptPages} script page{u.scriptPages === 1 ? "" : "s"} uploaded {when.format(new Date(u.submittedAt ?? u.createdAt))} are being sorted into pupils.
              </span>
            </div>
          ))}
          {failedUploads.map((u) => (
            <div key={u.id} className="mt-6 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-900 ring-1 ring-red-200">
              Upload of {when.format(new Date(u.submittedAt ?? u.createdAt))}: {u.error ?? "the pages couldn't be sorted into pupils."}
            </div>
          ))}

          {counts.unmatched > 0 && (
            <div className="mt-6 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200">
              {counts.unmatched === 1 ? "1 script's name isn't" : `${counts.unmatched} scripts' names aren't`} on the class list.
              Choose the right pupil for each in the list below.{" "}
              {filter !== "unmatched" && (
                <button onClick={() => setFilter("unmatched")} className="font-medium text-brand-800 underline">Show them</button>
              )}
            </div>
          )}
          {data.project.classId && data.roster?.length === 0 && pupils.length > 0 && (
            <p className="mt-6 rounded-xl bg-white px-4 py-3 text-sm text-slate-600">
              Add pupils to {data.project.className}'s class list to match scripts to them.
            </p>
          )}

          {pupils.length > 0 && <Stats pupils={pupils} />}

          {data.submissions.length === 0 ? (
            <div className="card mt-8 flex flex-col items-center px-6 py-14 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-50 text-brand-700"><Users className="h-6 w-6" aria-hidden /></span>
              <p className="mt-4 text-lg font-semibold">No scripts yet</p>
              <p className="mt-1 max-w-sm text-slate-600">Photograph or upload the question paper and your pupils' scripts to start marking.</p>
              <Link to={`/new?project=${id}`} className="btn btn-primary mt-6"><Plus className="h-4 w-4" aria-hidden />Add scripts</Link>
            </div>
          ) : (
            <section className="mt-6" aria-labelledby="pupils-heading">
              <h2 id="pupils-heading" className="sr-only">Pupils</h2>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="segmented max-w-full gap-0.5 overflow-x-auto" role="tablist" aria-label="Filter pupils">
                  {FILTERS.filter((f) => f.key === "all" || counts[f.key] > 0).map((f) => (
                    <button
                      key={f.key}
                      role="tab"
                      aria-selected={filter === f.key}
                      onClick={() => setFilter(f.key)}
                      className="inline-flex shrink-0 items-center gap-1.5 !px-3"
                    >
                      {f.label}
                      <span className={`num text-xs font-medium ${filter === f.key ? "text-brand-800" : "text-slate-500"}`}>
                        {counts[f.key]}
                      </span>
                    </button>
                  ))}
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <span className="text-slate-500">Sort by</span>
                  <select
                    value={`${sort.key}-${sort.dir}`}
                    onChange={(e) => setSort(SORT_OPTIONS.find((o) => o.value === e.target.value)!.sort)}
                    className="min-h-10 rounded-[0.625rem] bg-white px-2.5 font-medium text-brand-800"
                  >
                    {SORT_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="card mt-3 overflow-hidden">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[var(--color-line)] text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <SortHeader label="Pupil" k="name" sort={sort} onSort={toggleSort} className="pl-4" />
                      <th scope="col" className="hidden px-3 py-3 font-semibold sm:table-cell">Status</th>
                      <th scope="col" className="hidden px-3 py-3 text-right font-semibold md:table-cell">Content</th>
                      <th scope="col" className="hidden px-3 py-3 text-right font-semibold md:table-cell">Language</th>
                      <SortHeader label="Total" k="score" sort={sort} onSort={toggleSort} className="text-right" />
                      <SortHeader label="Graded" k="graded" sort={sort} onSort={toggleSort} className="hidden lg:table-cell" />
                      <th scope="col" className="w-px px-3 py-3"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-line)]">
                    {rows.map((s) => (
                      <PupilRow
                        key={s.id}
                        s={s}
                        roster={data.roster?.length ? data.roster : null}
                        onMatch={(student) => act(api.matchPupil(s.id, student))}
                        onOpen={() => navigate(`/scripts/${s.id}`)}
                        onRetry={s.status === "failed" ? () => act(api.retry(s.id)) : undefined}
                        onDelete={
                          isOwner && s.status === "failed"
                            ? () => window.confirm(`Delete ${shown(s)}? This can't be undone.`) && act(api.deleteScript(s.id))
                            : undefined
                        }
                      />
                    ))}
                    {rows.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-4 py-10 text-center text-slate-500">No pupils in this view.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {busy && (
                <p className="mt-3 text-sm text-slate-500">
                  Marking runs in the background, usually within a few minutes. You can close this page; the list updates by itself.
                </p>
              )}
            </section>
          )}

          {data.submissions.length > 0 && (
            <details className="group mt-10">
              <summary className="flex list-none items-center gap-2 text-sm font-semibold text-slate-700">
                <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" aria-hidden />
                Uploads ({data.submissions.length})
              </summary>
              <ul className="mt-3 space-y-3">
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
          )}
        </>
      )}
    </>
  );
}

function SortHeader({ label, k, sort, onSort, className = "" }: { label: string; k: SortKey; sort: Sort; onSort: (k: SortKey) => void; className?: string }) {
  const active = sort.key === k;
  const Icon = !active ? ChevronsUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th scope="col" aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"} className={`px-3 py-2 font-semibold ${className}`}>
      <button
        onClick={() => onSort(k)}
        className={`inline-flex items-center gap-1 rounded-md px-1 py-1 uppercase tracking-wider hover:text-slate-900 ${active ? "text-brand-800" : ""}`}
      >
        {label}
        <Icon className="h-3.5 w-3.5" aria-hidden />
      </button>
    </th>
  );
}

/** At-a-glance numbers for the class: how far marking has got and the average mark. */
function Stats({ pupils }: { pupils: Script[] }) {
  const marked = pupils.filter((p) => p.status === "done" && p.total != null && p.scores);
  const approved = marked.filter((p) => p.approved).length;
  const outOf = marked[0]?.scores ? marked[0].scores.content.outOf + marked[0].scores.language.outOf : null;
  const avg = marked.length ? marked.reduce((t, p) => t + (p.total ?? 0), 0) / marked.length : null;
  const items: { label: string; value: string; sub?: string }[] = [
    { label: "Pupils", value: String(pupils.length) },
    { label: "Marked", value: String(marked.length), sub: `of ${pupils.length}` },
    { label: "Approved", value: String(approved), sub: `of ${marked.length}` },
    { label: "Average", value: avg == null ? "–" : avg.toFixed(1), sub: outOf ? `/${outOf}` : undefined },
  ];
  return (
    <dl className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-card)] bg-[var(--color-line)] sm:grid-cols-4">
      {items.map((it) => (
        <div key={it.label} className="bg-white px-4 py-3">
          <dt className="eyebrow">{it.label}</dt>
          <dd className="num mt-1 text-2xl font-semibold text-slate-900">
            {it.value}
            {it.sub && <span className="ml-1 text-sm font-medium text-slate-500">{it.sub}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function PupilRow({
  s,
  roster,
  onMatch,
  onOpen,
  onRetry,
  onDelete,
}: {
  s: Script;
  roster: string[] | null;
  onMatch: (student: string | null) => void;
  onOpen: () => void;
  onRetry?: () => void;
  onDelete?: () => void;
}) {
  const name = shown(s);
  const chip = chipOf(s);
  const outOf = s.scores ? s.scores.content.outOf + s.scores.language.outOf : null;
  const openable = s.status === "done";
  const tone = chip === "review" ? "amber" : chip === "approved" ? "emerald" : chip === "failed" ? "red" : "slate";
  return (
    <tr
      onClick={openable ? onOpen : undefined}
      className={`group transition-colors ${openable ? "cursor-pointer hover:bg-[#f7f7fa] active:bg-slate-200" : ""}`}
    >
      <td className="py-3 pl-4 pr-3">
        <div className="flex items-center gap-3">
          <Avatar name={name} tone={tone} size="sm" />
          <div className="min-w-0">
            {openable ? (
              <Link to={`/scripts/${s.id}`} onClick={(e) => e.stopPropagation()} className="font-semibold text-slate-900 hover:text-brand-800">
                {name}
              </Link>
            ) : (
              <span className="font-semibold text-slate-900">{name}</span>
            )}
            {s.splitConfidence === "low" && (
              <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-900" title="Check the name and pages">check</span>
            )}
            {s.student && s.match !== "exact" && normal(s.student) !== normal(s.name) && (
              <p className="break-words text-xs text-slate-500">Written as “{s.name}”</p>
            )}
            {roster && !s.student && (
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-900">Not on class list</span>
                <PupilPicker roster={roster} suggestions={s.suggestions} student={null} manual={false} onPick={onMatch} label={`Match ${s.name} to a pupil`} />
              </div>
            )}
            <p className="line-clamp-2 break-words text-xs text-slate-500">
              {s.status === "failed" ? s.error : `${s.pages.length} page${s.pages.length === 1 ? "" : "s"}${s.classLabel ? ` · ${s.classLabel}` : ""}`}
            </p>
            <span className="mt-1 inline-block sm:hidden"><Chip kind={chip} /></span>
          </div>
        </div>
      </td>
      <td className="hidden px-3 py-3 sm:table-cell"><Chip kind={chip} /></td>
      <td className="hidden px-3 py-3 text-right num text-slate-700 md:table-cell">
        {s.scores ? `${s.scores.content.mark}/${s.scores.content.outOf}` : "–"}
      </td>
      <td className="hidden px-3 py-3 text-right num text-slate-700 md:table-cell">
        {s.scores ? `${s.scores.language.mark}/${s.scores.language.outOf}` : "–"}
      </td>
      <td className="px-3 py-3 text-right">
        {s.total != null && outOf != null ? (
          <span className="text-base font-semibold num text-slate-900">
            {s.total}<span className="text-xs font-medium text-slate-500">/{outOf}</span>
          </span>
        ) : (
          <span className="text-slate-500">–</span>
        )}
      </td>
      <td className="num hidden whitespace-nowrap px-3 py-3 text-slate-600 lg:table-cell">{s.gradedAt ? graded.format(new Date(s.gradedAt)) : "–"}</td>
      <td className="px-2 py-3 sm:px-3">
        <div className="flex flex-col items-end gap-1 sm:flex-row sm:items-center sm:justify-end">
          {onRetry && (
            <button onClick={(e) => { e.stopPropagation(); onRetry(); }} className="btn btn-secondary btn-sm" aria-label={`Retry ${name}`}>
              <RotateCw className="h-3.5 w-3.5" aria-hidden />
              <span className="hidden sm:inline">Retry</span>
            </button>
          )}
          {onDelete && (
            <button onClick={(e) => { e.stopPropagation(); onDelete(); }} className="btn btn-danger btn-sm" aria-label={`Delete ${name}`}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
          {openable && <ChevronRight className="chevron" aria-hidden />}
        </div>
      </td>
    </tr>
  );
}

function TableSkeleton() {
  return (
    <div className="card mt-6 divide-y divide-slate-100" aria-label="Loading pupils">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-4">
          <span className="h-9 w-9 animate-pulse rounded-full bg-slate-200" />
          <span className="h-4 w-40 animate-pulse rounded bg-slate-200" />
          <span className="ml-auto h-4 w-12 animate-pulse rounded bg-slate-200" />
        </div>
      ))}
    </div>
  );
}

function UploadCard({ s, onDelete }: { s: Submission; onDelete?: () => void }) {
  const status = UPLOAD_STATUS[s.status] ?? { label: s.status, tone: "bg-slate-50 text-slate-800 ring-slate-200" };
  return (
    <li className="card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">{when.format(new Date(s.submittedAt ?? s.createdAt))}</p>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ${status.tone}`}>{status.label}</span>
      </div>
      <p className="mt-1 text-sm text-slate-600">
        {s.questionPages} question page{s.questionPages === 1 ? "" : "s"} · {s.scriptPages} script page{s.scriptPages === 1 ? "" : "s"}
        {s.scripts.length > 0 && ` · ${s.scripts.length} pupil${s.scripts.length === 1 ? "" : "s"}`}
      </p>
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
            <span className="flex h-24 w-[72px] shrink-0 items-center justify-center rounded-md bg-slate-100 text-sm text-slate-600">+{s.scriptPages - PREVIEW}</span>
          )}
        </div>
      )}
      {onDelete && s.status !== "splitting" && (
        <button onClick={onDelete} className="btn btn-danger btn-sm mt-3">
          <Trash2 className="h-3.5 w-3.5" aria-hidden />
          Delete upload
        </button>
      )}
    </li>
  );
}

function Thumb({ src, label }: { src: string; label: string }) {
  return (
    <a href={src} target="_blank" rel="noreferrer" className="relative shrink-0 rounded-md ring-offset-2 transition-shadow hover:ring-2 hover:ring-brand-300">
      <img src={src} alt={`Page ${label}`} loading="lazy" className="h-24 w-[72px] rounded-md object-cover ring-1 ring-slate-200" />
      <span className="absolute left-1 top-1 rounded bg-black/70 px-1 text-[10px] font-semibold text-white">{label}</span>
    </a>
  );
}

function Sharing({ members, onShare, onUnshare }: { members: string[]; onShare: (u: string) => void; onUnshare: (u: string) => void }) {
  const [name, setName] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-slate-500">Shared with</span>
      {members.length === 0 && <span className="text-slate-500">nobody</span>}
      {members.map((m) => (
        <span key={m} className="inline-flex items-center gap-1 rounded-full bg-white py-0.5 pl-2.5 pr-1">
          {m}
          <button aria-label={`Stop sharing with ${m}`} onClick={() => onUnshare(m)} className="-my-1 rounded-full p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700">
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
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
          className="input !min-h-9 w-32 !text-sm"
        />
        <button className="btn btn-secondary btn-sm">Share</button>
      </form>
    </div>
  );
}
