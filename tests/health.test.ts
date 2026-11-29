import { describe, expect, it } from "vitest";
import { app } from "../worker/src/index";

describe("GET /api/health", () => {
  it("reports ok and whether the Anthropic key is set", async () => {
    const res = await app.request("/api/health", {}, { ANTHROPIC_API_KEY: "x" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, anthropicKeyConfigured: true });
  });

  it("returns JSON 404 for unknown API routes", async () => {
    const res = await app.request("/api/nope", {}, {});
    expect(res.status).toBe(404);
  });
});
