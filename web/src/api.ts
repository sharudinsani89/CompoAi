import type { MarkingReport } from "../../worker/src/marking/schema";
import type { CommentView } from "./lib/comments";

export type { MarkingReport };
export type Role = "superadmin" | "user";
export type Me = { username: string; role: Role; anthropicKeyConfigured: boolean; markingConfigured: boolean };
export type AdminUser = { username: string; role: Role; fixed: boolean; createdAt: string; updatedAt: string; projects: number };
export type Guide = { id: string; name: string; levels: string; totalMarks: number; version: string };
export type Project = {
  id: string;
  title: string;
  guideId: string | null;
  createdAt: string;
  compositionCount: number;
  owner: string;
  role: "owner" | "member";
  /** The class it's tagged to; null shows it under "Others". */
  classId: string | null;
  className: string | null;
  /** The latest question paper uploaded to this project; later uploads reuse it unless the teacher adds another. */
  questionPaper: { submissionId: string; pages: number } | null;
};
export type ClassSummary = {
  id: string;
  name: string;
  owner: string;
  role: "owner" | "member";
  studentCount: number;
  projectCount: number;
  createdAt: string;
};
/** Route id for projects that have no class. */
export const OTHERS = "others";
export type Submission = {
  id: string;
  status: string;
  guideId: string | null;
  questionPages: number;
  scriptPages: number;
  createdAt: string;
  submittedAt: string | null;
  splitNotes: string | null;
  error: string | null;
  scripts: Script[];
};
export type Score = { mark: number; outOf: number; band: string };
/** How a script was matched to a pupil on the class list: the teacher chose, or the name read from it matched. */
export type MatchKind = "manual" | "exact" | "partial" | "close";
export type PupilMatch = {
  /** The class-list pupil this script belongs to; null when it isn't matched yet. */
  student: string | null;
  match: MatchKind | null;
  /** Likeliest pupils when unmatched. */
  suggestions: string[];
};
export type Script = PupilMatch & {
  id: string;
  /** The name read from the script. */
  name: string;
  classLabel: string | null;
  pages: number[];
  splitConfidence: "high" | "medium" | "low" | null;
  status: "queued" | "marking" | "done" | "failed";
  error: string | null;
  scores: { content: Score; language: Score } | null;
  total: number | null;
  summary: string | null;
  approved: boolean;
  /** When the current report was marked (null until marked). */
  gradedAt: string | null;
};
export type ReportVersion = { version: string; model: string; markedAt: string; content: number; language: number; current: boolean };
export type ScriptDetail = {
  script: {
    id: string;
    projectId: string;
    projectTitle: string;
    guide: { id: string; name: string; totalMarks: number; components: { name: string; marks: number }[] } | null;
    name: string;
    student: string | null;
    match: MatchKind | null;
    suggestions: string[];
    classId: string | null;
    /** The class list; null when the project has no class. */
    roster: string[] | null;
    classLabel: string | null;
    pageCount: number;
    uploadedPages: number[];
    splitConfidence: string | null;
    status: Script["status"];
    error: string | null;
    approvedAt: string | null;
    model: string | null;
    role: "owner" | "member";
    usesTeacherMarks?: boolean;
  };
  marking: { model: string; markedAt: string; guideVersion: string; coordinates?: "px" | "permille"; report: MarkingReport } | null;
};
export type FileKind = "question" | "page";
/** A script as listed on a class or pupil page. */
export type ClassScript = {
  id: string;
  name: string;
  student: string | null;
  match: MatchKind | null;
  projectId: string;
  projectTitle: string;
  guideId: string | null;
  status: Script["status"];
  scores: Script["scores"];
  total: number | null;
  approved: boolean;
  gradedAt: string | null;
  createdAt: string;
};
export type ClassDetailData = {
  class: ClassSummary | null;
  students: string[];
  /** Scripts matched to each pupil, in the same order as students. */
  scriptCounts?: number[];
  /** Scripts whose name isn't on the class list yet. */
  unmatched?: (ClassScript & { suggestions: string[] })[];
  projects: Project[];
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      ...init,
      headers: { "content-type": "application/json", ...init?.headers },
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, "Can't reach MarkingPod. Check your internet connection.");
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (res.status === 401 && path !== "/login") window.dispatchEvent(new Event("compoai:signed-out"));
  if (!res.ok) throw new ApiError(res.status, data.error ?? "Something went wrong. Please try again.");
  return data;
}

export const fileUrl = (submissionId: string, kind: FileKind, index: number) =>
  `/api/submissions/${encodeURIComponent(submissionId)}/files/${kind}/${index}`;

export const scriptPageUrl = (scriptId: string, n: number) => `/api/scripts/${encodeURIComponent(scriptId)}/pages/${n}`;

export const api = {
  users: () => request<{ users: AdminUser[]; roles: Role[] }>("/admin/users"),
  addUser: (username: string, password: string, role: Role) =>
    request<{ user: { username: string } }>("/admin/users", { method: "POST", body: JSON.stringify({ username, password, role }) }),
  updateUser: (username: string, changes: { role?: Role; password?: string }) =>
    request<{ ok: true }>(`/admin/users/${encodeURIComponent(username)}`, { method: "PATCH", body: JSON.stringify(changes) }),
  removeUser: (username: string) => request<{ ok: true }>(`/admin/users/${encodeURIComponent(username)}`, { method: "DELETE" }),
  projectComments: (id: string) =>
    request<{
      project: Project;
      pupils: { scriptId: string; name: string; classLabel: string | null; comments: { content: CommentView; language: CommentView } | null }[];
      /** Marked pupils not yet approved: left off the sheet. */
      awaitingApproval?: number;
    }>(`/projects/${encodeURIComponent(id)}/comments`),
  script: (id: string, version?: string) =>
    request<ScriptDetail>(`/scripts/${encodeURIComponent(id)}${version ? `?version=${encodeURIComponent(version)}` : ""}`),
  deleteVersion: (id: string, version: string) =>
    request<{ ok: true }>(`/scripts/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}`, { method: "DELETE" }),
  versions: (id: string) => request<{ versions: ReportVersion[] }>(`/scripts/${encodeURIComponent(id)}/versions`).then((r) => r.versions),
  remark: (id: string) => request<{ status: string }>(`/scripts/${encodeURIComponent(id)}/remark`, { method: "POST" }),
  retry: (id: string) => request<{ status: string }>(`/scripts/${encodeURIComponent(id)}/retry`, { method: "POST" }),
  renameScript: (id: string, name: string) =>
    request<PupilMatch & { name: string }>(`/scripts/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ name }) }),
  /** Match a script to a pupil on its class list; null goes back to matching by the name read from it. */
  matchPupil: (id: string, student: string | null) =>
    request<PupilMatch & { name: string }>(`/scripts/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ student }) }),
  pupil: (classId: string, name: string) =>
    request<{ class: ClassSummary; student: string; scripts: ClassScript[] }>(
      `/classes/${encodeURIComponent(classId)}/pupils/${encodeURIComponent(name)}`,
    ),
  approve: (id: string, approved: boolean) =>
    request<{ approved: boolean }>(`/scripts/${encodeURIComponent(id)}/approve`, { method: "POST", body: JSON.stringify({ approved }) }),
  me: () => request<Me>("/me"),
  login: (username: string, password: string) =>
    request<{ username: string }>("/login", { method: "POST", body: JSON.stringify({ username, password }) }),
  logout: () => request<{ ok: true }>("/logout", { method: "POST" }),
  guides: () => request<{ guides: Guide[] }>("/guides").then((r) => r.guides),
  projects: () => request<{ projects: Project[] }>("/projects").then((r) => r.projects),
  updateProject: (id: string, changes: { classId?: string | null; title?: string }) =>
    request<{ project: Project }>(`/projects/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(changes) }).then((r) => r.project),
  classes: () => request<{ classes: ClassSummary[]; othersCount: number }>("/classes"),
  class: (id: string) => request<ClassDetailData>(`/classes/${encodeURIComponent(id)}`),
  createClass: (name: string, students: string[]) =>
    request<{ class: ClassSummary }>("/classes", { method: "POST", body: JSON.stringify({ name, students }) }).then((r) => r.class),
  updateClass: (id: string, changes: { name?: string; students?: string[] }) =>
    request<{ class: ClassSummary; students: string[] }>(`/classes/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(changes) }),
  deleteClass: (id: string) => request<{ ok: true }>(`/classes/${encodeURIComponent(id)}`, { method: "DELETE" }),
  project: (id: string) => request<{ project: Project; submissions: Submission[]; members: string[]; roster: string[] | null }>(`/projects/${encodeURIComponent(id)}`),
  share: (projectId: string, username: string) =>
    request<{ shared: string }>(`/projects/${encodeURIComponent(projectId)}/members`, { method: "POST", body: JSON.stringify({ username }) }),
  unshare: (projectId: string, username: string) =>
    request<{ ok: true }>(`/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(username)}`, { method: "DELETE" }),
  deleteScript: (id: string) => request<{ ok: true }>(`/scripts/${encodeURIComponent(id)}`, { method: "DELETE" }),
  deleteSubmission: (id: string) => request<{ ok: true }>(`/submissions/${encodeURIComponent(id)}`, { method: "DELETE" }),
  openSubmission: (body: { projectId?: string; newProjectTitle?: string; guideId?: string; classId?: string; useTeacherMarks?: boolean }) =>
    request<{ submission: { id: string; projectId: string; guideId: string } }>("/submissions", {
      method: "POST",
      body: JSON.stringify(body),
    }).then((r) => r.submission),
  uploadFile: (submissionId: string, kind: FileKind, index: number, blob: Blob) =>
    request<{ key: string }>(`/submissions/${encodeURIComponent(submissionId)}/files/${kind}/${index}`, {
      method: "PUT",
      body: blob,
      headers: { "content-type": blob.type || "image/jpeg" },
    }),
  submit: (submissionId: string, questionPages: number, scriptPages: number) =>
    request<{ submission: { id: string; projectId: string } }>(`/submissions/${encodeURIComponent(submissionId)}/submit`, {
      method: "POST",
      body: JSON.stringify({ questionPages, scriptPages }),
    }),
};
