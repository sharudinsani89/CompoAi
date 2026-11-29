import { describe, expect, it } from "vitest";
import { app } from "../worker/src/index";

describe("GET /api/health", () => {
  it("is public and reports ok", async () => {
    const res = await app.request("/api/health", {}, {});
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
  });
});
