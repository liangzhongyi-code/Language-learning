-- 已登入使用者的問題回報資料表，與管理後台收件箱共用
-- 全部使用 IF NOT EXISTS，可重複執行
-- 時間欄位一律為 Unix 秒
-- 測試工具以分號切句，本檔註解與字串均不得含分號

CREATE TABLE IF NOT EXISTS issue_reports (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  user_email TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('question', 'ui', 'bug', 'suggestion', 'other')),
  page_path TEXT,
  summary TEXT NOT NULL,
  detail TEXT NOT NULL,
  issue_code TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'read', 'resolved')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  resolved_by TEXT
);

CREATE INDEX IF NOT EXISTS issue_reports_status_created ON issue_reports(status, created_at DESC);

CREATE INDEX IF NOT EXISTS issue_reports_user_created ON issue_reports(user_id, created_at DESC);
