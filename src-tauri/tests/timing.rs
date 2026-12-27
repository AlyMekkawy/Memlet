mod common;

use std::fs;
use std::path::PathBuf;

use common::{Campaign, png, snapshot};
use memlet_lib::campaign::timing::Timing;
use memlet_lib::campaign::{Session, open};
use memlet_lib::error::ErrorCode;

const JOB: &str = "-job_2026-12-24T20-00-00.000Z.transcript";

fn transcript(campaign: &Campaign, session: &Session, timing: Option<&str>) -> String {
    let id = format!("{}{JOB}", session.list_entries().unwrap()[0].id);
    let entries = campaign.path().join("entries");
    fs::write(entries.join(format!("{id}.md")), "[0:00:01] **Me:** Hi.\n").unwrap();
    if let Some(timing) = timing {
        fs::write(entries.join(format!("{id}.json")), timing).unwrap();
    }
    id
}

fn picture(campaign: &Campaign, name: &str) -> PathBuf {
    let path = campaign.parent().join(name);
    fs::write(&path, png(name)).unwrap();
    path
}

fn faces(all: &[(&str, &str)]) -> std::collections::BTreeMap<String, String> {
    let pair = |(name, face): &(&str, &str)| (name.to_string(), face.to_string());
    all.iter().map(pair).collect()
}

#[test]
fn trn_22_an_older_transcript_or_a_broken_file_has_no_times() {
    let campaign = Campaign::copy();
    let session = open(&campaign.path()).unwrap();
    let id = transcript(&campaign, &session, None);
    assert_eq!(session.timing(&id).unwrap(), Timing::default());
    transcript(&campaign, &session, Some("{\"lines\": [{"));
    assert_eq!(session.timing(&id).unwrap(), Timing::default());
    for wrong in ["../../settings", &id.replace("transcript", "notes")] {
        assert_eq!(session.timing(wrong).unwrap_err().code, ErrorCode::NotFound);
    }
}

#[test]
fn trn_24_avatars_are_kept_for_one_transcript_and_the_times_stay() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let saved = r#"{"recording":"a.mkv","size":5,"seconds":9.5,"lines":[{"start":1.0,"end":2.0,"mic":true}]}"#;
    let id = transcript(&campaign, &session, Some(saved));
    let own = session
        .add_avatars(&[picture(&campaign, "noor.png")])
        .unwrap();
    let chosen = faces(&[("Me", "3"), ("Noor", &own.added[0])]);
    let text = snapshot(&campaign.path().join("entries"));
    session.set_faces(&id, chosen.clone()).unwrap();
    assert!(session.take_images_changed());
    let now = session.timing(&id).unwrap();
    assert_eq!(now.faces, chosen);
    assert_eq!(
        (now.recording.as_deref(), now.seconds),
        (Some("a.mkv"), 9.5)
    );
    assert_eq!(now.lines.len(), 1);
    let after = snapshot(&campaign.path().join("entries"));
    let changed: Vec<_> = after.iter().filter(|(f, t)| text[*f] != **t).collect();
    assert_eq!(changed.len(), 1);

    for wrong in ["0", "11", "../x", "no-such-picture"] {
        let refused = session.set_faces(&id, faces(&[("Me", wrong)]));
        assert_eq!(refused.unwrap_err().code, ErrorCode::Validation, "{wrong}");
    }
    assert_eq!(session.timing(&id).unwrap().faces, chosen);
    let gone = id.replace("2026", "2020");
    assert!(session.set_faces(&gone, chosen).is_err());
}

#[test]
fn trn_24_own_avatars_persist_and_the_same_picture_is_kept_once() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    assert!(session.list_avatars().unwrap().is_empty());
    let text = campaign.parent().join("notes.txt");
    fs::write(&text, "words").unwrap();
    let paths = [
        picture(&campaign, "a.png"),
        picture(&campaign, "b.png"),
        text,
    ];
    let made = session.add_avatars(&paths).unwrap();
    assert_eq!((made.added.len(), made.refused.len()), (2, 1));
    let again = session.add_avatars(&paths[..1]).unwrap();
    assert_eq!(again.added, made.added[..1]);
    drop(session);

    let session = open(&campaign.path()).unwrap();
    assert_eq!(session.list_avatars().unwrap(), made.added);
    let file = session.image_file(&made.added[0]).unwrap().unwrap();
    assert_eq!(fs::read(file).unwrap(), png("a.png"));
}

#[test]
fn trn_24_an_own_avatar_can_be_removed_and_its_speaker_gets_a_drawing_again() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let id = transcript(&campaign, &session, None);
    let paths = [picture(&campaign, "a.png"), picture(&campaign, "b.png")];
    let made = session.add_avatars(&paths).unwrap().added;
    let chosen = faces(&[("Me", "3"), ("Noor", &made[0]), ("Dana", &made[1])]);
    session.set_faces(&id, chosen.clone()).unwrap();
    let entry = session.list_entries().unwrap()[1].id.clone();
    session.add_portraits(&entry, &paths[..1]).unwrap();
    assert_eq!(
        session.list_portraits().unwrap().last().unwrap().id,
        made[0]
    );
    session.take_images_changed();

    session.remove_avatar(&made[0]).unwrap();
    assert!(session.take_images_changed());
    assert_eq!(session.list_avatars().unwrap(), made[1..]);
    let left = faces(&[("Me", "3"), ("Dana", &made[1])]);
    assert_eq!(session.timing(&id).unwrap().faces, left);
    let refused = session.set_faces(&id, chosen.clone()).unwrap_err();
    assert_eq!(refused.code, ErrorCode::Validation);
    let file = session.image_file(&made[0]).unwrap().unwrap();
    assert_eq!(fs::read(file).unwrap(), png("a.png"));
    let portrait = session.list_portraits().unwrap().last().unwrap().id.clone();
    assert_eq!(portrait, made[0]);
    for wrong in [made[0].as_str(), "3", "no-such-picture"] {
        let refused = session.remove_avatar(wrong).unwrap_err().code;
        assert_eq!(refused, ErrorCode::NotFound, "{wrong}");
    }

    let again = session.add_avatars(&paths[..1]).unwrap().added;
    assert_eq!(again, made[..1]);
    assert_eq!(session.timing(&id).unwrap().faces, chosen);
}
