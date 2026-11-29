// Small shared pieces for the results and report pages.

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

export function Avatar({ name, tone = "amber", size = "md" }: { name: string; tone?: "amber" | "slate" | "emerald" | "red"; size?: "md" | "lg" }) {
  const tones = {
    amber: "bg-amber-100 text-amber-800 ring-amber-300",
    slate: "bg-slate-100 text-slate-600 ring-slate-300",
    emerald: "bg-emerald-100 text-emerald-800 ring-emerald-300",
    red: "bg-red-100 text-red-800 ring-red-300",
  };
  const sizes = { md: "h-12 w-12 text-lg", lg: "h-16 w-16 text-2xl" };
  return (
    <span aria-hidden className={`flex shrink-0 items-center justify-center rounded-full font-semibold ring-1 ${tones[tone]} ${sizes[size]}`}>
      {initials(name)}
    </span>
  );
}

export type ChipKind = "review" | "approved" | "queued" | "marking" | "sorting" | "failed";
const CHIPS: Record<ChipKind, { label: string; tone: string }> = {
  review: { label: "To Review", tone: "bg-amber-100 text-amber-900" },
  approved: { label: "Approved", tone: "bg-emerald-100 text-emerald-900" },
  queued: { label: "Queued", tone: "bg-slate-100 text-slate-700" },
  marking: { label: "Marking…", tone: "bg-blue-100 text-blue-900" },
  sorting: { label: "Sorting pages…", tone: "bg-blue-100 text-blue-900" },
  failed: { label: "Failed", tone: "bg-red-100 text-red-900" },
};

export function Chip({ kind }: { kind: ChipKind }) {
  const c = CHIPS[kind];
  return <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-sm font-medium ${c.tone}`}>{c.label}</span>;
}
