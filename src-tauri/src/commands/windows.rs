use std::time::Instant;

use tauri::{
    AppHandle, CloseRequestApi, Config, Emitter, Manager, Monitor, PhysicalPosition, PhysicalSize,
    State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window,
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

pub fn browser_args(config: &Config) -> &str {
    let mut windows = config.app.windows.iter();
    let main = windows.find(|window| window.label == MAIN);
    main.and_then(|window| window.additional_browser_args.as_deref())
        .unwrap_or_default()
}

#[tauri::command(async)]
pub fn popout_open(app: AppHandle, state: State<AppState>, id: String) -> Result<(), AppError> {
    let title = state.changing(&app, |s| s.get_entry(&id))?.entry.title;
    let label = format!("{POPOUT}{id}");
    state.one_at_a_time(|| {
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
            .additional_browser_args(browser_args(app.config()))
            .build()
            .map(|_| ())
            .map_err(|e| {
                failed(
                    "The entry couldn't be opened in its own window. Try again, or restart Memlet.",
                    e,
                )
            })
    })
}

#[tauri::command(async)]
pub fn popouts_close(app: AppHandle, state: State<AppState>) -> Result<(), AppError> {
    let closed = state.close_all(
        || {
            let open = popouts(&app).into_iter();
            open.map(|window| (window.label().to_string(), window))
                .collect()
        },
        |window| {
            window
                .emit_to(window.label(), "close-requested", ())
                .is_ok()
        },
        |window| {
            let _ = window.destroy();
        },
    );
    closed.map_err(|(window, answer)| {
        bring_forward(&window);
        let message = match answer {
            Answer::Refused => {
                "An entry in its own window couldn't be saved, so nothing else was closed. The reason is in that window."
            }
            _ => "An entry's own window isn't answering. Try again to close it without saving.",
        };
        AppError::new(ErrorCode::Io, message)
    })
}

#[tauri::command(async)]
pub fn entry_show(app: AppHandle, state: State<AppState>, id: String) -> Result<(), AppError> {
    let entry = state.changing(&app, |s| s.get_entry(&id))?.entry;
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.emit_to(MAIN, "show-entry", entry);
        bring_forward(&window);
    }
    Ok(())
}

#[tauri::command]
pub fn page_show(app: AppHandle, page: String) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.emit_to(MAIN, "show-page", page);
        bring_forward(&window);
    }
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
        .map_err(|e| failed("The window couldn't be closed. Try closing it again.", e))
}

pub fn close_after_saving(window: &Window, api: &CloseRequestApi) {
    let Some(state) = window.try_state::<AppState>() else {
        return;
    };
    if (state.has_campaign() || state.ai.is_working())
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
    let screens: Vec<_> = window.available_monitors()?.iter().map(area).collect();
    let kept = Settings::load(&app.state::<AppState>().settings_file)
        .ok()
        .and_then(|settings| settings.window)
        .filter(|place| place.is_on(&screens));
    if let Some(place) = kept {
        window.set_position(PhysicalPosition::new(place.x, place.y))?;
        window.set_size(PhysicalSize::new(place.width, place.height))?;
        app.state::<AppState>().normal().saw(WindowPlace {
            maximized: false,
            ..place
        });
        if place.maximized {
            window.maximize()?;
        }
    }
    window.show()
}

fn area(screen: &Monitor) -> (i32, i32, u32, u32) {
    let (at, size) = (screen.position(), screen.size());
    (at.x, at.y, size.width, size.height)
}

fn place_of(window: &Window) -> Option<WindowPlace> {
    if window.label() != MAIN || window.is_minimized().unwrap_or(true) {
        return None;
    }
    let (at, size) = (window.outer_position().ok()?, window.inner_size().ok()?);
    Some(WindowPlace {
        x: at.x,
        y: at.y,
        width: size.width,
        height: size.height,
        maximized: window.is_maximized().ok()?,
    })
}

pub fn follow_place(window: &Window) {
    if let (Some(state), Some(place)) = (window.try_state::<AppState>(), place_of(window)) {
        state.normal().saw(place);
    }
}

pub fn remember_place(window: &Window) {
    let Some(place) = place_of(window) else {
        return;
    };
    let state = window.state::<AppState>();
    let file = &state.settings_file;
    let Ok(mut settings) = Settings::load(file) else {
        return;
    };
    let screen = window.current_monitor().ok().flatten();
    let place = state.normal().to_keep(place, screen.as_ref().map(area));
    if settings.window != Some(place) {
        settings.window = Some(place);
        let _ = settings.save(file);
    }
}
