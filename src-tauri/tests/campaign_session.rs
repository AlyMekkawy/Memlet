mod common;

use std::fs;

use common::{Campaign, snapshot};
use memlet_lib::campaign::open;

#[test]
fn camp_09_recreates_missing_subfolders_and_touches_no_file() {
    let campaign = Campaign::copy();
    let before = snapshot(&campaign.path());
    fs::remove_dir_all(campaign.path().join("assets")).unwrap();
    fs::remove_dir_all(campaign.path().join("map")).unwrap();

    let session = open(&campaign.path()).unwrap();
    drop(session);

    let mut after = snapshot(&campaign.path());
    after.remove(&std::path::PathBuf::from(".atreya.lock"));
    assert_eq!(after, before);
}
