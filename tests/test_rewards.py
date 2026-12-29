"""The chore wallet's rules (rewards.py): calendar-day streaks, shields,
milestone bonuses, pay levels and cost projections. Pure, no I/O."""
import datetime as dt

from family_hub import rewards as rw

D0 = dt.date(2026, 12, 1)


def _days(n, start=D0):
    return [(start + dt.timedelta(days=i)).isoformat() for i in range(n)]


def _hist(spec, start=D0, kind="house"):
    """spec: a string, one char per day from ``start``:
    'k' a chore that was done, 'm' a chore left undone, 'r' nothing assigned,
    'a' away, 'u' a day the wall never served.
    Returns (rows_by_date, done, away, served, today)."""
    rows, done, away, served = {}, set(), set(), set()
    for i, ch in enumerate(spec):
        ds = (start + dt.timedelta(days=i)).isoformat()
        if ch == "u":
            continue
        served.add(ds)
        if ch == "a":
            away.add(ds)
            continue
        if ch in "km":
            rows[ds] = [{"chore_id": 1, "kind": kind}]
            if ch == "k":
                done.add((1, ds))
    today = start + dt.timedelta(days=len(spec) - 1)
    return rows, done, away, served, today


def _run(spec, **kw):
    rows, done, away, served, today = _hist(spec)
    return rw.run_state(rows, done, start=D0, today=today, away=away,
                        served=served, **kw)


def test_rest_days_count_as_kept():
    # a Friday-and-Sunday child: chores two days a week, all done
    spec = "".join("k" if (D0 + dt.timedelta(days=i)).weekday() in (4, 6) else "r"
                   for i in range(14))
    assert _run(spec).streak == 14


def test_today_unfinished_is_open_not_missed():
    r = _run("kkkm")
    assert r.streak == 3
    assert r.outcomes[(D0 + dt.timedelta(days=3)).isoformat()] == "open"


def test_rest_day_today_counts_now():
    assert _run("kkkr").streak == 4


def test_one_miss_spends_a_shield():
    r = _run("k" * 20 + "m" + "k" * 5)
    assert r.streak == 25 and r.shields == 0
    assert r.outcomes[(D0 + dt.timedelta(days=20)).isoformat()] == "saved"


def test_shields_cap_at_two():
    assert _run("k" * 60).shields == 2


def test_shields_off_means_a_miss_resets():
    r = _run("k" * 20 + "mk", shields_on=False)
    assert r.streak == 1 and r.shields == 0


def test_miss_without_shield_resets():
    r = _run("kkkkkmr")
    # the miss ends the run; the rest day after it starts a new one
    assert r.streak == 1
    r2 = _run("kkkkkm" + "k")
    assert r2.streak == 1 and r2.run_key == (D0 + dt.timedelta(days=6)).isoformat()


def test_away_and_unserved_are_neutral():
    r = _run("kaaauk")
    assert r.streak == 2
    assert r.outcomes[(D0 + dt.timedelta(days=1)).isoformat()] == "away"
    assert r.outcomes[(D0 + dt.timedelta(days=4)).isoformat()] == "unserved"


def test_personal_and_once_rows_never_count():
    ds = D0.isoformat()
    rows = {ds: [{"chore_id": 1, "kind": "house"},
                 {"chore_id": 2, "kind": "personal"},
                 {"chore_id": 3, "kind": "once"}]}
    r = rw.run_state(rows, {(1, ds)}, start=D0, today=D0, away=set(),
                     served={ds})
    assert r.streak == 1


def test_seed_carries_and_keys_the_run():
    r = _run("kkkk", seed=71, seed_key="seed:2026-12-01")
    assert r.streak == 75 and r.run_key == "seed:2026-12-01"
    # a miss with no shield ends the seeded run for good
    r = _run("km" + "k", seed=71, seed_key="seed:2026-12-01")
    assert r.streak == 1 and r.run_key != "seed:2026-12-01"


def test_no_lookback_cap():
    assert _run("k" * 400).streak == 400


def test_run_key_is_the_first_kept_day():
    r = _run("kkk")
    assert r.run_key == D0.isoformat()


HUNDRED = [[100, 10000]]


def test_milestones_default_hundred_repeats():
    assert rw.milestones_crossed(99, 100, HUNDRED) == [(100, 10000)]
    assert rw.milestones_crossed(150, 201, HUNDRED) == [(200, 10000)]
    assert rw.milestones_crossed(0, 0, HUNDRED) == []
    assert rw.milestones_crossed(10, 99, HUNDRED) == []
    assert rw.milestones_crossed(10, 500, []) == []


def test_milestones_custom_list_repeats():
    ms = [[25, 1000], [100, 6500]]
    assert rw.milestones_crossed(99, 126, ms) == [(100, 6500), (125, 1000)]
    assert rw.milestones_crossed(0, 25, ms) == [(25, 1000)]


SET = {"cents_per_chore": 30, "bonus_on": True, "milestones": HUNDRED,
       "levels_on": False, "levels": [[25, 35], [50, 40], [100, 45]]}


def test_rate_for_levels():
    assert [rw.rate_for(s, SET) for s in (0, 24, 25, 71, 100, 300)] == [30] * 6
    on = {**SET, "levels_on": True}
    assert [rw.rate_for(s, on) for s in (0, 24, 25, 71, 100, 300)] == \
        [30, 30, 35, 40, 45, 45]


def test_next_level():
    on = {**SET, "levels_on": True}
    assert rw.next_level(10, on) == (25, 35)
    assert rw.next_level(71, on) == (100, 45)
    assert rw.next_level(100, on) is None
    assert rw.next_level(10, SET) is None


def test_next_milestone_and_goal():
    assert rw.next_milestone(71, HUNDRED) == (100, 10000)
    assert rw.next_milestone(100, HUNDRED) == (200, 10000)
    assert rw.next_milestone(5, []) is None
    assert rw.goal_for(71, SET) == 100
    assert rw.goal_for(100, SET) == 200
    levels_only = {**SET, "bonus_on": False, "levels_on": True}
    assert rw.goal_for(47, levels_only) == 50
    assert rw.goal_for(120, levels_only) == 200      # past the top level
    neither = {**SET, "bonus_on": False}
    assert rw.goal_for(47, neither) == 100


def test_project_perfect_and_usual():
    kids = [{"id": 1, "chores_per_week": 36, "done_share": 1.0, "streak": 10},
            {"id": 2, "chores_per_week": 3, "done_share": 0.9, "streak": 10}]
    p = rw.project(kids, SET)
    a, b = p["children"]
    # perfect: every chore at the base rate plus $100 every 100 days
    assert a["perfect"]["week"] == 36 * 30 + 10000 * 7 // 100      # 1780
    assert a["perfect"]["month"] == round(1780 * 52 / 12)
    assert a["perfect"]["year"] == 1780 * 52
    # usual: the share actually done, and the bonus scaled by a clean week
    assert b["usual"]["week"] == round(3 * 0.9 * 30) + round(700 * 0.9 ** 7)
    assert p["total"]["perfect"]["week"] == a["perfect"]["week"] + b["perfect"]["week"]
    assert p["total"]["usual"]["year"] == a["usual"]["year"] + b["usual"]["year"]


def test_project_uses_top_level_when_levels_on():
    on = {**SET, "bonus_on": False, "levels_on": True}
    p = rw.project([{"id": 1, "chores_per_week": 10, "done_share": 1.0,
                     "streak": 30}], on)
    assert p["children"][0]["perfect"]["week"] == 10 * 45
    assert p["children"][0]["usual"]["week"] == 10 * 35


def test_format_cents():
    assert rw.format_cents(1850) == "$18.50"
    assert rw.format_cents(30) == "30¢"
    assert rw.format_cents(100) == "$1.00"
    assert rw.format_cents(0) == "$0.00"
    assert rw.format_cents(-250) == "-$2.50"


def test_shield_rules_apply_from_their_own_day():
    """Shields earned and spent under one rule stay that way when a later
    rule turns them off: each day is judged by the rule in force that day."""
    spec = "k" * 20 + "m" + "k" * 5
    on = [(D0.isoformat(), True, 20, 2)]
    later_off = on + [((D0 + dt.timedelta(days=23)).isoformat(), False, 20, 2)]
    a = _run(spec, shield_rules=on)
    b = _run(spec, shield_rules=later_off)
    assert a.streak == b.streak == 25
    # off from the start: the miss ends the run
    assert _run(spec, shield_rules=[(D0.isoformat(), False, 20, 2)]).streak == 5


# --- the wallet summary: what a wallet holds since the last payout ---------
# (owner, 2026-11-27: a summary per kid, "and an easy way to reset after
# payout". Paid already zeroes the wallet, so the summary starts from it.)

def _bonus(i, cents, day="2026-12-05"):
    return {"id": i, "kind": "bonus", "cents": cents, "day": day,
            "chores_n": None}


def _payout(i, cents, day, chores_n):
    return {"id": i, "kind": "payout", "cents": cents, "day": day,
            "chores_n": chores_n}


def test_since_payout_never_paid_counts_from_launch():
    s = rw.since_payout([], chores_done=12, balance_cents=360,
                        launch_day="2026-11-26", streak=47)
    assert s == {"since": "2026-11-26", "paid_before": False, "chores": 12,
                 "chore_cents": 360, "bonus_cents": 0, "paid_cents": 0, "total_cents": 360,
                 "streak": 47}


def test_since_payout_starts_at_the_last_payout():
    ledger = [_payout(1, 300, "2026-12-01", 10), _payout(2, 150, "2026-12-08", 15)]
    s = rw.since_payout(ledger, chores_done=19, balance_cents=120,
                        launch_day="2026-11-26", streak=20)
    assert (s["since"], s["paid_before"], s["chores"]) == ("2026-12-08", True, 4)
    assert (s["chore_cents"], s["bonus_cents"], s["total_cents"]) == (120, 0, 120)


def test_since_payout_counts_only_bonuses_after_the_payout():
    ledger = [_bonus(1, 10000, "2026-11-30"), _payout(2, 10300, "2026-12-01", 10),
              _bonus(3, 2500, "2026-12-03")]
    s = rw.since_payout(ledger, chores_done=13, balance_cents=2590,
                        launch_day="2026-11-26", streak=50)
    assert (s["chores"], s["chore_cents"], s["bonus_cents"], s["total_cents"]) == \
        (3, 90, 2500, 2590)


def test_since_payout_total_is_always_the_balance():
    # the money parts are split from the balance itself, so they can never
    # add up to anything else, even when a fix took money back
    ledger = [_payout(1, 300, "2026-12-01", 10), _bonus(2, 500)]
    for bal in (-30, 0, 470, 530, 12345):
        s = rw.since_payout(ledger, chores_done=9, balance_cents=bal,
                            launch_day="2026-11-26", streak=0)
        assert s["total_cents"] == bal
        assert s["chore_cents"] + s["bonus_cents"] == bal
    assert s["chores"] == -1          # a chore taken back after the payout


def test_since_payout_old_payout_without_a_count_uses_the_fallback():
    # a payout recorded before the count was kept on the payout row
    ledger = [_payout(1, 300, "2026-12-01", None)]
    s = rw.since_payout(ledger, chores_done=40, balance_cents=60,
                        launch_day="2026-11-26", streak=3, legacy_chores=2)
    assert s["chores"] == 2 and s["total_cents"] == 60


def test_since_payout_streak_may_be_unknown():
    s = rw.since_payout([], chores_done=0, balance_cents=0,
                        launch_day="2026-11-26", streak=None)
    assert s["streak"] is None and s["chores"] == 0


def test_since_payout_skips_a_bonus_paid_before_the_payout_on_the_same_day():
    ledger = [_bonus(1, 500, "2026-12-08"), _payout(2, 590, "2026-12-08", 3)]
    s = rw.since_payout(ledger, chores_done=3, balance_cents=0,
                        launch_day="2026-11-26", streak=3)
    assert (s["since"], s["bonus_cents"], s["chores"], s["total_cents"]) == \
        ("2026-12-08", 0, 0, 0)


# The free shield: a one-time gift (owner, 2026-12-04, "give everyone one
# freebie to start with"). It lands on its day and is then held or spent like
# any earned shield; a reset never brings it back.

def test_free_shield_saves_the_first_miss():
    r = _run("kkm" + "kk", gift_day=D0.isoformat())
    assert r.streak == 4 and r.shields == 0
    assert r.outcomes[(D0 + dt.timedelta(days=2)).isoformat()] == "saved"


def test_free_shield_is_held_until_used():
    assert _run("kkkk", gift_day=D0.isoformat()).shields == 1


def test_free_shield_is_given_once_not_after_a_reset():
    r = _run("kmm" + "k" + "m" + "k", gift_day=D0.isoformat())
    # the first miss spends the gift and the second ends the run. The new
    # run starts with no shield, so the miss on day 4 ends it too (a regrant
    # would have saved it)
    assert r.streak == 1 and r.shields == 0


def test_free_shield_lands_on_its_day_not_before():
    late = (D0 + dt.timedelta(days=3)).isoformat()
    r = _run("kkm" + "kk", gift_day=late)
    assert r.streak == 2          # the miss on day 2 came before the gift
    assert _run("kkkk", gift_day=late).shields == 1


def test_free_shield_counts_toward_the_cap():
    assert _run("k" * 60, gift_day=D0.isoformat()).shields == 2
    r = _run("k" * 20, gift_day=D0.isoformat())
    assert r.shields == 2         # the gift plus one earned at day 20


def test_free_shield_waits_while_shields_are_off():
    later = (D0 + dt.timedelta(days=2)).isoformat()
    rules = [(D0.isoformat(), False, 20, 2), (later, True, 20, 2)]
    # a miss while shields are off ends the run: the gift was not there yet
    r = _run("km" + "kk", gift_day=D0.isoformat(), shield_rules=rules)
    assert r.streak == 2 and r.shields == 1   # it arrived once they came on
    assert r.outcomes[(D0 + dt.timedelta(days=1)).isoformat()] == "missed"


def test_free_shield_waits_for_room_under_the_cap():
    # two shields earned by day 40 (the 20th and 40th kept days), so on the
    # gift day (day 41) there is no room and the gift waits
    gift = (D0 + dt.timedelta(days=41)).isoformat()
    r = _run("k" * 42, gift_day=gift)
    assert r.shields == 2
    r = _run("k" * 42 + "m" + "k", gift_day=gift)
    # the miss spends one, and the waiting gift fills the space next day
    assert r.streak == 43 and r.shields == 2
    r = _run("k" * 42 + "m" + "k", gift_day=None)
    assert r.shields == 1                     # without the gift: one left


def test_free_shield_waits_while_the_cap_is_zero():
    later = (D0 + dt.timedelta(days=2)).isoformat()
    rules = [(D0.isoformat(), True, 20, 0), (later, True, 20, 2)]
    r = _run("kk" + "kmk", gift_day=D0.isoformat(), shield_rules=rules)
    assert r.streak == 4 and r.shields == 0
    assert r.outcomes[(D0 + dt.timedelta(days=3)).isoformat()] == "saved"


def test_free_shield_saves_a_miss_on_its_own_day():
    r = _run("kkmk", gift_day=(D0 + dt.timedelta(days=2)).isoformat())
    assert r.streak == 3
    assert r.outcomes[(D0 + dt.timedelta(days=2)).isoformat()] == "saved"


def test_free_shield_given_on_an_away_day_is_kept():
    r = _run("ka" + "mk", gift_day=(D0 + dt.timedelta(days=1)).isoformat())
    assert r.streak == 2
    assert r.outcomes[(D0 + dt.timedelta(days=2)).isoformat()] == "saved"


def test_no_gift_day_means_no_free_shield():
    assert _run("kkkk").shields == 0
    assert _run("kkmk").streak == 1           # the miss ends the run


# Giving a shield back (owner, 2026-12-07: a shield spent on a 2-day streak
# wasn't worth it to the child). The shield is still spent automatically;
# a day the child gave back ends the run and keeps the shield for later.

def _ds(i):
    return (D0 + dt.timedelta(days=i)).isoformat()


def test_a_given_back_day_ends_the_run_and_keeps_the_shield():
    r = _run("kkm" + "k", gift_day=D0.isoformat(), given_back={_ds(2)})
    assert r.outcomes[_ds(2)] == "given_back"
    assert r.streak == 1 and r.shields == 1
    assert r.run_key == _ds(3)              # a new run starts after it


def test_without_giving_back_the_same_day_is_saved():
    r = _run("kkm" + "k", gift_day=D0.isoformat())
    assert r.outcomes[_ds(2)] == "saved"
    assert r.streak == 3 and r.shields == 0


def test_the_kept_shield_saves_a_later_miss():
    r = _run("kkm" + "kkm" + "k", gift_day=D0.isoformat(), given_back={_ds(2)})
    assert r.outcomes[_ds(5)] == "saved"
    assert r.streak == 3 and r.shields == 0


def test_an_earned_shield_given_back_stays_held():
    r = _run("k" * 20 + "m" + "k", given_back={_ds(20)})
    assert r.outcomes[_ds(20)] == "given_back"
    assert r.streak == 1 and r.shields == 1


def test_giving_back_a_day_that_needed_no_shield_changes_nothing():
    # kept, or no shield held: judged as usual
    assert _run("kkk", given_back={_ds(1)}).streak == 3
    r = _run("kkm" + "k", given_back={_ds(2)})
    assert r.outcomes[_ds(2)] == "missed" and r.streak == 1 and r.shields == 0


def test_giving_back_while_shields_are_off_is_a_plain_miss():
    rules = [(D0.isoformat(), False, 20, 2)]
    r = _run("kkm" + "k", gift_day=D0.isoformat(), given_back={_ds(2)},
             shield_rules=rules)
    assert r.outcomes[_ds(2)] == "missed" and r.streak == 1


def test_a_shield_is_never_spent_on_a_zero_day_streak():
    # the gift lands on day 0, which is missed: nothing to save, so the
    # miss is a plain miss and the shield is still there for the next one
    r = _run("m" + "kk", gift_day=D0.isoformat())
    assert r.outcomes[_ds(0)] == "missed"
    assert r.streak == 2 and r.shields == 1
    r = _run("m" + "km" + "k", gift_day=D0.isoformat())
    assert r.outcomes[_ds(2)] == "saved" and r.streak == 2 and r.shields == 0


def test_a_zero_day_miss_after_a_give_back_keeps_the_shield():
    r = _run("kkm" + "m" + "kk", gift_day=D0.isoformat(), given_back={_ds(2)})
    assert r.outcomes[_ds(3)] == "missed"
    assert r.streak == 2 and r.shields == 1


def test_the_shown_streak_starts_over_after_the_last_step():
    s = {"bonus_on": True, "restart_on": True, "milestones": [[50, 1000], [100, 10000]]}
    assert [rw.lap(n, s) for n in (0, 1, 50, 99, 100, 101, 150, 200, 201)] \
        == [0, 1, 50, 99, 100, 1, 50, 100, 1]
    for off in ({"restart_on": False}, {"bonus_on": False}, {"milestones": []}):
        assert rw.lap(101, {**s, **off}) == 101
        assert rw.lap_goal(101, 150, {**s, **off}) == 150
    goal = lambda n: rw.lap_goal(n, rw.goal_for(n, s), s)
    assert [goal(n) for n in (0, 49, 50, 99, 100, 101, 150, 199, 200, 201)] \
        == [50, 50, 100, 100, 100, 50, 100, 100, 100, 50]
