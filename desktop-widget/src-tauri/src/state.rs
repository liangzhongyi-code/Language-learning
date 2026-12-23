use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

pub const CURRENT_SCHEMA_VERSION: u32 = 1;
pub const DEFAULT_SHORTCUT: &str = "Alt+Q";
pub const REMOTE_ORIGIN: &str = "https://lang-learn.lang-learn.workers.dev";
pub const REMOTE_WIDGET_URL: &str = "https://lang-learn.lang-learn.workers.dev/ja/widget";
pub const REMOTE_HOME_URL: &str = "https://lang-learn.lang-learn.workers.dev/ja/";
pub const RELEASE_PAGE_URL: &str =
    "https://github.com/liangzhongyi-code/Language-learning/releases";

pub const FORBIDDEN_SHORTCUTS: &[&str] = &["Alt+F4", "Ctrl+Alt+Delete"];

const VALID_MODIFIERS: &[&str] = &["Ctrl", "Alt", "Shift", "Super"];
const VALID_SPECIAL_KEYS: &[&str] = &[
    "Space",
    "Tab",
    "Backquote",
    "Minus",
    "Equal",
    "BracketLeft",
    "BracketRight",
    "Comma",
    "Period",
    "Slash",
    "Up",
    "Down",
    "Left",
    "Right",
    "Home",
    "End",
    "PageUp",
    "PageDown",
    "Insert",
    "Delete",
];

fn is_fn_key(key: &str) -> bool {
    matches!(
        key,
        "F1" | "F2"
            | "F3"
            | "F4"
            | "F5"
            | "F6"
            | "F7"
            | "F8"
            | "F9"
            | "F10"
            | "F11"
            | "F12"
            | "F13"
            | "F14"
            | "F15"
            | "F16"
            | "F17"
            | "F18"
            | "F19"
            | "F20"
            | "F21"
            | "F22"
            | "F23"
            | "F24"
    )
}

/// 驗證使用者自訂的快捷鍵字串：
/// - 允許「Ctrl/Alt/Shift/Super + 主鍵」或單獨功能鍵 F1–F24
/// - 拒絕單按字元／只按 Shift+字元（防打字誤觸）與系統保留鍵（Alt+F4、Ctrl+Alt+Delete）
pub fn is_valid_shortcut(raw: &str) -> bool {
    if raw.is_empty() || raw.len() > 48 || FORBIDDEN_SHORTCUTS.contains(&raw) {
        return false;
    }
    let parts: Vec<&str> = raw.split('+').collect();
    if parts.is_empty() || parts.len() > 5 {
        return false;
    }
    let primary = parts[parts.len() - 1];
    let mods = &parts[..parts.len() - 1];

    let mut seen_mods = Vec::with_capacity(mods.len());
    for m in mods {
        if !VALID_MODIFIERS.contains(m) || seen_mods.contains(m) {
            return false;
        }
        seen_mods.push(*m);
    }

    let fn_key = is_fn_key(primary);
    let single_alnum = primary.len() == 1
        && primary
            .bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit());
    let valid_primary = fn_key || single_alnum || VALID_SPECIAL_KEYS.contains(&primary);
    if !valid_primary {
        return false;
    }
    if !fn_key && mods.is_empty() {
        return false;
    }
    if !fn_key && mods.len() == 1 && mods[0] == "Shift" {
        return false;
    }
    true
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WidgetMode {
    Pet,
    Mini,
    Full,
}

impl WidgetMode {
    pub fn from_str(raw: &str) -> Self {
        match raw {
            "pet" => Self::Pet,
            "full" => Self::Full,
            _ => Self::Mini,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pet => "pet",
            Self::Mini => "mini",
            Self::Full => "full",
        }
    }

    pub fn logical_size(self) -> (f64, f64) {
        match self {
            Self::Pet => (96.0, 96.0),
            Self::Mini => (288.0, 366.0),
            Self::Full => (1160.0, 820.0),
        }
    }
}

fn default_schema_version() -> u32 {
    CURRENT_SCHEMA_VERSION
}

fn default_mode() -> String {
    "mini".to_string()
}

fn default_true() -> bool {
    true
}

fn default_shortcut() -> String {
    DEFAULT_SHORTCUT.to_string()
}

pub const PET_MIN_SIZE: f64 = 96.0;
pub const PET_MAX_SIZE: f64 = 640.0;
pub const FULL_MIN_WIDTH: f64 = 360.0;
pub const FULL_MIN_HEIGHT: f64 = 480.0;
pub const FULL_DEFAULT_WIDTH: f64 = 1160.0;
pub const FULL_DEFAULT_HEIGHT: f64 = 820.0;

pub fn clamp_pet_size(w: f64, h: f64) -> (f64, f64) {
    let cw = if w.is_finite() {
        w.clamp(PET_MIN_SIZE, PET_MAX_SIZE).round()
    } else {
        PET_MIN_SIZE
    };
    let ch = if h.is_finite() {
        h.clamp(PET_MIN_SIZE, PET_MAX_SIZE).round()
    } else {
        PET_MIN_SIZE
    };
    (cw, ch)
}

pub fn clamp_full_size(w: f64, h: f64) -> (f64, f64) {
    let cw = if w.is_finite() {
        w.clamp(FULL_MIN_WIDTH, 3840.0).round()
    } else {
        FULL_DEFAULT_WIDTH
    };
    let ch = if h.is_finite() {
        h.clamp(FULL_MIN_HEIGHT, 2160.0).round()
    } else {
        FULL_DEFAULT_HEIGHT
    };
    (cw, ch)
}

/// 僅允許開啟官方站台發起的桌寵快速登入網址（防任意外部 URL 濫用）。
pub fn allowed_auth_start_url(raw: &str) -> bool {
    let Ok(url) = tauri::Url::parse(raw) else {
        return false;
    };
    if url.scheme() != "https"
        || url.host_str() != Some("lang-learn.lang-learn.workers.dev")
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/api/auth/desktop/start"
    {
        return false;
    }
    let mut code: Option<String> = None;
    for (k, v) in url.query_pairs() {
        if k != "code" || code.is_some() {
            return false;
        }
        code = Some(v.into_owned());
    }
    match code {
        Some(c) => {
            c.len() == 43
                && c.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        }
        None => false,
    }
}

/// 跨版本向下相容的桌寵狀態檔。
/// 未來版本若增減欄位，#[serde(default)] 確保舊版與新版資料都能平滑載入不報錯。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WidgetPrefs {
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    #[serde(default = "default_mode")]
    pub mode: String,
    #[serde(default = "default_true")]
    pub always_on_top: bool,
    #[serde(default = "default_shortcut")]
    pub shortcut: String,
    #[serde(default)]
    pub x: Option<i32>,
    #[serde(default)]
    pub y: Option<i32>,
    #[serde(default)]
    pub pet_width: Option<f64>,
    #[serde(default)]
    pub pet_height: Option<f64>,
    #[serde(default)]
    pub full_width: Option<f64>,
    #[serde(default)]
    pub full_height: Option<f64>,
}

impl Default for WidgetPrefs {
    fn default() -> Self {
        Self {
            schema_version: CURRENT_SCHEMA_VERSION,
            mode: default_mode(),
            always_on_top: true,
            shortcut: default_shortcut(),
            x: None,
            y: None,
            pet_width: None,
            pet_height: None,
            full_width: None,
            full_height: None,
        }
    }
}

impl WidgetPrefs {
    pub fn pet_size(&self) -> (f64, f64) {
        match (self.pet_width, self.pet_height) {
            (Some(w), Some(h)) => clamp_pet_size(w, h),
            _ => (PET_MIN_SIZE, PET_MIN_SIZE),
        }
    }

    pub fn full_size(&self) -> (f64, f64) {
        match (self.full_width, self.full_height) {
            (Some(w), Some(h)) => clamp_full_size(w, h),
            _ => (FULL_DEFAULT_WIDTH, FULL_DEFAULT_HEIGHT),
        }
    }

    pub fn normalized(mut self) -> Self {
        self.schema_version = CURRENT_SCHEMA_VERSION;
        // 啟動時若上次留在 full，仍從 mini 或 pet 回到桌面角落較符合桌寵預期
        let mode = WidgetMode::from_str(&self.mode);
        self.mode = match mode {
            WidgetMode::Pet => "pet".to_string(),
            WidgetMode::Mini | WidgetMode::Full => "mini".to_string(),
        };
        if !is_valid_shortcut(&self.shortcut) {
            self.shortcut = DEFAULT_SHORTCUT.to_string();
        }
        if let (Some(w), Some(h)) = (self.pet_width, self.pet_height) {
            let (cw, ch) = clamp_pet_size(w, h);
            self.pet_width = Some(cw);
            self.pet_height = Some(ch);
        } else {
            self.pet_width = None;
            self.pet_height = None;
        }
        if let (Some(w), Some(h)) = (self.full_width, self.full_height) {
            let (cw, ch) = clamp_full_size(w, h);
            self.full_width = Some(cw);
            self.full_height = Some(ch);
        } else {
            self.full_width = None;
            self.full_height = None;
        }
        self
    }

    pub fn from_json_lossy(raw: &str) -> Self {
        serde_json::from_str::<Self>(raw)
            .unwrap_or_default()
            .normalized()
    }
}

pub fn load_prefs(path: &Path) -> WidgetPrefs {
    match fs::read_to_string(path) {
        Ok(raw) => WidgetPrefs::from_json_lossy(&raw),
        Err(_) => WidgetPrefs::default(),
    }
}

pub fn save_prefs(path: &Path, prefs: &WidgetPrefs) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("無法建立設定目錄：{e}"))?;
    }
    let tmp = PathBuf::from(format!("{}.tmp", path.display()));
    let json = serde_json::to_string_pretty(prefs).map_err(|e| format!("序列化設定失敗：{e}"))?;
    fs::write(&tmp, json).map_err(|e| format!("寫入暫存設定失敗：{e}"))?;
    fs::rename(&tmp, path).map_err(|e| format!("更新設定檔失敗：{e}"))?;
    Ok(())
}

/// 計算貼齊螢幕四角的安全座標（保留邊距，避開工作列）。
pub fn corner_position(
    corner: &str,
    work_x: i32,
    work_y: i32,
    work_w: i32,
    work_h: i32,
    win_w: i32,
    win_h: i32,
    margin: i32,
) -> (i32, i32) {
    let left = work_x + margin;
    let right = (work_x + work_w - win_w - margin).max(work_x);
    let top = work_y + margin;
    let bottom = (work_y + work_h - win_h - margin).max(work_y);
    match corner {
        "tl" => (left, top),
        "tr" => (right, top),
        "bl" => (left, bottom),
        _ => (right, bottom),
    }
}

/// 若多螢幕拔除或解析度變更導致上次座標跑出螢幕外，自動拉回可視工作區。
pub fn clamp_to_work_area(
    x: i32,
    y: i32,
    work_x: i32,
    work_y: i32,
    work_w: i32,
    work_h: i32,
    win_w: i32,
    win_h: i32,
) -> (i32, i32) {
    let max_x = (work_x + work_w - win_w).max(work_x);
    let max_y = (work_y + work_h - win_h).max(work_y);
    (x.clamp(work_x, max_x), y.clamp(work_y, max_y))
}

/// 允許桌寵外殼導覽的網域白名單：
/// 1. 本機啟動器（tauri.localhost）
/// 2. 官方 Cloudflare Workers 學習網站
/// 3. Google OAuth 登入流程所需網域（讓路線 A 可直接登入同步）
pub fn allowed_widget_url(url: &tauri::Url) -> bool {
    if url.scheme() == "blob" {
        let p = url.path();
        return p.starts_with(REMOTE_ORIGIN)
            || p.starts_with("http://tauri.localhost/")
            || p.starts_with("https://tauri.localhost/")
            || p.starts_with("tauri://localhost/");
    }

    let local = matches!(
        (url.scheme(), url.host_str()),
        ("tauri", Some("localhost"))
            | ("http", Some("tauri.localhost"))
            | ("https", Some("tauri.localhost"))
    );
    if local {
        return url.port().is_none() && url.username().is_empty() && url.password().is_none();
    }

    if url.scheme() != "https" || !url.username().is_empty() || !url.password().is_none() {
        return false;
    }

    match url.host_str() {
        Some("lang-learn.lang-learn.workers.dev") => url.port().is_none(),
        Some("accounts.google.com")
        | Some("accounts.youtube.com")
        | Some("myaccount.google.com")
        | Some("ssl.gstatic.com") => url.port().is_none(),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefs_backward_and_forward_compatible() {
        // 模擬舊版少欄位或未來版多欄位 JSON
        let legacy = r#"{"mode":"pet","unknownFutureField":123}"#;
        let parsed = WidgetPrefs::from_json_lossy(legacy);
        assert_eq!(parsed.mode, "pet");
        assert_eq!(parsed.shortcut, DEFAULT_SHORTCUT);
        assert!(parsed.always_on_top);
        assert_eq!(parsed.schema_version, CURRENT_SCHEMA_VERSION);

        // 模擬損壞 JSON 或非法快捷鍵
        let broken = r#"{not valid json"#;
        assert_eq!(WidgetPrefs::from_json_lossy(broken), WidgetPrefs::default());

        let bad_sc = r#"{"mode":"full","shortcut":"EvilKey+99"}"#;
        let norm = WidgetPrefs::from_json_lossy(bad_sc);
        assert_eq!(norm.mode, "mini");
        assert_eq!(norm.shortcut, DEFAULT_SHORTCUT);

        // 支援自訂任意合法組合鍵，拒絕危險鍵與單按字母
        assert!(is_valid_shortcut("Ctrl+Shift+A"));
        assert!(is_valid_shortcut("Alt+Z"));
        assert!(is_valid_shortcut("F9"));
        assert!(is_valid_shortcut("F13"));
        assert!(is_valid_shortcut("F24"));
        assert!(is_valid_shortcut("Ctrl+F13"));
        assert!(!is_valid_shortcut("F25"));
        assert!(is_valid_shortcut("Ctrl+Alt+1"));
        assert!(!is_valid_shortcut("A"));
        assert!(!is_valid_shortcut("Shift+A"));
        assert!(!is_valid_shortcut("Alt+F4"));
        assert!(!is_valid_shortcut("Ctrl+Alt+Delete"));

        // 簡易模式與完整視窗尺寸邊界、快速登入網址白名單
        assert_eq!(clamp_pet_size(40.0, 999.0), (96.0, 640.0));
        assert_eq!(clamp_pet_size(180.4, 160.6), (180.0, 161.0));
        assert_eq!(clamp_full_size(200.0, 300.0), (360.0, 480.0));
        assert_eq!(clamp_full_size(920.2, 710.8), (920.0, 711.0));
        let valid_code = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO12";
        assert!(allowed_auth_start_url(&format!(
            "https://lang-learn.lang-learn.workers.dev/api/auth/desktop/start?code={valid_code}"
        )));
        assert!(!allowed_auth_start_url("https://evil.example.com/api/auth/desktop/start?code=123"));
        assert!(!allowed_auth_start_url("https://lang-learn.lang-learn.workers.dev/api/auth/desktop/start?code=short"));
    }

    #[test]
    fn corners_and_clamping_stay_inside_work_area() {
        assert_eq!(corner_position("tl", 0, 0, 1920, 1040, 288, 366, 16), (16, 16));
        assert_eq!(corner_position("br", 0, 0, 1920, 1040, 288, 366, 16), (1616, 658));
        assert_eq!(clamp_to_work_area(3500, -200, 0, 0, 1920, 1040, 288, 366), (1632, 0));
    }

    #[test]
    fn navigation_whitelist_permits_site_and_google_oauth_only() {
        for ok in [
            "tauri://localhost/index.html",
            "http://tauri.localhost/index.html",
            "https://lang-learn.lang-learn.workers.dev/ja/widget",
            "https://lang-learn.lang-learn.workers.dev/ja/",
            "https://accounts.google.com/o/oauth2/v2/auth",
            "blob:https://lang-learn.lang-learn.workers.dev/abc",
        ] {
            assert!(allowed_widget_url(&ok.parse().unwrap()), "應允許 {ok}");
        }
        for bad in [
            "http://lang-learn.lang-learn.workers.dev/ja/widget",
            "https://evil.example.com/",
            "file:///C:/Windows/System32/calc.exe",
            "javascript:alert(1)",
            "https://lang-learn.lang-learn.workers.dev:8443/",
        ] {
            assert!(!allowed_widget_url(&bad.parse().unwrap()), "應拒絕 {bad}");
        }
    }
}
