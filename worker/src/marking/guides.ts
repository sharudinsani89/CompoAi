import p3p4 from "../../../marking-guides/p3-p4-composition.md";
import p5p6 from "../../../marking-guides/p5-p6-continuous-writing.md";
import { BANDS, type Band } from "./combine";

export type Guide = {
  id: string;
  name: string;
  levels: string;
  totalMarks: number;
  components: { name: string; marks: number }[];
  /** The guide's band table (same for both components), highest first. */
  bands: Band[];
  version: string;
  text: string;
};

const versionOf = (text: string) => /Version:\s*([^\s|]+)/.exec(text)?.[1] ?? "unversioned";

const make = (g: Omit<Guide, "version" | "bands">): Guide => ({ ...g, version: versionOf(g.text), bands: BANDS[g.id] });

// Situational writing will be added once its guide is written.
export const GUIDES: Guide[] = [
  make({
    id: "p3-p4-composition",
    name: "P3/P4 Composition",
    levels: "Primary 3 and 4",
    totalMarks: 20,
    components: [
      { name: "Content", marks: 10 },
      { name: "Language & Organisation", marks: 10 },
    ],
    text: p3p4,
  }),
  make({
    id: "p5-p6-continuous-writing",
    name: "P5/P6 Continuous Writing",
    levels: "Primary 5 and 6",
    totalMarks: 36,
    components: [
      { name: "Content", marks: 18 },
      { name: "Language & Organisation", marks: 18 },
    ],
    text: p5p6,
  }),
];

export const getGuide = (id: unknown) => GUIDES.find((g) => g.id === id) ?? null;

