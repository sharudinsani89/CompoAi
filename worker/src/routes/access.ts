/** SQL condition: project p is owned by, or shared with, the user. Bind the username twice. */
export const CAN_ACCESS = `(p.owner = ? OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.username = ?))`;

/** The class if the user owns it (projects can only be tagged to the teacher's own classes). */
export async function getOwnClass(db: D1Database, user: string, id: string) {
  return db.prepare("SELECT id, name FROM classes WHERE id = ? AND owner = ?").bind(id, user).first<{ id: string; name: string }>();
}
