import datetime as dt

from family_hub import chores as ch


def C(**kw):  # chore factory with defaults
    d = dict(id=1, title="t", icon="", schedule_kind="daily", days_mask=0,
             assign_kind="fixed", fixed_person_id=1, rotation_order=[],
             rotation_epoch="2026-08-03", sort=0, active=1)
    d.update(kw)
    return d


def P(pid, name="p", color="#5BC9F0"):
    return {"id": pid, "name": name, "color": color, "sort": 0, "active": 1}


def _fixed(cid, pid, title="x"):
    return {"id": cid, "title": title, "icon": "", "schedule_kind": "daily",
            "days_mask": 0, "assign_kind": "fixed", "fixed_person_id": pid,
            "rotation_order": [], "rotation_epoch": "2026-01-01", "active": 1}


def _rot(cid, order):
    return {"id": cid, "title": "trash", "icon": "", "schedule_kind": "daily",
            "days_mask": 0, "assign_kind": "rotation", "fixed_person_id": None,
            "rotation_order": order, "rotation_epoch": "2026-01-01", "active": 1}


def test_occurs_daily_and_days_mask():
    mon, sun = dt.date(2026, 8, 10), dt.date(2026, 8, 16)
    assert ch.occurs(C(), mon)
    weekly = C(schedule_kind="days", days_mask=0b1000001)  # Mon+Sun
    assert ch.occurs(weekly, mon) and ch.occurs(weekly, sun)
    assert not ch.occurs(weekly, dt.date(2026, 8, 11))     # Tuesday
    assert not ch.occurs(C(), dt.date(2026, 8, 1))         # before epoch
    assert not ch.occurs(C(active=0), mon)


def test_occurs_once_only_on_its_date():
    due = dt.date(2026, 8, 20)
    once = C(schedule_kind="once", rotation_epoch="2026-08-20")
    assert ch.occurs(once, due)
    assert not ch.occurs(once, due - dt.timedelta(days=1))   # before: shared epoch guard
    # the day AFTER is what pins the new once-branch (d == epoch), since the
    # before-date case is already caught by the generic d < epoch guard
    assert not ch.occurs(once, due + dt.timedelta(days=1))
    assert not ch.occurs(C(schedule_kind="once", rotation_epoch="2026-08-20",
                           active=0), due)                    # inactive never occurs


def test_occurrences_before_daily_closed_form():
    daily = C(rotation_epoch="2026-08-03")
    assert ch.occurrences_before(daily, dt.date(2026, 8, 3)) == 0
    assert ch.occurrences_before(daily, dt.date(2026, 8, 4)) == 1
    assert ch.occurrences_before(daily, dt.date(2026, 8, 13)) == 10
    # dates at/before the epoch never see occurrences
    assert ch.occurrences_before(daily, dt.date(2026, 8, 1)) == 0


def test_occurrences_before_days_mask_matches_brute_force():
    # Mon+Wed+Sat over a multi-year span, epoch mid-week
    weekly = C(schedule_kind="days", days_mask=0b0100101,
               rotation_epoch="2024-08-15")
    for probe in (dt.date(2024, 8, 15), dt.date(2024, 8, 16),
                  dt.date(2024, 9, 1), dt.date(2025, 3, 7),
                  dt.date(2026, 8, 15)):
        brute = 0
        d = dt.date(2024, 8, 15)
        while d < probe:
            if ch.occurs(weekly, d):
                brute += 1
            d += dt.timedelta(days=1)
        assert ch.occurrences_before(weekly, probe) == brute


def test_rotation_is_deterministic_and_skips_nonoccurring_days():
    rot = C(assign_kind="rotation", rotation_order=[7, 8, 9],
            schedule_kind="days", days_mask=0b0000001)     # Mondays only
    # epoch Mon 2026-08-03: 8/3->7, 8/10->8, 8/17->9, 8/24->7
    assert ch.assignee_id(rot, dt.date(2026, 8, 3)) == 7
    assert ch.assignee_id(rot, dt.date(2026, 8, 10)) == 8
    assert ch.assignee_id(rot, dt.date(2026, 8, 24)) == 7
    assert ch.assignee_id(C(assign_kind="rotation", rotation_order=[]),
                          dt.date(2026, 8, 10)) is None


def test_rotation_skips_inactive_members():
    rot = C(assign_kind="rotation", rotation_order=[7, 8, 9],
            rotation_epoch="2026-08-03")  # daily
    # with 8 inactive the effective order is [7, 9]
    active = {7, 9}
    assert ch.assignee_id(rot, dt.date(2026, 8, 3), active) == 7
    assert ch.assignee_id(rot, dt.date(2026, 8, 4), active) == 9
    assert ch.assignee_id(rot, dt.date(2026, 8, 5), active) == 7
    # nobody in the rotation is active -> unresolvable
    assert ch.assignee_id(rot, dt.date(2026, 8, 3), {1, 2}) is None
    # no filter provided -> full order (pure callers/tests)
    assert ch.assignee_id(rot, dt.date(2026, 8, 4)) == 8


def test_fixed_assignee_returns_person():
    assert ch.assignee_id(C(fixed_person_id=5), dt.date(2026, 8, 10)) == 5


def test_plan_rows_flat_shape_and_omissions():
    people = [P(1, "A"), P(2, "B")]
    fixed_a = C(id=10, title="Dishes", icon="🍽️", fixed_person_id=1,
                rotation_epoch="2026-08-01")
    fixed_gone = C(id=11, fixed_person_id=99, rotation_epoch="2026-08-01")
    rot = C(id=12, title="Feed cat", assign_kind="rotation",
            rotation_order=[1, 2], rotation_epoch="2026-08-12")
    inactive = C(id=13, active=0, fixed_person_id=1, rotation_epoch="2026-08-01")
    rows = ch.plan_rows([fixed_a, fixed_gone, rot, inactive], people,
                        dt.date(2026, 8, 12))
    assert rows == [
        {"chore_id": 10, "person_id": 1, "title": "Dishes", "icon": "🍽️",
         "rot": 0, "covering_for": None, "kind": "house"},
        {"chore_id": 12, "person_id": 1, "title": "Feed cat", "icon": "",
         "rot": 1, "covering_for": None, "kind": "house"},
    ]


def test_frozen_kind_house_personal_once():
    assert ch.frozen_kind(C(id=1, rotation_epoch="2026-08-01")) == "house"
    assert ch.frozen_kind(C(id=1, kind="personal",
                            rotation_epoch="2026-08-01")) == "personal"
    # a one-time item never earns or counts, whatever its kind
    assert ch.frozen_kind(C(id=1, schedule_kind="once", kind="house",
                            rotation_epoch="2026-08-01")) == "once"


def test_plan_rows_rotation_skips_inactive_person():
    # person 2 is not in the active people list -> their turns go to person 1
    people = [P(1, "A")]
    rot = C(id=12, assign_kind="rotation", rotation_order=[1, 2],
            rotation_epoch="2026-08-12")
    for d in (dt.date(2026, 8, 12), dt.date(2026, 8, 13)):
        rows = ch.plan_rows([rot], people, d)
        assert [r["person_id"] for r in rows] == [1]


def test_plan_rows_rotation_falls_to_whoever_is_home():
    d = dt.date(2026, 8, 17)
    people = [{"id": 1, "name": "A", "color": "#f00"},
              {"id": 2, "name": "B", "color": "#0f0"}]
    ch_rot = _rot(9, [1, 2])
    base = ch.plan_rows([ch_rot], people, d)               # normal assignee
    normal_pid = base[0]["person_id"]
    away_pid = normal_pid
    other = 2 if normal_pid == 1 else 1
    rows = ch.plan_rows([ch_rot], people, d, {"ids": {away_pid}, "backup": {}})
    assert rows and rows[0]["person_id"] == other          # fell to who's home


def test_plan_rows_fixed_reassigns_to_available_backup():
    d = dt.date(2026, 8, 17)
    people = [{"id": 1, "name": "A", "color": "#f00"},
              {"id": 2, "name": "B", "color": "#0f0"}]
    rows = ch.plan_rows([_fixed(5, 1, "dog")], people, d,
                        {"ids": {1}, "backup": {1: 2}})
    assert len(rows) == 1
    assert rows[0]["person_id"] == 2 and rows[0]["covering_for"] == 1


def test_plan_rows_fixed_pauses_when_no_available_backup():
    d = dt.date(2026, 8, 17)
    people = [{"id": 1, "name": "A", "color": "#f00"},
              {"id": 2, "name": "B", "color": "#0f0"}]
    # no backup -> paused
    assert ch.plan_rows([_fixed(5, 1)], people, d, {"ids": {1}, "backup": {}}) == []
    # backup who is also away -> paused (not crash)
    assert ch.plan_rows([_fixed(5, 1)], people, d,
                        {"ids": {1, 2}, "backup": {1: 2}}) == []


def test_plan_rows_away_person_own_chore_absent():
    d = dt.date(2026, 8, 17)
    people = [{"id": 1, "name": "A", "color": "#f00"}]
    assert ch.plan_rows([_fixed(5, 1)], people, d, {"ids": {1}, "backup": {}}) == []


def test_covering_for_is_part_of_the_frozen_row_shape():
    """I9: covering_for travels with the row into the occurrence log (it is a
    real column now), so a frozen past day keeps the "covering for <name>"
    explanation even after the away period ends. day_plan reads it straight
    back out, whether the rows came from the log or from a live resolve."""
    d = dt.date(2026, 8, 17)
    people = [{"id": 1, "name": "A", "color": "#f00"},
              {"id": 2, "name": "B", "color": "#0f0"}]
    rows = ch.plan_rows([_fixed(5, 1, "dog")], people, d,
                        {"ids": {1}, "backup": {1: 2}})
    assert set(rows[0]) >= {"chore_id", "person_id", "title", "icon", "rot",
                            "covering_for"}
    assert rows[0]["covering_for"] == 1
    plan = ch.day_plan(rows, people, set())
    b_entry = next(e for e in plan if e["person"]["id"] == 2)
    assert b_entry["chores"][0]["covering_for"] == 1


def test_day_plan_shape_done_flags_and_rotation():
    people = [P(1, "A", "#111111"), P(2, "B", "#222222")]
    rows = [
        {"chore_id": 10, "person_id": 1, "title": "Dishes", "icon": "🍽️",
         "rot": 0},
        {"chore_id": 12, "person_id": 1, "title": "Feed cat", "icon": "",
         "rot": 1},
        {"chore_id": 11, "person_id": 2, "title": "Trash", "icon": "", "rot": 0},
    ]
    plan = ch.day_plan(rows, people, {10})

    p1 = plan[0]
    assert p1["person"] == {"id": 1, "name": "A", "color": "#111111"}
    assert [(c["id"], c["done"], c["rot"]) for c in p1["chores"]] == \
        [(10, True, False), (12, False, True)]
    assert (p1["done_count"], p1["total"]) == (1, 2)

    p2 = plan[1]
    assert [(c["id"], c["done"]) for c in p2["chores"]] == [(11, False)]
    assert (p2["done_count"], p2["total"]) == (0, 1)

    # rows for people not in the list are dropped; no people -> empty plan
    assert ch.day_plan(rows, [], set()) == []


def test_streak_skips_rest_days_and_forgives_unfinished_today():
    today = dt.date(2026, 8, 13)                           # Thursday
    # occurred Mon+Wed, both completed -> 2
    occ = {"2026-08-10": {1}, "2026-08-12": {1}}
    assert ch.streak(occ, {"2026-08-10": {1}, "2026-08-12": {1}}, today) == 2
    # Mon missed -> stops at 1
    assert ch.streak(occ, {"2026-08-12": {1}}, today) == 1
    # unfinished today is forgiven, doesn't break or count
    occ_daily = {d: {2} for d in ("2026-08-10", "2026-08-11", "2026-08-12",
                                  "2026-08-13")}
    done = {d: {2} for d in ("2026-08-10", "2026-08-11", "2026-08-12")}
    assert ch.streak(occ_daily, done, today) == 3


def test_streak_zero_when_no_history_and_counts_today_when_done():
    today = dt.date(2026, 8, 13)
    assert ch.streak({today.isoformat(): {1}}, {}, today) == 0
    assert ch.streak({today.isoformat(): {3}}, {today.isoformat(): {3}},
                     today) == 1


def test_week_strip_composition():
    today = dt.date(2026, 8, 13)   # Thursday; window 8/7 Fri .. 8/13 Thu
    occ = {
        "2026-08-07": {1, 2},   # Fri
        "2026-08-09": {1, 2},   # Sun
        "2026-08-12": {1, 2},   # Wed
        "2026-08-13": {1, 2},   # Thu
    }
    cbd = {
        "2026-08-07": {1, 2},   # done
        "2026-08-09": {1},      # partial
        # 2026-08-12 absent -> none
        "2026-08-13": {1, 2},   # done
    }
    assert ch.week_strip(occ, cbd, today) == \
        ["done", "rest", "partial", "rest", "rest", "none", "done"]


def test_streak_treats_away_days_as_rest_and_preserves_across_gap():
    today = dt.date(2026, 8, 17)                     # Sunday
    # daily chore id 1; done through 8/12, away 8/13..8/16, back today undone
    occ = {d: {1} for d in ("2026-08-10", "2026-08-11", "2026-08-12",
                            "2026-08-13", "2026-08-14", "2026-08-15",
                            "2026-08-16", "2026-08-17")}
    done = {d: {1} for d in ("2026-08-10", "2026-08-11", "2026-08-12")}
    away = {"2026-08-13", "2026-08-14", "2026-08-15", "2026-08-16"}
    # Without away, 8/13 is an uncompleted day -> streak breaks after today's
    # forgiveness, counting back only to 8/12 = 3. With away, the gap is rest,
    # so it still reaches the 8/10-8/12 run = 3, but crucially does not BREAK.
    assert ch.streak(occ, done, today, away) == 3
    # Prove non-away would break at 8/16 (0 completed) instead:
    assert ch.streak(occ, done, today) == 0  # 8/16 occurred, not done -> break


def test_streak_backdated_away_repairs_without_touching_history():
    today = dt.date(2026, 8, 17)
    occ = {d: {1} for d in ("2026-08-14", "2026-08-15", "2026-08-16",
                            "2026-08-17")}
    done = {"2026-08-14": {1}, "2026-08-17": {1}}     # missed 15 & 16 (trip)
    assert ch.streak(occ, done, today) == 1           # broken by 8/16
    away = {"2026-08-15", "2026-08-16"}
    assert ch.streak(occ, done, today, away) == 2     # 8/17 + 8/14 across gap


def test_week_strip_emits_away_state():
    today = dt.date(2026, 8, 13)                       # Thu; window Fri..Thu
    occ = {d: {1} for d in ("2026-08-07", "2026-08-11", "2026-08-13")}
    cbd = {"2026-08-07": {1}, "2026-08-13": {1}}
    away = {"2026-08-11"}
    assert ch.week_strip(occ, cbd, today, away) == \
        ["done", "rest", "rest", "rest", "away", "rest", "done"]


# --- away coverage the analyzer wants (behavior looks correct; prove it) ------

def test_plan_rows_all_rotation_members_away_returns_empty():
    """F5: a 2-person rotation with BOTH members away resolves to no rows --
    present_ids is empty, assignee_id filters the order to nothing and returns
    None, so the chore is omitted. No ZeroDivision, no crash."""
    d = dt.date(2026, 8, 17)
    people = [P(1, "A"), P(2, "B")]
    rows = ch.plan_rows([_rot(5, [1, 2])], people, d,
                        {"ids": {1, 2}, "backup": {}})
    assert rows == []


def test_backup_who_is_also_away_pauses_fixed_chore():
    """F4: A is away with backup B, but B is also away. The fixed chore has no
    present cover, so plan_rows pauses it (row omitted) rather than assigning to
    an away backup or crashing."""
    d = dt.date(2026, 8, 17)
    people = [P(1, "A"), P(2, "B")]
    rows = ch.plan_rows([_fixed(5, 1)], people, d,
                        {"ids": {1, 2}, "backup": {1: 2}})
    assert rows == []


def test_backup_deleted_pauses_fixed_chore():
    """F3: the away person's backup was deleted (no longer in the people list),
    so the backup id isn't present -> the fixed chore pauses, no stale covering
    row pointing at a deleted person."""
    d = dt.date(2026, 8, 17)
    people = [P(1, "A")]                    # backup id 2 deleted
    rows = ch.plan_rows([_fixed(5, 1)], people, d,
                        {"ids": {1}, "backup": {1: 2}})
    assert rows == []


def _once(cid, pid, due, title="Vet appt"):
    return {"id": cid, "title": title, "icon": "", "schedule_kind": "once",
            "days_mask": 0, "assign_kind": "fixed", "fixed_person_id": pid,
            "rotation_order": [], "rotation_epoch": due, "active": 1}


def test_once_chore_inside_an_away_span_stays_with_its_owner():
    """I3/R2: a one-time chore is a DATED COMMITMENT -- it occurs on exactly one
    day and never again. Pausing it for that day destroys it forever (the wall,
    the log and the iCloud mirror all lose it). With no available backup it
    therefore stays on the away owner's card rather than vanishing."""
    d = dt.date(2026, 8, 17)
    people = [P(1, "A"), P(2, "B")]
    rows = ch.plan_rows([_once(7, 1, d.isoformat())], people, d,
                        {"ids": {1}, "backup": {}})
    assert len(rows) == 1
    assert rows[0]["person_id"] == 1 and rows[0]["covering_for"] is None
    # ... and a RECURRING chore in the same spot still pauses (it comes back
    # tomorrow, so nothing is lost)
    assert ch.plan_rows([_fixed(5, 1)], people, d,
                        {"ids": {1}, "backup": {}}) == []


def test_once_chore_with_an_available_backup_is_covered_as_usual():
    """I3/R2 has no effect when someone CAN cover: the one-time chore moves to
    the backup with the covering_for tag, exactly like a recurring one."""
    d = dt.date(2026, 8, 17)
    people = [P(1, "A"), P(2, "B")]
    rows = ch.plan_rows([_once(7, 1, d.isoformat())], people, d,
                        {"ids": {1}, "backup": {1: 2}})
    assert len(rows) == 1
    assert rows[0]["person_id"] == 2 and rows[0]["covering_for"] == 1


def test_deactivated_owner_with_an_open_away_period_drops_the_chore():
    """I5: a person who is deactivated while an away period is still open used
    to park their chores on the backup forever -- the away branch ran first and
    covered a chore whose owner had left the household. Inactive wins: the
    chore drops, exactly as it does for a deactivated owner who isn't away."""
    d = dt.date(2026, 8, 17)
    people = [P(2, "B")]                       # owner 1 deactivated -> not listed
    rows = ch.plan_rows([_fixed(5, 1)], people, d,
                        {"ids": {1}, "backup": {1: 2}})
    assert rows == [], "an inactive owner's chore is dropped, not covered"
    # a once-chore gets no exemption from this either: its owner is gone.
    assert ch.plan_rows([_once(7, 1, d.isoformat())], people, d,
                        {"ids": {1}, "backup": {}}) == []


# --- away x the newer routine types (biweekly / every-N-days) ---------------
#
# The away overlay was only ever proven against DAILY chores. These walk the
# cycles by hand so a rotation can't silently drift a turn when someone is away
# (drift is invisible on a daily chore and permanent on a biweekly one).

def _biweekly_rot(cid, order, epoch="2026-08-03"):
    """Mon+Wed, every OTHER week, rotating through `order`."""
    return {"id": cid, "title": "Recycling", "icon": "", "schedule_kind": "days",
            "days_mask": 0b101, "week_interval": 2, "assign_kind": "rotation",
            "fixed_person_id": None, "rotation_order": order,
            "rotation_epoch": epoch, "active": 1}


def _interval_chore(cid, n, *, order=None, owner=None, epoch="2026-08-03"):
    return {"id": cid, "title": "Filter", "icon": "", "schedule_kind": "interval",
            "interval_days": n, "days_mask": 0,
            "assign_kind": "rotation" if order else "fixed",
            "fixed_person_id": owner, "rotation_order": order or [],
            "rotation_epoch": epoch, "active": 1}


def test_away_view_on_reshapes_one_day_of_an_away_map():
    """away_view_on is the ONE place a db.away_map window becomes the overlay
    plan_rows consumes -- the wall, the iCloud mirror and the demo seed all go
    through it so they can never resolve a day differently."""
    amap = {
        7: {"dates": {"2026-08-16", "2026-08-17"},
            "backup_on": {"2026-08-16": 8, "2026-08-17": None}},
        9: {"dates": {"2026-08-18"}, "backup_on": {"2026-08-18": 8}},
    }
    assert ch.away_view_on(amap, "2026-08-16") == {"ids": {7}, "backup": {7: 8}}
    assert ch.away_view_on(amap, "2026-08-17") == {"ids": {7}, "backup": {7: None}}
    assert ch.away_view_on(amap, "2026-08-18") == {"ids": {9}, "backup": {9: 8}}
    # a day nobody is away is an empty overlay, not a crash
    assert ch.away_view_on(amap, "2026-08-20") == {"ids": set(), "backup": {}}
    assert ch.away_view_on({}, "2026-08-16") == {"ids": set(), "backup": {}}


def test_biweekly_rotation_with_a_member_away_keeps_the_cycle():
    """T1: a biweekly ('days' + week_interval=2) ROTATION, epoch Mon 2026-08-03,
    Mon+Wed, order [1, 2]. Hand-walked occurrences and their normal assignees:
      8/03 Mon -> 1   8/05 Wed -> 2      (week 0, on cycle)
      8/10, 8/12                          (week 1, OFF cycle -> no rows)
      8/17 Mon -> 1   8/19 Wed -> 2      (week 2, on cycle)
      8/31 Mon -> 1                       (week 4, on cycle)
    Person 1 is away on 8/17 only: that turn falls to whoever's home, off-cycle
    days stay empty, and 8/31 comes back to 1 with no drift."""
    people = [P(1, "A"), P(2, "B")]
    chore = _biweekly_rot(9, [1, 2])
    away = {"ids": {1}, "backup": {}}

    def who(d, overlay=None):
        rows = ch.plan_rows([chore], people, d, overlay)
        return rows[0]["person_id"] if rows else None

    assert who(dt.date(2026, 8, 17)) == 1                      # normal turn
    assert who(dt.date(2026, 8, 17), away) == 2, "the turn falls to whoever's home"
    # an OFF-cycle day stays empty whether or not anyone is away
    assert who(dt.date(2026, 8, 10)) is None
    assert who(dt.date(2026, 8, 10), away) is None
    # back home: the sequence resumes exactly where it was, no drift
    assert who(dt.date(2026, 8, 19)) == 2
    assert who(dt.date(2026, 8, 31)) == 1


def test_interval_rotation_with_a_member_away_keeps_the_cycle():
    """T2: every-3-days rotation from Mon 2026-08-03, order [1, 2]:
      8/03 -> 1, 8/06 -> 2, 8/09 -> 1, 8/12 -> 2, 8/15 -> 1.
    Person 1 away on 8/09 hands that one turn to 2; the off-cycle days in
    between never occur; 8/15 returns to 1 without drift."""
    people = [P(1, "A"), P(2, "B")]
    chore = _interval_chore(9, 3, order=[1, 2])
    away = {"ids": {1}, "backup": {}}

    def who(d, overlay=None):
        rows = ch.plan_rows([chore], people, d, overlay)
        return rows[0]["person_id"] if rows else None

    assert who(dt.date(2026, 8, 9)) == 1
    assert who(dt.date(2026, 8, 9), away) == 2
    assert who(dt.date(2026, 8, 10), away) is None      # not an occurrence at all
    assert who(dt.date(2026, 8, 12)) == 2
    assert who(dt.date(2026, 8, 15)) == 1


def test_fixed_interval_chore_is_covered_on_cycle_days_only():
    """T3: a FIXED every-3-days chore owned by an away person with a backup is
    covered (covering_for set) on its on-cycle days and simply doesn't occur in
    between -- cover must never invent an occurrence."""
    people = [P(1, "A"), P(2, "B")]
    chore = _interval_chore(9, 3, owner=1)
    away = {"ids": {1}, "backup": {1: 2}}
    on_cycle = ch.plan_rows([chore], people, dt.date(2026, 8, 9), away)
    assert len(on_cycle) == 1
    assert on_cycle[0]["person_id"] == 2 and on_cycle[0]["covering_for"] == 1
    assert ch.plan_rows([chore], people, dt.date(2026, 8, 10), away) == []
    assert ch.plan_rows([chore], people, dt.date(2026, 8, 11), away) == []


def test_away_boundary_last_day_away_next_day_normal():
    """F6: the last inclusive away day reads 'away'; the day immediately after
    end_date reads its normal state -- proven through week_strip."""
    today = dt.date(2026, 8, 17)           # Sunday; window 8/11..8/17
    occ = {d: {1} for d in ("2026-08-14", "2026-08-15", "2026-08-16",
                            "2026-08-17")}
    cbd = {"2026-08-14": {1}, "2026-08-17": {1}}
    away = {"2026-08-15", "2026-08-16"}    # end_date inclusive on 8/16
    ws = ch.week_strip(occ, cbd, today, away)
    # window index: [8/11,8/12,8/13,8/14,8/15,8/16,8/17]
    assert ws[5] == "away", "8/16 is the last inclusive away day"
    assert ws[6] == "done", "8/17 (day after end_date) is a normal completed day"
    # and the streak counts the post-away day plus across the gap
    assert ch.streak(occ, cbd, today, away) == 2

# --- new routine types: every-N-days + biweekly (P1) ----------------------

def test_occurs_interval_every_n_days():
    c = C(schedule_kind="interval", interval_days=3, rotation_epoch="2026-08-03")
    e = dt.date(2026, 8, 3)
    assert ch.occurs(c, e)                              # offset 0
    assert ch.occurs(c, e + dt.timedelta(days=3))
    assert ch.occurs(c, e + dt.timedelta(days=6))
    assert not ch.occurs(c, e + dt.timedelta(days=1))
    assert not ch.occurs(c, e + dt.timedelta(days=2))
    assert not ch.occurs(c, e - dt.timedelta(days=3))   # before epoch


def test_occurs_biweekly_skips_off_weeks():
    c = C(schedule_kind="days", days_mask=0b1, week_interval=2,   # Monday, every 2 wks
          rotation_epoch="2026-08-03")
    assert ch.occurs(c, dt.date(2026, 8, 3))            # week 0 Mon — on
    assert not ch.occurs(c, dt.date(2026, 8, 10))       # week 1 Mon — off
    assert ch.occurs(c, dt.date(2026, 8, 17))           # week 2 Mon — on
    assert not ch.occurs(c, dt.date(2026, 8, 24))       # week 3 — off
    assert not ch.occurs(c, dt.date(2026, 8, 4))        # Tuesday, not masked
    # default (no week_interval) is still weekly
    weekly = C(schedule_kind="days", days_mask=0b1, rotation_epoch="2026-08-03")
    assert ch.occurs(weekly, dt.date(2026, 8, 10))


def test_rotation_advances_per_interval_occurrence():
    c = C(schedule_kind="interval", interval_days=2, assign_kind="rotation",
          rotation_order=[10, 20], fixed_person_id=None, rotation_epoch="2026-08-03")
    ids = {10, 20}
    e = dt.date(2026, 8, 3)
    assert ch.assignee_id(c, e, ids) == 10                          # occ 0
    assert ch.assignee_id(c, e + dt.timedelta(days=2), ids) == 20   # occ 1
    assert ch.assignee_id(c, e + dt.timedelta(days=4), ids) == 10   # occ 2


def test_rotation_advances_per_biweekly_occurrence():
    c = C(schedule_kind="days", days_mask=0b1, week_interval=2, assign_kind="rotation",
          rotation_order=[10, 20], fixed_person_id=None, rotation_epoch="2026-08-03")
    ids = {10, 20}
    # on-cycle Mondays only: 8/3 -> occ0, 8/17 -> occ1, 8/31 -> occ2
    assert ch.assignee_id(c, dt.date(2026, 8, 3), ids) == 10
    assert ch.assignee_id(c, dt.date(2026, 8, 17), ids) == 20
    assert ch.assignee_id(c, dt.date(2026, 8, 31), ids) == 10


def test_occurrences_before_biweekly_multibit_brute_force():
    # Mon+Thu (0b1001), every 2 weeks — exercises _f with bit_count>1 across cycles
    c = C(schedule_kind="days", days_mask=0b1001, week_interval=2,
          rotation_epoch="2026-08-03")
    epoch = dt.date(2026, 8, 3)
    count, d = 0, epoch
    for _ in range(400):
        assert ch.occurrences_before(c, d) == count, d
        if ch.occurs(c, d):
            count += 1
        d += dt.timedelta(days=1)


def test_occurrences_before_interval_brute_force():
    c = C(schedule_kind="interval", interval_days=5, rotation_epoch="2026-08-03")
    epoch = dt.date(2026, 8, 3)
    count, d = 0, epoch
    for _ in range(200):
        assert ch.occurrences_before(c, d) == count, d
        if ch.occurs(c, d):
            count += 1
        d += dt.timedelta(days=1)


# ---- review 2026-09-22: one person away moves only their own turns ----

FIVE = [{"id": i, "name": n, "color": "#000"} for i, n in
        [(1, "Ana"), (2, "Ben"), (3, "Cal"), (4, "Dee"), (5, "Eli")]]


def test_away_person_hands_only_their_own_turns_to_the_next_person_home():
    chore = _rot(9, [1, 2, 3, 4, 5])
    start = dt.date(2026, 9, 21)
    for k in range(14):
        d = start + dt.timedelta(days=k)
        normal = ch.plan_rows([chore], FIVE, d)[0]["person_id"]
        row = ch.plan_rows([chore], FIVE, d, {"ids": {1}, "backup": {}})[0]
        if normal == 1:
            # person 1's turn goes to the next person in the order who is home
            assert (row["person_id"], row["covering_for"]) == (2, 1), d
        else:
            # everyone else keeps exactly their usual day
            assert (row["person_id"], row["covering_for"]) == (normal, None), d


def test_cover_skips_past_anyone_else_who_is_away():
    chore = _rot(9, [1, 2, 3])
    d = next(dt.date(2026, 9, 21) + dt.timedelta(days=k) for k in range(3)
             if ch.plan_rows([chore], FIVE[:3], dt.date(2026, 9, 21) + dt.timedelta(days=k))[0]["person_id"] == 1)
    row = ch.plan_rows([chore], FIVE[:3], d, {"ids": {1, 2}, "backup": {}})[0]
    assert (row["person_id"], row["covering_for"]) == (3, 1)
    assert ch.plan_rows([chore], FIVE[:3], d, {"ids": {1, 2, 3}, "backup": {}}) == []


def test_a_person_with_two_slots_covers_from_the_right_slot():
    # a rotation can hold one person twice (two turns in the cycle), on
    # purpose. With 5 away in [5, 1, 5, 2], the slot-0 turn goes to 1 and the
    # slot-2 turn goes to 2: the cover must start from the turn's own slot.
    chore = _rot(9, [5, 1, 5, 2])
    start = dt.date(2026, 9, 21)
    seen = set()
    for k in range(12):
        d = start + dt.timedelta(days=k)
        slot = ch.occurrences_before(chore, d) % 4
        row = ch.plan_rows([chore], FIVE, d, {"ids": {5}, "backup": {}})[0]
        if slot == 0:
            assert (row["person_id"], row["covering_for"]) == (1, 5), d
            seen.add(0)
        elif slot == 2:
            assert (row["person_id"], row["covering_for"]) == (2, 5), d
            seen.add(2)
    assert seen == {0, 2}


# --- rotate_every='week': one person all week, the next person next week ----
# (owner, 2026-10-18: "person a has a chore all this week, person b has it all
# next week, then back to a and repeat")

def _weekly_rot(cid, order, **kw):
    d = _rot(cid, order)
    d.update(rotate_every="week", rotation_epoch="2026-08-05")   # a Wednesday
    d.update(kw)
    return d


def _who(chore, people, d, overlay=None):
    rows = ch.plan_rows([chore], people, d, overlay)
    return rows[0]["person_id"] if rows else None


def test_weekly_rotation_keeps_one_person_all_week():
    people = [P(1, "A"), P(2, "B")]
    chore = _weekly_rot(5, [1, 2])
    # the epoch's own week (Mon 8/03 .. Sun 8/09, from the Wednesday it was made)
    for day in range(5, 10):
        assert _who(chore, people, dt.date(2026, 8, day)) == 1
    # the next Monday the turn passes, and B has every day of that week
    for day in range(10, 17):
        assert _who(chore, people, dt.date(2026, 8, day)) == 2
    # and back to A, and so on
    assert _who(chore, people, dt.date(2026, 8, 17)) == 1
    assert _who(chore, people, dt.date(2026, 8, 23)) == 1     # Sunday, same week
    assert _who(chore, people, dt.date(2026, 8, 24)) == 2     # Monday, next week


def test_weekly_rotation_turns_over_on_monday_not_sunday():
    chore = _weekly_rot(5, [1, 2])
    sun, mon = dt.date(2026, 8, 9), dt.date(2026, 8, 10)
    assert ch.turn_slot(chore, sun) == 0
    assert ch.turn_slot(chore, mon) == 1


def test_weekly_rotation_three_people_and_repeats():
    people = [P(1), P(2), P(3)]
    chore = _weekly_rot(5, [1, 2, 3])
    # one day in each week, from the epoch's Wednesday on
    weeks = [dt.date(2026, 8, 5) + dt.timedelta(weeks=k) for k in range(7)]
    assert [_who(chore, people, m) for m in weeks] == [1, 2, 3, 1, 2, 3, 1]
    # a person listed twice gets two weeks in the cycle
    twice = _weekly_rot(6, [1, 1, 2])
    assert [_who(twice, people, m) for m in weeks[:4]] == [1, 1, 2, 1]


def test_weekly_rotation_on_chosen_days_only_counts_weeks():
    """Mon+Thu only: the person is the same on both days of a week, whatever
    the number of occurrences, and the next week passes the turn."""
    people = [P(1), P(2)]
    chore = _weekly_rot(5, [1, 2], schedule_kind="days", days_mask=0b0001001)
    assert _who(chore, people, dt.date(2026, 8, 6)) == 1      # Thu, week 0
    assert _who(chore, people, dt.date(2026, 8, 10)) == 2     # Mon, week 1
    assert _who(chore, people, dt.date(2026, 8, 13)) == 2     # Thu, week 1
    assert _who(chore, people, dt.date(2026, 8, 11)) is None  # Tue: not a chore day


def test_weekly_rotation_on_an_every_other_week_schedule_still_alternates():
    """Every other week + switching weekly: the turn passes once per week the
    chore actually happens, so two people alternate instead of one person
    landing on every on-cycle week."""
    people = [P(1), P(2)]
    chore = _weekly_rot(5, [1, 2], schedule_kind="days", days_mask=0b0000001,
                        week_interval=2)
    # epoch week (Aug 3) is on-cycle but its Monday predates the Wednesday
    # epoch; the next on-cycle Mondays are Aug 17, Aug 31, Sep 14, Sep 28
    on_cycle = [dt.date(2026, 8, 17) + dt.timedelta(weeks=2 * k) for k in range(4)]
    assert [_who(chore, people, m) for m in on_cycle] == [2, 1, 2, 1]
    assert _who(chore, people, dt.date(2026, 8, 10)) is None   # off week


def test_weekly_rotation_away_person_is_covered_only_on_their_own_days():
    people = [P(1), P(2), P(3)]
    chore = _weekly_rot(5, [1, 2, 3])
    week1 = [dt.date(2026, 8, 10) + dt.timedelta(days=k) for k in range(7)]   # B's week
    away = {"ids": {2}, "backup": {}}
    # B is away on Tuesday only: the next person home covers that one day
    rows = ch.plan_rows([chore], people, week1[1], away)
    assert rows[0]["person_id"] == 3 and rows[0]["covering_for"] == 2
    # the rest of B's week is still B's, and the week after is still C's
    assert _who(chore, people, week1[2]) == 2
    assert _who(chore, people, dt.date(2026, 8, 17)) == 3


def test_weekly_rotation_skips_an_inactive_person():
    people = [P(1), P(3)]          # person 2 has left the household
    chore = _weekly_rot(5, [1, 2, 3])
    # the turns fall among the people still active: week 0 -> 1, week 1 -> 3
    assert _who(chore, people, dt.date(2026, 8, 5)) == 1
    assert _who(chore, people, dt.date(2026, 8, 10)) == 3


def test_turn_rotation_default_is_unchanged():
    """No rotate_every (every row before the column existed) and 'turn' both
    pass the turn on every occurrence, exactly as before."""
    people = [P(1), P(2)]
    legacy = _rot(5, [1, 2])
    explicit = {**_rot(5, [1, 2]), "rotate_every": "turn"}
    days = [dt.date(2026, 1, 1) + dt.timedelta(days=k) for k in range(6)]
    assert [_who(legacy, people, d) for d in days] == [1, 2, 1, 2, 1, 2]
    assert [_who(explicit, people, d) for d in days] == [1, 2, 1, 2, 1, 2]


def test_weekly_rotation_rows_say_so_for_the_card():
    """plan_rows freezes rot=2 for a weekly rotation (1 for per-turn, 0 for
    one person), and day_plan hands the card rot_week so it can say whose
    week it is."""
    people = [P(1), P(2)]
    rows = ch.plan_rows([_weekly_rot(5, [1, 2]), _rot(6, [1, 2]), _fixed(7, 1)],
                        people, dt.date(2026, 8, 6))
    assert {r["chore_id"]: r["rot"] for r in rows} == {5: 2, 6: 1, 7: 0}
    plan = ch.day_plan(rows, people, set())
    flags = {c["id"]: (c["rot"], c["rot_week"]) for p in plan for c in p["chores"]}
    assert flags == {5: (True, True), 6: (True, False), 7: (False, False)}



def test_weekly_rotation_on_an_every_few_days_chore_counts_calendar_weeks():
    """Every 2 days, switching weekly: the turn passes on Monday whatever day
    the chore lands on (week_interval only means something for 'days')."""
    chore = _weekly_rot(5, [1, 2], schedule_kind="interval", interval_days=2, week_interval=2)
    assert ch.turn_slot(chore, dt.date(2026, 8, 9)) == 0     # Sunday of the epoch's week
    assert ch.turn_slot(chore, dt.date(2026, 8, 11)) == 1    # Tuesday, next week
    assert ch.turn_slot(chore, dt.date(2026, 8, 17)) == 2


def test_day_plan_marks_personal_goals_with_the_wallet_off():
    """The "right now" line must not nag about a personal goal. The wallet adds
    `kind` to a row only while it runs, so the plan carries its own mark."""
    people = [{"id": 1, "name": "Ava", "color": "#111111"}]
    rows = [{"person_id": 1, "chore_id": n, "title": "t", "icon": "", "rot": 0, "kind": k}
            for n, k in ((1, "house"), (2, "personal"), (3, "once"), (4, None))]
    chores_out = ch.day_plan(rows, people, set())[0]["chores"]
    assert [c["personal"] for c in chores_out] == [False, True, False, False]
