import { Check, ChevronRight, PenLine, Pencil, Printer } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { BackLink } from "../components/Layout";
import { api, scriptPageUrl, type ReportVersion, type ScriptDetail } from "../api";
import { Avatar, Chip, PupilPicker } from "../components/StudentBits";
import { CommentBody } from "../components/CommentBody";
import { commentsOf, type CommentView } from "../lib/comments";
import { canvasesToPdf, coordinateUnit, loadImage, renderScript, type Scores } from "../lib/annotate";

/** One pupil's marked composition: score card, approval, annotated pages and full comments. */
export function ScriptReport() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<ScriptDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [pages, setPages] = useState<HTMLCanvasElement[] | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [versions, setVersions] = useState<ReportVersion[]>([]);
  /** null = the current (latest) report. */
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setPages(null);
    api.script(id, version ?? undefined).then(setData, (e: Error) => setError(e.message));
  }, [id, version]);
  useEffect(() => {
    api.versions(id).then(setVersions, () => setVersions([]));
  }, [id]);
  const viewingOld = version !== null && !versions.find((v) => v.version === version)?.current;

  const s = data?.script;
  // The class-list name once matched, else the name read from the script.
  const pupil = s ? (s.student ?? s.name) : "";
  const report = data?.marking?.report;
  const [c, l] = s?.guide?.components ?? [];
  const scores: Scores | null =
    report && s?.guide && c && l
      ? { guideName: s.guide.name, content: { mark: report.content.mark, outOf: c.marks }, language: { mark: report.language.mark, outOf: l.marks } }
      : null;

  // Draw the annotated pages once the report and photos are here.
  useEffect(() => {
    if (!s || !report || !scores) return;
    let cancelled = false;
    Promise.all(Array.from({ length: s.pageCount }, (_, i) => loadImage(scriptPageUrl(s.id, i + 1))))
      .then((photos) => {
        if (!cancelled) setPages(renderScript({ photos, report, scores, unit: coordinateUnit(report, data?.marking?.coordinates) }));
      })
      .catch((e: Error) => !cancelled && setPageError(e.message));
    return () => {
      cancelled = true;
    };
  }, [s?.id, report]);

  async function toggleApprove() {
    if (!s) return;
    setSaving(true);
    try {
      const { approved } = await api.approve(s.id, !s.approvedAt);
      setData((d) => d && { ...d, script: { ...d.script, approvedAt: approved ? new Date().toISOString() : null } });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function remark() {
    if (!s || !window.confirm(`Mark ${pupil}'s script again from scratch? The new report replaces this one, and approval is cleared.`)) return;
    setSaving(true);
    try {
      await api.remark(s.id);
      setData((d) => d && { ...d, script: { ...d.script, status: "queued", approvedAt: null } });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!s || !window.confirm(`Delete ${pupil}'s script and report? This can't be undone.`)) return;
    try {
      await api.deleteScript(s.id);
      navigate(`/projects/${s.projectId}`);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function downloadPdf() {
    if (!pages || !s) return;
    setPdfBusy(true);
    try {
      const title = `${s.projectTitle} - ${pupil} (annotated)`;
      const blob = await canvasesToPdf(pages, title);
      const file = new File([blob], `${title.replace(/[\\/:*?"<>|]+/g, " ")}.pdf`, { type: "application/pdf" });
      // Phones: open the share sheet (print, save to Files, send). Elsewhere: download.
      if (navigator.canShare?.({ files: [file] })) {
        // Files only: on iPhone/iPad a title is saved as an extra text file next to the PDF.
        await navigator.share({ files: [file] }).catch(() => {});
      } else {
        const url = URL.createObjectURL(file);
        const a = Object.assign(document.createElement("a"), { href: url, download: file.name });
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
    } catch (e) {
      setPageError((e as Error).message);
    } finally {
      setPdfBusy(false);
    }
  }

  return (
    <>
      <BackLink to={s ? `/projects/${s.projectId}` : "/"}>{s?.projectTitle ?? "Results"}</BackLink>
      {error && <p role="alert" className="mt-6 rounded-lg bg-red-50 px-4 py-3 text-red-800">{error}</p>}
      {!data && !error && <p className="mt-8 text-slate-500">Loading…</p>}

      {s && (
        <div className="mx-auto max-w-2xl lg:max-w-none">
          <header className="mt-4 flex items-start gap-4">
            <Avatar name={pupil} tone={s.approvedAt ? "emerald" : "amber"} size="lg" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-3xl font-semibold tracking-tight">{pupil}</h1>
                <button
                  type="button"
                  className="btn btn-ghost min-h-10 rounded-lg px-2.5"
                  aria-label="Edit the name read from the script"
                  title="Edit name"
                  onClick={async () => {
                    const name = window.prompt("Name on the script", s.name)?.trim();
                    if (!name || name === s.name) return;
                    try {
                      const r = await api.renameScript(s.id, name);
                      setData((d) => d && { ...d, script: { ...d.script, ...r } });
                    } catch (e) {
                      setError((e as Error).message);
                    }
                  }}
                >
                  <Pencil className="h-4 w-4" aria-hidden />
                </button>
              </div>
              <p className="mt-1 text-slate-600">
                {s.guide?.name ?? "Composition"} · {s.projectTitle}
                {s.classLabel && !s.projectTitle.includes(s.classLabel) && ` · ${s.classLabel}`}
              </p>
              {s.roster && s.roster.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                  {s.student ? (
                    <span className="text-slate-600">
                      {s.match === "manual" ? "Matched by you" : "Matched to the class list"}
                      {s.match !== "exact" && s.student.toLowerCase() !== s.name.toLowerCase() && ` · written as “${s.name}”`}
                    </span>
                  ) : (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900">
                      “{s.name}” isn't on the class list
                    </span>
                  )}
                  <PupilPicker
                    roster={s.roster}
                    suggestions={s.suggestions}
                    student={s.student}
                    manual={s.match === "manual"}
                    label="Pupil on the class list"
                    onPick={async (student) => {
                      try {
                        const r = await api.matchPupil(s.id, student);
                        setData((d) => d && { ...d, script: { ...d.script, ...r } });
                      } catch (e) {
                        setError((e as Error).message);
                      }
                    }}
                  />
                </div>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Chip kind={s.status !== "done" ? (s.status === "failed" ? "failed" : s.status === "marking" ? "marking" : "queued") : s.approvedAt ? "approved" : "review"} />
                {s.usesTeacherMarks && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-medium text-red-800 ring-1 ring-red-200">
                    <PenLine className="h-3.5 w-3.5" aria-hidden />
                    Marked using your red-pen marks
                  </span>
                )}
                {s.splitConfidence === "low" && <span className="text-sm text-amber-800">Check the name and pages (uploaded pages {s.uploadedPages.join(", ")})</span>}
              </div>
            </div>
          </header>

          {!report && (
            <p className="card mt-8 p-6 text-slate-700">
              {s.status === "failed" ? `Marking failed: ${s.error ?? "unknown error"}` : "This script hasn't been marked yet. Check back in a few minutes."}
            </p>
          )}

          {report && scores && (
            <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_23rem] lg:items-start lg:gap-8">
              {/* Score and actions: first on phones; a sticky right-hand column on wide screens. */}
              <aside className="lg:sticky lg:top-20 lg:order-2" aria-label="Score and actions">
              {versions.length > 1 && (
                <VersionPicker versions={versions} selected={version} total={scores.content.outOf + scores.language.outOf} onSelect={setVersion} />
              )}
              {viewingOld && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  <span>You're viewing an earlier version. The results page, approval and re-marking use the current version.</span>
                  {s.role === "owner" && version && (
                    <button
                      onClick={async () => {
                        if (!window.confirm("Delete this earlier version? This can't be undone.")) return;
                        try {
                          await api.deleteVersion(s.id, version);
                          setVersion(null);
                          setVersions(await api.versions(s.id));
                        } catch (e) {
                          setError((e as Error).message);
                        }
                      }}
                      className="btn btn-danger btn-sm"
                    >
                      Delete this version
                    </button>
                  )}
                </div>
              )}
              <section className="card mt-6 p-5 sm:p-6">
                <div className="flex items-baseline justify-between">
                  <h2 className="eyebrow">Score</h2>
                  <p className="text-5xl font-bold num">
                    {scores.content.mark + scores.language.mark}
                    <span className="text-2xl font-medium text-slate-500">/{scores.content.outOf + scores.language.outOf}</span>
                  </p>
                </div>
                <Bar label="Content" mark={scores.content.mark} outOf={scores.content.outOf} band={report.content.band} />
                <Bar label="Language" mark={scores.language.mark} outOf={scores.language.outOf} band={report.language.band} />
                <p className="mt-5 border-t border-[var(--color-line)] pt-4 text-base leading-relaxed text-slate-800">{report.summary}</p>
                {report.provisional_note && (
                  <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Provisional: {report.provisional_note}</p>
                )}
              </section>

              <button
                onClick={downloadPdf}
                disabled={!pages || pdfBusy}
                className="card card-hover group mt-4 flex w-full items-center justify-between p-4 text-left disabled:opacity-60"
              >
                <span className="flex items-center gap-3 text-lg font-semibold">
                  <span aria-hidden className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-50 text-brand-700"><Printer className="h-5 w-5" /></span>
                  {pdfBusy ? "Preparing PDF…" : pages ? "Print: Annotated Script (PDF)" : "Drawing annotated pages…"}
                </span>
                <ChevronRight aria-hidden className="h-5 w-5 text-slate-500 transition-colors group-hover:text-brand-700" />
              </button>
              {pageError && <p className="mt-2 text-sm text-red-800">{pageError}</p>}

              {!viewingOld && <button
                onClick={toggleApprove}
                disabled={saving}
                className={`btn mt-4 min-h-14 w-full rounded-xl text-lg ${s.approvedAt ? "bg-white text-emerald-800 ring-1 ring-emerald-300 hover:bg-emerald-50" : "btn-success"}`}
              >
                {s.approvedAt ? <><Check className="h-5 w-5" aria-hidden />Approved · tap to undo</> : <><Check className="h-5 w-5" aria-hidden />Approve</>}
              </button>}

              </aside>

              <div className="min-w-0 lg:order-1">
              <Comments title={`Content (${scores.content.mark}/${scores.content.outOf})`} comment={commentsOf(report).content} />
              <Comments title={`Language (${scores.language.mark}/${scores.language.outOf})`} comment={commentsOf(report).language} />
              {commentsOf(report).nextSteps.length > 0 && (
                <section className="mt-6">
                  <h2 className="text-lg font-semibold">Next steps</h2>
                  <ol className="mt-2 list-decimal space-y-1 pl-6">
                    {commentsOf(report).nextSteps.map((p, i) => <li key={i}>{p}</li>)}
                  </ol>
                </section>
              )}

              <section className="mt-8">
                <h2 className="text-lg font-semibold">Annotated script</h2>
                {!pages && !pageError && <p className="mt-2 text-slate-500">Drawing pages…</p>}
                <div className="mt-3 space-y-4">
                  {pages?.map((cv, i) => <CanvasView key={i} canvas={cv} label={`Annotated page ${i + 1}`} />)}
                </div>
              </section>

              <Details title={`Corrections (${report.corrections.length})`}>
                <table className="w-full text-left text-sm">
                  <thead className="text-slate-500">
                    <tr><th className="py-1 pr-2">Where</th><th className="py-1 pr-2">Original</th><th className="py-1 pr-2">Correction</th><th className="py-1">Type</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.corrections.map((e) => (
                      <tr key={e.id} className="align-top">
                        <td className="py-1.5 pr-2 text-slate-500">{e.refs.join(", ")}</td>
                        <td className="py-1.5 pr-2">{e.original}</td>
                        <td className="py-1.5 pr-2 font-medium">{e.correction}</td>
                        <td className="py-1.5">{e.category}{e.severity === "S" ? " (significant)" : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Details>
              <Details title={`Good language (${report.positives.length})`}>
                <ul className="space-y-2 text-sm">
                  {report.positives.map((p) => (
                    <li key={p.id}><span className="font-medium">“{p.quote}”</span> <span className="text-slate-500">({p.ref})</span> — {p.effect}</li>
                  ))}
                </ul>
              </Details>
              <Details title="Marker's reasoning (teacher only)">
                <div className="space-y-3 text-sm">
                  <StrandTable report={report} />
                  <p><strong>Content, {report.content.band}:</strong> {report.content.reason}</p>
                  <p><strong>Pictures:</strong> {report.content.picture_use}</p>
                  <p><strong>Language, {report.language.band}:</strong> {report.language.reason}</p>
                  {report.uncertain_readings.length > 0 && (
                    <div>
                      <strong>Hard to read:</strong>
                      <ul className="list-disc pl-5">
                        {report.uncertain_readings.map((u) => <li key={u.id}>{u.ref}: {u.possible_readings.join(" / ")}</li>)}
                      </ul>
                    </div>
                  )}
                </div>
              </Details>
              {/* Reports marked before 30 Nov 2026 include a transcript; newer ones don't. */}
              {(() => {
                const transcript = (report as { transcript?: { ref: string; text: string }[] }).transcript;
                return transcript?.length ? (
                  <Details title="Transcript">
                    <ol className="space-y-1 text-sm">
                      {transcript.map((t, i) => (
                        <li key={i}><span className="mr-2 text-slate-500">{t.ref}</span>{t.text}</li>
                      ))}
                    </ol>
                  </Details>
                ) : null;
              })()}
              <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-500">AI draft{data?.marking?.model ? ` by ${data.marking.model}` : ""}. Check before sharing with pupils.</p>
                {!viewingOld && (s.status === "done" || s.status === "failed") && (
                  <button
                    onClick={remark}
                    disabled={saving}
                    className="btn btn-secondary btn-sm"
                  >
                    Re-mark
                  </button>
                )}
                {!viewingOld && s.role === "owner" && s.status !== "marking" && (
                  <button onClick={remove} className="btn btn-danger btn-sm">
                    Delete
                  </button>
                )}
              </div>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}

function Bar({ label, mark, outOf, band }: { label: string; mark: number; outOf: number; band: string }) {
  return (
    <div className="mt-4">
      <div className="flex justify-between text-lg">
        <span>{label} <span className="text-sm text-slate-500">{band}</span></span>
        <span className="num text-slate-600">{mark}/{outOf}</span>
      </div>
      <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-slate-100">
        <div className="h-full rounded-full bg-brand-800" style={{ width: `${Math.max(0, Math.min(100, (mark / outOf) * 100))}%` }} />
      </div>
    </div>
  );
}

function Comments({ title, comment }: { title: string; comment: CommentView }) {
  return (
    <section className="card mt-6 p-5 sm:p-6">
      <h2 className="text-lg font-semibold">{title}</h2>
      <CommentBody comment={comment} />
    </section>
  );
}

function Details({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="card group mt-4">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-[var(--radius-card)] px-4 font-semibold hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronRight aria-hidden className="h-5 w-5 shrink-0 text-slate-500 transition-transform group-open:rotate-90" />
      </summary>
      <div className="overflow-x-auto px-4 pb-4">{children}</div>
    </details>
  );
}

/** Shows a rendered canvas scaled to the page width. */
function CanvasView({ canvas, label }: { canvas: HTMLCanvasElement; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    canvas.className = "h-auto w-full rounded-lg ring-1 ring-slate-200";
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", label);
    el.replaceChildren(canvas);
  }, [canvas, label]);
  return <div ref={ref} />;
}

const versionTime = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const modelName = (m: string) =>
  m.replace(/^claude-/, "").replace(/-(\d+)-(\d+)$/, " $1.$2").replace(/^./, (ch) => ch.toUpperCase()) || "Unknown model";

/** Switch between this pupil's report versions (e.g. Haiku vs Sonnet). */
function VersionPicker({
  versions,
  selected,
  total,
  onSelect,
}: {
  versions: ReportVersion[];
  selected: string | null;
  total: number;
  onSelect: (v: string | null) => void;
}) {
  return (
    <div className="mt-6">
      <h2 className="eyebrow">Versions</h2>
      <div className="mt-2 flex flex-wrap gap-2">
        {versions.map((v) => {
          const active = selected === null ? v.current : selected === v.version;
          return (
            <button
              key={v.version}
              onClick={() => onSelect(v.current ? null : v.version)}
              aria-pressed={active}
              className={`min-h-11 rounded-lg px-3 py-2 text-left text-sm ring-1 ${active ? "bg-brand-800 text-white ring-brand-800" : "bg-white ring-[var(--color-line-strong)] hover:ring-brand-400"}`}
            >
              <span className="block font-semibold">
                {modelName(v.model)} · {v.content + v.language}/{total}
              </span>
              <span className={`block text-xs ${active ? "text-brand-100" : "text-slate-500"}`}>
                C {v.content} · L {v.language} · {v.markedAt ? versionTime.format(new Date(v.markedAt)) : "earlier"}
                {v.current ? " · current" : ""}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

const STRAND_LABEL: Record<string, string> = {
  relevance: "Relevance",
  interest: "Interest",
  development: "Development",
  development_and_interest: "Development & interest",
  accuracy: "Accuracy",
  range: "Vocabulary & range",
  organisation: "Organisation",
};

/** Strand marks (reports from 30 Nov 2026): each component's mark is the rounded average of its three strands. */
function StrandTable({ report }: { report: ScriptDetail["marking"] extends infer M ? (M extends { report: infer R } ? R : never) : never }) {
  const parts = (["content", "language"] as const).flatMap((k) => {
    const strands = (report[k] as { strands?: Record<string, { mark: number; reason: string }> }).strands;
    return strands ? [{ k, strands, mark: report[k].mark }] : [];
  });
  if (!parts.length) return null;
  return (
    <table className="w-full text-left">
      <thead className="text-slate-500">
        <tr><th className="py-1 pr-2">Strand</th><th className="py-1 pr-2">Mark</th><th className="py-1">Evidence</th></tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {parts.map(({ k, strands, mark }) => [
          ...Object.entries(strands).map(([name, s]) => (
            <tr key={`${k}-${name}`} className="align-top">
              <td className="py-1.5 pr-2">{STRAND_LABEL[name] ?? name}</td>
              <td className="py-1.5 pr-2 num">{s.mark}</td>
              <td className="py-1.5">{s.reason}</td>
            </tr>
          )),
          <tr key={`${k}-avg`} className="font-semibold">
            <td className="py-1.5 pr-2">{k === "content" ? "Content" : "Language"} (average, rounded)</td>
            <td className="py-1.5 pr-2 num">{mark}</td>
            <td />
          </tr>,
        ])}
      </tbody>
    </table>
  );
}
