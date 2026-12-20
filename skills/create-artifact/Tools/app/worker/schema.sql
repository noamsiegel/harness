-- artifacts D1 schema. Apply once per database (idempotent).
CREATE TABLE IF NOT EXISTS artifacts (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  definition TEXT NOT NULL,
  expires_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS items (
  artifact_id TEXT NOT NULL,
  key TEXT NOT NULL,
  position INTEGER NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (artifact_id, key)
);

-- A staged load is invisible until its definition, membership and file prefix publish together.
CREATE TABLE IF NOT EXISTS loads (
  artifact_id TEXT NOT NULL,
  load TEXT NOT NULL,
  incarnation INTEGER NOT NULL,
  definition TEXT NOT NULL,
  revive INTEGER NOT NULL,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  published_at TEXT,
  PRIMARY KEY (artifact_id, load)
);
CREATE TABLE IF NOT EXISTS staged_items (
  artifact_id TEXT NOT NULL,
  load TEXT NOT NULL,
  key TEXT NOT NULL,
  position INTEGER NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (artifact_id, load, key)
);

-- Append-only: a newer row for the same (artifact, item, email) supersedes, never overwrites.
CREATE TABLE IF NOT EXISTS answers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artifact_id TEXT NOT NULL,
  item_key TEXT NOT NULL,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  body TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS answers_by_item ON answers (artifact_id, item_key, email, id);

CREATE TABLE IF NOT EXISTS exports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artifact_id TEXT NOT NULL,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  max_answer_id INTEGER NOT NULL,
  answers INTEGER NOT NULL,
  sha256 TEXT NOT NULL
);

-- Content-free record of each teardown. Its row is what permits deleting answers.
CREATE TABLE IF NOT EXISTS teardowns (
  artifact_id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  export_id INTEGER NOT NULL,
  export_sha256 TEXT NOT NULL
);

-- Round 1 is implicit. Each later round begins strictly after its stored answer id.
CREATE TABLE IF NOT EXISTS rounds (
  artifact_id TEXT NOT NULL,
  round INTEGER NOT NULL,
  start_after_answer_id INTEGER NOT NULL,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (artifact_id, round)
);

-- Revive only appends here before removing the active teardown delete grant.
CREATE TABLE IF NOT EXISTS teardown_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artifact_id TEXT NOT NULL,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  export_id INTEGER NOT NULL,
  export_sha256 TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS teardown_history_by_artifact ON teardown_history (artifact_id);

CREATE TRIGGER IF NOT EXISTS answers_append_only
BEFORE UPDATE ON answers
BEGIN
  SELECT RAISE(ABORT, 'answers are append-only');
END;

CREATE TRIGGER IF NOT EXISTS answers_delete_needs_teardown
BEFORE DELETE ON answers
WHEN NOT EXISTS (SELECT 1 FROM teardowns WHERE artifact_id = OLD.artifact_id)
BEGIN
  SELECT RAISE(ABORT, 'answers are deleted only by teardown');
END;

-- Document comments keep their own round. New rounds re-lock keys and hide earlier threads.
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artifact_id TEXT NOT NULL,
  item_key TEXT,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  round INTEGER NOT NULL,
  anchor TEXT NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS comments_by_artifact ON comments (artifact_id, round, item_key, id);

-- Additive export coverage, avoiding ALTER TABLE on the existing exports contract.
CREATE TABLE IF NOT EXISTS comment_exports (
  export_id INTEGER PRIMARY KEY,
  artifact_id TEXT NOT NULL,
  max_comment_id INTEGER NOT NULL
);

CREATE TRIGGER IF NOT EXISTS comments_append_only
BEFORE UPDATE ON comments
BEGIN
  SELECT RAISE(ABORT, 'comments are append-only');
END;

CREATE TRIGGER IF NOT EXISTS comments_delete_needs_teardown
BEFORE DELETE ON comments
WHEN NOT EXISTS (SELECT 1 FROM teardowns WHERE artifact_id = OLD.artifact_id)
BEGIN
  SELECT RAISE(ABORT, 'comments are deleted only by teardown');
END;
