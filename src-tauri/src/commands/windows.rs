use std::thread::sleep;
use std::time::{Duration, Instant};

use tauri::{
    AppHandle, CloseRequestApi, Emitter, Manager, PhysicalPosition, PhysicalSize, State,
    WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window,
};

use super::campaign::{Answer, AppState};
use crate::error::{AppError, ErrorCode};
use crate::settings::{Settings, WindowPlace};

pub const MAIN: &str = "main";
const POPOUT: &str = "popout-";
const POPOUT_SIZE: (f64, f64) = (560.0, 680.0);

fn failed(message: &str, e: tauri::Error) -> AppError {
    AppError {
        detail: Some(e.to_string()),
        ..AppError::new(ErrorCode::Io, message)
    }
}

fn popouts(app: &AppHandle) -> Vec<WebviewWindow> {
    app.webview_windows()
        .into_values()
        .filter(|window| window.label().starts_with(POPOUT))
        .collect()
}

fn bring_forward(window: &WebviewWindow) {
    let _ = window.unminimize();
    let _ = window.set_focus();
}

#[tauri::command(async)]
pub fn popout_open(app: AppHandle, state: State<AppState>, id: String) -> Result<(), AppError> {
    let title = state.with_session(|s| s.get_entry(&id))?.entry.title;
    let label = format!("{POPOUT}{id}");
    if let Some(window) = app.get_webview_window(&label) {
        bring_forward(&window);
        return Ok(());
    }
    WebviewWindowBuilder::new(&app, label, WebviewUrl::default())
        .title(title)
        .inner_size(POPOUT_SIZE.0, POPOUT_SIZE.1)
        .always_on_top(true)
        .disable_drag_drop_handler()
        .browser_accelerator_keys(false)
        .build()
        .map(|_| ())
        .map_err(|e| failed("The entry could not be opened in its own window.", e))
}

#[tauri::command(async)]
pub fn popouts_close(app: AppHandle, state: State<AppState>) -> Result<(), AppError> {
    for window in popouts(&app) {
        if state.ask_to_close(window.label(), Instant::now())
            && window
                .emit_to(window.label(), "close-requested", ())
                .is_ok()
        {
            continue;
        }
        let _ = window.destroy();
    }
    loop {
        let open = popouts(&app);
        if open.is_empty() {
            return Ok(());
        }
        for window in &open {
            let message = match state.close_answer(window.label(), Instant::now()) {
                Some(Answer::Refused) => {
                    "An entry in its own window couldn't be saved, so nothing else was closed. The reason is in that window."
                }
                Some(Answer::Silent) => {
                    "An entry's own window isn't answering. Close again to close it without saving."
                }
                _ => continue,
            };
            bring_forward(window);
            return Err(AppError::new(ErrorCode::Io, message));
        }
        sleep(Duration::from_millis(20));
    }
}

#[tauri::command(async)]
pub fn entry_show(app: AppHandle, state: State<AppState>, id: String) -> Result<(), AppError> {
    let entry = state.with_session(|s| s.get_entry(&id))?.entry;
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.emit_to(MAIN, "show-entry", entry);
        bring_forward(&window);
    }
    Ok(())
}

#[tauri::command]
pub fn close_heard(window: Window, state: State<AppState>) {
    if let Some(gate) = state.closing().get_mut(window.label()) {
        gate.heard();
    }
}

#[tauri::command]
pub fn close_refused(window: Window, state: State<AppState>) {
    if let Some(gate) = state.closing().get_mut(window.label()) {
        gate.refuse();
    }
}

#[tauri::command]
pub fn close_ack(app: AppHandle, window: Window) -> Result<(), AppError> {
    if window.label() == MAIN {
        for popout in popouts(&app) {
            let _ = popout.destroy();
        }
    }
    window
        .destroy()
        .map_err(|e| failed("The window could not be closed.", e))
}

pub fn close_after_saving(window: &Window, api: &CloseRequestApi) {
    let Some(state) = window.try_state::<AppState>() else {
        return;
    };
    if state.has_campaign()
        && state.ask_to_close(window.label(), Instant::now())
        && window
            .emit_to(window.label(), "close-requested", ())
            .is_ok()
    {
        api.prevent_close();
    }
}

pub fn closed(window: &Window) {
    if let Some(state) = window.try_state::<AppState>() {
        state.closing().remove(window.label());
    }
    if window.label() == MAIN {
        for popout in popouts(window.app_handle()) {
            let _ = popout.close();
        }
    }
}

pub fn show_main(app: &AppHandle) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window(MAIN) else {
        return Ok(());
    };
    let screens: Vec<_> = window
        .available_monitors()?
        .iter()
        .map(|m| {
            let (at, size) = (m.position(), m.size());
            (at.x, at.y, size.width, size.height)
        })
        .collect();
    let kept = Settings::load(&app.state::<AppState>().settings_file)
        .ok()
        .and_then(|settings| settings.window)
        .filter(|place| place.is_on(&screens));
    if let Some(place) = kept {
        window.set_position(PhysicalPosition::new(place.x, place.y))?;
        window.set_size(PhysicalSize::new(place.width, place.height))?;
        if place.maximized {
            window.maximize()?;
        }
    }
    window.show()
}

pub fn remember_place(window: &Window) {
    if window.label() != MAIN || window.is_minimized().unwrap_or(true) {
        return;
    }
    let (Ok(at), Ok(size), Ok(maximized)) = (
        window.outer_position(),
        window.inner_size(),
        window.is_maximized(),
    ) else {
        return;
    };
    let file = &window.state::<AppState>().settings_file;
    let Ok(mut settings) = Settings::load(file) else {
        return;
    };
    let place = WindowPlace {
        x: at.x,
        y: at.y,
        width: size.width,
        height: size.height,
        maximized,
    }
    .or_kept(settings.window);
    if settings.window != Some(place) {
        settings.window = Some(place);
        let _ = settings.save(file);
    }
}
