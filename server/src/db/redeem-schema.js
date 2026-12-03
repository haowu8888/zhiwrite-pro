// 兑换码（卡密）：只存 SHA-256 摘要和尾号，明文仅在生成时返回一次。
export const REDEEM_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS redeem_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code_hash TEXT NOT NULL UNIQUE,
    code_hint TEXT NOT NULL,
    points INTEGER NOT NULL CHECK (points > 0),
    batch_no TEXT NOT NULL,
    batch_note TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'redeemed', 'disabled')),
    created_by INTEGER NOT NULL REFERENCES users(id),
    redeemed_by INTEGER REFERENCES users(id),
    redeemed_at TEXT,
    disabled_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS redeem_codes_batch_no ON redeem_codes(batch_no);
  CREATE INDEX IF NOT EXISTS redeem_codes_status ON redeem_codes(status, id);
`;
