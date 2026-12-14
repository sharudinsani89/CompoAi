import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../worker/src/index";
import type { Env } from "../worker/src/types";
import { as, testEnv } from "./helpers/session";

let env: Partial<Env>;
beforeEach(async () => {
  env = await testEnv();
});

const P56 = "p5-p6-continuous-writing";
const P34 = "p3-p4-composition";
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);

async function call(user: string, method: string, path: string, body?: unknown) {
  return app.request(`/api${path}`, await as(user, { method, body: body === undefined ? undefined : JSON.stringify(body) }), env);
}
async function open(user: string, body: unknown) {
  const res = await call(user, "POST", "/submissions", body);
  return { res, data: (await res.json()) as { submission: { id: string; projectId: string; guideId: string }; error?: string } };
}
async function upload(user: string, id: string, kind: string, i: number, type = "image/jpeg", data: BodyInit = jpeg) {
  return app.request(`/api/submissions/${id}/files/${kind}/${i}`, await as(user, { method: "PUT", body: data, headers: { "content-type": type } }), env);
}

describe("guides", () => {
  it("lists the P3/P4 and P5/P6 guides without their full text", async () => {
    const res = await call("alice", "GET", "/guides");
    const { guides } = (await res.json()) as { guides: { id: string; totalMarks: number; text?: string; version: string }[] };
    expect(guides.map((g) => [g.id, g.totalMarks])).toEqual([[P34, 20], [P56, 36]]);
    expect(guides.every((g) => g.text === undefined)).toBe(true);
    expect(guides.map((g) => g.version)).toEqual(["1.9.2", "1.17.1"]);
  });
});

describe("submission flow", () => {
  it("creates a new project with its guide, accepts pages, and submits", async () => {
    const { res, data } = await open("alice", { newProjectTitle: "6A Narrative", guideId: P56 });
    expect(res.status).toBe(201);
    const id = data.submission.id;
    expect((await upload("alice", id, "question", 1)).status).toBe(200);
    for (const i of [1, 2, 3]) expect((await upload("alice", id, "page", i)).status).toBe(200);

    const submit = await call("alice", "POST", `/submissions/${id}/submit`, { questionPages: 1, scriptPages: 3 });
    expect(submit.status).toBe(200);

    const detail = (await (await call("alice", "GET", `/projects/${data.submission.projectId}`)).json()) as {
      project: { title: string; guideId: string };
      submissions: { status: string; questionPages: number; scriptPages: number }[];
    };
    expect(detail.project).toMatchObject({ title: "6A Narrative", guideId: P56 });
    expect(detail.submissions).toEqual([expect.objectContaining({ status: "submitted", questionPages: 1, scriptPages: 3 })]);

    // Uploaded pages can be viewed again, and nothing more can be added after submitting.
    const img = await call("alice", "GET", `/submissions/${id}/files/page/2`);
    expect(img.status).toBe(200);
    expect(new Uint8Array(await img.arrayBuffer())).toEqual(jpeg);
    expect((await upload("alice", id, "page", 4)).status).toBe(409);
  });

  it("refuses to submit when a page is missing", async () => {
    const { data } = await open("alice", { newProjectTitle: "Gaps", guideId: P34 });
    await upload("alice", data.submission.id, "question", 1);
    await upload("alice", data.submission.id, "page", 1);
    await upload("alice", data.submission.id, "page", 3);
    const res = await call("alice", "POST", `/submissions/${data.submission.id}/submit`, { questionPages: 1, scriptPages: 3 });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/\(2\)/);
  });

  it("requires a question paper and at least one script page", async () => {
    const { data } = await open("alice", { newProjectTitle: "Empty", guideId: P34 });
    const res = await call("alice", "POST", `/submissions/${data.submission.id}/submit`, { questionPages: 0, scriptPages: 2 });
    expect(res.status).toBe(400);
  });

  it("reuses the project's question paper when a later upload has none", async () => {
    const first = (await open("alice", { newProjectTitle: "Reuse", guideId: P34 })).data.submission;
    await upload("alice", first.id, "question", 1);
    await upload("alice", first.id, "question", 2, "image/png");
    await upload("alice", first.id, "page", 1);
    expect((await call("alice", "POST", `/submissions/${first.id}/submit`, { questionPages: 2, scriptPages: 1 })).status).toBe(200);

    const proj = (await (await call("alice", "GET", `/projects/${first.projectId}`)).json()) as { project: { questionPaper: unknown } };
    expect(proj.project.questionPaper).toEqual({ submissionId: first.id, pages: 2 });

    const second = (await open("alice", { projectId: first.projectId })).data.submission;
    await upload("alice", second.id, "page", 1);
    expect((await call("alice", "POST", `/submissions/${second.id}/submit`, { questionPages: 0, scriptPages: 1 })).status).toBe(200);

    // The copy survives deleting the first upload.
    expect((await call("alice", "DELETE", `/submissions/${first.id}`)).status).toBe(200);
    const q2 = await call("alice", "GET", `/submissions/${second.id}/files/question/2`);
    expect(q2.status).toBe(200);
    expect(q2.headers.get("content-type")).toBe("image/png");
    const detail = (await (await call("alice", "GET", `/projects/${first.projectId}`)).json()) as {
      submissions: { id: string; questionPages: number }[];
    };
    expect(detail.submissions).toEqual([expect.objectContaining({ id: second.id, questionPages: 2 })]);
  });

  it("replacing a slot with a different file type leaves only the new file", async () => {
    const { data } = await open("alice", { newProjectTitle: "Replace", guideId: P34 });
    await upload("alice", data.submission.id, "page", 1, "image/png");
    await upload("alice", data.submission.id, "page", 1, "image/jpeg");
    const keys = [...(env.FILES as unknown as { store: Map<string, unknown> }).store.keys()];
    expect(keys).toEqual([`submissions/${data.submission.id}/page/001.jpg`]);
  });

  it("rejects non-image files and oversized uploads", async () => {
    const { data } = await open("alice", { newProjectTitle: "Types", guideId: P34 });
    expect((await upload("alice", data.submission.id, "page", 1, "application/pdf")).status).toBe(415);
    expect((await upload("alice", data.submission.id, "page", 1, "image/jpeg", new Uint8Array(10 * 1024 * 1024 + 1))).status).toBe(413);
    expect((await upload("alice", data.submission.id, "nonsense", 1)).status).toBe(400);
    expect((await upload("alice", data.submission.id, "page", 0)).status).toBe(400);
  });
});

describe("projects and guides", () => {
  it("uses the existing project's guide and rejects a conflicting one", async () => {
    const first = await open("alice", { newProjectTitle: "5B", guideId: P56 });
    const again = await open("alice", { projectId: first.data.submission.projectId });
    expect(again.res.status).toBe(201);
    expect(again.data.submission.guideId).toBe(P56);
    const conflict = await open("alice", { projectId: first.data.submission.projectId, guideId: P34 });
    expect(conflict.res.status).toBe(400);
  });

  it("gives an older project without a guide the one chosen on first upload", async () => {
    const created = await call("alice", "POST", "/projects", { title: "Old project" });
    const { project } = (await created.json()) as { project: { id: string } };
    expect((await open("alice", { projectId: project.id })).res.status).toBe(400);
    const ok = await open("alice", { projectId: project.id, guideId: P34 });
    expect(ok.data.submission.guideId).toBe(P34);
  });

  it("rejects a duplicate new-project title and unknown guides", async () => {
    await open("alice", { newProjectTitle: "Same", guideId: P34 });
    expect((await open("alice", { newProjectTitle: "same", guideId: P34 })).res.status).toBe(409);
    expect((await open("alice", { newProjectTitle: "X", guideId: "nope" })).res.status).toBe(400);
    expect((await open("alice", { newProjectTitle: "Y" })).res.status).toBe(400);
  });
});

describe("privacy", () => {
  it("stops another teacher from using, uploading to or viewing someone else's work", async () => {
    const { data } = await open("alice", { newProjectTitle: "Private", guideId: P34 });
    await upload("alice", data.submission.id, "page", 1);
    expect((await open("bob", { projectId: data.submission.projectId })).res.status).toBe(404);
    expect((await upload("bob", data.submission.id, "page", 2)).status).toBe(404);
    expect((await call("bob", "GET", `/submissions/${data.submission.id}/files/page/1`)).status).toBe(404);
    expect((await call("bob", "POST", `/submissions/${data.submission.id}/submit`, { questionPages: 1, scriptPages: 1 })).status).toBe(404);
  });
});
