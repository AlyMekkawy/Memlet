use rusqlite::Connection;

#[test]
fn fts5_available() {
    let db = Connection::open_in_memory().unwrap();
    db.execute_batch(
        "CREATE VIRTUAL TABLE t USING fts5(body); INSERT INTO t VALUES ('the dragon sleeps');",
    )
    .unwrap();
    let hits: i64 = db
        .query_row("SELECT count(*) FROM t WHERE t MATCH 'drag*'", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(hits, 1);
}
