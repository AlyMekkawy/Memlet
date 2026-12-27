use std::collections::HashMap;
use std::ops::Range;

use rusqlite::{Connection, OptionalExtension};

use super::entries;
use crate::error::AppError;

type Reference = (String, String, Option<String>);

pub fn search_rows(db: &Connection) -> Result<HashMap<String, i64>, AppError> {
    let mut query = db.prepare("SELECT entry_id, rowid FROM entry_search")?;
    let rows = query
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

pub fn reindex(db: &Connection, id: &str, text: &str) -> Result<bool, AppError> {
    let row = db
        .query_row(
            "SELECT rowid FROM entry_search WHERE entry_id = ?1",
            [id],
            |r| r.get(0),
        )
        .optional()?;
    reindex_row(db, id, text, row)
}

pub fn relabel(db: &Connection, id: &str) -> Result<(), AppError> {
    let entry = entries::get(db, id)?;
    db.execute(
        "UPDATE entry_search SET title = ?2, type = ?3 WHERE entry_id = ?1",
        (id, entry.title, entry.entry_type.as_str()),
    )?;
    Ok(())
}

pub fn reindex_row(
    db: &Connection,
    id: &str,
    text: &str,
    rowid: Option<i64>,
) -> Result<bool, AppError> {
    let entry = entries::get(db, id)?;
    let body = body(db, id, text)?;
    let row = (entry.title, body, entry.entry_type.as_str().to_string());
    let old = rowid
        .map(|rowid| {
            db.query_row(
                "SELECT title, body, type FROM entry_search WHERE rowid = ?1",
                [rowid],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
        })
        .transpose()?;
    if old.as_ref() != Some(&row) {
        if let Some(rowid) = rowid {
            db.execute("DELETE FROM entry_search WHERE rowid = ?1", [rowid])?;
        }
        db.execute(
            "INSERT INTO entry_search (entry_id, title, body, type) VALUES (?1, ?2, ?3, ?4)",
            (id, &row.0, &row.1, &row.2),
        )?;
    }

    let found = references(db, text)?;
    let mut query = db.prepare(
        "SELECT raw, normalized_key, target_entity_id FROM entry_references
         WHERE source_entry_id = ?1 ORDER BY position",
    )?;
    let known: Vec<Reference> = query
        .query_map([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<_, _>>()?;
    if known != found {
        db.execute(
            "DELETE FROM entry_references WHERE source_entry_id = ?1",
            [id],
        )?;
        for (position, (raw, key, target)) in found.iter().enumerate() {
            db.execute(
                "INSERT INTO entry_references
                 (source_entry_id, position, raw, normalized_key, target_entity_id)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                (id, position as i64, raw, key, target),
            )?;
        }
    }
    Ok(old.as_ref() != Some(&row) || known != found)
}

pub fn set_notes(db: &Connection, entry: &str, text: Option<&str>) -> Result<(), AppError> {
    db.execute("DELETE FROM temp.newest_notes WHERE entry_id = ?1", [entry])?;
    if let Some(text) = text {
        db.execute(
            "INSERT INTO temp.newest_notes (entry_id, text) VALUES (?1, ?2)",
            [entry, text],
        )?;
    }
    Ok(())
}

pub fn plain(text: &str) -> String {
    text.replace(['#', '*', '_', '`', '~', '=', '>', '[', ']'], " ")
}

pub fn bodies(db: &Connection) -> Result<Vec<String>, AppError> {
    let mut query = db.prepare("SELECT body FROM entry_search")?;
    let bodies = query.query_map([], |r| r.get(0))?;
    Ok(bodies.collect::<Result<_, _>>()?)
}

fn body(db: &Connection, id: &str, text: &str) -> Result<String, AppError> {
    let mut body = plain(text);
    let entity = db
        .query_row(
            "SELECT display_name, lookup_key, visual_description FROM entities WHERE entry_id = ?1",
            [id],
            |r| Ok([r.get(0)?, r.get(1)?, r.get(2)?]),
        )
        .optional()?;
    let reflection = entries::reflection(db, id)?;
    let notes: Option<String> = db
        .query_row(
            "SELECT text FROM temp.newest_notes WHERE entry_id = ?1",
            [id],
            |r| r.get(0),
        )
        .optional()?;
    let extras: [String; 4] = [
        reflection.standout,
        reflection.next_time,
        reflection.notes,
        plain(&notes.unwrap_or_default()),
    ];
    for extra in entity.into_iter().flatten().chain(extras) {
        if !extra.is_empty() {
            body.push('\n');
            body.push_str(&extra);
        }
    }
    Ok(body)
}

pub fn repair_search(db: &Connection) -> Result<(), AppError> {
    db.execute(
        "INSERT INTO entry_search (entry_search) VALUES ('rebuild')",
        [],
    )?;
    Ok(())
}

pub fn rebuild(
    db: &Connection,
    read: impl Fn(&str) -> Option<String>,
) -> Result<(usize, usize), AppError> {
    repair_search(db)?;
    let mut query = db.prepare("SELECT entry_id, body FROM entry_search")?;
    let mut bodies: HashMap<String, String> = query
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    db.execute("DELETE FROM entry_search", [])?;
    db.execute(
        "DELETE FROM entry_references WHERE source_entry_id NOT IN (SELECT id FROM entries)",
        [],
    )?;
    let (mut done, mut kept) = (0, 0);
    for entry in entries::list(db)? {
        let id = &entry.id;
        if let Some(text) = read(id) {
            reindex_row(db, id, &text, None)?;
            done += 1;
            continue;
        }
        let body = bodies.remove(id).map_or_else(|| body(db, id, ""), Ok)?;
        db.execute(
            "INSERT INTO entry_search (entry_id, title, body, type) VALUES (?1, ?2, ?3, ?4)",
            (id, &entry.title, body, entry.entry_type.as_str()),
        )?;
        let mut query =
            db.prepare("SELECT normalized_key FROM entry_references WHERE source_entry_id = ?1")?;
        let keys: Vec<String> = query
            .query_map([id], |r| r.get(0))?
            .collect::<Result<_, _>>()?;
        for key in keys {
            db.execute(
                "UPDATE entry_references SET target_entity_id = ?3
                 WHERE source_entry_id = ?1 AND normalized_key = ?2",
                (id, &key, resolve(db, &key)?),
            )?;
        }
        kept += 1;
    }
    Ok((done, kept))
}

pub fn links(text: &str) -> Vec<Range<usize>> {
    let mut found = Vec::new();
    let mut at = 0;
    while let Some(start) = text[at..].find("[[").map(|n| at + n) {
        let embed = text[at..start].ends_with('!');
        let from = start + 2;
        let to = text[from..]
            .find(['[', ']', '\n'])
            .map_or(text.len(), |n| from + n);
        if !embed && text[to..].starts_with("]]") && !text[from..to].trim().is_empty() {
            found.push(from..to);
            at = to + 2;
        } else {
            at = start + 1;
        }
    }
    found
}

fn references(db: &Connection, text: &str) -> Result<Vec<Reference>, AppError> {
    links(text)
        .into_iter()
        .map(|link| {
            let raw = &text[link];
            let key = raw.trim().to_lowercase();
            let target = resolve(db, &key)?;
            Ok((raw.to_string(), key, target))
        })
        .collect()
}

fn names(db: &Connection, entry: &str) -> Result<Vec<String>, AppError> {
    let found: Option<(String, String)> = db
        .query_row(
            "SELECT display_name, lookup_key FROM entities WHERE entry_id = ?1",
            [entry],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    Ok(found
        .into_iter()
        .flat_map(|(name, key)| [name.trim().to_lowercase(), key])
        .collect())
}

pub fn relink(
    db: &Connection,
    entry: &str,
    change: impl FnOnce() -> Result<(), AppError>,
) -> Result<(), AppError> {
    let mut keys = names(db, entry)?;
    change()?;
    keys.extend(names(db, entry)?);
    for key in keys {
        db.execute(
            "UPDATE entry_references SET target_entity_id = ?2
             WHERE normalized_key = ?1 AND target_entity_id IS NOT ?2",
            (&key, resolve(db, &key)?),
        )?;
    }
    Ok(())
}

pub fn resolve(db: &Connection, key: &str) -> Result<Option<String>, AppError> {
    let by_key = db
        .query_row(
            "SELECT id FROM entities WHERE deleted = 0 AND lookup_key = ?1",
            [key],
            |r| r.get(0),
        )
        .optional()?;
    if by_key.is_some() {
        return Ok(by_key);
    }
    let mut query = db.prepare("SELECT id, display_name FROM entities WHERE deleted = 0")?;
    let named: Vec<(String, String)> = query
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let mut matches = named
        .into_iter()
        .filter(|(_, name)| name.trim().to_lowercase() == key);
    Ok(match (matches.next(), matches.next()) {
        (Some((id, _)), None) => Some(id),
        _ => None,
    })
}
