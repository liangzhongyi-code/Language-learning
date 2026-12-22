-- 雲端共享影片歌詞曲庫與 Gemini AI 每日解析額度紀錄
-- 全部使用 IF NOT EXISTS，可重複執行
-- 測試工具以分號切句，本檔註解與字串均不得含分號

CREATE TABLE IF NOT EXISTS cloud_videos (
  id TEXT PRIMARY KEY,
  lang TEXT NOT NULL CHECK (lang IN ('ja', 'en')),
  youtube_id TEXT NOT NULL,
  title TEXT NOT NULL,
  artist TEXT NOT NULL DEFAULT '',
  level INTEGER NOT NULL DEFAULT 3,
  tags_json TEXT NOT NULL DEFAULT '[]',
  cues_json TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT,
  created_by_email TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(lang, youtube_id)
);

CREATE INDEX IF NOT EXISTS cloud_videos_lang_updated ON cloud_videos(lang, updated_at DESC);

CREATE TABLE IF NOT EXISTS video_ai_usage (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  day_key TEXT NOT NULL,
  youtube_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS video_ai_usage_user_day ON video_ai_usage(user_id, day_key);
