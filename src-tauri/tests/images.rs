mod common;

use std::fs;
use std::process::Command;

use common::{Campaign, png};
use memlet_lib::commands::campaign::AppState;
use memlet_lib::commands::images::serve;

fn opened(campaign: &Campaign) -> AppState {
    let state = AppState::new(campaign.parent().join("settings.json"));
    state.open_campaign(&campaign.path()).unwrap();
    state
}

fn asset(state: &AppState, id: &str, path: &str) {
    state
        .with_session(|s| {
            s.db.execute(
                "INSERT INTO assets (id, relative_path, mime, origin) VALUES (?1, ?2, 'text/html', 'uploaded')",
                [id, path],
            )?;
            Ok(())
        })
        .unwrap();
}

#[test]
fn port_01_a_picture_of_the_open_campaign_is_served_with_its_own_type() {
    let campaign = Campaign::copy();
    let state = opened(&campaign);
    fs::write(campaign.path().join("assets/maps/a.jpg"), png("a")).unwrap();
    asset(&state, "a", "assets/maps/a.jpg");

    let found = serve(&state, "a");
    assert_eq!(found.status(), 200);
    assert_eq!(found.headers()["Content-Type"], "image/png");
    assert_eq!(found.headers()["X-Content-Type-Options"], "nosniff");
    assert_eq!(*found.body(), png("a"));
}

#[test]
fn port_01_nothing_outside_the_picture_folders_is_ever_served() {
    let campaign = Campaign::copy();
    let state = opened(&campaign);
    let outside = campaign.parent().join("secret.png");
    fs::write(&outside, png("secret")).unwrap();
    fs::write(campaign.path().join("entries/x.png"), png("x")).unwrap();
    fs::write(campaign.path().join("assets/page.png"), "<script>").unwrap();
    let elsewhere = campaign.parent().join("elsewhere");
    fs::create_dir(&elsewhere).unwrap();
    fs::write(elsewhere.join("in.png"), png("in")).unwrap();
    let link = campaign.path().join("assets").join("link");
    let made = Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .args([&link, &elsewhere])
        .output()
        .unwrap();
    assert!(made.status.success() && link.join("in.png").exists());

    let bad = [
        "../secret.png".to_string(),
        "assets/../../secret.png".into(),
        "assets\\..\\..\\secret.png".into(),
        "assets/../entries/x.png".into(),
        outside.to_string_lossy().into_owned(),
        "/secret.png".into(),
        "entries/x.png".into(),
        "assets/link/in.png".into(),
        "assets/page.png".into(),
        "assets/gone.png".into(),
        "assets".into(),
        "".into(),
    ];
    for (n, path) in bad.iter().enumerate() {
        let id = format!("bad{n}");
        asset(&state, &id, path);
        let refused = serve(&state, &id);
        assert_eq!((refused.status().as_u16(), path), (404, path));
        assert!(refused.body().is_empty());
    }
    for id in ["", "nobody", "../secret.png", "bad0/../a"] {
        assert_eq!(serve(&state, id).status(), 404);
    }
}

#[test]
fn port_01_no_open_campaign_serves_nothing() {
    let campaign = Campaign::copy();
    let state = AppState::new(campaign.parent().join("settings.json"));
    assert_eq!(serve(&state, "a").status(), 404);
}
