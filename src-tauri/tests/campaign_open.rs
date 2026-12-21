mod common;

use common::{Campaign, snapshot};

#[test]
fn data_01_opens_v3_campaign_with_foreign_keys_and_changes_nothing() {
    let campaign = Campaign::copy();
    let before = snapshot(&campaign.path());

    let db = memlet_lib::store::open(&campaign.path()).unwrap();
    let foreign_keys: i64 = db
        .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
        .unwrap();
    assert_eq!(foreign_keys, 1);
    drop(db);

    assert_eq!(snapshot(&campaign.path()), before);
}
