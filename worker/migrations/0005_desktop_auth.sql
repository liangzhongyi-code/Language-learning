-- 桌寵外部瀏覽器快速登入交接表（一次性、短效 5 分鐘、只存雜湊值）
CREATE TABLE IF NOT EXISTS desktop_auth_grants (
  code_hash TEXT PRIMARY KEY,
  poll_hash TEXT NOT NULL UNIQUE,
  user_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_desktop_auth_grants_expires
  ON desktop_auth_grants(expires_at);
