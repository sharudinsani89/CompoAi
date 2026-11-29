import { Hono } from "hono";

export interface Env {
  ASSETS: Fetcher;
  ANTHROPIC_API_KEY?: string;
}

export const app = new Hono<{ Bindings: Env }>().basePath("/api");

app.get("/health", (c) =>
  c.json({
    ok: true,
    service: "compoai",
    anthropicKeyConfigured: Boolean(c.env?.ANTHROPIC_API_KEY),
  }),
);

app.notFound((c) => c.json({ error: "Not found" }, 404));

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return app.fetch(request, env, ctx);
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
