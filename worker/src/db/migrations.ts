// Database schema, applied automatically on first use (see schema.ts).
// Never edit a migration that has shipped. Add a new one with the next id instead.
export const MIGRATIONS: { id: string; statements: string[] }[] = [
  {
    id: "0001_init",
    statements: [
      `CREATE TABLE IF NOT EXISTS projects (
        id          TEXT PRIMARY KEY,
        owner       TEXT NOT NULL,                -- teacher username
        title       TEXT NOT NULL,
        title_key   TEXT NOT NULL,                -- lower-cased title, for duplicate checks
        created_at  TEXT NOT NULL,
        UNIQUE (owner, title_key)
      )`,
      `CREATE TABLE IF NOT EXISTS submissions (
        id                   TEXT PRIMARY KEY,
        project_id           TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        owner                TEXT NOT NULL,
        question_paper_keys  TEXT NOT NULL DEFAULT '[]',   -- JSON array of R2 keys
        status               TEXT NOT NULL DEFAULT 'uploading',
        created_at           TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS scripts (
        id             TEXT PRIMARY KEY,
        submission_id  TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
        project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        owner          TEXT NOT NULL,
        student_label  TEXT NOT NULL,
        image_keys     TEXT NOT NULL DEFAULT '[]',          -- JSON array of R2 keys
        status         TEXT NOT NULL DEFAULT 'queued'
                       CHECK (status IN ('queued', 'marking', 'done', 'failed')),
        error          TEXT,
        created_at     TEXT NOT NULL,
        updated_at     TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS reports (
        id                 TEXT PRIMARY KEY,
        script_id          TEXT NOT NULL UNIQUE REFERENCES scripts(id) ON DELETE CASCADE,
        project_id         TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        owner              TEXT NOT NULL,
        student_label      TEXT NOT NULL,
        transcription      TEXT,
        scores             TEXT NOT NULL DEFAULT '{}',      -- JSON per-criterion scores
        total              REAL,
        feedback_md        TEXT,
        edited_by_teacher  INTEGER NOT NULL DEFAULT 0,
        file_key           TEXT,                            -- report file in R2
        model              TEXT,
        rubric_version     TEXT,
        created_at         TEXT NOT NULL,
        updated_at         TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_projects_owner ON projects(owner, created_at)`,
      `CREATE INDEX IF NOT EXISTS idx_scripts_project ON scripts(project_id)`,
      `CREATE INDEX IF NOT EXISTS idx_reports_project ON reports(project_id)`,
    ],
  },
  {
    id: "0002_uploads",
    statements: [
      `ALTER TABLE projects ADD COLUMN guide_id TEXT`,
      `ALTER TABLE submissions ADD COLUMN guide_id TEXT`,
      // JSON array of script page R2 keys, in upload order.
      `ALTER TABLE submissions ADD COLUMN page_keys TEXT NOT NULL DEFAULT '[]'`,
      `ALTER TABLE submissions ADD COLUMN submitted_at TEXT`,
      `CREATE INDEX IF NOT EXISTS idx_submissions_project ON submissions(project_id, created_at)`,
    ],
  },
  {
    id: "0003_marking",
    statements: [
      // Splitting: one Claude batch per submission sorts its pages into pupils.
      `ALTER TABLE submissions ADD COLUMN batch_id TEXT`,
      `ALTER TABLE submissions ADD COLUMN split_notes TEXT`,
      `ALTER TABLE submissions ADD COLUMN error TEXT`,
      `ALTER TABLE submissions ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE submissions ADD COLUMN updated_at TEXT`,
      `ALTER TABLE submissions ADD COLUMN checked_at TEXT`,
      // Marking: one Claude batch per script.
      `ALTER TABLE scripts ADD COLUMN class_label TEXT`,
      `ALTER TABLE scripts ADD COLUMN page_numbers TEXT NOT NULL DEFAULT '[]'`, // uploaded page numbers, reading order
      `ALTER TABLE scripts ADD COLUMN split_confidence TEXT`,
      `ALTER TABLE scripts ADD COLUMN batch_id TEXT`,
      `ALTER TABLE scripts ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE scripts ADD COLUMN checked_at TEXT`,
      `CREATE INDEX IF NOT EXISTS idx_submissions_status ON submissions(status)`,
      `CREATE INDEX IF NOT EXISTS idx_scripts_status ON scripts(status)`,
      `CREATE INDEX IF NOT EXISTS idx_scripts_submission ON scripts(submission_id)`,
    ],
  },
  {
    id: "0004_review",
    statements: [
      // Set when the teacher approves the AI draft.
      `ALTER TABLE reports ADD COLUMN approved_at TEXT`,
      `ALTER TABLE reports ADD COLUMN summary TEXT`,
    ],
  },
  {
    id: "0005_coord_unit",
    statements: [
      // Unit of the annotation boxes asked for in this script's latest marking request: px | permille.
      `ALTER TABLE scripts ADD COLUMN coord_unit TEXT`,
    ],
  },
  {
    id: "0006_sharing",
    statements: [
      // Teachers a project is shared with. They can view, review, approve, re-mark and add scripts.
      `CREATE TABLE IF NOT EXISTS project_members (
        project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        username    TEXT NOT NULL,
        added_by    TEXT NOT NULL,
        added_at    TEXT NOT NULL,
        PRIMARY KEY (project_id, username)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_members_user ON project_members(username)`,
    ],
  },
  {
    id: "0007_users",
    statements: [
      // Teacher accounts. Filled once from the USERS secret, then managed on the Admin page.
      `CREATE TABLE IF NOT EXISTS users (
        username       TEXT PRIMARY KEY,               -- lower case
        password_hash  TEXT NOT NULL,                  -- pbkdf2$...
        role           TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('superadmin', 'user')),
        created_at     TEXT NOT NULL,
        updated_at     TEXT NOT NULL
      )`,
    ],
  },
  {
    id: "0008_comments",
    statements: [
      // The current report's comments, as JSON { content: Comment, language: Comment }, for the Students' comments sheet.
      `ALTER TABLE reports ADD COLUMN comments TEXT`,
    ],
  },
  {
    id: "0009_teacher_marks",
    statements: [
      // 1 = the photos carry the teacher's own red-pen corrections; the model treats them as confirmed errors.
      `ALTER TABLE submissions ADD COLUMN use_teacher_marks INTEGER NOT NULL DEFAULT 0`,
    ],
  },
  {
    id: "0010_classes",
    statements: [
      // A teacher's class: a name and its pupils' names. Projects are tagged to one class; untagged ones show under "Others".
      `CREATE TABLE IF NOT EXISTS classes (
        id          TEXT PRIMARY KEY,
        owner       TEXT NOT NULL,
        name        TEXT NOT NULL,
        name_key    TEXT NOT NULL,                -- lower-cased name, for duplicate checks
        students    TEXT NOT NULL DEFAULT '[]',   -- JSON array of pupil names, in the teacher's order
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL,
        UNIQUE (owner, name_key)
      )`,
      `ALTER TABLE projects ADD COLUMN class_id TEXT REFERENCES classes(id) ON DELETE SET NULL`,
      `CREATE INDEX IF NOT EXISTS idx_classes_owner ON classes(owner)`,
      `CREATE INDEX IF NOT EXISTS idx_projects_class ON projects(class_id)`,
    ],
  },
  {
    id: "0011_script_student",
    statements: [
      // The class-list pupil the teacher matched this script to. Null: matched automatically from the name read on the script.
      `ALTER TABLE scripts ADD COLUMN student TEXT`,
    ],
  },
];
