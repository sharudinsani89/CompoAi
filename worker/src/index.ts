import { Hono } from "hono";
import {
  checkCredentials,
  clearSessionCookie,
  createSessionToken,
  ensureUsers,
  requireAuth,
  setSessionCookie,
} from "./auth";
import { ensureSchema } from "./db/schema";
import { GUIDES } from "./marking/guides";
import { configFromEnv, runMarkingTick, sdkBatchClient } from "./marking/pipeline";
import { verifyFileToken } from "./marking/signed-url";
import { classes } from "./routes/classes";
import { projects } from "./routes/projects";
import { admin } from "./routes/admin";
import { scripts } from "./routes/scripts";
import { submissions } from "./routes/submissions";
import type { AppEnv, Env } from "./types";

export type { Env } from "./types";

export const app = new Hono<AppEnv>().basePath("/api");

function basicCredentials(header: string | undefined): { username: string; password: string } | null {
  const m = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(header ?? "");
  if (!m) return null;
  try {
    const decoded = new TextDecoder().decode(Uint8Array.from(atob(m[1]), (ch) => ch.charCodeAt(0)));
    const i = decoded.indexOf(":");
    return i > 0 ? { username: decoded.slice(0, i), password: decoded.slice(i + 1) } : null;
  } catch {
    return null;
  }
}

app.get("/health", (c) => c.json({ ok: true, service: "compoai" }));

app.post("/login", async (c) => {
  const notSetUp = () => c.json({ error: "Login is not set up yet. Add the USERS and SESSION_SECRET secrets." }, 503);
  if (!c.env.SESSION_SECRET || !c.env.DB) return notSetUp();
  await ensureUsers(c.env);
  if (!(await c.env.DB.prepare("SELECT 1 FROM users LIMIT 1").first())) return notSetUp();
  const body = await c.req.json<{ username?: unknown; password?: unknown }>().catch(() => ({}) as Record<string, unknown>);
  // Scripts and automated tests may sign in with an HTTP Basic header instead of a JSON body.
  const { username, password } = typeof body.username === "string" ? body : (basicCredentials(c.req.header("authorization")) ?? body);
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
    role: c.var.role,
    anthropicKeyConfigured: Boolean(c.env.ANTHROPIC_API_KEY),
    markingConfigured: Boolean(configFromEnv(c.env)),
  }),
);

app.get("/guides", (c) =>
  c.json({ guides: GUIDES.map(({ id, name, levels, totalMarks, components, version }) => ({ id, name, levels, totalMarks, components, version })) }),
);
app.route("/classes", classes);
app.route("/projects", projects);
app.route("/submissions", submissions);
app.route("/scripts", scripts);
app.route("/admin", admin);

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
