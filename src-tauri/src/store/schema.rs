pub const SCHEMA: &str = r#"CREATE TABLE campaigns (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE entries (id TEXT PRIMARY KEY, title TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('note','theory','session')), deleted INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE theories (entry_id TEXT PRIMARY KEY REFERENCES entries(id), status TEXT NOT NULL DEFAULT 'open');
CREATE TABLE session_reflections (entry_id TEXT PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE, mood INTEGER CHECK(mood IS NULL OR mood BETWEEN 0 AND 5), rating INTEGER CHECK(rating IS NULL OR rating BETWEEN 0 AND 5), standout TEXT NOT NULL DEFAULT '', next_time TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL);
CREATE TABLE entity_types (key TEXT PRIMARY KEY, name TEXT NOT NULL, built_in INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE entities (id TEXT PRIMARY KEY, display_name TEXT NOT NULL, lookup_key TEXT NOT NULL UNIQUE, type_key TEXT NOT NULL REFERENCES entity_types(key), visual_description TEXT NOT NULL DEFAULT '', entry_id TEXT NOT NULL UNIQUE REFERENCES entries(id), deleted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE assets (id TEXT PRIMARY KEY, relative_path TEXT NOT NULL UNIQUE, mime TEXT NOT NULL, origin TEXT NOT NULL);
CREATE TABLE portraits (asset_id TEXT PRIMARY KEY REFERENCES assets(id), owner_kind TEXT NOT NULL CHECK(owner_kind IN ('entry','entity')), owner_id TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, is_primary INTEGER NOT NULL DEFAULT 0);
CREATE UNIQUE INDEX one_primary_portrait ON portraits(owner_kind, owner_id) WHERE is_primary = 1;
CREATE TABLE entry_references (source_entry_id TEXT NOT NULL REFERENCES entries(id), position INTEGER NOT NULL, raw TEXT NOT NULL, normalized_key TEXT NOT NULL, target_entity_id TEXT REFERENCES entities(id), PRIMARY KEY(source_entry_id, position));
CREATE INDEX references_target ON entry_references(target_entity_id);
CREATE TABLE maps (id TEXT PRIMARY KEY, name TEXT NOT NULL, image_asset_id TEXT NOT NULL REFERENCES assets(id), overlay_path TEXT, created_at TEXT NOT NULL);
CREATE VIRTUAL TABLE entry_search USING fts5(entry_id UNINDEXED, title, body, type UNINDEXED);
CREATE TABLE "sessions" (
          entry_id TEXT PRIMARY KEY REFERENCES entries(id),
          session_number INTEGER CHECK(session_number IS NULL OR session_number >= 0),
          session_date TEXT
        );
INSERT INTO entity_types (key, name, built_in) VALUES ('character', 'Character', 1), ('place', 'Place', 1), ('item', 'Item', 1), ('faction', 'Faction', 1), ('other', 'Other', 1);
"#;
