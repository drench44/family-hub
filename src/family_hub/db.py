"""SQLite storage for family-hub.

WAL mode, Row factory, thread-safe connection (the background sync thread and
request handlers share one process). Dates are stored as 'YYYY-MM-DD' TEXT and
timestamps as ISO-8601 TEXT. `rotation_order` is JSON-encoded in storage and
decoded on read; `kv` values are JSON-encoded blobs.
"""
from __future__ import annotations

import json
import logging
import sqlite3
import threading
from datetime import date, datetime, timedelta, timezone
from typing import Any

log = logging.getLogger("family_hub.db")

SCHEMA = """
CREATE TABLE IF NOT EXISTS people(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, color TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
  reminder_list_id TEXT,    -- caldav:<slug> of this person's iCloud chore list (P2)
  earns INTEGER NOT NULL DEFAULT 1,  -- chore wallet: 0 = streak only, no money
  birthday TEXT);           -- 'MM-DD' or 'YYYY-MM-DD' (birthdays.py), NULL = not given
CREATE TABLE IF NOT EXISTS chores(
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, icon TEXT NOT NULL DEFAULT '',
  schedule_kind TEXT NOT NULL CHECK(schedule_kind IN ('daily','days','once','interval')),
  days_mask INTEGER NOT NULL DEFAULT 0,
  week_interval INTEGER NOT NULL DEFAULT 1,   -- 'days': 1=weekly, 2=biweekly
  interval_days INTEGER,                       -- 'interval': every N days from epoch
  due_times TEXT NOT NULL DEFAULT '[]',        -- JSON ["HH:MM",...] -> iOS notifications
  assign_kind TEXT NOT NULL CHECK(assign_kind IN ('fixed','rotation')),
  fixed_person_id INTEGER, rotation_order TEXT NOT NULL DEFAULT '[]',
  rotation_epoch TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
  rotate_every TEXT NOT NULL DEFAULT 'turn',   -- rotation: 'turn' | 'week'
  kind TEXT NOT NULL DEFAULT 'house');         -- 'house' | 'personal' (chore wallet)
CREATE TABLE IF NOT EXISTS completions(
  chore_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  person_id INTEGER NOT NULL REFERENCES people(id),
  done_at TEXT NOT NULL, PRIMARY KEY(chore_id, date));
CREATE TABLE IF NOT EXISTS occurrence_log(
  date TEXT NOT NULL,
  chore_id INTEGER NOT NULL,
  person_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT '',
  rot INTEGER NOT NULL DEFAULT 0,
  covering_for INTEGER,   -- the away person this row is standing in for (P5)
  cents INTEGER NOT NULL DEFAULT 0,      -- what this row pays when done, frozen
  kind TEXT NOT NULL DEFAULT 'house',    -- the chore's kind when served, frozen
  earner INTEGER,   -- who is paid for this done row (NULL: person_id); see app._price_rows
  earning INTEGER NOT NULL DEFAULT 1,    -- 0: served while its owner was streak only, frozen
  PRIMARY KEY(date, chore_id));
-- Days the wall actually served (today frozen with a healthy away overlay),
-- even when nobody had anything that day. A day missing here was an outage:
-- the chore wallet counts it as neither kept nor missed.
CREATE TABLE IF NOT EXISTS served_days(date TEXT PRIMARY KEY);
-- The chore wallet's money record: streak bonuses and payouts. Chore earnings
-- are not rows here; they are summed from the log's frozen cents.
CREATE TABLE IF NOT EXISTS ledger(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('bonus','payout')),
  cents INTEGER NOT NULL,
  run_key TEXT,            -- bonus: which streak run paid it
  at_streak INTEGER,       -- bonus: the streak length it paid at
  day TEXT NOT NULL,       -- the house day it was paid on
  created_at TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  chores_n INTEGER,        -- payout: done house chores earned since launch, as paid
  left_cents INTEGER,      -- payout: what it left in the wallet (NULL or 0: it paid everything)
  UNIQUE(person_id, run_key, at_streak));
CREATE TABLE IF NOT EXISTS events(
  id TEXT NOT NULL, calendar_id TEXT NOT NULL, title TEXT NOT NULL,
  start_ts TEXT NOT NULL, end_ts TEXT NOT NULL, all_day INTEGER NOT NULL,
  updated TEXT,
  location TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
  color_id TEXT,
  PRIMARY KEY(calendar_id, id));
CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS laundry_log(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  machine TEXT NOT NULL,
  prev_phase TEXT,
  phase TEXT NOT NULL,
  status TEXT,
  finishes_at TEXT,
  status_since TEXT,
  note TEXT);
CREATE INDEX IF NOT EXISTS laundry_log_machine_ts
  ON laundry_log(machine, ts);
CREATE TABLE IF NOT EXISTS todos(
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  bucket TEXT NOT NULL CHECK(bucket IN ('now','soon','later')),
  created_at TEXT NOT NULL,
  done_at TEXT,
  done_date TEXT,
  sort INTEGER);   -- place in its list after a drag; NULL = never moved (oldest first)
-- Integrations registry: the runtime on/off state for each togglable data
-- source / tile ("extension"). The set of AVAILABLE integrations is computed
-- from config/env (integrations.available_integrations); this table only holds
-- the operator's enable/disable overlay, seeded enabled so an existing install
-- is unchanged. config_json is reserved for per-integration settings.
CREATE TABLE IF NOT EXISTS integrations(
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  config_json TEXT NOT NULL DEFAULT '{}',
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL);
-- CalDAV object store (the two-way foundation, TECHNICAL_DESIGN §5.1 / spec §5.2
-- / Fable rec 1). One row per iCloud VEVENT/VTODO OBJECT (not per expanded
-- occurrence), carrying the round-trip essentials writes need: uid + href +
-- etag/base_etag (optimistic concurrency), raw_ics (C1 fidelity), sequence, and
-- a sync_state outbox column. The read path still renders from `events`/kv for
-- now; this store is written from the first pull so a later write slice lands on
-- data that can already round-trip. sync_state: SYNCED | PENDING_CREATE |
-- PENDING_UPDATE | PENDING_DELETE.
CREATE TABLE IF NOT EXISTS cal_objects(
  id TEXT PRIMARY KEY,               -- collection_id + '/' + uid
  collection_id TEXT NOT NULL,       -- 'caldav:<slug>'
  comp_type TEXT NOT NULL,           -- 'VEVENT' | 'VTODO'
  uid TEXT NOT NULL,
  href TEXT,                         -- server resource URL (PUT/DELETE target)
  etag TEXT,                         -- last known server ETag
  base_etag TEXT,                    -- ETag a local edit was based on (If-Match)
  summary TEXT NOT NULL DEFAULT '',
  raw_ics TEXT,                      -- round-trip fidelity (C1)
  sequence INTEGER NOT NULL DEFAULT 0,
  last_modified TEXT,
  sync_state TEXT NOT NULL DEFAULT 'SYNCED',
  local_modified_at TEXT,
  sync_attempts INTEGER NOT NULL DEFAULT 0,
  sync_refusals INTEGER NOT NULL DEFAULT 0, -- lasting refusals only (parking)
  last_sync_error TEXT,
  local_rev INTEGER NOT NULL DEFAULT 0); -- fresh value on every queued wall change
-- The one counter local_rev values come from (one row, id = 1), so a revision
-- is never handed out twice, even to a row deleted and re-created under the
-- same id. Seeded in ensure_schema.
CREATE TABLE IF NOT EXISTS cal_rev(
  id INTEGER PRIMARY KEY CHECK (id = 1),
  n INTEGER NOT NULL);
-- Discovered CalDAV collections (Fable rec 2). One row per iCloud calendar /
-- reminders list, so the settings "calendar picker" has a persistent per-
-- collection visibility toggle (`enabled`) that survives sync, plus the metadata
-- the wall renders (display_name/color). ctag/sync_token are reserved for future
-- change detection.
CREATE TABLE IF NOT EXISTS caldav_collections(
  id TEXT PRIMARY KEY,               -- 'caldav:<slug>'
  comp_type TEXT NOT NULL,           -- 'VEVENT' | 'VTODO'
  display_name TEXT NOT NULL DEFAULT '',
  color TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  ctag TEXT,
  sync_token TEXT,
  last_seen_at TEXT);
-- Away/pause mode: a pure additive overlay on top of the frozen occurrence_log.
-- One row per away span for a person (open-ended while end_date is NULL, closed
-- once they're back). Never rewrites/deletes occurrence_log rows -- the plan
-- builder consults this table at render time via away_map() instead.
CREATE TABLE IF NOT EXISTS away_periods(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER NOT NULL REFERENCES people(id),
  start_date TEXT NOT NULL,
  end_date TEXT,
  backup_person_id INTEGER,
  created_at TEXT NOT NULL);
-- Chore mirror ledger (P3): one row per (chore occurrence) mirrored into a
-- person's iCloud list, mapping it to the cal_objects row + stable UID so the
-- reconcile can create/move/prune and two-way completion can map an iCloud
-- check-off back to (chore, date, person).
CREATE TABLE IF NOT EXISTS chore_mirror(
  chore_id INTEGER NOT NULL,
  date TEXT NOT NULL,                 -- occurrence date 'YYYY-MM-DD'
  person_id INTEGER NOT NULL,
  cal_object_id TEXT NOT NULL,        -- the cal_objects row we created
  uid TEXT NOT NULL,                  -- 'familyhub-chore-<id>-<date>'
  sig TEXT,                           -- content signature; reconcile re-pushes on drift
  PRIMARY KEY(chore_id, date));
"""

# Columns a caller may set through update_person / add_chore validation.
_PERSON_FIELDS = {"name", "color", "sort", "active", "reminder_list_id", "birthday"}
_CHORE_COLUMNS = {
    "title", "icon", "schedule_kind", "days_mask", "week_interval",
    "interval_days", "due_times", "assign_kind",
    "fixed_person_id", "rotation_order", "rotation_epoch", "sort", "active",
    "rotate_every", "kind",
}
_TODO_FIELDS = {"title", "bucket"}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# Turning a brand-new file into a WAL one fails with "database is locked" at once,
# whatever the busy timeout, when two threads do it together: one at a time.
_wal_lock = threading.Lock()


def connect(path: str) -> sqlite3.Connection:
    conn = sqlite3.connect(path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    with _wal_lock:
        conn.execute("PRAGMA journal_mode=WAL")
    # With per-thread connections (app._db) and the background sync thread, more
    # than one connection writes the same file. Give SQLite a busy timeout so a
    # writer waits for the lock instead of failing "database is locked" at once.
    conn.execute("PRAGMA busy_timeout=5000")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def ensure_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA)
    # in-place migration for DBs created before the event-detail columns
    # (2026-08-12: location/description/color_id feed the wall's event cards)
    existing = {r["name"] for r in conn.execute("PRAGMA table_info(events)")}
    for col, ddl in (("location", "TEXT NOT NULL DEFAULT ''"),
                     ("description", "TEXT NOT NULL DEFAULT ''"),
                     ("color_id", "TEXT")):
        if col not in existing:
            conn.execute(f"ALTER TABLE events ADD COLUMN {col} {ddl}")
    conn.commit()
    # 2026-08-16: events used a bare `id` PRIMARY KEY, but Google reuses one
    # event's id across every calendar it appears on, so the same event on two
    # configured family calendars produced a duplicate-id INSERT that aborted
    # the whole sync (issue #30). Rebuild with PRIMARY KEY(calendar_id, id) so
    # cross-calendar copies coexist. A DB created before this keeps its old PK
    # (CREATE TABLE IF NOT EXISTS never rewrites it) -> detect and rebuild.
    ev_pk = {r["name"]: r["pk"]
             for r in conn.execute("PRAGMA table_info(events)")}
    if ev_pk and ev_pk.get("id", 0) > 0 and ev_pk.get("calendar_id", 0) == 0:
        _rebuild_events_composite_pk(conn)
    # 2026-08-15: completions used to FK-reference chores(id), which made
    # deleting a chore impossible without also purging its history. Frozen
    # history keeps those rows, so rebuild the table without that FK.
    fk_parents = {r["table"]
                  for r in conn.execute("PRAGMA foreign_key_list(completions)")}
    if "chores" in fk_parents:
        _drop_completions_chore_fk(conn)
    # 2026-08-15: one-time chores added 'once' to the schedule_kind CHECK. A DB
    # created before that keeps its old CHECK (CREATE TABLE IF NOT EXISTS never
    # rewrites it), so a 'once' insert would fail the constraint. Rebuild the
    # table with the widened CHECK, preserving every chore row.
    chores_sql = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='chores'"
    ).fetchone()
    if chores_sql and "'once'" not in chores_sql["sql"]:
        _widen_chore_schedule_check(conn)
    # 2026-08-16: people/chores used INTEGER PRIMARY KEY without AUTOINCREMENT,
    # so SQLite reused a deleted row's id. completions/occurrence_log deliberately
    # keep frozen-history rows keyed by that id, so a new person/chore silently
    # inherited a deleted one's history (issue #31). Rebuild with AUTOINCREMENT so
    # ids are never reused. A DB created before this keeps its old id column, and
    # so does one the chores-widen rebuild just produced -> detect and rebuild.
    _people_ai = """CREATE TABLE people_new(
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, color TEXT NOT NULL,
      sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1)"""
    _chores_ai = """CREATE TABLE chores_new(
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT '',
      schedule_kind TEXT NOT NULL CHECK(schedule_kind IN ('daily','days','once')),
      days_mask INTEGER NOT NULL DEFAULT 0,
      assign_kind TEXT NOT NULL CHECK(assign_kind IN ('fixed','rotation')),
      fixed_person_id INTEGER, rotation_order TEXT NOT NULL DEFAULT '[]',
      rotation_epoch TEXT NOT NULL,
      sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1)"""
    for tbl, ddl, cols in (
            ("people", _people_ai, "id, name, color, sort, active"),
            ("chores", _chores_ai,
             "id, title, icon, schedule_kind, days_mask, assign_kind, "
             "fixed_person_id, rotation_order, rotation_epoch, sort, active")):
        row = conn.execute(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name=?",
            (tbl,)).fetchone()
        if row and "AUTOINCREMENT" not in row["sql"].upper():
            _rebuild_with_autoincrement(conn, tbl, ddl, cols)
    # 2026-08-18: richer routines — every-N-days ('interval' kind), biweekly
    # (week_interval), and due-time notifications (due_times). Adds three columns
    # and widens schedule_kind to allow 'interval'. A DB that already carries
    # AUTOINCREMENT + the 'once' CHECK went through neither rebuild above, so
    # migrate it here. Idempotent: skips once 'interval' is in the CHECK.
    chores_sql2 = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='chores'"
    ).fetchone()
    if chores_sql2 and "'interval'" not in chores_sql2["sql"]:
        _migrate_chores_routines(conn)
    # 2026-08-18: people gained reminder_list_id (their iCloud chore list, P2).
    # Nullable, so a plain additive ALTER is enough — no rebuild.
    ppl_cols = {r["name"] for r in conn.execute("PRAGMA table_info(people)")}
    if "reminder_list_id" not in ppl_cols:
        conn.execute("ALTER TABLE people ADD COLUMN reminder_list_id TEXT")
        conn.commit()
    # 2026-08-18: occurrence_log gained covering_for — which away person a row
    # is standing in for. Without it a frozen past day lost the "covering for
    # <name>" explanation the moment the away period ended. Nullable, so a plain
    # additive ALTER is enough; existing rows stay exactly as they were frozen
    # (NULL = "no covering info recorded"), never rewritten.
    occ_cols = {r["name"]
                for r in conn.execute("PRAGMA table_info(occurrence_log)")}
    if "covering_for" not in occ_cols:
        conn.execute("ALTER TABLE occurrence_log ADD COLUMN covering_for INTEGER")
        conn.commit()
    # 2026-09-22: cal_objects gained local_rev, a fresh value from the cal_rev
    # counter on every queued wall change. The iCloud push compares it after an
    # upload so a wall edit that landed mid-upload is not marked SYNCED and
    # lost. Additive ALTER with a default; existing rows start at 0.
    cal_cols = {r["name"] for r in conn.execute("PRAGMA table_info(cal_objects)")}
    if "local_rev" not in cal_cols:
        conn.execute("ALTER TABLE cal_objects ADD COLUMN local_rev "
                     "INTEGER NOT NULL DEFAULT 0")
        conn.commit()
    # 2026-09-23: cal_objects gained sync_refusals, the count of lasting
    # refusals alone. Transient failures had raised the shared attempt count
    # to one short of parking, so a single refusal after them parked the row.
    # Additive ALTER with a default; existing rows start at 0.
    if "sync_refusals" not in cal_cols:
        conn.execute("ALTER TABLE cal_objects ADD COLUMN sync_refusals "
                     "INTEGER NOT NULL DEFAULT 0")
        conn.commit()
    # 2026-10-19: chores gained rotate_every, when a rotation passes the turn
    # on: 'turn' (every time the chore comes up, the old and default
    # behavior) or 'week' (one person all week, the next person next week).
    # Additive ALTER with the old behavior as the default, so every existing
    # rotation keeps its exact schedule.
    chore_cols = {r["name"] for r in conn.execute("PRAGMA table_info(chores)")}
    if "rotate_every" not in chore_cols:
        conn.execute("ALTER TABLE chores ADD COLUMN rotate_every TEXT NOT NULL "
                     "DEFAULT 'turn'")
        conn.commit()
    # 2026-10-19: todos gained sort, an item's place in its list once someone
    # drags it there. NULL (every existing row) keeps the old oldest-first
    # order, after any item that was placed by hand.
    todo_cols = {r["name"] for r in conn.execute("PRAGMA table_info(todos)")}
    if "sort" not in todo_cols:
        conn.execute("ALTER TABLE todos ADD COLUMN sort INTEGER")
        conn.commit()
    # 2026-11-26: the chore wallet. chores.kind says whether a chore is a house
    # chore (earns, counts for the streak) or a personal goal; the log freezes
    # each row's kind and what it paid (cents) so re-tagging a chore or changing
    # the rate never rewrites the past. Old rows read as unpaid house rows:
    # money starts on the day the wallet is turned on. served_days is seeded
    # from the days the log already holds. All additive; a second boot no-ops.
    if "kind" not in chore_cols:
        conn.execute("ALTER TABLE chores ADD COLUMN kind TEXT NOT NULL "
                     "DEFAULT 'house'")
        conn.commit()
    occ_cols = {r["name"]
                for r in conn.execute("PRAGMA table_info(occurrence_log)")}
    if "cents" not in occ_cols:
        conn.execute("ALTER TABLE occurrence_log ADD COLUMN cents INTEGER "
                     "NOT NULL DEFAULT 0")
        conn.commit()
    if "kind" not in occ_cols:
        conn.execute("ALTER TABLE occurrence_log ADD COLUMN kind TEXT "
                     "NOT NULL DEFAULT 'house'")
        conn.execute("INSERT OR IGNORE INTO served_days(date) "
                     "SELECT DISTINCT date FROM occurrence_log")
        conn.commit()
    if "earner" not in occ_cols:
        conn.execute("ALTER TABLE occurrence_log ADD COLUMN earner INTEGER")
        conn.commit()
    # The chore wallet's per-person "Earns money" switch, and each served
    # row's frozen copy of it. Both default to 1, so an upgraded household
    # earns exactly as before and no row frozen earlier changes.
    if "earning" not in occ_cols:
        conn.execute("ALTER TABLE occurrence_log ADD COLUMN earning INTEGER "
                     "NOT NULL DEFAULT 1")
        conn.commit()
    if "earns" not in {r["name"] for r in conn.execute("PRAGMA table_info(people)")}:
        conn.execute("ALTER TABLE people ADD COLUMN earns INTEGER NOT NULL DEFAULT 1")
        conn.commit()
    if "birthday" not in {r["name"] for r in conn.execute("PRAGMA table_info(people)")}:
        conn.execute("ALTER TABLE people ADD COLUMN birthday TEXT")
        conn.commit()
    # A payout keeps the chore count it paid for, so the wallet summary can
    # count the chores since it (NULL on payouts made before this column).
    if "chores_n" not in {r["name"] for r in conn.execute("PRAGMA table_info(ledger)")}:
        conn.execute("ALTER TABLE ledger ADD COLUMN chores_n INTEGER")
        conn.commit()
    # What a part payout left in the wallet (NULL on payouts made before part
    # payouts existed: every one of those paid everything).
    if "left_cents" not in {r["name"] for r in conn.execute("PRAGMA table_info(ledger)")}:
        conn.execute("ALTER TABLE ledger ADD COLUMN left_cents INTEGER")
        conn.commit()
    # Seed the local_rev counter once, above any revision already stored.
    conn.execute("INSERT OR IGNORE INTO cal_rev(id, n) "
                 "SELECT 1, COALESCE(MAX(local_rev), 0) FROM cal_objects")
    conn.commit()


def _drop_completions_chore_fk(conn: sqlite3.Connection) -> None:
    """Rebuild `completions` without its legacy FK to chores(id), preserving
    every row, as ONE atomic transaction. An interrupted rebuild (crash, power
    loss, disk-full) rolls back whole, so the family's completion history is
    never half-migrated or lost and the next boot retries from a clean slate.

    Not `executescript` (which force-commits each statement, defeating the
    transaction) and not `with conn:` alone — FK enforcement can't toggle
    inside a transaction, so it is set around an explicit BEGIN/COMMIT with the
    connection in autocommit mode. The leading DROP IF EXISTS clears any
    completions_new stranded by a pre-atomic crash, so a retry can't wedge on a
    duplicate CREATE."""
    prior_iso = conn.isolation_level
    try:
        conn.isolation_level = None        # explicit BEGIN/COMMIT/ROLLBACK are ours
        conn.execute("PRAGMA foreign_keys=OFF")
        conn.execute("BEGIN")
        conn.execute("DROP TABLE IF EXISTS completions_new")
        conn.execute("""CREATE TABLE completions_new(
                          chore_id INTEGER NOT NULL,
                          date TEXT NOT NULL,
                          person_id INTEGER NOT NULL REFERENCES people(id),
                          done_at TEXT NOT NULL, PRIMARY KEY(chore_id, date))""")
        conn.execute("INSERT INTO completions_new SELECT * FROM completions")
        conn.execute("DROP TABLE completions")
        conn.execute("ALTER TABLE completions_new RENAME TO completions")
        conn.execute("COMMIT")
    except Exception:
        # roll back only if BEGIN actually opened a transaction, so a failure
        # BEFORE it (e.g. the PRAGMA) doesn't mask itself with "no transaction"
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    finally:
        # always restore FK enforcement and the connection's transaction mode,
        # even if the rebuild raised before/inside the transaction
        conn.execute("PRAGMA foreign_keys=ON")
        conn.isolation_level = prior_iso


def _widen_chore_schedule_check(conn: sqlite3.Connection) -> None:
    """Rebuild `chores` so its schedule_kind CHECK also allows 'once', keeping
    every existing row, as ONE atomic transaction. SQLite can't ALTER a CHECK
    constraint in place, so the table is recreated. Same crash-safety contract
    as _drop_completions_chore_fk: an interrupted rebuild (crash, power loss)
    rolls back whole and the next boot retries from a clean slate, and the
    leading DROP IF EXISTS clears any chores_new stranded by a prior crash.

    FK enforcement is turned OFF around the swap: completions/occurrence_log no
    longer FK-reference chores(id) (see _drop_completions_chore_fk), but a DB
    old enough to predate the 'once' CHECK may still carry that legacy FK, and
    dropping the parent under enforcement would fail."""
    prior_iso = conn.isolation_level
    try:
        conn.isolation_level = None        # explicit BEGIN/COMMIT/ROLLBACK are ours
        conn.execute("PRAGMA foreign_keys=OFF")
        conn.execute("BEGIN")
        conn.execute("DROP TABLE IF EXISTS chores_new")
        conn.execute("""CREATE TABLE chores_new(
          id INTEGER PRIMARY KEY, title TEXT NOT NULL,
          icon TEXT NOT NULL DEFAULT '',
          schedule_kind TEXT NOT NULL
            CHECK(schedule_kind IN ('daily','days','once')),
          days_mask INTEGER NOT NULL DEFAULT 0,
          assign_kind TEXT NOT NULL CHECK(assign_kind IN ('fixed','rotation')),
          fixed_person_id INTEGER, rotation_order TEXT NOT NULL DEFAULT '[]',
          rotation_epoch TEXT NOT NULL,
          sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1)""")
        conn.execute("""INSERT INTO chores_new(
          id, title, icon, schedule_kind, days_mask, assign_kind,
          fixed_person_id, rotation_order, rotation_epoch, sort, active)
          SELECT id, title, icon, schedule_kind, days_mask, assign_kind,
          fixed_person_id, rotation_order, rotation_epoch, sort, active
          FROM chores""")
        conn.execute("DROP TABLE chores")
        conn.execute("ALTER TABLE chores_new RENAME TO chores")
        conn.execute("COMMIT")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    finally:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.isolation_level = prior_iso


def _migrate_chores_routines(conn: sqlite3.Connection) -> None:
    """Rebuild `chores` with the richer-routine columns (week_interval,
    interval_days, due_times) and the widened schedule_kind CHECK ('interval'),
    preserving every row (new columns take their defaults), as ONE atomic
    transaction — same crash-safety contract as _widen_chore_schedule_check. Keeps
    AUTOINCREMENT so a DB that already earned it never regresses to id reuse."""
    prior_iso = conn.isolation_level
    try:
        conn.isolation_level = None        # explicit BEGIN/COMMIT/ROLLBACK are ours
        conn.execute("PRAGMA foreign_keys=OFF")
        conn.execute("BEGIN")
        conn.execute("DROP TABLE IF EXISTS chores_new")
        conn.execute("""CREATE TABLE chores_new(
          id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
          icon TEXT NOT NULL DEFAULT '',
          schedule_kind TEXT NOT NULL
            CHECK(schedule_kind IN ('daily','days','once','interval')),
          days_mask INTEGER NOT NULL DEFAULT 0,
          week_interval INTEGER NOT NULL DEFAULT 1,
          interval_days INTEGER,
          due_times TEXT NOT NULL DEFAULT '[]',
          assign_kind TEXT NOT NULL CHECK(assign_kind IN ('fixed','rotation')),
          fixed_person_id INTEGER, rotation_order TEXT NOT NULL DEFAULT '[]',
          rotation_epoch TEXT NOT NULL,
          sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1)""")
        conn.execute("""INSERT INTO chores_new(
          id, title, icon, schedule_kind, days_mask, assign_kind,
          fixed_person_id, rotation_order, rotation_epoch, sort, active)
          SELECT id, title, icon, schedule_kind, days_mask, assign_kind,
          fixed_person_id, rotation_order, rotation_epoch, sort, active
          FROM chores""")
        conn.execute("DROP TABLE chores")
        conn.execute("ALTER TABLE chores_new RENAME TO chores")
        conn.execute("COMMIT")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    finally:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.isolation_level = prior_iso


def _rebuild_events_composite_pk(conn: sqlite3.Connection) -> None:
    """Rebuild `events` with PRIMARY KEY(calendar_id, id) instead of a bare `id`
    PK, so the same event id on two configured calendars no longer collides
    (issue #30). Same atomic-rebuild contract as _drop_completions_chore_fk: an
    interrupted rebuild rolls back whole and the next boot retries from a clean
    slate, and the leading DROP IF EXISTS clears any events_new stranded by a
    prior crash. Old rows carried a globally-unique id, so no dedup is needed."""
    prior_iso = conn.isolation_level
    try:
        conn.isolation_level = None        # explicit BEGIN/COMMIT/ROLLBACK are ours
        conn.execute("PRAGMA foreign_keys=OFF")
        conn.execute("BEGIN")
        conn.execute("DROP TABLE IF EXISTS events_new")
        conn.execute("""CREATE TABLE events_new(
          id TEXT NOT NULL, calendar_id TEXT NOT NULL, title TEXT NOT NULL,
          start_ts TEXT NOT NULL, end_ts TEXT NOT NULL, all_day INTEGER NOT NULL,
          updated TEXT,
          location TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
          color_id TEXT,
          PRIMARY KEY(calendar_id, id))""")
        conn.execute("""INSERT INTO events_new(
          id, calendar_id, title, start_ts, end_ts, all_day, updated,
          location, description, color_id)
          SELECT id, calendar_id, title, start_ts, end_ts, all_day, updated,
          location, description, color_id FROM events""")
        conn.execute("DROP TABLE events")
        conn.execute("ALTER TABLE events_new RENAME TO events")
        conn.execute("COMMIT")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    finally:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.isolation_level = prior_iso


def _rebuild_with_autoincrement(conn: sqlite3.Connection, table: str,
                                create_ddl: str, cols: str) -> None:
    """Rebuild `table` (people/chores) so its INTEGER PRIMARY KEY is
    AUTOINCREMENT, preserving every row and its id (issue #31). `create_ddl` must
    create `<table>_new`; `cols` is the shared column list. Same atomic-rebuild
    contract as the other helpers. After the swap the AUTOINCREMENT counter
    (sqlite_sequence) is pinned to the max preserved id, so the next insert is
    max+1 and never a reused id — independent of whether this SQLite propagates
    sqlite_sequence across the RENAME."""
    prior_iso = conn.isolation_level
    try:
        conn.isolation_level = None        # explicit BEGIN/COMMIT/ROLLBACK are ours
        conn.execute("PRAGMA foreign_keys=OFF")
        conn.execute("BEGIN")
        conn.execute(f"DROP TABLE IF EXISTS {table}_new")
        conn.execute(create_ddl)                       # creates <table>_new (AUTOINCREMENT)
        conn.execute(f"INSERT INTO {table}_new({cols}) SELECT {cols} FROM {table}")
        conn.execute(f"DROP TABLE {table}")
        conn.execute(f"ALTER TABLE {table}_new RENAME TO {table}")
        conn.execute("DELETE FROM sqlite_sequence WHERE name IN (?, ?)",
                     (table, f"{table}_new"))
        conn.execute(
            "INSERT INTO sqlite_sequence(name, seq) "
            f"SELECT ?, COALESCE(MAX(id), 0) FROM {table}", (table,))
        conn.execute("COMMIT")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    finally:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.isolation_level = prior_iso


# --- people ---------------------------------------------------------------

def add_person(conn, name: str, color: str, birthday: str | None = None) -> int:
    with conn:
        cur = conn.execute(
            "INSERT INTO people(name, color, birthday) VALUES(?, ?, ?)",
            (name, color, birthday))
    return int(cur.lastrowid)


def list_people(conn, include_inactive: bool = False) -> list[dict]:
    sql = "SELECT * FROM people"
    if not include_inactive:
        sql += " WHERE active = 1"
    sql += " ORDER BY sort, id"
    return [dict(r) for r in conn.execute(sql)]


def update_person(conn, pid: int, **fields) -> None:
    cols = {k: v for k, v in fields.items() if k in _PERSON_FIELDS}
    if not cols:
        return
    assignments = ", ".join(f"{k} = ?" for k in cols)
    with conn:
        conn.execute(f"UPDATE people SET {assignments} WHERE id = ?",
                     (*cols.values(), pid))


def get_person_earns(conn, pid: int) -> bool | None:
    """The chore wallet's "Earns money" switch for ``pid`` (None: no such
    person). Off means streak only: no money, no bonus."""
    row = conn.execute("SELECT earns FROM people WHERE id = ?", (pid,)).fetchone()
    return None if row is None else bool(row["earns"])


def set_person_earns(conn, pid: int, earns: bool) -> bool:
    """Set the switch; False when there is no such person. Kept out of
    update_person on purpose: changing it is a parent action (the PIN),
    and the people editor has no PIN."""
    with conn:
        cur = conn.execute("UPDATE people SET earns = ? WHERE id = ?",
                           (1 if earns else 0, pid))
    return cur.rowcount > 0


def delete_person(conn, pid: int) -> bool:
    """Hard-delete a person, history-safe, as ONE transaction. Their live
    check-offs (completions) are removed — required anyway to clear the
    completions -> people(id) FK, except a check-off they made on someone
    else's chore, which passes to that chore's owner. They're stripped from
    every chore's assignment: dropped from any rotation_order, and a fixed
    assignment to them nulled (the chore then goes unassigned until
    reassigned; the chores edit mode lists it under "No one to do these"). The frozen
    occurrence_log is deliberately left untouched — past days keep their
    snapshot — but those rows won't render once the person is gone, since the
    day plan only builds cards for current people. Returns True if the person
    existed. All-or-nothing: an interrupted delete rolls back whole rather than
    stranding a person half-removed from their rotations."""
    with conn:
        if conn.execute("SELECT 1 FROM people WHERE id = ?",
                        (pid,)).fetchone() is None:
            return False
        for ch in conn.execute(
                "SELECT id, rotation_order FROM chores").fetchall():
            order = json.loads(ch["rotation_order"])
            if pid in order:
                conn.execute(
                    "UPDATE chores SET rotation_order = ? WHERE id = ?",
                    (json.dumps([x for x in order if x != pid]), ch["id"]))
        conn.execute("UPDATE chores SET fixed_person_id = NULL "
                     "WHERE fixed_person_id = ?", (pid,))
        # A check-off this person made on SOMEONE ELSE'S chore (covering, or a
        # sibling tapping it) is that owner's completed day: hand it to the
        # owner the log recorded instead of deleting it, or the owner's past
        # streak breaks (review, 2026-09-22). Only their own are removed.
        conn.execute(
            "UPDATE completions SET person_id = ("
            "  SELECT o.person_id FROM occurrence_log o"
            "  WHERE o.date = completions.date AND o.chore_id = completions.chore_id)"
            " WHERE person_id = ? AND EXISTS ("
            "  SELECT 1 FROM occurrence_log o JOIN people p ON p.id = o.person_id"
            "  WHERE o.date = completions.date AND o.chore_id = completions.chore_id"
            "  AND o.person_id != ?)", (pid, pid))
        conn.execute("DELETE FROM completions WHERE person_id = ?", (pid,))
        conn.execute("DELETE FROM away_periods WHERE person_id = ?", (pid,))
        conn.execute("UPDATE away_periods SET backup_person_id = NULL "
                     "WHERE backup_person_id = ?", (pid,))
        conn.execute("DELETE FROM people WHERE id = ?", (pid,))
        return True


# --- away periods -----------------------------------------------------------
# Additive overlay: rows here mark a person away for a date span, with an
# optional backup assignee. Never touches occurrence_log (frozen history) --
# consumers fold this in at render/plan time via away_map().

_AWAY_FIELDS = {"start_date", "end_date", "backup_person_id"}


def add_away_period(conn, person_id: int, start_date: str,
                    end_date: str | None = None,
                    backup_person_id: int | None = None) -> int:
    with conn:
        cur = conn.execute(
            "INSERT INTO away_periods(person_id, start_date, end_date, "
            "backup_person_id, created_at) VALUES(?, ?, ?, ?, ?)",
            (person_id, start_date, end_date, backup_person_id, _now_iso()))
    return int(cur.lastrowid)


def get_away_period(conn, period_id: int) -> dict | None:
    r = conn.execute("SELECT * FROM away_periods WHERE id = ?",
                     (period_id,)).fetchone()
    return dict(r) if r is not None else None


def close_away_period(conn, period_id: int, end_date: str) -> bool:
    with conn:
        cur = conn.execute("UPDATE away_periods SET end_date = ? WHERE id = ?",
                           (end_date, period_id))
    return cur.rowcount > 0


def update_away_period(conn, period_id: int, **fields) -> bool:
    cols = {k: v for k, v in fields.items() if k in _AWAY_FIELDS}
    if not cols:
        return get_away_period(conn, period_id) is not None
    assignments = ", ".join(f"{k} = ?" for k in cols)
    with conn:
        cur = conn.execute(f"UPDATE away_periods SET {assignments} WHERE id = ?",
                           (*cols.values(), period_id))
    return cur.rowcount > 0


def delete_away_period(conn, period_id: int) -> bool:
    with conn:
        if conn.execute("SELECT 1 FROM away_periods WHERE id = ?",
                        (period_id,)).fetchone() is None:
            return False
        conn.execute("DELETE FROM away_periods WHERE id = ?", (period_id,))
        return True


def apply_away_changes(conn, *, inserts=(), updates=(), deletes=()) -> list[int]:
    """Apply a whole trip edit in ONE transaction: new periods, field updates
    and removals land together or not at all. A trip touches several people;
    a half-written one (some marked away, some not) would leave the wall
    showing a trip nobody planned. Returns the new period ids, in order.

    inserts: dicts with person_id, start_date, end_date, backup_person_id.
    updates: (period_id, {field: value}) pairs, fields from _AWAY_FIELDS.
    deletes: period ids.

    Strict on purpose: an unknown field or a period id that no longer exists
    raises ValueError and rolls the whole change back, rather than writing
    the rest and reporting success for a trip that is only partly saved."""
    new_ids = []
    with conn:
        for pid in deletes:
            cur = conn.execute("DELETE FROM away_periods WHERE id = ?", (pid,))
            if cur.rowcount != 1:
                raise ValueError(f"no away period {pid} to delete")
        for period_id, fields in updates:
            unknown = set(fields) - _AWAY_FIELDS
            if unknown:
                raise ValueError(f"not an away period field: {sorted(unknown)}")
            if not fields:
                continue
            assignments = ", ".join(f"{k} = ?" for k in fields)
            cur = conn.execute(f"UPDATE away_periods SET {assignments} WHERE id = ?",
                               (*fields.values(), period_id))
            if cur.rowcount != 1:
                raise ValueError(f"no away period {period_id} to update")
        for r in inserts:
            cur = conn.execute(
                "INSERT INTO away_periods(person_id, start_date, end_date, "
                "backup_person_id, created_at) VALUES(?, ?, ?, ?, ?)",
                (r["person_id"], r["start_date"], r.get("end_date"),
                 r.get("backup_person_id"), _now_iso()))
            new_ids.append(int(cur.lastrowid))
    return new_ids


def list_away_periods(conn, include_closed: bool = True) -> list[dict]:
    sql = "SELECT * FROM away_periods"
    if not include_closed:
        sql += " WHERE end_date IS NULL"
    sql += " ORDER BY start_date, id"
    return [dict(r) for r in conn.execute(sql)]


def away_map(conn, from_date: str, to_date: str) -> dict[int, dict]:
    """Per person within [from_date, to_date]: the set of away date strings and
    the effective backup person id for each of those dates. Interval expansion
    is clipped to the window; an open-ended period (end_date NULL) is treated
    as running through to_date."""
    lo = date.fromisoformat(from_date)
    hi = date.fromisoformat(to_date)
    out: dict[int, dict] = {}
    # ORDER BY makes overlapping rows resolve deterministically: rows are folded
    # in start_date/id order, so a later row wins the backup_on assignment for
    # any date the two share.
    for r in conn.execute(
            "SELECT * FROM away_periods ORDER BY start_date, id"):
        # Fault isolation: one corrupt date string (bad row) must not disable
        # away for the whole household -- skip only that row, keep the rest.
        try:
            start = date.fromisoformat(r["start_date"])
            end = date.fromisoformat(r["end_date"]) if r["end_date"] else hi
        except (ValueError, TypeError):
            log.warning("away_map: skipping period id=%s person_id=%s with "
                        "unparseable dates (start=%r end=%r)",
                        r["id"], r["person_id"], r["start_date"], r["end_date"])
            continue
        a = max(start, lo)
        b = min(end, hi)
        if a > b:
            continue
        info = out.setdefault(r["person_id"], {"dates": set(), "backup_on": {}})
        d = a
        while d <= b:
            ds = d.isoformat()
            info["dates"].add(ds)
            info["backup_on"][ds] = r["backup_person_id"]
            d += timedelta(days=1)
    return out


# --- chores ---------------------------------------------------------------

def add_chore(conn, *, title, icon, schedule_kind, days_mask, assign_kind,
              fixed_person_id, rotation_order, rotation_epoch,
              week_interval=1, interval_days=None, due_times=None,
              rotate_every="turn", kind="house") -> int:
    with conn:
        cur = conn.execute(
            """INSERT INTO chores(title, icon, schedule_kind, days_mask, week_interval,
                                  interval_days, due_times, assign_kind,
                                  fixed_person_id, rotation_order, rotation_epoch,
                                  rotate_every, kind)
               VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (title, icon, schedule_kind, days_mask, week_interval, interval_days,
             json.dumps(due_times or []), assign_kind, fixed_person_id,
             json.dumps(rotation_order), rotation_epoch, rotate_every, kind))
    return int(cur.lastrowid)


def _chore_row(r: sqlite3.Row) -> dict:
    d = dict(r)
    d["rotation_order"] = json.loads(d["rotation_order"])
    d["due_times"] = json.loads(d.get("due_times") or "[]")
    return d


def list_chores(conn, include_inactive: bool = False) -> list[dict]:
    sql = "SELECT * FROM chores"
    if not include_inactive:
        sql += " WHERE active = 1"
    sql += " ORDER BY sort, id"
    return [_chore_row(r) for r in conn.execute(sql)]


def update_chore(conn, cid: int, **fields) -> None:
    cols = {k: v for k, v in fields.items() if k in _CHORE_COLUMNS}
    if not cols:
        return
    if "rotation_order" in cols:
        cols["rotation_order"] = json.dumps(cols["rotation_order"])
    if "due_times" in cols:
        cols["due_times"] = json.dumps(cols["due_times"] or [])
    assignments = ", ".join(f"{k} = ?" for k in cols)
    with conn:
        conn.execute(f"UPDATE chores SET {assignments} WHERE id = ?",
                     (*cols.values(), cid))


def delete_chore(conn, cid: int) -> bool:
    """Delete a chore definition. Its completion and occurrence-log rows are
    KEPT — history is frozen; deletion only removes the chore from today
    onward (today's log rows drop out on the next day-plan write). Returns
    True if it existed."""
    with conn:
        cur = conn.execute("DELETE FROM chores WHERE id = ?", (cid,))
        return cur.rowcount > 0


# --- occurrence log (frozen chore history) --------------------------------
#
# One row per (date, chore) the wall actually served: who it was assigned to
# and the display snapshot (title/icon/rot). Past days render from these rows,
# never from live chore definitions, so edits and deletions can't rewrite
# history. No FKs on purpose — rows must outlive their chore.

def _log_row(r: sqlite3.Row) -> dict:
    return dict(r)


_LOG_INSERT = ("INSERT INTO occurrence_log(date, chore_id, person_id, title, "
               "icon, rot, covering_for, cents, kind, earner, earning) "
               "VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")


def _log_values(date: str, r: dict) -> tuple:
    """One log row's values. A caller that knows nothing of the wallet (the
    legacy backfill, wallet off) writes an unpaid house row. ``earning`` 0
    marks a row served while its owner was streak only."""
    return (date, r["chore_id"], r["person_id"], r["title"], r["icon"],
            r["rot"], r.get("covering_for"), int(r.get("cents") or 0),
            r.get("kind") or "house", r.get("earner"),
            0 if r.get("earning", 1) in (0, False) else 1)


def replace_day_log(conn, date: str, rows: list[dict], commit: bool = True) -> None:
    """Freeze ``date``'s plan: fully replace that day's log rows. With
    ``commit`` False the caller owns the transaction (and its lock)."""
    def write():
        conn.execute("DELETE FROM occurrence_log WHERE date = ?", (date,))
        conn.executemany(
            _LOG_INSERT, [_log_values(date, r) for r in rows])
    if not commit:
        write()
        return
    with conn:
        write()


def day_log(conn, date: str) -> list[dict]:
    rows = conn.execute(
        "SELECT * FROM occurrence_log WHERE date = ? ORDER BY chore_id",
        (date,))
    return [_log_row(r) for r in rows]


def logs_between(conn, date_from: str, date_to: str) -> list[dict]:
    rows = conn.execute(
        "SELECT * FROM occurrence_log WHERE date >= ? AND date <= ? "
        "ORDER BY date, chore_id", (date_from, date_to))
    return [_log_row(r) for r in rows]


def log_row(conn, chore_id: int, date: str) -> dict | None:
    r = conn.execute(
        "SELECT * FROM occurrence_log WHERE chore_id = ? AND date = ?",
        (chore_id, date)).fetchone()
    return _log_row(r) if r is not None else None


def backfill_occurrence_log(conn, day_rows: list, done_flag_key: str) -> None:
    """Insert reconstructed occurrence-log rows for many days AND set the
    backfill-done kv flag in ONE transaction — all-or-nothing. An interrupted
    legacy-upgrade backfill therefore rolls back whole and re-runs from scratch
    on the next boot, instead of freezing a partial history (whose missing days
    would read as rest days and silently inflate streaks). ``day_rows`` is a
    list of (date, rows) where each row has the plan_rows shape."""
    with conn:   # single transaction: every day + the flag, or nothing
        for date, rows in day_rows:
            conn.executemany(
                _LOG_INSERT, [_log_values(date, r) for r in rows])
        conn.execute("INSERT OR REPLACE INTO kv(key, value) VALUES(?, ?)",
                     (done_flag_key, json.dumps(True)))


def mark_served(conn, date: str) -> None:
    """Record that the wall served ``date`` (see the served_days table)."""
    with conn:
        conn.execute("INSERT OR IGNORE INTO served_days(date) VALUES(?)", (date,))


def served_between(conn, date_from: str, date_to: str) -> set[str]:
    return {r["date"] for r in conn.execute(
        "SELECT date FROM served_days WHERE date >= ? AND date <= ?",
        (date_from, date_to))}


# --- chore wallet ledger ----------------------------------------------------

def add_ledger(conn, *, person_id: int, kind: str, cents: int, day: str,
               run_key: str | None = None, at_streak: int | None = None,
               note: str = "") -> int | None:
    """Write one bonus or payout. A bonus is keyed by (person, run, streak
    length): a second write of the same bonus returns None and changes
    nothing, so an award that runs on every poll can never pay twice.
    Payouts carry no run key; SQLite treats NULLs as distinct, so each
    payout is its own row."""
    with conn:
        cur = conn.execute(
            "INSERT OR IGNORE INTO ledger(person_id, kind, cents, run_key, "
            "at_streak, day, created_at, note) VALUES(?, ?, ?, ?, ?, ?, ?, ?)",
            (person_id, kind, int(cents), run_key, at_streak, day, _now_iso(),
             note))
    return int(cur.lastrowid) if cur.rowcount else None


def ledger_for(conn, person_id: int | None = None) -> list[dict]:
    sql, args = "SELECT * FROM ledger", ()
    if person_id is not None:
        sql, args = sql + " WHERE person_id = ?", (person_id,)
    return [dict(r) for r in conn.execute(sql + " ORDER BY id", args)]


# --- completions ----------------------------------------------------------

def set_completion(conn, chore_id: int, date: str, person_id: int) -> None:
    with conn:
        conn.execute(
            "INSERT OR REPLACE INTO completions(chore_id, date, person_id, done_at) "
            "VALUES(?, ?, ?, ?)",
            (chore_id, date, person_id, _now_iso()))


def completion_times(conn, date: str) -> dict[int, str]:
    """{chore_id: done_at} for the chores done on ``date``."""
    return {r["chore_id"]: r["done_at"] for r in conn.execute(
        "SELECT chore_id, done_at FROM completions WHERE date = ?", (date,))}


def clear_completion(conn, chore_id: int, date: str) -> None:
    with conn:
        conn.execute("DELETE FROM completions WHERE chore_id = ? AND date = ?",
                     (chore_id, date))


def completion_exists(conn, chore_id: int, date: str) -> bool:
    return conn.execute(
        "SELECT 1 FROM completions WHERE chore_id = ? AND date = ?",
        (chore_id, date)).fetchone() is not None


def completions_between(conn, date_from: str, date_to: str) -> list[dict]:
    rows = conn.execute(
        "SELECT chore_id, date, person_id FROM completions "
        "WHERE date >= ? AND date <= ? ORDER BY date, chore_id",
        (date_from, date_to))
    return [dict(r) for r in rows]


# --- todos ----------------------------------------------------------------

def add_todo(conn, title: str, bucket: str) -> int:
    with conn:
        cur = conn.execute(
            "INSERT INTO todos(title, bucket, created_at) VALUES(?, ?, ?)",
            (title, bucket, _now_iso()))
    return int(cur.lastrowid)


def list_todos(conn) -> list[dict]:
    rows = conn.execute("SELECT * FROM todos ORDER BY created_at, id")
    return [dict(r) for r in rows]


def update_todo(conn, tid: int, **fields) -> None:
    cols = {k: v for k, v in fields.items() if k in _TODO_FIELDS}
    if not cols:
        return
    assignments = ", ".join(f"{k} = ?" for k in cols)
    with conn:
        conn.execute(f"UPDATE todos SET {assignments} WHERE id = ?",
                     (*cols.values(), tid))


def _bucket_order(conn, bucket: str) -> list[int]:
    """The open items of one list in the order the wall shows them: placed
    items by their sort, then never-moved items oldest first (the same key as
    todos.group)."""
    rows = conn.execute(
        "SELECT id FROM todos WHERE bucket = ? AND done_at IS NULL "
        "ORDER BY sort IS NULL, sort, created_at, id", (bucket,))
    return [r["id"] for r in rows]


def move_todo(conn, tid: int, bucket: str, title: str | None = None) -> None:
    """Move one item to the END of another list (a "Move to Soon" tap),
    renaming it too when `title` is given, in one transaction. The target
    list's open items are numbered first, in the order they show, so the
    moved item lands last instead of slotting in by its creation date."""
    with conn:
        if title is not None:
            conn.execute("UPDATE todos SET title = ? WHERE id = ?", (title, tid))
        order = [i for i in _bucket_order(conn, bucket) if i != tid] + [tid]
        for n, i in enumerate(order):
            conn.execute("UPDATE todos SET bucket = ?, sort = ? WHERE id = ?",
                         (bucket, n, i))


def place_todos(conn, bucket: str, ids: list[int]) -> None:
    """Put the given items into `bucket` in exactly this order (a drag and
    drop), then number the list's other open items after them in the order
    they showed, so an item the dragging device never saw (added elsewhere
    meanwhile) can't tie with a new place. One transaction: a half-applied
    reorder would shuffle the list."""
    with conn:
        rest = [i for i in _bucket_order(conn, bucket) if i not in set(ids)]
        for n, i in enumerate(list(ids) + rest):
            conn.execute("UPDATE todos SET bucket = ?, sort = ? WHERE id = ?",
                         (bucket, n, i))


def get_todo(conn, tid: int) -> dict | None:
    r = conn.execute("SELECT * FROM todos WHERE id = ?", (tid,)).fetchone()
    return dict(r) if r is not None else None


# Finished to-dos are restorable for 30 days (todos.recent_done); keep them
# twice that, then drop them so the table doesn't grow forever.
TODO_DONE_KEEP_DAYS = 60


def set_todo_done(conn, tid: int, done_date: str) -> None:
    """Check a to-do off, and drop items finished more than
    TODO_DONE_KEEP_DAYS before `done_date` (the local today). Finished items
    only pile up through here, so pruning inline, like the laundry log, needs
    no scheduled job that could silently stop running."""
    cutoff = (date.fromisoformat(done_date)
              - timedelta(days=TODO_DONE_KEEP_DAYS)).isoformat()
    with conn:
        conn.execute("UPDATE todos SET done_at = ?, done_date = ? WHERE id = ?",
                     (_now_iso(), done_date, tid))
        conn.execute("DELETE FROM todos WHERE done_date IS NOT NULL "
                     "AND done_date < ?", (cutoff,))


def clear_todo_done(conn, tid: int) -> None:
    with conn:
        conn.execute("UPDATE todos SET done_at = NULL, done_date = NULL WHERE id = ?",
                     (tid,))


def delete_todo(conn, tid: int) -> None:
    with conn:
        conn.execute("DELETE FROM todos WHERE id = ?", (tid,))


# --- events ---------------------------------------------------------------

def _replace_events(conn, events: list[dict], scope_sql: str,
                    keep_ids: tuple) -> None:
    """Replace the cached events within one SOURCE scope (a WHERE clause on
    calendar_id) so the Google/ICS sync and the CalDAV sync never delete each
    other's rows in the shared table. keep_ids preserves a source whose fetch
    failed this round. OR REPLACE: the PK is (calendar_id, id), so cross-calendar
    copies coexist and an in-batch duplicate replaces rather than aborting."""
    with conn:  # one transaction
        if keep_ids:
            q = ",".join("?" * len(keep_ids))
            conn.execute(
                f"DELETE FROM events WHERE ({scope_sql}) "
                f"AND calendar_id NOT IN ({q})", tuple(keep_ids))
        else:
            conn.execute(f"DELETE FROM events WHERE {scope_sql}")
        conn.executemany(
            "INSERT OR REPLACE INTO events(id, calendar_id, title, start_ts, "
            "end_ts, all_day, updated, location, description, color_id) "
            "VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [(e["id"], e["calendar_id"], e["title"], e["start_ts"],
              e["end_ts"], e["all_day"], e.get("updated"),
              e.get("location", ""), e.get("description", ""),
              e.get("color_id")) for e in events])


def replace_events(conn, events: list[dict], keep_ids: tuple = ()) -> None:
    """Replace the config-sourced (Google/ICS) cached window. CalDAV rows
    (calendar_id 'caldav:%') are managed separately and left untouched."""
    _replace_events(conn, events, "calendar_id NOT LIKE 'caldav:%'", keep_ids)


def replace_events_caldav(conn, events: list[dict], keep_ids: tuple = ()) -> None:
    """Replace the CalDAV (iCloud) cached window only; Google/ICS rows survive."""
    _replace_events(conn, events, "calendar_id LIKE 'caldav:%'", keep_ids)


def delete_calendar_events(conn, calendar_id: str) -> None:
    """Forget the cached events of a calendar that was taken off in Settings."""
    with conn:
        conn.execute("DELETE FROM events WHERE calendar_id = ?", (calendar_id,))


def add_calendar_events(conn, events: list[dict]) -> None:
    """Show a calendar's events the moment it is added; the next sync takes over."""
    _replace_events(conn, events, "0", ())


def list_events(conn) -> list[dict]:
    rows = conn.execute("SELECT * FROM events ORDER BY start_ts")
    return [dict(r) for r in rows]


def events_overlapping(conn, lo: str, hi: str) -> list[dict]:
    """Events whose raw span touches the days [lo, hi] ('YYYY-MM-DD'), in
    list_events order. A coarse superset: the caller still trims all-day
    (exclusive end) and midnight-ending events itself. Timestamps are ISO
    text, so a plain string compare works: a start on or before `hi` sorts
    below the day after it, and an end on or after `lo` sorts at or above it."""
    after_hi = (date.fromisoformat(hi) + timedelta(days=1)).isoformat()
    rows = conn.execute(
        "SELECT * FROM events WHERE start_ts < ? AND end_ts >= ? "
        "ORDER BY start_ts", (after_hi, lo))
    return [dict(r) for r in rows]


def event_calendar_ids(conn) -> set:
    """The set of calendar_ids that currently have at least one cached event.
    Used by the sync to tell a source that just went (suspiciously) empty from
    one that was always empty."""
    rows = conn.execute("SELECT DISTINCT calendar_id FROM events")
    return {r["calendar_id"] for r in rows}


# --- kv -------------------------------------------------------------------

def kv_get(conn, key: str) -> Any | None:
    row = conn.execute("SELECT value FROM kv WHERE key = ?", (key,)).fetchone()
    return json.loads(row["value"]) if row is not None else None


def kv_set(conn, key: str, value: Any) -> None:
    with conn:
        conn.execute("INSERT OR REPLACE INTO kv(key, value) VALUES(?, ?)",
                     (key, json.dumps(value)))


# --- laundry cycle log ----------------------------------------------------
#
# Append-only history of observed washer/dryer phase TRANSITIONS (never
# per-poll rows — an idle machine writes nothing), plus exactly one
# status-keyed event: a person powering the machine on while a Done hold
# stands (note hold_cleared_by_power_on, prev_phase == phase == "idle") —
# the collection moment, which is the number that sizes the hold window.
# The evidence base for tuning the finish-detection heuristics (watcher
# cadence, missed-done hold, projection trust) from real cycles instead of
# guesses, and for diagnosing any finish the wall got wrong. Lives in
# hub.db, so the standard tiered backups cover it.
#
# `note` vocabulary (written by app._laundry_annotate): missed_finish /
# stale_projection / cycle_exit / auto_off_hold / auto_off_refused (the
# machine powered itself off after an observed end but the end stamp was
# too stale/unusable to re-present as Done) / hold_cleared_by_power_on,
# each optionally carrying a "+offline_bridge" suffix when the transition
# was resolved across an HA blip — consumers must match by PREFIX, not
# equality. NULL = an ordinary transition (start, observed end, blip, …).

LAUNDRY_LOG_KEEP_DAYS = 365


def laundry_log_add(conn, machine: str, prev_phase: str | None, phase: str,
                    status: str | None, finishes_at: str | None,
                    status_since: str | None, note: str | None = None) -> None:
    """One transition row, stamped with the observation time. Prunes rows
    older than the keep window on every write — a few rows per laundry day
    keeps the table tiny, so inline pruning is cheaper than a scheduled job
    that could silently stop running."""
    with conn:
        conn.execute(
            "INSERT INTO laundry_log(ts, machine, prev_phase, phase, status,"
            " finishes_at, status_since, note) VALUES(?,?,?,?,?,?,?,?)",
            (_now_iso(), machine, prev_phase, phase, status, finishes_at,
             status_since, note))
        conn.execute(
            "DELETE FROM laundry_log WHERE ts < ?",
            ((datetime.now(timezone.utc)
              - timedelta(days=LAUNDRY_LOG_KEEP_DAYS)).isoformat(),))


def laundry_log_recent(conn, machine: str | None = None,
                       limit: int = 200) -> list[dict]:
    """Newest-first transition rows, optionally for one machine."""
    q = ("SELECT ts, machine, prev_phase, phase, status, finishes_at,"
         " status_since, note FROM laundry_log")
    args: list = []
    if machine is not None:
        q += " WHERE machine = ?"
        args.append(machine)
    q += " ORDER BY ts DESC, id DESC LIMIT ?"
    args.append(max(1, min(int(limit), 1000)))
    return [dict(r) for r in conn.execute(q, args).fetchall()]


# --- integrations ---------------------------------------------------------

def seed_integration(conn, iid: str, kind: str, sort: int = 0,
                     enabled: bool = True) -> None:
    """Insert an integration row if absent (enabled unless the registry says
    it starts off). Idempotent, so a re-seed on startup never flips an
    operator's existing toggle."""
    with conn:
        conn.execute(
            "INSERT OR IGNORE INTO integrations(id, kind, enabled, config_json, "
            "sort, created_at) VALUES(?, ?, ?, '{}', ?, ?)",
            (iid, kind, 1 if enabled else 0, sort, _now_iso()))


def list_integrations(conn) -> list[dict]:
    rows = conn.execute("SELECT * FROM integrations ORDER BY sort, id")
    out = []
    for r in rows:
        d = dict(r)
        try:
            d["config"] = json.loads(d.pop("config_json") or "{}")
        except Exception:
            d["config"] = {}
        d["enabled"] = bool(d["enabled"])
        out.append(d)
    return out


def integration_enabled(conn, iid: str, default: bool = True) -> bool:
    """Enabled state for one integration; `default` when it has no row yet (an
    unseeded integration reads as enabled, so gating never hides a source the
    operator has not explicitly turned off)."""
    row = conn.execute(
        "SELECT enabled FROM integrations WHERE id = ?", (iid,)).fetchone()
    return default if row is None else bool(row["enabled"])


def set_integration_enabled(conn, iid: str, enabled: bool) -> bool:
    """Toggle an integration. Returns False if no such row (caller seeds first)."""
    with conn:
        cur = conn.execute("UPDATE integrations SET enabled = ? WHERE id = ?",
                           (1 if enabled else 0, iid))
    return cur.rowcount > 0


# --- caldav object store (two-way foundation) -----------------------------

def upsert_cal_object_synced(conn, obj: dict, force: bool = False,
                             expected_rev: int | None = None,
                             commit: bool = True) -> bool:
    """Store an object pulled from the server as SYNCED. By default NEVER
    overwrites a row that has un-pushed local changes (sync_state PENDING_*), so
    a routine pull can't stomp a queued edit. `force=True` is the conflict
    resolver's server-wins path: a 412 means the server changed under our edit, so
    we deliberately adopt the server copy over the losing local edit. base_etag is
    set to the server etag (the base a future edit builds on).

    ONE statement, so the pending check and the write are atomic. The sync
    thread and the wall's request threads use separate connections; a separate
    SELECT-then-write let a wall edit commit in between and be stomped back to
    SYNCED, so it never reached iCloud. The update resets the sync bookkeeping
    columns the way the old INSERT OR REPLACE did.

    `expected_rev` limits the forced path to the version the conflicting push
    sent: a wall change queued since then is newer than the conflict and is
    left alone. It is also a plain UPDATE, never an insert, so a row deleted
    on the wall in the meantime is not brought back. Returns True if the row
    was written.

    `commit=False` leaves the write in the caller's open transaction (the pull
    commits a batch at once instead of once per object)."""
    if force and expected_rev is not None:
        cur = conn.execute(
            "UPDATE cal_objects SET collection_id = ?, comp_type = ?, uid = ?, "
            "href = ?, etag = ?, base_etag = ?, summary = ?, raw_ics = ?, "
            "sequence = ?, last_modified = ?, sync_state = 'SYNCED', "
            "local_modified_at = NULL, sync_attempts = 0, sync_refusals = 0, "
            "last_sync_error = NULL WHERE id = ? AND local_rev = ?",
            (obj["collection_id"], obj["comp_type"], obj["uid"],
             obj.get("href"), obj.get("etag"), obj.get("etag"),
             obj.get("summary", ""), obj.get("raw_ics"),
             int(obj.get("sequence") or 0), obj.get("last_modified"),
             obj["id"], expected_rev))
        conn.commit()
        return cur.rowcount > 0
    cur = conn.execute(
        "INSERT INTO cal_objects(id, collection_id, comp_type, uid, "
        "href, etag, base_etag, summary, raw_ics, sequence, last_modified, "
        "sync_state) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED') "
        "ON CONFLICT(id) DO UPDATE SET "
        "collection_id = excluded.collection_id, "
        "comp_type = excluded.comp_type, uid = excluded.uid, "
        "href = excluded.href, etag = excluded.etag, "
        "base_etag = excluded.base_etag, summary = excluded.summary, "
        "raw_ics = excluded.raw_ics, sequence = excluded.sequence, "
        "last_modified = excluded.last_modified, sync_state = 'SYNCED', "
        "local_modified_at = NULL, sync_attempts = 0, sync_refusals = 0, "
        "last_sync_error = NULL WHERE cal_objects.sync_state = 'SYNCED' OR ?",
        (obj["id"], obj["collection_id"], obj["comp_type"], obj["uid"],
         obj.get("href"), obj.get("etag"), obj.get("etag"),
         obj.get("summary", ""), obj.get("raw_ics"),
         int(obj.get("sequence") or 0), obj.get("last_modified"),
         1 if force else 0))
    if commit:
        conn.commit()
    return cur.rowcount > 0


def list_cal_objects(conn, comp_type: str | None = None) -> list[dict]:
    if comp_type:
        rows = conn.execute(
            "SELECT * FROM cal_objects WHERE comp_type = ? ORDER BY id",
            (comp_type,))
    else:
        rows = conn.execute("SELECT * FROM cal_objects ORDER BY id")
    return [dict(r) for r in rows]


# An open reminder, told apart from a completed one without parsing: a VTODO
# row with a body, not queued for delete, and no STATUS:COMPLETED property line
# (char(10) anchors it to the start of a line, so the words inside a
# description don't count; LIKE ignores ASCII case, as ICS does). Completed
# reminders pile up and the wall never shows them, so they are dropped here,
# before anything loads or parses them.
_OPEN_VTODO_WHERE = (
    "comp_type = 'VTODO' AND sync_state != 'PENDING_DELETE' "
    "AND raw_ics IS NOT NULL "
    "AND raw_ics NOT LIKE '%' || char(10) || 'STATUS:COMPLETED%'")


def list_open_vtodo_objects(conn) -> list[dict]:
    """The reminders the wall can show (see _OPEN_VTODO_WHERE), ordered by id."""
    rows = conn.execute(
        f"SELECT * FROM cal_objects WHERE {_OPEN_VTODO_WHERE} ORDER BY id")
    return [dict(r) for r in rows]


def count_open_vtodo_objects(conn) -> int:
    return conn.execute(
        f"SELECT COUNT(*) FROM cal_objects WHERE {_OPEN_VTODO_WHERE}").fetchone()[0]


def cal_object_index(conn, collection_id: str) -> dict:
    """href -> {id, etag} for a collection's stored objects, so a pull can skip
    an object whose ETag has not changed (no parse, no write)."""
    rows = conn.execute(
        "SELECT id, href, etag FROM cal_objects WHERE collection_id = ? "
        "AND href IS NOT NULL", (collection_id,))
    return {r["href"]: {"id": r["id"], "etag": r["etag"]} for r in rows}


def prune_cal_objects(conn, collection_id: str, keep_ids) -> None:
    """Drop SYNCED objects in a collection not seen this pull (deleted remotely).
    Keeps PENDING_* rows (un-pushed local work).

    The set difference is taken here rather than in an `id NOT IN (?, ...)`
    list: a reminder list grows by thousands of completed reminders a year,
    past SQLite's bound-parameter limit on older builds."""
    keep = set(keep_ids)
    with conn:
        stale = [(r["id"],) for r in conn.execute(
            "SELECT id FROM cal_objects WHERE collection_id = ? "
            "AND sync_state = 'SYNCED'", (collection_id,))
            if r["id"] not in keep]
        conn.executemany(
            "DELETE FROM cal_objects WHERE id = ? AND sync_state = 'SYNCED'",
            stale)


# A queued wall change is PARKED once sync_attempts reaches this: iCloud kept
# refusing it for a reason retrying won't fix (a read-only list, a 4xx), or its
# list is gone from iCloud. A parked row keeps its PENDING_* state (so the edit
# is never lost and no pull overwrites it) but the flush stops retrying it and
# it no longer counts as "not yet synced". A fresh wall edit to the row resets
# sync_attempts and sync_refusals to 0 (every queue_* path does), which
# un-parks it. Refusals are counted on their own (record_cal_object_error).
CAL_PARK_ATTEMPTS = 5


def caldav_pending(conn) -> list[dict]:
    """The outbox: objects with un-pushed local changes, oldest first (the write
    slice flushes these to iCloud). Parked rows are left out (caldav_parked)."""
    rows = conn.execute(
        "SELECT * FROM cal_objects WHERE sync_state != 'SYNCED' "
        "AND sync_attempts < ? ORDER BY local_modified_at, id",
        (CAL_PARK_ATTEMPTS,))
    return [dict(r) for r in rows]


def caldav_parked(conn) -> list[dict]:
    """Queued wall changes that are parked (see CAL_PARK_ATTEMPTS)."""
    rows = conn.execute(
        "SELECT * FROM cal_objects WHERE sync_state != 'SYNCED' "
        "AND sync_attempts >= ? ORDER BY local_modified_at, id",
        (CAL_PARK_ATTEMPTS,))
    return [dict(r) for r in rows]


def park_cal_object(conn, oid: str, reason: str, now_iso: str) -> None:
    """Park one queued change now, recording why (see CAL_PARK_ATTEMPTS)."""
    conn.execute(
        "UPDATE cal_objects SET sync_attempts = MAX(sync_attempts, ?), "
        "last_sync_error = ?, local_modified_at = COALESCE(local_modified_at, ?) "
        "WHERE id = ? AND sync_state != 'SYNCED'",
        (CAL_PARK_ATTEMPTS, reason[:500], now_iso, oid))
    conn.commit()


def drop_untracked_parked_creates(conn, collection_id: str, reason_prefix: str,
                                  uid_prefix: str) -> int:
    """Delete a collection's never-sent creates parked for `reason_prefix`
    whose uid starts with `uid_prefix` and that no chore_mirror row tracks.
    For the chore mirror: while a list was gone it forgot these, and when the
    list comes back it queues what is still wanted again (same ids), so
    sending the old ones would bring back past days. Returns how many."""
    cur = conn.execute(
        "DELETE FROM cal_objects WHERE collection_id = ? "
        "AND sync_state = 'PENDING_CREATE' AND href IS NULL "
        "AND sync_attempts >= ? AND substr(last_sync_error, 1, ?) = ? "
        "AND substr(uid, 1, ?) = ? "
        "AND id NOT IN (SELECT cal_object_id FROM chore_mirror)",
        (collection_id, CAL_PARK_ATTEMPTS, len(reason_prefix), reason_prefix,
         len(uid_prefix), uid_prefix))
    conn.commit()
    return cur.rowcount


def unpark_cal_objects(conn, collection_id: str, reason_prefix: str) -> int:
    """Put a collection's rows parked for `reason_prefix` back in the outbox
    (their list is back in iCloud). Returns how many."""
    cur = conn.execute(
        "UPDATE cal_objects SET sync_attempts = 0, sync_refusals = 0, "
        "last_sync_error = NULL WHERE collection_id = ? AND sync_state != 'SYNCED' "
        "AND sync_attempts >= ? AND substr(last_sync_error, 1, ?) = ?",
        (collection_id, CAL_PARK_ATTEMPTS, len(reason_prefix), reason_prefix))
    conn.commit()
    return cur.rowcount


def drop_caldav_collection(conn, cid: str) -> list[dict]:
    """Forget a collection iCloud no longer has: its picker row and its pulled
    (SYNCED) objects go. Queued wall changes for it are NOT deleted; they are
    returned so the caller can park and log them. One transaction."""
    with conn:
        conn.execute("DELETE FROM caldav_collections WHERE id = ?", (cid,))
        conn.execute("DELETE FROM cal_objects WHERE collection_id = ? "
                     "AND sync_state = 'SYNCED'", (cid,))
        rows = conn.execute(
            "SELECT * FROM cal_objects WHERE collection_id = ? ORDER BY id",
            (cid,))
        return [dict(r) for r in rows]


def delete_synced_cal_objects(conn, comp_type: str) -> int:
    """Drop every pulled (SYNCED) object of one kind. Returns how many."""
    cur = conn.execute("DELETE FROM cal_objects WHERE comp_type = ? "
                       "AND sync_state = 'SYNCED'", (comp_type,))
    conn.commit()
    return cur.rowcount


def get_cal_object(conn, oid: str) -> dict | None:
    row = conn.execute("SELECT * FROM cal_objects WHERE id = ?", (oid,)).fetchone()
    return dict(row) if row is not None else None


def _next_cal_rev(conn) -> int:
    """A fresh value for cal_objects.local_rev, never handed out before.

    One counter for every row, not a per-row count, so a row deleted and
    re-created under the same id can never repeat the revision an upload in
    flight is holding (a per-row count restarts at 1). The UPDATE also takes
    the write lock, so the caller's next statement runs in the same
    transaction as the bump."""
    return conn.execute(
        "UPDATE cal_rev SET n = n + 1 WHERE id = 1 RETURNING n").fetchone()[0]


def queue_cal_object_update(conn, oid: str, raw_ics: str, summary: str,
                            now_iso: str) -> bool:
    """Mark an existing pulled object as edited-locally (PENDING_UPDATE) so the
    next sync PUTs it. Keeps base_etag (the If-Match the push builds on). No-op
    (returns False) if the row is gone, or already queued for delete: an edit
    from a stale screen must not bring a deleted reminder back. A row already
    mid-create (PENDING_CREATE) stays a create; we only overwrite its body, so
    a quick edit after add doesn't turn into an update against a server object
    that doesn't exist yet.

    The state check and the write are one statement: the sync thread may flip a
    PENDING_CREATE to pushed between a separate read and write. Takes a fresh
    local_rev so an upload already in flight knows this row changed under it
    (mark_cal_object_pushed)."""
    with conn:
        rev = _next_cal_rev(conn)
        cur = conn.execute(
            "UPDATE cal_objects SET raw_ics = ?, summary = ?, "
            "sync_state = CASE WHEN sync_state = 'PENDING_CREATE' "
            "THEN 'PENDING_CREATE' ELSE 'PENDING_UPDATE' END, "
            "local_modified_at = ?, sync_attempts = 0, sync_refusals = 0, "
            "last_sync_error = NULL, local_rev = ? WHERE id = ? AND sync_state != 'PENDING_DELETE'",
            (raw_ics, summary, now_iso, rev, oid))
        return cur.rowcount > 0


def queue_cal_object_create(conn, obj: dict, now_iso: str) -> None:
    """Insert a wall-created object as PENDING_CREATE (no href/etag yet; the push
    assigns them).

    If a row for this id ALREADY exists with a server href, the object exists in
    iCloud and only its body is being re-desired (the chore mirror re-creating an
    occurrence whose ledger row was pruned). Keep the identity it earned
    (href/etag/base_etag/sequence) and queue it as PENDING_UPDATE, which the flush
    pushes as a conditional PUT to that same resource. Nulling them instead made
    the push a blind create: a duplicate object in the family's Reminders list,
    and a later delete that skipped the server because the row had no href.

    ONE upsert, so the href it keeps is the href at the moment of the write (a
    push landing between a separate read and write had its href wiped). Takes a
    fresh local_rev like every queued change."""
    with conn:
        rev = _next_cal_rev(conn)
        conn.execute(
            "INSERT INTO cal_objects(id, collection_id, comp_type, uid, summary, "
            "raw_ics, sync_state, local_modified_at, sync_attempts, "
            "last_sync_error, local_rev) "
            "VALUES(?, ?, ?, ?, ?, ?, 'PENDING_CREATE', ?, 0, NULL, ?) "
            "ON CONFLICT(id) DO UPDATE SET "
            "collection_id = excluded.collection_id, "
            "comp_type = excluded.comp_type, uid = excluded.uid, "
            "summary = excluded.summary, raw_ics = excluded.raw_ics, "
            "last_modified = NULL, "
            "sync_state = CASE WHEN cal_objects.href IS NOT NULL "
            "THEN 'PENDING_UPDATE' ELSE 'PENDING_CREATE' END, "
            "local_modified_at = excluded.local_modified_at, sync_attempts = 0, "
            "sync_refusals = 0, last_sync_error = NULL, "
            "local_rev = excluded.local_rev",
            (obj["id"], obj["collection_id"], obj["comp_type"], obj["uid"],
             obj.get("summary", ""), obj.get("raw_ics"), now_iso, rev))


def queue_cal_object_delete(conn, oid: str, now_iso: str) -> bool:
    """Queue a delete. If the object was never pushed (PENDING_CREATE), just drop
    the row; there's nothing on the server to DELETE. Otherwise mark
    PENDING_DELETE so the flush removes it server-side then locally. False if the
    row is gone already.

    Each branch checks the state in its own WHERE, inside one transaction, so
    a create the sync thread just pushed is queued for a server DELETE instead
    of being dropped locally and left behind in iCloud. If the drop happens
    while that create is still uploading, the flush sees the row gone and
    queues the server copy for delete itself (queue_orphan_cal_delete)."""
    with conn:
        cur = conn.execute(
            "DELETE FROM cal_objects WHERE id = ? "
            "AND sync_state = 'PENDING_CREATE'", (oid,))
        if cur.rowcount:
            return True
        rev = _next_cal_rev(conn)
        cur = conn.execute(
            "UPDATE cal_objects SET sync_state = 'PENDING_DELETE', "
            "local_modified_at = ?, sync_attempts = 0, sync_refusals = 0, "
            "last_sync_error = NULL, local_rev = ? WHERE id = ?", (now_iso, rev, oid))
        return cur.rowcount > 0


def queue_orphan_cal_delete(conn, row: dict, href: str, etag,
                            now_iso: str) -> int | None:
    """The wall deleted a row while its create was uploading (or conflicting),
    so the row is gone but iCloud now holds a copy at `href`. Put the row back
    as PENDING_DELETE for that copy, so the normal delete path removes it with
    retries, error counts and the pending total, and a pull can't bring the
    reminder back meanwhile (pulls never overwrite a PENDING row).

    Returns the new row's local_rev, or None if the id is already in use again
    (re-created in the meantime; that row owns the server copy now)."""
    with conn:
        rev = _next_cal_rev(conn)
        cur = conn.execute(
            "INSERT INTO cal_objects(id, collection_id, comp_type, uid, href, "
            "etag, base_etag, summary, raw_ics, sync_state, local_modified_at, "
            "local_rev) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_DELETE', ?, ?) "
            "ON CONFLICT(id) DO NOTHING",
            (row["id"], row["collection_id"], row["comp_type"], row["uid"],
             href, etag, etag, row.get("summary", ""), row.get("raw_ics"),
             now_iso, rev))
        return rev if cur.rowcount else None


def adopt_server_copy_for_delete(conn, oid: str, href, etag) -> bool:
    """A queued delete whose object moved on the server (a 412): point it at
    the server's current copy so the next DELETE's If-Match matches. The
    delete is the newest wish, so it goes ahead. False if the row is no
    longer a queued delete."""
    cur = conn.execute(
        "UPDATE cal_objects SET href = ?, etag = ?, base_etag = ? "
        "WHERE id = ? AND sync_state = 'PENDING_DELETE'", (href, etag, etag, oid))
    conn.commit()
    return cur.rowcount > 0


def mark_cal_object_pushed(conn, oid: str, href, etag, pushed_rev: int) -> str:
    """After a successful PUT: adopt the server href/etag (base_etag = etag, the
    base the next edit builds on) and go back to SYNCED, but ONLY if the row is
    still the version that was uploaded (local_rev == pushed_rev).

    A wall edit can land while the upload is in flight. Marking that row SYNCED
    lost the edit: nothing would push it, and the next pull overwrote it with
    the older copy. So a changed row keeps its queued state and only adopts the
    new href/etag, which the next PUT needs as its If-Match. A PENDING_CREATE
    that now has a server URL becomes PENDING_UPDATE, so it updates that object
    instead of creating a second one.

    One atomic UPDATE. Returns 'synced', 'superseded' (a newer local change is
    still queued) or 'gone' (the row was deleted locally during the upload; the
    caller must remove the server copy the PUT just made)."""
    row = conn.execute(
        "UPDATE cal_objects SET href = ?, etag = ?, base_etag = ?, "
        "sync_attempts = 0, sync_refusals = 0, last_sync_error = NULL, "
        "sync_state = CASE WHEN local_rev = ? THEN 'SYNCED' "
        "WHEN sync_state = 'PENDING_CREATE' THEN 'PENDING_UPDATE' "
        "ELSE sync_state END "
        "WHERE id = ? RETURNING sync_state",
        (href, etag, etag, pushed_rev, oid)).fetchone()
    conn.commit()
    if row is None:
        return "gone"
    return "synced" if row["sync_state"] == "SYNCED" else "superseded"


def finish_cal_object_delete(conn, oid: str, deleted_rev: int) -> str:
    """After a successful server DELETE (or once the server copy is known to be
    gone): drop the row if it is still the version whose delete was sent, or
    is still a queued delete (a second tap on delete changes nothing: the
    server copy is gone either way).

    If the wall (or the chore mirror) re-created or edited it while the DELETE
    was in flight, dropping the row lost that change. The server copy it
    pointed at is gone now, so the row forgets href/etag/base_etag and goes
    out as a fresh create. Returns 'deleted' or 'superseded'."""
    with conn:
        conn.execute(
            "DELETE FROM cal_objects WHERE id = ? "
            "AND (local_rev = ? OR sync_state = 'PENDING_DELETE')",
            (oid, deleted_rev))
        cur = conn.execute(
            "UPDATE cal_objects SET href = NULL, etag = NULL, base_etag = NULL, "
            "sync_state = 'PENDING_CREATE' WHERE id = ?", (oid,))
    return "superseded" if cur.rowcount else "deleted"


def record_cal_object_error(conn, oid: str, err: str, now_iso: str,
                            permanent: bool = False) -> bool:
    """A push failed: keep the row PENDING, bump the attempt count and record the
    error so it retries next sync and the operator can see why it's stuck.

    Only `permanent` refusals park a row, and they are counted on their own
    (sync_refusals): it takes CAL_PARK_ATTEMPTS of them. A transient failure
    (network, 5xx, a timeout) bumps sync_attempts but stops it one short, so an
    iCloud outage never parks a change that would go through once it is back,
    and a run of outages never leaves one refusal enough to park it. Returns
    True if the row is now parked."""
    row = conn.execute(
        "UPDATE cal_objects SET "
        "sync_refusals = sync_refusals + ?, "
        "sync_attempts = CASE WHEN sync_refusals + ? >= ? "
        "THEN MAX(sync_attempts + 1, ?) ELSE MIN(sync_attempts + 1, ?) END, "
        "last_sync_error = ?, local_modified_at = COALESCE(local_modified_at, ?) "
        "WHERE id = ? RETURNING sync_attempts",
        (1 if permanent else 0, 1 if permanent else 0, CAL_PARK_ATTEMPTS,
         CAL_PARK_ATTEMPTS, CAL_PARK_ATTEMPTS - 1, err[:500], now_iso,
         oid)).fetchone()
    conn.commit()
    return bool(row and row["sync_attempts"] >= CAL_PARK_ATTEMPTS)


def integration_config(conn, iid: str) -> dict:
    """Per-integration JSON config (e.g. CalDAV's readonly / 1-way vs 2-way)."""
    row = conn.execute("SELECT config_json FROM integrations WHERE id = ?",
                       (iid,)).fetchone()
    if row is None:
        return {}
    try:
        return json.loads(row["config_json"] or "{}")
    except Exception:
        return {}


def set_integration_config(conn, iid: str, config: dict) -> None:
    """Persist an integration's JSON config. Raises if the integration has no row
    (seed it first) rather than silently dropping the write — a swallowed config
    update is how a 'two-way' toggle would appear to save yet never take effect."""
    with conn:
        cur = conn.execute("UPDATE integrations SET config_json = ? WHERE id = ?",
                            (json.dumps(config), iid))
    if cur.rowcount == 0:
        raise KeyError(f"no integration row {iid!r} (seed it before set config)")


# --- caldav collections (the calendar picker) -----------------------------

def upsert_caldav_collection(conn, cid: str, comp_type: str, name: str,
                             color, now_iso: str) -> None:
    """Record a discovered collection. Inserts new ones ENABLED; on re-discovery
    updates metadata (name/color/last_seen) but NEVER the enabled toggle, so the
    operator's picker choice survives every sync."""
    conn.execute(
        "INSERT OR IGNORE INTO caldav_collections(id, comp_type, display_name, "
        "color, enabled, last_seen_at) VALUES(?, ?, ?, ?, 1, ?)",
        (cid, comp_type, name, color, now_iso))
    conn.execute(
        "UPDATE caldav_collections SET comp_type = ?, display_name = ?, "
        "color = ?, last_seen_at = ? WHERE id = ?",
        (comp_type, name, color, now_iso, cid))
    conn.commit()


def list_caldav_collections(conn, comp_type: str | None = None) -> list[dict]:
    if comp_type:
        rows = conn.execute(
            "SELECT * FROM caldav_collections WHERE comp_type = ? "
            "ORDER BY display_name, id", (comp_type,))
    else:
        rows = conn.execute(
            "SELECT * FROM caldav_collections ORDER BY display_name, id")
    out = []
    for r in rows:
        d = dict(r)
        d["enabled"] = bool(d["enabled"])
        out.append(d)
    return out


# --- chore mirror ledger (P3) ---------------------------------------------

def upsert_chore_mirror(conn, chore_id: int, date: str, person_id: int,
                        cal_object_id: str, uid: str, sig: str | None = None) -> None:
    conn.execute(
        "INSERT OR REPLACE INTO chore_mirror(chore_id, date, person_id, "
        "cal_object_id, uid, sig) VALUES(?, ?, ?, ?, ?, ?)",
        (chore_id, date, person_id, cal_object_id, uid, sig))
    conn.commit()


def list_chore_mirror(conn) -> list[dict]:
    return [dict(r) for r in conn.execute("SELECT * FROM chore_mirror")]


def delete_chore_mirror(conn, chore_id: int, date: str) -> None:
    conn.execute("DELETE FROM chore_mirror WHERE chore_id = ? AND date = ?",
                 (chore_id, date))
    conn.commit()


def get_chore_mirror(conn, chore_id: int, date: str) -> dict | None:
    row = conn.execute(
        "SELECT * FROM chore_mirror WHERE chore_id = ? AND date = ?",
        (chore_id, date)).fetchone()
    return dict(row) if row is not None else None


def get_chore_mirror_by_uid(conn, uid: str) -> dict | None:
    """Map an iCloud object's UID back to its (chore, date, person) — the P4
    two-way completion path uses this to record a check-off done in iOS."""
    row = conn.execute("SELECT * FROM chore_mirror WHERE uid = ?",
                       (uid,)).fetchone()
    return dict(row) if row is not None else None


def caldav_collection_enabled(conn, cid: str, default: bool = True) -> bool:
    row = conn.execute(
        "SELECT enabled FROM caldav_collections WHERE id = ?", (cid,)).fetchone()
    return default if row is None else bool(row["enabled"])


def set_caldav_collection_enabled(conn, cid: str, enabled: bool) -> bool:
    cur = conn.execute("UPDATE caldav_collections SET enabled = ? WHERE id = ?",
                       (1 if enabled else 0, cid))
    conn.commit()
    return cur.rowcount > 0
