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
  x0: z.number().int().describe("Left edge of the box, in pixels from the photo's left edge"),
  y0: z.number().int().describe("Top edge, in pixels from the photo's top edge"),
  x1: z.number().int().describe("Right edge, in pixels"),
  y1: z.number().int().describe("Bottom edge, in pixels"),
});
export type PhotoLocation = z.infer<typeof PhotoLocation>;
const Locations = z
  .array(PhotoLocation)
  .describe("Box around the pupil's words on the photo; one per occurrence. Empty only if the words can't be found on the photo");
const StudentNote = z
  .string()
  .describe("One short margin note to the pupil: quote their words, give the fix, add the reason if it helps. E.g. 'the government is trying their best' → 'its best', since 'the government' is singular.");

/**
 * One comment per component, read by both the teacher and the pupil (second person, no jargon).
 * Each point is said once, in the first place it fits: what's good, then what to improve, then how.
 */
export const Comment = z.object({
  good: z.array(z.string()).describe("What works well: 1–3 short points, each quoting the pupil's own words"),
  improve: z.array(z.string()).describe("What needs improvement: 1–3 short points, not repeating anything said in 'good'"),
  suggestions: z
    .array(z.string())
    .describe(
      "How to improve: 1–3 concrete next steps that match the 'improve' points. For a content or plot gap, name the paragraph and say what to add there, with a short example sentence",
    ),
});
export type Comment = z.infer<typeof Comment>;

const Strand = z.object({
  mark: z.number().int().describe("Mark for this strand alone, on the component's full scale (e.g. out of 18), using the guide's band table"),
  reason: z.string().describe("One sentence of evidence for this strand mark"),
});

const ContentGap = z.object({
  id: z.string().describe("C01, C02…"),
  ref: Ref,
  achieved: z.string(),
  missing: z.string(),
  why_it_matters: z.string(),
  feasible_revision: z
    .string()
    .describe("What to add and where: name the paragraph (e.g. 'In paragraph 3, after Mary finds the wallet') and give a sample sentence or two"),
  student_note: StudentNote,
  locations: Locations,
});

/**
 * Part 1 of the report: the assessment. The model gives three strand marks per component; the component mark is
 * their rounded average and the band comes from the guide's table (both computed by the app, not the model).
 */
export const AssessmentPart = z.object({
  pupil_name: z.string().nullable(),
  summary: z.string().describe("One or two sentences for the teacher: the script's main strengths and what holds it back"),
  provisional_note: z.string().nullable().describe("Why the assessment is provisional (missing or unreadable material), or null"),
  content: z.object({
    strands: z.object({
      relevance: Strand.describe("Does the whole story revolve around the theme? Set-up and build-up leading to the theme moment count as relevant"),
      development_and_interest: Strand.describe("Development and interest, judged on the theme moment itself (decision, reasons, feelings, consequences)"),
    }),
    reason: z.string().describe("Marker's overall reasoning for Content (teacher only)"),
    comment: Comment,
    theme_and_requirements: z.string(),
    picture_use: z.string(),
    strengths: z.array(z.object({ ref: Ref, point: z.string() })),
    gaps: z.array(ContentGap),
  }),
  language: z.object({
    strands: z.object({
      accuracy: Strand.describe("Grammar, expression, spelling and punctuation: the only sub-mark errors lower"),
      range: Strand.describe("Vocabulary, expressions and structures; credit ambitious choices even if a few are slightly misused"),
      organisation: Strand.describe("Sequencing, paragraphing and linking, judged on structure and flow, not grammar"),
    }),
    reason: z.string().describe("Marker's overall reasoning for Language & Organisation (teacher only)"),
    comment: Comment,
  }),
});
export type AssessmentPart = z.infer<typeof AssessmentPart>;

/** Part 2 of the report: the annotations drawn on the script. */
export const AnnotationsPart = z.object({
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
});
export type AnnotationsPart = z.infer<typeof AnnotationsPart>;

/** The stored report: both parts combined, with the computed marks and bands. */
export const MarkingReport = z.object({
  ...AssessmentPart.shape,
  content: AssessmentPart.shape.content.extend({ mark: z.number().int(), band: z.string() }),
  language: AssessmentPart.shape.language.extend({ mark: z.number().int(), band: z.string() }),
  ...AnnotationsPart.shape,
});
export type MarkingReport = z.infer<typeof MarkingReport>;
