import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../worker/src/index";
import type { Env } from "../worker/src/types";
import { as, testEnv } from "./helpers/session";

let env: Partial<Env>;
beforeEach(async () => {
  env = await testEnv();
});

type Cls = { id: string; name: string; studentCount: number; projectCount: number; role: string };
type Proj = { id: string; title: string; classId: string | null; className: string | null };

const call = async (user: string, path: string, method = "GET", body?: unknown) =>
  app.request(`/api${path}`, await as(user, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env);
const json = async <T,>(res: Response) => (await res.json()) as T;
const newClass = async (user: string, name: string, students: string[] = []) =>
  (await json<{ class: Cls }>(await call(user, "/classes", "POST", { name, students }))).class;
const newProject = async (user: string, title: string, classId?: string) =>
  (await json<{ project: Proj }>(await call(user, "/projects", "POST", { title, classId }))).project;

describe("classes API", () => {
  it("creates a class with cleaned, de-duplicated pupil names", async () => {
    const res = await call("alice", "/classes", "POST", { name: "  5 Kindness ", students: [" Ali  Tan ", "", "ali tan", "Bea Lim"] });
    expect(res.status).toBe(201);
    const { class: cls } = await json<{ class: Cls }>(res);
    expect(cls.name).toBe("5 Kindness");
    expect(cls.studentCount).toBe(2);
    const detail = await json<{ students: string[] }>(await call("alice", `/classes/${cls.id}`));
    expect(detail.students).toEqual(["Ali Tan", "Bea Lim"]);
  });

  it("rejects empty and duplicate class names", async () => {
    expect((await call("alice", "/classes", "POST", { name: " " })).status).toBe(400);
    await newClass("alice", "6A");
    expect((await call("alice", "/classes", "POST", { name: "6a" })).status).toBe(409);
    expect((await call("bob", "/classes", "POST", { name: "6A" })).status).toBe(201);
  });

  it("tags projects to a class, lists them there, and puts untagged ones under Others", async () => {
    const cls = await newClass("alice", "5RP");
    const tagged = await newProject("alice", "Being honest", cls.id);
    expect(tagged.className).toBe("5RP");
    await newProject("alice", "Old project");
    const list = await json<{ classes: Cls[]; othersCount: number }>(await call("alice", "/classes"));
    expect(list.classes.map((c) => [c.name, c.projectCount])).toEqual([["5RP", 1]]);
    expect(list.othersCount).toBe(1);
    const detail = await json<{ projects: Proj[] }>(await call("alice", `/classes/${cls.id}`));
    expect(detail.projects.map((p) => p.title)).toEqual(["Being honest"]);
    const others = await json<{ projects: Proj[] }>(await call("alice", "/classes/others"));
    expect(others.projects.map((p) => p.title)).toEqual(["Old project"]);
  });

  it("renames a project, refusing blanks, clashes and non-owners", async () => {
    const p = await newProject("alice", "Compo 1");
    await newProject("alice", "Compo 2");
    const renamed = await json<{ project: Proj }>(await call("alice", `/projects/${p.id}`, "PATCH", { title: "  SA2   practice " }));
    expect(renamed.project.title).toBe("SA2 practice");
    expect((await call("alice", `/projects/${p.id}`, "PATCH", { title: " " })).status).toBe(400);
    expect((await call("alice", `/projects/${p.id}`, "PATCH", { title: "compo 2" })).status).toBe(409);
    expect((await call("bob", `/projects/${p.id}`, "PATCH", { title: "Mine" })).status).toBe(404);
  });

  it("moves a project between classes and back to Others", async () => {
    const a = await newClass("alice", "A");
    const b = await newClass("alice", "B");
    const p = await newProject("alice", "Compo 1", a.id);
    const moved = await json<{ project: Proj }>(await call("alice", `/projects/${p.id}`, "PATCH", { classId: b.id }));
    expect(moved.project.className).toBe("B");
    const none = await json<{ project: Proj }>(await call("alice", `/projects/${p.id}`, "PATCH", { classId: null }));
    expect(none.project.classId).toBeNull();
  });

  it("only lets teachers tag projects to their own classes", async () => {
    const bobs = await newClass("bob", "Bob's class");
    expect((await call("alice", "/projects", "POST", { title: "X", classId: bobs.id })).status).toBe(400);
    const p = await newProject("alice", "Y");
    expect((await call("alice", `/projects/${p.id}`, "PATCH", { classId: bobs.id })).status).toBe(400);
  });

  it("keeps classes private, but shows a class that holds a project shared with you", async () => {
    const cls = await newClass("alice", "Shared class", ["Ali"]);
    const p = await newProject("alice", "Shared compo", cls.id);
    await newProject("alice", "Private compo", cls.id);
    expect((await json<{ classes: Cls[] }>(await call("bob", "/classes"))).classes).toEqual([]);
    expect((await call("bob", `/classes/${cls.id}`)).status).toBe(404);
    await call("alice", `/projects/${p.id}/members`, "POST", { username: "bob" });
    const list = await json<{ classes: Cls[] }>(await call("bob", "/classes"));
    expect(list.classes.map((c) => [c.name, c.role, c.projectCount])).toEqual([["Shared class", "member", 1]]);
    expect((await call("bob", `/classes/${cls.id}`, "PATCH", { name: "Mine now" })).status).toBe(403);
    expect((await call("bob", `/projects/${p.id}`, "PATCH", { classId: null })).status).toBe(403);
  });

  it("renames a class, replaces its pupils, and on delete moves its projects to Others", async () => {
    const cls = await newClass("alice", "Old name", ["A"]);
    const p = await newProject("alice", "Kept", cls.id);
    const res = await call("alice", `/classes/${cls.id}`, "PATCH", { name: "New name", students: ["B", "C"] });
    expect((await json<{ class: Cls }>(res)).class).toMatchObject({ name: "New name", studentCount: 2 });
    expect((await call("alice", `/classes/${cls.id}`, "DELETE")).status).toBe(200);
    const proj = await json<{ project: Proj }>(await call("alice", `/projects/${p.id}`));
    expect(proj.project.classId).toBeNull();
  });
});
