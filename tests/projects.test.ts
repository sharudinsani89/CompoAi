import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../worker/src/index";
import type { Env } from "../worker/src/types";
import { as, testEnv } from "./helpers/session";

let env: Partial<Env>;
beforeEach(async () => {
  env = await testEnv();
});

const create = async (user: string, title: unknown) =>
  app.request("/api/projects", await as(user, { method: "POST", body: JSON.stringify({ title }) }), env);
const list = async (user: string) => {
  const res = await app.request("/api/projects", await as(user), env);
  return ((await res.json()) as { projects: { id: string; title: string; compositionCount: number }[] }).projects;
};

describe("projects API", () => {
  it("starts empty, then lists created projects newest first with composition counts", async () => {
    expect(await list("alice")).toEqual([]);
    const a = await create("alice", "  Year 5   Narrative ");
    expect(a.status).toBe(201);
    expect(((await a.json()) as { project: { title: string } }).project.title).toBe("Year 5 Narrative");
    await new Promise((r) => setTimeout(r, 5));
    await create("alice", "Form 2 Letters");
    const projects = await list("alice");
    expect(projects.map((p) => p.title)).toEqual(["Form 2 Letters", "Year 5 Narrative"]);
    expect(projects.every((p) => p.compositionCount === 0)).toBe(true);
  });

  it("counts compositions (scripts) per project", async () => {
    const { project } = (await (await create("alice", "Counted")).json()) as { project: { id: string } };
    const now = new Date().toISOString();
    await env.DB!.prepare("INSERT INTO submissions (id, project_id, owner, created_at) VALUES ('s1', ?, 'alice', ?)")
      .bind(project.id, now)
      .run();
    for (const id of ["a", "b", "c"]) {
      await env.DB!.prepare(
        "INSERT INTO scripts (id, submission_id, project_id, owner, student_label, created_at, updated_at) VALUES (?, 's1', ?, 'alice', ?, ?, ?)",
      )
        .bind(id, project.id, `Student ${id}`, now, now)
        .run();
    }
    expect((await list("alice"))[0].compositionCount).toBe(3);
  });

  it("rejects empty, too-long and duplicate (case-insensitive) titles", async () => {
    expect((await create("alice", "   ")).status).toBe(400);
    expect((await create("alice", 42)).status).toBe(400);
    expect((await create("alice", "x".repeat(121))).status).toBe(400);
    await create("alice", "Essay Set A");
    const dup = await create("alice", "essay set a");
    expect(dup.status).toBe(409);
    // Another teacher may use the same title.
    expect((await create("bob", "Essay Set A")).status).toBe(201);
  });

  it("keeps each teacher's projects private", async () => {
    const { project } = (await (await create("alice", "Alice only")).json()) as { project: { id: string } };
    expect(await list("bob")).toEqual([]);
    const peek = await app.request(`/api/projects/${project.id}`, await as("bob"), env);
    expect(peek.status).toBe(404);
    const own = await app.request(`/api/projects/${project.id}`, await as("alice"), env);
    expect(own.status).toBe(200);
  });

  it("requires sign-in", async () => {
    expect((await app.request("/api/projects", {}, env)).status).toBe(401);
  });
});
