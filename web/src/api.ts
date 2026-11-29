export type Me = { username: string; anthropicKeyConfigured: boolean; markingConfigured: boolean };
export type Guide = { id: string; name: string; levels: string; totalMarks: number; version: string };
export type Project = { id: string; title: string; guideId: string | null; createdAt: string; compositionCount: number };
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

export const api = {
  me: () => request<Me>("/me"),
  login: (username: string, password: string) =>
    request<{ username: string }>("/login", { method: "POST", body: JSON.stringify({ username, password }) }),
  logout: () => request<{ ok: true }>("/logout", { method: "POST" }),
  guides: () => request<{ guides: Guide[] }>("/guides").then((r) => r.guides),
  projects: () => request<{ projects: Project[] }>("/projects").then((r) => r.projects),
  project: (id: string) => request<{ project: Project; submissions: Submission[] }>(`/projects/${encodeURIComponent(id)}`),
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
