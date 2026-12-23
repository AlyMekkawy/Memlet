use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::entries::{self, EntrySummary};
use crate::error::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub enum SearchKind {
    Note,
    Theory,
    Session,
    Entity,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Piece {
    pub text: String,
    pub hit: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct SearchHit {
    pub entry: EntrySummary,
    pub title: Vec<Piece>,
    pub excerpt: Vec<Piece>,
}

const LIMIT: u32 = 50;
const START: char = '\u{2}';
const END: char = '\u{3}';

impl SearchKind {
    fn as_str(self) -> &'static str {
        match self {
            SearchKind::Note => "note",
            SearchKind::Theory => "theory",
            SearchKind::Session => "session",
            SearchKind::Entity => "entity",
        }
    }
}

fn terms(words: &str) -> String {
    words
        .split(|c: char| c.is_whitespace() || c.is_control())
        .filter(|word| word.contains(char::is_alphanumeric))
        .map(|word| format!("\"{}\"* ", word.replace('"', " ")))
        .collect()
}

fn pieces(marked: &str) -> Vec<Piece> {
    let mut pieces = Vec::new();
    let mut hit = false;
    for part in marked.split_inclusive([START, END]) {
        let text = part.trim_end_matches([START, END]);
        if !text.is_empty() {
            pieces.push(Piece {
                text: text.into(),
                hit,
            });
        }
        hit = part.ends_with(START);
    }
    pieces
}

pub fn query(
    db: &Connection,
    words: &str,
    kind: Option<SearchKind>,
) -> Result<Vec<SearchHit>, AppError> {
    let terms = terms(words);
    if terms.is_empty() {
        return Ok(Vec::new());
    }
    let mut query = db.prepare(
        "SELECT e.id, highlight(entry_search, 1, ?3, ?4), snippet(entry_search, 2, ?3, ?4, '…', 24)
         FROM entry_search CROSS JOIN entries e ON e.id = entry_search.entry_id
         WHERE entry_search MATCH ?1 AND rank MATCH 'bm25(0.0, 10.0, 1.0, 0.0)' AND e.deleted = 0
           AND ?2 IN ('', CASE WHEN EXISTS (SELECT 1 FROM entities n WHERE n.entry_id = e.id)
                          THEN 'entity' ELSE e.type END)
         ORDER BY rank LIMIT ?5",
    )?;
    let kind = kind.map_or("", SearchKind::as_str);
    let found: Vec<(String, String, String)> = query
        .query_map(
            (&terms, kind, START.to_string(), END.to_string(), LIMIT),
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?
        .collect::<Result<_, _>>()?;
    found
        .into_iter()
        .map(|(id, title, excerpt)| {
            Ok(SearchHit {
                entry: entries::get(db, &id)?,
                title: pieces(&title),
                excerpt: pieces(&excerpt),
            })
        })
        .collect()
}
