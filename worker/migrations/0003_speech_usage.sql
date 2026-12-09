-- 雲端 AI 語音辨識（Workers AI Whisper）使用次數紀錄，供每小時／每日頻率上限防濫用
-- 只記匿名化時間與位元組數，絕不保存使用者錄音內容
-- 全部使用 IF NOT EXISTS，可重複執行
-- 測試工具以分號切句，本檔註解與字串均不得含分號

CREATE TABLE IF NOT EXISTS speech_usage (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  lang TEXT NOT NULL CHECK (lang IN ('en', 'ja')),
  byte_size INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS speech_usage_user_created ON speech_usage(user_id, created_at DESC);
