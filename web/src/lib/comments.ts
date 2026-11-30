// Comments in both report formats: structured (good / improve / suggestions, from 30 Nov 2026)
// and the earlier single pupil comment plus "next steps", so older versions still display.
import type { MarkingReport } from "../../../worker/src/marking/schema";

export type StructuredComment = { good: string[]; improve: string[]; suggestions: string[] };
export type CommentView = StructuredComment | { text: string };

export const COMMENT_PARTS: { key: keyof StructuredComment; label: string }[] = [
  { key: "good", label: "What's good" },
  { key: "improve", label: "What to improve" },
  { key: "suggestions", label: "Suggestions" },
];

type Legacy = {
  content: { comment?: StructuredComment; student_comment?: string };
  language: { comment?: StructuredComment; student_comment?: string };
  feedback?: { priorities?: string[] };
};

export function commentsOf(report: MarkingReport): { content: CommentView; language: CommentView; nextSteps: string[] } {
  const r = report as unknown as Legacy;
  const one = (c: Legacy["content"]): CommentView => c.comment ?? { text: c.student_comment ?? "" };
  return { content: one(r.content), language: one(r.language), nextSteps: r.content.comment ? [] : (r.feedback?.priorities ?? []) };
}

export const isStructured = (c: CommentView | null | undefined): c is StructuredComment => !!c && "good" in c;

/** Plain text for the annotated PDF. */
export function commentText(c: CommentView): string {
  if (!isStructured(c)) return c.text;
  return COMMENT_PARTS.filter((p) => c[p.key].length)
    .map((p) => [`${p.label}:`, ...c[p.key].map((point) => `• ${point}`)].join("\n"))
    .join("\n");
}
