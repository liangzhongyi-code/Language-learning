mod state;

use serde::Serialize;
use state::{
    allowed_auth_start_url, allowed_widget_url, clamp_full_size, clamp_pet_size,
    clamp_to_work_area, corner_position, is_valid_shortcut, load_prefs, save_prefs, WidgetMode,
    WidgetPrefs, FULL_MIN_HEIGHT, FULL_MIN_WIDTH, PET_MAX_SIZE, PET_MIN_SIZE, RELEASE_PAGE_URL,
    REMOTE_HOME_URL, REMOTE_WIDGET_URL,
};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::window::Color;
use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, WebviewWindow, WindowEvent};
use tauri_runtime::ResizeDirection;
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as AutostartExt};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;

/// 僅在官方 Workers 網域與本機啟動頁注入薄橋接 API，不暴露 window.__TAURI__，
/// 避免觸發網站的離線 SQLite 原生偵測，也不讓第三方（例如 Google 登入頁）取得任何 IPC 權限。
const BRIDGE_INIT_SCRIPT: &str = r#"
(() => {
  const origin = window.location && window.location.origin;
  const trusted = origin === 'https://lang-learn.lang-learn.workers.dev'
    || origin === 'http://tauri.localhost'
    || origin === 'https://tauri.localhost'
    || origin === 'tauri://localhost';
  if (!trusted) return;
  const path = (window.location && window.location.pathname) || '';
  if (path.endsWith('/widget') || path.endsWith('/widget.html')) {
    document.documentElement?.classList.add('is-desktop-widget');
  }
  if (window.__LANG_LEARN_WIDGET__) return;
  Object.defineProperty(window, '__LANG_LEARN_WIDGET__', {
    configurable: false,
    enumerable: false,
    writable: false,
    value: Object.freeze({
      invoke(cmd, args = {}) {
        const internals = window.__TAURI_INTERNALS__;
        if (!internals || typeof internals.invoke !== 'function') {
          return Promise.reject(new Error('Desktop bridge unavailable'));
        }
        return internals.invoke(cmd, args);
      },
    }),
  });
})();
"#;

struct ManagedState {
    prefs_path: PathBuf,
    prefs: Mutex<WidgetPrefs>,
    current_mode: Mutex<WidgetMode>,
    last_move_save: Mutex<Option<Instant>>,
    programmatic_resize: AtomicBool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopStateDto {
    version: String,
    mode: String,
    always_on_top: bool,
    shortcut: String,
    autostart: bool,
    release_url: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateCheckDto {
    available: bool,
    current_version: String,
    version: Option<String>,
    notes: Option<String>,
    release_url: String,
    error: Option<String>,
}

fn ensure_trusted_caller(window: &WebviewWindow) -> Result<(), String> {
    let url = window.url().map_err(|_| "無法識別呼叫來源。".to_string())?;
    let ok = matches!(
        (url.scheme(), url.host_str()),
        ("tauri", Some("localhost"))
            | ("http", Some("tauri.localhost"))
            | ("https", Some("tauri.localhost"))
            | ("https", Some("lang-learn.lang-learn.workers.dev"))
    );
    if !ok {
        return Err("只允許本機啟動頁與官方學習網站呼叫桌寵指令。".into());
    }
    Ok(())
}

fn emit_frontend_event(window: &WebviewWindow, json_detail: &str) {
    let script = format!(
        "window.dispatchEvent(new CustomEvent('lang-learn:desktop-event', {{ detail: {} }}));",
        json_detail
    );
    let _ = window.eval(&script);
}

fn persist_prefs(app: &AppHandle) {
    let state = app.state::<ManagedState>();
    let snapshot = state.prefs.lock().map(|g| g.clone()).ok();
    if let Some(prefs) = snapshot {
        let _ = save_prefs(&state.prefs_path, &prefs);
    }
}

fn snap_window_to_corner(window: &WebviewWindow, corner: &str) -> Result<(), String> {
    let monitor = window
        .current_monitor()
        .map_err(|e| e.to_string())?
        .or_else(|| window.primary_monitor().ok().flatten())
        .ok_or_else(|| "找不到顯示器資訊。".to_string())?;
    let work = monitor.work_area();
    let size = window.outer_size().map_err(|e| e.to_string())?;
    let scale = monitor.scale_factor();
    let margin = (16.0 * scale).round() as i32;
    let (x, y) = corner_position(
        corner,
        work.position.x,
        work.position.y,
        work.size.width as i32,
        work.size.height as i32,
        size.width as i32,
        size.height as i32,
        margin,
    );
    window
        .set_position(PhysicalPosition::new(x, y))
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn mode_size_bounds(mode: WidgetMode) -> (Option<LogicalSize<f64>>, Option<LogicalSize<f64>>) {
    match mode {
        WidgetMode::Pet => (
            Some(LogicalSize::new(PET_MIN_SIZE, PET_MIN_SIZE)),
            Some(LogicalSize::new(PET_MAX_SIZE, PET_MAX_SIZE)),
        ),
        WidgetMode::Mini => {
            let (mw, mh) = WidgetMode::Mini.logical_size();
            (Some(LogicalSize::new(mw, mh)), Some(LogicalSize::new(mw, mh)))
        }
        WidgetMode::Full => (Some(LogicalSize::new(FULL_MIN_WIDTH, FULL_MIN_HEIGHT)), None),
    }
}

fn clear_size_bounds(window: &WebviewWindow) {
    let _ = window.set_min_size(None::<LogicalSize<f64>>);
    let _ = window.set_max_size(None::<LogicalSize<f64>>);
}

fn apply_size_bounds(window: &WebviewWindow, mode: WidgetMode) {
    let (min_sz, max_sz) = mode_size_bounds(mode);
    let _ = window.set_min_size(min_sz);
    let _ = window.set_max_size(max_sz);
}

fn ensure_mini_size(app: &AppHandle, window: &WebviewWindow) {
    let state = app.state::<ManagedState>();
    let is_mini = state
        .current_mode
        .lock()
        .map(|m| *m == WidgetMode::Mini)
        .unwrap_or(false);
    if !is_mini
        || state.programmatic_resize.load(Ordering::SeqCst)
        || window.is_minimized().unwrap_or(false)
        || !window.is_visible().unwrap_or(true)
    {
        return;
    }
    let Ok(inner) = window.inner_size() else {
        return;
    };
    if inner.width == 0 || inner.height == 0 {
        return;
    }
    let scale = window.scale_factor().unwrap_or(1.0);
    let lw = (inner.width as f64) / scale;
    let lh = (inner.height as f64) / scale;
    let (mw, mh) = WidgetMode::Mini.logical_size();
    if (lw - mw).abs() > 2.0 || (lh - mh).abs() > 2.0 {
        state.programmatic_resize.store(true, Ordering::SeqCst);
        clear_size_bounds(window);
        let _ = window.set_resizable(false);
        let _ = window.set_maximizable(false);
        let _ = window.set_size(LogicalSize::new(mw, mh));
        apply_size_bounds(window, WidgetMode::Mini);
        state.programmatic_resize.store(false, Ordering::SeqCst);
    }
}

fn apply_frameless_style(window: &WebviewWindow, mode: WidgetMode) {
    let is_full = mode == WidgetMode::Full;
    let is_pet = mode == WidgetMode::Pet;
    let _ = window.set_decorations(is_full);
    let _ = window.set_shadow(is_full);
    let _ = window.set_resizable(is_full || is_pet);
    let _ = window.set_maximizable(is_full);
    let _ = window.set_skip_taskbar(!is_full);
    if is_full {
        let _ = window.set_background_color(Some(Color(15, 17, 21, 255)));
    } else {
        let _ = window.set_background_color(Some(Color(0, 0, 0, 0)));
    }
}

fn capture_current_resizable_size(app: &AppHandle, window: &WebviewWindow, mode: WidgetMode) {
    if !window.is_visible().unwrap_or(false) || window.is_minimized().unwrap_or(false) {
        return;
    }
    let Ok(inner) = window.inner_size() else {
        return;
    };
    if inner.width == 0 || inner.height == 0 {
        return;
    }
    let scale = window.scale_factor().unwrap_or(1.0);
    let lw = (inner.width as f64) / scale;
    let lh = (inner.height as f64) / scale;
    let state = app.state::<ManagedState>();
    if let Ok(mut prefs) = state.prefs.lock() {
        match mode {
            WidgetMode::Pet => {
                let (cw, ch) = clamp_pet_size(lw, lh);
                prefs.pet_width = Some(cw);
                prefs.pet_height = Some(ch);
            }
            WidgetMode::Full => {
                if !window.is_maximized().unwrap_or(false) {
                    let (cw, ch) = clamp_full_size(lw, lh);
                    prefs.full_width = Some(cw);
                    prefs.full_height = Some(ch);
                }
            }
            WidgetMode::Mini => {}
        }
    };
}

fn apply_mode(app: &AppHandle, window: &WebviewWindow, mode: WidgetMode) -> Result<(), String> {
    let state = app.state::<ManagedState>();
    let prev_mode = *state.current_mode.lock().map_err(|_| "狀態鎖定失敗")?;

    // 在切換離開目前模式前，先確實記錄使用者手動拉好的視窗尺寸
    if prev_mode != mode {
        capture_current_resizable_size(app, window, prev_mode);
    }

    // 記錄切換前的位置與所處象限，讓「簡易 ↔ 迷你」依最接近的螢幕角落原地縮放不亂跳
    let prev_anchor = if prev_mode != WidgetMode::Full && mode != WidgetMode::Full {
        match (
            window.outer_position(),
            window.outer_size(),
            window.current_monitor().ok().flatten(),
        ) {
            (Ok(pos), Ok(sz), Some(monitor)) => {
                let work = monitor.work_area();
                let center_x = pos.x + (sz.width as i32) / 2;
                let center_y = pos.y + (sz.height as i32) / 2;
                let mid_x = work.position.x + (work.size.width as i32) / 2;
                let mid_y = work.position.y + (work.size.height as i32) / 2;
                let anchor_right = center_x >= mid_x;
                let anchor_bottom = center_y >= mid_y;
                let ref_x = if anchor_right {
                    pos.x + sz.width as i32
                } else {
                    pos.x
                };
                let ref_y = if anchor_bottom {
                    pos.y + sz.height as i32
                } else {
                    pos.y
                };
                Some((ref_x, ref_y, anchor_right, anchor_bottom))
            }
            _ => None,
        }
    } else {
        None
    };

    let (w, h) = match mode {
        WidgetMode::Pet => state
            .prefs
            .lock()
            .map(|p| p.pet_size())
            .unwrap_or((PET_MIN_SIZE, PET_MIN_SIZE)),
        WidgetMode::Full => state
            .prefs
            .lock()
            .map(|p| p.full_size())
            .unwrap_or_else(|_| mode.logical_size()),
        WidgetMode::Mini => mode.logical_size(),
    };
    let is_full = mode == WidgetMode::Full;
    let prev_is_full = prev_mode == WidgetMode::Full;

    // 先更新模式、解除舊模式尺寸鎖並開啟程式縮放保護，避免被舊 min/max 卡住或誤寫原模式尺寸
    state.programmatic_resize.store(true, Ordering::SeqCst);
    if let Ok(mut cm) = state.current_mode.lock() {
        *cm = mode;
    }
    clear_size_bounds(window);

    if prev_is_full != is_full {
        apply_frameless_style(window, mode);
    } else if !is_full {
        let _ = window.set_resizable(mode == WidgetMode::Pet);
        let _ = window.set_maximizable(false);
        let _ = window.set_shadow(false);
        let _ = window.set_background_color(Some(Color(0, 0, 0, 0)));
    }
    let size_res = window
        .set_size(LogicalSize::new(w, h))
        .map_err(|e| e.to_string());
    apply_size_bounds(window, mode);

    if size_res.is_ok() {
        if is_full {
            let _ = window.set_always_on_top(false);
            let _ = window.center();
        } else {
            let pinned = state.prefs.lock().map(|p| p.always_on_top).unwrap_or(true);
            let _ = window.set_always_on_top(pinned);
            if let (Some((ref_x, ref_y, anchor_right, anchor_bottom)), Ok(new_sz)) =
                (prev_anchor, window.outer_size())
            {
                if let Ok(Some(monitor)) = window.current_monitor() {
                    let work = monitor.work_area();
                    let target_x = if anchor_right {
                        ref_x - new_sz.width as i32
                    } else {
                        ref_x
                    };
                    let target_y = if anchor_bottom {
                        ref_y - new_sz.height as i32
                    } else {
                        ref_y
                    };
                    let (cx, cy) = clamp_to_work_area(
                        target_x,
                        target_y,
                        work.position.x,
                        work.position.y,
                        work.size.width as i32,
                        work.size.height as i32,
                        new_sz.width as i32,
                        new_sz.height as i32,
                    );
                    let _ = window.set_position(PhysicalPosition::new(cx, cy));
                }
            }
        }
    }
    state.programmatic_resize.store(false, Ordering::SeqCst);
    size_res?;

    if !is_full {
        if let Ok(mut prefs) = state.prefs.lock() {
            prefs.mode = mode.as_str().to_string();
            if let Ok(pos) = window.outer_position() {
                prefs.x = Some(pos.x);
                prefs.y = Some(pos.y);
            }
        }
    }
    persist_prefs(app);
    Ok(())
}

fn toggle_visibility(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let visible = window.is_visible().unwrap_or(false);
    let minimized = window.is_minimized().unwrap_or(false);
    if visible && !minimized {
        let mode = app
            .state::<ManagedState>()
            .current_mode
            .lock()
            .map(|m| *m)
            .unwrap_or(WidgetMode::Mini);
        capture_current_resizable_size(app, &window, mode);
        persist_prefs(app);
        let _ = window.hide();
    } else {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn register_shortcut(app: &AppHandle, shortcut_str: &str) -> Result<(), String> {
    let shortcut: Shortcut = shortcut_str
        .parse()
        .map_err(|_| format!("無效的快捷鍵格式：{shortcut_str}"))?;
    app.global_shortcut()
        .on_shortcut(shortcut, |app_handle, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                toggle_visibility(app_handle);
            }
        })
        .map_err(|e| format!("註冊快捷鍵失敗（可能已被其他程式佔用）：{e}"))
}

#[tauri::command]
fn widget_get_state(app: AppHandle, window: WebviewWindow) -> Result<DesktopStateDto, String> {
    ensure_trusted_caller(&window)?;
    let state = app.state::<ManagedState>();
    let prefs = state.prefs.lock().map_err(|_| "讀取設定失敗")?.clone();
    let mode = state
        .current_mode
        .lock()
        .map(|m| m.as_str().to_string())
        .unwrap_or_else(|_| prefs.mode.clone());
    let autostart = app.autolaunch().is_enabled().unwrap_or(false);
    Ok(DesktopStateDto {
        version: app.package_info().version.to_string(),
        mode,
        always_on_top: prefs.always_on_top,
        shortcut: prefs.shortcut,
        autostart,
        release_url: RELEASE_PAGE_URL.to_string(),
    })
}

#[tauri::command]
fn widget_set_mode(app: AppHandle, window: WebviewWindow, mode: String) -> Result<(), String> {
    ensure_trusted_caller(&window)?;
    apply_mode(&app, &window, WidgetMode::from_str(&mode))
}

#[tauri::command]
fn widget_snap_corner(
    app: AppHandle,
    window: WebviewWindow,
    corner: String,
) -> Result<(), String> {
    ensure_trusted_caller(&window)?;
    snap_window_to_corner(&window, &corner)?;
    let state = app.state::<ManagedState>();
    if let (Ok(pos), Ok(mut prefs)) = (window.outer_position(), state.prefs.lock()) {
        prefs.x = Some(pos.x);
        prefs.y = Some(pos.y);
    }
    persist_prefs(&app);
    Ok(())
}

#[tauri::command]
fn widget_set_always_on_top(
    app: AppHandle,
    window: WebviewWindow,
    enabled: bool,
) -> Result<(), String> {
    ensure_trusted_caller(&window)?;
    window
        .set_always_on_top(enabled)
        .map_err(|e| e.to_string())?;
    let state = app.state::<ManagedState>();
    if let Ok(mut prefs) = state.prefs.lock() {
        prefs.always_on_top = enabled;
    }
    persist_prefs(&app);
    Ok(())
}

#[tauri::command]
fn widget_hide(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    ensure_trusted_caller(&window)?;
    let mode = app
        .state::<ManagedState>()
        .current_mode
        .lock()
        .map(|m| *m)
        .unwrap_or(WidgetMode::Mini);
    capture_current_resizable_size(&app, &window, mode);
    persist_prefs(&app);
    window.hide().map_err(|e| e.to_string())
}

#[tauri::command]
fn widget_start_drag(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    ensure_trusted_caller(&window)?;
    ensure_mini_size(&app, &window);
    window.start_dragging().map_err(|e| e.to_string())
}

#[tauri::command]
fn widget_start_resize(
    app: AppHandle,
    window: WebviewWindow,
    direction: String,
) -> Result<(), String> {
    ensure_trusted_caller(&window)?;
    let is_pet = app
        .state::<ManagedState>()
        .current_mode
        .lock()
        .map(|m| *m == WidgetMode::Pet)
        .unwrap_or(false);
    if !is_pet {
        return Ok(());
    }
    let dir = match direction.as_str() {
        "n" => ResizeDirection::North,
        "s" => ResizeDirection::South,
        "e" => ResizeDirection::East,
        "w" => ResizeDirection::West,
        "ne" => ResizeDirection::NorthEast,
        "nw" => ResizeDirection::NorthWest,
        "se" => ResizeDirection::SouthEast,
        "sw" => ResizeDirection::SouthWest,
        _ => return Err("不支援的縮放方向。".into()),
    };
    window
        .as_ref()
        .window()
        .start_resize_dragging(dir)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn widget_open_auth_url(
    app: AppHandle,
    window: WebviewWindow,
    url: String,
) -> Result<(), String> {
    ensure_trusted_caller(&window)?;
    if !allowed_auth_start_url(&url) {
        return Err("只允許開啟官方站台的桌寵快速登入頁面。".into());
    }
    app.opener()
        .open_url(&url, None::<&str>)
        .map_err(|e| format!("無法開啟系統預設瀏覽器：{e}"))
}

#[tauri::command]
fn widget_set_shortcut(
    app: AppHandle,
    window: WebviewWindow,
    shortcut: String,
) -> Result<(), String> {
    ensure_trusted_caller(&window)?;
    if !is_valid_shortcut(&shortcut) {
        return Err("不支援此快捷鍵組合，請搭配 Ctrl / Alt 或使用 F1–F24。".into());
    }
    let state = app.state::<ManagedState>();
    let prev = state.prefs.lock().map_err(|_| "讀取設定失敗")?.shortcut.clone();
    if prev == shortcut {
        return Ok(());
    }
    let _ = app.global_shortcut().unregister_all();
    if let Err(err) = register_shortcut(&app, &shortcut) {
        let _ = register_shortcut(&app, &prev);
        return Err(err);
    }
    if let Ok(mut prefs) = state.prefs.lock() {
        prefs.shortcut = shortcut;
    }
    persist_prefs(&app);
    Ok(())
}

#[tauri::command]
fn widget_set_autostart(
    app: AppHandle,
    window: WebviewWindow,
    enabled: bool,
) -> Result<(), String> {
    ensure_trusted_caller(&window)?;
    if enabled {
        app.autolaunch()
            .enable()
            .map_err(|e| format!("開啟開機自啟失敗：{e}"))?;
    } else {
        app.autolaunch()
            .disable()
            .map_err(|e| format!("關閉開機自啟失敗：{e}"))?;
    }
    Ok(())
}

#[tauri::command]
async fn widget_check_update(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<UpdateCheckDto, String> {
    ensure_trusted_caller(&window)?;
    let current_version = app.package_info().version.to_string();
    let updater = match app.updater() {
        Ok(u) => u,
        Err(e) => {
            return Ok(UpdateCheckDto {
                available: false,
                current_version,
                version: None,
                notes: None,
                release_url: RELEASE_PAGE_URL.to_string(),
                error: Some(format!("更新服務初始化失敗：{e}")),
            });
        }
    };
    match updater.check().await {
        Ok(Some(update)) => Ok(UpdateCheckDto {
            available: true,
            current_version,
            version: Some(update.version.clone()),
            notes: update.body.clone(),
            release_url: RELEASE_PAGE_URL.to_string(),
            error: None,
        }),
        Ok(None) => Ok(UpdateCheckDto {
            available: false,
            current_version,
            version: None,
            notes: None,
            release_url: RELEASE_PAGE_URL.to_string(),
            error: None,
        }),
        Err(e) => {
            let msg = e.to_string();
            let friendly = if msg.contains("404") || msg.contains("valid release JSON") {
                "雲端尚未發布新版本安裝檔，目前即為最新本機版本。".to_string()
            } else {
                format!("無法取得更新清單（{msg}）")
            };
            Ok(UpdateCheckDto {
                available: false,
                current_version,
                version: None,
                notes: None,
                release_url: RELEASE_PAGE_URL.to_string(),
                error: Some(friendly),
            })
        }
    }
}

#[tauri::command]
async fn widget_install_update(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    ensure_trusted_caller(&window)?;
    let updater = app
        .updater()
        .map_err(|e| format!("更新服務初始化失敗：{e}"))?;
    let Some(update) = updater
        .check()
        .await
        .map_err(|e| format!("重新確認新版失敗：{e}"))?
    else {
        return Err("目前已經是最新版本。".into());
    };
    update
        .download_and_install(|_chunk, _total| {}, || {})
        .await
        .map_err(|e| format!("下載或安裝更新失敗：{e}"))?;
    app.restart();
}

#[tauri::command]
fn widget_open_release_page(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    ensure_trusted_caller(&window)?;
    app.opener()
        .open_url(RELEASE_PAGE_URL, None::<&str>)
        .map_err(|e| format!("無法開啟瀏覽器：{e}"))
}

fn setup_tray(app: &AppHandle, shortcut: &str) -> Result<(), Box<dyn std::error::Error>> {
    let toggle_item =
        MenuItemBuilder::with_id("toggle", format!("顯示 / 隱藏（{shortcut}）")).build(app)?;
    let pet_item = MenuItemBuilder::with_id("mode_pet", "簡易模式").build(app)?;
    let mini_item = MenuItemBuilder::with_id("mode_mini", "迷你學習模式（50音／單字）").build(app)?;
    let full_item = MenuItemBuilder::with_id("mode_full", "展開完整網站").build(app)?;
    let snap_br_item = MenuItemBuilder::with_id("snap_br", "貼齊右下角").build(app)?;
    let pin_item = MenuItemBuilder::with_id("toggle_pin", "切換永遠置頂").build(app)?;
    let update_item = MenuItemBuilder::with_id("check_update", "檢查更新…").build(app)?;
    let quit_item = MenuItemBuilder::with_id("quit", "結束語言學習桌寵").build(app)?;

    let menu = MenuBuilder::new(app)
        .items(&[
            &toggle_item,
            &pet_item,
            &mini_item,
            &full_item,
            &snap_br_item,
            &pin_item,
            &update_item,
            &quit_item,
        ])
        .build()?;

    let icon = app
        .default_window_icon()
        .cloned()
        .ok_or("找不到應用程式圖示")?;

    TrayIconBuilder::with_id("main-tray")
        .icon(icon)
        .tooltip("語言學習桌寵（點一下顯示／隱藏）")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_visibility(tray.app_handle());
            }
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            let Some(window) = app.get_webview_window("main") else {
                if id == "quit" {
                    app.exit(0);
                }
                return;
            };
            match id {
                "toggle" => toggle_visibility(app),
                "mode_pet" => {
                    let _ = window.show();
                    let _ = apply_mode(app, &window, WidgetMode::Pet);
                    if let Ok(url) = window.url() {
                        if !url.path().ends_with("/widget") && !url.path().ends_with("/widget.html")
                        {
                            let _ = window.eval(&format!(
                                "window.location.href = '{}';",
                                REMOTE_WIDGET_URL
                            ));
                        } else {
                            emit_frontend_event(&window, r#"{"type":"mode","mode":"pet"}"#);
                        }
                    }
                }
                "mode_mini" => {
                    let _ = window.show();
                    let _ = apply_mode(app, &window, WidgetMode::Mini);
                    if let Ok(url) = window.url() {
                        if !url.path().ends_with("/widget") && !url.path().ends_with("/widget.html")
                        {
                            let _ = window.eval(&format!(
                                "window.location.href = '{}';",
                                REMOTE_WIDGET_URL
                            ));
                        } else {
                            emit_frontend_event(&window, r#"{"type":"mode","mode":"mini"}"#);
                        }
                    }
                }
                "mode_full" => {
                    let _ = window.show();
                    let _ = apply_mode(app, &window, WidgetMode::Full);
                    let _ = window.eval(&format!("window.location.href = '{}';", REMOTE_HOME_URL));
                }
                "snap_br" => {
                    let _ = window.show();
                    let _ = snap_window_to_corner(&window, "br");
                }
                "toggle_pin" => {
                    let state = app.state::<ManagedState>();
                    let next = {
                        let mut guard = state.prefs.lock().unwrap();
                        guard.always_on_top = !guard.always_on_top;
                        guard.always_on_top
                    };
                    let _ = window.set_always_on_top(next);
                    persist_prefs(app);
                    emit_frontend_event(
                        &window,
                        &format!(r#"{{"type":"pin","enabled":{}}}"#, next),
                    );
                }
                "check_update" => {
                    let _ = window.show();
                    let _ = window.set_focus();
                    let _ = apply_mode(app, &window, WidgetMode::Mini);
                    emit_frontend_event(&window, r#"{"type":"open-update"}"#);
                }
                "quit" => {
                    app.exit(0);
                }
                _ => {}
            }
        })
        .build(app)?;

    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            widget_get_state,
            widget_set_mode,
            widget_snap_corner,
            widget_set_always_on_top,
            widget_hide,
            widget_start_drag,
            widget_start_resize,
            widget_set_shortcut,
            widget_set_autostart,
            widget_check_update,
            widget_install_update,
            widget_open_release_page,
            widget_open_auth_url,
        ])
        .setup(|app| {
            let data_dir = app
                .path()
                .app_local_data_dir()
                .unwrap_or_else(|_| PathBuf::from("."));
            let prefs_path = data_dir.join("widget-state.json");
            let initial_prefs = load_prefs(&prefs_path);
            let initial_mode = WidgetMode::from_str(&initial_prefs.mode);
            let shortcut_to_bind = initial_prefs.shortcut.clone();

            app.manage(ManagedState {
                prefs_path,
                prefs: Mutex::new(initial_prefs.clone()),
                current_mode: Mutex::new(initial_mode),
                last_move_save: Mutex::new(None),
                programmatic_resize: AtomicBool::new(true),
            });

            let config = app
                .config()
                .app
                .windows
                .iter()
                .find(|w| w.label == "main")
                .ok_or("缺少 main 視窗設定")?;

            let window = tauri::WebviewWindowBuilder::from_config(app, config)?
                .shadow(false)
                .initialization_script(BRIDGE_INIT_SCRIPT)
                .on_navigation(|url| allowed_widget_url(url))
                .on_new_window(|url, _| {
                    if url.scheme() == "https" && url.host_str() == Some("github.com") {
                        tauri::webview::NewWindowResponse::Deny
                    } else {
                        tauri::webview::NewWindowResponse::Deny
                    }
                })
                .build()?;

            clear_size_bounds(&window);
            apply_frameless_style(&window, initial_mode);
            let (w, h) = match initial_mode {
                WidgetMode::Pet => initial_prefs.pet_size(),
                WidgetMode::Full => initial_prefs.full_size(),
                WidgetMode::Mini => initial_mode.logical_size(),
            };
            let _ = window.set_size(LogicalSize::new(w, h));
            apply_size_bounds(&window, initial_mode);
            let _ = window.set_always_on_top(initial_prefs.always_on_top);

            // 還原上次位置或貼齊右下角（先比對多螢幕清單找到上次所在螢幕，避免被拉回主螢幕）
            if let (Some(saved_x), Some(saved_y)) = (initial_prefs.x, initial_prefs.y) {
                let target_monitor = window
                    .available_monitors()
                    .ok()
                    .and_then(|list| {
                        list.into_iter().find(|m| {
                            let wa = m.work_area();
                            saved_x >= wa.position.x - 40
                                && saved_x < wa.position.x + wa.size.width as i32
                                && saved_y >= wa.position.y - 40
                                && saved_y < wa.position.y + wa.size.height as i32
                        })
                    })
                    .or_else(|| {
                        window
                            .current_monitor()
                            .ok()
                            .flatten()
                            .or_else(|| window.primary_monitor().ok().flatten())
                    });
                if let (Some(monitor), Ok(sz)) = (target_monitor, window.outer_size()) {
                    let work = monitor.work_area();
                    let (cx, cy) = clamp_to_work_area(
                        saved_x,
                        saved_y,
                        work.position.x,
                        work.position.y,
                        work.size.width as i32,
                        work.size.height as i32,
                        sz.width as i32,
                        sz.height as i32,
                    );
                    let _ = window.set_position(PhysicalPosition::new(cx, cy));
                }
            } else {
                let _ = snap_window_to_corner(&window, "br");
            }
            app.state::<ManagedState>()
                .programmatic_resize
                .store(false, Ordering::SeqCst);

            let _ = register_shortcut(app.handle(), &shortcut_to_bind);
            setup_tray(app.handle(), &shortcut_to_bind)?;

            let app_for_event = app.handle().clone();
            let win_for_event = window.clone();
            window.on_window_event(move |event| match event {
                WindowEvent::Moved(pos) => {
                    let state = app_for_event.state::<ManagedState>();
                    let is_full = state
                        .current_mode
                        .lock()
                        .map(|m| *m == WidgetMode::Full)
                        .unwrap_or(false);
                    if !is_full {
                        if let Ok(mut prefs) = state.prefs.lock() {
                            prefs.x = Some(pos.x);
                            prefs.y = Some(pos.y);
                        }
                        let should_save = state
                            .last_move_save
                            .lock()
                            .map(|mut last| {
                                let now = Instant::now();
                                let ok = last
                                    .map(|t| now.duration_since(t) >= Duration::from_millis(350))
                                    .unwrap_or(true);
                                if ok {
                                    *last = Some(now);
                                }
                                ok
                            })
                            .unwrap_or(false);
                        if should_save {
                            persist_prefs(&app_for_event);
                        }
                    }
                }
                WindowEvent::Resized(size) => {
                    let state = app_for_event.state::<ManagedState>();
                    if state.programmatic_resize.load(Ordering::SeqCst)
                        || size.width == 0
                        || size.height == 0
                        || win_for_event.is_minimized().unwrap_or(false)
                        || !win_for_event.is_visible().unwrap_or(true)
                    {
                        return;
                    }
                    let mode = state
                        .current_mode
                        .lock()
                        .map(|m| *m)
                        .unwrap_or(WidgetMode::Mini);
                    if mode == WidgetMode::Mini {
                        let (mw, mh) = WidgetMode::Mini.logical_size();
                        let scale = win_for_event.scale_factor().unwrap_or(1.0);
                        let lw = (size.width as f64) / scale;
                        let lh = (size.height as f64) / scale;
                        if (lw - mw).abs() > 2.0 || (lh - mh).abs() > 2.0 {
                            state.programmatic_resize.store(true, Ordering::SeqCst);
                            clear_size_bounds(&win_for_event);
                            let _ = win_for_event.set_resizable(false);
                            let _ = win_for_event.set_maximizable(false);
                            let _ = win_for_event.set_size(LogicalSize::new(mw, mh));
                            apply_size_bounds(&win_for_event, WidgetMode::Mini);
                            state.programmatic_resize.store(false, Ordering::SeqCst);
                        }
                        return;
                    }
                    if mode == WidgetMode::Full && win_for_event.is_maximized().unwrap_or(false) {
                        return;
                    }
                    let scale = win_for_event.scale_factor().unwrap_or(1.0);
                    let lw = (size.width as f64) / scale;
                    let lh = (size.height as f64) / scale;
                    if let Ok(mut prefs) = state.prefs.lock() {
                        match mode {
                            WidgetMode::Pet => {
                                let (cw, ch) = clamp_pet_size(lw, lh);
                                prefs.pet_width = Some(cw);
                                prefs.pet_height = Some(ch);
                            }
                            WidgetMode::Full => {
                                let (cw, ch) = clamp_full_size(lw, lh);
                                prefs.full_width = Some(cw);
                                prefs.full_height = Some(ch);
                            }
                            WidgetMode::Mini => {}
                        }
                    }
                    let should_save = state
                        .last_move_save
                        .lock()
                        .map(|mut last| {
                            let now = Instant::now();
                            let ok = last
                                .map(|t| now.duration_since(t) >= Duration::from_millis(350))
                                .unwrap_or(true);
                            if ok {
                                *last = Some(now);
                            }
                            ok
                        })
                        .unwrap_or(false);
                    if should_save {
                        persist_prefs(&app_for_event);
                    }
                }
                WindowEvent::Focused(false) => {
                    let mode = app_for_event
                        .state::<ManagedState>()
                        .current_mode
                        .lock()
                        .map(|m| *m)
                        .unwrap_or(WidgetMode::Mini);
                    capture_current_resizable_size(&app_for_event, &win_for_event, mode);
                    persist_prefs(&app_for_event);
                }
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    let mode = app_for_event
                        .state::<ManagedState>()
                        .current_mode
                        .lock()
                        .map(|m| *m)
                        .unwrap_or(WidgetMode::Mini);
                    capture_current_resizable_size(&app_for_event, &win_for_event, mode);
                    persist_prefs(&app_for_event);
                    let _ = win_for_event.hide();
                }
                _ => {}
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("無法啟動語言學習桌寵");
}

#[cfg(test)]
mod acl_tests {
    use tauri::ipc::Origin;

    #[test]
    fn remote_workers_origin_is_allowed_all_widget_commands() {
        let mut ctx: tauri::Context<tauri::Wry> = tauri::generate_context!();
        let authority = ctx.runtime_authority_mut();
        let remote_ok = Origin::Remote {
            url: "https://lang-learn.lang-learn.workers.dev/ja/widget"
                .parse()
                .unwrap(),
        };
        let remote_root = Origin::Remote {
            url: "https://lang-learn.lang-learn.workers.dev/ja/"
                .parse()
                .unwrap(),
        };
        let remote_bad = Origin::Remote {
            url: "https://evil.example.com/ja/widget".parse().unwrap(),
        };

        for cmd in [
            "widget_get_state",
            "widget_set_mode",
            "widget_snap_corner",
            "widget_set_always_on_top",
            "widget_hide",
            "widget_start_drag",
            "widget_start_resize",
            "widget_set_shortcut",
            "widget_set_autostart",
            "widget_check_update",
            "widget_install_update",
            "widget_open_release_page",
            "widget_open_auth_url",
        ] {
            assert!(
                authority
                    .resolve_access(cmd, "main", "main", &Origin::Local)
                    .is_some(),
                "本機來源應允許呼叫 {cmd}"
            );
            assert!(
                authority
                    .resolve_access(cmd, "main", "main", &remote_ok)
                    .is_some(),
                "官方 Workers /ja/widget 應允許呼叫 {cmd}"
            );
            assert!(
                authority
                    .resolve_access(cmd, "main", "main", &remote_root)
                    .is_some(),
                "官方 Workers /ja/ 應允許呼叫 {cmd}"
            );
            assert!(
                authority
                    .resolve_access(cmd, "main", "main", &remote_bad)
                    .is_none(),
                "非白名單網域不可呼叫 {cmd}"
            );
        }

        assert!(
            "F13"
                .parse::<tauri_plugin_global_shortcut::Shortcut>()
                .is_ok(),
            "F13 應可被 Tauri GlobalShortcut 解析"
        );
        assert!(
            "F24"
                .parse::<tauri_plugin_global_shortcut::Shortcut>()
                .is_ok(),
            "F24 應可被 Tauri GlobalShortcut 解析"
        );
    }

    #[test]
    fn mini_mode_locks_size_bounds_to_prevent_drag_collapse() {
        let (mini_min, mini_max) = super::mode_size_bounds(super::WidgetMode::Mini);
        assert_eq!(mini_min, Some(tauri::LogicalSize::new(288.0, 366.0)));
        assert_eq!(mini_max, Some(tauri::LogicalSize::new(288.0, 366.0)));

        let (pet_min, pet_max) = super::mode_size_bounds(super::WidgetMode::Pet);
        assert_eq!(pet_min, Some(tauri::LogicalSize::new(96.0, 96.0)));
        assert_eq!(pet_max, Some(tauri::LogicalSize::new(640.0, 640.0)));

        let (full_min, full_max) = super::mode_size_bounds(super::WidgetMode::Full);
        assert_eq!(full_min, Some(tauri::LogicalSize::new(360.0, 480.0)));
        assert_eq!(full_max, None);
    }
}
