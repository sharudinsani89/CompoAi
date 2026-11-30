// Builds the stored report from its two parts. Shared by the live pipeline and the calibration script.
import type { AnnotationsPart, AssessmentPart, MarkingReport } from "./schema";

export type Band = { label: string; min: number; max: number };
export type ScaleInfo = { components: { name: string; marks: number }[]; bands: Band[] };

/** Band tables from the guides (same table for both components), highest first. */
export const BANDS: Record<string, Band[]> = {
  "p3-p4-composition": [
    { label: "9–10", min: 9, max: 10 },
    { label: "7–8", min: 7, max: 8 },
    { label: "5–6", min: 5, max: 6 },
    { label: "3–4", min: 3, max: 4 },
    { label: "1–2", min: 1, max: 2 },
    { label: "0", min: 0, max: 0 },
  ],
  "p5-p6-continuous-writing": [
    { label: "Band 5 (16–18)", min: 16, max: 18 },
    { label: "Band 4 (13–15)", min: 13, max: 15 },
    { label: "Band 3 (9–12)", min: 9, max: 12 },
    { label: "Band 2 (5–8)", min: 5, max: 8 },
    { label: "Band 1 (1–4)", min: 1, max: 4 },
    { label: "0", min: 0, max: 0 },
  ],
};

export const bandFor = (bands: Band[], mark: number) => bands.find((b) => mark >= b.min)?.label ?? "0";

/** Option C (teacher's request, 30 Nov 2026): a component's mark is the rounded average of its three strand marks. */
export const markFromStrands = (strands: Record<string, { mark: number }>) => {
  const marks = Object.values(strands).map((s) => s.mark);
  return Math.round(marks.reduce((a, b) => a + b, 0) / marks.length);
};

/** Combines both parts, computing each component's mark and band. Returns an error message for out-of-range strands. */
export function combineParts(scale: ScaleInfo, assessment: AssessmentPart, annotations: AnnotationsPart): MarkingReport | string {
  const [c, l] = scale.components;
  const bad = (strands: Record<string, { mark: number }>, max: number) => Object.values(strands).some((s) => s.mark < 0 || s.mark > max);
  if (bad(assessment.content.strands, c.marks) || bad(assessment.language.strands, l.marks)) {
    return "Claude gave a strand mark outside the allowed range.";
  }
  const contentMark = markFromStrands(assessment.content.strands);
  const languageMark = markFromStrands(assessment.language.strands);
  return {
    ...assessment,
    content: { ...assessment.content, mark: contentMark, band: bandFor(scale.bands, contentMark) },
    language: { ...assessment.language, mark: languageMark, band: bandFor(scale.bands, languageMark) },
    ...annotations,
  };
}
