import { COMMENT_PARTS, isStructured, type CommentView } from "../lib/comments";

const TONE: Record<string, string> = { good: "text-emerald-800", improve: "text-amber-800", suggestions: "text-brand-900" };

/** A comment as "What's good / What to improve / Suggestions" lists, or plain text for older reports. */
export function CommentBody({ comment, compact }: { comment: CommentView | null; compact?: boolean }) {
  if (!comment) return <p className="text-slate-500">No comment.</p>;
  if (!isStructured(comment)) return <p className="mt-1 leading-relaxed text-slate-800">{comment.text}</p>;
  return (
    <div className={compact ? "space-y-1.5" : "mt-1 space-y-3"}>
      {COMMENT_PARTS.filter((p) => comment[p.key].length).map((p) => (
        <div key={p.key}>
          <h3 className={`font-semibold ${TONE[p.key]} ${compact ? "text-xs uppercase tracking-wide" : "text-sm"}`}>{p.label}</h3>
          <ul className={`list-disc pl-5 text-slate-800 ${compact ? "text-sm leading-snug" : "leading-relaxed"}`}>
            {comment[p.key].map((point, i) => (
              <li key={i}>{point}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
