import { Hono } from "hono";
import type { AppEnv } from "../types";

export const scripts = new Hono<AppEnv>();

/** The full marking report for one pupil (owner only). */
scripts.get("/:id/report", async (c) => {
  const row = await c.env.DB.prepare(
    `SELECT s.id, s.student_label, s.status, r.file_key FROM scripts s LEFT JOIN reports r ON r.script_id = s.id
     WHERE s.id = ? AND s.owner = ?`,
  )
    .bind(c.req.param("id"), c.var.username)
    .first<{ id: string; student_label: string; status: string; file_key: string | null }>();
  if (!row) return c.json({ error: "Not found" }, 404);
  if (!row.file_key) return c.json({ error: "This script hasn't been marked yet." }, 404);
  const obj = await c.env.FILES.get(row.file_key);
  if (!obj) return c.json({ error: "Report file missing" }, 404);
  return new Response(obj.body, { headers: { "content-type": "application/json", "cache-control": "private, no-store" } });
});
