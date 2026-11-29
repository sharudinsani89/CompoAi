import type { MarkingReport } from "../../worker/src/marking/schema";

export type { MarkingReport };
export type Me = { username: string; anthropicKeyConfigured: boolean; markingConfigured: boolean };
export type Guide = { id: string; name: string; levels: string; totalMarks: number; version: string };
export type Project = {
  id: string;
  title: string;
  guideId: string | null;
  createdAt: string;
  compositionCount: number;
  owner: string;
  role: "owner" | "member";
};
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
export type Script = {
  id: string;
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
};
export type ReportVersion = { version: string; model: string; markedAt: string; content: number; language: number; current: boolean };
export type ScriptDetail = {
  script: {
    id: string;
    projectId: string;
    projectTitle: string;
    guide: { id: string; name: string; totalMarks: number; components: { name: string; marks: number }[] } | null;
    name: string;
    classLabel: string | null;
    pageCount: number;
    uploadedPages: number[];
    splitConfidence: string | null;
    status: Script["status"];
    error: string | null;
    approvedAt: string | null;
    model: string | null;
    role: "owner" | "member";
  };
  marking: { model: string; markedAt: string; guideVersion: string; coordinates?: "px" | "permille"; report: MarkingReport } | null;
};
export type FileKind = "question" | "page";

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
    throw new ApiError(0, "Can't reach CompoAI. Check your internet connection.");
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
  script: (id: string, version?: string) =>
    request<ScriptDetail>(`/scripts/${encodeURIComponent(id)}${version ? `?version=${encodeURIComponent(version)}` : ""}`),
  versions: (id: string) => request<{ versions: ReportVersion[] }>(`/scripts/${encodeURIComponent(id)}/versions`).then((r) => r.versions),
  remark: (id: string) => request<{ status: string }>(`/scripts/${encodeURIComponent(id)}/remark`, { method: "POST" }),
  retry: (id: string) => request<{ status: string }>(`/scripts/${encodeURIComponent(id)}/retry`, { method: "POST" }),
  approve: (id: string, approved: boolean) =>
    request<{ approved: boolean }>(`/scripts/${encodeURIComponent(id)}/approve`, { method: "POST", body: JSON.stringify({ approved }) }),
  me: () => request<Me>("/me"),
  login: (username: string, password: string) =>
    request<{ username: string }>("/login", { method: "POST", body: JSON.stringify({ username, password }) }),
  logout: () => request<{ ok: true }>("/logout", { method: "POST" }),
  guides: () => request<{ guides: Guide[] }>("/guides").then((r) => r.guides),
  projects: () => request<{ projects: Project[] }>("/projects").then((r) => r.projects),
  project: (id: string) => request<{ project: Project; submissions: Submission[]; members: string[] }>(`/projects/${encodeURIComponent(id)}`),
  share: (projectId: string, username: string) =>
    request<{ shared: string }>(`/projects/${encodeURIComponent(projectId)}/members`, { method: "POST", body: JSON.stringify({ username }) }),
  unshare: (projectId: string, username: string) =>
    request<{ ok: true }>(`/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(username)}`, { method: "DELETE" }),
  deleteScript: (id: string) => request<{ ok: true }>(`/scripts/${encodeURIComponent(id)}`, { method: "DELETE" }),
  deleteSubmission: (id: string) => request<{ ok: true }>(`/submissions/${encodeURIComponent(id)}`, { method: "DELETE" }),
  openSubmission: (body: { projectId?: string; newProjectTitle?: string; guideId?: string }) =>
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
