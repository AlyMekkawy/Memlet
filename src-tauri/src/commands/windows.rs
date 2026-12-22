use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, Window};

use super::campaign::AppState;
use crate::settings::{Settings, WindowPlace};

pub const MAIN: &str = "main";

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
