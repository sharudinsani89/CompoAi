import { Hono } from "hono";
import {
  checkCredentials,
  clearSessionCookie,
  createSessionToken,
  loadUsers,
  requireAuth,
  setSessionCookie,
} from "./auth";
import { ensureSchema } from "./db/schema";
import { GUIDES } from "./marking/guides";
import { configFromEnv, runMarkingTick, sdkBatchClient } from "./marking/pipeline";
import { verifyFileToken } from "./marking/signed-url";
import { projects } from "./routes/projects";
import { scripts } from "./routes/scripts";
import { submissions } from "./routes/submissions";
import type { AppEnv, Env } from "./types";

export type { Env } from "./types";

export const app = new Hono<AppEnv>().basePath("/api");

app.get("/health", (c) => c.json({ ok: true, service: "compoai" }));

app.post("/login", async (c) => {
  if (!loadUsers(c.env) || !c.env.SESSION_SECRET) {
    return c.json({ error: "Login is not set up yet. Add the USERS and SESSION_SECRET secrets." }, 503);
  }
  const body = await c.req.json<{ username?: unknown; password?: unknown }>().catch(() => ({}) as Record<string, unknown>);
  const { username, password } = body;
  if (typeof username !== "string" || typeof password !== "string" || !username || !password) {
    return c.json({ error: "Enter your username and password." }, 400);
  }
  const user = await checkCredentials(c.env, username, password);
  if (!user) return c.json({ error: "Incorrect username or password." }, 401);
  setSessionCookie(c, await createSessionToken(c.env.SESSION_SECRET, user));
  return c.json({ username: user });
});

app.post("/logout", (c) => {
  clearSessionCookie(c);
  return c.json({ ok: true });
});

// Photos for Claude to read during marking. The link itself is the credential: signed, and expires.
app.get("/signed/:token", async (c) => {
  const key = c.env.SESSION_SECRET ? await verifyFileToken(c.env.SESSION_SECRET, c.req.param("token")) : null;
  if (!key) return c.json({ error: "Link expired or invalid" }, 403);
  const obj = await c.env.FILES.get(key);
  if (!obj) return c.json({ error: "Not found" }, 404);
  return new Response(obj.body, {
    headers: { "content-type": obj.httpMetadata?.contentType ?? "image/jpeg", "cache-control": "private, no-store" },
  });
});

// Everything registered below this line requires a signed-in teacher.
app.use("/*", requireAuth);
app.use("/*", async (c, next) => {
  await ensureSchema(c.env.DB);
  await next();
});

app.get("/me", (c) =>
  c.json({
    username: c.var.username,
    anthropicKeyConfigured: Boolean(c.env.ANTHROPIC_API_KEY),
    markingConfigured: Boolean(configFromEnv(c.env)),
  }),
);

app.get("/guides", (c) =>
  c.json({ guides: GUIDES.map(({ id, name, levels, totalMarks, components, version }) => ({ id, name, levels, totalMarks, components, version })) }),
);
app.route("/projects", projects);
app.route("/submissions", submissions);
app.route("/scripts", scripts);

app.notFound((c) => c.json({ error: "Not found" }, 404));

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return app.fetch(request, env, ctx);
    return env.ASSETS.fetch(request);
  },
  // Cron Trigger (every minute): send pages to Claude and collect finished marking.
  async scheduled(_event, env, ctx) {
    const cfg = configFromEnv(env);
    if (!cfg) {
      console.log("Marking skipped: set ANTHROPIC_API_KEY, SESSION_SECRET and PUBLIC_URL.");
      return;
    }
    ctx.waitUntil(
      runMarkingTick(env, sdkBatchClient(env.ANTHROPIC_API_KEY!), cfg).then(
        (s) => {
          if (s.splitsStarted + s.marksStarted + s.splitsFinished + s.marksFinished + s.errors.length) console.log("marking tick", JSON.stringify(s));
        },
        (err) => console.error("marking tick failed", err),
      ),
    );
  },
} satisfies ExportedHandler<Env>;
