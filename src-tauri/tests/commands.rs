mod common;

use common::Campaign;
use memlet_lib::commands::campaign::AppState;
use memlet_lib::error::ErrorCode;

fn state(campaign: &Campaign) -> AppState {
    AppState::new(campaign.parent().join("app-data").join("settings.json"))
}

#[test]
fn camp_15_reopening_after_a_ui_reload_works_but_another_instance_is_refused() {
    let campaign = Campaign::copy();
    let app = state(&campaign);
    app.open_campaign(&campaign.path()).unwrap();
    app.open_campaign(&campaign.path()).unwrap();

    let other_instance = state(&campaign);
    assert_eq!(
        other_instance
            .open_campaign(&campaign.path())
            .err()
            .unwrap()
            .code,
        ErrorCode::AlreadyOpen
    );
}
