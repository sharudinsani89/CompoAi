import { MIGRATIONS } from "./migrations";

const ready = new WeakSet<D1Database>();

/**
 * Applies any pending migrations. Runs once per Worker instance; later calls are free.
 * Each migration and its bookkeeping row are applied in one atomic batch.
 */
export async function ensureSchema(db: D1Database): Promise<void> {
  if (ready.has(db)) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS _migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)").run();
  const { results } = await db.prepare("SELECT id FROM _migrations").all<{ id: string }>();
  const applied = new Set(results.map((r) => r.id));
  for (const m of MIGRATIONS) {
    if (applied.has(m.id)) continue;
    await db.batch([
      ...m.statements.map((s) => db.prepare(s)),
      db.prepare("INSERT OR IGNORE INTO _migrations (id, applied_at) VALUES (?, ?)").bind(m.id, new Date().toISOString()),
    ]);
  }
  ready.add(db);
}
