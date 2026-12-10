// Matching the pupil's name read from a script to the names on the class list.

/** How a script's pupil was found: the teacher chose them, or the name read from the script matched. */
export type MatchKind = "manual" | "exact" | "partial" | "close";
export type NameMatch = { student: string | null; match: MatchKind | null; suggestions: string[] };

/** Lower case, accents and punctuation removed, single spaces. */
export const normaliseName = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const tokens = (s: string) => normaliseName(s).split(" ").filter(Boolean);

function editDistance(a: string, b: string) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
const similarity = (a: string, b: string) => (a || b ? 1 - editDistance(a, b) / Math.max(a.length, b.length) : 1);

/** 0–1: how alike two names are, word by word (order ignored), so "Janele" scores high against "Janelle Tay". */
function score(read: string[], listed: string[]) {
  if (!read.length || !listed.length) return 0;
  const [short, long] = read.length <= listed.length ? [read, listed] : [listed, read];
  const words = short.reduce((t, w) => t + Math.max(...long.map((l) => similarity(w, l))), 0) / short.length;
  const whole = similarity(read.join(""), listed.join(""));
  return Math.max(words * (short === read ? 1 : 0.9), whole);
}

/** Names the split step gives when it can't read one ("Pupil 3"), which never match anyone. */
const PLACEHOLDER = /^pupil \d+$/;
const AUTO = 0.85;
const SUGGEST = 0.55;

/**
 * Finds the class-list pupil a script belongs to. The teacher's own choice wins while that pupil is still on the list.
 * Otherwise the name read from the script is matched: the same words (any order), a unique part of a listed name
 * ("Isabella" for "Isabella Tan"), or a near-certain spelling slip. Anything less is left for the teacher to match,
 * with the likeliest pupils as suggestions.
 */
export function matchName(read: string, roster: string[], manual: string | null = null): NameMatch {
  if (manual) {
    const chosen = roster.find((r) => normaliseName(r) === normaliseName(manual));
    if (chosen) return { student: chosen, match: "manual", suggestions: [] };
  }
  const r = tokens(read);
  if (!r.length || PLACEHOLDER.test(r.join(" ")) || !roster.length) return { student: null, match: null, suggestions: [] };
  const key = [...r].sort().join(" ");
  const exact = roster.filter((n) => tokens(n).sort().join(" ") === key);
  if (exact.length === 1) return { student: exact[0], match: "exact", suggestions: [] };

  const set = new Set(r);
  const partial = roster.filter((n) => {
    const t = tokens(n);
    return t.every((w) => set.has(w)) || r.every((w) => t.includes(w));
  });
  if (partial.length === 1 && exact.length === 0) return { student: partial[0], match: "partial", suggestions: [] };

  const ranked = roster
    .map((n) => ({ n, s: score(r, tokens(n)) }))
    .sort((a, b) => b.s - a.s || a.n.localeCompare(b.n));
  const [best, next] = ranked;
  if (!exact.length && !partial.length && best.s >= AUTO && (!next || next.s < best.s - 0.1)) {
    return { student: best.n, match: "close", suggestions: [] };
  }
  const tied = [...exact, ...partial];
  const suggestions = [...new Set([...tied, ...ranked.filter((x) => x.s >= SUGGEST).map((x) => x.n)])].slice(0, 3);
  return { student: null, match: null, suggestions };
}
