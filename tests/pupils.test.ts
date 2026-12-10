import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../worker/src/index";
import { matchName } from "../worker/src/lib/names";
import type { Env } from "../worker/src/types";
import { as, testEnv } from "./helpers/session";

const ROSTER = ["Isabella Tan Xin Yi", "Isabelle Lim", "Janelle Tay", "Alishah Binte Ahmad", "Lim Jun Wei", "Lim Jia Hui"];

describe("matching a script's name to the class list", () => {
  it("matches the same name in any case, order or punctuation", () => {
    expect(matchName("JANELLE TAY", ROSTER)).toMatchObject({ student: "Janelle Tay", match: "exact" });
    expect(matchName("Tay, Janelle", ROSTER)).toMatchObject({ student: "Janelle Tay", match: "exact" });
  });

  it("matches part of a listed name when only one pupil fits", () => {
    expect(matchName("Isabella", ROSTER)).toMatchObject({ student: "Isabella Tan Xin Yi", match: "partial" });
    expect(matchName("Alishah", ROSTER)).toMatchObject({ student: "Alishah Binte Ahmad", match: "partial" });
  });

  it("matches a near-certain spelling slip", () => {
    expect(matchName("Janele Tay", ROSTER)).toMatchObject({ student: "Janelle Tay", match: "close" });
  });

  it("leaves ambiguous or unknown names for the teacher, with suggestions", () => {
    const lim = matchName("Lim", ROSTER);
    expect(lim.student).toBeNull();
    expect(lim.suggestions).toEqual(expect.arrayContaining(["Lim Jun Wei", "Lim Jia Hui"]));
    expect(matchName("Mithrahsenaa", ROSTER)).toMatchObject({ student: null, match: null });
    expect(matchName("Pupil 3", ROSTER)).toMatchObject({ student: null, suggestions: [] });
  });

  it("keeps the teacher's choice while that pupil is on the list", () => {
    expect(matchName("Lim", ROSTER, "lim jia hui")).toMatchObject({ student: "Lim Jia Hui", match: "manual" });
    expect(matchName("JANELLE TAY", ROSTER, "Someone Gone")).toMatchObject({ student: "Janelle Tay", match: "exact" });
  });
});

describe("pupils API", () => {
  let env: Partial<Env>;
  beforeEach(async () => {
    env = await testEnv();
  });
  const call = async (user: string, path: string, method = "GET", body?: unknown) =>
    app.request(`/api${path}`, await as(user, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env);
  const json = async <T,>(res: Response) => (await res.json()) as T;

  async function setup() {
    const { class: cls } = await json<{ class: { id: string } }>(await call("alice", "/classes", "POST", { name: "5A", students: ["Janelle Tay", "Lim Jun Wei", "Lim Jia Hui"] }));
    const projectIds: string[] = [];
    const now = Date.now();
    for (const [p, title] of ["Compo 1", "Compo 2"].entries()) {
      const { project } = await json<{ project: { id: string } }>(await call("alice", "/projects", "POST", { title, classId: cls.id }));
      projectIds.push(project.id);
      await env.DB!.prepare("INSERT INTO submissions (id, project_id, owner, created_at) VALUES (?, ?, 'alice', ?)")
        .bind(`sub${p}`, project.id, new Date(now).toISOString())
        .run();
      for (const [i, name] of (p === 0 ? ["JANELLE TAY", "Lim"] : ["Janele"]).entries()) {
        const at = new Date(now + i).toISOString();
        await env.DB!.prepare(
          "INSERT INTO scripts (id, submission_id, project_id, owner, student_label, created_at, updated_at) VALUES (?, ?, ?, 'alice', ?, ?, ?)",
        )
          .bind(`p${p}s${i}`, `sub${p}`, project.id, name, at, at)
          .run();
      }
    }
    return { classId: cls.id, projectIds };
  }

  it("matches scripts on the results page and lets the teacher match the rest", async () => {
    const { projectIds } = await setup();
    type P = { roster: string[]; submissions: { scripts: { id: string; student: string | null; suggestions: string[] }[] }[] };
    const before = await json<P>(await call("alice", `/projects/${projectIds[0]}`));
    expect(before.roster).toEqual(["Janelle Tay", "Lim Jun Wei", "Lim Jia Hui"]);
    const [janelle, lim] = before.submissions[0].scripts;
    expect(janelle.student).toBe("Janelle Tay");
    expect(lim.student).toBeNull();
    expect(lim.suggestions.length).toBe(2);

    expect((await call("alice", `/scripts/${lim.id}`, "PATCH", { student: "Nobody" })).status).toBe(400);
    const matched = await json<{ student: string; match: string }>(await call("alice", `/scripts/${lim.id}`, "PATCH", { student: "lim jun wei" }));
    expect(matched).toMatchObject({ student: "Lim Jun Wei", match: "manual" });
    const back = await json<{ student: string | null }>(await call("alice", `/scripts/${lim.id}`, "PATCH", { student: null }));
    expect(back.student).toBeNull();
  });

  it("lists a pupil's compositions across the class's projects, and unmatched scripts on the class page", async () => {
    const { classId } = await setup();
    type C = { scriptCounts: number[]; unmatched: { id: string; name: string }[] };
    const cls = await json<C>(await call("alice", `/classes/${classId}`));
    expect(cls.scriptCounts).toEqual([2, 0, 0]);
    expect(cls.unmatched.map((u) => u.name)).toEqual(["Lim"]);

    const pupil = await json<{ student: string; scripts: { projectTitle: string }[] }>(await call("alice", `/classes/${classId}/pupils/janelle%20tay`));
    expect(pupil.student).toBe("Janelle Tay");
    expect(pupil.scripts.map((s) => s.projectTitle).sort()).toEqual(["Compo 1", "Compo 2"]);

    expect((await call("alice", `/classes/${classId}/pupils/Nobody`)).status).toBe(404);
    expect((await call("bob", `/classes/${classId}/pupils/Janelle%20Tay`)).status).toBe(404);
  });
});
