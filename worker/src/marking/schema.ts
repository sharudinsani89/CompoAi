import { z } from "zod";

// ---- Step 1: split a batch of pages into pupils ----
export const SplitResult = z.object({
  pupils: z.array(
    z.object({
      name: z.string().nullable().describe("Pupil's name exactly as written on the script, or null if no name is legible on any of their pages"),
      class: z.string().nullable().describe("Class or register number if written, else null"),
      pages: z.array(z.number().int()).describe("Uploaded page numbers belonging to this pupil, in reading order"),
      confidence: z.enum(["high", "medium", "low"]),
      evidence: z.string().describe("Brief reason for this grouping and order: name headers, story continuity between page ends and starts, handwriting, ink"),
    }),
  ),
  unassigned_pages: z.array(z.number().int()).describe("Uploaded pages that do not belong to any pupil's composition (blank, duplicate photo, question paper, etc.)"),
  notes: z.string().describe("Anything the teacher should check, e.g. duplicate photos, a page that seems missing, illegible names"),
});
export type SplitResult = z.infer<typeof SplitResult>;

// ---- Step 2: mark one pupil's script ----
const Ref = z.string().describe('Location such as "P1 L3" (page and line) or "P2 L8a"');

/** Where an annotation sits on the photo, so it can be drawn on the annotated script. */
export const PhotoLocation = z.object({
  page: z.number().int().describe("Script page number: 1 = the first script page (P1)"),
  x0: z.number().int().describe("Left edge of the box, in thousandths of the photo's width (0 = left edge, 1000 = right edge)"),
  y0: z.number().int().describe("Top edge, in thousandths of the photo's height (0 = top, 1000 = bottom)"),
  x1: z.number().int().describe("Right edge, thousandths of width"),
  y1: z.number().int().describe("Bottom edge, thousandths of height"),
});
export type PhotoLocation = z.infer<typeof PhotoLocation>;
const Locations = z
  .array(PhotoLocation)
  .describe("Box around the pupil's words on the photo; one per occurrence. Empty only if the words can't be found on the photo");
const StudentNote = z
  .string()
  .describe("One short margin note to the pupil: quote their words, give the fix, add the reason if it helps. E.g. 'the government is trying their best' → 'its best', since 'the government' is singular.");

export const MarkingReport = z.object({
  pupil_name: z.string().nullable(),
  summary: z.string().describe("One or two sentences for the teacher: the script's main strengths and what holds it back"),
  provisional_note: z.string().nullable().describe("Why the assessment is provisional (missing or unreadable material), or null"),
  transcript: z
    .array(z.object({ ref: Ref, text: z.string().describe("Pupil's final wording on this line, cancelled words excluded"), annotation_ids: z.array(z.string()) }))
    .describe("Full annotated copy: every writing line in order, with the IDs of annotations that apply to it"),
  content: z.object({
    mark: z.number().int(),
    band: z.string(),
    reason: z.string(),
    student_comment: z.string().describe("Content comment for the pupil, 50–110 words, second person, specific, quoting their writing"),
    theme_and_requirements: z.string(),
    picture_use: z.string(),
    strengths: z.array(z.object({ ref: Ref, point: z.string() })),
    gaps: z.array(
      z.object({
        id: z.string().describe("C01, C02…"),
        ref: Ref,
        achieved: z.string(),
        missing: z.string(),
        why_it_matters: z.string(),
        feasible_revision: z.string(),
        student_note: StudentNote,
        locations: Locations,
      }),
    ),
  }),
  language: z.object({
    mark: z.number().int(),
    band: z.string(),
    reason: z.string().describe("Why this band fits better than the adjacent bands, with evidence"),
    student_comment: z.string().describe("Language comment for the pupil, 50–110 words, second person, specific, quoting their writing"),
  }),
  positives: z.array(
    z.object({
      id: z.string().describe("L+01, L+02…"),
      ref: Ref,
      quote: z.string(),
      achievement: z.string(),
      credit: z.enum(["effective", "ambitious_but_awkward", "inappropriate"]),
      effect: z.string(),
    }),
  ),
  corrections: z.array(
    z.object({
      id: z.string().describe("E01, E02…; repeated misspellings of the same word share one ID"),
      refs: z.array(Ref),
      original: z.string(),
      correction: z.string(),
      category: z.string(),
      severity: z.enum(["M", "S"]),
      effect: z.string(),
      student_note: StudentNote,
      locations: Locations,
    }),
  ),
  optional_refinements: z.array(
    z.object({ id: z.string().describe("O01…"), ref: Ref, original: z.string(), suggestion: z.string(), student_note: StudentNote, locations: Locations }),
  ),
  uncertain_readings: z.array(
    z.object({ id: z.string().describe("U01…"), ref: Ref, possible_readings: z.array(z.string()), could_affect_assessment: z.boolean() }),
  ),
  feedback: z.object({
    does_well: z.string(),
    priorities: z.array(z.string()).describe("Up to three"),
    suggested_wording: z.string().nullable(),
  }),
});
export type MarkingReport = z.infer<typeof MarkingReport>;
