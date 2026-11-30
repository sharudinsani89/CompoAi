import type Anthropic from "@anthropic-ai/sdk";

export type ImageSource = Anthropic.ImageBlockParam["source"];
export type GuideForPrompt = { name: string; text: string; components: { name: string; marks: number }[] };

const image = (source: ImageSource): Anthropic.ImageBlockParam => ({ type: "image", source });

// ---------------------------------------------------------------- split
export const SPLIT_SYSTEM = `You sort photographed pages of handwritten school compositions into individual pupils' scripts.

A teacher has photographed a whole class's compositions in one batch. Pages may be in any order. For each pupil, work out which uploaded pages are theirs and the reading order.

How to decide:
- The first sheet of a script usually has a printed header with NAME, CLASS and DATE filled in by hand. Reverse sides and later sheets often have no name (the header may show through mirrored from the other side).
- A pupil often writes on more than one sheet, and EACH sheet may have its own filled-in header with the same name. Two header
  pages with the same name are the same pupil. Unnamed pages belong to whoever's story they continue.
- Story continuity decides the order and the grouping: the last words of one page continue directly into the first words of the
  next page (e.g. "my" → "legs are hurting"), and characters' names and plot carry on. Check every page boundary in your order
  reads on. Also use handwriting style and ink colour. Never create an unnamed pupil from pages that continue a named pupil's story.
- Pages showing the same content twice (duplicate photos) should be listed once, with the duplicate in unassigned_pages and mentioned in notes.
- Ignore teachers' marks in red pen when reading content.
- Partial glimpses of other sheets at the edges of a photo are not separate pages.
- Read the pupil's name exactly as written. If you can't read it confidently, give your best reading and set confidence to "low".
- Never invent a page that wasn't uploaded. If a script seems to be missing a page, say so in notes.`;

export function buildSplitRequest(pages: ImageSource[], model: string, effort: "low" | "medium" | "high" = "medium") {
  const content: Anthropic.ContentBlockParam[] = [];
  pages.forEach((src, i) => {
    content.push({ type: "text", text: `Uploaded page ${i + 1}:` }, image(src));
  });
  content.push({ type: "text", text: `Sort these ${pages.length} uploaded pages into pupils' scripts.` });
  return {
    model,
    max_tokens: 8000,
    system: SPLIT_SYSTEM,
    output_config: { effort },
    messages: [{ role: "user" as const, content }],
  };
}

// ---------------------------------------------------------------- mark
export function markingSystem(guide: GuideForPrompt) {
  const marks = guide.components.map((c) => `${c.name}: whole number out of ${c.marks}`).join("; ");
  return `You are an experienced Singapore primary school English teacher marking a pupil's composition.

Follow the marking guide below exactly. It is the teacher's own calibrated framework and overrides any general habits you have about marking.

Output rules:
- The report is produced in two parts, each in its own required JSON structure. The message says which part to write;
  write only that part. Together they mirror the guide's required output (Section 9).
- Quote the pupil's words with single quotes ('like this').
- Marks (${marks}) come from STRAND MARKS. This replaces the guide's rule against separately scored subcategories, at the
  teacher's request, to make marking more consistent:
  - Content strands: relevance (to the task, theme and pictures); interest (engages the reader, including description,
    scene-setting and build-up); development = development of the THEME itself (the decision or key moment, the reasons,
    feelings and consequences), not the amount of description or set-up, and weakened by unexplained jumps in time or place
    (see the guide's "Theme development versus overall development" and "Coherence" sections).
    Language strands: accuracy (grammar, expression, spelling, punctuation, AND how much the errors slow the reader down:
    see "Error density and readability"); range (vocabulary and structures, used appropriately); organisation (sequencing,
    paragraphing, linking, including a coherent timeline between paragraphs).
  - The guide's caps still apply to the component mark: if the theme part is thin, or errors make the script harder to
    read, set the strand marks so that the averaged mark stays within the band the guide allows.
  - Give each strand a whole-number mark on the component's FULL scale, using the guide's band table and its descriptor for
    that strand only, then choose the mark within the band as the guide describes. Judge each strand on its own evidence.
  - The app sets each component's mark to the rounded average of its three strands and takes the band from the guide's table.
- Do NOT write out the full annotated composition (Section 9F) or any transcript of the script: it is not part of the report.
  Still read every line carefully and use the guide's P/L references in refs.
- Use annotation IDs exactly as the guide defines: L+NN positive, ENN confirmed error, CNN content gap, ONN optional, UNN uncertain.
- The photos may contain a teacher's handwritten marks (often red pen: ticks, "sp", "exp", "?", underlines, circles). These are NOT the pupil's writing. Ignore them completely: do not let them decide what counts as an error, and do not mention them.
- Be concise in explanations; completeness of the correction log matters more than long prose.
- Annotated script: every correction (E), optional refinement (O) and content gap (C) is drawn on the photos as a numbered margin note.
  - student_note: the margin note itself, one short sentence to the pupil, as a teacher would write it.
  - locations: where those words are on the photo. page = script page number (1 = P1). The box is in PIXELS of that photo, using
    the size given before each page: (0,0) is the top-left corner, (width,height) the bottom-right. Box the pupil's exact words
    tightly, on one line where possible. If a page has no size given, use thousandths of its width and height instead
    (0 to 1000).
    For a point about a whole sentence or passage (most content gaps), box the whole passage. A repeated error gets one box per
    occurrence. Use an empty list only if you cannot find the words on the photo.
- content.comment and language.comment are the ONLY comments: one merged comment per component that both the teacher and the
  pupil read, in second person, quoting the pupil's writing, with no jargon (no band numbers or annotation IDs). Structure each as
  good (what works) → improve (what needs improvement) → suggestions (how). Say each point once, in the first place it fits;
  never repeat a point across good, improve, suggestions, or between content and language. For a content or plot gap, the
  suggestion names the paragraph and what to add there, with a short example sentence. The guide's separate pupil feedback
  section (Section 9G) is replaced by these comments.
- summary is one or two sentences for the teacher's overview; it may restate the main point but adds no new comments.

<marking_guide name="${guide.name}">
${guide.text}
</marking_guide>`;
}

/**
 * Builds the request for one pupil. The guide (system) and question paper are marked for prompt
 * caching so every pupil after the first in a batch reuses them at a fraction of the cost.
 */
export type MarkPart = "assessment" | "annotations";

const PART_INSTRUCTIONS: Record<MarkPart, string> = {
  assessment:
    "Mark this composition using the marking guide. Read the whole script for meaning first, then follow the guide's passes. " +
    "Write PART 1 of the report: summary, the three strand marks and reasons for each component, the overall reasoning, the " +
    "merged comments, and the content assessment including content gaps with their locations. Language corrections are " +
    "written separately (part 2), but take them into account in your marks and comments.",
  annotations:
    "Mark this composition using the marking guide. Read the whole script for meaning first, then follow the guide's passes. " +
    "Write PART 2 of the report: positive language evidence, the complete language correction log, optional refinements " +
    "and uncertain readings, each with its photo locations. The marks and comments are written separately (part 1).",
};

export function buildMarkRequest(args: {
  guide: GuideForPrompt;
  questionPages: ImageSource[];
  scriptPages: ImageSource[];
  /** Pixel size of each script page, when known; locations are then asked for in pixels. */
  scriptPageSizes?: ({ width: number; height: number } | null)[];
  pupilName: string | null;
  model: string;
  effort?: "low" | "medium" | "high";
  /** Which half of the report this request writes (two smaller structured outputs instead of one large one). */
  part: MarkPart;
}) {
  const content: Anthropic.ContentBlockParam[] = [{ type: "text", text: "QUESTION PAPER (all pages):" }];
  args.questionPages.forEach((src, i) => {
    const block: Anthropic.ImageBlockParam = image(src);
    if (i === args.questionPages.length - 1) block.cache_control = { type: "ephemeral", ttl: "1h" };
    content.push(block);
  });
  content.push({ type: "text", text: `PUPIL'S SCRIPT${args.pupilName ? ` (${args.pupilName})` : ""}, pages in order:` });
  args.scriptPages.forEach((src, i) => {
    const size = args.scriptPageSizes?.[i];
    content.push({ type: "text", text: `Script page P${i + 1}${size ? ` (${size.width} × ${size.height} pixels)` : ""}:` }, image(src));
  });
  content.push({
    type: "text",
    text: PART_INSTRUCTIONS[args.part],
  });
  return {
    model: args.model,
    // Thinking counts towards this too; a 4-page script's report alone can run past 10k tokens.
    max_tokens: 64000,
    system: [{ type: "text" as const, text: markingSystem(args.guide), cache_control: { type: "ephemeral" as const, ttl: "1h" as const } }],
    output_config: { effort: args.effort ?? "medium" },
    messages: [{ role: "user" as const, content }],
  };
}
