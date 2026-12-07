import { Folder } from "lucide-react";

// iOS system colours, darkened where needed so white initials stay legible.
const TILES = ["#0071e3", "#248a3d", "#c93400", "#8944ab", "#d30f45", "#0e7c86", "#5856d6", "#a05a00"];

/** "5RP 2026" → "5RP", "6A (Yee Hui)" → "6A", "6 Kindness" → "6K", "Primary Five" → "PF". */
export function classInitials(name: string) {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const first = words[0] ?? "?";
  if (/\d/.test(first) && first.length >= 2 && first.length <= 3) return first.toUpperCase();
  return words.slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
}

const hash = (s: string) => [...s].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);

/** A rounded-square tile like an iOS settings icon: the class's initials on a colour picked from its name. */
export function ClassIcon({ name, size = 36, others = false }: { name: string; size?: number; others?: boolean }) {
  const style = { width: size, height: size, borderRadius: size * 0.24 };
  if (others) {
    return (
      <span aria-hidden style={style} className="flex shrink-0 items-center justify-center bg-slate-400 text-white">
        <Folder className="h-1/2 w-1/2" fill="currentColor" />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      style={{ ...style, backgroundColor: TILES[hash(name.toLowerCase()) % TILES.length], fontSize: size * 0.38 }}
      className="flex shrink-0 items-center justify-center font-semibold tracking-tight text-white"
    >
      {classInitials(name)}
    </span>
  );
}
