use tauri::State;

use super::campaign::AppState;
use crate::error::AppError;
use crate::store::search::{self, SearchHit, SearchKind};

#[tauri::command(async)]
pub fn search_query(
    state: State<AppState>,
    words: String,
    kind: Option<SearchKind>,
) -> Result<Vec<SearchHit>, AppError> {
    state.with_session(|s| search::query(&s.db, &words, kind))
}
