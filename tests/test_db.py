import sqlite3

import pytest

from family_hub import db as fdb


class _CrashConn(sqlite3.Connection):
    """A connection that raises on the first execute() whose SQL contains
    ``crash_on`` — lets a test interrupt a migration deterministically to
    prove it rolls back whole instead of half-applying."""
    crash_on = None

    def execute(self, sql, *args):
        if self.crash_on and self.crash_on in sql:
            raise sqlite3.OperationalError(f"simulated crash on {self.crash_on}")
        return super().execute(sql, *args)


def _legacy_fk_db(path):
    """A DB whose completions table still FK-references chores(id) (the
    pre-frozen-history shape), with one person/chore/completion seeded."""
    c = sqlite3.connect(path, factory=_CrashConn)
    c.row_factory = sqlite3.Row
    c.executescript("""
        CREATE TABLE people(
          id INTEGER PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL,
          sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
        CREATE TABLE chores(
          id INTEGER PRIMARY KEY, title TEXT NOT NULL,
          icon TEXT NOT NULL DEFAULT '',
          schedule_kind TEXT NOT NULL CHECK(schedule_kind IN ('daily','days')),
          days_mask INTEGER NOT NULL DEFAULT 0,
          assign_kind TEXT NOT NULL CHECK(assign_kind IN ('fixed','rotation')),
          fixed_person_id INTEGER, rotation_order TEXT NOT NULL DEFAULT '[]',
          rotation_epoch TEXT NOT NULL,
          sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
        CREATE TABLE completions(
          chore_id INTEGER NOT NULL REFERENCES chores(id),
          date TEXT NOT NULL,
          person_id INTEGER NOT NULL REFERENCES people(id),
          done_at TEXT NOT NULL, PRIMARY KEY(chore_id, date));
    """)
    c.execute("INSERT INTO people(id, name, color) VALUES(7, 'Ava', '#5BC9F0')")
    c.execute("""INSERT INTO chores(id, title, schedule_kind, assign_kind,
                 fixed_person_id, rotation_epoch)
                 VALUES(1, 'Trash', 'daily', 'fixed', 7, '2026-08-01')""")
    c.execute("""INSERT INTO completions VALUES(1, '2026-08-12', 7,
                 '2026-08-12T20:00:00+00:00')""")
    c.commit()
    return c


def test_schema_idempotent(conn):
    """Every app start runs ensure_schema on the live DB, so a second run
    must not raise AND must not lose or rewrite a single existing row."""
    pid = fdb.add_person(conn, "Ava", "#5BC9F0")
    cid = fdb.add_chore(conn, title="Trash", icon="", schedule_kind="daily",
                        days_mask=0, assign_kind="fixed", fixed_person_id=pid,
                        rotation_order=[], rotation_epoch="2026-08-01")
    fdb.set_completion(conn, cid, "2026-08-12", pid)
    fdb.add_todo(conn, "Fix gate latch", "now")
    fdb.kv_set(conn, "k", {"v": 1})
    fdb.replace_events(conn, [{"id": "e1", "calendar_id": "cal", "title": "Dentist",
                               "start_ts": "2026-08-12", "end_ts": "2026-08-13",
                               "all_day": 1}])

    def snapshot():
        return {t: [tuple(r) for r in conn.execute(f"SELECT * FROM {t} ORDER BY 1")]
                for t in ("people", "chores", "completions", "todos", "kv",
                          "events")}
    before = snapshot()
    fdb.ensure_schema(conn)
    assert snapshot() == before
    assert all(before.values()), "every table was seeded"


def test_person_crud(conn):
    pid = fdb.add_person(conn, "Ava", "#5BC9F0")
    people = fdb.list_people(conn)
    assert [p["name"] for p in people] == ["Ava"]
    fdb.update_person(conn, pid, name="Ben", color="#8AE0AD", sort=2)
    p = fdb.list_people(conn)[0]
    assert (p["name"], p["color"], p["sort"]) == ("Ben", "#8AE0AD", 2)
    fdb.update_person(conn, pid, active=0)
    assert fdb.list_people(conn) == []            # default: active only
    assert len(fdb.list_people(conn, include_inactive=True)) == 1


def test_delete_person_is_history_safe_and_cleans_assignments(conn):
    """Hard delete removes the person + their completions and strips them from
    every chore's assignment, but leaves the frozen occurrence_log intact."""
    keep = fdb.add_person(conn, "Sam", "#5BC9F0")
    gone = fdb.add_person(conn, "Alex", "#8AE0AD")
    # a rotation chore including both, and a chore fixed to the doomed person
    rot = fdb.add_chore(conn, title="Dishes", icon="", schedule_kind="daily",
                        days_mask=0, assign_kind="rotation",
                        fixed_person_id=None, rotation_order=[keep, gone, keep],
                        rotation_epoch="2026-08-01")
    fixed = fdb.add_chore(conn, title="Trash", icon="", schedule_kind="daily",
                          days_mask=0, assign_kind="fixed", fixed_person_id=gone,
                          rotation_order=[], rotation_epoch="2026-08-01")
    fdb.set_completion(conn, rot, "2026-08-10", gone)
    fdb.replace_day_log(conn, "2026-08-10", [
        {"chore_id": rot, "person_id": gone, "title": "Dishes", "icon": "",
         "rot": 1}])

    assert fdb.delete_person(conn, gone) is True
    # the person and their completions are gone; the other person survives
    assert [p["id"] for p in fdb.list_people(conn, include_inactive=True)] == [keep]
    assert fdb.completions_between(conn, "2026-08-10", "2026-08-10") == []
    # rotation stripped of the deleted id (keep's slots preserved), fixed nulled
    chores = {c["id"]: c for c in fdb.list_chores(conn)}
    assert chores[rot]["rotation_order"] == [keep, keep]
    assert chores[fixed]["fixed_person_id"] is None
    # frozen history row is left intact (it just won't render without the person)
    assert fdb.day_log(conn, "2026-08-10")[0]["person_id"] == gone
    # deleting an unknown person is a no-op returning False
    assert fdb.delete_person(conn, 9999) is False


def test_chore_crud_and_shapes(conn):
    pid = fdb.add_person(conn, "Ava", "#5BC9F0")
    cid = fdb.add_chore(conn, title="Dishes", icon="🍽️", schedule_kind="daily",
                        days_mask=0, assign_kind="fixed", fixed_person_id=pid,
                        rotation_order=[], rotation_epoch="2026-08-12")
    ch = fdb.list_chores(conn)[0]
    assert ch["title"] == "Dishes" and ch["rotation_order"] == []
    fdb.update_chore(conn, cid, schedule_kind="days", days_mask=0b0010101)
    assert fdb.list_chores(conn)[0]["days_mask"] == 0b0010101


def test_completion_toggle(conn):
    pid = fdb.add_person(conn, "Ava", "#5BC9F0")
    cid = fdb.add_chore(conn, title="Trash", icon="", schedule_kind="daily",
                        days_mask=0, assign_kind="fixed", fixed_person_id=pid,
                        rotation_order=[], rotation_epoch="2026-08-12")
    fdb.set_completion(conn, cid, "2026-08-12", pid)
    fdb.set_completion(conn, cid, "2026-08-12", pid)   # idempotent upsert
    assert fdb.completions_between(conn, "2026-08-12", "2026-08-12") \
        == [{"chore_id": cid, "date": "2026-08-12", "person_id": pid}]
    fdb.clear_completion(conn, cid, "2026-08-12")
    assert fdb.completions_between(conn, "2026-08-12", "2026-08-12") == []


def test_events_replace_window(conn):
    fdb.replace_events(conn, [
        {"id": "e1", "calendar_id": "cal", "title": "Dentist",
         "start_ts": "2026-08-13T10:00:00-07:00", "end_ts": "2026-08-13T11:00:00-07:00",
         "all_day": 0}])
    assert fdb.list_events(conn)[0]["title"] == "Dentist"
    fdb.replace_events(conn, [])                      # full-window replace
    assert fdb.list_events(conn) == []


def test_events_carry_detail_fields(conn):
    fdb.replace_events(conn, [
        {"id": "e1", "calendar_id": "cal", "title": "Dentist",
         "start_ts": "2026-08-13T10:00:00-07:00", "end_ts": "2026-08-13T11:00:00-07:00",
         "all_day": 0, "location": "123 Main St", "description": "bring card",
         "color_id": "11"}])
    row = fdb.list_events(conn)[0]
    assert (row["location"], row["description"], row["color_id"]) == \
        ("123 Main St", "bring card", "11")
    # absent fields default cleanly (old-shape callers never crash)
    fdb.replace_events(conn, [{"id": "e2", "calendar_id": "cal", "title": "X",
                               "start_ts": "2026-08-14", "end_ts": "2026-08-15",
                               "all_day": 1}])
    row = fdb.list_events(conn)[0]
    assert (row["location"], row["description"], row["color_id"]) == ("", "", None)


def test_schema_migrates_pre_detail_events_table(tmp_path):
    """A DB created before the detail columns gains them on ensure_schema —
    the box's live hub.db upgrades in place, no data loss."""
    c = fdb.connect(str(tmp_path / "old.db"))
    c.execute("""CREATE TABLE events(
        id TEXT PRIMARY KEY, calendar_id TEXT NOT NULL, title TEXT NOT NULL,
        start_ts TEXT NOT NULL, end_ts TEXT NOT NULL, all_day INTEGER NOT NULL,
        updated TEXT)""")
    c.execute("INSERT INTO events VALUES('e1','cal','Old','2026-08-01','2026-08-01',1,NULL)")
    c.commit()
    fdb.ensure_schema(c)
    row = fdb.list_events(c)[0]
    assert row["title"] == "Old" and row["location"] == "" and row["color_id"] is None
    c.close()


def test_events_same_id_on_two_calendars_coexist(conn):
    """Regression for issue #30: Google reuses one event's id across every
    calendar it appears on, so 'Dentist' on both parents' calendars arrives as
    two rows with the SAME id. The composite PK (calendar_id, id) lets them
    coexist instead of aborting the whole sync on a duplicate-id INSERT."""
    fdb.replace_events(conn, [
        {"id": "shared", "calendar_id": "mom", "title": "Dentist",
         "start_ts": "2026-08-20T10:00:00-07:00",
         "end_ts": "2026-08-20T11:00:00-07:00", "all_day": 0},
        {"id": "shared", "calendar_id": "dad", "title": "Dentist",
         "start_ts": "2026-08-20T10:00:00-07:00",
         "end_ts": "2026-08-20T11:00:00-07:00", "all_day": 0}])
    rows = fdb.list_events(conn)
    assert len(rows) == 2 and {r["calendar_id"] for r in rows} == {"mom", "dad"}
    # a same-(calendar_id, id) duplicate within one batch replaces, never crashes
    fdb.replace_events(conn, [
        {"id": "dup", "calendar_id": "mom", "title": "A",
         "start_ts": "2026-08-21", "end_ts": "2026-08-22", "all_day": 1},
        {"id": "dup", "calendar_id": "mom", "title": "B",
         "start_ts": "2026-08-21", "end_ts": "2026-08-22", "all_day": 1}])
    dup = [r for r in fdb.list_events(conn) if r["id"] == "dup"]
    assert len(dup) == 1 and dup[0]["title"] == "B"


def test_schema_migrates_single_id_pk_events_to_composite(tmp_path):
    """A DB whose events table still has the bare `id` PRIMARY KEY is rebuilt to
    PRIMARY KEY(calendar_id, id) on ensure_schema, preserving rows, so the
    cross-calendar duplicate that used to abort sync now stores cleanly."""
    c = fdb.connect(str(tmp_path / "old.db"))
    c.execute("""CREATE TABLE events(
        id TEXT PRIMARY KEY, calendar_id TEXT NOT NULL, title TEXT NOT NULL,
        start_ts TEXT NOT NULL, end_ts TEXT NOT NULL, all_day INTEGER NOT NULL,
        updated TEXT, location TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '', color_id TEXT)""")
    c.execute("INSERT INTO events(id, calendar_id, title, start_ts, end_ts, all_day) "
              "VALUES('e1','mom','Kept','2026-08-01','2026-08-01',1)")
    c.commit()
    fdb.ensure_schema(c)
    assert fdb.list_events(c)[0]["title"] == "Kept"            # row preserved
    fdb.replace_events(c, [
        {"id": "e1", "calendar_id": "mom", "title": "Kept",
         "start_ts": "2026-08-01", "end_ts": "2026-08-01", "all_day": 1},
        {"id": "e1", "calendar_id": "dad", "title": "Kept",
         "start_ts": "2026-08-01", "end_ts": "2026-08-01", "all_day": 1}])
    assert len(fdb.list_events(c)) == 2                        # composite PK active
    c.close()


def test_deleted_person_id_is_not_reused(conn):
    """Regression for issue #31: a deleted person's id must not be handed to the
    next person, or the newcomer inherits the deleted one's frozen history."""
    a = fdb.add_person(conn, "Ann", "#111111")
    assert fdb.delete_person(conn, a) is True
    b = fdb.add_person(conn, "Bea", "#222222")
    assert b > a


def test_deleted_chore_id_is_not_reused(conn):
    """Regression for issue #31: same guarantee for chores (occurrence_log keeps
    frozen rows keyed by chore id)."""
    mk = lambda t: fdb.add_chore(
        conn, title=t, icon="", schedule_kind="daily", days_mask=0,
        assign_kind="rotation", fixed_person_id=None, rotation_order=[],
        rotation_epoch="2026-08-01")
    a = mk("A")
    assert fdb.delete_chore(conn, a) is True
    assert mk("B") > a


def test_schema_adds_autoincrement_to_legacy_people(tmp_path):
    """A DB whose people table predates AUTOINCREMENT is rebuilt on ensure_schema
    with the id counter pinned to the max preserved id, so a later delete+add
    gets max+1 and never reuses the freed id (issue #31)."""
    c = fdb.connect(str(tmp_path / "old.db"))
    c.execute("""CREATE TABLE people(
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL,
        sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1)""")
    c.execute("INSERT INTO people(id, name, color) VALUES(5, 'Old', '#abcabc')")
    c.commit()
    fdb.ensure_schema(c)
    assert fdb.list_people(c, include_inactive=True)[0]["id"] == 5   # row preserved
    fdb.delete_person(c, 5)
    assert fdb.add_person(c, "New", "#defdef") == 6                  # max+1, not reused
    c.close()


def test_schema_adds_autoincrement_to_legacy_chores(tmp_path):
    """Same as the people migration, for chores: a pre-AUTOINCREMENT chores table
    is rebuilt with the id counter pinned, so a delete+add gets max+1 and never
    reuses the freed id (issue #31, the legacy-DB path for chores)."""
    c = fdb.connect(str(tmp_path / "old.db"))
    c.execute("""CREATE TABLE chores(
        id INTEGER PRIMARY KEY, title TEXT NOT NULL, icon TEXT NOT NULL DEFAULT '',
        schedule_kind TEXT NOT NULL CHECK(schedule_kind IN ('daily','days','once')),
        days_mask INTEGER NOT NULL DEFAULT 0,
        assign_kind TEXT NOT NULL CHECK(assign_kind IN ('fixed','rotation')),
        fixed_person_id INTEGER, rotation_order TEXT NOT NULL DEFAULT '[]',
        rotation_epoch TEXT NOT NULL,
        sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1)""")
    c.execute("INSERT INTO chores(id, title, schedule_kind, assign_kind, rotation_epoch) "
              "VALUES(5, 'Old', 'daily', 'rotation', '2026-08-01')")
    c.commit()
    fdb.ensure_schema(c)
    assert fdb.list_chores(c, include_inactive=True)[0]["id"] == 5   # row preserved
    fdb.delete_chore(c, 5)
    nid = fdb.add_chore(c, title="New", icon="", schedule_kind="daily", days_mask=0,
                        assign_kind="rotation", fixed_person_id=None,
                        rotation_order=[], rotation_epoch="2026-08-01")
    assert nid == 6                                                  # max+1, not reused
    c.close()


def test_kv(conn):
    assert fdb.kv_get(conn, "calendar_status") is None
    fdb.kv_set(conn, "calendar_status", {"ok": True})
    assert fdb.kv_get(conn, "calendar_status") == {"ok": True}


# --- todos ----------------------------------------------------------------

def test_todos_crud_roundtrip(conn):
    tid = fdb.add_todo(conn, "Fix gate latch", "now")
    rows = fdb.list_todos(conn)
    assert len(rows) == 1
    row = rows[0]
    assert row["id"] == tid
    assert row["title"] == "Fix gate latch"
    assert row["bucket"] == "now"
    assert row["created_at"]  # ISO string, set by add_todo
    assert row["done_at"] is None and row["done_date"] is None

    fdb.update_todo(conn, tid, title="Fix side gate latch", bucket="soon")
    row = fdb.list_todos(conn)[0]
    assert row["title"] == "Fix side gate latch"
    assert row["bucket"] == "soon"

    # allowlist: unknown fields are ignored, not written
    fdb.update_todo(conn, tid, nonsense=1)
    assert fdb.list_todos(conn)[0]["title"] == "Fix side gate latch"

    fdb.set_todo_done(conn, tid, "2026-08-14")
    row = fdb.list_todos(conn)[0]
    assert row["done_date"] == "2026-08-14"
    assert row["done_at"] is not None

    fdb.clear_todo_done(conn, tid)
    row = fdb.list_todos(conn)[0]
    assert row["done_at"] is None and row["done_date"] is None

    fdb.delete_todo(conn, tid)
    assert fdb.list_todos(conn) == []


def test_get_todo_reads_one_row(conn):
    tid = fdb.add_todo(conn, "Fix gate latch", "now")
    fdb.add_todo(conn, "Other", "soon")
    assert fdb.get_todo(conn, tid) == fdb.list_todos(conn)[0]
    assert fdb.get_todo(conn, 9999) is None


def test_checking_off_a_todo_prunes_long_finished_ones(conn):
    """The todos table used to grow forever: every finished item stayed.
    Only the last 30 days are restorable, so each check-off drops items
    finished more than TODO_DONE_KEEP_DAYS before it. Open items and items
    inside the window are never touched."""
    from family_hub import todos as tdlogic
    import inspect
    restore_days = inspect.signature(tdlogic.recent_done) \
        .parameters["days"].default
    assert fdb.TODO_DONE_KEEP_DAYS > restore_days   # never prune restorable

    old = fdb.add_todo(conn, "Old", "now")
    edge = fdb.add_todo(conn, "Edge", "now")
    open_old = fdb.add_todo(conn, "Still open", "later")
    fresh = fdb.add_todo(conn, "Fresh", "soon")
    # checked off in date order, so no earlier check-off prunes these yet
    fdb.set_todo_done(conn, old, "2026-06-01")
    fdb.set_todo_done(conn, edge, "2026-07-10")        # 60 days before 09-08
    fdb.set_todo_done(conn, fresh, "2026-07-30")
    assert {t["id"] for t in fdb.list_todos(conn)} == {old, edge, open_old,
                                                       fresh}
    now_done = fdb.add_todo(conn, "Now", "now")
    fdb.set_todo_done(conn, now_done, "2026-09-08")
    assert {t["id"] for t in fdb.list_todos(conn)} == {edge, open_old, fresh,
                                                       now_done}


def test_todos_list_order_is_created_then_id(conn):
    a = fdb.add_todo(conn, "first", "now")
    b = fdb.add_todo(conn, "second", "later")
    # rows with distinct created_at sort by created_at, not insertion order
    conn.execute("UPDATE todos SET created_at = '2026-01-01T00:00:00+00:00' WHERE id = ?", (b,))
    conn.commit()
    assert [r["id"] for r in fdb.list_todos(conn)] == [b, a]


def test_todos_list_order_ties_fall_back_to_id(conn):
    a = fdb.add_todo(conn, "first", "now")
    b = fdb.add_todo(conn, "second", "later")
    # equal created_at: order must fall back to id, not insertion order
    conn.execute(
        "UPDATE todos SET created_at = '2026-01-01T00:00:00+00:00' WHERE id IN (?, ?)",
        (a, b))
    conn.commit()
    assert [r["id"] for r in fdb.list_todos(conn)] == sorted([a, b])


def test_todos_table_created_on_pre_todos_db(conn):
    # ensure_schema must add the table to a DB created before this feature
    conn.execute("DROP TABLE todos")
    conn.commit()
    fdb.ensure_schema(conn)
    tid = fdb.add_todo(conn, "still works", "later")
    assert fdb.list_todos(conn)[0]["id"] == tid


def test_todos_bucket_check_constraint(conn):
    import sqlite3
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(
            "INSERT INTO todos(title, bucket, created_at) VALUES('x', 'someday', 'now')")


def test_todos_bucket_check_constraint_via_public_api(conn):
    # The CHECK constraint is defense-in-depth against a bad bucket string that
    # slips past application-level validation — verify it surfaces through the
    # public add_todo function itself, not just via raw SQL against the table.
    import sqlite3
    with pytest.raises(sqlite3.IntegrityError):
        fdb.add_todo(conn, "x", "someday")


# --- occurrence log (frozen chore history) --------------------------------

def _row(cid, pid, title="Dishes", icon="", rot=0, covering_for=None):
    return {"chore_id": cid, "person_id": pid, "title": title, "icon": icon,
            "rot": rot, "covering_for": covering_for}


def test_occurrence_log_replace_and_read(conn):
    fdb.replace_day_log(conn, "2026-08-14", [_row(1, 7), _row(2, 8, "Trash")])
    assert fdb.day_log(conn, "2026-08-14") == [
        {"date": "2026-08-14", **_row(1, 7), "cents": 0, "kind": "house", "earner": None,
         "earning": 1},
        {"date": "2026-08-14", **_row(2, 8, "Trash"), "cents": 0, "kind": "house",
         "earner": None, "earning": 1},
    ]
    # replace fully supersedes the day's rows
    fdb.replace_day_log(conn, "2026-08-14", [_row(3, 7, "Cat")])
    assert [r["chore_id"] for r in fdb.day_log(conn, "2026-08-14")] == [3]
    # an empty replace clears the day
    fdb.replace_day_log(conn, "2026-08-14", [])
    assert fdb.day_log(conn, "2026-08-14") == []


def test_occurrence_log_persists_covering_for(conn):
    """I9: a frozen row records WHICH away person it was standing in for, so a
    past day keeps its "covering for <name>" explanation after the away period
    ends (the away_periods row it used to be derived from may even be gone)."""
    fdb.replace_day_log(conn, "2026-08-14",
                        [_row(1, 8, covering_for=7), _row(2, 8, "Trash")])
    rows = fdb.day_log(conn, "2026-08-14")
    assert [r["covering_for"] for r in rows] == [7, None]
    assert [r["covering_for"] for r in
            fdb.logs_between(conn, "2026-08-14", "2026-08-14")] == [7, None]
    assert fdb.log_row(conn, 1, "2026-08-14")["covering_for"] == 7
    # the backfill path writes it too
    fdb.backfill_occurrence_log(
        conn, [("2026-08-13", [_row(1, 8, covering_for=7)])], "flag")
    assert fdb.day_log(conn, "2026-08-13")[0]["covering_for"] == 7


def test_covering_for_migration_is_idempotent_and_keeps_old_rows(tmp_path):
    """The covering_for column lands on an EXISTING db by plain additive ALTER:
    rows frozen before it stay exactly as they were (NULL = no covering info
    recorded, never rewritten), and a second boot is a no-op."""
    path = str(tmp_path / "old.db")
    c = fdb.connect(path)
    c.executescript("""
      CREATE TABLE occurrence_log(
        date TEXT NOT NULL, chore_id INTEGER NOT NULL, person_id INTEGER NOT NULL,
        title TEXT NOT NULL, icon TEXT NOT NULL DEFAULT '',
        rot INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(date, chore_id));
      INSERT INTO occurrence_log(date, chore_id, person_id, title)
        VALUES('2026-08-10', 1, 7, 'Dishes');""")
    c.commit()
    fdb.ensure_schema(c)
    assert fdb.day_log(c, "2026-08-10") == [
        {"date": "2026-08-10", "chore_id": 1, "person_id": 7, "title": "Dishes",
         "icon": "", "rot": 0, "covering_for": None, "cents": 0, "kind": "house",
         "earner": None, "earning": 1}]
    fdb.ensure_schema(c)                      # second boot: no-op, no crash
    fdb.replace_day_log(c, "2026-08-11", [_row(2, 8, covering_for=7)])
    assert fdb.day_log(c, "2026-08-11")[0]["covering_for"] == 7
    c.close()


def test_earns_money_migration_leaves_everyone_earning(tmp_path):
    """The per-person "Earns money" switch and the log's frozen ``earning``
    land on an EXISTING db by additive ALTER, defaulting to 1: after an
    upgrade every person still earns and every frozen row still pays, so
    nothing about an existing household changes. A second boot is a no-op."""
    path = str(tmp_path / "old.db")
    c = fdb.connect(path)
    c.executescript("""
      CREATE TABLE people(
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
        color TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0,
        active INTEGER NOT NULL DEFAULT 1, reminder_list_id TEXT);
      INSERT INTO people(name, color) VALUES('Ava', '#5BC9F0');
      INSERT INTO people(name, color, active) VALUES('Ben', '#F05B5B', 0);
      CREATE TABLE occurrence_log(
        date TEXT NOT NULL, chore_id INTEGER NOT NULL, person_id INTEGER NOT NULL,
        title TEXT NOT NULL, icon TEXT NOT NULL DEFAULT '',
        rot INTEGER NOT NULL DEFAULT 0, covering_for INTEGER,
        cents INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT 'house',
        earner INTEGER, PRIMARY KEY(date, chore_id));
      INSERT INTO occurrence_log(date, chore_id, person_id, title, cents, earner)
        VALUES('2026-11-20', 1, 1, 'Dishes', 30, 1);""")
    c.commit()
    fdb.ensure_schema(c)
    people = fdb.list_people(c, include_inactive=True)
    assert [(p["name"], p["earns"]) for p in people] == [("Ava", 1), ("Ben", 1)]
    assert [p["birthday"] for p in people] == [None, None], "added empty"
    row = fdb.day_log(c, "2026-11-20")[0]
    assert (row["cents"], row["earner"], row["earning"]) == (30, 1, 1)
    fdb.ensure_schema(c)                      # second boot: no-op, no crash
    assert fdb.day_log(c, "2026-11-20")[0]["earning"] == 1
    # a person added after the upgrade earns too
    pid = fdb.add_person(c, "Cy", "#5BF08A")
    assert fdb.get_person_earns(c, pid) is True
    c.close()


def test_set_person_earns_round_trip(conn):
    pid = fdb.add_person(conn, "Ava", "#5BC9F0")
    assert fdb.get_person_earns(conn, pid) is True
    assert fdb.set_person_earns(conn, pid, False) is True
    assert fdb.get_person_earns(conn, pid) is False
    assert fdb.list_people(conn)[0]["earns"] == 0
    assert fdb.set_person_earns(conn, pid, True) is True
    assert fdb.get_person_earns(conn, pid) is True
    assert fdb.set_person_earns(conn, 999, False) is False
    # the people editor's generic update can never flip it (it is PIN-guarded)
    fdb.update_person(conn, pid, earns=0)
    assert fdb.get_person_earns(conn, pid) is True


def test_cal_objects_local_rev_migration_keeps_old_rows(tmp_path):
    """local_rev lands on an EXISTING cal_objects table by plain additive
    ALTER: rows (including queued wall edits) keep every value and start at
    revision 0, and a second boot is a no-op."""
    c = fdb.connect(str(tmp_path / "old.db"))
    c.executescript("""
      CREATE TABLE cal_objects(
        id TEXT PRIMARY KEY, collection_id TEXT NOT NULL,
        comp_type TEXT NOT NULL, uid TEXT NOT NULL, href TEXT, etag TEXT,
        base_etag TEXT, summary TEXT NOT NULL DEFAULT '', raw_ics TEXT,
        sequence INTEGER NOT NULL DEFAULT 0, last_modified TEXT,
        sync_state TEXT NOT NULL DEFAULT 'SYNCED', local_modified_at TEXT,
        sync_attempts INTEGER NOT NULL DEFAULT 0, last_sync_error TEXT);
      INSERT INTO cal_objects(id, collection_id, comp_type, uid, href, etag,
        base_etag, summary, raw_ics, sync_state, local_modified_at)
        VALUES('caldav:rem/t1', 'caldav:rem', 'VTODO', 't1', 'h/1', 'e1',
               'e1', 'Buy milk', 'ICS', 'PENDING_UPDATE', 't0');""")
    c.commit()
    fdb.ensure_schema(c)
    row = fdb.get_cal_object(c, "caldav:rem/t1")
    assert row["local_rev"] == 0
    assert (row["sync_state"], row["raw_ics"], row["base_etag"]) == \
        ("PENDING_UPDATE", "ICS", "e1")
    fdb.ensure_schema(c)                      # second boot: no-op, no crash
    assert fdb.queue_cal_object_update(c, "caldav:rem/t1", "ICS2", "x", "t1")
    assert fdb.get_cal_object(c, "caldav:rem/t1")["local_rev"] == 1
    c.close()


def test_cal_objects_sync_refusals_migration_keeps_old_rows(tmp_path):
    """sync_refusals lands on an existing cal_objects table by additive ALTER:
    a queued row keeps its attempt count and starts with no refusals, so one
    refusal after old transient failures does not park it."""
    c = fdb.connect(str(tmp_path / "old.db"))
    c.executescript("""
      CREATE TABLE cal_objects(
        id TEXT PRIMARY KEY, collection_id TEXT NOT NULL,
        comp_type TEXT NOT NULL, uid TEXT NOT NULL, href TEXT, etag TEXT,
        base_etag TEXT, summary TEXT NOT NULL DEFAULT '', raw_ics TEXT,
        sequence INTEGER NOT NULL DEFAULT 0, last_modified TEXT,
        sync_state TEXT NOT NULL DEFAULT 'SYNCED', local_modified_at TEXT,
        sync_attempts INTEGER NOT NULL DEFAULT 0, last_sync_error TEXT,
        local_rev INTEGER NOT NULL DEFAULT 0);
      INSERT INTO cal_objects(id, collection_id, comp_type, uid, href, etag,
        base_etag, summary, raw_ics, sync_state, local_modified_at,
        sync_attempts)
        VALUES('caldav:rem/t1', 'caldav:rem', 'VTODO', 't1', 'h/1', 'e1',
               'e1', 'Buy milk', 'ICS', 'PENDING_UPDATE', 't0', 4);""")
    c.commit()
    fdb.ensure_schema(c)
    row = fdb.get_cal_object(c, "caldav:rem/t1")
    assert (row["sync_attempts"], row["sync_refusals"]) == (4, 0)
    fdb.ensure_schema(c)                      # second boot: no-op, no crash
    assert fdb.record_cal_object_error(c, "caldav:rem/t1", "no", "t1",
                                       permanent=True) is False
    c.close()


def test_cal_rev_counter_starts_above_every_stored_revision(tmp_path):
    """The shared revision counter is seeded once from the highest stored
    local_rev, so a queued change never repeats a revision an upload holds."""
    c = fdb.connect(str(tmp_path / "hub.db"))
    fdb.ensure_schema(c)
    c.execute("DROP TABLE cal_rev")
    c.execute("INSERT INTO cal_objects(id, collection_id, comp_type, uid, "
              "raw_ics, sync_state, local_rev) VALUES('caldav:rem/a', "
              "'caldav:rem', 'VTODO', 'a', 'ICS', 'PENDING_UPDATE', 7)")
    c.commit()
    fdb.ensure_schema(c)
    fdb.ensure_schema(c)                      # a second boot keeps the counter
    fdb.queue_cal_object_create(c, {
        "id": "caldav:rem/b", "collection_id": "caldav:rem",
        "comp_type": "VTODO", "uid": "b", "summary": "x", "raw_ics": "I"}, "t")
    assert fdb.get_cal_object(c, "caldav:rem/b")["local_rev"] == 8
    # a revision handed out and then dropped with its row is never reissued
    # after a restart: the counter is kept, not re-seeded from the rows left
    assert fdb.queue_cal_object_delete(c, "caldav:rem/b", "t")   # pending create: dropped
    fdb.ensure_schema(c)
    fdb.queue_cal_object_create(c, {
        "id": "caldav:rem/c", "collection_id": "caldav:rem",
        "comp_type": "VTODO", "uid": "c", "summary": "x", "raw_ics": "I"}, "t")
    assert fdb.get_cal_object(c, "caldav:rem/c")["local_rev"] == 9
    c.close()


def test_occurrence_log_between(conn):
    fdb.replace_day_log(conn, "2026-08-12", [_row(1, 7)])
    fdb.replace_day_log(conn, "2026-08-13", [_row(1, 8)])
    fdb.replace_day_log(conn, "2026-08-15", [_row(1, 7)])
    rows = fdb.logs_between(conn, "2026-08-12", "2026-08-14")
    assert [(r["date"], r["person_id"]) for r in rows] == \
        [("2026-08-12", 7), ("2026-08-13", 8)]


def test_log_row_lookup(conn):
    fdb.replace_day_log(conn, "2026-08-14", [_row(1, 7)])
    assert fdb.log_row(conn, 1, "2026-08-14")["person_id"] == 7
    assert fdb.log_row(conn, 1, "2026-08-13") is None
    assert fdb.log_row(conn, 2, "2026-08-14") is None


def test_delete_chore_keeps_history(conn):
    """Frozen history: deleting a chore removes the definition but leaves its
    completion rows and occurrence-log rows for past days intact."""
    pid = fdb.add_person(conn, "Ava", "#5BC9F0")
    cid = fdb.add_chore(conn, title="Trash", icon="", schedule_kind="daily",
                        days_mask=0, assign_kind="fixed", fixed_person_id=pid,
                        rotation_order=[], rotation_epoch="2026-08-12")
    fdb.set_completion(conn, cid, "2026-08-12", pid)
    fdb.replace_day_log(conn, "2026-08-12", [_row(cid, pid, "Trash")])
    assert fdb.delete_chore(conn, cid) is True
    assert fdb.list_chores(conn, include_inactive=True) == []
    assert fdb.completions_between(conn, "2026-08-12", "2026-08-12") == \
        [{"chore_id": cid, "date": "2026-08-12", "person_id": pid}]
    assert [r["chore_id"] for r in fdb.day_log(conn, "2026-08-12")] == [cid]
    assert fdb.delete_chore(conn, cid) is False


def test_completions_migration_is_atomic_and_recovers(tmp_path):
    """A crash mid-rebuild must leave the ORIGINAL completions intact (rows +
    data) and no stranded completions_new — then the next boot completes the
    migration cleanly, never a boot-loop 'table already exists'."""
    c = _legacy_fk_db(str(tmp_path / "old.db"))
    c.crash_on = "RENAME TO completions"       # die between DROP and RENAME
    with pytest.raises(sqlite3.OperationalError):
        fdb.ensure_schema(c)
    # the completion row survived the aborted migration, unmigrated but present
    assert fdb.completions_between(c, "2026-08-12", "2026-08-12") == \
        [{"chore_id": 1, "date": "2026-08-12", "person_id": 7}]
    assert not list(c.execute(
        "SELECT 1 FROM sqlite_master WHERE name='completions_new'")), \
        "the half-built table must be rolled back, not stranded"
    # next boot finishes the job with no wedge
    c.crash_on = None
    fdb.ensure_schema(c)
    assert fdb.completions_between(c, "2026-08-12", "2026-08-12") != []
    assert "chores" not in {r["table"]
                            for r in c.execute("PRAGMA foreign_key_list(completions)")}
    assert fdb.delete_chore(c, 1) is True      # FK really gone
    c.close()


def test_completions_migration_survives_stranded_new_table(tmp_path):
    """Defense in depth: even if a prior (pre-atomic) run left a stranded
    completions_new behind, the rebuild drops it first instead of erroring on
    a duplicate CREATE."""
    c = _legacy_fk_db(str(tmp_path / "old.db"))
    c.execute("CREATE TABLE completions_new(x)")   # leftover junk from a crash
    c.commit()
    fdb.ensure_schema(c)
    assert fdb.completions_between(c, "2026-08-12", "2026-08-12") != []
    assert "chores" not in {r["table"]
                            for r in c.execute("PRAGMA foreign_key_list(completions)")}
    c.close()


def test_schema_widens_chore_schedule_check_for_once(tmp_path):
    """A DB created before one-time chores has a schedule_kind CHECK that only
    allows daily/days; ensure_schema rebuilds it to also allow 'once', keeping
    every existing chore row, so the box's live hub.db can store one-time
    chores after the upgrade."""
    c = fdb.connect(str(tmp_path / "old.db"))
    c.executescript("""
        CREATE TABLE people(
          id INTEGER PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL,
          sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
        CREATE TABLE chores(
          id INTEGER PRIMARY KEY, title TEXT NOT NULL,
          icon TEXT NOT NULL DEFAULT '',
          schedule_kind TEXT NOT NULL CHECK(schedule_kind IN ('daily','days')),
          days_mask INTEGER NOT NULL DEFAULT 0,
          assign_kind TEXT NOT NULL CHECK(assign_kind IN ('fixed','rotation')),
          fixed_person_id INTEGER, rotation_order TEXT NOT NULL DEFAULT '[]',
          rotation_epoch TEXT NOT NULL,
          sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
    """)
    c.execute("INSERT INTO people(id, name, color) VALUES(7, 'Ava', '#5BC9F0')")
    c.execute("""INSERT INTO chores(id, title, schedule_kind, assign_kind,
                 fixed_person_id, rotation_epoch)
                 VALUES(1, 'Trash', 'daily', 'fixed', 7, '2026-08-01')""")
    c.commit()
    # a 'once' insert would fail the old CHECK
    with pytest.raises(sqlite3.IntegrityError):
        c.execute("""INSERT INTO chores(id, title, schedule_kind, assign_kind,
                     fixed_person_id, rotation_epoch)
                     VALUES(2, 'Books', 'once', 'fixed', 7, '2026-08-20')""")

    fdb.ensure_schema(c)

    # the pre-existing chore survived the rebuild
    rows = fdb.list_chores(c, include_inactive=True)
    assert [r["id"] for r in rows] == [1]
    assert rows[0]["title"] == "Trash"
    # and a one-time chore now inserts cleanly through the widened CHECK
    cid = fdb.add_chore(c, title="Books", icon="", schedule_kind="once",
                        days_mask=0, assign_kind="fixed", fixed_person_id=7,
                        rotation_order=[], rotation_epoch="2026-08-20")
    assert cid == 2
    # idempotent: a second ensure_schema leaves the widened table alone
    fdb.ensure_schema(c)
    assert len(fdb.list_chores(c, include_inactive=True)) == 2
    c.close()


def test_chore_check_migration_is_atomic_and_recovers(tmp_path):
    """A crash mid-rebuild of the chores table must leave the ORIGINAL chores
    intact and no stranded chores_new — then the next boot completes the
    migration cleanly, never a boot-loop 'table already exists'. Mirrors
    test_completions_migration_is_atomic_and_recovers for the 'once' CHECK
    widen. (_legacy_fk_db carries the pre-'once' chores CHECK and a _CrashConn;
    the completions FK migration runs first and completes — its rename is
    'RENAME TO completions', which the chores crash hook below does not match.)"""
    c = _legacy_fk_db(str(tmp_path / "old.db"))
    c.crash_on = "RENAME TO chores"            # die between DROP and RENAME
    with pytest.raises(sqlite3.OperationalError):
        fdb.ensure_schema(c)
    # the chore row survived the aborted rebuild, and the half-built table is
    # rolled back rather than stranded
    rows = fdb.list_chores(c, include_inactive=True)
    assert [r["id"] for r in rows] == [1] and rows[0]["title"] == "Trash"
    assert not list(c.execute(
        "SELECT 1 FROM sqlite_master WHERE name='chores_new'")), \
        "the half-built table must be rolled back, not stranded"
    # next boot finishes the job: the CHECK is widened and a 'once' chore inserts
    c.crash_on = None
    fdb.ensure_schema(c)
    cid = fdb.add_chore(c, title="Books", icon="", schedule_kind="once",
                        days_mask=0, assign_kind="fixed", fixed_person_id=7,
                        rotation_order=[], rotation_epoch="2026-08-20")
    assert cid == 2
    c.close()


def test_chore_check_migration_survives_stranded_new_table(tmp_path):
    """Defense in depth: even if a prior (crashed) run left a stranded
    chores_new behind, the rebuild drops it first instead of erroring on a
    duplicate CREATE."""
    c = _legacy_fk_db(str(tmp_path / "old.db"))
    c.execute("CREATE TABLE chores_new(x)")    # leftover junk from a crash
    c.commit()
    fdb.ensure_schema(c)
    rows = fdb.list_chores(c, include_inactive=True)
    assert [r["id"] for r in rows] == [1] and rows[0]["title"] == "Trash"
    # the widened CHECK is really in place now
    cid = fdb.add_chore(c, title="Books", icon="", schedule_kind="once",
                        days_mask=0, assign_kind="fixed", fixed_person_id=7,
                        rotation_order=[], rotation_epoch="2026-08-20")
    assert cid == 2
    c.close()


def test_schema_migrates_completions_chore_fk_away(tmp_path):
    """A DB created when completions had a FOREIGN KEY to chores(id) is rebuilt
    without it, keeping its rows — so chore deletion can preserve history on
    the box's live hub.db too."""
    c = fdb.connect(str(tmp_path / "old.db"))
    c.executescript("""
        CREATE TABLE people(
          id INTEGER PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL,
          sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
        CREATE TABLE chores(
          id INTEGER PRIMARY KEY, title TEXT NOT NULL,
          icon TEXT NOT NULL DEFAULT '',
          schedule_kind TEXT NOT NULL CHECK(schedule_kind IN ('daily','days')),
          days_mask INTEGER NOT NULL DEFAULT 0,
          assign_kind TEXT NOT NULL CHECK(assign_kind IN ('fixed','rotation')),
          fixed_person_id INTEGER, rotation_order TEXT NOT NULL DEFAULT '[]',
          rotation_epoch TEXT NOT NULL,
          sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
        CREATE TABLE completions(
          chore_id INTEGER NOT NULL REFERENCES chores(id),
          date TEXT NOT NULL,
          person_id INTEGER NOT NULL REFERENCES people(id),
          done_at TEXT NOT NULL, PRIMARY KEY(chore_id, date));
    """)
    c.execute("INSERT INTO people(id, name, color) VALUES(7, 'Ava', '#5BC9F0')")
    c.execute("""INSERT INTO chores(id, title, schedule_kind, assign_kind,
                 fixed_person_id, rotation_epoch)
                 VALUES(1, 'Trash', 'daily', 'fixed', 7, '2026-08-01')""")
    c.execute("""INSERT INTO completions VALUES(1, '2026-08-12', 7,
                 '2026-08-12T20:00:00+00:00')""")
    c.commit()
    fdb.ensure_schema(c)
    # rows survived the rebuild and the chore FK is gone
    assert fdb.completions_between(c, "2026-08-12", "2026-08-12") == \
        [{"chore_id": 1, "date": "2026-08-12", "person_id": 7}]
    fks = {r["table"] for r in c.execute("PRAGMA foreign_key_list(completions)")}
    assert "chores" not in fks
    assert fdb.delete_chore(c, 1) is True   # would raise under the old FK
    # idempotent: a second ensure_schema leaves the rebuilt table alone
    fdb.ensure_schema(c)
    assert fdb.completions_between(c, "2026-08-12", "2026-08-12") != []
    c.close()


def test_integrations_seed_toggle_and_default(conn):
    # unseeded integration reads as enabled (default), and can't be toggled yet
    assert fdb.integration_enabled(conn, "weather") is True
    assert fdb.set_integration_enabled(conn, "weather", False) is False   # no row
    # seed (enabled), idempotent, doesn't reset an existing toggle
    fdb.seed_integration(conn, "weather", "weather")
    assert fdb.integration_enabled(conn, "weather") is True
    assert fdb.set_integration_enabled(conn, "weather", False) is True
    fdb.seed_integration(conn, "weather", "weather")                     # re-seed
    assert fdb.integration_enabled(conn, "weather") is False             # kept off
    rows = {r["id"]: r for r in fdb.list_integrations(conn)}
    assert rows["weather"]["enabled"] is False and rows["weather"]["kind"] == "weather"
    assert rows["weather"]["config"] == {}


def test_away_period_crud_and_map(conn):
    a = fdb.add_person(conn, "Ava", "#f00")
    b = fdb.add_person(conn, "Bo", "#0f0")
    pid = fdb.add_away_period(conn, a, "2026-08-14", None, backup_person_id=b)
    rows = fdb.list_away_periods(conn)
    assert len(rows) == 1 and rows[0]["end_date"] is None
    # open-ended period covers from start through to_date
    m = fdb.away_map(conn, "2026-08-10", "2026-08-16")
    assert m[a]["dates"] == {"2026-08-14", "2026-08-15", "2026-08-16"}
    assert m[a]["backup_on"]["2026-08-15"] == b
    # closing clips the tail
    fdb.close_away_period(conn, pid, "2026-08-15")
    m2 = fdb.away_map(conn, "2026-08-10", "2026-08-20")
    assert m2[a]["dates"] == {"2026-08-14", "2026-08-15"}
    # window clipping: nothing before from_date
    assert fdb.away_map(conn, "2026-08-16", "2026-08-20") == {}
    # delete removes it
    assert fdb.delete_away_period(conn, pid) is True
    assert fdb.list_away_periods(conn) == []


def test_away_schema_idempotent_on_existing_db(tmp_path):
    p = str(tmp_path / "t.db")
    fdb.connect(p).close()
    # second connect re-runs SCHEMA; must not raise or wipe data
    c = fdb.connect(p)
    fdb.ensure_schema(c)
    assert fdb.list_away_periods(c) == []
    c.close()


def test_delete_person_clears_away_rows(conn):
    a = fdb.add_person(conn, "Ava", "#f00")
    b = fdb.add_person(conn, "Bo", "#0f0")
    fdb.add_away_period(conn, a, "2026-08-14", None, backup_person_id=b)
    fdb.add_away_period(conn, b, "2026-08-14", None, backup_person_id=a)
    fdb.delete_person(conn, a)
    rows = fdb.list_away_periods(conn)
    assert all(r["person_id"] != a for r in rows)         # a's own period gone
    assert all(r["backup_person_id"] != a for r in rows)  # a's backup ref cleared


def test_away_map_overlap_is_deterministic(conn):
    """S1a: two overlapping open periods for one person with different backups
    resolve deterministically -- rows fold in (start_date, id) order, so the
    later row wins the backup_on for any shared date."""
    a = fdb.add_person(conn, "Ava", "#f00")
    b1 = fdb.add_person(conn, "Bo", "#0f0")
    b2 = fdb.add_person(conn, "Cy", "#00f")
    # Insert the LATER-start row first (smaller id) so rowid order != (start_date,
    # id) order -- without the ORDER BY, SQLite's default rowid order would fold
    # them the other way and flip the shared-date winner, so this genuinely
    # exercises the deterministic ordering rather than passing by insertion luck.
    fdb.add_away_period(conn, a, "2026-08-16", "2026-08-20", backup_person_id=b2)
    fdb.add_away_period(conn, a, "2026-08-14", "2026-08-20", backup_person_id=b1)
    m = fdb.away_map(conn, "2026-08-10", "2026-08-25")
    assert m[a]["backup_on"]["2026-08-15"] == b1   # only the 8/14 row covers 8/15
    assert m[a]["backup_on"]["2026-08-18"] == b2   # both cover 8/18 -> later start wins


def test_away_map_skips_corrupt_row(conn, caplog):
    """S1a: one row with an unparseable start_date must not disable away for the
    whole household -- away_map skips only that row and still returns the valid
    person's dates."""
    import logging
    a = fdb.add_person(conn, "Ava", "#f00")
    x = fdb.add_person(conn, "Xan", "#0f0")
    fdb.add_away_period(conn, a, "2026-08-14", "2026-08-16")
    # inject a corrupt row directly, bypassing add_away_period's validation
    conn.execute("INSERT INTO away_periods(person_id, start_date, end_date, "
                 "backup_person_id, created_at) VALUES(?, ?, ?, ?, ?)",
                 (x, "not-a-date", None, None, "2026-08-17T00:00:00Z"))
    conn.commit()
    with caplog.at_level(logging.WARNING, logger="family_hub.db"):
        m = fdb.away_map(conn, "2026-08-10", "2026-08-20")
    assert m[a]["dates"] == {"2026-08-14", "2026-08-15", "2026-08-16"}
    assert x not in m                        # bad row skipped, not fatal
    assert any("skipping period" in r.getMessage() for r in caplog.records)


def test_close_and_update_away_report_rowcount(conn):
    """S3: the mutators report whether a row was actually hit, so the API can
    404 an unknown id instead of returning a reassuring ok."""
    a = fdb.add_person(conn, "Ava", "#f00")
    pid = fdb.add_away_period(conn, a, "2026-08-14")
    assert fdb.close_away_period(conn, pid, "2026-08-16") is True
    assert fdb.close_away_period(conn, 9999, "2026-08-16") is False
    assert fdb.update_away_period(conn, pid, start_date="2026-08-13") is True
    assert fdb.update_away_period(conn, 9999, start_date="2026-08-13") is False
    assert fdb.get_away_period(conn, pid)["start_date"] == "2026-08-13"
    assert fdb.get_away_period(conn, 9999) is None

def test_migrate_chores_routines_from_old_shape(tmp_path):
    """A DB already at the 'once'+AUTOINCREMENT chores shape (no routine columns,
    'interval' not in the CHECK) migrates on ensure_schema: new columns appear
    with defaults, every row is preserved, and 'interval' is now insertable."""
    import sqlite3
    from family_hub import db as fdb
    p = str(tmp_path / "old.db")
    c = sqlite3.connect(p)
    c.executescript("""
      CREATE TABLE chores(
        id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
        icon TEXT NOT NULL DEFAULT '',
        schedule_kind TEXT NOT NULL CHECK(schedule_kind IN ('daily','days','once')),
        days_mask INTEGER NOT NULL DEFAULT 0,
        assign_kind TEXT NOT NULL CHECK(assign_kind IN ('fixed','rotation')),
        fixed_person_id INTEGER, rotation_order TEXT NOT NULL DEFAULT '[]',
        rotation_epoch TEXT NOT NULL,
        sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
      INSERT INTO chores(title, schedule_kind, assign_kind, rotation_epoch)
        VALUES('Dishes','daily','fixed','2026-08-01');
    """)
    c.commit()
    c.close()

    conn = fdb.connect(p)
    fdb.ensure_schema(conn)
    rows = fdb.list_chores(conn, include_inactive=True)
    assert [r["title"] for r in rows] == ["Dishes"]          # row preserved
    assert rows[0]["week_interval"] == 1
    assert rows[0]["interval_days"] is None
    assert rows[0]["due_times"] == []
    # the widened CHECK now accepts 'interval'
    fdb.add_chore(conn, title="Filter", icon="", schedule_kind="interval",
                  days_mask=0, assign_kind="fixed", fixed_person_id=None,
                  rotation_order=[], rotation_epoch="2026-08-01", interval_days=3)
    assert fdb.list_chores(conn, include_inactive=True)[-1]["interval_days"] == 3
    conn.close()


def test_migrate_people_reminder_list_id(tmp_path):
    """An old people table (no reminder_list_id) gains the nullable column on
    ensure_schema via a plain additive ALTER, preserving rows."""
    import sqlite3
    from family_hub import db as fdb
    p = str(tmp_path / "old.db")
    c = sqlite3.connect(p)
    c.executescript("""
      CREATE TABLE people(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
        color TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0,
        active INTEGER NOT NULL DEFAULT 1);
      INSERT INTO people(name, color) VALUES('Emma', '#5BC9F0');
    """)
    c.commit()
    c.close()
    conn = fdb.connect(p)
    fdb.ensure_schema(conn)
    ppl = fdb.list_people(conn, include_inactive=True)
    assert ppl[0]["name"] == "Emma" and ppl[0]["reminder_list_id"] is None
    conn.close()
def test_laundry_log_add_recent_filter_and_prune(conn):
    fdb.laundry_log_add(conn, "washer", None, "idle", "power_off",
                        None, "2026-08-17T21:00:00+00:00")
    fdb.laundry_log_add(conn, "washer", "idle", "running", "rinsing",
                        "2026-08-17T22:00:00+00:00", "2026-08-17T21:10:00+00:00")
    fdb.laundry_log_add(conn, "dryer", "idle", "running", "drying",
                        None, None, None)
    fdb.laundry_log_add(conn, "washer", "running", "idle", "power_off",
                        "2026-08-17T22:00:00+00:00", "2026-08-17T22:02:00+00:00",
                        "missed_finish")
    rows = fdb.laundry_log_recent(conn)
    assert len(rows) == 4
    # newest first, full row shape
    assert rows[0]["machine"] == "washer" and rows[0]["note"] == "missed_finish"
    assert rows[0]["prev_phase"] == "running" and rows[0]["phase"] == "idle"
    assert rows[-1]["prev_phase"] is None   # first-sight row keeps its NULL
    # per-machine filter
    assert {r["machine"] for r in fdb.laundry_log_recent(conn, "dryer")} == {"dryer"}
    assert len(fdb.laundry_log_recent(conn, "washer")) == 3
    # limit clamps into [1, 1000] rather than erroring
    assert len(fdb.laundry_log_recent(conn, limit=1)) == 1
    assert len(fdb.laundry_log_recent(conn, limit=-5)) == 1
    assert len(fdb.laundry_log_recent(conn, limit=10 ** 9)) == 4
    # rows older than the keep window are pruned by the next write
    import datetime as dt
    old = (dt.datetime.now(dt.timezone.utc)
           - dt.timedelta(days=fdb.LAUNDRY_LOG_KEEP_DAYS + 1)).isoformat()
    conn.execute(
        "INSERT INTO laundry_log(ts, machine, phase) VALUES(?, 'washer', 'idle')",
        (old,))
    conn.commit()
    assert len(fdb.laundry_log_recent(conn)) == 5
    fdb.laundry_log_add(conn, "dryer", "running", "done", "end", None, None)
    rows = fdb.laundry_log_recent(conn)
    assert len(rows) == 5   # the ancient row is gone, the new one is in
    assert all(r["ts"] > old for r in rows)


def test_failed_single_write_rolls_back_instead_of_leaving_a_transaction(conn):
    """A write helper that fails (a CHECK here; "database is locked" in real
    life) must not leave its implicit transaction open. An open transaction
    on a per-thread connection freezes that thread's reads on an old
    snapshot and stops the WAL checkpointing until something commits."""
    with pytest.raises(sqlite3.IntegrityError):
        fdb.add_todo(conn, "Bad bucket", "never")
    assert not conn.in_transaction
    with pytest.raises(sqlite3.IntegrityError):
        fdb.set_completion(conn, 1, "2026-08-12", None)   # person_id NOT NULL
    assert not conn.in_transaction
    with pytest.raises(sqlite3.IntegrityError):
        fdb.add_person(conn, None, "#5BC9F0")               # name NOT NULL
    assert not conn.in_transaction


def test_events_overlapping_keeps_spans_that_touch_the_window(conn):
    """The calendar block asks SQL for just the window instead of loading the
    whole events table on every wall poll. The SQL filter is a coarse
    superset (the exact all-day / midnight trimming stays in app.py), so it
    must keep anything whose raw span touches [lo, hi] and drop the rest."""
    fdb.replace_events(conn, [
        {"id": "before", "calendar_id": "c", "title": "Before", "all_day": 1,
         "start_ts": "2026-08-01", "end_ts": "2026-08-03"},
        {"id": "running", "calendar_id": "c", "title": "Running", "all_day": 1,
         "start_ts": "2026-08-05", "end_ts": "2026-08-11"},
        {"id": "edge", "calendar_id": "c", "title": "Edge", "all_day": 1,
         "start_ts": "2026-08-09", "end_ts": "2026-08-10"},
        {"id": "timed", "calendar_id": "c", "title": "Timed", "all_day": 0,
         "start_ts": "2026-08-24T20:00:00-07:00",
         "end_ts": "2026-08-24T21:00:00-07:00"},
        {"id": "after", "calendar_id": "c", "title": "After", "all_day": 0,
         "start_ts": "2026-08-25T09:00:00-07:00",
         "end_ts": "2026-08-25T10:00:00-07:00"},
    ])
    got = fdb.events_overlapping(conn, "2026-08-10", "2026-08-24")
    assert [e["id"] for e in got] == ["running", "edge", "timed"]
    # the same row shape list_events returns, so the caller is unchanged
    assert got[0] == next(e for e in fdb.list_events(conn)
                          if e["id"] == "running")


# --- the SQL completed-reminder filter (_OPEN_VTODO_WHERE) ---------------------
# It drops completed reminders without parsing them. These pin its edges: it
# must match only a STATUS:COMPLETED property LINE, in any case, and never a
# row queued for delete.

def _vtodo_row(conn, uid, body_lines):
    ics = ("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VTODO\r\n"
           f"UID:{uid}\r\nSUMMARY:{uid}\r\n" + "".join(l + "\r\n" for l in body_lines)
           + "END:VTODO\r\nEND:VCALENDAR\r\n")
    fdb.upsert_cal_object_synced(conn, {
        "id": f"caldav:rem/{uid}", "collection_id": "caldav:rem",
        "comp_type": "VTODO", "uid": uid, "href": f"h/{uid}", "etag": "e",
        "summary": uid, "raw_ics": ics, "sequence": 0, "last_modified": None})


def _open_uids(conn):
    return {o["uid"] for o in fdb.list_open_vtodo_objects(conn)}


def test_open_filter_keeps_status_completed_inside_a_description(conn):
    _vtodo_row(conn, "desc", ["DESCRIPTION:set STATUS:COMPLETED when done",
                              "STATUS:NEEDS-ACTION"])
    # a folded long line: the continuation starts with a space, not a property
    _vtodo_row(conn, "folded", ["DESCRIPTION:a long note that wraps and then",
                                " STATUS:COMPLETED is part of the note",
                                "STATUS:NEEDS-ACTION"])
    assert _open_uids(conn) == {"desc", "folded"}
    assert fdb.count_open_vtodo_objects(conn) == 2


def test_open_filter_hides_a_lowercase_status_completed_line(conn):
    """RFC 5545 property names and this enumerated value are case-insensitive.
    iCloud writes them upper case, but the reminder parser reads either case as
    done, so the filter must too (LIKE ignores ASCII case)."""
    _vtodo_row(conn, "lower", ["status:completed"])
    _vtodo_row(conn, "mixed", ["Status:Completed"])
    _vtodo_row(conn, "open", ["STATUS:NEEDS-ACTION"])
    assert _open_uids(conn) == {"open"}


def test_open_filter_hides_a_row_queued_for_delete(conn):
    _vtodo_row(conn, "keep", ["STATUS:NEEDS-ACTION"])
    _vtodo_row(conn, "gone", ["STATUS:NEEDS-ACTION"])
    assert fdb.queue_cal_object_delete(conn, "caldav:rem/gone", "t1")
    assert _open_uids(conn) == {"keep"}
    assert fdb.count_open_vtodo_objects(conn) == 1


# --- parked chore creates when a list comes back ------------------------------

from family_hub import caldav_sync as _csync        # noqa: E402
from family_hub import chore_mirror as _cmirror     # noqa: E402

_GONE = _csync._GONE_REASON
_UIDP = _cmirror.UID_PREFIX


@pytest.fixture
def cdb(tmp_path):
    c = fdb.connect(str(tmp_path / "hub.db"))
    fdb.ensure_schema(c)
    yield c
    c.close()


def _create(c, col, uid):
    oid = f"{col}/{uid}"
    fdb.queue_cal_object_create(c, {
        "id": oid, "collection_id": col, "comp_type": "VTODO", "uid": uid,
        "summary": "x", "raw_ics": "ICS"}, "t0")
    return oid


def _pushed(c, col, uid):
    """A create that reached iCloud: it has an href and is SYNCED."""
    oid = _create(c, col, uid)
    rev = fdb.get_cal_object(c, oid)["local_rev"]
    assert fdb.mark_cal_object_pushed(c, oid, f"h/{uid}", "e1", rev) == "synced"
    return oid


def test_drop_untracked_parked_creates_only_drops_forgotten_unsent_chore_creates(cdb):
    col, other = "caldav:kids", "caldav:home"
    # 1. an unsent chore create the mirror forgot, parked for the gone list
    untracked = _create(cdb, col, f"{_UIDP}7-2026-09-01")
    fdb.park_cal_object(cdb, untracked, _GONE, "t1")
    # 2. the same, but the mirror still tracks it
    tracked = _create(cdb, col, f"{_UIDP}7-2026-09-02")
    fdb.park_cal_object(cdb, tracked, _GONE, "t1")
    fdb.upsert_chore_mirror(cdb, 7, "2026-09-02", 1, tracked, f"{_UIDP}7-2026-09-02")
    # 3. a chore delete of a sent reminder (has an href)
    deleting = _pushed(cdb, col, f"{_UIDP}7-2026-09-03")
    assert fdb.queue_cal_object_delete(cdb, deleting, "t1")
    fdb.park_cal_object(cdb, deleting, _GONE, "t1")
    # 4. a chore update of a sent reminder (has an href)
    updating = _pushed(cdb, col, f"{_UIDP}7-2026-09-04")
    assert fdb.queue_cal_object_update(cdb, updating, "ICS2", "x", "t1")
    fdb.park_cal_object(cdb, updating, _GONE, "t1")
    # 5. an unsent chore create parked because iCloud refused it, not gone
    refused = _create(cdb, col, f"{_UIDP}7-2026-09-05")
    for _ in range(fdb.CAL_PARK_ATTEMPTS):
        parked = fdb.record_cal_object_error(cdb, refused, "PUT -> 403 Forbidden",
                                             "t1", permanent=True)
    assert parked
    # 6. an untracked unsent chore create parked for a gone list, other list
    elsewhere = _create(cdb, other, f"{_UIDP}8-2026-09-01")
    fdb.park_cal_object(cdb, elsewhere, _GONE, "t1")
    assert len(fdb.caldav_parked(cdb)) == 6

    assert fdb.drop_untracked_parked_creates(cdb, col, _GONE, _UIDP) == 1
    assert fdb.get_cal_object(cdb, untracked) is None
    for kept in (tracked, deleting, updating, refused, elsewhere):
        assert fdb.get_cal_object(cdb, kept) is not None, kept
    assert fdb.get_cal_object(cdb, deleting)["sync_state"] == "PENDING_DELETE"
    assert fdb.get_cal_object(cdb, updating)["sync_state"] == "PENDING_UPDATE"


# --- every path that resets a row also resets its refusal count ---------------

def _reset_unpark(c, oid):
    # its list went away (parked for that), then came back
    fdb.park_cal_object(c, oid, _GONE, "t2")
    assert fdb.unpark_cal_objects(c, "caldav:rem", _GONE) == 1
    return oid


def _reset_pushed(c, oid):
    # an upload of an older version landed while the newer edit stays queued
    # (superseded); no queue_* call here, so only the push itself resets
    older = fdb.get_cal_object(c, oid)["local_rev"] - 1
    assert fdb.mark_cal_object_pushed(c, oid, "h/u", "e2", older) == "superseded"
    return oid


def _reset_delete(c, oid):
    assert fdb.queue_cal_object_delete(c, oid, "t2")
    assert fdb.get_cal_object(c, oid)["sync_state"] == "PENDING_DELETE"
    return oid


def _reset_update(c, oid):
    assert fdb.queue_cal_object_update(c, oid, "ICS3", "x", "t2")
    return oid


@pytest.mark.parametrize("reset", [_reset_unpark, _reset_pushed, _reset_delete,
                                   _reset_update],
                         ids=["unpark", "pushed", "delete", "update"])
def test_each_reset_path_clears_the_refusal_count(cdb, reset):
    """Four refusals, then a reset, then one more refusal: not parked. A path
    that reset sync_attempts but kept sync_refusals would park it here."""
    oid = _pushed(cdb, "caldav:rem", "u1")
    assert fdb.queue_cal_object_update(cdb, oid, "ICS2", "x", "t1")
    for _ in range(fdb.CAL_PARK_ATTEMPTS - 1):
        assert fdb.record_cal_object_error(cdb, oid, "no", "t1",
                                           permanent=True) is False
    reset(cdb, oid)
    assert fdb.get_cal_object(cdb, oid)["sync_refusals"] == 0
    assert fdb.record_cal_object_error(cdb, oid, "no", "t3",
                                       permanent=True) is False
    assert fdb.caldav_parked(cdb) == []


def test_rotate_every_and_todo_sort_migrations_keep_old_rows(tmp_path):
    """rotate_every (chores) and sort (todos) land on an EXISTING db by plain
    additive ALTER: every old rotation keeps the per-turn behavior it always
    had ('turn'), every old to-do keeps its oldest-first place (NULL sort),
    and a second boot is a no-op."""
    path = str(tmp_path / "old.db")
    c = fdb.connect(path)
    c.executescript("""
      CREATE TABLE chores(
        id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, icon TEXT NOT NULL DEFAULT '',
        schedule_kind TEXT NOT NULL CHECK(schedule_kind IN ('daily','days','once','interval')),
        days_mask INTEGER NOT NULL DEFAULT 0, week_interval INTEGER NOT NULL DEFAULT 1,
        interval_days INTEGER, due_times TEXT NOT NULL DEFAULT '[]',
        assign_kind TEXT NOT NULL CHECK(assign_kind IN ('fixed','rotation')),
        fixed_person_id INTEGER, rotation_order TEXT NOT NULL DEFAULT '[]',
        rotation_epoch TEXT NOT NULL,
        sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
      INSERT INTO chores(title, schedule_kind, assign_kind, rotation_order, rotation_epoch)
        VALUES('Dishes', 'daily', 'rotation', '[1,2]', '2026-08-01');
      CREATE TABLE todos(
        id INTEGER PRIMARY KEY, title TEXT NOT NULL,
        bucket TEXT NOT NULL CHECK(bucket IN ('now','soon','later')),
        created_at TEXT NOT NULL, done_at TEXT, done_date TEXT);
      INSERT INTO todos(title, bucket, created_at) VALUES('Fix gate', 'now', '2026-08-01T00:00:00+00:00');""")
    c.commit()
    fdb.ensure_schema(c)
    fdb.ensure_schema(c)                      # second boot: no-op, no crash
    [chore] = fdb.list_chores(c)
    assert chore["rotate_every"] == "turn" and chore["rotation_order"] == [1, 2]
    [todo] = fdb.list_todos(c)
    assert todo["sort"] is None and todo["title"] == "Fix gate"
    c.close()


def _todo_ids(conn, bucket):
    from family_hub import todos as tdlogic
    return [t["id"] for t in tdlogic.group(fdb.list_todos(conn))[bucket]]


def test_move_todo_lands_at_the_end_of_the_new_list(conn):
    a = fdb.add_todo(conn, "a", "soon")
    b = fdb.add_todo(conn, "b", "soon")
    x = fdb.add_todo(conn, "x", "now")
    fdb.move_todo(conn, x, "soon")
    assert _todo_ids(conn, "soon") == [a, b, x]
    assert _todo_ids(conn, "now") == []
    # an item added after the move still goes to the bottom
    c = fdb.add_todo(conn, "c", "soon")
    assert _todo_ids(conn, "soon") == [a, b, x, c]


def test_place_todos_sets_list_and_order(conn):
    a = fdb.add_todo(conn, "a", "now")
    b = fdb.add_todo(conn, "b", "now")
    c = fdb.add_todo(conn, "c", "later")
    fdb.place_todos(conn, "now", [c, b, a])
    assert _todo_ids(conn, "now") == [c, b, a]
    assert _todo_ids(conn, "later") == []


def test_migration_adds_kind_cents_served_ledger(tmp_path):
    """The chore wallet's columns land by additive ALTER on an EXISTING db:
    old frozen rows read as unpaid house rows (cents 0, money starts at
    launch), and every day the log already holds counts as served."""
    path = str(tmp_path / "old.db")
    c = fdb.connect(path)
    c.executescript("""
      CREATE TABLE occurrence_log(
        date TEXT NOT NULL, chore_id INTEGER NOT NULL, person_id INTEGER NOT NULL,
        title TEXT NOT NULL, icon TEXT NOT NULL DEFAULT '',
        rot INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(date, chore_id));
      INSERT INTO occurrence_log(date, chore_id, person_id, title)
        VALUES('2026-08-10', 1, 7, 'Dishes'), ('2026-08-11', 1, 7, 'Dishes'),
              ('2026-08-11', 2, 8, 'Trash');""")
    c.commit()
    fdb.ensure_schema(c)
    rows = fdb.day_log(c, "2026-08-11")
    assert [(r["cents"], r["kind"]) for r in rows] == [(0, "house"), (0, "house")]
    assert fdb.served_between(c, "2026-08-01", "2026-08-31") == {
        "2026-08-10", "2026-08-11"}
    chore_cols = {r["name"] for r in c.execute("PRAGMA table_info(chores)")}
    assert "kind" in chore_cols
    assert [r["earner"] for r in rows] == [None, None]   # old rows pay their owner
    fdb.ensure_schema(c)                      # second boot: no-op, no crash
    assert fdb.served_between(c, "2026-08-01", "2026-08-31") == {
        "2026-08-10", "2026-08-11"}
    c.close()


def test_frozen_rows_keep_their_cents_and_kind(conn):
    fdb.replace_day_log(conn, "2026-08-14", [
        {**_row(1, 7), "cents": 30, "kind": "house"},
        {**_row(2, 7, "Vitamins"), "cents": 0, "kind": "personal"}])
    assert [(r["cents"], r["kind"]) for r in fdb.day_log(conn, "2026-08-14")] \
        == [(30, "house"), (0, "personal")]
    # a row from a caller that knows nothing of the wallet stays unpaid house
    fdb.replace_day_log(conn, "2026-08-15", [_row(1, 7)])
    assert (fdb.day_log(conn, "2026-08-15")[0]["cents"],
            fdb.day_log(conn, "2026-08-15")[0]["kind"]) == (0, "house")


def test_mark_served_is_idempotent(conn):
    fdb.mark_served(conn, "2026-08-14")
    fdb.mark_served(conn, "2026-08-14")
    assert fdb.served_between(conn, "2026-08-14", "2026-08-14") == {"2026-08-14"}
    assert fdb.served_between(conn, "2026-08-15", "2026-08-20") == set()


def test_add_ledger_is_idempotent_on_run_and_streak(conn):
    pid = fdb.add_person(conn, "Ava", "#5BC9F0")
    first = fdb.add_ledger(conn, person_id=pid, kind="bonus", cents=10000,
                           day="2026-09-01", run_key="seed:2026-08-01",
                           at_streak=100)
    again = fdb.add_ledger(conn, person_id=pid, kind="bonus", cents=10000,
                           day="2026-09-02", run_key="seed:2026-08-01",
                           at_streak=100)
    assert isinstance(first, int) and again is None
    # payouts carry no run key and are never de-duplicated
    p1 = fdb.add_ledger(conn, person_id=pid, kind="payout", cents=500,
                        day="2026-09-03")
    p2 = fdb.add_ledger(conn, person_id=pid, kind="payout", cents=500,
                        day="2026-09-03")
    assert p1 and p2 and p1 != p2
    rows = fdb.ledger_for(conn, pid)
    assert [r["kind"] for r in rows] == ["bonus", "payout", "payout"]
    assert fdb.ledger_for(conn) == rows


def test_migration_adds_ledger_chores_n_and_keeps_old_payouts(tmp_path):
    """A wallet ledger from before payouts kept their chore count gains
    ``chores_n`` by additive ALTER; old rows read NULL (the summary then
    counts by time), and a second boot changes nothing."""
    path = str(tmp_path / "old.db")
    c = fdb.connect(path)
    c.executescript("""
      CREATE TABLE ledger(
        id INTEGER PRIMARY KEY AUTOINCREMENT, person_id INTEGER NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('bonus','payout')),
        cents INTEGER NOT NULL, run_key TEXT, at_streak INTEGER,
        day TEXT NOT NULL, created_at TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '', UNIQUE(person_id, run_key, at_streak));
      INSERT INTO ledger(person_id, kind, cents, day, created_at, note)
        VALUES(7, 'payout', 360, '2026-11-26', '2026-11-26T20:00:00+00:00', 'Paid');""")
    c.commit()
    assert "chores_n" not in {r["name"] for r in c.execute("PRAGMA table_info(ledger)")}
    fdb.ensure_schema(c)
    assert "chores_n" in {r["name"] for r in c.execute("PRAGMA table_info(ledger)")}
    rows = fdb.ledger_for(c, 7)
    assert [(r["cents"], r["chores_n"]) for r in rows] == [(360, None)]
    fdb.ensure_schema(c)                      # second boot: no-op, no crash
    assert fdb.ledger_for(c, 7) == rows
    c.close()


def test_migration_adds_ledger_left_cents_and_old_payouts_paid_everything(tmp_path):
    path = str(tmp_path / "old.db")
    c = fdb.connect(path)
    c.executescript("""
      CREATE TABLE ledger(
        id INTEGER PRIMARY KEY AUTOINCREMENT, person_id INTEGER NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('bonus','payout')),
        cents INTEGER NOT NULL, run_key TEXT, at_streak INTEGER,
        day TEXT NOT NULL, created_at TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '', chores_n INTEGER, UNIQUE(person_id, run_key, at_streak));
      INSERT INTO ledger(person_id, kind, cents, day, created_at, note, chores_n)
        VALUES(7, 'payout', 360, '2026-12-01', '2026-12-01T20:00:00+00:00', 'Paid', 12);""")
    c.commit()
    fdb.ensure_schema(c)
    rows = fdb.ledger_for(c, 7)
    assert [(r["cents"], r["chores_n"], r["left_cents"]) for r in rows] == [(360, 12, None)]
    from family_hub import rewards
    assert rewards.last_full_payout(rows)["id"] == rows[0]["id"]
    fdb.ensure_schema(c)                      # second boot: no-op, no crash
    assert fdb.ledger_for(c, 7) == rows
    c.close()


def test_a_brand_new_file_opened_by_several_threads_at_once(tmp_path):
    """A new hub's first requests arrive together. Without the lock about one
    round in fifty failed with "database is locked"."""
    import threading
    from family_hub import db as fdb
    failed = []

    def go(path, gate):
        gate.wait()
        try:
            fdb.connect(path).close()
        except Exception as e:      # noqa: BLE001 - whatever it is, it is the failure
            failed.append(repr(e))
    for n in range(300):
        gate = threading.Barrier(4)
        ts = [threading.Thread(target=go, args=(str(tmp_path / f"{n}.db"), gate)) for _ in range(4)]
        for th in ts:
            th.start()
        for th in ts:
            th.join()
    assert failed == []
