// Small shared pieces for the results and report pages.

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

export function Avatar({ name, tone = "amber", size = "md" }: { name: string; tone?: "amber" | "slate" | "emerald" | "red"; size?: "sm" | "md" | "lg" }) {
  const tones = {
    amber: "bg-amber-50 text-amber-800 ring-amber-200",
    slate: "bg-slate-100 text-slate-600 ring-slate-200",
    emerald: "bg-emerald-50 text-emerald-800 ring-emerald-200",
    red: "bg-red-50 text-red-800 ring-red-200",
  };
  const sizes = { sm: "h-9 w-9 text-sm", md: "h-11 w-11 text-base", lg: "h-16 w-16 text-2xl" };
  return (
    <span aria-hidden className={`flex shrink-0 items-center justify-center rounded-full font-semibold ring-1 ${tones[tone]} ${sizes[size]}`}>
      {initials(name)}
    </span>
  );
}

export type ChipKind = "review" | "approved" | "queued" | "marking" | "sorting" | "failed";
const CHIPS: Record<ChipKind, { label: string; tone: string; dot: string; pulse?: boolean }> = {
  review: { label: "To review", tone: "bg-amber-50 text-amber-900 ring-amber-200", dot: "bg-amber-500" },
  approved: { label: "Approved", tone: "bg-emerald-50 text-emerald-900 ring-emerald-200", dot: "bg-emerald-500" },
  queued: { label: "Queued", tone: "bg-slate-50 text-slate-700 ring-slate-200", dot: "bg-slate-400" },
  marking: { label: "Marking", tone: "bg-brand-50 text-brand-900 ring-brand-200", dot: "bg-brand-500", pulse: true },
  sorting: { label: "Sorting pages", tone: "bg-brand-50 text-brand-900 ring-brand-200", dot: "bg-brand-500", pulse: true },
  failed: { label: "Failed", tone: "bg-red-50 text-red-900 ring-red-200", dot: "bg-red-500" },
};

/** Status pill: a coloured dot plus a text label (colour is never the only signal). */
export function Chip({ kind }: { kind: ChipKind }) {
  const c = CHIPS[kind];
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ${c.tone}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${c.dot} ${c.pulse ? "motion-safe:animate-pulse" : ""}`} aria-hidden />
      {c.label}
    </span>
  );
}
