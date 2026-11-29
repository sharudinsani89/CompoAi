export type Me = { username: string; anthropicKeyConfigured: boolean };
export type Project = { id: string; title: string; createdAt: string; compositionCount: number };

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

export const api = {
  me: () => request<Me>("/me"),
  login: (username: string, password: string) =>
    request<{ username: string }>("/login", { method: "POST", body: JSON.stringify({ username, password }) }),
  logout: () => request<{ ok: true }>("/logout", { method: "POST" }),
  projects: () => request<{ projects: Project[] }>("/projects").then((r) => r.projects),
  project: (id: string) => request<{ project: Project }>(`/projects/${encodeURIComponent(id)}`).then((r) => r.project),
};
