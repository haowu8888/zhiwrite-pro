export const PAPER_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS papers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    discipline TEXT NOT NULL,
    paper_type TEXT NOT NULL CHECK (paper_type IN ('course', 'thesis', 'journal', 'review')),
    target_chars INTEGER NOT NULL,
    requirements TEXT NOT NULL DEFAULT '',
    search_keywords_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL
      CHECK (status IN ('outlining', 'outline_ready', 'writing', 'paused', 'completed', 'failed')),
    written_chars INTEGER NOT NULL DEFAULT 0,
    charged_points INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE UNIQUE INDEX IF NOT EXISTS one_active_paper_per_user
    ON papers(user_id) WHERE status IN ('outlining', 'writing');

  CREATE TABLE IF NOT EXISTS paper_sections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    heading TEXT NOT NULL,
    brief TEXT NOT NULL DEFAULT '',
    target_chars INTEGER NOT NULL,
    content TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'writing', 'done')),
    UNIQUE (paper_id, position)
  );

  CREATE TABLE IF NOT EXISTS paper_references (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    source_id TEXT NOT NULL,
    title TEXT NOT NULL,
    authors_json TEXT NOT NULL,
    year INTEGER,
    venue TEXT,
    volume TEXT,
    issue TEXT,
    pages TEXT,
    doi TEXT,
    work_type TEXT,
    language TEXT,
    abstract TEXT,
    cited_order INTEGER,
    UNIQUE (paper_id, source_id)
  );
`;
