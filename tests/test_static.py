"""Frontend contract tests — no browser, no server.

The wall page has a JS runner for its pure helpers (test_js.py); these pin the
file-level conventions the design spec is built on: every referenced class is
styled, the climate palette tokens are present, scripts load in order,
and — because the three full-screen iframe URLs come from the API at runtime —
no literal http(s) URL appears anywhere in the committed frontend (a LAN wall
display reaches nothing on the internet).
"""
import json
import math
import re
from pathlib import Path

import pytest

STATIC = Path(__file__).resolve().parents[1] / "src" / "family_hub" / "web" / "static"

CSS = (STATIC / "styles.css").read_text()
HTML_FILES = sorted(STATIC.glob("*.html"))
JS_FILES = sorted(STATIC.glob("*.js"))
ALL_HTML = "\n".join(p.read_text() for p in HTML_FILES)
ALL_JS = "\n".join(p.read_text() for p in JS_FILES)
OSK = (STATIC / "osk.js").read_text()
HUB = (STATIC / "hub.js").read_text()
APP_PY = (STATIC.parents[1] / "app.py").read_text()
CONFIG_PY = (STATIC.parents[1] / "config.py").read_text()
COMMON = (STATIC / "common.js").read_text()
SETTINGS = (STATIC / "settings.js").read_text()

# The NEW load-bearing theme tokens (Task 10 finished the migration off the
# legacy dark-only names). Every one must be defined so the whole wall chrome
# resolves in BOTH themes.
PALETTE_TOKENS = ["--ground", "--surface", "--surface-2", "--edge", "--edge-soft",
                  "--ink", "--dim", "--faint", "--good", "--warn", "--crit",
                  "--accent", "--accent-ink", "--accent-soft"]

_CLASS_TOKEN = re.compile(r"[A-Za-z][A-Za-z0-9_-]*$")
# `f-*` are query hooks for common.js's reusable chore form — they exist to be
# selected in JS, never to be styled (the visible styling rides sibling classes
# like .segmented / .day-chips / .txt-input). Listed here on purpose.
UNSTYLED_OK = {"disabled",   # the attribute, not a class
               "f-title", "f-icon", "f-repeat", "f-days", "f-assign",
               "f-person", "f-rotadd", "f-rotation", "f-rothint", "f-error",
               # routine-type + reminder-times hooks (styling rides sibling
               # classes: .segmented / .interval-row / .txt-input / .time-list)
               "f-weekfreq", "f-interval", "f-intervaldays", "f-timeinput",
               "f-timeadd", "f-times",
               # the plain-words form (2026-10-19): styling rides .emoji-row,
               # .sub-field, .preset-row, .person-chips, .chore-preview,
               # .preview-cells, .preview-first, .remind, .chore-summary
               "f-emoji", "f-weekly", "f-presets", "f-each", "f-turns",
               "f-rotevery", "f-preview", "f-cells", "f-first", "f-turnnote", "f-remind",
               "f-remindcount", "f-summary",
               # house chore or personal goal (chore wallet): rides .field
               # and .segmented
               "f-kindfield", "f-kind"}


def _js_block(src, start):
    """One top-level function, from its first line to its closing brace."""
    src = src[src.index(start):]
    return src[:src.index("\n}\n") + 2]


def _css_rule(selector):
    out = []
    for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", CSS):
        if re.search(rf"{re.escape(selector)}(?![\w-])", m.group(1)):
            out.append(m.group(2))
    return "\n".join(out)


def _referenced_classes():
    refs = set()
    for m in re.finditer(r'class="([^"]*)"', ALL_HTML + ALL_JS):
        for tok in m.group(1).split():
            if "${" not in tok and _CLASS_TOKEN.fullmatch(tok):
                refs.add(tok)
    for m in re.finditer(r"classList\.(?:add|toggle|remove)\('([\w-]+)'", ALL_JS):
        refs.add(m.group(1))
    # conditional class appends inside template expressions: `${c ? ' foo' : ''}`
    for m in re.finditer(r"\?\s*'\s+([A-Za-z][A-Za-z0-9_ -]*)'", ALL_JS):
        for tok in m.group(1).split():
            if _CLASS_TOKEN.fullmatch(tok):
                refs.add(tok)
    return refs


def test_every_referenced_class_is_styled():
    missing = sorted(
        c for c in _referenced_classes()
        if c not in UNSTYLED_OK and not re.search(rf"\.{re.escape(c)}(?![\w-])", CSS)
    )
    assert missing == [], f"classes referenced but absent from styles.css: {missing}"


def test_palette_tokens_present():
    for tok in PALETTE_TOKENS:
        assert f"{tok}:" in CSS, f"missing palette token {tok}"


@pytest.mark.parametrize("html_path", HTML_FILES, ids=lambda p: p.name)
def test_common_js_loads_before_page_script(html_path):
    # strip cache-buster queries (?v=N) before comparing names
    scripts = [s.split("?")[0] for s in
               re.findall(r'<script src="([^"]+)"', html_path.read_text())]
    page = [s for s in scripts if s in ("hub.js",)]
    if page:
        assert "common.js" in scripts
        for p in page:
            assert scripts.index("common.js") < scripts.index(p), \
                f"{p} depends on common.js globals — order matters"


@pytest.mark.parametrize("html_path", HTML_FILES, ids=lambda p: p.name)
def test_viewport_meta_present(html_path):
    assert 'name="viewport"' in html_path.read_text(), \
        f"{html_path.name} missing the viewport meta"


def test_no_external_resources():
    for p in HTML_FILES + JS_FILES:
        assert "@import" not in p.read_text(), f"{p.name} pulls a remote stylesheet"
    assert "@import" not in CSS


def test_no_literal_http_urls_anywhere():
    """The three overlay iframe URLs are delivered by /api/hub at runtime, so a
    committed http(s) literal would either be dead or a smuggled external ref."""
    for label, text in (("html", ALL_HTML), ("js", ALL_JS), ("css", CSS)):
        found = re.findall(r"https?://\S+", text)
        assert not found, f"literal URL(s) in {label}: {found}"


# ------------------------------------------------- design-spec additions

def test_chore_row_is_a_big_tap_target():
    # was >= 64; compacted to fit more chores per column (operator,
    # 2026-08-15). 48px stays the floor — the common touch-target minimum.
    # _css_rule concatenates the base rule and the wall override (below) in file
    # order, so this first min-height match is the base (phone) rule — the one
    # that must stay >= 48. The wall override is checked separately.
    rule = _css_rule(".chore-row")
    m = re.search(r"min-height:\s*(\d+)px", rule)
    assert m and int(m.group(1)) >= 48, ".chore-row must be >= 48px (tap target)"


def test_wall_chore_row_stays_a_comfortable_row():
    # The wall is mouse-only, so a min-width:1001px override compacts chore rows
    # below the 48px phone touch floor to fit more of the family (operator,
    # 2026-08-24: "compact a little so more fits on my hp screen"). Pin a floor
    # so a later "make it tighter" can't collapse the rows to an unreadable
    # sliver, and confirm the compaction is a WALL-scoped override (min-width),
    # never an edit to the base rule the phone shares.
    m = re.search(r"@media\s*\(min-width:\s*1001px\)\s*\{(.*?)\n\}", CSS, re.S)
    assert m, "expected a min-width:1001px wall-density block in styles.css"
    block = m.group(1)
    cm = re.search(r"\.chore-row\s*\{[^}]*min-height:\s*(\d+)px", block)
    assert cm, "the wall block must set a compacted .chore-row min-height"
    assert 40 <= int(cm.group(1)) < 48, \
        "wall chore row must compact (< 48px) yet stay comfortable (>= 40px)"


def test_wall_todo_row_stays_a_comfortable_row():
    # Same wall-only density treatment as the chore rows: the to-do rows compact
    # below their guarded 52px phone touch floor on the mouse-only wall (operator,
    # 2026-08-24). Pin a comfortable floor and confirm it's the wall-scoped
    # override, not an edit to the base rule the phone shares.
    m = re.search(r"@media\s*\(min-width:\s*1001px\)\s*\{(.*?)\n\}", CSS, re.S)
    assert m, "expected a min-width:1001px wall-density block in styles.css"
    block = m.group(1)
    tm = re.search(r"\.todo-row-full\s*\{[^}]*min-height:\s*(\d+)px", block)
    assert tm, "the wall block must set a compacted .todo-row(-full) min-height"
    assert 40 <= int(tm.group(1)) < 52, \
        "wall to-do row must compact (< 52px) yet stay comfortable (>= 40px)"


def test_weather_forecast_strip_classes_are_styled():
    # The 5-day strip's visible classes must all be styled, so a rename in hub.js
    # (wxForecastHtml / wxGlyph) can't ship an unstyled, misaligned strip — same
    # guard pattern as the chore-form controls below.
    for cls in (".wx-forecast", ".wf-day", ".wf-lbl", ".wf-today", ".wf-temps",
                ".wf-hi", ".wf-lo", ".wf-ico", ".wf-pp", ".wf-bar",
                ".wx-glyph", ".wg-cloud", ".wg-sun", ".wg-halo", ".wg-ray",
                ".wg-drop", ".wg-bolt", ".wg-flake", ".wg-fog"):
        assert _css_rule(cls).strip(), f"{cls} (forecast strip) is unstyled"
    # the marks are built in hub.js with these class names; one that the page
    # draws but the stylesheet forgot would paint in the browser's default black
    for cls in set(re.findall(r'class="(wg-[a-z]+)', ALL_JS)):
        assert _css_rule(f".{cls}").strip(), f".{cls} (a forecast mark part) is unstyled"


def test_chore_form_schedule_and_reminder_controls_are_styled():
    # The routine-type + reminder-times controls added to the shared chore form.
    # Pin each visible class is actually styled so the editor can't render the
    # interval stepper / week-cadence toggle / time chips unstyled.
    for cls in (".interval-row", ".interval-word", ".interval-num",
                ".time-add", ".time-input", ".time-add-btn",
                ".time-list", ".time-chip"):
        assert _css_rule(cls).strip(), f"{cls} (chore form control) is unstyled"


def test_chore_form_time_and_number_inputs_avoid_ios_zoom_and_are_tap_targets():
    # The <input type=time> (reminder add) and <input type=number> (every-N-days)
    # both ride the shared .txt-input box, which MUST stay >= 16px font (or iOS
    # Safari zooms the page on focus) and >= 44px tall (tap target, CLAUDE.md).
    box = _css_rule(".txt-input")
    fs = re.search(r"font-size:\s*(\d+)px", box)
    assert fs and int(fs.group(1)) >= 16, ".txt-input font must be >= 16px (no iOS zoom-on-focus)"
    ht = re.search(r"height:\s*(\d+)px", box)
    assert ht and int(ht.group(1)) >= 44, ".txt-input must be a >= 44px tap target"
    # Both new inputs must carry txt-input so they inherit that box (a width-only
    # override that dropped it would reintroduce the zoom/tap bug).
    for cls in ("interval-num", "time-input"):
        assert re.search(rf'class="txt-input[^"]*\b{cls}\b', ALL_JS), \
            f".{cls} must be applied alongside .txt-input"
    # The Add-time button and the time chips are their own tap targets.
    for cls in (".time-add-btn", ".time-chip"):
        rule = _css_rule(cls)
        m = re.search(r"(?:min-)?height:\s*(\d+)px", rule)
        assert m and int(m.group(1)) >= 44, f"{cls} must be a >= 44px tap target"


def test_person_editor_icloud_list_picker_and_badge():
    # The person→iCloud-list picker is a .txt-input <select> (so it inherits the
    # guarded >=16px/>=44px box — no iOS zoom-on-focus, real tap target), and the
    # "mirrored" badge shown next to a mapped person is styled.
    assert '<select class="txt-input" data-plist>' in ALL_JS, \
        "the iCloud-list picker must be a .txt-input <select> (>=16px font / >=44px tall)"
    assert _css_rule(".padmin-badge").strip(), ".padmin-badge (iCloud mirror tag) is unstyled"


def test_reminder_list_picker_avoids_ios_zoom_and_is_a_tap_target():
    # The reminders add row's list <select> shows on the phone To-Dos tab. A
    # sub-16px font makes iOS Safari zoom the page on focus (the same trap the
    # .todo-add input avoids), and it needs a real tap target. Pin both.
    rule = _css_rule(".todo-list-select")
    assert rule.strip(), ".todo-list-select must be styled"
    fs = re.search(r"font-size:\s*(\d+)px", rule)
    assert fs and int(fs.group(1)) >= 16, "list picker font must be >= 16px (no iOS zoom-on-focus)"
    mh = re.search(r"min-height:\s*(\d+)px", rule)
    assert mh and int(mh.group(1)) >= 44, "list picker must be a >= 44px tap target"


def test_todo_and_reminder_rows_and_actions_are_big_tap_targets():
    # The to-do / reminder rows and the delete/move action pills are all real
    # touch targets on the wall and the phone. Only .chore-row was guarded; pin
    # these too so a future compaction can't quietly shrink them below the
    # ~44px floor (CLAUDE.md). Rows share one rule; the action pills another.
    row = _css_rule(".todo-row, .todo-row-full")
    rm = re.search(r"min-height:\s*(\d+)px", row)
    assert rm and int(rm.group(1)) >= 44, ".todo-row(-full) must be a >= 44px tap target"
    act = _css_rule(".todo-act")
    am = re.search(r"min-height:\s*(\d+)px", act)
    assert am and int(am.group(1)) >= 44, ".todo-act (delete/move) must be a >= 44px tap target"


def test_shield_answer_buttons_are_44px_targets():
    # The day after a save, a child taps Keep my streak / Start over at
    # 0 / Undo on the card (2026-12-07). Each is its own tap target, and no later rule may
    # shrink it; the line is in the card's flow, never fixed or blurred.
    rule = _css_rule(".shield-btn")
    m = re.search(r"min-height:\s*(\d+)px", rule)
    assert m and int(m.group(1)) >= 44, ".shield-btn must be a >= 44px tap target"
    for later in re.findall(r"\.shield-btn[^{]*\{([^}]*)\}", CSS):
        h = re.search(r"min-height:\s*(\d+)px", later)
        assert not h or int(h.group(1)) >= 44, "a .shield-btn rule shrinks the tap target"
    offer = _css_rule(".shield-offer")
    assert "position: fixed" not in offer and "backdrop-filter" not in offer


def test_todo_digest_card_tier_classes_are_styled():
    # The wall To-Do card is a 3-tier digest (todoDigest/todoCardHtml in hub.js):
    # a labelled head per tier, its open count, and a "+N more" tap-through. Pin
    # that each class is styled so the digest can't render unstyled, and that the
    # "+N more" control clears the ~44px tap floor (CLAUDE.md) like the rows.
    for cls in (".todo-grp-head", ".todo-grp-count", ".todo-more"):
        assert _css_rule(cls).strip(), f"{cls} (To-Do digest card) is unstyled"
    more = _css_rule(".todo-more")
    mm = re.search(r"min-height:\s*(\d+)px", more)
    assert mm and int(mm.group(1)) >= 44, ".todo-more must be a >= 44px tap target"


def test_reminder_bucket_list_reuses_the_shared_row_and_box_classes():
    # The iCloud reminders view is built from the same .todo-row(-full)/.card
    # chrome as the local list — not a parallel styling system that could drift.
    # Pin that the source-chip + stacked-list classes it DOES add are styled.
    for cls in (".shead-chip", ".rem-list", ".rem-due", ".rem-pri"):
        assert _css_rule(cls).strip(), f"{cls} (iCloud reminders view) is unstyled"


def test_celebration_is_reduced_motion_guarded():
    assert ".card-celebrate" in CSS, "missing the completion celebration class"
    assert "prefers-reduced-motion" in CSS, "celebration must be reduced-motion guarded"


def test_cloud_drift_exit_is_container_relative():
    # The cloud drift must exit relative to the ACTUAL sky width, not a fixed px.
    # A fixed-px exit (translateX(420px)) cleared the 338px desktop column but
    # left the cloud mid-sky on the wider mobile/full-screen weather view, so it
    # snapped back on-screen — the visible "crazy reset". The fix: .sky is a
    # query container and the keyframe exits at 100cqw (+ margin), off-screen at
    # any width. Don't regress either half.
    # `\.sky\s*\{` (not `\.sky\b`) binds this to the bare `.sky {` rule — `\b`
    # would also match `.sky-cloud {`, `.sky-sun {`, etc., letting container-type
    # on the wrong selector satisfy it falsely (cqw would then resolve against
    # the wrong ancestor).
    assert re.search(r"\.sky\s*\{[^{}]*container-type\s*:\s*inline-size",
                     CSS), ".sky must be a query container (container-type: inline-size)"
    drift = re.search(r"@keyframes\s+drift\s*\{(?:[^{}]|\{[^{}]*\})*\}", CSS)
    assert drift, "missing @keyframes drift"
    to = re.search(r"\bto\s*\{[^{}]*\}", drift.group(0))
    assert to and "cqw" in to.group(0), \
        "cloud drift 'to' must exit at a container-relative width (100cqw), " \
        "not a fixed px that re-breaks the wide sky"
    # The "reset happens off-screen" promise also relies on .sky clipping — drop
    # overflow:hidden and a cloud driving to 100cqw+20px spills visibly past the
    # right edge instead of vanishing.
    assert re.search(r"\.sky\s*\{[^{}]*overflow\s*:\s*hidden", CSS), \
        ".sky must keep overflow:hidden so the off-screen drift exit stays clipped"


def test_sky_loops_are_not_phased_by_fixed_css_delays():
    # The weather card re-renders every 60s, restarting each sky animation from
    # its delay. A fixed CSS animation-delay on a sky loop snapped the clouds
    # back to the same spot every minute; skySceneHtml stamps a wall-clock phase
    # inline instead (SKY_LOOPS in hub.js). A CSS delay on an element rule would
    # only be overridden by that inline style, but on the rain/snow
    # pseudo-elements the CSS rule IS the delay, so it must read the --ph vars.
    for rule in re.finditer(r"\.sky-(?:cloud|sun|stars|fog|snow|rain)[^{}]*\{([^{}]*)\}", CSS):
        body = rule.group(1)
        for d in re.findall(r"animation-delay\s*:\s*([^;}]+)", body):
            assert d.strip().startswith("var(--ph-"), \
                f"sky loop has a fixed animation-delay ({d.strip()}); phase it from SKY_LOOPS instead"
        # a delay can also hide in the shorthand as a SECOND time value
        for a in re.findall(r"animation\s*:\s*([^;}]+)", body):
            times = re.findall(r"-?[\d.]+m?s\b", a)
            assert len(times) <= 1, \
                f"sky loop shorthand carries a fixed delay ({a.strip()}); phase it from SKY_LOOPS instead"
    for sel, var in ((r"\.sky-rain::before", "--ph-a"), (r"\.sky-rain::after", "--ph-b"),
                     (r"\.sky-snow::before", "--ph-a"), (r"\.sky-snow::after", "--ph-b")):
        # anchor on the rule's own selector (after a `}` or line start), so the
        # shared `.sky-rain::before, .sky-rain::after {` rule can't match
        m = re.search(r"(?:^|\})\s*" + sel + r"\s*\{([^{}]*)\}", CSS, re.M)
        assert m and re.search(r"animation-delay\s*:\s*var\(" + var, m.group(1)), \
            f"{sel} must take its phase from var({var})"


def test_week_strip_state_classes_are_styled():
    for cls in (".ws-done", ".ws-partial", ".ws-none", ".ws-rest", ".ws-away"):
        assert _css_rule(cls).strip(), f"{cls} week-strip state is unstyled"


def test_wall_renders_away_state():
    # F8: the old `"away" in js.lower()` was near-vacuous. Pin the actual class
    # the away branch emits AND that it carries a non-empty CSS rule, so a real
    # regression (renamed class, dropped style) is caught.
    assert "away-badge" in ALL_JS, "the away branch must render the away-badge"
    assert _css_rule(".away-badge").strip(), ".away-badge is unstyled"
    # the 5th week-strip state (away) must also be a styled cell
    assert _css_rule(".ws-away").strip(), ".ws-away (away week cell) is unstyled"


def test_wall_surfaces_away_overlay_failure():
    """S1b: when the server flags away_ok=false, the wall shows an unobtrusive
    note instead of silently rendering a genuinely-away person as present. Pin
    the flag check and the note text in hub.js (the DOM test proves it renders)."""
    assert "away_ok" in ALL_JS, "renderPeople must read the away_ok degraded flag"
    assert "away status unavailable" in ALL_JS, "the degraded-state note text"


def test_no_utc_today_fallback_in_hub():
    """The 'today' fallback must use local-midnight math (todayISO()), never
    `new Date().toISOString().slice(0, 10)` — toISOString() is UTC and rolls to
    tomorrow on a US evening, opening the calendar on the wrong month and marking
    the wrong 'today'. Every other date routine in the file is deliberately
    tz-local; keep the fallbacks in line."""
    assert "toISOString().slice(0, 10)" not in HUB and "toISOString().slice(0,10)" not in HUB, \
        "hub.js must not derive a local 'today' from UTC toISOString()"


def test_calendar_window_chain_stays_consistent():
    """The synced-window size is ONE number spread over four files, and every
    link is silent when it breaks:

        config window  >=  frontend fetch  <=  API ceiling

    Too big a fetch and /api/calendar 422s the wall's calendar on every load (an
    empty overlay, not a loud failure). Too small a fetch, or a config window
    below it, and `_calendar_block` caps the reported window back down, so the
    month view hatches "not synced" over days that ARE cached — the original
    complaint this window-widening fixed. Both directions must be pinned: a
    one-sided `fetch <= ceiling` guard passes happily with the fetch reverted to
    days=1. Checks EVERY fetch in the file, not just the first."""
    fetches = re.findall(r"/api/calendar\?days=(\d+)&past=(\d+)", HUB)
    assert fetches, "hub.js must fetch /api/calendar with explicit days/past"

    cap = re.search(r"^CAL_MAX_DAYS = (\d+)", APP_PY, re.M)
    assert cap, "app.py must define CAL_MAX_DAYS"
    ceiling = int(cap.group(1))

    # The server NAMES the window the wall fetches, and hub.js must ask for
    # exactly it. Equality, not `<=`: a one-sided bound is happily satisfied by a
    # fetch reverted to days=90, which is silent and is the original bug.
    want = re.search(r"^CAL_FETCH_DAYS = (\d+)", APP_PY, re.M)
    want_past = re.search(r"^CAL_FETCH_PAST = (\d+)", APP_PY, re.M)
    assert want and want_past, "app.py must name the wall's fetch window"
    want_days, want_back = int(want.group(1)), int(want_past.group(1))

    for raw_days, raw_past in fetches:
        assert (int(raw_days), int(raw_past)) == (want_days, want_back), (
            f"hub.js fetches {raw_days}/{raw_past} but app.py names "
            f"{want_days}/{want_back}; a fetch below the configured window "
            "silently caps the reported window and hatches cached days")

    assert want_days <= ceiling, \
        f"the wall fetches {want_days} days; /api/calendar rejects past {ceiling}"
    assert want_back <= ceiling, \
        f"the wall fetches {want_back} past days; /api/calendar rejects past {ceiling}"

    # Every shipped config must cover the fetch — below it, the reported window
    # caps to config and days that ARE cached hatch. config.demo.json counts:
    # the demo wall is the README screenshot and every visual gate.
    for name in ("config.example.json", "config.starter.json", "config.demo.json"):
        shipped = json.loads((STATIC.parents[3] / name).read_text())
        assert shipped["calendar_window_days"] >= want_days, \
            f"{name} syncs {shipped['calendar_window_days']} days, under the {want_days} fetched"
        assert shipped["calendar_past_days"] >= want_back, \
            f"{name} syncs {shipped['calendar_past_days']} past days, under the {want_back} fetched"

    # The dataclass defaults serve any config.json that omits the key; below the
    # fetch they silently hatch the difference on an otherwise healthy install.
    for field, floor in (("calendar_window_days", want_days),
                         ("calendar_past_days", want_back)):
        dflt = re.search(rf"^    {field}: int = (\d+)", CONFIG_PY, re.M)
        assert dflt, f"config.py must define a {field} default"
        assert int(dflt.group(1)) >= floor, \
            f"config.py defaults {field} to {dflt.group(1)}, under the {floor} fetched"


def test_calendar_full_view_claims_nothing_when_no_window_is_known():
    """A SPELLING ratchet, not coverage — don't mistake it for one.

    The behavior is pinned by `openOverlay("calendar"): the first paint never
    renders an unknown month as free` in tests/js/hub-dom.test.mjs, which drives
    the real entry point and COUNTS what the grid marks. Source-string
    assertions cannot see the two mutations that matter: moving the seed below
    the paint, and renaming the fallback variable while leaving the old string
    in a comment. Both restore the confident-lie behavior with every string here
    intact. This only keeps the load-bearing pieces from being deleted outright.
    """
    assert "|| emptyWindow(todayStr)" in HUB, \
        "renderCalFull must fall back to emptyWindow(), never to an unknown window"
    assert "const win = calWin && calWin.window;" not in HUB, \
        "the bare fail-open fallback is the bug; it must not come back"
    assert "loading_full: true" in HUB, \
        "the seeded first paint must be flagged in-flight, or its narrow " \
        "home-feed window reads as the final answer"


def test_calendar_overlay_opens_on_the_layout_default_view():
    """The calendar overlay picks its opening view from calDefaultMode() (Week
    agenda on a phone, month grid on the wall) rather than hard-coding 'month' —
    a phone-width month grid hides every event title. Pin the wiring so a future
    edit can't silently revert to the always-month default."""
    assert "calState.mode = calDefaultMode();" in HUB, \
        "the calendar overlay must open on calDefaultMode(), not a fixed 'month'"
    assert "matchMedia('(max-width: 1000px)')" in HUB, \
        "calDefaultMode must mirror the CSS phone breakpoint exactly"


def test_overlay_and_home_pill_styled():
    for cls in (".overlay", ".overlay-home"):
        assert _css_rule(cls).strip(), f"{cls} is unstyled"


def test_overlay_home_pill_stays_tappable_over_scaled_iframes():
    """The ⌂ home pill sits over the overlay content, which for a "fit" panel
    (weather/climate) is an iframe scaled with a CSS transform. On iOS Safari
    taps over that scaled iframe fall THROUGH the pill unless it owns its own
    compositing layer — leaving no way to exit the overlay (operator report,
    2026-08-15). The fix is a non-obvious one-liner that reads like removable
    cruft, so pin it: the pill must keep its own layer and sit clearly on top."""
    rule = _css_rule(".overlay-home")
    assert "translateZ(0)" in rule or "translate3d" in rule, \
        "overlay-home needs its own compositing layer or taps fall through the " \
        "scaled fit-panel iframe on iOS"
    z = re.search(r"z-index:\s*(\d+)", rule)
    assert z and int(z.group(1)) >= 10, \
        "overlay-home must sit above the overlay panel content"


def test_camera_zoom_button_and_load_order():
    """The way back from a zoomed camera sits over a scaled iframe video, so it
    needs the home pill's own layer, and a full-size tap."""
    rule = _css_rule(".cam-zoom-reset")
    assert "translateZ(0)" in rule and "min-height: 44px" in rule
    # the HD twin sits unseen in front while it loads: it must not take the touches
    assert "pointer-events: none" in _css_rule(".cam-hd-upgrade")
    assert "pointer-events: auto" in _css_rule(".cam-hd-upgrade.ready")
    index = (STATIC / "index.html").read_text()
    assert index.index("camzoom.js?v=") < index.index("hub.js?v=")


def test_person_screen_loads_first_and_the_name_is_finger_sized():
    index = (STATIC / "index.html").read_text()
    assert index.index("person.js?v=") < index.index("hub.js?v=")
    # the name looks like plain text; ::after is what makes it 44px tall
    grow = re.search(r"inset: -(\d+)px -\d+px -(\d+)px", _css_rule("button.person-name::after"))
    assert grow and 26 + int(grow[1]) + int(grow[2]) >= 44
    assert "overflow: visible" in _css_rule(".person-head button.person-name"), "a clip would cut the tap area off"


def test_every_phone_tab_has_a_line_icon_in_the_tabs_own_color():
    index = (STATIC / "index.html").read_text()
    tabs = re.findall(r'<button class="tab-btn[^>]*>(.*?)</button>', index)
    assert len(tabs) == 6
    for tab in tabs:
        assert re.match(r'<span class="tab-ico" aria-hidden="true"><svg viewBox="0 0 24 24">.+</svg></span>\w', tab), tab
    assert "stroke: currentColor" in _css_rule(".tab-ico svg")


def test_mobile_tabbar_stays_tappable():
    """The phone tab bar must be an IN-FLOW row at the bottom of the body flex
    column (the app shell), NOT a fixed bar floating over the scrolling page.
    A fixed bar kept going untappable on iOS Safari — a `backdrop-filter` blur
    made taps fall through it, and a `transform` made its hit area misalign when
    scrolled to the bottom (operator reports, 2026-08-15). An in-flow, solid,
    transform-free bar is reliably tappable at every scroll position. Pin all of
    that so a regression to the fixed-bar approach can't silently return."""
    # strip comments (so the rule's prose can't trip the checks) then whitespace
    # (so `position:fixed` / `position: fixed` and any reformatting both match)
    ns = re.sub(r"\s+", "", re.sub(r"/\*.*?\*/", "", _css_rule(".tabbar"), flags=re.S))
    assert "backdrop-filter:" not in ns, \
        "the tab bar must not use backdrop-filter — it breaks taps on iOS Safari"
    assert "transparent" not in ns, \
        "the tab bar background must be solid, not translucent"
    assert "position:fixed" not in ns, \
        "the tab bar must be in-flow (app shell), not fixed over the scroll area"
    assert "translateZ" not in ns and "translate3d" not in ns, \
        "no transform on the bar — it misaligns a fixed bar's taps on iOS"
    assert "position:static" in ns, \
        "the phone tab bar must be pinned in-flow (position: static)"


# The phone-shell rules are bounded by these marker comments in styles.css. They
# are a width media query (so the phone layout works with NO JS), and every rule
# is guarded by :root:not([data-layout="desktop"]) so choosing "desktop" in
# Settings suppresses the whole shell at any width (the Fire-TV escape hatch).
PHONE_SHELL_START = "/* >>> phone shell"
PHONE_SHELL_END = "/* <<< phone shell"
# The guard prefix every phone-shell rule carries.
SHELL_GUARD = ':root:not([data-layout="desktop"])'


def _phone_shell_css():
    """The phone-shell block, comments stripped. Bounded by the marker comments
    rather than a media query, since the shell is now attribute-keyed."""
    start = CSS.index(PHONE_SHELL_START)
    end = CSS.index(PHONE_SHELL_END)
    return re.sub(r"/\*.*?\*/", "", CSS[start:end], flags=re.S)


def _ns(s):
    """Whitespace-proof: strip spaces so `overflow:hidden` / `overflow: hidden`
    (and any future reformatting) both match."""
    return re.sub(r"\s+", "", s)


def _shell_rule(selector):
    """The declaration block of the phone-shell rule whose selector is EXACTLY
    `selector` (whitespace-insensitive), or None. Exact match avoids picking the
    combined `html, body` fallback rule when asked for the single `body` rule."""
    target = _ns(selector)
    for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", _phone_shell_css()):
        if _ns(m.group(1)) == target:
            return _ns(m.group(2))
    return None


def test_mobile_app_shell_scrolls_content_not_the_body():
    """The phone layout is an app shell: the body is a fixed-height flex column
    that itself does NOT scroll, the content region (.wrap) scrolls inside it,
    and the in-flow tab bar is the last row. This is what keeps the tab bar
    tappable at any scroll position (it never overlaps content) and makes
    scroll-to-top a single-container reset. Guard the shape so it can't regress
    to a fixed-bar-over-scrolling-body layout, which failed on iOS. The shell is
    a width media query guarded by :root:not([data-layout="desktop"]) so it
    needs no JS and a forced-desktop choice suppresses it."""
    body = _shell_rule(f'{SHELL_GUARD} body')
    assert body, f'no phone shell body rule keyed on {SHELL_GUARD} body'
    assert "overflow:hidden" in body, \
        "phone body must not scroll — the .wrap content region does"
    assert "display:flex" in body and "flex-direction:column" in body, \
        "phone body must be a flex column app shell"
    # The body must be a FIXED box pinned to every viewport edge: the browser
    # sizes position:fixed + inset:0 to the layout viewport on every layout with
    # no script involved. Both earlier approaches went stale on iOS (100dvh
    # after a bfcache restore, then a JS-measured --app-h var after a discarded
    # -tab reload in iOS Chrome) and left the tab bar floating over a black gap
    # until a manual reload. No height var, no dvh, no measurement to go stale.
    assert "position:fixed" in body and "inset:0" in body, \
        "phone body must be a position:fixed inset:0 box (viewport-pinned shell)"
    assert "height:auto" in body, \
        "phone body height must be auto (sized by the fixed insets), never a length or viewport unit"
    assert "min-height:0" in body, \
        "phone body must clear the base min-height:100vh floor (min-height:0), " \
        "or the tab bar drops below the fold on iOS"
    # The measurement must not creep back through ANY door: no --app-h var in
    # the CSS or hub.js (comments stripped), and no vh/dvh/svh/lvh body height.
    css_code = re.sub(r"/\*.*?\*/", "", CSS, flags=re.S)
    hub_code = re.sub(r"/\*.*?\*/|//[^\n]*", "", HUB, flags=re.S)
    assert "--app-h" not in css_code and "--app-h" not in hub_code, \
        "the phone shell must not depend on a measured height var (it went stale on iOS)"
    # Every body-matching rule in the shell block, not just the exact one above:
    # a later, more specific rule (a data-tab variant, the narrow inner media
    # block) could override height/position/inset and re-open the gap. And a
    # transform/filter/etc. on <body> would make it the containing block for the
    # fixed overlays and toast, re-anchoring them (why night dim filters the
    # CHILDREN of body).
    body_rules = [(_ns(m.group(1)), _ns(m.group(2)))
                  for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", _phone_shell_css())
                  if re.search(r"(^|[\s>+~,)])body(?![\w-])", m.group(1))]
    assert body_rules, "no body rules found in the phone-shell block"
    for sel, decl in body_rules:
        for m in re.finditer(r"(?<![\w-])height:([^;]*)", decl):
            assert m.group(1) in ("auto", "0"), \
                f"{sel}: body height must stay auto (found {m.group(1)!r}); " \
                "a fixed/viewport-unit height is the stale-gap bug returning"
        for m in re.finditer(r"(?<![\w-])position:([^;]*)", decl):
            assert m.group(1) == "fixed", f"{sel}: body position must stay fixed"
        for bad in ("transform:", "filter:", "zoom:", "perspective:", "contain:", "will-change:"):
            assert bad not in decl, \
                f"{sel}: {bad} on <body> makes it the containing block for the fixed overlays"
    # The base (wall) body rule applies on the phone too.
    base_body = _ns(re.search(r"\nbody\s*\{([^{}]*)\}", css_code).group(1))
    for bad in ("transform:", "filter:", "zoom:", "perspective:", "contain:", "will-change:"):
        assert bad not in base_body, f"base body rule: {bad} would re-anchor the fixed overlays"
    wrap = _shell_rule(f'{SHELL_GUARD} .wrap')
    assert wrap, f'no phone .wrap rule keyed on {SHELL_GUARD} .wrap'
    assert "overflow-y:auto" in wrap, ".wrap must be the scrolling content region"
    # flex:1 + min-height:0 are load-bearing: without min-height:0 a flex item
    # won't shrink below its content, so overflow-y:auto is inert and .wrap
    # overflows the fixed-height body, shoving the tab bar off-screen
    assert "flex:1" in wrap and "min-height:0" in wrap, \
        ".wrap needs flex:1 + min-height:0 to actually scroll inside the shell"


def test_mobile_wrap_fills_the_phone_width_not_its_content():
    """The phone .wrap must be exactly the screen width, never sized to its
    content. The base wall rule gives .wrap `margin: 0 auto`, and in the phone's
    flex-column body an auto margin switches off stretch, so a `width: auto`
    .wrap shrink-wraps its content up to max-width (640px). One long unbreakable
    line then widened the whole page past the screen and cut every card off on
    the right: a 3D print file name on the Weather tab (2026-11-14, the job line
    is nowrap + ellipsis, which only works inside a box of fixed width).
    width:100% (border-box) pins it to the body; max-width + auto margins still
    center it on tablets."""
    wrap = _shell_rule(f'{SHELL_GUARD} .wrap')
    assert wrap, f'no phone .wrap rule keyed on {SHELL_GUARD} .wrap'
    assert "width:100%" in re.sub(r"(max|min)-width:[^;]*", "", wrap), \
        "phone .wrap needs width:100%; width:auto + the base margin:0 auto " \
        "sizes it to its content and long text overflows the screen"
    # No other phone-shell rule that reaches .wrap (an overlay-open or tab
    # variant) may set its width back to auto or a length.
    for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", _phone_shell_css()):
        if re.search(r"\.wrap(?![\w-])", m.group(1)):
            for w in re.finditer(r"(?<![\w-])width:([^;]*)", _ns(m.group(2))):
                assert w.group(1) == "100%", \
                    f"{_ns(m.group(1))}: phone .wrap width must stay 100% (found {w.group(1)!r})"
    # The universal reset itself (selector exactly `*`), not any rule that
    # merely contains a `*`, must give border-box, or 100% plus padding overflows.
    universal = [_ns(m.group(2)) for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", CSS)
                 if _ns(re.sub(r"/\*.*?\*/", "", m.group(1), flags=re.S)) == "*"]
    assert any("box-sizing:border-box" in d for d in universal) \
        or "box-sizing:border-box" in wrap, \
        "width:100% plus padding only fits the screen with border-box sizing"


def test_no_backdrop_filter_on_fixed_elements():
    """Generalizes the tab-bar fix into a rule for the whole stylesheet: a
    `backdrop-filter` on ANY position:fixed/sticky element goes intermittently
    untappable on iOS Safari (taps fall through it). We hit this on the tab bar
    (2026-08-15); this guard stops it recurring on any future fixed toolbar,
    banner, or bar. If a translucent-blur effect is truly wanted, put the blur
    on a non-interactive ::before/::after layer, not the interactive element."""
    offenders = []
    for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", CSS):
        # drop comments (so prose mentioning the property can't false-trip it)
        # then strip whitespace so `position:fixed` / `backdrop-filter :` can't
        # slip past the substring checks
        body = re.sub(r"/\*.*?\*/", "", m.group(2), flags=re.S)
        ns = re.sub(r"\s+", "", body)
        pinned = ("position:fixed" in ns or "position:sticky" in ns
                  or "position:-webkit-sticky" in ns)
        if pinned and "backdrop-filter:" in ns:
            offenders.append(m.group(1).strip().splitlines()[-1].strip())
    assert offenders == [], \
        f"backdrop-filter on a fixed/sticky element breaks taps on iOS: {offenders}"


def test_one_card_and_section_header_system_styled():
    """Task 2's headline global constraint: a single .card box treatment and a
    single .shead section header (with its tick + title button) are the source
    of truth every section uses. Pin that they're all styled."""
    for cls in (".card", ".shead", ".tick", ".expand", ".shead-open", ".shead-go"):
        assert _css_rule(cls).strip(), f"{cls} is unstyled"
    # the one card carries the shared surface/border/radius/shadow
    card = _css_rule(".card")
    assert "var(--surface)" in card and "var(--edge)" in card, \
        ".card must use the shared surface/edge tokens"
    assert "border-radius" in card and "var(--shadow)" in card, \
        ".card must carry the one radius + the soft shadow"
    # the title button: a finger-sized target, and one row height so columns line up
    assert re.search(r"\.shead-open::after \{ content: \"\"; position: absolute; inset: -14px -16px; \}", CSS)
    assert ".shead:has(.shead-open) { min-height: 35px; }" in CSS
    assert re.search(r"(?m)^\.shead-open \{[^}]*position: relative", CSS), "the tap area would spread over the whole column"
    assert re.search(r"(?m)^\.shead-go \{[^}]*border-width: 2px 2px 0 0", CSS), "the arrow that says it opens"
    # the old ad-hoc section-header classes were removed, not left as dead CSS
    for dead in (".panel-head", ".panel-expand", ".sec-head"):
        assert not re.search(rf"{re.escape(dead)}(?![\w-])", CSS), \
            f"{dead} should be gone — every section uses .shead now"


SWATCH_HEXES = ["#FA4352", "#F64E06", "#BE7A05", "#978B04",
                "#5B9904", "#049F1E", "#049C6A", "#049E8C",
                "#0594C3", "#3587FA", "#717CFB", "#9371FB",
                "#B95DFB", "#E721F9", "#F928B4", "#FA3C7B"]

# The two card surfaces a person's name/border/checks are drawn on (Task 1):
# light theme's card is white, dark theme's card is this near-black navy.
LIGHT_SURFACE = "#FFFFFF"
DARK_SURFACE = "#142340"
MIN_CONTRAST = 3.0   # WCAG AA-large bar; the person name is 18px bold


def _srgb_to_linear(c):
    c /= 255.0
    return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4


def _relative_luminance(hexcolor):
    hexcolor = hexcolor.lstrip("#")
    r, g, b = (int(hexcolor[i:i + 2], 16) for i in (0, 2, 4))
    R, G, B = _srgb_to_linear(r), _srgb_to_linear(g), _srgb_to_linear(b)
    return 0.2126 * R + 0.7152 * G + 0.0722 * B


def _contrast_ratio(hex1, hex2):
    l1, l2 = _relative_luminance(hex1), _relative_luminance(hex2)
    lighter, darker = max(l1, l2), min(l1, l2)
    return (lighter + 0.05) / (darker + 0.05)


def test_month_grid_and_event_card_styled():
    for cls in (".mgrid", ".mg-week", ".mg-day", ".mg-today", ".mg-ev", ".mg-bar",
                ".mg-bar-contr", ".mg-bar-contl", ".mg-more", ".cal-ev-allday", ".cal-daynum",
                ".ev-modal", ".ev-card", ".ev-close", ".cal-nav"):
        assert _css_rule(cls).strip(), f"{cls} is unstyled"


def test_climate_weather_out_of_range_visuals_are_styled():
    """The out-of-range coloring layer (House Climate + Weather cards): status
    tints, the weather readings, the room thermometer + tile wash. These are
    built with dynamic `st-${band}` classes the generic referenced-class scan
    can't see, so guard them explicitly here so the visual can't silently
    regress."""
    # status text tints map to the CORRECT palette token (catches a color swap,
    # e.g. .st-warn accidentally using --crit)
    for band, token in (("good", "--good"), ("warn", "--warn"), ("crit", "--crit")):
        assert token in _css_rule(f".st-{band}"), f".st-{band} must tint with var({token})"
    # the weather readings row (UV, air, humidity, dew point, wind): the number
    # and the word under it each tint with the band. `.wx-rd .rd-v` sets its own
    # ink, so a bare `.st-crit` would lose to it: the tint needs its own rule.
    for part in (".rd-v", ".rd-w"):
        assert "var(--good-text)" in _css_rule(f".wx-rd {part}.st-good")
        assert "var(--warn-text)" in _css_rule(f".wx-rd {part}.st-warn")
        assert "var(--crit)" in _css_rule(f".wx-rd {part}.st-crit")
    for cls in (".wx-rd", ".wx-rd .rd", ".wx-rd .rd-v", ".wx-rd .rd-k", ".wx-rd .rd-w"):
        assert _css_rule(cls).strip(), f"{cls} (weather reading) is unstyled"
    # the ring gauges the readings replaced are gone for good, not left behind
    for old in (".g-track", ".g-fill", ".g-num", ".g-wrap", ".wx-dew", ".wx-band"):
        assert not _css_rule(old).strip(), f"{old} is a leftover of the old weather card"
    # the room thermometer mercury carries each band color
    assert "var(--dim)" in _css_rule(".t-merc.st-good"), "a room in range is quiet; its tint colors it (the redraw)"
    assert "var(--crit)" in _css_rule(".t-merc.st-crit")
    # an out-of-range room tile carries a wash keyed to its band
    assert "--warn" in _css_rule(".room.warn")
    assert "--crit" in _css_rule(".room.crit")
    # an out-of-range room cell out-ranks the base cell color (specificity guard:
    # `.room .rh` would otherwise beat a bare `.st-crit`)
    assert "var(--crit)" in _css_rule(".room .rh.st-crit")


def test_sky_scene_phase_and_condition_classes_are_styled():
    """The weather card's sky scene classes are built dynamically in hub.js
    (`sky ph-${phase} cn-${cond}`), so the generic referenced-class scan can't
    see them — deleting .sky.ph-night from styles.css would pass every test
    while the card renders an unstyled div all night. Guard each phase
    gradient, each condition's veil, and every scene layer explicitly."""
    for ph in ("day", "dawn", "dusk", "night"):
        assert _css_rule(f".sky.ph-{ph}").strip(), f".sky.ph-{ph} gradient is unstyled"
    for cn in ("cloudy", "rain", "storm", "snow", "fog"):
        assert _css_rule(f".sky.cn-{cn}").strip(), f".sky.cn-{cn} veil is unstyled"
    for cls in (".sky-plate", ".sky-scrim", ".sky-sun", ".sky-sunpos", ".sky-moon", ".sky-moonpos",
                ".sky-stars", ".sky-cloud", ".sky-rain", ".sky-snow", ".sky-fog",
                ".sky-flash", ".sky-bolt", ".sky-pills", ".sky-txt"):
        assert _css_rule(cls).strip(), f"{cls} scene layer is unstyled"
    # the alert pill's level class is built in hub.js (`al-${level}`): each
    # level the page can show has its own color, on a pill the sky cannot wash out
    js_levels = re.search(r"const WX_ALERT_LEVELS = \[([^\]]*)\]", ALL_JS)
    assert js_levels, "hub.js lists the alert levels it shows"
    levels = re.findall(r"'([a-z]+)'", js_levels.group(1))
    assert levels == ["warning", "watch", "advisory"]
    for lv in levels:
        assert "background" in _css_rule(f".sky .wx-alert.al-{lv}"), f"the {lv} alert pill has no color"
    # the moon-phase construction: moonHtml emits the direction classes + the
    # inline --m-term, so only these rules make the phase visible. A bare
    # .sky-moon (no classes) must draw neither part — that IS the full-disc
    # fallback for feed data that's missing or not understood.
    assert _css_rule(".sky-moon.m-waxing::after").strip(), \
        "the waxing shadow half-disc is unstyled"
    assert _css_rule(".sky-moon.m-waning::after").strip(), \
        "the waning shadow half-disc is unstyled"
    assert "var(--m-term" in _css_rule(".sky-moon.m-waxing::before"), \
        "the terminator ellipse must size from var(--m-term)"
    assert _css_rule(".sky-moon.m-gibbous::before").strip(), \
        "the gibbous (moon-colored) terminator is unstyled"
    # every ambient sky/chart layer is pinned off under prefers-reduced-motion
    # (the animation now lives on pseudo-elements for rain/snow — compositing)
    for cls in (".sky-plate", ".sky-sun", ".sky-stars", ".sky-cloud", ".sky-fog",
                ".sky-rain::before", ".sky-rain::after", ".sky-rain i",
                ".sky-snow", ".sky-snow::before", ".sky-snow::after", ".sky-snow i",
                ".sky-flash", ".sky-bolt",
                ".spark .sp-halo"):
        assert "animation: none" in _css_rule(cls), \
            f"{cls} is not pinned off under prefers-reduced-motion"
    # the roster above is matched as text and cannot see specificity: a sky
    # rule with two classes (.sky-cloud.c1) out-ranks `.sky-cloud` and kept
    # drifting under reduced motion until a real browser counted it. One rule
    # that out-ranks every sky rule stops them all.
    rm = CSS[CSS.index("@media (prefers-reduced-motion: reduce) {"):]
    assert ".card.wx .sky *, .card.wx .sky *::before, .card.wx .sky *::after { animation: none; }" in rm


def _weather_block():
    """The weather card's own stretch of the stylesheet."""
    a = CSS.index("/* The card opens with the full-bleed sky scene")
    b = CSS.index("/* fail-soft stand-in", a)
    return CSS[a:b]


def test_weather_card_motion_is_only_transform_and_opacity():
    """The wall is a modest mini PC that is always on. Every weather keyframe
    moves or fades and nothing else: no animated blur, filter, background
    position, size or color, which would repaint the card on every frame."""
    block = _weather_block()
    names = set(re.findall(r"animation:\s*([a-z][a-z0-9-]*)\s", block))
    assert {"sky-pan", "drift", "sun-breathe", "twinkle", "twinkle-b", "rain-fall-a", "rain-fall-b",
            "rain-fall-c", "snow-sway", "snow-fall-a", "snow-fall-b", "snow-fall-c", "fog-drift",
            "fog-drift-b", "sky-flash", "sky-flash-b", "sky-bolt"} <= names, sorted(names)
    for name in names:
        kf = re.search(r"@keyframes\s+" + re.escape(name) + r"\s*\{((?:[^{}]|\{[^{}]*\})*)\}", CSS)
        assert kf, f"@keyframes {name} is missing"
        props = set(re.findall(r"[{;]\s*([a-z-]+)\s*:", kf.group(1)))
        assert props and props <= {"transform", "opacity"}, f"@keyframes {name} animates {sorted(props)}"
    # nothing in the card blurs or filters what moves behind it, and nothing
    # transitions a property that repaints
    for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", block):
        sel, body = m.group(1).strip(), m.group(2)
        assert "backdrop-filter" not in body, f"{sel[:80]} uses backdrop-filter over a moving sky"
        assert not re.search(r"(?<![a-z-])filter\s*:", body), f"{sel[:80]} uses a filter in the weather card"
        assert "background-attachment" not in body
        for t in re.findall(r"transition\s*:\s*([^;}]+)", body):
            assert re.fullmatch(r"\s*(opacity|transform)\s+[\d.]+m?s[^,]*", t), f"{sel[:80]} transitions {t.strip()}"


def test_weather_sky_pictures_ship_and_are_credited():
    """Every sky file the page can ask for ships, in both sizes, small enough
    for the wall, and every file in static/sky/ has a row in its CREDITS.md."""
    sky = STATIC / "sky"
    credits = (sky / "CREDITS.md").read_text()
    files = sorted(f.name for f in sky.iterdir() if f.name != "CREDITS.md")
    for cond in ("clear", "partly", "cloudy", "rain", "storm", "snow", "fog"):
        assert f"`{cond}-*.webp`" in credits, f"sky/{cond}-*.webp has no CREDITS.md row"
        for phase in ("dawn", "day", "dusk", "night"):
            for size in (720, 1200):
                assert f"{cond}-{phase}-{size}.webp" in files, f"sky/{cond}-{phase}-{size}.webp is missing"
    for name in files:
        assert name.endswith(".webp"), f"sky/{name} is not a webp"
        group = re.match(r"[a-z]+(?:-[a-c])?", name).group(0)
        assert any(f"`{group}" in row for row in credits.splitlines() if row.startswith("|")), \
            f"sky/{name} has no CREDITS.md row"
        size = (sky / name).stat().st_size
        assert size <= 60_000, f"sky/{name} is {size} bytes: too heavy for a picture the wall loads"
    assert sum((sky / n).stat().st_size for n in files) <= 1_400_000, "the sky folder has grown past its budget"
    # the credits say how the files were made and under what licence, and the
    # recipe they point at is in the repo
    assert "Apache 2.0" in credits and "MIT" in credits
    recipe = ROOT / "art" / "recipes" / "weather-sky.json"
    assert "art/recipes/weather-sky.json" in credits and recipe.is_file()
    made = {p["output"] for p in json.loads(recipe.read_text())["pictures"]}
    for cond in ("clear", "cloudy", "rain", "storm", "snow", "fog"):
        for phase in ("dawn", "day", "dusk", "night"):
            assert any(o.startswith(f"{cond}-{phase}") for o in made), f"no recipe picture makes {cond}-{phase}"
    # every sky url in the stylesheet is a file that ships
    for ref in set(re.findall(r'url\("?sky/([^")]+)"?\)', CSS)):
        assert (sky / ref).is_file(), f"styles.css references missing sky/{ref}"


def test_favicon_is_local_svg():
    for p in HTML_FILES:
        assert 'rel="icon" href="favicon.svg"' in p.read_text(), \
            f"{p.name} lost the local favicon"
    assert (STATIC / "favicon.svg").exists()


def test_home_screen_manifest_and_apple_meta():
    """iOS Chrome tab-bar gap (#45/#53/#80): the reliable chrome-less launch is
    Safari's Add to Home Screen, which needs a standalone web-app manifest plus
    the apple-mobile-web-app meta tags and a touch icon. Guard the whole set —
    losing any one silently drops back to a browser-chrome launch, re-opening
    the very toolbar-inset bug this change closes."""
    index = (STATIC / "index.html").read_text()
    assert 'rel="manifest" href="manifest.webmanifest' in index, \
        "index.html lost the web-app manifest link"
    assert 'name="apple-mobile-web-app-capable" content="yes"' in index, \
        "index.html lost apple-mobile-web-app-capable (no standalone launch)"
    assert 'name="apple-mobile-web-app-title"' in index
    assert 'rel="apple-touch-icon"' in index, "index.html lost the apple-touch-icon"
    # black, NOT black-translucent: translucent pulls content under the status
    # bar and re-opens the top-inset ambiguity this change is ending.
    assert 'content="black-translucent"' not in index, \
        "status-bar-style must not be black-translucent (top-inset regression)"

    mani = STATIC / "manifest.webmanifest"
    assert mani.exists(), "manifest.webmanifest is missing"
    data = json.loads(mani.read_text())
    assert data.get("display") == "standalone", \
        "manifest must be display:standalone (that is the chrome-less launch)"
    # every icon the manifest names, plus the apple-touch-icon, must exist on disk
    named = {ic["src"] for ic in data.get("icons", [])}
    named.add("apple-touch-icon.png")
    for src in named:
        assert (STATIC / src).exists(), f"manifest/apple icon missing on disk: {src}"


def test_tabbar_gap_self_heal_is_wired():
    """The self-heal reload (hub.js) is the load-bearing fix for the hub opened
    in a normal Chrome tab. Guard that it is actually booted and that its two
    safety rails — the one-shot reload guard and the input-active hold — are
    present, so a refactor can't silently disarm it into a reload loop or a
    yank-while-typing."""
    hub = (STATIC / "hub.js").read_text()
    assert "initTabbarGapSelfHeal()" in hub, "self-heal is defined but never booted"
    assert "location.reload()" in hub, "self-heal lost its reload — it can't heal"
    assert "fh-selfheal-tried" in hub, "lost the one-shot guard — risks a reload loop"
    assert "hold:input-active" in hub, "lost the never-reload-while-typing guard"
    assert "SELFHEAL_MIN_SHORTFALL_PX" in hub, "lost the shortfall threshold constant"
    # the diagnostics endpoint the wake telemetry posts to
    assert "/api/diag/viewport" in hub, "self-heal lost its diagnostics report"


def test_admin_has_away_controls():
    """Away mode is admin-only, set from the inline people-management section
    (peopleAdminHtml in hub.js), not a wall-facing control — see
    test_admin_html_is_retired for why there's no separate admin surface at
    all. Guard the hooks the away endpoints and click-wiring depend on."""
    # F9: these substring checks are a coarse smoke test -- the REAL guard for
    # the away admin controls is the executable DOM suite (tests/js/*.mjs), which
    # renders peopleAdminHtml and clicks the hooks end-to-end. Keep these as a
    # cheap "the wiring didn't vanish" tripwire.
    assert "/api/admin/away" in ALL_JS
    assert "data-paway" in ALL_JS       # per-person "Going away" button hook
    assert "data-pback" in ALL_JS       # "I'm back" (closes an open period)
    assert "data-trip-open" in ALL_JS   # Trip / Plan a trip (replaced Pause everyone)
    assert "/api/trip" in ALL_JS
    assert "data-paway-all" not in ALL_JS, "Pause everyone came back next to Plan a trip"


def test_admin_html_is_retired():
    """admin.html/admin.js were retired 2026-08-15 — all management now lives on
    the wall's Chores page (tap Edit). Guard against either file creeping back:
    the wall must stay the single admin surface, and no page may reference the
    dead admin route."""
    assert not (STATIC / "admin.html").exists(), "admin.html should be deleted"
    assert not (STATIC / "admin.js").exists(), "admin.js should be deleted"
    assert "admin.html" not in ALL_HTML + ALL_JS, \
        "no frontend file may still link to the retired /admin.html"


MOBILE_TABS = ("chores", "cal", "cams", "weather", "laundry")

# the wall sections that each live in the hub grid; a tab shows one and hides
# the rest. (.camgrid is not here — it is default-hidden and only the cams tab
# reveals it.)
WALL_SURFACES = {"people-col", "cal", "tiles", "panels"}

# each tab's surface, by the section class it leaves visible. The cams tab shows
# the .camgrid (a single stacked column on the phone) and suppresses the wall's
# .tiles column entirely, so its surface is none of the shared wall sections.
TAB_SURFACE = {"chores": ".people-col", "cal": ".cal",
               "cams": ".camgrid", "weather": ".panels",
               # laundry reuses .panels, filtered to the laundry slot by its
               # own child rule (asserted in test_laundry_card_static_guards)
               "laundry": ".panels"}


def test_mobile_reflow_block_present():
    """At phone width the wall page reflows to a phone layout with bottom tabs
    (operator request 2026-08-13); the fixed 1920 canvas stays above it. The
    reflow is a pure-CSS width media query (max-width:1000px) so it needs no JS,
    with every rule carrying the :root:not([data-layout="desktop"]) guard so
    choosing Desktop suppresses it at any width. Both markers must bound the
    block."""
    assert PHONE_SHELL_START in CSS and PHONE_SHELL_END in CSS, \
        "phone-shell marker comments missing"
    mobile = _phone_shell_css()
    # a width media query is the base (works with NO JS), guarded so forced
    # desktop suppresses it
    assert "@media (max-width: 1000px)" in mobile, \
        "phone shell must remain a width media query so it works without JS"
    assert SHELL_GUARD in mobile, \
        "phone-shell rules must carry the :root:not([data-layout=\"desktop\"]) guard"
    for tab in MOBILE_TABS:
        assert f'body[data-tab="{tab}"]' in mobile, \
            f"missing mobile visibility rules for the {tab} tab"


def test_each_tab_hides_every_other_surface():
    """Four tabs, one surface each (operator request 2026-08-13): a tab's
    rule must hide the other three sections, and never its own."""
    mobile = _phone_shell_css()
    for tab, own in TAB_SURFACE.items():
        block = re.search(
            rf'body\[data-tab="{tab}"\][^{{}}]*\{{[^}}]*\}}', mobile)
        assert block, f"no visibility rule for the {tab} tab"
        sel = mobile[mobile.index(f'body[data-tab="{tab}"]'):]
        sel = sel[:sel.index("}")]
        hidden = set(re.findall(r"\.(people-col|cal|tiles|panels)(?![\w-])", sel))
        # A tab hides every wall surface except the one it reuses. The cams tab
        # reuses none of them (it shows the .camgrid grid instead), so it hides
        # all four wall sections.
        expect = WALL_SURFACES - {own.lstrip(".")}
        assert hidden == expect, f"{tab} tab hides {hidden}, expected {expect}"
    # The cams tab must actually reveal the camera grid it suppressed the column
    # for, and stack it one-per-row on the phone (the 2x2 was unreadably small).
    cams_grid = re.search(r'body\[data-tab="cams"\] \.camgrid\s*\{([^}]*)\}', mobile)
    assert cams_grid, "cams tab must reveal .camgrid"
    assert "grid-template-columns: 1fr" in cams_grid.group(1), \
        "cams tab must stack cameras in a single column on the phone"


def test_layout_mode_control_present_and_wired():
    """Fit this screen / Always the big wall lives in Settings > Screen and
    reaches theme.js. The big wall is the escape hatch for a TV that
    mis-reports a phone width, so it must not silently disappear."""
    theme = (STATIC / "theme.js").read_text()
    page = _js_block(SETTINGS, "function stScreenHtml(")
    assert "'auto'" in page and "'desktop'" in page and "data-layout-set" in page
    assert "'mobile'" not in page, "the mobile layout was dropped on purpose"
    assert "window.setLayout" in theme, "theme.js must expose setLayout"
    assert "window.stampLayout" in theme, "theme.js must expose stampLayout"
    assert 'setAttribute("data-layout"' in theme, \
        "theme.js must stamp the data-layout choice attribute"
    assert re.search(r"data-layout-set\]'\)[\s\S]{0,80}setLayout\(", SETTINGS), \
        "a [data-layout-set] tap must reach setLayout()"


def test_idle_return_control_present_and_wired():
    """Go back to the main page lives in Settings > Screen. It is the escape
    hatch so a phone isn't sent home while someone reads a full-screen view."""
    theme = (STATIC / "theme.js").read_text()
    assert "data-st-idle" in _js_block(SETTINGS, "function stScreenHtml(")
    assert "window.setIdleReturn" in theme, "theme.js must expose setIdleReturn"
    assert "window.stampIdleReturn" in theme, "theme.js must expose stampIdleReturn"
    assert 'setAttribute("data-idle-return"' in theme, \
        "theme.js must stamp the data-idle-return choice attribute"
    assert re.search(r"data-st-idle\]'\)[\s\S]{0,120}setIdleReturn\([\s\S]{0,60}armIdle\(", SETTINGS), \
        "the switch must save the choice and re-arm the timer"
    assert "data-idle-return" in HUB, "armIdle must read the choice"


def test_camera_page_shows_four_per_screen_and_scrolls():
    # The full-screen camera page is two columns with a minmax row height:
    #   grid-auto-rows: minmax(calc((100% - <N>px) / 2), 1fr)
    # The 1fr ceiling lets four-or-fewer cameras fill the screen (no half-black
    # void); the exact-half calc floor makes >4 collapse so precisely four
    # cameras fill one screen (2x2, no peek — operator preference) and the rest
    # scroll. overflow-y makes them reachable. Guards the `.camera-page` block
    # only (not -empty / children). CSS-property guard, not a rendered-pixel test
    # — the real 4-per-screen look is checked on the wall.
    block = re.search(r"\.camera-page\s*\{([^}]*)\}", CSS)
    assert block, "no .camera-page grid block in styles.css"
    body = block.group(1)
    assert "grid-template-columns: 1fr 1fr" in body, \
        "camera page must be exactly two columns"
    assert "overflow-y: auto" in body, \
        "camera page must scroll so cameras beyond the first four are reachable"
    # The row track must be minmax(calc(... / 2), 1fr): the calc floor sizes the
    # peek, the 1fr ceiling fills the screen when there are four or fewer.
    assert re.search(r"grid-auto-rows:\s*minmax\(\s*calc\([^)]*\)\s*/\s*2\s*\)\s*,\s*1fr\s*\)", body), \
        "row height must be minmax(calc(... / 2), 1fr) — half-height floor + fill-when-few ceiling"
    assert "grid-auto-rows: 1fr" not in body, \
        "a bare grid-auto-rows: 1fr squashes every camera onto one screen"
    # No peek: the 2x2 must end exactly at the bottom edge. That requires the
    # bottom padding to equal the row gap (else the next row poked
    # padding-bottom - gap above the fold, e.g. a 6px hairline). Lock both.
    gap = re.search(r"gap:\s*(\d+)px", body)
    pad = re.search(r"padding:\s*\d+px\s+\d+px\s+(\d+)px", body)
    assert gap and pad and gap.group(1) == pad.group(1), \
        "camera-page bottom padding must equal the gap so exactly four fill the screen (no peek)"


def test_tab_bar_covers_all_tabs():
    index = (STATIC / "index.html").read_text()
    assert 'class="tabbar"' in index, "index.html lost the mobile tab bar"
    for tab in MOBILE_TABS:
        assert f'data-tab="{tab}"' in index, f"tab bar missing the {tab} tab"
    assert f'data-tab="{MOBILE_TABS[0]}"' in re.search(r"<body[^>]*>", index).group(0), \
        "body must start on the chores tab"


def test_swatch_palette_present():
    # SWATCHES moved from admin.js to common.js (shared with the Chores-page
    # inline people editor); the palette must still ship there in full.
    common = (STATIC / "common.js").read_text().lower()
    for hx in SWATCH_HEXES:
        assert hx.lower() in common, f"common.js is missing swatch hex {hx}"


def test_swatch_hexes_meet_dual_theme_contrast():
    """Person-color swatches are painted as name text, card border, and check
    fill directly on the card surface, which is #FFFFFF in light theme and
    #142340 in the Blue theme, the palest dark card. Every offered hex must stay legible
    (WCAG contrast >= 3:1, the AA-large bar for the 18px bold name) against
    BOTH grounds, so nothing picked in the admin editor goes illegible when
    the wall's theme flips."""
    assert len(SWATCH_HEXES) == len(set(SWATCH_HEXES)), \
        "swatch palette has a duplicate hex"
    for hx in SWATCH_HEXES:
        cw = _contrast_ratio(hx, LIGHT_SURFACE)
        cd = _contrast_ratio(hx, DARK_SURFACE)
        assert cw >= MIN_CONTRAST, \
            f"{hx} contrast vs light surface {LIGHT_SURFACE} is {cw:.2f}, need >= {MIN_CONTRAST}"
        assert cd >= MIN_CONTRAST, \
            f"{hx} contrast vs dark surface {DARK_SURFACE} is {cd:.2f}, need >= {MIN_CONTRAST}"


# ------------------------------------------------- theme foundation (Task 1)
# Light is the base theme (bare :root); dark and accent are overrides layered
# under @media (prefers-color-scheme: dark) / [data-theme] / [data-accent].

_TOKEN_DEF = re.compile(r"(--[a-z0-9-]+)\s*:")


def _root_tokens():
    """Custom-property names defined on the bare `:root {…}` block (the light
    base). `:root[...]` and `:root:not(...)` selectors are excluded because the
    `[`/`:` after `:root` stops the `:root\\s*\\{` match."""
    m = re.search(r":root\s*\{([^{}]*)\}", CSS)
    assert m, "no bare :root block in styles.css"
    return set(_TOKEN_DEF.findall(m.group(1)))


def _override_tokens():
    """Tokens redefined inside any dark/accent override block (its selector
    mentions data-theme or data-accent, incl. the @media dark wrapper)."""
    toks = set()
    for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", CSS):
        # [data-theme-set] is a picker's picture of a theme, not an override
        if re.search(r"data-(theme|accent)(?!-set)", m.group(1)):
            toks |= set(_TOKEN_DEF.findall(m.group(2)))
    return toks


def test_theme_tokens_base_on_root_no_override_orphans():
    """Every token an override block sets must also be defined on the bare
    :root light base: no load-bearing token exists ONLY inside a
    @media/[data-theme]/[data-accent] block. Proves light is the base."""
    root = _root_tokens()
    assert "--accent" in root and "--ink" in root, "expected theme tokens on :root"
    # these belong to one part of the page, and that part's own plain rule is their base
    scoped = {"--dot": r'\n\.st-acc \[data-c="green"\] \{ --dot: ', "--band": r'\n:root\[data-cols="banners"\] \.wrap \.shead \{\s*--band: '}
    scoped.update({t: r'\n:root\[data-look\]:not\(\[data-look="none"\]\) \.look-page \{[^}]*' + t + ": " for t in ("--page-name", "--page-ink", "--page-red")})
    for token, base in scoped.items():
        assert re.search(base, CSS), f"{token} lost its plain base rule"
    orphans = sorted(_override_tokens() - root - set(scoped))
    assert orphans == [], \
        f"tokens defined only in a dark/accent override, not on :root: {orphans}"


def test_display_controls_are_in_settings_and_the_gear_opens_it():
    """Settings > Look has the five themes and Day and night, the six accents and
    the six column styles. The blue-navy dark keeps its stored value "dark" (called
    Blue) so nobody's saved choice changes. The wall must be re-themable
    without a phone, so the gear is on the page and opens Settings."""
    index = (STATIC / "index.html").read_text()
    look = SETTINGS[SETTINGS.index("/* ---- This screen > Look"):SETTINGS.index("/* ---- Whole family > What's on the wall")]
    for word in ("light", "soft", "dark", "grey", "black", "cyan", "violet", "amber", "green", "daynight", "orchid", "slate", "none", "wells", "lines", "spotlight", "sheets", "banners"):
        assert f"'{word}'" in look or f"{word}:" in look, f"Settings > Look lost {word}"
    for attr in ("data-theme-set", "data-c=", "data-cols-set"):
        assert attr in look, attr
    assert 'id="wall-gear"' in index
    assert "theme-pop" not in index + HUB + SETTINGS + CSS, "the gear popover is gone"


def test_five_theme_token_blocks_defined_in_css():
    """Each selectable mode resolves its own token block. Light is the bare
    :root base; the other four are explicit [data-theme] blocks. "dark" is the
    unchanged blue-navy; soft/grey/black are the new modes."""
    for mode in ("soft", "dark", "grey", "black"):
        assert f':root[data-theme="{mode}"]' in CSS, f"missing token block for {mode}"


def test_non_light_modes_have_working_accent_overrides():
    """Every non-Light mode redefines --accent in its own [data-theme] block
    (specificity 0,2,0), which beats the base :root[data-accent] rules (also
    0,2,0, earlier in the file). So each such mode MUST carry its own per-accent
    overrides at 0,3,0 or the accent picker is dead in that mode: grey/black use
    dark-family values, soft uses light-family values. (Light is the bare :root,
    which the base :root[data-accent] rules already win over, so it needs none.)"""
    for accent in ("violet", "amber", "green", "orchid", "slate"):
        for mode in ("dark", "grey", "black", "soft"):
            assert f':root[data-theme="{mode}"][data-accent="{accent}"]' in CSS, \
                f"{mode} missing the {accent} accent override (picker would be dead)"


def test_every_column_style_offered_is_styled():
    """Every column style offered visibly does something."""
    offered = re.search(r"const ST_COLS = \[(.*?)\];", SETTINGS, re.S).group(1)
    assert re.findall(r"\['(\w+)'", offered) == ["none", "wells", "lines", "spotlight", "sheets", "banners"]
    for v in ("wells", "lines", "spotlight", "sheets", "banners"):
        assert f'data-cols="{v}"' in CSS, f"{v} must have consuming CSS"


def test_wells_column_separation_is_styled():
    """The Columns control must DO something: picking Wells wraps each column in
    a well. Pin that the consuming CSS exists (none is the flat default)."""
    assert 'data-cols="wells"' in CSS, "the Wells columns option has no visible effect"


def test_column_styles_never_move_or_narrow_a_card():
    """Panels used to pad its columns, which took 32px off every chores card, and
    Lines stretched the camera grid until the first camera started halfway down
    the wall. Trays paint in the gap, and a stretched column packs from the top."""
    rules = re.findall(r"([^{}]*:root[^{}]*\[data-cols=\"(?:wells|lines|spotlight|sheets)\"\][^{}]*)\{([^}]*)\}", CSS)
    assert len(rules) >= 20
    for sel, body in rules:
        if "::" not in sel:
            assert not re.search(r"(^|[;\s])(padding|margin(?!-top)|gap|column-gap|width|min-width|max-width|border(?!-radius))(-[a-z]+)*\s*:", body), f"{sel.strip()} takes room from the cards"
        if "align-self: stretch" in body:
            assert "align-content: start" in body, "a stretched grid spreads its rows down the wall"
    # the phone has no gap to paint in: both styles are off there
    off = [s for s, b in rules if 'not([data-layout="desktop"])' in s and ("display: none" in b or "box-shadow: none" in b)]
    for need in ('[data-cols="lines"] .people-col::after', '[data-cols="lines"] :is(.tiles, .panels)::before',
                 ':is([data-cols="wells"], [data-cols="spotlight"], [data-cols="sheets"]) .hub-grid > :is(.people-col, .cal, .todo-slot, .tiles, .panels)'):
        assert any(need in s for s in off), f"{need} still shows on a phone"
    assert ':root[data-cols="lines"] :is(.people-col, .tiles, .panels) { position: relative; align-self: stretch; align-content: start; }' in CSS
    assert "background: color-mix(in srgb, var(--ink) 22%, var(--ground));" in CSS, "the lines faded away again"
    assert "box-shadow: 0 0 0 8px var(--tray), 0 0 0 9px var(--tray-edge);" in CSS
    # a look with no string leaves 6px under the bar, which would cover the trays' top 9px
    assert ':root:is([data-cols="wells"], [data-cols="spotlight"], [data-cols="sheets"]):is([data-look^="fall-"], [data-look^="thanksgiving-"]) .hub-grid { margin-top: 14px; }' in CSS
    # Banners are wider than their column by paint alone
    band = re.search(r':root\[data-cols="banners"\] \.wrap \.shead \{([^}]*)\}', CSS).group(1)
    assert "margin" not in band and "width" not in band and "box-shadow: 0 0 0 4px" in band
    assert "--tray: color-mix(in srgb, var(--ground) 36%, transparent)" in CSS, "a solid tray hides the season's photo"


def test_sheets_flattens_cards_on_the_wall_and_never_on_a_phone():
    """Sheets works through three tokens the one .card rule reads, so a card with a
    look of its own keeps it. A phone has no sheet behind its cards: the tokens go
    back to unset there, or every card would lose its box."""
    toks = ("--card-bg", "--card-edge", "--card-shadow")
    card = re.search(r"\n\.card \{([^}]*)\}", CSS).group(1)
    for t, own in zip(toks, ("--surface", "--edge", "--shadow")):
        assert f"var({t}, var({own}))" in card
    phone = re.search(r':root:not\(\[data-layout="desktop"\]\)\[data-cols="sheets"\] \.hub-grid, [^{]*\.card \+ \.card \{([^}]*)\}', CSS).group(1)
    for t in toks:
        assert f"{t}: initial" in phone, t
    assert ':root[data-cols="sheets"] .hub-grid :is(.shead, .expand) { --card-bg: initial; --card-edge: initial; }' in CSS, "the buttons went flat too"
    # the far view's clock sits straight on the grid with no sheet behind it: it
    # lost its glass and its words ran over the photo (seen in a picture, 2026-12-23)
    assert ':root[data-cols="sheets"] .hub-grid > .far-card { --card-bg: initial; --card-edge: initial; --card-shadow: initial; }' in CSS
    assert ':root[data-cols="sheets"] .hub-grid .card:not(.far-card) > .glass-pane { display: none; }' in CSS


def test_sheets_and_banners_have_glass_over_a_photo():
    """The still copy needs a pane in the markup, and the live blur must be off
    wherever the pane shows, or the wall blurs the same surface twice."""
    assert ".wrap .shead," in HUB and ".hub-grid > :is(.people-col, .cal, .todo-slot, .tiles, .panels)" in HUB
    for lead in ("    :root.glass-panes[data-cols", '  :root.glass-panes[data-layout="desktop"][data-cols'):
        for style in ("sheets", "banners"):
            assert re.search(re.escape(lead) + rf'="{style}"\][^{{]*body:not\(\.is-night\)[^{{]*> \.glass-pane[^{{]*\{{ display: block; \}}', CSS), (lead, style)
        assert re.search(re.escape(lead) + r'="sheets"\][^{]*::before \{ display: none; \}', CSS), lead
        assert re.search(re.escape(lead) + r'="banners"\][^{]*\.shead \{ background: none; box-shadow: none; -webkit-backdrop-filter: none;', CSS), lead


def test_each_column_style_paints_what_its_name_says():
    """Any one of these could be deleted and the style still sat in the picker,
    doing nothing or half of it (a review broke 18 of them, one was caught)."""
    cols = ".hub-grid > :is(.people-col, .cal, .todo-slot, .tiles, .panels)"
    photo = '[data-look]:not([data-look="none"])'
    phone = ':root:not([data-layout="desktop"])'
    for sel, wants in {
        # Sheets: the tray is the card, the cards are flat, over a photo too
        ':root[data-cols="sheets"]': ("--tray: var(--surface)",),
        ':root[data-cols="sheets"] .hub-grid': ("--card-bg: transparent", "--card-edge: transparent", "--card-shadow: none"),
        ':root:is([data-cols="wells"], [data-cols="sheets"]) ' + cols: ("background: var(--tray)", "0 0 0 8px var(--tray)"),
        f':where(:root{photo} .wrap) .card,\n:where(:root{photo} .wrap) .expand': ("background: var(--card-bg, var(--glass))", "border-color: var(--card-edge, var(--glass-edge))"),
        cols + " > .glass-pane": ("inset: -8px", "--pane-r: 21px"),
        # Spotlight: only the chores
        ':root[data-cols="spotlight"] .hub-grid > .people-col': ("background: var(--tray)", "0 0 0 8px var(--tray)", "outline: 2px solid var(--tray-edge)"),
        # Banners
        ':root[data-cols="banners"] .wrap .shead': ("background: var(--band)",),
        ':root[data-cols="banners"] .wrap .shead h2': ("color: var(--ink)", "font-size: 15px"),
        ':root[data-cols="banners"] .wrap .shead h2 > .glass-pane': ("display: none",),
        ".shead > .glass-pane": ("inset: -4px",),
        ".shead > .glass-pane::after": ("background: var(--band)",),
        # a phone paints no sheet and no outline
        f'  {phone}:is([data-cols="wells"], [data-cols="spotlight"], [data-cols="sheets"]) {cols}': ("background: none", "box-shadow: none", "outline: 0"),
        f'  {phone}[data-cols="sheets"]{photo} {cols}': ("isolation: auto", "outline: 0"),
        f'  {phone}[data-cols="sheets"]{photo} {cols}::before': ("display: none",),
        # the pictures in Settings
        '.st-tiles:is([data-n="3"], [data-n="6"])': ("repeat(3, ",),
        '.st-tiles[data-n="2"]': ("repeat(2, ",),
    }.items():
        bodies = re.findall(r"\n" + re.escape(sel) + r" \{([^}]*)\}", CSS)
        assert bodies, f"{sel} is gone"
        for want in wants:
            assert any(want in b for b in bodies), f"{sel} lost {want}"


def _theme_block(theme):
    if theme == "light":
        return re.search(r"\n:root \{(.*?)\n\}", CSS, re.S).group(1)
    return re.search(rf'\n:root\[data-theme="{theme}"\] \{{(.*?)\n\}}', CSS, re.S).group(1)


def _accent_hex(theme, accent):
    """The accent a theme really paints, read the way the cascade picks it."""
    if accent == "cyan":
        return re.search(r"--accent:\s*(#\w{6})", _theme_block(theme)).group(1)
    sel = f':root[data-accent="{accent}"]' if theme == "light" else f':root[data-theme="{theme}"][data-accent="{accent}"]'
    return re.search(r"\n(?::root\[[^\n]*, )?" + re.escape(sel) + r"[^{\n]*\{\s*--accent:(#\w{6})", CSS).group(1)


def test_accents_show_on_every_card_and_their_dots_tell_the_truth():
    """Shapes need 3 to 1 against the card (Amber was 2.8 on Light, Green and Cyan
    under 3 on Soft), and each dot in Settings is the color the wall will use."""
    for theme in ("light", "soft", "dark", "grey", "black"):
        card = re.search(r"--surface:\s*(#\w{6})", _theme_block(theme)).group(1)
        run = re.search(r"--run:\s*(#\w{6})", _theme_block(theme)).group(1)
        assert _contrast_ratio(run, card) >= 3, f"the running ring on {theme}"
        for accent in ("green", "cyan", "violet", "orchid", "slate", "amber"):
            hx = _accent_hex(theme, accent)
            assert _contrast_ratio(hx, card) >= 3, f"{accent} on {theme}"
            lead = {"light": "\n", "soft": '\n:root[data-theme="soft"] '}.get(theme, '\n:root:is([data-theme="dark"], [data-theme="grey"], [data-theme="black"]) ')
            dot = re.search(re.escape(f'{lead}.st-acc [data-c="{accent}"] {{ --dot: ') + r"(#\w{6})", CSS)
            if dot is None:   # a theme with no dot of its own shows Light's
                assert theme == "soft" and hx == _accent_hex("light", accent), f"{accent} on {theme} has the wrong dot"
            else:
                assert dot.group(1) == hx, f"{accent} on {theme}"


def test_a_running_load_is_not_the_accent():
    """In Green the washer's running ring was the very green that means done."""
    ring = re.search(r"\n\.ln-arc \{([^}]*)\}", CSS).group(1)
    assert "stroke: var(--run)" in ring and "--accent" not in ring


def test_settings_theme_tiles_wear_their_themes_colors():
    for theme in ("light", "soft", "dark", "grey", "black"):
        tile = re.search(rf'\.st-tile\[data-theme-set="{theme}"\]\s*\{{ --g: (#\w+); --s: (#\w+); --e: (#\w+); --i: (#\w+);', CSS).groups()
        own = tuple(re.search(rf"{t}:\s*(#\w{{6}})", _theme_block(theme)).group(1) for t in ("--ground", "--surface", "--edge", "--ink"))
        assert tile == own, theme


def test_small_gray_words_stay_readable_over_any_photo():
    """The faint gray sank to 2 to 1 over a sunny photo on the dark themes and a
    night one on the light themes. --sn-cap bounds the photo behind a card, so the
    worst case is the cap itself: theme glass over the thinnest wash over the cap."""
    lum = lambda c: sum(k * (v / 12.92 if v <= .03928 else ((v + .055) / 1.055) ** 2.4)
                        for k, v in zip((.2126, .7152, .0722), [x / 255 for x in c]))
    hexa = lambda h: [int(h[i:i + 2], 16) for i in (1, 3, 5)]
    rgba = lambda t: [float(x) for x in t.split(",")]
    over = lambda top, under: [top[i] * top[3] + under[i] * (1 - top[3]) for i in range(3)]
    for th in ("light", "soft", "dark", "grey", "black"):
        at = CSS.index("  --sans: system-ui") if th == "light" else CSS.index(f':root[data-theme="{th}"] {{\n  --glass:')
        own = CSS[at:CSS.index("\n}", at)]
        get = lambda name, pat: re.search(name + r":\s*" + pat, own)
        cap = hexa(get("--sn-cap", r"(#[0-9A-F]{6})").group(1))
        mode = get("--sn-cap-mode", r"(\w+)")
        assert (mode.group(1) if mode else "lighten") == ("lighten" if th in ("light", "soft") else "darken"), th
        glass = rgba(get("--glass", r"rgba\(([^)]*)\)").group(1))
        wash = min((rgba(x) for x in re.findall(r"rgba\(([^)]*)\)", get("--sn-wash", r"linear-gradient\((.*)\);").group(1))), key=lambda c: c[3])
        words = re.search(rf':root\[data-theme="{th}"\]\[data-look\]:not\(\[data-look="none"\]\) \{{ --dim:(#\w+); --faint:(#\w+); \}}', CSS)
        behind = lum(over(glass, over(wash, cap)))
        for word in words.groups():
            a, b = sorted((lum(hexa(word)), behind))
            assert (b + .05) / (a + .05) >= 4.5, f"{th}: {word} is {(b + .05) / (a + .05):.2f} to 1 at the cap"
        # the month's weekend columns lay the edge color over the glass (.mg-weekend)
        base = CSS[CSS.index(":root {" if th == "light" else f':root[data-theme="{th}"] {{\n  --ground'):]
        edge = hexa(re.search(r"--edge:\s*(#\w{6})", base).group(1))
        weekend = lum(over(edge + [.28], over(glass, over(wash, cap))))
        for word in words.groups():
            a, b = sorted((lum(hexa(word)), weekend))
            assert (b + .05) / (a + .05) >= 4.5, f"{th}: {word} on a weekend day"
        # live glass (phones, iPads): white or black through the same wash, then the blur's own bound
        tame = get("--sn-tame", r"([^;]+);").group(1)
        fn = {k: float(v) for k, v in re.findall(r"(\w+)\(([\d.]+)\)", tame)}
        out = [min(max(((v / 255 - .5) * fn.get("contrast", 1) + .5) * fn["brightness"], 0), 1) * 255
               for v in over(wash, [0, 0, 0] if th in ("light", "soft") else [255, 255, 255])]
        for word in words.groups():
            a, b = sorted((lum(hexa(word)), lum(over(glass, out))))
            assert (b + .05) / (a + .05) >= 4.5, f"{th}: {word} is {(b + .05) / (a + .05):.2f} to 1 on a phone"
    live = re.findall(r"backdrop-filter: blur\((?:26|20)px\) saturate\([\d.]+\)([^;]*);", CSS)
    assert len(live) >= 6 and set(live) == {" var(--sn-tame)"}, "a live glass surface lost its bound"
    blends = [s for sels, body, _ in _rules() if "background-blend-mode:" in body for s in sels]
    assert CSS.count("background-blend-mode:") == 2 and ':root[data-look]:not([data-look="none"]) body > .season' in blends, \
        "a second blend list on the cards would undo the cap (the other one is the scene's own)"


# Properties that make an element the containing block for its position:fixed
# descendants. Putting ANY of these on .is-night (the <body>) unpins the fixed
# mobile tab bar + overlays so they scroll off at night. `filter` shipped the
# bug once; the rest cause the identical failure, so guard the whole class.
_CONTAINING_BLOCK_PROPS = {
    "filter", "transform", "perspective", "backdrop-filter",
    "will-change", "contain",
}


def _selector_subject(sel):
    """The element a selector actually styles = its last compound (after the
    final descendant/child/sibling combinator)."""
    return re.split(r"\s*[>~+]\s*|\s+", sel.strip())[-1]


def test_night_dim_never_makes_the_body_a_fixed_containing_block():
    """REGRESSION GUARD: the night dim (.is-night) must apply its dim to the
    body's CHILDREN, never to the .is-night element (the <body>) itself. Any of
    filter/transform/perspective/backdrop-filter/will-change/contain on an
    element makes it the containing block for its position:fixed descendants, so
    putting one on <body> unpins the fixed mobile tab bar and the full-screen
    overlays -- they scroll off with the page at night. This bug shipped once
    (filter on .is-night); guard the whole property class so it never returns.

    Robust to the ways a regression could hide: comments stripped, @media (and
    other at-rule) wrappers flattened (the mobile tab bar is the whole point, so
    a media query is the likeliest reintroduction site), and compound/pseudo/
    attribute forms (`.is-night.foo`, `.is-night:hover`, `body.is-night`) all
    caught by matching whether `.is-night` is the selector's SUBJECT."""
    css = re.sub(r"/\*.*?\*/", "", CSS, flags=re.S)      # strip comments
    css = re.sub(r"@[\w-]+[^{}]*\{", "", css)            # flatten at-rule wrappers
    for m in re.finditer(r"([^{}]+)\{([^}]*)\}", css):
        selectors, block = m.group(1), m.group(2)
        props = {d.split(":", 1)[0].strip().lower()
                 for d in block.split(";") if ":" in d}
        if not (props & _CONTAINING_BLOCK_PROPS):
            continue
        for sel in selectors.split(","):
            subj = _selector_subject(sel)
            # `.is-night` present in the SUBJECT compound (not just a descendant
            # of it): `\b`-style boundary so `.is-nightly` is not a match.
            if re.search(r"\.is-night(?![\w-])", subj):
                bad = props & _CONTAINING_BLOCK_PROPS
                raise AssertionError(
                    f"{sorted(bad)} on the .is-night element (the <body>) makes "
                    "it a containing block for position:fixed descendants, "
                    "unpinning the mobile tab bar and overlays; apply the night "
                    "dim to its children (`.is-night > *`) instead. Offending "
                    f"selector: {sel.strip()!r}")
    # ...and the dim must still be applied to the children (tied to the actual
    # dim rule, whitespace-tolerant), or night mode silently stops dimming.
    assert re.search(r"\.is-night\s*>[^{}]*\{[^}]*(?:brightness|filter)", css), \
        "the night dim must still be applied to .is-night's children"


@pytest.mark.parametrize("html_path", HTML_FILES, ids=lambda p: p.name)
def test_theme_js_is_first_script(html_path):
    """theme.js stamps data-theme/data-accent/data-cols on <html> before first
    paint, so it must be the first <script> referenced in every page. The one
    exception is the house looks list, which is data only (it sets
    window.FH_HOUSE_LOOKS) and must run BEFORE theme.js, which reads it."""
    scripts = [s.split("?")[0] for s in
               re.findall(r'<script src="([^"]+)"', html_path.read_text())]
    if scripts[:1] == ["seasons/house/looks.js"]:
        scripts = scripts[1:]
        # data only: it may hold a house's list (a deploy overlay replaces
        # it), but never code that touches the page before theme.js runs
        house = (STATIC / "seasons" / "house" / "looks.js").read_text()
        code = "\n".join(l for l in house.splitlines() if not l.strip().startswith("//")).strip()
        assert code.startswith("window.FH_HOUSE_LOOKS ="), "house looks.js must only set window.FH_HOUSE_LOOKS"
        for word in ("function", "=>", "document", "fetch", "eval", "import", "XMLHttpRequest", "<"):
            assert word not in code, f"house looks.js must be data only (found {word!r})"
    assert scripts and scripts[0] == "theme.js", \
        f"{html_path.name}: theme.js must be the first script (got {scripts[:1]})"


def test_off_features_hide_their_wall_surface():
    assert re.search(r"body\.integ-off-chores[^\{]*\.people-col[^\{]*\{[^}]*display:\s*none",
                     CSS), "chores-off must hide the people column on the wall"
    assert re.search(r"body\.integ-off-todos[^\{]*\.todo-slot[^\{]*\{[^}]*display:\s*none",
                     CSS), "todos-off must hide the to-do slot on the wall"


def test_all_off_empty_state_present_and_wired():
    index = (STATIC / "index.html").read_text()
    assert 'id="hub-empty-msg"' in index, "missing all-off empty-state element"
    # Both load-bearing rules, not just the substring "body.hub-empty": the
    # grid/tabbar must actually hide AND the empty-state message must actually
    # show, or the page silently renders blank instead of the intended panel.
    assert re.search(
        r"body\.hub-empty\s+\.hub-grid\s*,\s*\n?\s*body\.hub-empty\s+\.tabbar\s*\{"
        r"[^}]*display:\s*none",
        CSS,
    ), "body.hub-empty must hide .hub-grid and .tabbar"
    assert re.search(
        r"body\.hub-empty\s+\.hub-empty-state\s*\{[^}]*display:\s*flex",
        CSS,
    ), "body.hub-empty must show .hub-empty-state"
    hub = (STATIC / "hub.js").read_text()
    assert "updateTabVisibility" in hub and "TAB_FEATURES" in hub, \
        "data-driven tab visibility missing"


def test_hidden_tab_button_is_actually_hidden():
    # b.hidden (the HTML `hidden` attribute) relies on the UA rule
    # [hidden]{display:none}, but that's beaten by the author rule
    # .tab-btn{display:flex} regardless of specificity (author origin beats
    # UA origin) — a "hidden" tab kept rendering flex on a real phone unless
    # an author-origin rule at >= .tab-btn's specificity wins it back.
    assert re.search(r"\.tab-btn\[hidden\][^\{]*\{[^}]*display:\s*none", CSS), \
        "hidden tab buttons must be display:none (author rule beats UA [hidden])"


def test_wall_grid_reflows_on_toggle():
    hub = (STATIC / "hub.js").read_text()
    assert "applyWallLayout" in hub, "wall grid reflow missing"
    assert "gridTemplateAreas" in hub, "reflow must rebuild grid-template-areas"


def test_laundry_card_static_guards():
    """The laundry card's load-bearing wiring: the off-toggle hides its slot,
    the phone Weather tab counts laundry as a backing feature, and the tumble
    animation respects prefers-reduced-motion (the wall's only other ambient
    motion, the sky, holds the same bar)."""
    assert re.search(r"body\.integ-off-laundry[^\{]*#laundry-slot[^\{]*\{[^}]*display:\s*none",
                     CSS), "laundry-off must hide the laundry slot"
    hub = (STATIC / "hub.js").read_text()
    assert re.search(r"laundry:\s*\['laundry'\]", hub), \
        "laundry must back its own phone tab (TAB_FEATURES)"
    assert re.search(
        r"prefers-reduced-motion[^}]*\{[^}]*\.ln-tumble[^\{]*\{[^}]*animation:\s*none",
        CSS, re.S), "the tumble must stop under prefers-reduced-motion"
    # the timer arc + tumble only exist inside .ln-door SVG markup built by
    # lnPortholeSvg; the renderer must be wired into the poll loop
    assert "fetchLaundry" in hub and "renderLaundry" in hub and "laundryTick" in hub
    # the slot div is built UNCONDITIONALLY: buildPanels runs once per page
    # life, so gating the div on build-time availability froze a transient
    # server-side outage into a missing card until a manual refresh (live
    # board, 2026-08-17). Availability is renderLaundry's per-poll decision.
    assert re.search(r"function laundrySlotHtml\(\) \{\s*\n?\s*return `<div class=\"laundry-slot\"",
                     hub), "laundrySlotHtml must build the slot unconditionally"
    m = re.search(r"function renderLaundry\(", hub)
    assert m and "notSetUp('laundry', ln)" in hub[m.start():m.start() + 1600], \
        "renderLaundry must re-check integration availability per render"
    assert re.search(r"function notSetUp\(id, tile\) \{\s*const listed = \(\(hubData && hubData\.integrations\)", hub), \
        "and against the server's latest list, not one kept from page load"
    # the REAL-TIME lane: the wall holds an SSE subscription to the server's
    # background watcher, so any status change reaches the card in seconds —
    # everywhere in the cycle, not just near a projected finish (the old
    # endgame fast lane this replaced). Losing any of this quietly demotes
    # the card back to 60s-poll latency with every visible feature intact.
    assert "new EventSource('/api/laundry/stream'" in hub, \
        "the laundry card must subscribe to the live stream"
    # both feeds converge on ONE applier (render-on-change discipline): the
    # POLL body and the STREAM handler must each route through applyLaundry —
    # a bare count would pass on the definition + one caller, letting the
    # other feed drift onto its own render path
    assert re.search(r"function applyLaundry\(", hub), "applyLaundry missing"
    fetch_body = re.search(r"async function fetchLaundry\(\) \{(.*?)\n\}",
                           hub, re.S)
    assert fetch_body and "applyLaundry(" in fetch_body.group(1), \
        "fetchLaundry must feed applyLaundry"
    onmsg = re.search(r"\.onmessage = \(ev\) => \{(.*?)\n    \};", hub, re.S)
    assert onmsg and "applyLaundry(" in onmsg.group(1), \
        "the stream handler must feed applyLaundry"
    # the wall kiosk never fires a wake event, and EventSource does NOT
    # auto-retry an HTTP-level failure (a 502 mid-deploy closes it for
    # good) — the poll beat must re-arm the stream or the kiosk silently
    # loses real-time forever after one bad deploy window
    assert re.search(r"setInterval\(lnConnect, POLL_MS\)", hub), \
        "the poll beat must re-arm a CLOSED stream (setInterval lnConnect)"
    assert re.search(r"\.onerror = ", hub[hub.index("function lnConnect"):]
                     [:1500]), "a dropped stream must at least log (onerror)"
    # ... and the lane must actually OPEN at boot: lnConnect defined but
    # never called leaves the whole feature dark with every guard green
    assert re.search(r"^lnConnect\(\);", hub, re.M), \
        "bootstrap must call lnConnect()"
    # iOS suspends EventSource in background tabs and never resumes it —
    # every wake path must reconnect AND refetch (the stream greeting covers
    # new state, the fetch covers a wall whose stream died mid-suspend)
    assert re.search(r"function lnConnect\(", hub), "lnConnect missing"
    wake_body = re.search(r"function lnWake\(\) \{(.*?)\n\}", hub, re.S)
    assert wake_body and "lnConnect()" in wake_body.group(1) \
        and "fetchLaundry()" in wake_body.group(1), \
        "lnWake must reconnect the stream AND refetch"
    for ev in ("pageshow", "visibilitychange"):
        assert re.search(rf"addEventListener\('{ev}'[^\n]*\n?[^\n]*lnWake",
                         hub), f"lnWake must run on {ev}"
    # the endgame fast lane is GONE — a half-restored copy would fight the
    # stream (stacked timers) without anyone noticing
    for gone in ("lnEndgame", "LN_FAST_POLL_MS", "LN_ENDGAME_AHEAD_MIN",
                 "LN_ENDGAME_BEHIND_MIN", "lnFastTimer"):
        assert gone not in hub, f"{gone} should be fully retired"
    # every animated laundry class must be neutralized under reduced motion
    # (a class dropped from the block would leave the full 12.8s tumble
    # running for reduced-motion users with no test failing)
    rm_block = re.search(r"@media \(prefers-reduced-motion: reduce\)\s*\{(.*?)\n\}", CSS, re.S)
    assert rm_block, "prefers-reduced-motion block missing"
    # exact-token match, not substring: ".ln-sud" would otherwise ride on
    # ".ln-sud-drift" (and ".ln-heat" on ".ln-heatglow"), leaving the
    # shorter class removable with no test failing
    for cls in ("ln-tumble", "ln-flyp", "ln-lift", "ln-heap",
                "ln-water", "ln-waterline", "ln-sud", "ln-sud-drift",
                "ln-heatglow", "ln-halo"):
        assert re.search(rf"\.{re.escape(cls)}(?![\w-])", rm_block.group(1)), \
            f"reduced-motion must neutralize .{cls}"
    # a paused machine must LOOK paused: the freeze rule (the one whose
    # declaration block STARTS with animation-play-state, unlike the done/
    # reduced-motion rules) must cover every animated class. ln-sud-drift
    # needs no entry — drift bubbles carry ln-sud in the markup, and the
    # two-class paused selector out-specifies the drift animation rule.
    paused = re.search(r"([^{}]*\.ln-ph-paused[^{}]*)\{\s*animation-play-state:\s*paused", CSS)
    assert paused, "paused-phase freeze rule missing"
    for cls in ("ln-tumble", "ln-flyp", "ln-lift", "ln-water",
                "ln-waterline", "ln-sud", "ln-heatglow", "ln-heap"):
        assert re.search(rf"\.ln-ph-paused \.{re.escape(cls)}(?![\w-])",
                         paused.group(1)), \
            f"paused phase must freeze .{cls}"
    # the phone Laundry tab shows ONLY the laundry slot from the shared
    # .panels section, and the Weather tab no longer duplicates it
    assert re.search(r'body\[data-tab="laundry"\] \.panels > :not\(\.laundry-slot\)'
                     r'[^{]*\{[^}]*display:\s*none', CSS), \
        "laundry tab must filter .panels to the laundry slot"
    assert re.search(r'body\[data-tab="weather"\] \.laundry-slot[^{]*\{[^}]*display:\s*none',
                     CSS), "weather tab must not duplicate the laundry slot"


def test_fleet_card_static_guards():
    """The fleet card's load-bearing wiring: the off-toggle hides its slot,
    the slot is built unconditionally (laundry's 2026-08-17 lesson), the poll
    loop is wired at boot, and the Console full-screen button is config-gated
    (never a dead button)."""
    assert re.search(r"body\.integ-off-fleet[^\{]*#fleet-slot[^\{]*\{[^}]*display:\s*none",
                     CSS), "fleet-off must hide the fleet slot"
    hub = (STATIC / "hub.js").read_text()
    assert re.search(r"function fleetSlotHtml\(\) \{\s*\n?\s*return `<div class=\"fleet-slot\"",
                     hub), "fleetSlotHtml must build the slot unconditionally"
    assert "fetchFleet" in hub and "renderFleet" in hub and "fleetCardHtml" in hub
    assert re.search(r"^fetchFleet\(\);", hub, re.M), "bootstrap must call fetchFleet()"
    assert re.search(r"setInterval\(fetchFleet, POLL_MS\)", hub), \
        "the poll beat must re-fetch fleet on the hub cadence"
    # buildPanels must give fleet a native slot, never an always-on iframe
    # embed, even when a 'fleet' links.panels entry exists (that entry is
    # full-screen-only — the Console button's URL, nothing more)
    m = re.search(r"function buildPanels\(\) \{(.*?)\n\}", hub, re.S)
    assert m and "fleetSlotHtml()" in m.group(1), \
        "buildPanels must append the fleet slot unconditionally"
    assert re.search(r"if \(p\.id === 'fleet'\) return '';", m.group(1)), \
        "a configured fleet panels entry must not get an always-on iframe embed"
    # renderFleet's Console button is gated on a 'fleet' links.panels entry
    # existing — an unconfigured full dashboard must never offer a dead link
    rf = re.search(r"function renderFleet\(", hub)
    assert rf and re.search(r"links\.panels\.some\(\(p\) => p && p\.id === 'fleet'\)",
                            hub[rf.start():rf.start() + 1200]), \
        "renderFleet must gate the Console button on a configured 'fleet' panel"
    # the printer moved to its own card (2026-11-15): the fleet card must
    # not grow a second printer readout back
    fc = re.search(r"function fleetCardHtml\(", hub)
    assert fc and "printer" not in hub[fc.start():hub.index("\n}\n", fc.start())].replace(
        "printerCardHtml", ""), "fleetCardHtml must not render printer data"
    # the wall places fleet under laundry and the printer card in the panels column
    # (owner's placement intent); the phone rides the Weather tab since it
    # has no tab of its own ("no new tab" per the mobile gate) — the fleet
    # slot must NOT be excluded from the Weather tab the way laundry is.
    assert not re.search(r'body\[data-tab="weather"\] \.fleet-slot[^{]*\{[^}]*display:\s*none',
                         CSS), "the fleet card must stay on the Weather tab"


def test_printer_card_static_guards():
    """The printer card (its own card above fleet, 2026-11-15): its own
    off-toggle hides it, its slot is built unconditionally right before the
    fleet slot, it repaints on every fleet poll, it keeps the panels column
    and the phone Weather tab alive on its own, and it never animates."""
    hub = (STATIC / "hub.js").read_text()
    assert re.search(r"body\.integ-off-printer[^\{]*#printer-slot[^\{]*\{[^}]*display:\s*none",
                     CSS), "printer-off must hide the printer slot"
    assert "}).join('') + printerSlotHtml() + fleetSlotHtml();" in hub, \
        "the printer slot must be built unconditionally, right above fleet (owner's order)"
    fetch = hub[hub.index("async function fetchFleet()"):]
    fetch = fetch[:fetch.index("\n}\n")]
    assert "renderPrinter();" in fetch, "every fleet poll must repaint the printer card"
    bp = hub[hub.index("function buildPanels()"):]
    assert "renderPrinter();" in bp[:bp.index("\n}\n")], \
        "buildPanels must fill the printer slot from cached data"
    assert re.search(r"has\('weather', 'climate', 'laundry', 'fleet', 'printer'\)", hub), \
        "the printer toggle alone must keep the panels column on the wall"
    assert "on.has('printer')" in hub, \
        "the printer toggle alone must keep the phone Weather tab visible"
    assert not re.search(r'body\[data-tab="weather"\] \.printer-slot[^{]*\{[^}]*display:\s*none',
                         CSS), "the printer card must stay on the Weather tab"
    # static by design: no animation or transition on any printer rule
    block = CSS[CSS.index("native printer card"):]
    block = block[:block.index("/* ===")] if "/* ===" in block else block
    assert "animation" not in block and "transition" not in block, \
        "the printer card must not animate (the wall's Firefox repaints it)"
    # spool colors land in an inline style: the renderer re-checks them
    assert "/^#[0-9a-f]{6}$/i.test(t.color)" in hub
    # a data color needs an edge: a black spool vanished on the dark themes
    # until the spool circle got a firm ink stroke
    assert re.search(r"\.pr-spool-body \{[^}]*stroke: color-mix\(in srgb, var\(--ink\) \d+%", CSS), \
        "spool circles need an ink edge so black/white filament shows on every theme"


def test_css_braces_balanced():
    """styles.css must have balanced braces with depth never going negative.
    Browser error recovery hides a stray top-level `}`, but the same scar
    INSIDE the mobile @media block would silently terminate it and disable
    every tab-visibility rule after it — while all the regex guards (which
    match raw text, not parsed CSS) keep passing. Caught for real on the
    2026-08-17 laundry branch: three stray braces from edit splices."""
    depth = 0
    for i, ch in enumerate(CSS):
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            assert depth >= 0, f"stray closing brace at offset {i}"
    assert depth == 0, f"unbalanced braces: depth {depth} at EOF"


# --- versioning guards ------------------------------------------------------
# The asset cache-busts are unified to the app version (scripts/release.py is
# the sole writer). These pin that invariant so a stray hand-edit that
# reintroduces a drifting ?v= number fails CI, the way f712ac0 would have.

ROOT = Path(__file__).resolve().parents[1]


def test_version_file_is_clean_semver():
    v = (ROOT / "VERSION").read_text().strip()
    assert re.fullmatch(r"\d+\.\d+\.\d+", v), f"VERSION must be clean SemVer, got {v!r}"


def test_every_asset_cache_bust_equals_the_version():
    version = (ROOT / "VERSION").read_text().strip()
    index = (STATIC / "index.html").read_text()
    busts = re.findall(r"\?v=([\w.]+)", index)
    assert busts, "index.html should carry ?v= cache-busts on its assets"
    drifted = sorted({b for b in busts if b != version})
    assert not drifted, (f"asset cache-busts must all equal VERSION ({version}); "
                         f"drifted: {drifted} — run scripts/release.py, don't hand-edit ?v=")


def test_dunder_version_matches_the_version_file():
    import family_hub
    assert family_hub.__version__ == (ROOT / "VERSION").read_text().strip()


def test_dockerfile_ships_version():
    """The running app reads VERSION at the repo root (=/app in the image) for
    /api/version + family_hub.__version__. If the Dockerfile doesn't COPY it,
    the readout silently falls back to '0.0.0+unknown' — fail-soft hiding a real
    break. Guard so the image always carries it."""
    dockerfile = (ROOT / "web.Dockerfile").read_text()
    assert re.search(r"COPY\s+.*\bVERSION\b", dockerfile), \
        "web.Dockerfile must COPY VERSION into the image"


# ---------------------------------------------------------------------------
# On-screen keyboard (osk.js) — the wall's touch keyboard. These guard the
# fixes made after the wall turned out to be an HP touchscreen driven by
# Firefox/Wayland, which reports NO touch to the browser (the panel arrives as
# a mouse). See docs/on-screen-keyboard.md.
# ---------------------------------------------------------------------------

def test_osk_activates_only_in_kiosk_mode():
    """The keyboard is for the keyboard-less WALL only. Phones/laptops already
    have a native keyboard, and showing ours there just stacks under theirs - so
    osk.js must NOT gate on touch (a phone is a touch device too). It activates
    only on the latched ?kiosk=1 flag, and bails otherwise."""
    assert "kiosk=1" in OSK, "osk.js must honor a ?kiosk=1 activation flag"
    assert "localStorage" in OSK and "oskKiosk" in OSK, \
        "the kiosk flag must persist to localStorage so it survives navigation"
    # Kiosk-ONLY: the sole activation gate is `if (!kiosk) return`. A touch check
    # must NOT re-enter the gate, or the board comes back on phones.
    assert re.search(r"if\s*\(\s*!kiosk\s*\)\s*return", OSK), \
        "osk.js must gate on kiosk alone (`if (!kiosk) return`)"
    assert "hasTouch" not in OSK and "maxTouchPoints" not in OSK, \
        "osk.js must not activate on touch — that re-shows the board on phones"
    # ?kiosk=0 is the escape hatch: a phone/laptop that opened the wall's kiosk
    # bookmark must be able to clear the latch and get its native keyboard back.
    assert "kiosk=0" in OSK and "removeItem" in OSK, \
        "osk.js must honor ?kiosk=0 to clear the kiosk latch"
    # A storage-blocked wall would silently have NO keyboard; leave a breadcrumb.
    assert "console.warn" in OSK, \
        "a blocked-storage fallback must warn (the wall's only keyboard is this)"


def test_osk_suppresses_the_os_keyboard():
    """The app keyboard is the ONLY one the wall wants; GNOME's touch keyboard
    otherwise muscles in and mishandles Firefox web inputs (two taps to appear,
    backspace never reaching the field). The served fields are marked readonly +
    inputmode=none so the OS never offers a keyboard, while the app keyboard
    still writes their .value. (Safe because the whole module is kiosk-gated.)"""
    assert "readOnly = true" in OSK, \
        "must set inputs readonly to suppress the OS keyboard"
    assert re.search(r"setAttribute\(\s*['\"]inputmode['\"]\s*,\s*['\"]none['\"]",
                     OSK), "must set inputmode=none as well"
    assert "stampTree(document)" in OSK, \
        "existing served fields must be stamped at load"
    assert "MutationObserver" in OSK, \
        "dynamically-created fields must be stamped too"


def test_osk_has_symbol_and_emoji_layers():
    """The keyboard has a two-page symbol set (?123 / #+=) and a categorized
    emoji picker. Guard the layer plumbing so a refactor can't silently drop
    them."""
    for token in ("SYM1_ROWS", "SYM2_ROWS", "EMOJI_CATS", "osk-emoji-grid"):
        assert token in OSK, f"osk.js lost its {token} layer"
    assert "Layer:" in OSK and "setLayer" in OSK, \
        "the command row's mode keys must route through setLayer"


def test_osk_emoji_picker_is_categorized_with_recents():
    """The emoji layer is a category picker (a tab strip over a per-category
    grid) with a persisted 'recently used' tab. Guard the pieces so none of them
    silently regress to the old flat grid."""
    # A recent category + several fixed categories.
    assert re.search(r"id:\s*'recent'", OSK), "emoji picker needs a 'recent' category"
    cats = re.findall(r"id:\s*'(\w+)',\s*tab:", OSK)
    assert len(cats) >= 6, f"expected several emoji categories, found {cats}"
    # Tabs route through EmojiCat: like the mode keys route through Layer:.
    assert "EmojiCat:" in OSK, "category tabs must carry an EmojiCat: data-key"
    # Recents are persisted and recorded on an emoji tap.
    assert "oskEmojiRecent" in OSK and "pushRecent" in OSK, \
        "recently-used emojis must persist to localStorage"
    assert re.search(r"classList\.contains\('osk-emoji'\)\)\s*pushRecent", OSK), \
        "tapping an emoji must record it in the recents"
    # The dedup/cap/sanitize logic is PURE + unit-tested in common.js; osk.js must
    # route through it (not re-inline a slice that could regress uncovered).
    assert "oskRecentRead" in COMMON and "oskRecentPush" in COMMON, \
        "recents dedup/cap/sanitize logic must live (tested) in common.js"
    assert "oskRecentRead" in OSK and "oskRecentPush" in OSK, \
        "osk.js must use the tested common.js recents helpers, not re-inline them"
    # A stored value that isn't one of our emoji must never surface/insert.
    assert "KNOWN_EMOJI" in OSK and re.search(r"KNOWN_EMOJI\.has", OSK), \
        "recents must be filtered to the known emoji set"
    # The empty-recents state shows a placeholder, not a blank/broken grid.
    assert re.search(r"!list\.length", OSK) and "osk-emoji-empty" in OSK, \
        "an empty recents tab must render the placeholder message"


def test_osk_backspace_is_grapheme_aware_for_emoji():
    """An emoji is 2+ UTF-16 code units; a code-unit backspace would leave a
    broken half-character. oskApplyKey must delete a whole grapheme."""
    assert "oskGraphemeBackLen" in COMMON, \
        "common.js lost the grapheme-aware backspace helper"
    assert "Intl.Segmenter" in COMMON, \
        "grapheme backspace should use Intl.Segmenter (with a surrogate fallback)"
    # the Backspace branch must call the helper, not slice a single code unit
    assert re.search(r"oskGraphemeBackLen\(v,\s*a\)", COMMON), \
        "oskApplyKey Backspace must delete a whole grapheme"


def test_osk_emoji_grid_and_mode_keys_are_styled():
    """Every JS-added OSK class needs a rule or it renders unstyled."""
    for cls in (".osk-keys", ".osk-mode", ".osk-emoji-toggle",
                ".osk-emoji-grid", ".osk-emoji", ".osk-emoji-cats",
                ".osk-emoji-cat", ".osk-emoji-empty", ".osk-cancel"):
        assert cls in CSS, f"{cls} is used by osk.js but not styled"


def test_osk_hide_blurs_a_still_focused_field():
    """After Done/Cancel hides the keyboard, the field is usually still focused
    (the osk keeps focus on it while a key is tapped). If left focused, tapping
    the same box again fires NO focusin, so the keyboard can't be re-summoned by
    tapping it - and a later Done no-ops on a null activeInput. Found on the real
    wall (Firefox) - the fake-DOM harness can't see it. hide() must blur a
    still-focused field so the next tap re-focuses and re-shows."""
    m = re.search(r"function hide\(\) \{(.*?)\n  \}", OSK, re.S)
    assert m, "osk.js must define hide()"
    body = m.group(1)
    assert "document.activeElement === el" in body and ".blur()" in body, \
        "hide() must blur the field when it is still the focused element"


def test_osk_cancel_key_closes_without_saving():
    """A ✕ Cancel key must let you dismiss the keyboard WITHOUT submitting, and
    discard what was typed - distinct from Done (which commits). Guard both the
    key and that its handler clears the field and hides but never submits."""
    assert re.search(r"addKey\(cmd,\s*'Cancel'", OSK), \
        "the command row must include a Cancel key"
    # The Cancel branch clears the active field, hides, and returns BEFORE the
    # Done branch's requestSubmit / [data-submit] click.
    m = re.search(r"if \(key === 'Cancel'\) \{(.*?)\n    \}", OSK, re.S)
    assert m, "onKey must handle the Cancel key"
    body = m.group(1)
    assert "el.value = ''" in body and "hide()" in body, \
        "Cancel must clear the field and hide the keyboard"
    assert "requestSubmit" not in body and "data-submit" not in body, \
        "Cancel must NOT submit — that's what Done is for"


def test_todos_repaint_preserves_focus_and_caret():
    """renderTodosPaint rebuilds the list via innerHTML; without restoring focus
    a background /api/todos refresh destroys the focused add-input and drops the
    keyboard the instant it appears (the wall's 'tap twice' bug). Guard the
    focus/caret restore."""
    para = HUB[HUB.index("function renderTodosPaint"):]
    para = para[:para.index("\n}")]
    assert "activeElement" in para and ".focus()" in para, \
        "renderTodosPaint must re-focus the rebuilt add-input"
    assert "setSelectionRange" in para, \
        "renderTodosPaint must restore the caret position after the rebuild"


def test_month_row_sizes_match_between_script_and_stylesheet():
    """hub.js decides how many event rows each week of the month gets from
    MONTH_HEAD and MONTH_LANE (common.js monthLanes); the stylesheet draws
    those rows from --mg-head and --mg-lane. If one side changes without the
    other, the weeks no longer add up to the screen: the last one runs off the
    wall, or a gap opens under the month."""
    import re
    js = (STATIC / "common.js").read_text()
    css = (STATIC / "styles.css").read_text()
    head = int(re.search(r"const MONTH_HEAD = (\d+);", js).group(1))
    lane = int(re.search(r"const MONTH_LANE = (\d+);", js).group(1))
    assert f".mgrid {{\n  --mg-head: {head}px; --mg-lane: {lane}px;" in css
    # the 2px a row gives to the gap comes back out of the row itself
    assert ("grid-template-rows: calc(var(--mg-head) - 2px) repeat(var(--lanes, 3), calc(var(--mg-lane) - 2px)) minmax(0, 1fr);"
            in css)
    assert "row-gap: 2px; column-gap: 0;" in css
    # the "+N more" chip sits in the week's last row, never a row the grid lacks
    hub = (STATIC / "hub.js").read_text()
    assert "grid-row:${lanes + 1}" in hub and "style=\"--lanes:${lanes};flex-grow:${MONTH_HEAD + lanes * MONTH_LANE}\"" in hub
    assert int(re.search(r"const CAL_MONTH_HEADS = (\d+);", hub).group(1)) == int(
        re.search(r"\.mg-heads \{\n  flex: none; height: (\d+)px;", css).group(1))


# ------------------------------------------------------------ seasonal looks
# theme.js's SEASONS registry is the source of truth for look ids; everything a
# look needs to paint lives in styles.css and static/seasons/. These guards make
# "added a look to the registry" fail loudly until every piece exists.

def _look_ids():
    theme = (STATIC / "theme.js").read_text()
    reg = theme[theme.index("var SEASONS = ["):theme.index("var SEASON_PREFS")]
    # every hyphenated id is a look (season ids are bare words, pinned by
    # theme.test.mjs "the season registry is well formed")
    ids = [i for i in re.findall(r'\bid: "([^"]+)"', reg) if "-" in i]
    assert ids, "no look ids found in theme.js SEASONS"
    return ids


# A look owns only the photo, its focal point, the leaf colours and the accent
# (matched to the photo). Everything else (surfaces, ink, borders, the glass
# and the wash) stays the THEME's, so Light, Soft, Blue, Grey and Black each
# keep their own character with a season on ("they should still work with
# the seasons on": an early version gave all three dark themes one charcoal).
_LOOK_TOKENS = ["--accent", "--accent-ink", "--accent-soft", "--sn-scene", "--sn-pos"]
# Each season's moving things are coloured once for the whole season, on its
# own block: fall's leaves are per-look (they were picked out of each photo),
# Halloween's bats, spiders and webs are one palette for all five looks.
# Thanksgiving does both: leaves per look, the geese and the harvest haze
# once for the season. Each entry is (set by every look, set by the season).
_LEAF_TOKENS = ["--sn-leaf-1", "--sn-leaf-2", "--sn-leaf-3", "--sn-leaf-4"]
_SEASON_SHAPE_TOKENS = {
    "fall-": (_LEAF_TOKENS, []),
    "thanksgiving-": (_LEAF_TOKENS, ["--sn-goose", "--sn-goose-glow", "--sn-haze"]),
    "halloween-": ([], ["--sn-bat", "--sn-bat-glow", "--sn-spider", "--sn-spider-glow",
                        "--sn-web", "--sn-haze"]),
    "christmas-": ([], ["--sn-snow", "--sn-snow-shade", "--sn-haze"]),
    "newyear-": ([], ["--sn-foil-shade", "--sn-haze"]),
    "winter-": ([], ["--sn-snow", "--sn-snow-shade", "--sn-haze"]),
    "valentine-": ([], ["--sn-haze"]),
    "birthday-": ([], ["--sn-haze"]),
    "spring-": ([], ["--sn-haze"]),
    "easter-": ([], ["--sn-haze"]),
    "summer-": ([], ["--sn-haze"]),
    "july-": ([], ["--sn-haze"]),
}
_THEME_OWNED = ["--ground", "--surface", "--surface-2", "--edge", "--edge-soft",
                "--ink", "--dim", "--faint", "--shadow", "--glass", "--glass-edge", "--sn-wash",
                "--sn-cap", "--sn-cap-mode", "--sn-tame"]


def _block_after(selector_start):
    i = CSS.index(selector_start)
    return CSS[CSS.index("{", i) + 1:CSS.index("}", i)]


@pytest.mark.parametrize("look", _look_ids())
def test_every_look_sets_its_photo_and_accent_and_leaves_the_theme_alone(look):
    """Each look sets its photo, focal point, leaf colours and a dark-theme
    accent, plus a light-theme accent block. It must NOT set any theme-owned
    token, or it would flatten the five themes into one. Look selectors are
    (0,4,0) so their accent beats every theme+accent block (max 0,3,0)."""
    eve = f':root[data-look="{look}"][data-theme][data-accent]'
    day = f':root[data-look="{look}"][data-accent]:is([data-theme="light"],[data-theme="soft"])'
    assert eve in CSS and day in CSS, f"{look} needs a dark-theme and a light-theme block"
    body = _block_after(eve)
    for tok in _LOOK_TOKENS:
        assert re.search(rf"{re.escape(tok)}\s*:", body), f"{eve} never sets {tok}"
    prefix = next(pre for pre in _SEASON_SHAPE_TOKENS if look.startswith(pre))
    per_look, per_season = _SEASON_SHAPE_TOKENS[prefix]
    for tok in per_look:
        assert re.search(rf"{re.escape(tok)}\s*:", body), f"{eve} never sets {tok}"
    if per_season:
        block = _block_after(f':root[data-look^="{prefix}"]')
        for tok in per_season:
            assert re.search(rf"{re.escape(tok)}\s*:", block), \
                f'the [data-look^="{prefix}"] block never sets {tok}'
    assert f'--sn-scene:url("seasons/{look}.webp")' in body, f"{eve} must paint seasons/{look}.webp"
    for sel in (eve, day):
        blk = _block_after(sel)
        for tok in _THEME_OWNED:
            assert not re.search(rf"(?<![\w-]){re.escape(tok)}\s*:", blk), \
                f"{sel} sets {tok}, which belongs to the theme"
    for tok in ("--accent", "--accent-ink", "--accent-soft"):
        assert re.search(rf"{re.escape(tok)}\s*:", _block_after(day)), f"{day} must set its own {tok}"
    # same specificity, and the dark-theme selector also matches Light and
    # Soft: the light-theme accent wins only by coming later in the file
    assert CSS.index(day) > CSS.index(eve), f"{look}: the light-theme block must follow the dark one"
    assert f'.look-swatch[data-look="{look}"] {{' in CSS or \
        f'.look-swatch[data-look="{look}"],' in CSS or \
        f'.look-swatch[data-look="{look}"]\n' in CSS, f"{look} preview tile has no palette"


def test_every_theme_has_its_own_glass_and_wash():
    """With a season on, each of the five themes keeps its character: its own
    translucent glass and its own wash over the photo. Light's are the bare
    :root defaults; the other four set theirs. At night the dim stops the
    blur, so the glass goes nearly solid (the theme's own surface)."""
    root = re.search(r":root\s*\{([^{}]*)\}", CSS).group(1)
    for tok in ("--glass", "--glass-edge", "--sn-wash"):
        assert re.search(rf"{re.escape(tok)}\s*:", root), f"Light's {tok} belongs on the bare :root"
    seen = {}
    for theme in ("soft", "dark", "grey", "black"):
        m = re.search(rf':root\[data-theme="{theme}"\] \{{([^}}]*--glass:[^}}]*)\}}', CSS)
        assert m, f"the {theme} theme sets no glass"
        for tok in ("--glass", "--glass-edge", "--sn-wash"):
            assert re.search(rf"{re.escape(tok)}\s*:", m.group(1)), f"the {theme} theme never sets {tok}"
        seen[theme] = re.search(r"--glass:\s*([^;]+);", m.group(1)).group(1)
    seen["light"] = re.search(r"--glass:\s*([^;]+);", root).group(1)
    assert len(set(seen.values())) == 5, f"two themes share one glass: {seen}"
    assert re.search(r"\.is-night \{ --glass: color-mix\(in srgb, var\(--surface\) 9\d%", CSS), \
        "at night the glass must go nearly solid (no blur behind the dim)"


def _webp_chunks(data):
    """The chunk ids in a RIFF/WebP file (VP8/VP8L/VP8X/EXIF/XMP /ICCP...)."""
    assert data[:4] == b"RIFF" and data[8:12] == b"WEBP", "not a WebP file"
    ids, i = [], 12
    while i + 8 <= len(data):
        ids.append(data[i:i + 4])
        size = int.from_bytes(data[i + 4:i + 8], "little")
        i += 8 + size + (size & 1)
    return ids


@pytest.mark.parametrize("look", _look_ids())
def test_every_look_ships_a_light_clean_photo_and_a_mark(look):
    """Each look's photo exists, is sharp enough for the wall, and carries NO
    metadata: EXIF/XMP can hold GPS and camera serials, and this repo is
    public (scripts/prep-season-photo.py strips it). Sharp means 2560px wide:
    a softened, 1920px aspen photo read as blur on the wall ("some of the
    pics look blurry"), so width is pinned and the size cap is generous. A
    look with no mark rule would leave an accent-coloured square by the
    wordmark."""
    photo = STATIC / "seasons" / f"{look}.webp"
    assert photo.is_file(), f"missing seasons/{look}.webp"
    data = photo.read_bytes()
    assert len(data) < 2600 * 1024, f"{photo.name} is {len(data) // 1024} KB; try --quality 76"
    chunks = _webp_chunks(data)
    vp8 = data.index(b"VP8 ") if b"VP8 " in data else -1
    assert vp8 > 0, f"{photo.name} is not a lossy WebP (prep-season-photo.py writes VP8)"
    # VP8 key frame: 3-byte tag + start code 9d 01 2a, then 14-bit width/height
    frame = data[vp8 + 8:]
    assert frame[3:6] == b"\x9d\x01\x2a", f"{photo.name}: unexpected VP8 header"
    width = int.from_bytes(frame[6:8], "little") & 0x3FFF
    assert width >= 2560, f"{photo.name} is {width}px wide; re-run prep-season-photo.py at 2560 (no softening)"
    assert not {b"EXIF", b"XMP "} & set(chunks), f"{photo.name} still carries metadata {chunks}"
    season_mark = rf'\[data-look\^="{re.escape(look.split("-")[0])}-"\] \.season-mark'
    assert re.search(rf'\[data-look="{re.escape(look)}"\] \.season-mark[^{{]*\{{[^}}]*--mark:', CSS) or \
        re.search(season_mark + r'[^{]*\{[^}]*--mark:', CSS), \
        f"{look} has no seasonal mark"


def test_the_scene_and_its_preview_paint_the_look_token():
    """The wall layer and the Settings preview both paint the wash over the
    photo at its focal point, so a preview always shows what the wall will."""
    for sel in (r"body > \.season", r"\.look-swatch"):
        assert re.search(sel + r" \{[^}]*background:\s*(?:var\(--sn-day\),\s*)?(?:var\(--sn-haze[^)]*\)[^;]*?,\s*)?"
                         r"var\(--sn-wash\),\s*var\(--sn-scene\) var\(--sn-pos\) / cover", CSS), \
            f"{sel} must paint var(--sn-wash) over var(--sn-scene) at var(--sn-pos)"


def test_glass_keeps_every_section_readable_and_stays_off_fixed_elements():
    """While a look paints, the cards, their buttons, the section titles and
    the top bar are frosted glass. The rules sit inside :where() so they keep
    the plain .card specificity (a section that paints its own background
    keeps it), and none of the glass targets is a fixed/sticky element (the
    iOS tap-through trap in CLAUDE.md)."""
    for target in (".card", ".expand", ".shead h2", ".topbar"):
        assert re.search(r':where\(:root\[data-look\]:not\(\[data-look="none"\]\)( \.wrap)?\) '
                         + re.escape(target) + r"[^{]*\{[^}]*backdrop-filter", CSS), \
            f"{target} must be glass while a look paints"
    for fixed in (".tabbar", ".overlay", ".theme-pop", ".season"):
        assert not re.search(r":where\([^)]*\)\) " + re.escape(fixed) + r"\b[^{]*\{[^}]*backdrop-filter", CSS)
    # empty check rings drawn in --edge nearly vanished on light glass over a
    # bright photo (caught on Misty Road in Light); they use --faint instead
    assert re.search(r'\.chore-check,\s*:where\(:root\[data-look\]:not\(\[data-look="none"\]\) \.wrap\) '
                     r'\.todo-check \{ border-color: var\(--faint\); \}', CSS)
    # glass makes the top bar a stacking context that traps the gear popover:
    # the bar itself must sit above the glass cards or they cover the popover
    tb = re.search(r':where\(:root\[data-look\]:not\(\[data-look="none"\]\)\) \.topbar \{([^}]*)\}', CSS)
    z = tb and re.search(r"z-index:\s*(\d+)", tb.group(1))
    overlay = re.search(r"\.overlay \{[^}]*z-index:\s*(\d+)", CSS)
    assert z and "position: relative" in tb.group(1) and overlay, \
        "the glass top bar must be lifted (position + z-index) above the glass cards"
    assert 0 < int(z.group(1)) < int(overlay.group(1)), \
        "lifted above the cards, but still under the full-screen overlay"
    # the phone's top row is full: the glass bar's padding must shrink there,
    # or the whole phone page spills sideways (it did, by 31px)
    assert re.search(r'@media \(max-width: 1000px\) \{[^}]*\[data-look\]:not\(\[data-look="none"\]\) '
                     r'\.topbar \{ padding: 6px 6px 6px 10px;', CSS)


def test_season_art_files_exist_and_are_credited():
    """Every url("seasons/...") the stylesheet asks for ships in the repo (a
    missing file paints nothing), and every file in static/seasons/ has a
    CREDITS.md row with its source and licence."""
    seasons = STATIC / "seasons"
    for ref in set(re.findall(r'url\("seasons/([^"]+)"\)', CSS)):
        assert (seasons / ref).is_file(), f"styles.css references missing seasons/{ref}"
    credits = (seasons / "CREDITS.md").read_text()
    for f in seasons.iterdir():
        if f.name == "CREDITS.md":
            continue
        if f.name == "house" and f.is_dir():
            # a house's own looks (a private deploy overlay adds them)
            _check_house_folder(f)
            continue
        if f.name == "glass" and f.is_dir():
            # blurred copies of the credited photos (scripts/make-glass.py):
            # each must be a copy of a photo that ships, and the folder has a row
            assert "`glass/`" in credits, "seasons/glass/ is not in CREDITS.md"
            for g in f.iterdir():
                assert (seasons / g.name).is_file(), f"seasons/glass/{g.name} has no photo in seasons/"
            continue
        assert f"`{f.name}`" in credits, f"seasons/{f.name} is not in CREDITS.md"

AI_LOOKS = ["christmas-santa-moon", "christmas-north-pole", "christmas-morning", "christmas-stockings",
            "christmas-main-street", "christmas-gingerbread", "christmas-santas-sleigh", "christmas-ornament",
            "christmas-snow-globe", "christmas-toy-train", "christmas-lit-house", "christmas-cabin-eve",
            "christmas-santa-lantern", "christmas-reindeer", "christmas-workshop", "christmas-market"]


def test_generated_christmas_looks_are_credited_honestly_and_santa_moon_is_the_default():
    """The FLUX.2 looks (docs/seasonal-looks.md, section 5) say plainly
    that they are AI pictures: the tile credit, and a CREDITS.md row naming the
    model, its licence, the upscaler and the date. Santa Moon is the season's
    one default."""
    theme = (STATIC / "theme.js").read_text()
    credits = (STATIC / "seasons" / "CREDITS.md").read_text()
    for look in AI_LOOKS:
        assert look in _look_ids(), f"{look} is not registered in theme.js"
        entry = re.search(r'id: "%s"[^\n]*' % look, theme).group(0)
        assert "FLUX.2 (AI)" in entry, f"{look}'s tile credit must say it is AI made"
        row = next((ln for ln in credits.splitlines() if ln.startswith(f"| `{look}.webp`")), None)
        assert row, f"{look}.webp has no CREDITS.md row"
        for needle in ("FLUX.2 klein 4B", "Black Forest Labs", "Apache 2.0", "SeedVR2"):
            assert needle in row, f"{look}.webp's credit row must name {needle}"
        assert re.search(r"generated 2026-1[12]-\d\d", row), f"{look}.webp's credit row has no date"
    xmas = theme[theme.index('{ id: "christmas"'):theme.index('{ id: "thanksgiving"')]
    assert re.findall(r'id: "([^"]+)"[^\n]*default: true', xmas) == ["christmas-santa-moon"]


def test_the_badge_seal_ships_credited_cut_out_and_never_squeezes():
    """The seal is a picture with live text on it: it must exist, be credited,
    really be cut out (the first cut kept its black square and looked fine to
    every test), and sit in the card head without squeezing, with a 44px tap area."""
    from PIL import Image
    seal = STATIC / "badges" / "seal.webp"
    credits = (STATIC / "badges" / "CREDITS.md").read_text()
    for f in (STATIC / "badges").iterdir():
        assert f.name == "CREDITS.md" or f"`{f.name}`" in credits, f"{f.name} has no credit"
    assert "FLUX.2 klein 4B" in credits and "Apache 2.0" in credits
    im = Image.open(seal).convert("RGBA")
    assert im.size == (144, 144)
    assert im.getpixel((0, 0))[3] == 0 and im.getpixel((72, 72))[3] == 255
    assert re.search(r"(?m)^\.badge \{[^}]*flex: none;", CSS)
    assert re.search(r"(?m)^\.badge \{[^}]*height: 26px;[^}]*url\(\"badges/seal\.webp\"\)", CSS)
    assert ".badge::after { content: \"\"; position: absolute; inset: -12px -9px -6px; }" in CSS   # 26 + 12 + 6 = 44


def test_the_card_head_fits_a_long_name_and_a_full_streak():
    """"100 / 100" with a seal ran the week squares off a phone card: the
    squares shrink first, the name last, and the count never wraps."""
    assert re.search(r"(?m)^\.week-strip \{[^}]*flex: 0 1000 94px; min-width: 59px;", CSS)
    assert re.search(r"(?m)^\.ws-cell \{ flex: 0 1 10px; min-width: 5px;", CSS)
    assert re.search(r"(?m)^\.person-head \.person-name \{[^}]*min-width: 0;[^}]*text-overflow: ellipsis", CSS)
    assert ".person-head .chip-streak, .person-head .shields { flex: none; }" in CSS
    assert ".chip-wallet { white-space: nowrap; }" in CSS


@pytest.mark.parametrize("season, count", [("newyear", 9), ("winter", 11), ("valentine", 3), ("birthday", 6), ("spring", 9), ("easter", 4), ("summer", 10), ("july", 5),
                                           ("halloween", 11), ("thanksgiving", 6), ("fall", 3), ("christmas", 16)])
def test_made_looks_are_credited_as_ai_and_can_be_remade(season, count):
    """Every New Year's, winter, Valentine's, spring, Easter, summer, July and autumn look we made says it is AI made on its tile, has a CREDITS.md
    row naming the models and the date, and keeps its prompt and seed in
    art/recipes, so any of them can be made again."""
    theme = (STATIC / "theme.js").read_text()
    credits = (STATIC / "seasons" / "CREDITS.md").read_text()
    looks = [l for l in _look_ids() if l.startswith(f"{season}-")]
    if season in ("halloween", "thanksgiving", "fall", "christmas"):    # real photos and paintings too
        looks = [l for l in looks if "(AI)" in re.search(r'id: "%s"[^\n]*' % l, theme).group(0)]
    assert len(looks) == count
    for look in looks:
        assert "FLUX.2 (AI)" in re.search(r'id: "%s"[^\n]*' % look, theme).group(0)
        row = next((ln for ln in credits.splitlines() if ln.startswith(f"| `{look}.webp`")), "")
        for needle in ("FLUX.2 klein 4B", "Apache 2.0", "SeedVR2"):
            assert needle in row, f"{look}.webp's credit row must name {needle}"
        assert re.search(r"generated 20\d\d-\d\d-\d\d ", row), f"{look}.webp's credit row must say when"
    recipe = STATIC.parents[3] / "art" / "recipes" / f"{'summer' if season == 'july' else season}-looks.json"
    if not (STATIC.parents[3] / "art").is_dir():
        pytest.skip("no art/ here (a staged deploy tree)")
    import json
    pics = json.loads(recipe.read_text())["pictures"]
    pics = [p for p in pics if p["output"].startswith(f"{season}-")]   # summer and July share one
    assert sorted(p["output"] for p in pics) == sorted(looks)
    assert all(p["seed"] and p["prompt"] for p in pics)
    # a crop is part of the picture: the light points were placed after it
    assert all(0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1 for x0, y0, x1, y1 in (p["crop"] for p in pics if "crop" in p))


def test_a_retired_christmas_look_leaves_no_photo_behind():
    looks = set(_look_ids())
    photos = {f.stem for f in (STATIC / "seasons").glob("christmas-*.webp")}
    assert photos and photos == {l for l in looks if l.startswith("christmas-")}
    assert "christmas-fairy-lights" in looks, "retired once as dull, then missed and asked for by the family"
    theme = (STATIC / "theme.js").read_text()
    lights = theme[theme.index('id: "christmas-fairy-lights"'):].split("{ id:", 2)[0]
    assert 'credit: "Photo by Joanna Kosinska"' in lights and re.search(r"twinkle: \[(\[[\d., ]+\](, )?){16}\]", lights)
    credited = set(re.findall(r"^\| `(christmas-[a-z0-9-]+)\.webp`", (STATIC / "seasons" / "CREDITS.md").read_text(), re.M))
    assert credited == photos


def test_words_on_a_looks_accent_are_readable():
    pairs = []
    for look in _look_ids():
        mine = re.findall(r'\n:root\[data-look="%s"\][^{}]*\{\s*--accent:(#[0-9A-Fa-f]{6}); --accent-ink:(#[0-9A-Fa-f]{6});' % look, CSS)
        assert len(mine) == 2, f"{look} needs an accent for dark themes and one for light"
        pairs += mine
    for accent, ink in pairs:
        assert _contrast_ratio(accent, ink) >= 4.0, f"{ink} on {accent}"


def test_newyear_foil_stands_down_at_night_and_with_reduced_motion_and_thins_on_a_phone():
    start, stopped, hidden = _last_reduced_motion_selectors()
    for sel in (".sn-bit", ".sn-bit b"):
        assert sel in stopped, f"reduced motion does not stop {sel}"
    assert ':root[data-look]:not([data-look="none"]) body > .season .sn-foil' in hidden, \
        "reduced motion must hide the far foil: stopped, it hangs in a row along the top of the wall"
    assert ':root[data-look]:not([data-look="none"]) body.is-night > .season .sn-foil { display: none; }' in CSS
    hub = (STATIC / "hub.js").read_text()
    body = hub[hub.index("function seasonFoilHtml"):]
    for cls in ("back", "front"):
        n = int(re.search(cls + r": \{ seed: \d+, n: (\d+),", body).group(1))
        keep = int(re.search(r"\.sn-foil\.%s \.sn-bit:nth-child\(n\+(\d+)\)" % cls, CSS).group(1)) - 1
        assert 0.25 <= keep / n <= 0.45, (cls, keep, n)


def test_newyear_foil_and_lights_are_switched_on_and_painted():
    """The markup alone paints nothing: the foil and the photo's glows are
    display: none until a rule names the season, and each piece takes one of
    three colors the season block sets."""
    show = re.search(r"((?:[^{}]*\.sn-foil,?\s*)+)\{ display: block; \}", CSS).group(1)
    for sel in (':root[data-look^="newyear-"] body > .season-fx .sn-foil',
                ':root[data-look^="newyear-"] body > .season .sn-foil',
                '.look-swatch[data-look^="newyear-"] .sn-foil'):
        assert sel in show, f"nothing switches on {sel}"
    glows = re.search(r"([^{}]*)body > \.season-fx \.sn-lights \{ display: block; \}", CSS).group(1)
    assert '[data-look^="newyear-"]' in glows and '[data-look^="christmas-"]' in glows
    block = _block_after(':root[data-look^="newyear-"]')
    for tok in ("--sn-foil-1", "--sn-foil-2", "--sn-foil-3"):
        assert re.search(rf"{tok}\s*:", block), f"the newyear- block never sets {tok}"
        assert f"var({tok})" in (STATIC / "hub.js").read_text()


@pytest.mark.parametrize("prefix", ["christmas-", "newyear-", "halloween-", "summer-", "july-"])
def test_each_season_with_a_strand_of_lights_hangs_it(prefix):
    """The strand needs its art AND its prefix in every shared rule: the bulbs,
    their glow, the room below the bar, and the rules that hold it still."""
    own = re.search(r':root\[data-look\^="%s"\] \{ --sn-strand: url\("seasons/([^"]+)"\); --sn-strand-glow: url\("seasons/([^"]+)"\); \}' % prefix, CSS)
    assert own, f"{prefix} sets no strand art"
    shared = [m.group(1) for m in re.finditer(r":where\(:root:is\(((?:\[data-look\^=\"[a-z]+-\"\](?:, )?)+)\)\)(?: \.is-night)? \.topbar", CSS)
              if "halloween-" in m.group(1)]
    assert len(shared) >= 6
    assert all(f'[data-look^="{prefix}"]' in s for s in shared), f"a strand rule leaves out {prefix}"


def test_valentines_hearts_stay_far_still_when_asked_and_few_on_a_phone():
    """The hearts fall only in the photo layer, so none crosses a word. They go
    when the wall is dim or motion is off, and a phone gets fewer."""
    assert ':root[data-look^="valentine-"] body > .season .sn-hearts,' in CSS
    assert not re.search(r"\.season-fx[^{},]*\.sn-heart", CSS)
    _, stopped, hidden = _last_reduced_motion_selectors()
    far = ':root[data-look]:not([data-look="none"]) body > .season .sn-hearts'
    assert far in hidden and {".sn-heart", ".sn-heart b"} <= stopped
    assert ':root[data-look]:not([data-look="none"]) body.is-night > .season .sn-hearts { display: none; }' in CSS
    assert ".sn-hearts.back .sn-heart:nth-child(n+7) { display: none; }" in CSS
    for tile in (".sn-heart {", ".sn-heart b {"):
        assert f".look-swatch .sn-hearts.still {tile} animation: none;" in CSS
    glows = re.search(r"([^{}]*)body > \.season-fx \.sn-lights \{ display: block; \}", CSS).group(1)
    assert '[data-look^="valentine-"]' in glows


def test_a_birthdays_balloons_rise_far_behind_and_its_flags_hang_everywhere():
    """Balloons only in the photo layer, gone when the wall is dim or motion is
    off, fewer on a phone. The flags hang on the wall, a phone and the far view."""
    assert ':root[data-look^="birthday-"] body > .season .sn-balloons,' in CSS
    assert not re.search(r"\.season-fx[^{},]*\.sn-balloon", CSS)
    _, stopped, hidden = _last_reduced_motion_selectors()
    assert ':root[data-look]:not([data-look="none"]) body > .season .sn-balloons' in hidden
    assert {".sn-balloon", ".sn-balloon b"} <= stopped
    assert ':root[data-look]:not([data-look="none"]) body.is-night > .season .sn-balloons { display: none; }' in CSS
    assert ".sn-balloons.back .sn-balloon:nth-child(n+6) { display: none; }" in CSS
    rise = re.search(r"@keyframes sn-rise \{ from \{ transform: translate3d\(0, (\d+)vh, 0\); \} to \{ transform: translate3d\([^)]*\), (-\d+)vh", CSS)
    assert rise and int(rise.group(1)) > 100 and int(rise.group(2)) < 0, "they start below the screen and leave over the top"
    hang = re.search(r':where\(:root\[data-look\^="birthday-"\]\) \.topbar::after \{([^}]*)\}', CSS).group(1)
    assert "flag-garland.webp" in hang and "pointer-events: none" in hang and "animation" not in hang
    assert ':where(:root[data-look^="birthday-"]) .far .topbar::after {' in CSS
    assert '[data-look^="birthday-"] .topbar::after { height: 19px; background-size: 184px 19px; }' in CSS
    for art in ("flag-garland", "balloon-red", "balloon-yellow", "balloon-blue"):
        assert (STATIC / f"seasons/{art}.webp").stat().st_size < 60_000


def test_valentines_garland_hangs_on_the_wall_the_phone_and_the_far_view():
    hang = re.search(r':where\(:root\[data-look\^="valentine-"\]\) \.topbar::after \{([^}]*)\}', CSS).group(1)
    assert "heart-garland.webp" in hang and "pointer-events: none" in hang and "animation" not in hang
    # room below the bar, on the wall and (a stronger rule there) on a phone
    assert ':where(:root[data-look^="valentine-"]) .topbar { margin-bottom: 30px; }' in CSS
    phone = re.search(r'\[data-look\]:is\(([^()]*)\) \.topbar \{ margin-bottom: 22px; \}   /\* hearts', CSS).group(1)
    for season in ("valentine", "spring", "easter", "fall", "thanksgiving", "birthday"):
        assert f'[data-look^="{season}-"]' in phone
    assert ':where(:root[data-look^="valentine-"]) .far .topbar::after {' in CSS
    # on a phone one wall-size swag would stretch across the bar
    assert '[data-look^="valentine-"] .topbar::after { height: 27px; background-size: 166px 27px; }' in CSS
    for art in ("heart-garland", "paper-heart-red", "paper-heart-pink", "paper-heart-cream"):
        assert (STATIC / f"seasons/{art}.webp").stat().st_size < 60_000


def test_springs_petals_and_rain_stay_far_and_stop_when_asked():
    """Petals and rain fall only in the photo layer, never at night, never with
    motion off, and the petals never fall inside the Rain Window's room."""
    assert ':root[data-look^="spring-"]:not([data-look="spring-rain-window"]) body > .season .sn-petals,\n:root[data-look^="easter-"] body > .season .sn-petals,\n.look-swatch:is([data-look^="spring-"], [data-look^="easter-"]) .sn-petals { display: block; }' in CSS
    glows = re.search(r"([^{}]*)body > \.season-fx \.sn-lights \{ display: block; \}", CSS).group(1)
    assert '[data-look^="spring-"]' in glows, "Moonlit Blossom's lanterns"
    assert not re.search(r"\.season-fx[^{},]*\.sn-petal", CSS)
    _, stopped, hidden = _last_reduced_motion_selectors()
    assert ':root[data-look]:not([data-look="none"]) body > .season .sn-petals' in hidden
    assert {".sn-petal", ".sn-petal b"} <= stopped
    assert ':root[data-look]:not([data-look="none"]) body.is-night > .season .sn-petals { display: none; }' in CSS
    assert ".sn-petals.back .sn-petal:nth-child(n+9) { display: none; }" in CSS
    for tile in (".sn-petal {", ".sn-petal b {"):
        assert f".look-swatch .sn-petals.still {tile} animation: none;" in CSS
    # the rain outranks the rules that hide the snow, so it is named itself
    rain = ':root[data-look="spring-rain-window"]'
    shown = f'{rain} body:not(.is-night) > .season .sn-snow.pane[data-where="panes"]'
    assert f"{shown} {{ display: block; }}" in CSS and shown in hidden
    assert f"{rain} .sn-snow.pane .sn-flake" in stopped


def test_the_spring_blossom_by_the_name_stays_pink():
    """In a look's green or teal accent the five petals read as a clover."""
    assert re.search(r'\[data-look\^="spring-"\] \.look-mark \{ --mark: url\("seasons/blossom\.webp"\); --mark-tint: #dc6594; \}', CSS)
    assert len(re.findall(r"background: var\(--mark-tint, var\(--accent\)\);", CSS)) == 2, "both marks take the tint"


def test_easters_eggs_hang_everywhere_and_the_rabbit_takes_the_robins_place():
    hang = re.search(r':where\(:root\[data-look\^="easter-"\]\) \.topbar::after \{([^}]*)\}', CSS).group(1)
    assert "egg-garland.webp" in hang and "pointer-events: none" in hang and "animation" not in hang
    # as deep as Valentine's hearts, so the eggs end above the section titles
    assert "top: calc(100% - 5px); height: 34px;" in hang
    assert ':where(:root[data-look^="easter-"]) .topbar { margin-bottom: 30px; }' in CSS
    assert ':where(:root[data-look^="easter-"]) .far .topbar::after {' in CSS
    assert '[data-look^="easter-"] .topbar::after { height: 27px;' in CSS
    assert ':root[data-look^="easter-"] .wn-bird b { background: url("seasons/bunny.webp")' in CSS
    assert '.look-swatch[data-look^="easter-"] .look-mark { --mark: url("seasons/easter-egg.webp"); }' in CSS
    from PIL import Image
    for art in ("egg-garland", "bunny", "easter-egg"):
        f = STATIC / f"seasons/{art}.webp"
        assert f.stat().st_size < 60_000
        alpha = Image.open(f).convert("RGBA").getchannel("A")
        assert alpha.getextrema() == (0, 255), f"{art} still has its black box"
        assert alpha.getpixel((0, alpha.height - 1)) == 0, f"{art} still has its black box"
    ends = Image.open(STATIC / "seasons/egg-garland.webp").convert("RGBA").getchannel("A")
    tops = [next(y for y in range(ends.height) if ends.getpixel((x, y)) > 128) for x in (0, ends.width - 1)]
    assert abs(tops[0] - tops[1]) <= 6, "the cord steps where the string repeats"


def test_a_string_that_sags_is_leveled_or_refused():
    """art/finish_trim.py --level: straight in, straight out; a cord that stops short is an error, not a tilted picture."""
    import importlib.util
    import os
    # CI installs numpy, so there it must run; a deploy's own test run may not have it
    np = importlib.import_module("numpy") if os.environ.get("CI") else pytest.importorskip("numpy")
    from PIL import Image
    spec = importlib.util.spec_from_file_location("finish_trim", STATIC.parents[3] / "art/finish_trim.py")
    trim = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(trim)

    def cord(stop, swags=1):
        a = np.zeros((300, 1000, 3), np.uint8)
        for x in range(stop):
            u = (x * swags / 1000) % 1 * 2 - 1
            a[(y := int(80 + 60 * (1 - u * u))):y + 4, x] = 220
        return Image.fromarray(a)

    tops = (np.asarray(trim.level(cord(1000), 62)).max(axis=2) > 62).argmax(axis=0)
    assert tops.max() - tops.min() <= 2
    for bad in (cord(920), cord(1000, swags=2)):
        with pytest.raises(SystemExit):
            trim.level(bad, 62)

    # --trapped: black shut in between leaves and the cord is background; a dark leaf is not
    a = np.zeros((300, 1000, 3), np.uint8)
    a[100:200] = 200
    a[130:170, 480:520] = 0
    a[130:170, 700:740] = 40
    assert "a.level, a.trapped, a.specks)" in (STATIC.parents[3] / "art/finish_trim.py").read_text(), "the option reaches the cutter"
    for trapped, hole in ((True, 0), (False, 255)):
        alpha = trim.solid(Image.fromarray(a), 1000, strip=True, trapped=trapped).getchannel("A")
        row = alpha.height // 2
        assert abs(alpha.getpixel((500, row)) - hole) < 8 and alpha.getpixel((720, row)) > 247


def test_springs_branch_hangs_everywhere_and_the_robin_has_its_own_picture():
    hang = re.search(r':where\(:root\[data-look\^="spring-"\]\) \.topbar::after \{([^}]*)\}', CSS).group(1)
    assert "blossom-garland.webp" in hang and "pointer-events: none" in hang and "animation" not in hang
    assert ':where(:root[data-look^="spring-"]) .topbar { margin-bottom: 26px; }' in CSS
    assert ':where(:root[data-look^="spring-"]) .far .topbar::after {' in CSS
    assert re.search(r':root\[data-look\^="spring-"\] \.wn-bird b \{ background: url\("seasons/robin\.webp"\)', CSS)
    from PIL import Image
    for art in ("blossom-garland", "petal-1", "petal-2", "petal-3", "blossom", "robin"):
        f = STATIC / f"seasons/{art}.webp"
        assert f.stat().st_size < 60_000
        alpha = Image.open(f).convert("RGBA").getchannel("A")
        assert alpha.getextrema() == (0, 255) and alpha.getpixel((0, 0)) == 0, f"{art} still has its black box"


def test_the_tile_foil_holds_still():
    """The Settings tiles have a small live-blurred card: foil running under
    eight of them would redraw the blur on every frame."""
    assert ".look-swatch .sn-foil.still .sn-bit { animation: none; top: var(--y); }" in CSS
    assert ".look-swatch .sn-foil.still .sn-bit b { animation: none; }" in CSS


def test_season_scene_sits_behind_and_never_takes_a_tap():
    """The scene is a full-viewport fixed layer: it must be inert
    (pointer-events none), painted UNDER the page (z-index -1 with the body's
    own background stepping aside), and free of backdrop-filter (the iOS
    tap-through trap on fixed elements)."""
    m = re.search(r':root\[data-look\]:not\(\[data-look="none"\]\) body > \.season \{([^}]*)\}', CSS)
    assert m, "missing the wall scene rule"
    rule = m.group(1)
    for decl in ("position: fixed", "z-index: -1", "pointer-events: none"):
        assert decl in rule, f"scene rule must set {decl}"
    assert "backdrop-filter" not in rule
    assert re.search(r':root\[data-look\]:not\(\[data-look="none"\]\) body \{ background: transparent; \}', CSS), \
        "the body must step aside or its background hides the scene"
    hub = (STATIC / "hub.js").read_text()
    assert "insertAdjacentHTML('afterbegin', `<span class=\"season\" aria-hidden=\"true\">${seasonFxHtml('back')}" in hub, \
        "the photo (with the far layer) mounts FIRST in <body> (under everything, a direct child for the night dim)"
    # The leaves are their own layer, LAST in <body>, over the cards: behind
    # the glass they were nearly invisible. It must never take a tap, must stay
    # under the top bar (z 30) and every overlay (z 50+), and is not glass.
    assert "insertAdjacentHTML('beforeend', `<span class=\"season-fx\"" in hub
    fx = re.search(r'body > \.season-fx \{([^}]*)\}', CSS)
    assert fx, "missing the leaf layer rule"
    for decl in ("position: fixed", "pointer-events: none"):
        assert decl in fx.group(1), f"leaf layer must set {decl}"
    z = int(re.search(r"z-index:\s*(\d+)", fx.group(1)).group(1))
    top = int(re.search(r':where\(:root\[data-look\]:not\(\[data-look="none"\]\)\) \.topbar \{[^}]*z-index:\s*(\d+)', CSS).group(1))
    assert 0 < z < top, "leaves drift over the cards but under the top bar and its menu"
    assert "backdrop-filter" not in fx.group(1)


def test_season_motion_stops_for_reduced_motion_and_pauses_at_night():
    """The leaf rules are near the end of the file, so the reduced-motion
    override must come AFTER them or it loses the cascade at equal
    specificity (the main reduced-motion block is too early). Night pauses
    the leaves: nobody needs them falling in a dark kitchen."""
    last_anim = max(m.start() for m in re.finditer(r"animation(?:-name)?:\s*[^;]*\bsn-", CSS))
    blocks = [m for m in re.finditer(r"@media \(prefers-reduced-motion: reduce\) \{", CSS)]
    assert blocks and blocks[-1].start() > last_anim, \
        "a reduced-motion block must follow the last seasonal animation rule"
    tail = CSS[blocks[-1].start():]
    block = tail[:tail.index("\n}")]
    # every selector that STARTS an animation, at its own specificity or more
    for sel in (".sn-leaf.fall", ".sn-leaf b", "body > .season"):
        assert sel in block, f"reduced motion must stop {sel}"
    assert re.search(r"animation:\s*none", block), "the block must actually switch the animations off"
    assert re.search(r"\.sn-leaf\.fall \{ top: var\(--y\); \}", block), \
        "still leaves must rest at their own spots, not stack at the top"
    # the wall's leaves sit OVER the cards: resting still, they would cover the
    # same words forever, so reduced motion removes the wall's leaf layer
    assert re.search(r'body > \.season-fx \{ display: none; \}', block), \
        "reduced motion must hide the wall's leaf layer (still leaves hid text)"
    assert re.search(r"\.is-night \.sn-leaf[^{]*\{[^}]*animation-play-state:\s*paused", CSS)
    # never BLUR a leaf: a big blurred moving layer makes the wall's small GPU
    # re-blur it every frame. A small drop shadow (to lift a gold leaf off a
    # gold photo) is fine.
    assert not re.search(r"\.sn-leaf[^{]*\{[^}]*filter:[^;}]*\bblur\(", CSS)


def test_season_controls_are_wired_in_settings_and_config():
    index = (STATIC / "index.html").read_text()
    assert 'class="season-mark"' in index, "the wordmark's seasonal mark"
    for hook in ("data-season-set", "data-season-mode", "data-look-pick", "look-accent-note"):
        assert hook in SETTINGS, f"Settings > Look lost {hook}"
    config = (ROOT / "src" / "family_hub" / "config.py").read_text()
    assert re.search(r'"season":\s*\{"on", "off"\}', config), "config.py must accept theme.season"


def test_every_season_surface_is_hidden_by_default():
    """What every default install sees: no look, so no scene, no mark by the
    wordmark (else an accent-coloured square), no accent note. Each hidden rule
    pairs with the rule that shows it while a look paints."""
    show = ':root[data-look]:not([data-look="none"])'
    for cls in ("season", "season-fx", "season-mark", "look-accent-note"):
        assert re.search(rf"(?m)^\.{re.escape(cls)} \{{ display: none;", CSS), f".{cls} must default hidden"
    assert f"{show} body > .season {{" in CSS
    assert f"{show} .season-mark {{" in CSS
    assert f"{show} .look-accent-note {{ display: block; }}" in CSS


# ---- selector-exact guards (a review's mutation tests showed substring
# guards passing with the real rule weakened or deleted) ----

def _rules():
    """(selector_list, body, start) for every flat rule in styles.css."""
    out = []
    for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", CSS):
        sels = [s.strip() for s in re.sub(r"/\*.*?\*/", "", m.group(1), flags=re.S).split(",")]
        out.append(([s for s in sels if s], m.group(2), m.start()))
    return out


def _last_reduced_motion_selectors():
    start = [m.start() for m in re.finditer(r"@media \(prefers-reduced-motion: reduce\) \{", CSS)][-1]
    tail = CSS[start:]
    block = tail[tail.index("{") + 1:tail.index("\n}")]
    stopped, hidden = set(), set()
    for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", block):
        sels = {s.strip() for s in m.group(1).split(",")}
        if re.search(r"animation:\s*none", m.group(2)):
            stopped |= sels
        if re.search(r"display:\s*none", m.group(2)):
            hidden |= sels
    return start, stopped, hidden


def test_reduced_motion_stops_every_seasonal_animation_by_its_exact_selector():
    """Every rule that starts a seasonal animation must be matched, selector
    for selector, in the last reduced-motion block (the same selector later in
    the file always wins; a weaker look-alike does not). And the wall's near
    leaves are hidden there by the exact selector that shows them."""
    start, stopped, hidden = _last_reduced_motion_selectors()
    animated = [s for sels, body, pos in _rules() if pos < start
                and re.search(r"animation:\s*[^;]*\bsn-", body) for s in sels]
    assert animated, "found no seasonal animations to check"
    missing = [s for s in animated if s not in stopped]
    assert not missing, f"reduced motion does not stop: {missing}"
    show = ':root[data-look]:not([data-look="none"]) body > .season-fx'
    assert any(show in s for sels, body, _ in _rules() for s in sels), "the near-leaf show rule moved"
    assert show in hidden, "reduced motion must hide the near leaves with the SAME selector that shows them"


def test_night_hides_the_near_leaves_and_pauses_the_far_ones():
    """At night the dim makes .wrap its own stacking layer, so the near leaves
    (z 20) would paint over the top bar and the gear menu: they are hidden.
    The far leaves pause; both the fall and the sway must stop. Night glass
    goes solid on <body> (where hub.js puts is-night)."""
    assert re.search(r'(?m)^:root\[data-look\]:not\(\[data-look="none"\]\) body\.is-night > \.season-fx \{ display: none; \}', CSS)
    # every moving thing the far layer keeps at night must be named in a
    # paused rule. The selectors are collected rather than matched as one
    # exact line, so re-wrapping that declaration is not a false failure.
    paused = set()
    for sels, body, _ in _rules():
        if "animation-play-state: paused" in body:
            paused |= {sel.strip() for sel in sels}
    for sel in (".is-night .sn-leaf", ".is-night .sn-leaf b", ".is-night .sn-bat",
                ".is-night .sn-bat i", ".is-night .sn-bat b", ".is-night .sn-dangle i"):
        assert sel in paused, f"night must pause {sel}: a hidden animation still ticks"
    assert re.search(r"(?m)^\.is-night \{ --glass: color-mix\(in srgb, var\(--surface\) 9\d%", CSS)


def test_no_look_rule_anywhere_sets_a_theme_owned_token():
    """Not just the two palette blocks: ANY rule that names a look id must
    leave the theme's tokens alone, or it flattens the five themes."""
    for look in _look_ids():
        for sels, body, _ in _rules():
            if not any(f'data-look="{look}"' in s for s in sels):
                continue
            for tok in _THEME_OWNED:
                assert not re.search(rf"(?<![\w-]){re.escape(tok)}\s*:", body), \
                    f"a {look} rule ({sels[0]}) sets the theme-owned {tok}"


def test_leaves_fall_at_two_depths():
    """Both leaf layers are shown, the far set has its own six lanes (not the
    near leaves' paths), and the far set carries no shadow."""
    shown = {s for sels, body, _ in _rules() if "display: block" in body for s in sels}
    for sel in (':root[data-look^="fall-"] body > .season .sn-leaves',
                ':root[data-look^="fall-"] body > .season-fx .sn-leaves'):
        assert sel in shown, f"{sel} is never shown"
    near = dict(re.findall(r"(?m)^\.sn-leaf:nth-child\((\d)\) \{ --x: ([\d.]+%)", CSS))
    far = dict(re.findall(r"(?m)^\.sn-leaves\.back \.sn-leaf:nth-child\((\d)\) \{ --x: ([\d.]+%)", CSS))
    assert sorted(near) == sorted(far) == [str(i) for i in range(1, 7)], "six near and six far leaves"
    assert all(near[i] != far[i] for i in near), "far leaves need their own lanes, or the depth is lost"
    assert re.search(r"\.sn-leaves\.back \.sn-leaf\.fall \{ filter: none; \}", CSS)


def test_phone_top_row_and_leaf_layer_fit_the_phone():
    """The phone's top row only just fits: a two-digit hour overflowed it by
    8px. Each fix is pinned, scoped so a forced-Desktop TV keeps the wall
    layout; and the near leaves stop above the tab bar plus the iPhone
    home-indicator inset."""
    m = re.search(r"@media \(max-width: 1000px\) \{((?:[^{}]|\{[^{}]*\})*)\}", CSS[CSS.index("seasonal looks (fall)"):])
    assert m, "no phone block in the seasonal section"
    phone = m.group(1)
    scope = ':root:not([data-layout="desktop"])[data-look]:not([data-look="none"])'
    assert f"{scope} .season-mark {{ display: none; }}" in phone
    assert re.search(re.escape(f"{scope} .wordmark {{") + r"[^}]*min-width: 0;[^}]*text-overflow: ellipsis", phone)
    assert f"{scope} .topbar {{ padding: 6px 6px 6px 10px;" in phone
    assert re.search(r'body > \.season-fx \{ bottom: calc\(64px \+ env\(safe-area-inset-bottom, 0px\)\); \}', CSS)


def _png_size(path):
    """(width, height) from a PNG's IHDR, no image library needed."""
    data = path.read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n", f"{path.name} is not a PNG"
    assert data[12:16] == b"IHDR", f"{path.name}: no IHDR"
    return int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")


def test_halloween_sprite_sheets_match_the_frames_the_css_steps_through():
    """The bat's wingbeat and the spider's walk are real drawn frames in one
    row (see seasons/CREDITS.md). Each is a strip as wide as its frame count,
    sliding behind a one-frame window. Three numbers have to agree or the
    animation tears: the strip's width, the frame count in steps(), and the
    cells actually in the file — and the cell's shape must match the window
    it slides behind, or every frame is stretched.

    Two ways to step the frames, and where each belongs:
    - Over the cards (the near bats, the near geese) the strip slides behind
      the window with transform, so the compositor draws it: seven shadowed
      bats repainting every step all day is real work for the wall's i3.
    - Under frosted glass (the far bats and geese behind the cards, and the
      spiders, which pass under the frosted top bar) the MASK steps in a
      frame-sized box instead. A frosted layer re-blurs whatever moves under
      it, and on the wall and a laptop it sometimes blurred a sliding strip
      unclipped: the whole strip painted as a solid black bar across a card
      ("black flickering on the whole row", 2026-10-14)."""
    for sheet, window, frames in (("bat-flap.png", (1.0, 0.83), 15), ("spider-walk.png", (58.0, 76.0), 7)):
        w, h = _png_size(STATIC / "seasons" / sheet)
        assert w % frames == 0, f"{sheet} is {w}px wide, not a whole number of {frames} frames"
        cell = (w / frames) / h
        assert abs(cell - window[0] / window[1]) < 0.12, \
            f"{sheet}'s frames are {cell:.2f} wide per tall; its window is {window[0] / window[1]:.2f}, so frames stretch"
    # over the cards: a 15-frame strip slid by transform, steps agree
    bat = re.search(r"(?m)^\.sn-bat b::before \{([^}]*)\}", CSS).group(1)
    assert "width: 1500%" in bat and "steps(15, jump-none)" in bat
    assert "transform: translate3d(-93.3333%" in re.search(r"@keyframes sn-bat-flap \{[^\n]*\}", CSS).group(0)
    # under glass: no strip wider than its box, the mask steps instead
    for sel, size, kf, n in (
        (r"\.sn-haunt\.back \.sn-bat b::before", "1500% 100%", "sn-bat-flap-mask", 15),
        (r"\.sn-flock\.back \.sn-goose b::before", "1200% 100%", "sn-goose-flap-mask", 12),
        (r"\.sn-crawl b::before, \.sn-dangle b::before", "700% 100%", "sn-walk", 7),
    ):
        body = re.search(rf"(?m)^{sel} \{{([^}}]*)\}}", CSS)
        assert body, f"no rule for {sel}"
        assert "width: 100%" in body.group(1), f"{sel}: under glass the box is one frame wide, never a strip"
        assert size in body.group(1), f"{sel}: the mask holds all {n} frames ({size})"
        keys = re.search(rf"@keyframes {kf} \{{([^\n]*)\}}", CSS)
        assert keys and "mask-position: 100% 0" in keys.group(1) and "transform" not in keys.group(1), \
            f"{kf} must step the mask, not slide a strip"
    assert "animation-name: sn-bat-flap-mask" in CSS and "animation-name: sn-goose-flap-mask" in CSS
    walk = re.search(r"\.sn-crawl\.walking b::before, \.sn-dangle\.walking b::before \{([^}]*)\}", CSS).group(1)
    assert "steps(7, jump-none)" in walk, "seven poses, first to last, each held equally"


def test_halloween_creatures_are_sized_off_one_scale_so_a_phone_can_shrink_them():
    """Wall-sized bats, spiders and webs swamped a 390px phone (one web
    covered the whole first card). Every creature is sized through --sn-k, and
    the phone block sets it below 1, scoped so a forced-Desktop TV keeps the
    wall's sizes."""
    # each creature's OWN rule (anchored at a line start): an unanchored
    # search took the first rule that merely ended in ".sn-bat {"
    for sel in (r"(?m)^\.sn-bat \{", r"(?m)^\.sn-crawl \{", r"(?m)^\.sn-dangle \{", r"(?m)^\.sn-web \{"):
        m = re.search(sel + r"([^}]*)\}", CSS)
        assert m and "var(--sn-k, 1)" in m.group(1), f"{sel} must size itself through --sn-k"
    phone = re.search(r'@media \(max-width: 1000px\) \{[^{}]*:root:not\(\[data-layout="desktop"\]\)'
                      r'\[data-look\^="halloween-"\] \{ --sn-k: (0?\.\d+); \}', CSS)
    assert phone, "the phone block must shrink the creatures with --sn-k"
    assert 0 < float(phone.group(1)) < 1


def test_the_crawling_spider_is_parked_until_hub_js_walks_it():
    """hub.js walks the crawler (CSS could not keep its legs in step with its
    body). Two things must hold whatever hub.js does: it starts off-screen, so
    a browser without element.animate never shows a spider frozen in the
    corner, and its legs only cycle while it carries the .walking class."""
    m = re.search(r"\.sn-crawl \{([^}]*)\}", CSS)
    assert m and re.search(r"transform: translate3d\(-\d+px, -\d+px, 0\)", m.group(1)), \
        "the crawler must be parked off-screen by default"
    legs = re.search(r"\.sn-crawl\.walking b::before, \.sn-dangle\.walking b::before \{([^}]*)\}", CSS)
    assert legs and "animation: sn-walk" in legs.group(1), \
        "the walk cycle must hang off .walking, or the legs walk on the spot"
    hub = (STATIC / "hub.js").read_text()
    for fn in ("function spiderWalk()", "function spiderDrop()"):
        assert fn in hub, f"hub.js must define {fn}"
    assert "spiderWalk();" in hub and "spiderDrop();" in hub, "both spiders must be started"
    # they must stand down when the layer is hidden: no look, night, reduced
    # motion, or a background tab
    motion = hub[hub.index("function snMotion("):hub.index("async function spiderWalk()")]
    assert "typeof el.animate !== 'function'" in motion, "must bail without the Web Animations API"
    # what "should it be moving?" means, not how deep the markup happens to
    # be: an earlier version walked two fixed levels up the tree and read
    # display there, which silently inverted the moment the markup gained a
    # level (a spider would then walk over a night-dimmed wall)
    assert "document.hidden" in motion, "a background tab must stand them down"
    assert 'getAttribute(\'data-look\')' in motion, "no look painted must stand them down"
    assert "checkVisibility" in motion, "visibility must be asked of the element, not inferred from nesting"
    # one move must never leave a spider frozen with its legs cycling: the
    # animation is raced against a deadline and the legs stop in a finally
    go = motion[motion.index("async go("):]
    assert "try {" in go and "finally {" in go, "a move must clean up after itself whatever happens"
    assert "Promise.race" in go, "a timeline that stops advancing must not hang the loop for good"
    walk = hub[hub.index("async function spiderWalk()"):hub.index("async function spiderDrop()")]
    assert walk.count("m.still();") >= 1 and "finally {" in walk, \
        "the legs stop in a finally, or a failed move leaves them cycling under a still body"


def test_the_creature_layer_belongs_to_halloween_alone():
    """The webs, bats and spiders show for a halloween-* look and for nothing
    else. The layer that carries them is now shown for EVERY season (the
    leaves' old fall-only rule was widened), so this prefix is the only thing
    keeping bats off the fall photos."""
    shown = {s for sels, body, _ in _rules() if "display: block" in body for s in sels}
    for sel in (':root[data-look^="halloween-"] body > .season .sn-haunt',
                ':root[data-look^="halloween-"] body > .season-fx .sn-haunt',
                '.look-swatch[data-look^="halloween-"] .sn-haunt'):
        assert sel in shown, f"{sel} is never shown"
    for sels, body, _ in _rules():
        if "display: block" not in body:
            continue
        for sel in sels:
            if ".sn-haunt" in sel:
                assert 'halloween-' in sel, f"{sel} would show the creatures outside Halloween"


def test_the_back_layer_order_matches_the_rules_that_place_it():
    """The far layer is addressed by position: webs first, then bats. hub.js
    emits them in that order and styles.css numbers them to match; swapping
    either leaves the webs with no size and the bats with no lane."""
    hub = (STATIC / "hub.js").read_text()
    back = hub[hub.index("if (depth === 'back')"):hub.index("return '<span class=\"sn-haunt front\">")]
    order = re.findall(r"sn-web|bat \+ bat|\bbat\b", back)
    assert back.count('class="sn-web"') == 2, "two webs open the back layer"
    assert back.index('class="sn-web"') < back.index("bat"), "the webs come first, as the rules assume"
    webs = {int(m) for m in re.findall(r"\.sn-web:nth-child\((\d)\)", CSS)}
    bats = {int(m) for m in re.findall(r"\.sn-haunt\.back \.sn-bat:nth-child\((\d)\)", CSS)}
    assert webs == {1, 2}, f"the webs are children 1 and 2, not {sorted(webs)}"
    assert bats == {3, 4, 5}, f"the far bats follow the webs, not {sorted(bats)}"
    assert back.count(" + bat") == 3, "three far bats, one per rule"
    assert order  # the markup was read, not an empty slice


def test_every_creature_token_a_season_declares_is_actually_used():
    """A token declared and never referenced paints nothing: a typo in the
    reference (var(--sn-bat-nope)) leaves the bats invisible and every other
    guard still green."""
    for prefix, (_, tokens) in _SEASON_SHAPE_TOKENS.items():
        for tok in tokens:
            assert re.search(rf"var\({re.escape(tok)}[,)]", CSS), \
                f"{tok} is declared for {prefix} but nothing paints with it"


def test_the_dangling_spider_hangs_from_a_visible_thread():
    """The thread is the whole illusion: a hairline in the web colour running
    from the spider up past the top of the screen, INSIDE the box that sways,
    so thread and spider lean together (they did not, at first)."""
    thread = re.search(r"\.sn-dangle i::before \{([^}]*)\}", CSS)
    assert thread, "the dangling spider has no thread"
    body = thread.group(1)
    assert "width: 1px" in body, "the thread is a hairline"
    assert "height: 100vh" in body, "it must reach past the top of the screen at any drop"
    assert "var(--sn-web)" in body, "it is drawn in the look's own web colour"
    sway = re.search(r"\.sn-dangle\.visiting i \{([^}]*)\}", CSS)
    assert sway and "sn-dangle-sway" in sway.group(1), \
        "the sway belongs to the box that holds BOTH the thread and the spider"
    # hub.js keeps the thread this far from a camera; a wider swing needs more
    ends = re.search(r"@keyframes sn-dangle-sway \{ from \{ transform: rotate\((-?[\d.]+)deg\); \} to \{ transform: rotate\((-?[\d.]+)deg\)", CSS)
    pivot = re.search(r"\.sn-dangle i \{[^}]*transform-origin: 50% -(\d+)vh", CSS)
    room = re.search(r"sway = h \* ([\d.]+)", HUB)
    assert ends and pivot and room
    swing = math.sin(math.radians(max(abs(float(a)) for a in ends.groups()))) * (int(pivot.group(1)) / 100 + 0.05)
    assert swing <= float(room.group(1)), "the thread swings further than hub.js leaves room for"


def test_reduced_motion_takes_the_far_bats_but_keeps_the_webs():
    """Still bats read as dropped at the left edge, so they go. The webs
    never moved, so they stay: a Halloween look with no webs at all is not
    what reduced motion is for."""
    _, _, hidden = _last_reduced_motion_selectors()
    assert ':root[data-look]:not([data-look="none"]) body > .season .sn-bat' in hidden, \
        "reduced motion must hide the far bats"
    assert not any(".sn-web" in sel for sel in hidden), \
        "the webs do not move; reduced motion must keep them"


def test_the_preview_tile_paints_halloween_and_holds_still():
    """A Settings tile is a live preview at 128px. It needs the season's own
    creature colours, everything still, and its own sizes — and no wall rule
    may reach inside it (the phone's web offsets did, and pushed both webs
    off the tile)."""
    swatch = _block_after('.look-swatch[data-look^="halloween-"]')
    for tok in _SEASON_SHAPE_TOKENS["halloween-"][1]:
        assert re.search(rf"{re.escape(tok)}\s*:", swatch), f"a preview tile never sets {tok}"
    still = re.search(r"\.look-swatch \.sn-bat \{([^}]*)\}", CSS)
    assert still and "animation: none" in still.group(1), "preview bats must hold still in the tile"
    assert re.search(r"\.look-swatch \{[^}]*--sn-k: 1;", CSS), \
        "a tile keeps wall scale: --sn-k is the phone's shrink for the wall, not for a 128px tile"
    # every rule that places a web is either the tile's own or scoped to the
    # wall layer, so the two can never fight
    for sels, body, _ in _rules():
        if not re.search(r"(left|right|top|bottom):", body):
            continue
        for sel in sels:
            if ".sn-web" not in sel:
                continue
            assert ".look-swatch" in sel or "body > .season" in sel, \
                f"{sel} places a web without saying whether it means the wall or a tile"


def test_night_takes_the_far_bats():
    """Paused at night, a third of the far bats stopped mid-sky with their
    wingbeat (on b::before, which the pause never reached) still going: a
    bat hanging in the air flapping on the spot. They go at night."""
    assert re.search(r'(?m)^:root\[data-look\]:not\(\[data-look="none"\]\) body\.is-night > \.season \.sn-bat \{ display: none; \}', CSS)


def test_leaves_rock_and_drift_as_they_fall():
    """A leaf falling in a dead-straight lane, flat to the glass, read as a
    shape on a conveyor. Each one drifts sideways on its own --drift and
    rocks in 3D on the `rotate` property (so it stacks with the sway's
    transform instead of replacing it), and the rock stays short of edge-on
    so a leaf never blinks out."""
    fall = re.search(r"@keyframes sn-fall \{[^\n]*\}", CSS).group(0)
    assert "var(--drift" in fall, "the fall must carry the leaf's sideways drift"
    rock = re.search(r"@keyframes sn-rock \{([^\n]*)\}", CSS)
    assert rock and "rotate:" in rock.group(1) and "transform" not in rock.group(1), \
        "the rock must animate `rotate`, or it would replace the sway"
    for deg in re.findall(r"(-?\d+)deg", rock.group(1)):
        assert abs(int(deg)) < 80, "a rock near 90deg turns the leaf edge-on and it vanishes"
    anim = re.search(r"\.sn-leaf\.fall b \{ animation:([^}]*)\}", CSS).group(1)
    assert "sn-sway" in anim and "sn-rock" in anim
    drifts = re.findall(r"(?m)^\.(?:sn-leaves\.back \.)?sn-leaf:nth-child\(\d\) \{[^}]*--drift: (-?\d+)px", CSS)
    assert len(drifts) == 12 and len(set(drifts)) > 6, "every leaf gets its own drift"


def test_the_dangling_spider_hangs_head_down():
    """A spider on silk hangs from the tip of its abdomen, head down. The
    drawing faces up, so the dangler turns over, and the thread ends near
    the top of its box, where the abdomen now is (not in its middle)."""
    assert re.search(r"(?m)^\.sn-dangle b \{ transform: rotate\(180deg\); \}", CSS)
    thread = re.search(r"\.sn-dangle i::before \{([^}]*)\}", CSS).group(1)
    assert int(re.search(r"bottom: (\d+)%", thread).group(1)) >= 80


def test_no_wingbeat_steps_faster_than_the_screen_draws():
    """A bat once stepped its 15 drawn frames in 0.19s: 79 frames a second,
    faster than the screen draws, so frames dropped and the wingbeat
    stuttered. Every bat's --flap keeps the strip at or under 60 a second."""
    frames = int(re.search(r"animation: sn-bat-flap [^;]*steps\((\d+)", CSS).group(1))
    flaps = re.findall(r"--flap: (\d*\.?\d+)s", CSS)
    assert flaps, "no bat sets its wingbeat"
    for v in flaps:
        assert frames / float(v) <= 60, f"--flap {v}s steps the wingbeat faster than the screen draws"


def test_the_leaf_rock_has_depth():
    """Without perspective on the leaf, the 3D rock flattens into a plain
    squash and the leaf stops reading as tipping in the air."""
    leaf = re.search(r"(?m)^\.sn-leaf \{([^}]*)\}", CSS)
    assert leaf and "perspective:" in leaf.group(1)
def test_todo_done_grace_matches_the_server_window():
    # The wall schedules its own refresh for the moment a checked item is
    # archived; if the two numbers drift, the row either vanishes early (the
    # server still returns it) or lingers for a whole extra poll.
    import re
    from family_hub import todos
    m = re.search(r"const TODO_DONE_GRACE_MS = (\d+) \* 60000;", ALL_JS)
    assert m, "TODO_DONE_GRACE_MS not found in hub.js"
    assert int(m.group(1)) == todos.DONE_GRACE_MIN


def test_laundry_waiting_load_lies_still():
    # the wet load in a waiting washer must not slosh: both longhands, same
    # trap as the done rule (.ln-washer .ln-heap re-sets animation-name)
    assert re.search(r"\.ln-ph-waiting \.ln-heap\s*\{[^}]*animation:\s*none;[^}]*"
                     r"animation-play-state:\s*paused", CSS) or re.search(
        r"\.ln-ph-done \.ln-heap, \.ln-ph-waiting \.ln-heap\s*\{\s*animation:\s*none;"
        r"\s*animation-play-state:\s*paused", CSS), \
        "the waiting heap must be stilled like the done heap"
    for rule in (r"\.ln-ph-waiting \.ln-arc\s*\{[^}]*var\(--warn\)",
                 r"\.ln-ph-waiting \.ln-big\s*\{[^}]*var\(--warn-text\)"):
        assert re.search(rule, CSS), rule


def test_overlays_and_modals_are_announced_as_modal_dialogs():
    """Screen readers and keyboard users need to know a full-screen overlay or
    a modal took over the page. Each layer is a dialog (the delete confirm an
    alertdialog), marked modal, named, and focusable as a fallback target when
    it has no button of its own to land focus on."""
    index = (STATIC / "index.html").read_text()
    for el_id, role in (("overlay", "dialog"), ("ev-modal", "dialog"),
                        ("chore-modal", "dialog"), ("confirm-modal", "alertdialog"),
                        ("streak-moment", "dialog"), ("year-review", "dialog")):
        m = re.search(r'<div [^>]*id="%s"[^>]*>' % el_id, index)
        assert m, f"#{el_id} missing from index.html"
        tag = m.group(0)
        assert f'role="{role}"' in tag, f"#{el_id} must be role={role}"
        assert 'aria-modal="true"' in tag, f"#{el_id} must be aria-modal"
        assert "aria-label=" in tag or "aria-labelledby=" in tag, f"#{el_id} needs a name"
        assert 'tabindex="-1"' in tag, f"#{el_id} needs tabindex=-1 as a focus fallback"


def test_long_titles_wrap_instead_of_overflowing():
    """review 2026-09-22: a very long single word (a pasted URL) ran past the
    edge of agenda and chore rows. Flex children need min-width: 0 to shrink
    below their longest word, and overflow-wrap: anywhere to break it."""
    for sel in (".cal-title", ".chore-title", ".padmin-name"):
        rule = re.search(r"(?m)^" + re.escape(sel) + r"\s*\{([^}]*)\}", CSS)
        assert rule, sel
        assert "min-width: 0" in rule.group(1) and "overflow-wrap: anywhere" in rule.group(1), sel
    ev = re.search(r"(?m)^\.ev-title\s*\{([^}]*)\}", CSS)
    assert ev and "overflow-wrap: anywhere" in ev.group(1)



def test_camera_probe_never_builds_a_selector_from_a_config_src():
    """cam.src comes from config. Interpolated raw into a querySelector
    string, a src with a quote or backslash in it breaks (or changes) the
    selector. probeOneCamera matches tiles on dataset.cam instead."""
    assert not re.search(r"querySelector(All)?\(`[^`]*\$\{cam\.src\}", HUB), \
        "match camera tiles on dataset.cam, never a selector built from cam.src"


def test_every_css_custom_property_is_read_somewhere():
    """Dead tokens rot: --p1 was defined in six theme blocks and never read.
    Every custom property styles.css defines must be read by a var() in the
    static files, or named as a string in JS (setProperty/getPropertyValue)."""
    src = CSS + ALL_JS + ALL_HTML
    defined = set(re.findall(r"(--[\w-]+)\s*:", CSS))
    unused = sorted(d for d in defined
                    if not re.search(r"var\(\s*" + re.escape(d) + r"(?![\w-])", src)
                    and f"'{d}'" not in ALL_JS and f'"{d}"' not in ALL_JS)
    assert not unused, f"custom properties defined but never read: {unused}"


def test_no_dead_micro_class():
    """.micro was styled but no markup used it."""
    assert not re.search(r"(?m)^\.micro\s*\{", CSS)


def test_thanksgiving_geese_beat_real_wings_and_go_when_they_should():
    """The skein's wingbeat is twelve drawn frames (Muybridge, 1887), so the
    three numbers that must agree do: steps(12), a 1200% strip, and a slide
    that stops on the last cell. The V shows only for thanksgiving-* looks,
    is sized through --sn-k, goes at night (behind the glass) and holds
    still for reduced motion."""
    import struct
    head = (STATIC / "seasons" / "bird-flap.png").read_bytes()[:24]
    assert head[:8] == b"\x89PNG\r\n\x1a\n"
    assert struct.unpack(">II", head[16:24]) == (12 * 181, 150), "twelve 181x150 cells, the bat's cell shape"
    strip = re.search(r"\.sn-goose b::before \{([^}]*)\}", CSS).group(1)
    assert "width: 1200%" in strip and "steps(12, jump-none)" in strip
    assert 'url("seasons/bird-flap.png")' in strip and "var(--sn-goose)" in strip
    assert "translate3d(-91.6667%, 0, 0)" in re.search(r"@keyframes sn-goose-flap \{[^\n]*\}", CSS).group(0)
    for sel in (r"(?m)^\.sn-flock \{", r"(?m)^\.sn-goose \{"):
        m = re.search(sel + r"([^}]*)\}", CSS)
        assert m and "var(--sn-k, 1)" in m.group(1), f"{sel} must size itself through --sn-k"
    # on the screen only the skein behind the cards flies: the near one crossed
    # the calendar and read as bugs on the words
    assert not re.search(r"body > \.season-fx \.sn-flock", CSS), "nothing shows the near skein on the screen"
    assert ':root[data-look^="thanksgiving-"] body > .season .sn-flock { --y: 86%; --flock-k: 1; }' in CSS
    assert re.search(r'(?m)^\.sn-flock \{ display: none;', CSS), "hidden unless a Thanksgiving look shows it"
    assert re.search(r'(?m)^:root\[data-look\]:not\(\[data-look="none"\]\) body\.is-night > \.season \.sn-flock \{ display: none; \}', CSS)
    _, _, hidden = _last_reduced_motion_selectors()
    assert ':root[data-look]:not([data-look="none"]) body > .season .sn-flock' in hidden
    assert '  :root:not([data-layout="desktop"])[data-look^="thanksgiving-"] { --sn-k: .5; }' in CSS, \
        "the phone block shrinks the geese like the bats"
    assert "seasonFlockHtml(depth)" in HUB, "both layers carry the skein"


def test_the_preview_tile_shows_the_skein_holding_still():
    """A Settings tile previews the Thanksgiving skein, still: the crossing
    and the wingbeat both stop inside a tile, and the V keeps its seven
    placed birds."""
    assert '.look-swatch[data-look^="thanksgiving-"] .sn-flock' in CSS
    tile = re.search(r"(?m)^\.look-swatch \.sn-flock \{([^}]*)\}", CSS)
    assert tile and "animation: none" in tile.group(1)
    wings = re.search(r"(?m)^\.look-swatch \.sn-goose b::before \{([^}]*)\}", CSS)
    assert wings and "animation: none" in wings.group(1)
    # the tile's birds are frame-sized boxes (.sn-flock.back): a pose is a
    # mask position; a leftover strip translate shifted and clipped the bird
    assert "transform: none" in wings.group(1) and "mask-position: 36.3636% 0" in wings.group(1)
    placed = set(re.findall(r"(?m)^\.sn-goose:nth-child\((\d+)\)", CSS))
    assert placed == {str(i) for i in range(1, 8)}, f"birds 1 to 7 each have a place in the V, not {sorted(placed)}"


def test_the_flock_is_never_sized_with_scale():
    """`scale` applies after the crossing's translate, so a far skein drawn at
    scale .5 only got halfway across and hung there for the rest of its cycle.
    Every flock size goes through --flock-k (and the phone's --sn-k)."""
    for sels, body, _ in _rules():
        if any(".sn-flock" in sel or ".sn-goose" in sel for sel in sels):
            assert not re.search(r"(?<![\w-])scale\s*:", body), f"{sels} sizes the flock with scale"
    assert "--flock-k: .5" in CSS, "the far skein is half size through --flock-k"


def test_the_skein_starts_fully_off_screen_at_any_size():
    """A fixed -18vw start put a phone's half-size V inside the screen, so
    birds popped into view. The start is the flock's own width off the left."""
    cross = re.search(r"@keyframes sn-flock-cross \{\s*0% \{ transform: translate3d\(([^,]+),", CSS)
    assert cross and "-110%" in cross.group(1), "start the crossing a flock-width off screen"


def _vp8_size(data):
    """Width and height of a lossy WebP, read from its VP8 key frame header."""
    frame = data[data.index(b"VP8 ") + 8:]
    assert frame[3:6] == b"\x9d\x01\x2a", "unexpected VP8 header"
    return int.from_bytes(frame[6:8], "little") & 0x3FFF, int.from_bytes(frame[8:10], "little") & 0x3FFF


@pytest.mark.parametrize("look", _look_ids())
def test_every_look_ships_a_still_glass_copy(look):
    """On wide screens the glass paints a ready-blurred copy of the look's
    photo instead of blurring live (see the next test). Each look names its
    copy, and the copy ships: small (640px), metadata-free like the photo,
    and the same shape as the photo so cover sizing lines it up with the
    photo layer around the cards. scripts/make-glass.py writes it."""
    body = _block_after(f':root[data-look="{look}"][data-theme][data-accent]')
    assert f'--sn-glass:url("seasons/glass/{look}.webp")' in body, f"{look} never sets --sn-glass"
    glass = STATIC / "seasons" / "glass" / f"{look}.webp"
    assert glass.is_file(), f"missing seasons/glass/{look}.webp; run scripts/make-glass.py {look}"
    data = glass.read_bytes()
    assert len(data) < 200 * 1024, f"{glass.name} is {len(data) // 1024} KB; the copy is meant to be tiny"
    assert not {b"EXIF", b"XMP "} & set(_webp_chunks(data)), f"glass/{glass.name} carries metadata"
    gw, gh = _vp8_size(data)
    pw, ph = _vp8_size((STATIC / "seasons" / f"{look}.webp").read_bytes())
    assert gw == 640, f"glass/{glass.name} is {gw}px wide; make-glass.py writes 640"
    assert abs(gh / gw - ph / pw) < 0.005, f"glass/{glass.name} is not the photo's shape, so it would not line up"


def test_wide_screens_use_still_glass_not_a_live_blur():
    """The live blur (backdrop-filter) re-blurred every frame a far bat moved
    under a card, and on the wall's Firefox and a laptop that sometimes drew
    a row of a card as a blinking dark band ("still glitching", 2026-10-14).
    On wide screens (and a phone forced to Desktop) every glass surface turns
    the live blur off and shows its glass pane, whose fixed ::before paints
    the still copy at the photo layer's focal point and cover size, under the
    haze, wash and tint. Not on iOS (fixed layers there are a separate trap)
    and not at night (the dim filter would re-anchor the fixed copy; night
    glass is solid)."""
    sup = CSS.index("@supports not (-webkit-touch-callout: none) {")
    block = CSS[sup:CSS.index("\n}\n", sup)]
    assert "@media (min-width: 1001px) {" in block
    off = (r"\{\s*-webkit-backdrop-filter: none; backdrop-filter: none;\s*"
           r"background: transparent;\s*position: relative; isolation: isolate;\s*\}")
    rules = re.findall(r"([^{}]+)" + off, block)
    assert len(rules) == 2, "one rule for wide screens, one for the forced Desktop layout"
    for sel in rules:
        for target in (".card", ".expand", ".shead h2", ".topbar"):
            assert target in sel, f"{target} still blurs live on wide screens"
    assert 'data-layout="desktop"' in rules[1]
    shown = re.findall(r"\.glass-pane \{ display: block; \}", block)
    assert len(shown) == 2, "the panes show on wide screens and the forced Desktop layout"
    pane = re.search(r"\.glass-pane::before \{\s*content: \"\"; position: fixed; inset: 0; pointer-events: none;\s*"
                     r"background: linear-gradient\(var\(--glass\), var\(--glass\)\), var\(--sn-wash\), "
                     r"linear-gradient\(var\(--sn-cap\), var\(--sn-cap\)\),\s*var\(--sn-haze[^;]*"
                     r"var\(--sn-glass\) var\(--sn-pos\) / cover no-repeat, var\(--ground\);\s*(?:/\*.*?\*/\s*)?"
                     r"background-blend-mode: normal, normal, var\(--sn-cap-mode\), normal,", CSS, re.S)
    assert pane, "the pane paints the still copy, fixed to the viewport"
    assert re.search(r"\.glass-pane \{\s*display: none; position: absolute; inset: 0; z-index: -1;\s*"
                     r"pointer-events: none; border-radius: inherit;\s*clip-path: inset\(0 round var\(--pane-r", CSS), \
        "the pane is hidden by default, never takes a tap, and clips the fixed copy to its surface"
    night = re.search(r':where\(:root\[data-look\]:not\(\[data-look="none"\]\) \.is-night \.wrap\) '
                      r':is\(\.card, \.expand, \.shead h2\),\s*:where\(:root\[data-look\]:not\(\[data-look="none"\]\) '
                      r'\.is-night\) \.topbar \{\s*background: var\(--card-bg, linear-gradient\(var\(--glass\), var\(--glass\)\), '
                      r'var\(--ground\)\);\s*\}', CSS)
    assert night and night.start() > sup, "at night the glass must drop the fixed copy, after the wide rules"
    assert ".is-night .glass-pane { display: none !important; }" in CSS
    assert ".look-swatch" not in block, "the Settings tiles paint their own photo; keep them out of still glass"
    # the tiles keep a small live blur, so nothing under it may animate
    assert re.search(r"\.look-swatch \.sn-bat b::before \{ animation: none; \}", CSS)


def test_no_fixed_backgrounds_they_repaint_on_every_scroll_frame():
    """background-attachment: fixed is repainted on every scroll frame. On
    the glass it cost the wall 51 ms a frame scrolling the main page with
    Halloween on (about 20 fps; owner: "lag when scrolling on the main page",
    2026-10-18). A fixed layer clipped to its surface (the glass pane)
    scrolls on the compositor instead: 17 ms. Keep it out of the CSS."""
    assert "background-attachment: fixed" not in CSS
    assert "background-attachment:fixed" not in CSS.replace(" ", "")


def test_no_first_child_rules_inside_glass_surfaces():
    """Every glass surface's FIRST child is its pane (an <i>), so a
    :first-child rule on a card's own children never matches again: the
    To-Do card's first group lost its top padding and the card grew 4px.
    Use :first-of-type (the pane is the only <i>). The ones left are in
    Settings, which has no glass."""
    rules = re.findall(r"([^{}]*:first-child[^{}]*)\{", CSS)
    assert [r.strip() for r in rules if ".st-" not in r] == [], rules


def test_every_glass_surface_gets_its_pane():
    """hub.js gives every glass surface a pane at boot and again whenever a
    render replaces it (cards are rebuilt with innerHTML all the time), with
    the same surface list the CSS styles."""
    assert "const GLASS_COLUMNS = '.hub-grid > :is(.people-col, .cal, .todo-slot, .tiles, .panels)';" in HUB
    assert "const GLASS_SURFACES = '.wrap .card, .wrap .expand, .wrap .shead, .wrap .shead h2, .topbar, .look-page .card, .look-page .page-glass, ' + GLASS_COLUMNS;" in HUB
    assert "new MutationObserver(" in HUB and "ensureGlassPanes(document.body)" in HUB
    assert re.search(r"watchGlassPanes\(\);\s*mountSeasonScene\(\);", HUB), "panes are watched from boot"
    # an <i>, never a div/span: the surfaces' :first-of-type rules must not shift
    assert "document.createElement('i')" in HUB


def test_phones_and_ios_keep_the_live_blur():
    """Outside the wide-screen block the glass still blurs live: phones and
    iOS/iPadOS have no still copy to fall back on (iOS ignores fixed
    backgrounds), so losing the blur there would leave bare see-through
    cards. And the blur is switched off nowhere else, but for the two parts
    whose glass moved to something bigger behind them: a card on its sheet,
    and a title on its banner."""
    outside = CSS
    for _ in range(2):   # the shared surfaces, then Sheets and Banners
        sup = outside.index("@supports not (-webkit-touch-callout: none) {")
        outside = outside[:sup] + outside[outside.index("\n}\n", sup) + 3:]
    look = '[data-look]:not([data-look="none"])'
    moved = [(f':root[data-cols="sheets"]{look} .hub-grid .card:not(.far-card)',
              f':root[data-cols="sheets"]{look} .hub-grid > :is(.people-col, .cal, .todo-slot, .tiles, .panels)::before'),
             (f':root[data-cols="banners"]{look} .wrap .shead h2', f':root[data-cols="banners"]{look} .wrap .shead')]
    for part, bigger in moved:
        off = re.search(r"\n" + re.escape(part) + r" \{[^}]*backdrop-filter: none;[^}]*\}", outside)
        assert off, part
        assert re.search(r"\n" + re.escape(bigger) + r" \{[^}]*backdrop-filter: blur\(", outside), f"{bigger} has no blur to stand in"
        outside = outside.replace(off.group(0), "\n")
    # a phone shows no sheet, so its cards get their own blur back
    phone = re.search(r':root:not\(\[data-layout="desktop"\]\)\[data-cols="sheets"\][^{}]*body:not\(\.is-night\) \.hub-grid \.card \{[^}]*backdrop-filter: blur\(', outside)
    assert phone, "a phone in Sheets has bare see-through cards"
    for target in (".card", ".expand", ".shead h2", ".topbar"):
        assert re.search(r"\) " + re.escape(target) + r"[^{]*\{[^}]*backdrop-filter:\s*blur\(", outside), \
            f"{target} lost its live blur outside the wide-screen block"
    assert "backdrop-filter: none" not in outside


_ANY_LOOK = ':root[data-look]:not([data-look="none"])'


def test_opened_pages_only_change_while_a_look_paints():
    """With seasons off the opened pages must be exactly what they were."""
    found = 0
    for sels, body, _ in _rules():
        for s in re.split(r",\s*(?=:root|:where|\.|$)(?![^(]*\))", _joined(sels)):
            if not re.search(r"\.(look-page|look-page-open|page-glass|page-trim)(?![\w-])", s):
                continue
            found += 1
            gated = re.search(r'\[data-look(\^?="(?!none)|\]:not\(\[data-look="none"\]\))', s)   # a bare [data-look] is "none" too
            assert gated or (s == ".page-trim" and body.strip() == "display: none;"), s
    assert found > 40


def test_opened_pages_show_the_photo_and_hide_the_main_page():
    """visibility, never display: none, so a camera's stream and every measured
    size live on. The phone's tab bar and the falling layer go too."""
    page = _ANY_LOOK + " body.look-page-open > "
    assert (page + ":is(.wrap, .tabbar, .season-fx),\n" + page + ".season .sn-corner { visibility: hidden; }") in CSS
    assert page + ".season-fx .sn-lights { visibility: visible; }" in CSS, "the photo's own lamps glow on"
    assert page + ".overlay { background: transparent; }" in CSS
    assert _ANY_LOOK + " .look-page { position: relative; background: transparent; }" in CSS
    assert not any("display:" in b for sels, b, _ in _rules() if ".look-page-open" in _joined(sels))


def test_opened_pages_are_the_same_glass_as_the_main_page():
    at = ":where(" + _ANY_LOOK + " .look-page) :is(.card, .page-glass)"
    live = [b for sels, b, _ in _rules() if _joined(sels).startswith(at)]
    assert len(live) == 2 and "backdrop-filter: blur(26px)" in live[0] and "var(--glass)" in live[0]
    assert live[1].strip() == "background: linear-gradient(var(--page-tint), var(--page-tint)), var(--glass);"
    for layout in ("", '[data-layout="desktop"]'):
        wide = f':where(:root.glass-panes{layout}[data-look]:not([data-look="none"]) .look-page) :is(.card, .page-glass)'
        rules = [(_joined(sels), b) for sels, b, _ in _rules() if _joined(sels).startswith(wide)]
        assert len(rules) == 2, layout
        assert "backdrop-filter: none" in rules[0][1] and "isolation: isolate" in rules[0][1], layout
        assert rules[1][0].startswith(wide + " > .glass-pane,") and rules[1][1].strip() == "display: block;", layout
    dim = ":where(" + _ANY_LOOK + " .is-night .look-page) :is(.card, .page-glass)"
    night = [b for sels, b, _ in _rules() if _joined(sels).startswith(dim)]
    assert len(night) == 1 and "var(--ground)" in night[0]


def _joined(sels):
    """_rules() splits a selector list on every comma, those inside :is() too."""
    return ", ".join(sels)


def test_colored_words_on_the_opened_pages_read_over_any_photo():
    """Names, amber and red words are made for a solid card: over the busiest photos
    they fell to 3 to 1. The worst case is the photo at its cap (see the gray words'
    test) under the glass and the page's own tint."""
    num = lambda name, body: int(re.search(name + r": (?:color-mix\(in srgb, var\(--[\w-]+\) )?(\d+)%", body).group(1)) / 100
    hexa = lambda h: [int(h[i:i + 2], 16) for i in (1, 3, 5)]
    rgba = lambda t: [float(x) for x in t.split(",")]
    over = lambda top, under: [top[i] * top[3] + under[i] * (1 - top[3]) for i in range(3)]
    asx = lambda c: "#" + "".join(f"{round(v):02x}" for v in c)
    every = re.search(r"\n" + re.escape(_ANY_LOOK) + r" \.look-page \{(\s*--page-tint[^}]*)\}", CSS).group(1)
    pale = ':root:is([data-theme="light"], [data-theme="soft"])[data-look]:not([data-look="none"]) .look-page'
    light = re.search(r"\n" + re.escape(pale) + r" \{([^}]*)\}", CSS).group(1)
    assert _ANY_LOOK + " .look-page > div { --crit: color-mix(in srgb, var(--page-crit) var(--page-red), var(--page-ink)); }" in CSS
    assert "--page-ink: #000" in light and "--page-ink: var(--ink)" in every
    assert _ANY_LOOK + ' .look-page .glass-pane::after { content: ""; position: absolute; inset: 0; background: var(--page-tint); }' in CSS
    assert "{ background: linear-gradient(var(--page-tint), var(--page-tint)), var(--glass); }" in CSS   # the live blur's
    swatches = re.findall(r"#\w{6}", (STATIC / "common.js").read_text().split("const SWATCHES = [")[1].split("]")[0])
    assert len(swatches) == 16
    for th in ("light", "soft", "dark", "grey", "black"):
        at = CSS.index("  --sans: system-ui") if th == "light" else CSS.index(f':root[data-theme="{th}"] {{\n  --glass:')
        own = CSS[at:CSS.index("\n}", at)]
        get = lambda name, pat: re.search(name + r":\s*" + pat, own).group(1)
        color = lambda name: re.search(name + r":\s*(#\w{6})", _theme_block(th)).group(1)
        wash = min((rgba(x) for x in re.findall(r"rgba\(([^)]*)\)", get("--sn-wash", r"linear-gradient\((.*)\);"))), key=lambda c: c[3])
        card = over(rgba(get("--glass", r"rgba\(([^)]*)\)")), over(wash, hexa(get("--sn-cap", r"(#[0-9A-F]{6})"))))
        card = over(hexa(color("--surface")) + [num("--page-tint", every)], card)
        body, ink = (light, "#000000") if th in ("light", "soft") else (every, color("--ink"))
        lean = lambda c, k: asx(over(hexa(c) + [k], hexa(ink)))
        warn = lean(color("--warn"), num("--warn-text", body))
        assert _contrast_ratio(warn, asx(card)) >= 4.5, f"amber on {th}"
        assert _contrast_ratio(warn, asx(over(hexa(color("--warn")) + [.15], card))) >= 4.5, f"the streak chip on {th}"
        crit = lean(color("--crit"), num("--page-red", body))
        assert _contrast_ratio(crit, asx(card)) >= 4.5, f"red on {th}"
        for name in swatches:
            assert _contrast_ratio(lean(name, num("--page-name", body)), asx(card)) >= 4.5, f"{name} on {th}"
        for gold in GOLD_WORDS["pale" if th in ("light", "soft") else "dark"]:
            assert gold in CSS and _contrast_ratio(gold, asx(card)) >= 4.5, f"the gold card's {gold} on {th}"


def test_todays_number_reads_at_night_on_the_opened_pages():
    """The night dim (55%) cuts today's number to 2.7 to 1 on some looks. With no
    look it is 3.56 on the dark themes, and no look may be under that."""
    dim = float(re.search(r"\.is-night > \* \{ filter: brightness\(([\d.]+)\)", CSS).group(1))
    night = _ANY_LOOK + " .is-night .look-page { --accent-fill: color-mix(in srgb, var(--accent) "
    dark = int(re.search(re.escape(night) + r"(\d+)%, #FFF\); \}", CSS).group(1)) / 100
    pale = ':root:is([data-theme="light"], [data-theme="soft"])' + night.removeprefix(":root")
    light = int(re.search(re.escape(pale) + r"(\d+)%, #000\); \}", CSS).group(1)) / 100
    pairs = re.findall(r"--accent:\s*(#\w{6});\s*--accent-ink:\s*(#\w{6})", CSS)
    assert len(pairs) > 100
    for accent, ink in pairs:
        dark_ink = int(ink[1:3], 16) < 128
        to, keep = (255, dark) if dark_ink else (0, light)
        fill = "#" + "".join(f"{round((int(accent[i:i + 2], 16) * keep + to * (1 - keep)) * dim):02x}" for i in (1, 3, 5))
        assert _contrast_ratio(_mix(ink, dim), fill) >= 3.56, (accent, ink)


def test_nothing_around_an_opened_pages_glass_unpins_it():
    """A pane's picture is position: fixed. A transform, filter or contain on
    anything around it would slide the glass off the photo, and so would an
    animation that has one. (At night the overlay
    has the dim filter, and the panes are gone.)"""
    around = (".overlay", ".overlay-content", ".overlay-panel", ".look-page", ".page-glass", ".cal-nav", ".mgrid",
              ".todo-add", ".todo-howto", ".todo-recent-box", ".padmin", ".solo", ".solo-head", ".solo-cols",
              ".solo-side", ".cal-body", ".todo-cols", ".rem-list", "#chores-full", "#todos-full", "#cal-full", "#person-full")
    # any of them, alone or with more on it (.overlay.open, .padmin.allch), but not its ::before
    ends = re.compile(r"(?:(?:" + "|".join(re.escape(a) for a in around) + r")(?![\w-])(?:[.#:\[](?!:)[^\s>~+:]*)*|\.look-page > div)\)*$")
    assert all(ends.search(s) for s in (".overlay.open", ".padmin.allch", ".look-page > div", ".cal-nav:hover"))
    assert not any(ends.search(s) for s in (".look-page::before", ".cal-nav-btn", ".padmin .txt-input"))
    seen = 0
    for sels, body, _ in _rules():
        if not any(ends.search(s) for s in sels):
            continue
        seen += 1
        props = {d.split(":")[0].strip() for d in re.sub(r"/\*.*?\*/", "", body, flags=re.S).split(";") if ":" in d}
        assert not props & (_CONTAINING_BLOCK_PROPS - {"backdrop-filter"} | {"animation", "animation-name", "translate", "rotate", "scale"}), sels
    assert seen > 20


def test_every_string_under_the_top_bar_hangs_on_the_opened_pages_too():
    """One set of rules hangs the lights and garlands in both places. A new season
    that only names the top bar would leave its opened pages bare. (The far view
    has a set of its own.)"""
    hung = 0
    for m in re.finditer(r"\n([^\n]*data-look[^\n]*)\.topbar::(before|after)([,{ ])", CSS):
        if ".far" in m.group(1):
            continue
        hung += 1
        twin = f"\n{m.group(1)}.page-trim::{m.group(2)},"
        assert CSS[:m.start()].endswith(twin), m.group(0).strip()
    assert hung >= 21


def test_the_opened_pages_trim_clears_the_home_pill_and_the_first_row():
    trim = re.search(re.escape(_ANY_LOOK) + r" \.page-trim \{([^}]*)\}", CSS).group(1)
    assert "display: block;" in trim, "it is off until a look turns it on"
    assert "position: absolute; top: 0;" in trim and "height: 0;" in trim and "pointer-events: none" in trim
    # the pill ends 88px in; each string starts 16px inside its box
    assert int(re.search(r"left: (\d+)px", trim).group(1)) + 16 >= 96
    drops = [int(h) - int(up) for sels, b, _ in _rules() if any(".page-trim::" in s for s in sels)
             for up, h in re.findall(r"top: calc\(100% - (\d+)px\); height: (\d+)px", b)]
    assert len(drops) >= 7 and max(drops) <= 56, drops   # a phone's first row starts at 64
    # the glass row takes the 64px it always did, or six weeks run off the wall
    nav = re.search(re.escape(_ANY_LOOK) + r" \.look-page \.cal-nav \{ padding: (\d+)px 12px; margin-bottom: (\d+)px; \}", CSS)
    assert 42 + 2 * int(nav.group(1)) + 2 + int(nav.group(2)) == 64


def test_a_phones_day_bar_stays_two_rows_under_a_look():
    """The glass edge took 26px, and at 390px Edit chores fell to a third row."""
    phone = re.search(r':root:not\(\[data-layout="desktop"\]\)\[data-look\]:not\(\[data-look="none"\]\) \.look-page \.cal-nav \{ padding: 5px (\d+)px; gap: 10px (\d+)px; \}', CSS)
    pad, gap = map(int, phone.groups())
    assert 2 * pad + 4 * gap <= 44   # measured at 390px: 44 fits, 48 wraps


def test_the_month_grid_counts_weeks_without_its_pane():
    """The grid's pane is its first child, so :nth-child would call a five week
    month six."""
    assert not re.search(r"\.mg-week:(nth-|last-|first-)child", CSS)
    assert ".mg-week:last-of-type { border-bottom: 0; }" in CSS


def test_every_glass_copy_belongs_to_a_look():
    """A retired look must not leave its glass copy behind."""
    looks = set(_look_ids())
    for g in (STATIC / "seasons" / "glass").iterdir():
        assert g.suffix == ".webp" and g.stem in looks, f"seasons/glass/{g.name} belongs to no look"


def test_indoor_tiles_keep_the_snow_outside():
    """An indoor look (theme.js `indoor: true`) shows no snow in the room on the
    wall (placeSeasonLights). Its Settings tile must match, or the preview
    promises snow falling indoors."""
    js = (STATIC / "theme.js").read_text()
    indoor = re.findall(r'id: "((?:christmas|winter)-[a-z0-9-]+)"[^\n]*\n\s*light: \{ indoor: true', js)
    assert any(i.startswith("winter-") for i in indoor) and len(indoor) > 1, "found too few indoor looks to check"
    rule = re.search(r"\.look-swatch:is\(([^)]*)\) \.sn-snow \{ display: none; \}", CSS)
    assert rule, "no tile rule hides the snow on indoor looks"
    in_rule = set(re.findall(r'\[data-look="((?:christmas|winter)-[a-z0-9-]+)"\]', rule.group(1)))
    assert in_rule == set(indoor), f"the tile rule must name exactly the indoor looks: {sorted(in_rule ^ set(indoor))}"


def test_the_phone_shows_about_a_third_of_the_snow():
    """The phone hides flakes past a count, by nth-child. Pin the counts it
    keeps against the counts hub.js makes, so a retune of either is seen."""
    hub = (STATIC / "hub.js").read_text()
    far = int(re.search(r"back: \{ seed: \d+, n: (\d+),", hub).group(1))
    near = int(re.search(r"front: \{ seed: \d+, n: (\d+),", hub).group(1))
    keep_far = int(re.search(r"\.sn-snow\.back \.sn-flake:nth-child\(n\+(\d+)\)", CSS).group(1)) - 1
    keep_near = int(re.search(r"\.sn-snow\.front \.sn-flake:nth-child\(n\+(\d+)\)", CSS).group(1)) - 1
    assert 0 < keep_far < far and 0 < keep_near < near
    assert 0.25 <= keep_far / far <= 0.45 and 0.25 <= keep_near / near <= 0.45, (keep_far, far, keep_near, near)


def test_christmas_snow_and_lights_stand_down_at_night_and_with_reduced_motion():
    """The far snow goes at night (paused it would hang in the air), the
    near layer (snow and lights) goes with .season-fx, and reduced motion
    stops every flake and glow by name."""
    assert ':root[data-look]:not([data-look="none"]) body.is-night > .season .sn-snow { display: none; }' in CSS
    start, stopped, hidden = _last_reduced_motion_selectors()
    for sel in (".sn-flake", ".sn-flake b", ".sn-glow.lamp", ".sn-glow.fire", ".sn-glow.twinkle"):
        assert sel in stopped, f"reduced motion does not stop {sel}"


def test_wall_decorations_only_paint_while_their_season_does():
    """The strands, frost, snow drifts, webs, leaves and garlands live on the
    cards' and the top bar's ::before/::after. Each such rule must be scoped
    to a season prefix, so a family with seasons off (or another season)
    never gets them: seasons-off has to match main pixel for pixel."""
    found = 0
    for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", CSS):
        sel = re.sub(r"/\*.*?\*/", "", m.group(1), flags=re.S)
        if not re.search(r"\.(card|topbar)[^,{]*::(before|after)", sel):
            continue
        if "content:" not in m.group(2):
            continue
        if ".person-head::before" in sel:
            continue   # the all-done band: the head's own, in the person's color, every season
        found += 1
        assert 'data-look^="' in sel, f"a decoration paints outside any season: {sel.strip()[:120]}"
    assert found >= 6, "expected the season decorations on cards and the top bar"


def test_the_far_view_keeps_the_season():
    """The room sees the far view most of the day, and it lost the lights and
    most of the photo (season audit, 2026-12-22)."""
    on = ':root[data-look]:not([data-look="none"]) body.far'   # seasons off: nothing changes
    assert ".far .topbar, .far .shead .act { visibility: hidden; }" in CSS, "the bar itself still goes"
    assert ".far .topbar::before, .far .topbar::after { visibility: visible; }" in CSS, "what hangs from it stays"
    strand = re.search(r"\.far \.topbar::after \{\s*left: 0; right: 0; top: (-?\d+)px;", CSS)
    assert strand and int(strand.group(1)) < 0, "and moves up into the space the bar left"
    for season in ("fall", "thanksgiving"):
        assert f':where(:root[data-look^="{season}-"]) .far .topbar::after {{ left: 0; right: 0;' in CSS, f"{season}'s garland"
    layer = int(re.search(r"body > \.season-fx \{\s*display: block; position: fixed; inset: 0; z-index: (\d+);", CSS).group(1))
    card = int(re.search(r"(?m)^\.far \.far-card \{ position: relative; z-index: (\d+); \}", CSS).group(1))
    assert card > layer, "nothing falls in front of the time or the next event"
    clear = re.search(re.escape(on) + r":not\(\.is-night\) \.far-card > \.glass-pane \{ opacity: (\.\d+); \}", CSS)
    assert clear and 0.8 <= float(clear.group(1)) < 1, "at .72 the words fell under 3 to 1 on 44 spots"


def test_the_far_view_falls_half_as_much_but_never_just_one_leaf():
    assert ".far > .season-fx :is(.sn-flake, .sn-bit):nth-child(2n)," in CSS
    gone = set(re.findall(r":nth-child\((\d)\)", re.search(
        r"(?m)^(body > \.season-fx \.sn-leaf:nth-child[^{]*) \{ display: none; \}", CSS).group(1)))
    more = set(re.findall(r":nth-child\((\d)\)", re.search(
        r"\.far > \.season-fx \.sn-leaf:is\(([^{]*)\) \{ display: none; \}", CSS).group(1)))
    assert len({"1", "2", "3", "4", "5", "6"} - gone - more) == 2


def test_far_view_words_read_on_a_photo():
    on = ':root[data-look]:not([data-look="none"]) body.far .far-card '
    small = re.search(re.escape(on) + r":is\(([^)]*)\) \{\s*color: color-mix\(in srgb, var\(--ink\) (\d+)%", CSS)
    assert small and int(small.group(2)) >= 80, "nearly full ink on clearer glass"
    assert small.group(1).split(", ") == [".far-clock small", ".far-date", ".far-when", ".far-cond", ".ln-label", ".ln-unit"]
    assert on + ".far-k { color: color-mix(in srgb, var(--accent-text) 38%, var(--ink)); }" in CSS
    # a warning keeps its own color, on a plate that hides the photo
    assert on + ":is(.far-alert, .far-old, .ln-ph-waiting, .ln-ph-error) { background: var(--surface); }" in CSS
    assert not re.search(r"\.far-card [^{]*(far-alert|far-old|waiting|error)[^{]*\{[^}]*color-mix", CSS)
    assert ('[data-look]:not([data-look="none"]) body.far .far-card .ln-ph-done .ln-big { color: '
            "color-mix(in srgb, var(--good-text) 40%, var(--ink)); }") in CSS


def test_settled_trim_stays_off_the_words():
    """Owner-visible bugs from the 2026-12-22 season audit: a settled leaf sat on
    "in 3 days" and on the W of "Wallet" all day, frost was strongest behind the
    card's name, and a web lay under the chores card's bonus line."""
    top = re.search(r"\.card:nth-child\(3n\+1\)::before \{\s*top: -(\d+)px; right: (\d+)%; --lf: (\d+)px;", CSS)
    assert top, "the settled leaf's place"
    up, right, size = map(int, top.groups())
    assert up * 2 >= size, "at least half the leaf rests above the card's edge"
    assert 30 <= right <= 36, "right of the title's chips, left of the day squares and the day count"
    gold = re.search(r"\.card:nth-child\(6n\+4\)::before \{\s*--leaf: url\(\"seasons/leaf-gold[^}]*\}", CSS).group(0)
    assert "right:" not in gold, "the gold leaf keeps the clear spot"
    low = re.search(r"\.card:nth-child\(4n\+2\)::after \{\s*left: -(\d+)px; bottom: -(\d+)px;[^}]*--lf: (\d+)px", CSS)
    assert low, "the lower leaf's place"
    left, bottom, size = map(int, low.groups())
    assert size - left <= 18 and size - bottom <= 18, "it stays inside the card's padding, clear of the last line"
    todo = re.search(r"\.card\.todo::before \{\s*top: -(\d+)px; right: (\d+)%;", CSS)
    assert todo and 30 <= int(todo.group(2)) <= 40, "the To-Do leaf hangs clear of the title"
    assert "linear-gradient(to bottom right, var(--sn-frost-title) 45%, var(--sn-frost) 60%)" in CSS
    pairs = re.findall(r"--sn-frost: rgba\([\d,]+,(\.\d+)\); --sn-frost-title: rgba\([\d,]+,(\.\d+)\)", CSS)
    assert len(pairs) == 2, "dark and light themes each set both"
    for full, title in pairs:
        assert float(title) <= float(full) / 2, "frost is at most half as strong behind a card's name"
    for nth, place in (("1", "right -20px bottom -20px"), ("2", "right -20px top -20px")):
        web = re.search(r"\.card\.person-card:nth-child\(3n\+" + nth + r"\)::after \{([^}]*)\}", CSS)
        assert web and web.group(1).count(place + " / 40px 40px") == 2, "a chores card's webs stay in its padding"


def test_the_weather_card_carries_no_leaf_it_would_cut_in_half():
    """It clips its corners, so a leaf hung outside one showed as a red sliver."""
    off = ':where(:root:is([data-look^="fall-"], [data-look^="thanksgiving-"]) .wrap) .card.wx:nth-child(n)::after { display: none; }'
    assert off in CSS


def test_no_near_leaf_falls_down_the_chores_column():
    assert "body > .season-fx .sn-leaf:nth-child(1), body > .season-fx .sn-leaf:nth-child(5) { display: none; }" in CSS


def test_wall_decorations_never_take_a_tap():
    """Every decoration pseudo-element is pointer-events: none: a leaf on the
    To-Do card or a bulb over a section title must never eat a tap."""
    for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", CSS):
        sel, body = m.group(1), m.group(2)
        if re.search(r"\.(card|topbar)[^,{]*::(before|after)", sel) and "content:" in body and 'data-look^="' in sel:
            assert "pointer-events: none" in body, f"decoration can take a tap: {sel.strip()[:120]}"


def test_the_strand_and_the_blowing_leaf_hold_still_at_night_and_with_reduced_motion():
    rm = CSS[[m.start() for m in re.finditer(r"@media \(prefers-reduced-motion: reduce\) \{", CSS)][-1]:]
    for sel in ('.topbar::before { animation: none; }', '.card.todo::before { animation: none; }'):
        assert sel in rm, f"reduced motion does not stop {sel}"
    assert '.is-night .topbar::before { animation: none;' in CSS
    assert '.is-night .wrap) .card.todo::before { animation: none; }' in CSS


def test_the_window_snow_shows_only_once_fitted_and_holds_still_with_the_rest():
    """The heavier window snowfall (.sn-snow.pane) is hidden until
    placeSeasonLights fits it to the panes, goes at night with the far snow,
    and the phone keeps a fraction of it."""
    assert ':root:is([data-look^="christmas-"], [data-look^="winter-"]) body > .season .sn-snow.pane:not([data-where="panes"]) { display: none; }' in CSS
    assert ':root[data-look]:not([data-look="none"]) body.is-night > .season .sn-snow { display: none; }' in CSS
    hub = (STATIC / "hub.js").read_text()
    n = int(re.search(r"pane: \{ seed: \d+, n: (\d+),", hub).group(1))
    keep = int(re.search(r"\.sn-snow\.pane \.sn-flake:nth-child\(n\+(\d+)\)", CSS).group(1)) - 1
    assert 0.25 <= keep / n <= 0.45, (keep, n)
    # the hide rule comes after the rule that shows every .sn-snow
    show = CSS.index(':root:is([data-look^="christmas-"], [data-look^="winter-"]) body > .season .sn-snow,')
    hide = CSS.index('.sn-snow.pane:not([data-where="panes"]) { display: none; }')
    assert hide > show
    assert "filter:" not in re.search(r"\.sn-snow\.pane \.sn-flake[^{]*\{([^}]*)\}", CSS).group(1), \
        "no filter on 90 moving flakes: the edge is drawn into the gradient"


def test_the_engine_ships_an_empty_house_list():
    """The public repo carries no house's looks: its seasons/house/ holds only
    the empty looks.js (a private deploy overlay replaces it). Checked on the
    git-tracked copy, so a merged deploy tree with a real list still passes."""
    import subprocess
    root = STATIC.parents[3]
    try:
        tracked = subprocess.run(["git", "-C", str(root), "show", "HEAD:src/family_hub/web/static/seasons/house/looks.js"],
                                 capture_output=True, text=True, check=True).stdout
        files = subprocess.run(["git", "-C", str(root), "ls-files", "src/family_hub/web/static/seasons/house"],
                               capture_output=True, text=True, check=True).stdout.split()
    except (subprocess.CalledProcessError, FileNotFoundError):
        pytest.skip("not a git checkout of the engine (a staged deploy tree)")
    code = "\n".join(l for l in tracked.splitlines() if not l.strip().startswith("//")).strip()
    assert code == "window.FH_HOUSE_LOOKS = window.FH_HOUSE_LOOKS || [];"
    assert files == ["src/family_hub/web/static/seasons/house/looks.js"], files


def _check_house_folder(f):
    """seasons/house/: the engine ships only an empty looks.js; a deploy's
    private overlay adds photos. Every photo looks.js names must ship with its
    glass copy (a missing one paints a bare background with no warning), and
    every file there must be credited in the folder's own CREDITS.md."""
    code = "\n".join(l for l in (f / "looks.js").read_text().splitlines() if not l.strip().startswith("//"))
    # the list may be written as JS (file: "...") or as JSON ("file": "...")
    for name in re.findall(r'(?:\bfile|"file")\s*:\s*"([^"]+)"', code):
        assert (f / name).is_file(), f"house looks.js names seasons/house/{name}, which is missing"
        assert (f / "glass" / name).is_file(), f"seasons/house/{name} has no glass copy"
    art = [g for g in f.iterdir() if g.is_file() and g.name not in ("looks.js", "CREDITS.md")]
    if art:
        assert (f / "CREDITS.md").is_file(), "seasons/house/ has photos but no CREDITS.md"
        credits = (f / "CREDITS.md").read_text()
        for g in art:
            assert f"`{g.name}`" in credits, f"seasons/house/{g.name} is not in house/CREDITS.md"
            assert g.suffix == ".webp" and (f / "glass" / g.name).is_file(), f"seasons/house/{g.name} has no glass copy"
    for g in (f / "glass").iterdir() if (f / "glass").is_dir() else []:
        assert (f / g.name).is_file(), f"seasons/house/glass/{g.name} has no photo"


@pytest.mark.parametrize("case", ["ok", "no-credits", "uncredited", "no-glass", "stray", "listed-missing"])
def test_house_folder_check(tmp_path, case):
    h = tmp_path / "house"
    (h / "glass").mkdir(parents=True)
    (h / "looks.js").write_text('window.FH_HOUSE_LOOKS = [{ file: "christmas-house-a.webp" }];\n')
    (h / "christmas-house-a.webp").write_bytes(b"x")
    (h / "glass" / "christmas-house-a.webp").write_bytes(b"x")
    (h / "CREDITS.md").write_text("| `christmas-house-a.webp` | Pixabay |\n")
    if case == "no-credits":
        (h / "CREDITS.md").unlink()
    elif case == "uncredited":
        (h / "CREDITS.md").write_text("nothing\n")
    elif case == "no-glass":
        (h / "glass" / "christmas-house-a.webp").unlink()
    elif case == "stray":
        (h / "x.png").write_bytes(b"x")
    elif case == "listed-missing":
        (h / "looks.js").write_text('window.FH_HOUSE_LOOKS = [{ "file": "christmas-house-a.webp" }, { "file": "christmas-house-b.webp" }];\n')
    if case == "ok":
        _check_house_folder(h)
    else:
        with pytest.raises(AssertionError):
            _check_house_folder(h)


def test_kiosk_hides_the_mouse_pointer_after_a_tap():
    """The wall is a touchscreen with a wireless mouse. osk.js hides the pointer
    after a tap and shows it again on a real mouse move, only once the kiosk flag
    is latched (phones and laptops never latch it). The CSS rule is what actually
    hides it, on the body and everything inside it."""
    gate = OSK.index("if (!kiosk) return;")
    assert OSK.index("kiosk-cursor-hidden") > gate, \
        "only a latched kiosk may hide the pointer, never a phone or laptop"
    assert "'pointerdown'" in OSK and "'pointermove'" in OSK
    assert re.search(
        r"body\.kiosk-cursor-hidden,\s*body\.kiosk-cursor-hidden \*\s*\{[^}]*cursor:\s*none\s*!important",
        CSS), "the kiosk body and everything in it must hide the pointer"


def _media_blocks(css, query):
    """The bodies of every `@media <query> { ... }` block, matched by braces
    (not a regex), so a nested rule can't end the block early."""
    out, start = [], 0
    head = f"@media {query}"
    while (i := css.find(head, start)) != -1:
        j = css.index("{", i) + 1
        depth, k = 1, j
        while depth:
            depth += {"{": 1, "}": -1}.get(css[k], 0)
            k += 1
        out.append(css[j:k - 1])
        start = k
    return out


def test_all_chores_gives_each_person_a_column_on_a_wide_screen_only():
    """Everyone side by side on a wall or laptop, never narrower than a card
    needs; a phone keeps the one list, and only people share the columns."""
    assert "#chores-full { display: flex; flex-direction: column; gap: 12px; }" in CSS
    wide = next(b for b in _media_blocks(CSS, "(min-width: 1001px)") if "#chores-full" in b)
    grid = "#chores-full { display: grid; gap: 16px; align-items: start;"
    assert grid in wide
    assert CSS.index(grid) > CSS.index("#chores-full { display: flex;"), "equal weight, so the later one wins"
    assert "repeat(auto-fill, minmax(max(330px, calc((100% - (var(--people, 1) - 1) * 16px) / var(--people, 1) - 1px)), 1fr))" in wide
    assert "#chores-full > * { grid-column: 1 / -1; min-width: 0; }" in wide
    assert "#chores-full > .person-card { grid-column: auto; }" in wide


def test_all_chores_puts_the_small_words_under_the_chore():
    """Beside it they squeezed a title until it broke mid-word."""
    row = (":is(#chores-full, #person-full) :where(.chore-body:has(> .chore-covering), "
           ".is-editing > .chore-body:has(> .chore-rot, > .chore-goal))")
    assert row + " { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 0; }" in CSS
    for part, place in (("*", "grid-column: 1; grid-row: 1 / span 4;"), (".chore-icon", "margin-right: 8px;"),
                        (".chore-money", "grid-column: 3;"), (".chore-title", "grid-column: 2; grid-row: 1;"),
                        (".chore-covering", "grid-column: 2; grid-row: 2;"), (".chore-rot", "grid-column: 2; grid-row: 3;")):
        assert f"{row} > {part} {{ {place} }}" in CSS, part
    assert ":is(#chores-full, #person-full) .is-editing > .chore-body > .chore-goal { grid-column: 2; grid-row: 4;" in CSS


def test_wall_refresh_spin_stands_still_for_reduced_motion():
    """The refresh button turns its arrow while the hub syncs (up to 10 s).
    Under reduced motion that spin must stop: some reduced-motion rule whose
    selector list names it must set animation: none."""
    sel = ".wall-refresh.is-syncing .wall-refresh-glyph"
    assert re.search(re.escape(sel) + r"\s*\{[^}]*animation:\s*wall-refresh-spin", CSS), \
        "the busy spin rule is missing"
    rules = [m for block in _media_blocks(CSS, "(prefers-reduced-motion: reduce)")
             for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", block)]
    assert any(sel in [x.strip() for x in m.group(1).split(",")]
               and re.search(r"animation:\s*none", m.group(2)) for m in rules), \
        "the busy spin must be in a reduced-motion animation: none rule"


def test_refresh_button_timeouts_nest():
    """The hub's lock wait must end before the wall gives up on the sync, and
    the wall must give up before j()'s own request timeout turns it into a
    generic failure: SYNC_NOW_LOCK_WAIT_S < WALL_SYNC_WAIT_MS < J_TIMEOUT_MS."""
    lock_s = float(re.search(r"^SYNC_NOW_LOCK_WAIT_S = ([\d.]+)", APP_PY, re.M).group(1))
    wall_ms = int(re.search(r"const WALL_SYNC_WAIT_MS = (\d+);", HUB).group(1))
    j_ms = int(re.search(r"const J_TIMEOUT_MS = (\d+);", COMMON).group(1))
    assert lock_s < wall_ms / 1000 < j_ms / 1000, (lock_s, wall_ms, j_ms)


def test_refresh_glyph_sits_inside_the_refresh_button():
    """The arrow is its own <span> so it can spin; a tap on it targets the span,
    so it must sit inside button#wall-refresh for closest() to find the button."""
    assert re.search(r'<button[^>]*id="wall-refresh"[^>]*>\s*<span class="wall-refresh-glyph"[^>]*>[^<]*</span>\s*</button>',
                     ALL_HTML)


def test_help_is_built_from_the_shared_topics():
    """How it works is a group of its own in Settings, built from the shared
    helpTopics/helpHtml, so it follows the switches and the to-do source."""
    assert "helpHtml(helpTopics(" in SETTINGS
    hc = _js_block(SETTINGS, "function helpContext(")
    # chores/to-dos fail open in the help, the same as everywhere else
    assert "featureEnabled(id)" in hc and "todoSourceOf(hubData)" in hc
    assert "function helpTopics" in COMMON and "function helpHtml" in COMMON
    # a disclosure title is a full-size tap target
    assert re.search(r"\.help-item > summary \{[^}]*min-height: 44px", CSS)


def test_settings_repaints_with_the_hub_data():
    """A poll, a feature switch and a hub that can't be reached all reach the
    open Settings page. Both calls go through stPaint, which waits out typing."""
    assert "renderStep('renderSettings', () => stPolled());" in HUB
    polled = SETTINGS.split("function stPolled() {", 1)[1].split("\n}", 1)[0]
    assert "stPaint(false);" in polled
    poll = HUB.split("async function poll() {", 1)[1].split("\n}", 1)[0]
    assert "stRefresh();" in poll.split("return false;", 1)[0], "an unreachable hub must reach the open page"


def test_settings_frame_never_floats_over_what_scrolls():
    """The bar, the list and the page are grid rows. iOS drops taps on a
    fixed or sticky bar over a scrolling part, and on one with a blur."""
    st = [(sel, body) for sel, body in re.findall(r"([^{}]+)\{([^{}]*)\}", CSS) if re.search(r"\.st[-\s.:]|\.st$", sel)]
    assert len(st) > 100
    for sel, body in st:
        assert "backdrop-filter" not in body and "position: fixed" not in body, sel
        # the live picture stays in view on a big screen: it holds nothing to tap,
        # and a phone lets it scroll away
        assert "position: sticky" not in body or sel.split("*/")[-1].strip() == ".st-live-top", sel
    assert re.search(r':root:not\(\[data-layout="desktop"\]\) \.st-live-top \{ position: static;', CSS)
    index = (STATIC / "index.html").read_text()
    order = [index.index(f'src="{f}?v=') for f in ("common.js", "settings.js", "preview.js", "hub.js")]
    assert order == sorted(order), "preview.js uses common.js, and hub.js opens Settings"
    assert re.search(r"\.st-rail \{ overflow-y: auto", CSS) and re.search(r"\.st-pane \{ overflow-y: auto", CSS)
    # Settings brings its own Home and Done, so the overlay's pill steps aside
    assert re.search(r"\.overlay\.in-settings > \.overlay-home \{ display: none", CSS)
    assert "in-settings" in HUB


def test_settings_controls_are_full_size_taps_and_never_zoom_a_phone():
    for sel, least in ((".st-back", 44), (".st-done", 44), (".st-nav", 60), (".st-go", 48), (".st-chip", 44), (".st-seg button", 44)):
        sizes = [int(n) for n in re.findall(r"min-height: (\d+)px", _css_rule(sel))]
        assert sizes and min(sizes) >= 44, (sel, sizes)
    assert "height: 48px" in _css_rule(".st-sw") and "width: 60px" in _css_rule(".st-sw")
    # iOS zooms the page when a field's text is under 16px
    for sel in (".st-in", ".st-num"):
        sizes = [int(n) for n in re.findall(r"font-size: (\d+)px", _css_rule(sel))]
        assert sizes and min(sizes) >= 16, (sel, sizes)
    # every word in Settings is readable from arm's length
    small = [(sel.strip(), n) for sel, body in re.findall(r"([^{}]+)\{([^{}]*)\}", CSS) if ".st" in sel and re.search(r"\.st[-\s]", sel)
             for n in re.findall(r"font-size: ([\d.]+)px", body) if float(n) < 14]
    assert small == []


def test_every_card_in_the_registry_is_explained_in_settings():
    """A new integration shows up in What's on the wall by itself. It needs a
    line there (or a page of its own), or its switch explains nothing."""
    reg = (STATIC.parents[1] / "integrations.py").read_text()
    ids = re.findall(r'^\s+add\("([a-z0-9_]+)"', reg, re.M)
    assert len(ids) >= 14, ids
    cards = SETTINGS[SETTINGS.index("const ST_CARDS = {"):]
    known = set(re.findall(r"^  (\w+): \['", cards[:cards.index("\n};\n")], re.M))
    known |= set(re.findall(r"'(\w+)'", re.search(r"const ST_ELSEWHERE = new Set\(\[(.*?)\]", SETTINGS).group(1)))
    assert sorted(set(ids) - known) == [], "cards with no line in Settings"
    assert sorted(known - set(ids)) == [], "lines for cards that no longer exist"


def test_every_settings_group_is_in_the_list_once():
    bands = SETTINGS[SETTINGS.index("const ST_BANDS = ["):SETTINGS.index("];\n", SETTINGS.index("const ST_BANDS = ["))]
    listed = [i for part in re.findall(r"pages: \[(.*?)\]", bands) for i in re.findall(r"'(\w+)'", part)]
    pages = SETTINGS[SETTINGS.index("const ST_PAGES = {"):]
    built = re.findall(r"^  (\w+): \{ ic:", pages[:pages.index("\n};\n")], re.M)
    assert sorted(listed) == sorted(built) and len(set(listed)) == len(listed)


def test_parent_pin_is_never_stored_in_the_browser():
    """The chore wallet's parent PIN lives in memory for two minutes only: a
    PIN in localStorage would sit on the shared wall for any child to read."""
    for line in ALL_JS.splitlines():
        if re.search(r"(localStorage|sessionStorage|document\.cookie)", line):
            assert not re.search(r"pin", line, re.I), line.strip()


def test_money_float_stops_under_reduced_motion():
    assert "animation: money-float" in _css_rule(".money-float")
    reduce = CSS[CSS.index("==================== reduced motion"):]
    assert re.search(r"\.money-float\s*\{\s*display:\s*none", reduce)


def test_away_dimming_reuses_the_night_state():
    """Whatever night hides, pauses or calms (the dim filter, solid glass,
    stilled seasonal motion), an empty house must do the same. So both
    reasons set the ONE body.is-night class, from one place (tickClock via
    wallDimmed), and no second class exists that every night rule would have
    to be repeated for (and that a future night rule would forget)."""
    toggles = re.findall(r"classList\.toggle\(\s*'is-night'[^;]*;", HUB)
    assert len(toggles) == 1, toggles
    assert "wallDimmed(" in toggles[0]
    assert "is-away" not in CSS and "is-away" not in ALL_JS
    # wallDimmed reads both the dim hours and the server's nobody-home flag
    body = COMMON[COMMON.index("function wallDimmed("):]
    body = body[:body.index("\n}\n")]
    assert "dimHoursOf(data)" in body and "away.dim !== true" in body
    # ...and only while the payload that carried it is fresh
    assert "AWAY_FRESH_MS" in body


# --- Settings info tips -----------------------------------------------------

def test_wallet_box_gives_the_shared_shell_its_event_name_back():
    """The Pay box borrows #ev-modal and renames it; every close (✕, Not now,
    Escape, idle) goes through closeEventDetail, which must name it back."""
    m = re.search(r"function closeEventDetail\(\) \{(.*?)\n\}", HUB, re.S)
    assert m and "setAttribute('aria-label', 'Event details')" in m.group(1)
    assert 'id="ev-modal" role="dialog" aria-modal="true" aria-label="Event details"' in ALL_HTML


def test_wallet_pay_button_keeps_the_wallet_line_where_it_was():
    """The card's wallet amount is a button with a 44px+ tap area: its padding
    and negative margin must cancel, or the wallet line moves on every card."""
    rule = _css_rule(".wallet-pay")
    pad = re.search(r"padding:\s*(\d+)px\s+(\d+)px", rule)
    mar = re.search(r"margin:\s*-(\d+)px\s+-(\d+)px", rule)
    assert pad and mar, rule
    assert pad.groups() == mar.groups()
    assert 2 * int(pad.group(1)) + 20 >= 44      # the ~26px line + padding (50px measured)


def test_streak_celebration_static_guards():
    """The full-screen celebration loads before hub.js uses it, closes with
    every other modal (or it would block the idle return and the deploy
    reload), and holds still for reduced motion."""
    index = (STATIC / "index.html").read_text()
    assert index.index("streak.js?v=") < index.index("hub.js?v=")
    closers = re.search(r"const MODAL_CLOSERS = \{(.*?)\n\};", HUB, re.S).group(1)
    assert "'streak-moment'" in closers
    assert re.search(r"\.streak-moment, \.landed \.sm-words \{ animation: none; \}", CSS)
    # a transform or backdrop-filter on the fixed layer breaks taps on iOS
    rule = re.search(r"(?m)^\.streak-moment \{([^}]*)\}", CSS).group(1)
    assert "transform" not in rule and "backdrop-filter" not in rule
    btn = re.search(r"(?m)^\.moment-replay \{([^}]*)\}", CSS).group(1)
    assert "min-height: 44px" in btn


def test_year_in_review_static_guards():
    """The story pages load before hub.js uses them, close with every other
    modal (or they would block the idle return and the deploy reload), hold
    still for reduced motion, hide with their switch, and stay tappable."""
    index = (STATIC / "index.html").read_text()
    assert index.index("common.js?v=") < index.index("year.js?v=") < index.index("hub.js?v=")
    closers = re.search(r"const MODAL_CLOSERS = \{(.*?)\n\};", HUB, re.S).group(1)
    assert "'year-review'" in closers
    reduced = CSS[CSS.index("@media (prefers-reduced-motion: reduce)", CSS.index(".yr-page.in > *")):]
    assert ".yr-page.in > * { animation: none; }" in reduced
    assert re.search(r"body\.integ-off-year_review \.yr-pill, body\.integ-off-year_review \.yr-row "
                     r"\{ display: none; \}", CSS)
    # a transform or backdrop-filter on the fixed layer breaks taps on iOS
    rule = re.search(r"(?m)^\.year-review \{([^}]*)\}", CSS).group(1)
    assert "transform" not in rule and "filter" not in rule
    for sel, size in ((".yr-pill", 44), (".yr-row", 48), (".yr-btn", 52)):
        got = re.search(r"(?m)^" + re.escape(sel) + r" \{[^}]*min-height: (\d+)px", CSS)
        assert got and int(got.group(1)) == size, sel
    # what hub.js reaches for is really on the page
    for el_id in ("yr-bg", "yr-bars", "yr-page", "yr-back", "yr-next", "yr-pill"):
        assert f'id="{el_id}"' in index, el_id
    for hook in ('data-yr-step="-1"', 'data-yr-step="1"', "data-yr-close=", "data-year-open="):
        assert hook in index, hook
    # every scene the pages name is a file we ship
    year = (STATIC / "year.js").read_text()
    names = re.findall(r"'(newyear-[a-z-]+)'", year)
    assert len(names) == 8 and all((STATIC / "seasons" / f"{n}.webp").is_file() for n in names)


def test_winter_gets_the_snow_and_frost_of_christmas_and_none_of_its_lights():
    """Winter shares Christmas's snowfall, frosted corners and drifts, so each
    of those rules must name both. The strand of lights is the holidays'."""
    both = ':is([data-look^="christmas-"], [data-look^="winter-"])'
    for rule in (f":root{both} body > .season-fx .sn-snow,", f".look-swatch{both} .sn-snow {{ display: block; }}",
                 f":root{both} {{\n  --sn-frost:", f":where(:root{both} .wrap) .card::after {{",
                 f":where(:root{both} .wrap) .card::before {{",
                 # the frost is placed against its own card, and darker on light glass
                 f":where(:root{both} .wrap) .card {{ position: relative; }}",
                 f':root{both}:is([data-theme="light"], [data-theme="soft"]) {{\n  --sn-frost:'):
        assert rule in CSS, rule
    assert '.look-swatch[data-look^="winter-"] .look-mark,' in CSS, "winter's Settings tiles lose their snowflake"
    glows = re.search(r"([^{}]*)body > \.season-fx \.sn-lights \{ display: block; \}", CSS).group(1)
    assert "winter-" in glows, "the cozy cabin's windows never glow"
    strands = [ln for ln in CSS.splitlines() if "--sn-strand" in ln]
    assert strands and not any("winter-" in ln for ln in strands)
    hung = [b for sel, b in re.findall(r"([^{}]*)\{([^{}]*)\}", CSS) if 'winter-"' in sel and ".topbar::" in sel and "url(" in b]
    assert hung and all("icicles.webp" in b for b in hung), "winter hangs ice where the lights were"
    assert re.search(r'\[data-look\^="winter-"\] \.season-mark,[^{]*\{ --mark: url\("seasons/snowflake\.svg"\)', CSS)
    clipped = re.search(r":where\(:root:is\(([^)]*)\) \.wrap\) \.card\.wx::before \{ display: none; \}", CSS).group(1)
    assert "winter-" in clipped, "the weather card clips, so a drift on it would be cut in half"


def test_only_the_total_at_the_top_is_a_circle():
    """Two totals in circles beside each person's circle read as random numbers
    (owner, 2026-12-22), so a person's own number stays a plain figure."""
    css = re.sub(r"/\*.*?\*/", "", CSS, flags=re.S)
    seen = 0
    for sels, body in re.findall(r"([^{}]+)\{([^{}]*)\}", css):
        for sel in sels.split(","):
            if re.search(r"\.now-(who|whos|count)\b.*[\s>]i(::?[\w-]+)?$", sel.strip()):
                seen += 1
                assert not re.search(r"background|border|outline|box-shadow", body), sel.strip()
    assert seen >= 2, "the rules for a person's number moved; point this test at them"


def test_no_text_is_smaller_than_twelve_pixels():
    """The wall is read from across a kitchen. The exceptions are the numbers
    struck on the 26px gold seal (a drawing) and the phone's tab labels, where
    six words share 360px."""
    small = []
    for sel, body in re.findall(r"([^{}]+)\{([^{}]*)\}", re.sub(r"/\*.*?\*/", "", CSS, flags=re.S)):
        for px in re.findall(r"font(?:-size)?\s*:[^;]*?([\d.]+)px", body):
            if float(px) < 12:
                small.append((sel.strip().splitlines()[-1].strip(), float(px)))
    # the seal again, on the card's two-line head (a 20px seal on the streak
    # line) and for a four-figure streak on the opened page
    two = ".person-card:not(.slim, .on-page) .ph-l2 .badge"
    assert sorted(small) == [(".badge", 9.5), (".badge i", 8.5), (".badge.long", 7.5),
                             (".on-page .ph-l2 .badge.long", 9.5), (two, 8.0), (two + ".long", 7.0),
                             (':root:not([data-layout="desktop"]) .tab-btn', 11.0)]


def test_one_type_family_form_controls_included():
    """Browsers give buttons and inputs Arial of their own, and half the wall's
    labels were set in a typewriter face: three families on one screen."""
    assert "button, input, select, textarea { font-family: inherit; }" in CSS
    assert "--mono" not in CSS
    other = []
    for sel, body in re.findall(r"([^{}]+)\{([^{}]*)\}", re.sub(r"/\*.*?\*/", "", CSS, flags=re.S)):
        for prop, val in re.findall(r"(?<![-\w])(font|font-family)\s*:\s*([^;]+)", body):
            if "var(--sans" not in val and val.strip() != "inherit":
                other.append((sel.strip().splitlines()[-1].strip(), val.strip().split(",")[0]))
    assert other == []


def test_quiet_text_still_reads_on_every_theme():
    """--dim and --faint label nearly everything. Both meet 4.5:1 on the card
    and on the tiles inside it, in every theme's own block."""
    blocks = [b for b in re.findall(r"\{([^{}]*)\}", CSS) if re.search(r"--surface:", b)]
    assert len(blocks) == 6, "light, dark (chosen, and by the system), soft, grey, black"
    for b in blocks:
        t = {k: re.search(rf"{k}:\s*(#[0-9A-Fa-f]{{6}});", b).group(1)
             for k in ("--surface", "--surface-2", "--dim", "--faint")}
        for ink in ("--dim", "--faint"):
            for bg in ("--surface", "--surface-2"):
                assert _contrast_ratio(t[ink], t[bg]) >= 4.5, (ink, bg, t)


def test_idle_cards_shrink_on_the_wall_only():
    """Nothing running needs a line, not a card. A phone's Laundry tab has
    nothing else on it, so the short form stays inside the wall's block."""
    wall = [CSS[m.start():CSS.index("\n}\n", m.start())] for m in re.finditer(r"@media \(min-width: 1001px\) \{", CSS)]
    block = next(b for b in wall if ".ln-rest" in b)
    assert ".pr-rest .pr-ring, .pr-rest .pr-temps, .pr-rest .pr-ams { display: none; }" in block
    assert '.ln-rest .ln-sub:empty::before { content: "idle"; }' in block, "no last load: the line would say nothing"
    assert CSS.count(".ln-rest") == block.count(".ln-rest") and CSS.count(".pr-rest") == block.count(".pr-rest")


def test_the_wall_calendar_box_holds_its_glass_and_leaves_phones_alone():
    """A seasonal look paints each card's glass as a fixed picture, which
    overflow does not cut: without the clip-path the days below the box's edge
    painted over the to-dos. A transform or filter would slide the picture."""
    rule = _css_rule(".cal-box.is-boxed .cal-scroll")
    assert "clip-path: inset(" in rule and "overflow-y: auto" in rule and "overscroll-behavior: contain" in rule
    for sel in (".cal-box", ".cal-box.is-boxed .cal-scroll", ".cal-box.is-boxed .cal-days"):
        assert not re.search(r"(?<!-)\b(transform|filter|backdrop-filter|contain|will-change)\s*:", _css_rule(sel)), sel
    # only hub.js fitCalendar boxes it (hub-dom.test.mjs has the phone case)
    assert ".cal-more { display: none; }" in CSS
    assert "min-height: 44px" in _css_rule(".cal-box.is-boxed .cal-more:not([hidden])")


def test_the_wall_columns_agree_in_css_and_js():
    """hub.js rebuilds the columns the stylesheet starts with; two sets of
    widths would make the wall jump on its first poll. Chores stay 360px."""
    want = re.search(r"\.hub-grid \{.*?grid-template-columns: ([^;]+);", CSS, re.S).group(1)
    body = HUB[HUB.index("function applyWallLayout"):]
    assert " ".join(re.findall(r"cols\.push\(\{ w: '([^']+)'", body)[:4]) == want
    assert want.startswith("360px ")


def test_a_done_chore_on_two_lines_is_struck_on_both():
    """First evening on the real wall (2026-12-21): one bar across a two-line
    name ran between the lines. The strike belongs to the inline text."""
    assert ".chore-row.done .chore-title::after" not in CSS
    rule = re.search(r"\.chore-row\.done \.chore-title > span \{([^}]*)\}", CSS).group(1)
    assert "no-repeat 0 58% / 100% 2px" in rule and "display" not in rule
    assert '<span class="chore-title"><span>${escapeHtml(ch.title)}</span></span>' in HUB
    # it used to sweep in, and swept again on every repaint of the card
    assert "strike-sweep" not in CSS and "animation" not in rule
    # a navy custom color on a dark card struck nothing: the line leans to the ink
    assert "--strike: color-mix(in srgb, var(--pc, var(--good)) 62%, var(--ink));" in rule
    assert "linear-gradient(var(--strike), var(--strike))" in rule


def test_the_printer_line_wraps_instead_of_losing_its_end():
    # the line itself wraps; in the redrawn card each of its pieces stays whole and the line breaks between them
    for sel in (".pr-line", ".printer.pr-live .pr-line"):
        line = _rule(sel)
        assert "nowrap" not in line and "ellipsis" not in line and "overflow: hidden" not in line, "the time left was cut off"
    assert "flex-wrap: wrap" in _rule(".printer.pr-live .pr-line")


def test_right_now_line_static_guards():
    index = (STATIC / "index.html").read_text()
    assert index.index("common.js?v=") < index.index("now.js?v=") < index.index("hub.js?v=")
    assert re.search(r'<div class="now-line" id="now" role="group" aria-label="Right now" hidden>', index)
    # off or empty, it is gone and the clock keeps its place at the right
    assert ".now-line[hidden], body.integ-off-right_now .now-line { display: none; }" in CSS
    assert "body.integ-off-right_now .now-line + .spacer { display: block; }" in CSS
    assert "min-height: 44px" in _css_rule(".now-item")
    # a phone shows it on the Chores tab only, two entries at most
    phone = CSS[CSS.index(".now-crit .now-text"):CSS.index(".year-review {")]
    assert re.search(r'\.now-item:nth-child\(n\+3\),\s*:root:not\(\[data-layout="desktop"\]\) '
                     r'body:not\(\[data-tab="chores"\]\) \.now-line \{ display: none; \}', phone)
    assert ".topbar .wordmark { flex: 1000 1 0; max-width: max-content; }" in phone, "the gear drops a row"
    # only a long event title may shrink
    assert '.now-item:not([data-now="event"]) { flex-shrink: 0; }' in CSS
    # it counts down between polls
    assert "setInterval(nowBeat, 30000)" in HUB and "renderStep('renderNow'" in HUB


def test_year_row_is_readable_over_a_holiday_photo():
    """On a phone the row sits right on the scene; a see-through tint left its
    words lost in the Christmas picture."""
    assert ".yr-row { background: color-mix(in srgb, var(--warn) 14%, var(--surface)); }" in CSS


def _mix(hex_, keep):
    return "#" + "".join(f"{round(int(hex_[i:i + 2], 16) * keep):02x}" for i in (1, 3, 5))


def test_light_themes_deepen_colored_words():
    """Light and Soft: green, amber and accent words, and people's names, read
    at 4.5 to 1 on the card. Bright colors as text were 2 to 3 to 1."""
    rule = re.search(r':root:is\(\[data-theme="light"\], \[data-theme="soft"\]\) \{([^}]*)\}', CSS).group(1)
    keep = {int(n) for n in re.findall(r"(\d+)%", rule)}
    assert len(keep) == 1 and rule.count("color-mix") == 3 and "--name-mix" in rule
    k = keep.pop() / 100
    for card, colors in (("#FFFFFF", ("#17A672", "#D98A15", "#0E9BCF", "#7A5AF0")),
                         ("#F7F3EB", ("#178A63", "#C07C15", "#0E9BCF", "#7A5AF0"))):
        for c in colors:
            assert _contrast_ratio(_mix(c, k), card) >= 4.5, (c, card)
    assert ".pname.pname { color: color-mix(in srgb, var(--pn, var(--ink)) var(--name-mix), #000); }" in CSS
    fill = int(re.search(r"--accent-fill: color-mix\(in srgb, var\(--accent\) (\d+)%", CSS).group(1)) / 100
    for c in ("#0E9BCF", "#D98A15", "#7A5AF0", "#17A672"):
        assert _contrast_ratio(_mix(c, fill), "#FFFFFF") >= 4.5, c
    assert not re.search(r"(?<![-\w])color: ?var\(--(good|warn|accent)\)", CSS), "use the -text color for words"


def test_six_week_month_fits_the_wall():
    """A 1080px wall leaves about 860px for the weeks (132 down to the grid,
    38 of day names, the edge under it). Six weeks still get three rows each
    there, and monthLanes (common.js) never hands out more than fits: its own
    tests pin that. Here: the stylesheet lets a week shrink no further than its
    rows, so a month that is too tall scrolls instead of crushing its words."""
    js = (STATIC / "common.js").read_text()
    head = int(re.search(r"const MONTH_HEAD = (\d+);", js).group(1))
    lane = int(re.search(r"const MONTH_LANE = (\d+);", js).group(1))
    room = int(re.search(r"const MONTH_ROOM = (\d+);", js).group(1))
    assert 132 + 38 + room + 24 <= 1080
    assert 6 * (head + 3 * lane) <= room
    week = CSS[CSS.index(".mg-week {"):]
    assert "flex: 1 0 auto;" in week[:week.index("}")]


def test_phone_buttons_are_44px():
    rules = re.findall(r':root:not\(\[data-layout="desktop"\]\) :is\(([^)]*)\) \{ ([^}]*min-height: 44px;) \}', CSS)
    names = ", ".join(r[0] for r in rules)
    for sel in (".wall-gear", ".ev-close", ".chore-close", ".cal-nav-btn", ".swatch", ".cal-ev", ".seg-btn", ".overlay-home", ".todo-add input"):
        assert sel in names, sel


def test_a_long_header_title_wraps_on_a_phone():
    phone = CSS[CSS.index(".now-crit .now-text"):CSS.index(".year-review {")]
    rule = phone[phone.index(':root:not([data-layout="desktop"]) .now-item b {'):]
    rule = rule[:rule.index("}")]
    assert "white-space: normal" in rule and "-webkit-line-clamp: 2" in rule


def test_header_line_styles_stay_off_the_trip_banner():
    """The line's class was a bare `now`, which the trip banner and the backup
    chips also wear for "on right now": on a phone the banner fell below every
    card and stretched. The bare word may only narrow another class."""
    bare = re.findall(r"(?<![\w-])\.now(?![\w-])", re.sub(r"/\*.*?\*/", "", CSS, flags=re.S))
    assert bare == [], "a bare .now rule hits the trip banner too"
    assert ".trip-banner.now {" in CSS and ".chip.now {" in CSS
    assert '<div class="now-line" id="now"' in (STATIC / "index.html").read_text()


def test_evening_fold_row_is_a_full_tap_target_on_phones():
    """The folded line opens to undo a tick, so it is a real button with a 44px
    floor; only the wall's compact block may shorten it."""
    base = CSS[CSS.index(".fold-row {"):]
    assert "min-height: 44px" in base[:base.index("}")]
    i = CSS.index("  .fold-row { min-height: 34px; }")
    assert CSS.rindex("@media", 0, i) == CSS.rindex("@media (min-width: 1001px)", 0, i)


def test_all_done_ring_yields_to_gold_and_survives_the_celebration():
    """Same weight, so the later rule wins. And the finishing flash must not
    fade the ring to nothing before it snaps back (review, 2026-12-21)."""
    assert CSS.index(".person-card.card-done {") < CSS.index(".person-card.card-gold {")
    both = CSS[CSS.index(".person-card.card-near.card-done {"):]
    assert "var(--pc" in both[:both.index("}")] and "var(--warn)" in both[:both.index("}")]
    flash = CSS[CSS.index("@keyframes celebrate {"):]
    assert "100%" not in flash[:flash.index("\n}")] and "none" not in flash[:flash.index("\n}")]


def test_the_gold_cards_motion_is_cheap_in_step_and_can_be_stopped():
    """The wall is modest hardware and redraws the card on every poll: only
    transform and opacity move, each loop divides the clock it starts from, a
    tap goes through, and night and reduced motion leave only the still ring
    and the gold name. The ring is the layer's own ::before, never the card's,
    which the holiday looks paint."""
    loop = int(re.search(r"const GOLD_LOOP_S = (\d+);", COMMON).group(1))
    used = re.findall(r"animation: (gold-[a-z]+) (\d+)s ([^;]*);", CSS)
    assert {n for n, *_ in used} == {"gold-breathe", "gold-run", "gold-twinkle"}
    for name, secs, rest in used:
        assert loop % int(secs) == 0 and "var(--gt)" in rest, name
        frames = re.sub(r"@keyframes [a-z-]+", "", _block(f"@keyframes {name} "))
        assert set(re.findall(r"([a-z-]+)\s*:", frames)) <= {"transform", "opacity"}, name
    assert "pointer-events: none" in _css_rule(".gold-fx")
    ring = _css_rule(".gold-fx::before")
    assert "mask:" in ring and "animation" not in ring
    # unguarded, a browser that can't cut the middle out would paint gold over the card
    assert ".gold-fx::before" in _block("@supports (mask-composite: exclude) or (-webkit-mask-composite: xor)")
    assert not re.search(r"\.card-gold[^{,]*::(before|after)\s*[{,]", CSS.replace(".person-head::before", ""))
    moving = ".gold-fx::after, .gold-fx > * { display: none; }"
    assert f".is-night {moving.replace(', ', ', .is-night ')}" in CSS
    assert f"  {moving}" in _block("@media (prefers-reduced-motion: reduce) {\n  /* kill every transition")


def test_the_gold_cards_sparkles_stay_inside_a_phones_side_padding():
    """The phone page and the chores page scroll in their own boxes, so a
    sparkle past their padding would let the page slide sideways."""
    phone = ':root:not([data-layout="desktop"]) '
    pad = lambda box: int(re.search(r"padding: \d+(?:px)? (\d+)px", CSS[CSS.index(phone + box + " {"):]).group(1))
    pads = [pad(".wrap"), pad(".overlay-panel")]
    assert pads == [14, 12]
    halo = int(re.search(r"inset: -(\d+)%", _css_rule(".gold-fx i::before")).group(1)) / 100
    small = re.search(re.escape(phone) + r"\.gold-fx i:nth-of-type\(-n\+2\) \{ --sz: (\d+)px; \}", CSS)
    sizes = {int(n): int(sz) for n, sz in re.findall(r"\n\.gold-fx i:nth-of-type\((\d)\) \{[^}]*--sz: (\d+)px", CSS)}
    assert sorted(sizes) == [1, 2, 3, 4, 5, 6]
    sizes[1] = sizes[2] = int(small.group(1))
    for n, sz in sizes.items():
        assert sz / 2 + sz * halo <= min(pads), n


# the name (top and bottom of its gradient) and the words of the strip
GOLD_WORDS = {"pale": ("#805200", "#6E4400", "#7A4D00"), "dark": ("#FFEFB5", "#F3BB33", "#F8CC55")}


def test_gold_words_can_be_read():
    """Deep gold on a pale card, dark ink on the gold band, and a name drawn
    as a gradient only where that works and only off the band."""
    for word in GOLD_WORDS["pale"]:
        assert word in CSS and _contrast_ratio(word, "#FFFFFF") >= 4.5, word
    pale = ':root:is([data-theme="light"], [data-theme="soft"]) .person-card.card-gold '
    assert pale + ":is(.moment-replay b, .moment-replay span) { color: #7A4D00; }" in CSS
    assert "--pci: #382400;" in _css_rule(".person-card.card-gold.card-done.has-ink .person-head")
    band = _css_rule(".person-card.card-gold.card-done.has-ink .person-head::before")
    for gold in ("#F3BA33", "#FFE596", "#F6C648", "#EEB12C"):
        assert gold in band and _contrast_ratio("#382400", gold) >= 4.5, gold
    clear = [m.group(1) for m in re.finditer(r"([^{}]+)\{[^{}]*color: transparent; background[^{}]*\}", CSS) if ".card-gold" in m.group(1)]
    guarded = _block("@supports (background-clip: text) {\n  :root .person-card.card-gold")
    assert len(clear) == 2
    for sel in clear:
        assert ":not(.card-done.has-ink)" in sel and sel.strip().split("{")[-1].strip() in guarded


def test_evening_moves_the_highlight_to_tomorrow():
    assert ".cal-day.is-over .cal-dayhead { background: none; border-bottom-color: var(--edge); }" in CSS
    assert ".cal-day.is-over .cal-dayhead .cal-daynum { background: var(--edge); color: var(--ink); }" in CSS
    assert ".cal-day.is-over .cal-dayhead .cal-dayname { color: var(--dim); }" in CSS
    assert ".cal-day.is-next .cal-gut .cal-daynum { background: var(--accent-fill); color: var(--accent-ink); }" in CSS
    assert ".cal-day.is-next .cal-gut .cal-dayname { color: var(--accent-text); font-weight: 700; }" in CSS


def test_summers_seeds_and_fireflies_stay_far_still_when_asked_and_few_on_a_phone():
    """Both live only in the photo layer, behind every card, go when the wall is
    dim or motion is off, and thin out on a phone. Fireflies wait for dusk."""
    _, stopped, hidden = _last_reduced_motion_selectors()
    look = ':root[data-look]:not([data-look="none"])'
    assert not re.search(r"\.season-fx[^{},]*\.sn-(seed|fl[yi])", CSS)
    assert {f"{look} body > .season .sn-seeds", f"{look} body > .season .sn-flies"} <= hidden
    assert {".sn-seed", ".sn-seed b", ".sn-fly", ".sn-fly b"} <= stopped
    for one, most in ((".sn-seeds.back .sn-seed", 6), (".sn-flies.back .sn-fly", 13)):
        assert f"{one}:nth-child(n+{most}) {{ display: none; }}" in CSS
    for layer in (".sn-seeds", ".sn-flies"):
        assert f"{layer} {{ display: none; position: absolute; inset: 0;" in CSS, "no other season shows them"
        assert f"{look} body.is-night > .season {layer} {{ display: none; }}" in CSS
    for still in (".sn-seeds.still .sn-seed", ".sn-seeds.still .sn-seed b", ".sn-flies.still .sn-fly", ".sn-flies.still .sn-fly b"):
        assert f".look-swatch {still} {{ animation: none;" in CSS
    assert "opacity: var(--sn-dusk, var(--sn-pm, 0));" in _css_rule(".sn-flies")
    # a Settings picture answers for its own look, never for the wall's
    assert ".look-swatch { --sn-dusk: 0; }" in CSS
    dusk = re.search(r":root:is\(([^()]*)\) \{ --sn-dusk: 1; \}", CSS).group(1)
    assert f".look-swatch:is({dusk}) {{ --sn-dusk: 1; }}" in CSS
    # by day a daylight picture draws none at all: 36 of them moving unseen is waste
    assert f":root:not([data-eve], {dusk}) body > .season .sn-flies {{ display: none; }}" in CSS
    named = re.findall(r'data-look="([^"]+)"', dusk)
    assert named == ["summer-lake-dock", "summer-firefly-meadow", "summer-campfire-lake", "summer-backyard-lights",
                     "july-lake-fireworks", "july-town-fireworks", "july-sparkler-table", "july-beach-fireworks"]
    # and what turns them on, on the wall and in Settings
    both = ':is([data-look^="summer-"], [data-look^="july-"])'
    assert f":root{both} body > .season .sn-flies,\n.look-swatch{both} .sn-flies {{ display: block; }}" in CSS
    on = re.search(r":root:is\(([^()]*)\) body > \.season \.sn-seeds,\n\.look-swatch:is\(([^()]*)\) \.sn-seeds \{ display: block; \}", CSS)
    assert on and on.group(1) == on.group(2)
    assert re.findall(r'data-look="([^"]+)"', on.group(1)) == [
        "summer-sunflower-field", "summer-porch-lemonade", "summer-lavender-sunset", "summer-mountain-wildflowers"]


def test_summer_and_july_are_in_the_rules_the_seasons_share():
    """Each of these is a list of seasons in one selector: a season left out just
    looks plainer, with nothing broken to notice."""
    both = ('[data-look^="summer-"]', '[data-look^="july-"]')
    glow = re.search(r"([^{}]*)body > \.season-fx \.sn-lights \{ display: block; \}", CSS).group(1)
    burst = re.search(r"([^{}]*)body > \.season-fx \.sn-burst-glow \{ display: block; \}", CSS).group(1)
    far = re.findall(r":where\(:root:is\(([^()]*)\)\) \.far \.topbar::(?:before|after)", CSS)
    assert len(far) == 2, "the far view's string is two rules"
    for season in both:
        assert season in glow, f"{season}: the photo's own lights never glow"
        assert all(season in f for f in far), f"{season}: no string on the far view"
    assert both[1] in burst and both[0] not in burst
    for season, art in (("summer", "lights-summer-strand.svg"), ("july", "lights-july-strand.svg")):
        assert f':root[data-look^="{season}-"] {{ --sn-strand: url("seasons/{art}")' in CSS
    assert ':root[data-look^="summer-"] .wn-bird b { background: url("seasons/finch.webp")' in CSS


def test_the_autumn_garlands_are_cut_clean_and_hold_still():
    from PIL import Image
    for season, art in (("fall", "leaf-garland"), ("thanksgiving", "harvest-garland")):
        rules = [b for sel, b in re.findall(r"\n(:where\(:root[^{}]*?\.topbar::after) \{([^}]*)\}", CSS)
                 if f'"{season}-"' in sel and ".far" not in sel]
        assert any(f"seasons/{art}.webp" in b for b in rules), f"{season} hangs no garland"
        assert not any("animation" in b for b in rules), "a garland does not sway"
        im = Image.open(STATIC / f"seasons/{art}.webp").convert("RGBA")
        assert (STATIC / f"seasons/{art}.webp").stat().st_size < 60_000
        # black shut in between leaves and cord was background, not garland
        solid_black = sum(1 for r, g, b, a in im.getdata() if a > 200 and max(r, g, b) < 14)
        assert solid_black < im.width * im.height * 0.004, f"{art} kept {solid_black} black pixels"


def test_the_autumn_garlands_show_at_their_own_size_on_every_screen():
    from PIL import Image
    for season, art, phone, far in (("fall", "leaf-garland", 144, 311), ("thanksgiving", "harvest-garland", 271, 586)):
        w, h = Image.open(STATIC / f"seasons/{art}.webp").size
        assert abs(w / h - phone / 25) < 0.1 and abs(w / h - far / 54) < 0.1, f"{art} would be squashed"
        assert f':root:not([data-layout="desktop"])[data-look^="{season}-"] .topbar::after {{ height: 25px; background-size: {phone}px 25px; }}' in CSS
        assert f':where(:root[data-look^="{season}-"]) .far .topbar::after {{ left: 0; right: 0; top: -10px; height: 54px; background-size: {far}px 54px; }}' in CSS


def test_fall_glows_on_the_dark_themes_and_halloween_keeps_its_dusk_on_the_light_ones():
    for first, color in ((':root[data-look^="fall-"]:is([data-theme="dark"], [data-theme="grey"], [data-theme="black"])', "rgba(255,186,70,"),
                         (':root[data-look^="halloween-"]:is([data-theme="light"], [data-theme="soft"])', "rgba(84,24,104,")):
        rule = next(b for sel, b in re.findall(r"([^{}]+)\{([^{}]*)\}", CSS) if first in sel and "--sn-haze" in b)
        assert "--sn-haze:radial-gradient" in rule and color in rule


def test_halloweens_fog_and_eyes_stay_out_of_the_way():
    """Fog drifts only in the photo layer, holds still at night and with reduced
    motion; the eyes live in the front layer, which both already take away."""
    assert '<span class="sn-fog"></span>' in HUB and not re.search(r"\.season-fx[^{},]*\.sn-fog", CSS)
    fog = re.search(r"\n\.sn-fog \{([^}]*)\}", CSS).group(1)
    assert float(re.search(r"animation: sn-fog (\d+)s", fog).group(1)) >= 90 and "filter" not in fog
    assert int(re.search(r"height: (\d+)px", fog).group(1)) + int(re.search(r"bottom: (-\d+)px", fog).group(1)) <= 125
    assert ".is-night .sn-fog { animation-play-state: paused; }" in CSS
    assert ".look-swatch .sn-fog { animation: none;" in CSS
    _, stopped, _ = _last_reduced_motion_selectors()
    assert ".sn-fog" in stopped
    # one tile of travel, so it never jumps when it starts over
    tile = re.search(r"/ (\d+)px 100% repeat-x", fog).group(1)
    assert f"@keyframes sn-fog {{ from {{ transform: translate3d(-{tile}px, 0, 0); }} to {{ transform: none; }} }}" in CSS
    assert ".sn-eyes { display: none;" in CSS
    assert ':root[data-look^="halloween-"] body > .season-fx .sn-eyes { display: block; }' in CSS
    size = re.search(r"\.sn-eyes \{[^}]*width: (\d+)px; height: (\d+)px;", CSS).groups()
    assert "WN_EYES_W = %s, WN_EYES_H = %s;" % size in (STATIC / "winter.js").read_text()


def test_nothing_falls_or_flies_inside_a_room_in_the_photo():
    """A kitchen table and a window seat: no leaves, geese or rain in the photo itself."""
    rooms = '[data-look="fall-reading-nook"], [data-look="thanksgiving-harvest-table"], [data-look="thanksgiving-pie-window"]'
    rule = f":root:is({rooms}) body > .season :is(.sn-leaves, .sn-flock) {{ display: none; }}"
    assert rule in CSS
    for shown in (':root[data-look^="thanksgiving-"] body > .season .sn-leaves,', ':root[data-look^="thanksgiving-"] body > .season .sn-flock,'):
        assert CSS.index(shown) < CSS.index(rule), "the same weight, so it has to come later"
    for ln in CSS.splitlines():
        if '[data-sky="rain"]' in ln and '[data-look^="fall-"]' in ln:
            assert rooms in ln, "rain indoors: " + ln[:120]


def test_the_photos_lights_glow_in_every_season_that_has_them():
    glow = re.search(r"([^{}]*)body > \.season-fx \.sn-lights \{ display: block; \}", CSS).group(1)
    theme = (STATIC / "theme.js").read_text()
    lit = {m.group(1) for m in re.finditer(r'id: "([a-z]+)-[a-z-]+", name: [^\n]*\n\s+light: \{', theme)}
    assert {"halloween", "thanksgiving", "fall"} <= lit
    for season in lit:
        assert f'[data-look^="{season}-"]' in glow, f"{season}: the photo's own lights never glow"


def test_new_year_static_guards():
    index = (STATIC / "index.html").read_text()
    assert index.index("streak.js?v=") < index.index("newyear.js?v=") < index.index("far.js?v="), "it draws with streak.js's fireworks"
    for one in ('id="ny-moment"', 'id="ny-canvas"', 'id="ny-words"'):
        assert index.count(one) == 1, one
    closers = re.search(r"const MODAL_CLOSERS = \{(.*?)\n\};", HUB, re.S).group(1)
    assert "'ny-moment'" in closers
    assert "e.target.closest('#ny-moment')" in HUB and "nyTick()" in HUB and "nySky()" in HUB
    assert "go === 'newyear'" in HUB
    # midnight comes inside the dim hours: its own screen is not dimmed, and the
    # week's fireworks are off then
    assert ".is-night > .ny-moment { filter: none; }" in CSS
    assert '.sn-burst { display: none; position: absolute; }' in CSS
    assert ':root:is([data-look^="newyear-"], [data-look^="july-"]) body:not(.is-night) > .season .sn-burst { display: block; }' in CSS
    _, _, hidden = _last_reduced_motion_selectors()
    for look in ("newyear-", "july-"):
        assert f':root[data-look^="{look}"] body:not(.is-night) > .season .sn-burst' in hidden
    assert "backdrop-filter" not in _css_rule(".ny-moment")


def test_the_days_light_and_weather_static_guards():
    index = (STATIC / "index.html").read_text()
    assert index.index("sky.js?v=") < index.index("hub.js?v=")
    # light the picture, never the card: under the glass it took small gray
    # words below 4.5 to 1. Live glass (a phone, an iPad) would pick it up.
    assert [s for sels, body, _ in _rules() if "var(--sn-day)" in body for s in sels] == [
        ':root[data-look]:not([data-look="none"]) body > .season']
    lit = re.search(r'@supports not \(-webkit-touch-callout: none\) \{\s*/\*[^*]*\*/\s*:root\.glass-panes\[data-look\]'
                    r':not\(\[data-look="none"\]\) \{\s*--sn-day:([^;]*);', CSS)
    assert lit and "var(--sn-am" in lit.group(1) and "var(--sn-pm" in lit.group(1)
    off = (':root:not([data-layout="desktop"])[data-look]:not([data-look="none"]) '
           '{ --sn-day: linear-gradient(transparent, transparent), linear-gradient(transparent, transparent); }')
    # it warms what is lit and leaves black black: laid flat it turned every
    # night sky brown after sunset. The blend goes by position, so the light is
    # always the first two layers and a haze of one to three keeps to normal.
    scene = [body for sels, body, _ in _rules() if "var(--sn-day)" in body][0]
    assert "background: var(--sn-day), var(--sn-haze," in scene
    assert "background-blend-mode: soft-light, soft-light, normal, normal, normal, normal, normal, normal;" in scene
    layers = [re.sub(r"\([^()]*\)", "", re.sub(r"\([^()]*\)", "", re.sub(r"\([^()]*\)", "", d)))
              for d in re.findall(r"--sn-day:\s*([^;]*);", CSS)]
    assert len(layers) == 3 and all(d.count("linear-gradient") == 2 for d in layers), layers
    # after the shorthand, so nothing in it can put the blend back to normal
    assert scene.index("background: var(--sn-day)") < scene.index("background-blend-mode:")
    # eight blends: two for the light, up to three of haze, wash, photo, ground.
    # One layer too many and the list starts over, on the photo itself.
    hazes = re.findall(r"--sn-haze:\s*([^;]*);", CSS)
    assert hazes and all(1 <= h.count("gradient(") <= 3 for h in hazes), hazes
    phone = re.findall(r"@media \(max-width: 1000px\) \{((?:[^{}]|\{[^{}]*\})*)\}", CSS)
    assert sum(off in block for block in phone) == 1
    assert CSS.index(off) > lit.start(), "equal weight, so the phone's rule must come later"
    assert sum(':root:not([data-layout="desktop"]) .sn-streak:nth-child(n+17) { display: none; }' in b for b in phone) == 1
    assert "body > .season-fx .sn-lights { opacity: calc(.78 + .22 * var(--sn-pm, 1)); }" in CSS


def test_real_weather_shows_one_thing_and_keeps_calm_screens_still():
    warm = (':is([data-look^="fall-"], [data-look^="thanksgiving-"], [data-look^="spring-"], [data-look^="easter-"], [data-look^="summer-"], [data-look^="july-"])'
            ':not([data-look="spring-rain-window"], [data-look="fall-reading-nook"], [data-look="thanksgiving-harvest-table"], [data-look="thanksgiving-pie-window"])')
    start, _, _ = _last_reduced_motion_selectors()
    show = f':root[data-sky="rain"]{warm} body:not(.is-night) > .season .sn-rain'
    assert re.search(r"\n\.sn-rain \{ display: none;", CSS), "no rain unless it rains"
    assert show + " { display: block; }" in CSS and show + "," in CSS[start:]
    assert (':root:is([data-look^="christmas-"], [data-look^="winter-"]):not([data-sky="snow"]) '
            'body > .season .sn-snow.more { display: none; }') in CSS
    # what the rain replaces, and the wind's lean: awake screens with motion only
    moving = "\n".join(re.findall(r"@media \(prefers-reduced-motion: no-preference\) \{((?:[^{}]|\{[^{}]*\})*)\}", CSS))
    awake = "body:not(.is-night) > :is(.season, .season-fx) "
    assert f':root[data-sky="rain"]{warm} {awake}:is(.sn-leaves, .sn-petals, .sn-seeds, .sn-flies) {{ display: none; }}' in moving
    # snow clipped to a window must not lean: its clip leans too, into the room
    falling = awake + ":is(.sn-leaves, .sn-snow:not([data-where]), .sn-petals, .sn-seeds)"
    assert f'{falling} {{ transition: transform 12s ease-in-out; }}' in moving
    assert f':root[data-sky="wind"] {falling} {{ transform: skewX(-9deg); }}' in moving
    assert CSS.count('[data-sky="wind"]') == 1


def test_picture_moment_static_guards():
    index = (STATIC / "index.html").read_text()
    assert index.index("now.js?v=") < index.index("picture.js?v=") < index.index("hub.js?v=")
    look = ':root[data-look]:not([data-look="none"])'
    assert f"{look} body.pic .hub-grid > * {{ opacity: .04; transition: opacity 1.6s ease-in-out; }}" in CSS
    # the chores can still be made out: a tap there checks one off
    assert f"{look} body.pic .hub-grid > .people-col {{ opacity: .18; }}" in CSS
    assert not re.search(r"\.pic [^{}]*\{[^}]*(pointer-events|visibility|display|filter|transform)", CSS)
    start, _, _ = _last_reduced_motion_selectors()
    assert f"{look} .hub-grid > *, {look} body.pic .hub-grid > * {{ transition: none; }}" in CSS[start:]
    js = (STATIC / "picture.js").read_text()
    assert "preventDefault" not in js and "stopPropagation" not in js


def test_far_view_static_guards():
    index = (STATIC / "index.html").read_text()
    assert index.index("now.js?v=") < index.index("far.js?v=") < index.index("hub.js?v=")
    far = CSS[CSS.index("= the far view (far.js) ="):CSS.index("---- seasonal looks, reduced motion ----")]
    # the chores must not move when it comes up: their column and the space of
    # the top bar stay, and a tap in the same spot still hits the same chore
    assert ".far .topbar, .far .shead .act { visibility: hidden; }" in far
    assert '"people far tiles" auto / 360px ' in far
    assert "grid-template-columns: 360px " in _css_rule(".hub-grid")
    # the live cameras are the same tiles: moved ones would drop their video
    js = (STATIC / "far.js").read_text()
    assert not re.search(r"appendChild|insertBefore|iframe", js)
    assert not re.search(r"(?<!text-)transform|filter:", far), "it would unpin the glass"
    assert "document.addEventListener('click', farTap, true)" in js
    # its two boxes are in the page: farDraw gives up quietly without them
    for one in ('id="far"', 'id="far-text"', 'id="far-laundry"', 'class="people-col"', 'id="tiles"'):
        assert index.count(one) == 1, one
    assert ".far .far-card { grid-area: far; display: flex" in far
    # the names farTap knows a chore, a folded row and a person by
    for cls in ("chore-row", "fold-row", "person-head"):
        assert re.search(r'(class="|const cls = `)' + cls + r'\b', HUB) and f".people-col .{cls}" in js, cls


def test_winters_small_things_stay_off_words_cameras_night_and_reduced_motion():
    index = (STATIC / "index.html").read_text()
    assert index.index("winter.js?v=") < index.index("hub.js?v=")
    assert "winterTick()" in HUB
    # the twinkle and the drop live in the front layer, which night and reduced
    # motion already take away
    assert '<span class="wn-wink"></span><span class="wn-drop"></span><span class="sn-eyes"></span>\' : \'\')' in HUB
    assert ".wn-wink, .wn-drop { display: none;" in CSS
    lit = re.search(r"([^{}]*) body > \.season-fx \.wn-wink \{ display: block; \}", CSS).group(1)
    strand = re.search(r"([^{}]*)\.topbar::before,[^{}]*\{\s*content: \"\"; position: absolute; left: 16px", CSS)
    for season in ("christmas-", "newyear-", "halloween-", "summer-", "july-"):
        assert season in lit, f"{season} hangs lights that never twinkle"
    assert strand, "winter.js counts on the strand's left: 16px"
    assert ':root:is([data-look^="winter-"], [data-look^="spring-"], [data-look^="easter-"], [data-look^="summer-"]) body > .season-fx .wn-drop { display: block; }' in CSS
    # wnBird asks the drop whether the look is showing, so each season with a bird
    # needs both (summer's finch never came without it)
    birds = re.search(r":root:not\(([^()]*)\) \.wn-bird, \.is-night", CSS).group(1)
    assert f":root:is({birds}) body > .season-fx .wn-drop {{ display: block; }}" in CSS
    # the bird stands in a title row, outside that layer, so it needs its own
    assert ':root:not([data-look^="winter-"], [data-look^="spring-"], [data-look^="easter-"], [data-look^="summer-"]) .wn-bird, .is-night .wn-bird, .far .wn-bird { display: none; }' in CSS
    still = CSS[CSS.rindex("@media (prefers-reduced-motion: reduce)"):]
    assert "\n  .wn-bird { display: none; }" in still
    # beside the title it is under, taps pass through, and the card's edge hides it
    assert ".shead:has(> .wn-bird) { position: relative; }" in CSS
    assert ".wn-bird { position: absolute; width: 60px; height: 58px; overflow: hidden; pointer-events: none; }" in CSS
    # sizes winter.js repeats
    ice = re.search(r':where\(:root\[data-look\^="winter-"\]\) \.topbar::after \{([^}]*)\}', CSS).group(1)
    assert "left: 16px; right: 16px; top: calc(100% - 5px); height: 34px;" in ice
    assert "left: 16px; right: 16px; top: calc(100% - 5px); height: 42px;" in CSS
    assert "var(--sn-strand) 0 0 / auto 42px round" in CSS
    js = (STATIC / "winter.js").read_text()
    assert "WN_TIPS = { w: 400, h: 34," in js and "/ 400px 34px round no-repeat" in CSS
    assert "WN_BULBS = { w: 230, h: 42," in js
    assert "bottom right / var(--sn-frost-br, 150px) auto" in CSS
    assert ".wrap .card.person-card { --sn-frost-br: 150px; }" in CSS, "frost would grow over the bonus line"
    for art, most in (("icicles", 60_000), ("cardinal", 15_000), ("finch", 15_000), ("dandelion-seed", 8_000)):
        assert (STATIC / f"seasons/{art}.webp").stat().st_size < most


def test_special_days_add_one_thing_and_stand_down_with_the_rest():
    index = (STATIC / "index.html").read_text()
    assert index.index("days.js?v=") < index.index("hub.js?v=")
    assert "renderStep('dayTick'" in HUB
    js = (STATIC / "days.js").read_text()
    for name in ("first-fall", "halloween-night", "thanksgiving"):
        assert f"name: '{name}'" in js and f'[data-day="{name}"]' in CSS, f"{name} is on one side only"
    # the extras are the wall's, not a Settings tile's, and never more than double
    assert "seasonLeavesHtml(depth, true) + seasonHauntHtml(depth, true)" in HUB
    for piece, day, lanes in (("leaf", "first-fall", "leaves"), ("bat", "halloween-night", "haunt")):
        hide, show = f".sn-{piece}.extra {{ display: none; }}", f':where(:root[data-day="{day}"]) .sn-{piece}.extra {{ display: block; }}'
        assert CSS.index(hide) < CSS.index(show), "the same weight, so it has to come later"
        for n in (7, 8, 9):    # after the usual ones, so their places stay theirs
            assert f".sn-{lanes}.back .sn-{piece}.extra:nth-child({n}) {{" in CSS
            if piece == "leaf":   # where it rests with reduced motion
                assert re.search(rf"\.sn-leaves\.back \.sn-leaf\.extra:nth-child\({n}\) \{{[^}}]*--y:", CSS)
            front = ".sn-haunt.front " if piece == "bat" else "\n"
            assert f"{front}.sn-{piece}.extra:nth-child({n}) {{" in CSS
    # the lights breathe that night, but not on a dim wall or with reduced motion
    night = ':where(:root[data-day="halloween-night"][data-look^="halloween-"]) .topbar::before { animation: sn-strand-night'
    assert CSS.index("animation: sn-strand 3.8s") < CSS.index(night), "the same weight again"
    assert CSS.index(night) < CSS.index(".is-night .topbar::before { animation: none; opacity: .5; }")
    _, stopped, _ = _last_reduced_motion_selectors()
    assert '.sn-corner[data-piece="pie"] b' in stopped and '.sn-corner[data-piece="cake"] b' in stopped
    assert ".is-night .sn-corner[data-piece] b { animation: none; }" in CSS
    # and the spider waits half as long between visits
    drop = HUB[HUB.index("async function spiderDrop() {"):]
    assert "=== 'halloween-night' ? 0.5 : 1;\n    await snSleep(snRnd(40000, 110000) * eager);" in drop
    # Thanksgiving Day's light: a third layer up from the table, never a fourth
    haze = re.search(r':root\[data-day="thanksgiving"\]\[data-look\^="thanksgiving-"\] \{\s*--sn-haze:([^;]+);', CSS).group(1)
    assert haze.count("radial-gradient(") == 3 and "at 50% 100%" in haze
    assert ':root[data-look]:not([data-look="none"]) body > .season .sn-corner.on { display: block; }' in CSS
    assert 'url("seasons/pie.webp")' in CSS and 'url("seasons/steam.webp")' in CSS
    # the pie: the size days.js counts on, behind the cards, cut clean
    corner = re.search(r"\n\.sn-corner \{([^}]*)\}", CSS).group(1)
    assert "display: none;" in corner and "width: 300px; height: 230px;" in corner and "CORNER_W = 300, CORNER_H = 230" in js
    assert '<span class="sn-corner">' in HUB and ".season-fx .sn-corner" not in CSS
    from PIL import Image
    pieces = set(re.findall(r"'[a-z]+-': '([a-z]+)'", js[js.index("CORNER_PIECES = {"):js.index("CORNER_TOPS = {")])) | {"cake"}
    assert pieces == {"pumpkins", "lantern", "wheat", "gifts", "hats", "pine", "roses", "tulips", "eggs", "lemonade", "cake"}
    credits = (STATIC / "seasons/CREDITS.md").read_text()
    for name in pieces:
        rule = re.search(rf'\.sn-corner\[data-piece="{name}"\] i \{{([^}}]*)\}}', CSS)
        assert rule and f'url("seasons/corner-{name}.webp")' in rule.group(1), f"{name} has no picture"
        assert "--pw:" in rule.group(1) and "bottom:" in rule.group(1), f"{name} has no size or seat"
        assert f"`corner-{name}.webp`" in credits
    assert "z-index: 1" in re.search(r'\[data-piece="cake"\] i \{([^}]*)\}', CSS).group(1), "the balloons go behind the cake"
    # the day's own rules have to beat the plain ones they share a name with
    assert CSS.index(".sn-corner b { display: none;") < CSS.index('.sn-corner[data-piece="pie"] b { display: block;')
    for art, most in (("pie", 40_000), ("steam", 20_000), ("corner-balloons", 60_000), *((f"corner-{n}", 65_000) for n in sorted(pieces))):
        f = STATIC / f"seasons/{art}.webp"
        im = Image.open(f).convert("RGBA")
        assert f.stat().st_size < most and im.getpixel((0, 0))[3] == 0, f"{art} still has its black box"


def test_the_birthday_greeting_is_wired_and_cannot_push_the_clock():
    index = (STATIC / "index.html").read_text()
    assert index.index("bday.js?v=") < index.index("days.js?v=") < index.index("far.js?v=") < index.index("hub.js?v=")
    assert 'class="clock-sleeps day" id="clock-bday" hidden' in index, "it borrows the count's phone rules"
    assert "renderStep('bdayTick'" in HUB and "bdayTick: { label:" in HUB
    rule = re.search(r"\n#clock-bday:not\(\[hidden\]\) \{([^}]*)\}", CSS).group(1)
    assert "display: inline-block" in rule and "max-width: 420px" in rule and "text-overflow: ellipsis" in rule
    # a long name wraps on a phone; one line of it pushed the gear out of the bar
    phone = re.search(r':root:not\(\[data-layout="desktop"\]\) #clock-bday:not\(\[hidden\]\) \{([^}]*)\}', CSS).group(1)
    assert "max-width: 36vw" in phone and "white-space: normal" in phone and "-webkit-line-clamp: 2" in phone
    assert "display: -webkit-inline-box" in phone and "-webkit-box-orient: vertical" in phone, "the clamp needs both"
    far = (STATIC / "far.js").read_text()
    assert "${escapeHtml(bday)}" in far, "a calendar title is somebody else's text"


def test_the_sleigh_flies_only_for_christmas_and_not_when_dim_or_still():
    index = (STATIC / "index.html").read_text()
    assert index.index("xmas.js?v=") < index.index("far.js?v=") < index.index("hub.js?v="), "far.js says its words"
    assert 'id="clock-sleeps" hidden' in index
    assert "xmasTick()" in HUB
    # the front layer is what night and reduced motion already take away
    assert "depth === 'front' ? '<span class=\"sn-burst-glow\"></span><span class=\"sn-sleigh\"></span>'" in HUB
    css = (STATIC / "styles.css").read_text()
    assert ".sn-sleigh { display: none;" in css
    assert ':root[data-look^="christmas-"] body > .season-fx .sn-sleigh { display: block; }' in css
    assert (STATIC / "seasons/sleigh.webp").stat().st_size < 30_000
    # the count takes the phone's connection word only while nothing is wrong
    hide = [ln for ln in css.splitlines() if ".clock-sleeps:not([hidden])) .conn" in ln]
    assert len(hide) == 1 and '[data-conn="up"]:not([data-render="partial"]) .topbar:has(' in hide[0]


def test_hanging_strings_have_room_above_the_buttons():
    """Bulbs, icicles, hearts and eggs ran 3 to 6px into the buttons under them
    (owner, 2026-12-22). Sizes measured on the wall, a laptop and a phone: a full
    size string needs 30px under the bar, the slimmer blossom 26, the short phone
    swags 22."""
    room = {m.group(1): int(m.group(2)) for m in re.finditer(
        r"\n:where\(:root(\S.*?)\) \.topbar \{ margin-bottom: (\d+)px; \}", CSS)}
    for season, need in (("christmas", 30), ("newyear", 30), ("halloween", 30), ("winter", 30),
                         ("valentine", 30), ("birthday", 30), ("easter", 30), ("summer", 30), ("july", 30), ("spring", 26),
                         ("fall", 26), ("thanksgiving", 26)):
        got = [px for sel, px in room.items() if f'"{season}-"' in sel]
        assert got and min(got) >= need, f"{season} hangs into the buttons on the wall"
    # and the strings themselves stay the size that room was measured for
    for season, size in (("christmas", "top: calc(100% - 5px); height: 42px;"), ("winter", "top: calc(100% - 5px); height: 34px;"),
                         ("valentine", "top: calc(100% - 5px); height: 36px;"), ("birthday", "top: calc(100% - 5px); height: 34px;"), ("easter", "top: calc(100% - 5px); height: 34px;"),
                         ("spring", "top: calc(100% - 8px); height: 34px;"), ("fall", "top: calc(100% - 5px); height: 30px;"),
                         ("thanksgiving", "top: calc(100% - 5px); height: 30px;")):
        hang = [b for sel, b in re.findall(r"\n(:where\(:root[^{}]*?\.topbar::after) \{([^}]*)\}", CSS)
                if f'"{season}-"' in sel and ".far" not in sel and "content:" in b]
        assert hang and all(size in b for b in hang), f"{season}'s string changed size: measure its room again"
    assert "/ 179px 34px round" in CSS, "the eggs would stretch"
    phone = re.search(r"\[data-look\]:is\(([^()]*)\) \.topbar \{ margin-bottom: 30px; \}", CSS)
    assert phone, "the phone's full size strings lost their room"
    for season in ("christmas", "newyear", "halloween", "winter", "summer", "july"):
        assert f'"{season}-"' in phone.group(1), f"{season} hangs into the buttons on a phone"


def test_house_climate_fits_the_wall():
    """The owner's wall is 1080 tall and a season's lights take 20px of it. The
    laundry doors and the rooms give the room back on the wall only: a phone
    keeps the full doors and a humidity line of its own."""
    wall = re.search(r"@media \(min-width: 1001px\) \{\n  /\* sized so the whole house climate card.*?\n\}", CSS, re.S)
    assert wall, "the wall's fit rules moved"
    wall = wall.group(0)
    assert ".ln-door { width: 104px; height: 104px; }" in wall
    assert ".thermo { height: 40px; }" in wall
    assert ".room .rk { grid-area: 2 / 1 / 3 / 3; }" in wall
    assert ".room .rh { grid-area: 1 / 2;" in wall, "humidity shares the temperature's line"
    assert ".rmain { display: grid; grid-template-columns: minmax(0, 1fr) auto;" in wall
    before, later = CSS.split(wall)
    for sel in (".ln-door", ".thermo", ".rmain", ".room .rh", ".room .rk"):
        rule = re.compile(rf"(?m)^\s*{re.escape(sel)} \{{([^}}]*)\}}")
        assert not rule.search(later), f"a later {sel} rule would undo the fit"
        # outside the wall's block only the full-size rule is left, so a phone keeps it
        assert not re.search(r"display: grid|grid-area|104px|height: 40px", "".join(rule.findall(before))), sel


def test_glass_is_one_baked_picture_once_made():
    """A blended layer on a screen-sized fixed box, once per card, cost the wall's
    Firefox about ten times everything else it drew. Once hub.js has made one
    picture of the stack, the panes must paint only that."""
    baked = re.search(r":root\.glass-baked \.glass-pane:not\(\.glass-probe\)::before \{([^}]*)\}", CSS)
    assert baked, "the panes lost the rule that shows the one picture"
    body = " ".join(baked.group(1).split())
    assert body == "background: var(--sn-baked) 0 0 / 100% 100% no-repeat, var(--ground);", body
    # the class a scroll puts on what moves, its drawn-on parts too
    assert ".scroll-held, .scroll-held::before, .scroll-held::after { animation-play-state: paused !important; }" in CSS
    # the probe is a real pane, so it reads the very stack the panes paint; it is never shown and never baked
    assert ".glass-pane.glass-probe { display: none !important; }" in CSS
    assert "probe.className = 'glass-pane glass-probe';" in HUB
    assert CSS.index(".glass-pane::before {") < baked.start(), "the picture must come after the stack it replaces"
    # the front season layer is dealt out as the last child of <body>: the probe goes in before the page
    assert "document.body.insertBefore(probe, document.querySelector('.wrap'));" in HUB
    # the picture is the browser's own painting of the same CSS: every background longhand goes in
    for prop in ("background-image", "background-position", "background-size", "background-repeat",
                 "background-blend-mode", "background-color"):
        assert f"'{prop}'" in HUB[HUB.index("const GLASS_STACK"):HUB.index("let glassBakeKey")], prop


# --- chores makeover: the ring, the all-done band, the opened page ---------

def _block(start):
    """One whole @media or @keyframes block, from its opening text."""
    i = CSS.index(start)
    depth, j = 0, CSS.index("{", i)
    for k in range(j, len(CSS)):
        depth += {"{": 1, "}": -1}.get(CSS[k], 0)
        if depth == 0:
            return CSS[i:k + 1]
    raise AssertionError(start)


CHORE_MOTION = ("tick-pop", "check-ripple", "tick-settle", "band-sweep", "ring-land", "done-rise")


def test_chore_motion_moves_only_transform_and_opacity():
    for name in CHORE_MOTION:
        frames = _block(f"@keyframes {name} ")
        props = set(re.findall(r"([a-z-]+)\s*:", re.sub(r"@keyframes [a-z-]+", "", frames)))
        assert props <= {"transform", "opacity"}, (name, props)


def test_chore_motion_answers_a_tap_and_never_a_repaint():
    """A done row is drawn again on every poll. An animation on .done itself
    popped every check on the wall each minute; only the class a tap adds
    (tickJust) and the card's one celebration may move."""
    for sel, body in re.findall(r"([^{}]+)\{([^{}]*)\}", re.sub(r"/\*.*?\*/", "", CSS, flags=re.S)):
        m = re.search(r"animation:\s*([a-z-]+)", body)
        if not m or m.group(1) not in CHORE_MOTION:
            continue
        for one in sel.split(","):
            assert ".just-ticked" in one or ".card-celebrate" in one, one.strip()
    assert "just-ticked" not in re.sub(r"function tickJust[\s\S]*?\n}\n", "", HUB), "only tickJust adds it"
    assert "setTimeout(() => rows.forEach((r) => r.classList.remove('just-ticked')), 700)" in HUB


def test_chore_motion_stops_under_reduced_motion():
    still = _block("@media (prefers-reduced-motion: reduce) {\n  /* kill every transition")
    roster = still[:still.index("{ animation: none; }")]
    for sel, body in re.findall(r"([^{}]+)\{([^{}]*)\}", re.sub(r"/\*.*?\*/", "", CSS, flags=re.S)):
        m = re.search(r"animation:\s*([a-z-]+)", body)
        if m and m.group(1) in CHORE_MOTION:
            for one in sel.split(","):
                assert one.strip() + "," in roster or one.strip() + "\n" in roster, f"still moves: {one.strip()}"


def test_the_ring_carries_no_number_and_is_hidden_from_screen_readers():
    ring = COMMON[COMMON.index("function choreRingHtml"):COMMON.index("function choreCountText")]
    assert 'aria-hidden="true"' in ring and "<text" not in ring
    assert ".sr-only { position: absolute; width: 1px; height: 1px;" in CSS
    assert "clip-path: inset(50%)" in _css_rule(".sr-only")
    assert '`<span class="sr-only">${choreCountText(doneCount, p.chores.length, p.away, free)}</span>`' in HUB


def test_nothing_to_do_is_drawn_apart_from_all_done():
    idle = _css_rule(".pring.is-idle .pring-track")
    assert "stroke-dasharray" in idle, "a dotted circle, never the finished disc"
    assert ".pring .pring-disc { fill: var(--pc, var(--good)); stroke: none; }" in CSS


def test_the_all_done_band_keeps_one_ink_and_tells_done_from_missed():
    band = _css_rule(".person-card.card-done.has-ink .person-head::before")
    assert "background: var(--pc)" in band and "z-index: -1" in band
    assert "isolation: isolate" in _css_rule(".person-head"), "or the band paints under the card"
    on = ".card-done.has-ink .person-head "
    done, missed = _css_rule(on + ".ws-done"), _css_rule(on + ".ws-none")
    part = _css_rule(on + ":is(.ws-partial, .ws-saved)")
    assert "background: var(--pci)" in done, "done: solid"
    assert "background: none" in missed and "inset 0 0 0 1.5px var(--pci)" in missed, "missed: an empty box"
    assert "50%" in part and part != done and part != missed
    for sel in (".chip-streak", ".shield-on path", ".ws-cell"):
        assert "var(--pci)" in _css_rule(on + sel), sel
    # the name: its own color rules are strong ones, on the opened pages most of all
    name = ":root .person-card.card-done.has-ink .person-head .person-name.pname.pname { color: var(--pci); }"
    assert name in CSS
    page = ':root[data-look]:not([data-look="none"]) .look-page .pname {'
    assert page in CSS and name.count(".") + 1 > page.count(".") + page.count("[") + 1, "would lose to the page rule"
    assert "var(--good)" not in done + missed + part and "var(--warn)" not in done + missed + part


def test_the_ring_head_costs_the_card_no_height():
    """Wall: head 38 + 4 where it was 29 + 4, and the wallet line gives back 9
    (1 + 4 where it was 6 + 8). Phone rows stay 48."""
    assert ".pring { flex: none; display: block; width: var(--ring, 38px); height: var(--ring, 38px); }" in CSS
    assert ".ph-l1 { height: 21px; }" in CSS and ".ph-l2 { height: 16px; margin-top: 1px; }" in CSS
    assert "margin-top: 1px; padding-top: 4px;" in _css_rule(".wallet-line")
    assert "(page ? ' on-page' : walletLine ? '' : ' slim')" in HUB, "no wallet line, no room: one line"
    assert ".person-card.slim :is(.ph-lines, .ph-l1, .ph-l2) { display: contents; }" in CSS
    assert "min-height: 48px" in _css_rule(".chore-row")
    at = CSS.index("  .person-card { padding: 7px 16px; }")
    assert CSS.rindex("@media", 0, at) == CSS.rindex("@media (min-width: 1001px)", 0, at), "the wall's own block"
    wall = CSS[at:at + 400]
    assert ".person-head { margin-bottom: 4px; }" in wall
    assert ".person-card.card-done.has-ink:not(.slim) .person-head { margin: -2px 0 6px; }" in wall, "same 4 in all"


def test_the_streak_pill_stands_clear_of_the_banner_under_it():
    assert "height: 16px" in _css_rule(".ph-l2 .chip-streak"), "the pill ends with the ring"
    assert "margin-bottom: 6px" in _css_rule(".person-head")


def test_opened_page_rows_change_size_only_when_they_move():
    assert ".on-page .chore-row.sunk { min-height: 48px; }" in CSS, "still a full tap"
    assert ".on-page:not(.is-editing) .chore-row:not(.sunk, .chore-add) { min-height: 58px; }" in CSS
    assert not re.search(r"\.on-page[^{]*\.chore-row\.done[^{]*\{[^}]*(min-height|font-size)", CSS), \
        "size follows .sunk, or the row would shrink under the finger that ticked it"
    assert "container-type: inline-size" in _css_rule(".person-card.on-page")


def test_the_all_done_word_gives_way_to_a_long_name():
    """Six people, one named Bartholomew-Alexander: the word shrank the name to
    "B..." on a one-line head. It now shows whole or not at all."""
    word = _css_rule(".ph-done")
    assert "flex: 1 1 0" in word and "flex-wrap: wrap" in word and "overflow: hidden" in word
    assert ".ph-done i { flex: none;" in CSS
    assert "flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis" in _css_rule(".person-head .person-name")


def test_a_covered_chore_that_rotates_gives_every_piece_its_own_cell():
    """Review, 2026-12-24: the turn note had no cell on the main card and drew
    on top of the icon."""
    on = ".people-list .chore-body:has(> .chore-covering)"
    cells = {}
    for part in (".chore-icon", ".chore-title", ".chore-rot", ".chore-covering", ".chore-money"):
        rule = _css_rule(f"{on} > {part}")
        col, row = re.search(r"grid-column: ([^;]+);", rule), re.search(r"grid-row: ([^;]+);", rule)
        assert col and row, part
        cells[part] = (col.group(1), row.group(1))
    assert len(set(cells.values())) == 5, cells
    assert cells[".chore-rot"] == ("3", "2"), "after 'covering for': the row stays two lines"
    assert f"{on} > * " not in CSS, "no catch-all cell for a piece nobody placed"


def test_a_held_press_is_known_to_the_settle_timer():
    assert "document.addEventListener('pointerdown', () => { pointerHeld = true; }, { passive: true });" in HUB
    assert "document.addEventListener(evt, () => { pointerHeld = false; noteInteraction(); }, { passive: true }));" in HUB
    assert "['pointerup', 'pointercancel'].forEach((evt) =>" in HUB


# ---- the to-dos makeover: one check, motion only on a tap, paints that wait ----

def test_todo_check_is_the_chores_check_not_a_second_copy():
    """The to-do rows draw .chore-check (its ring, drawn mark and pop). The
    to-do's own rule only recolors it; a second drawn check would drift."""
    assert "const TODO_CHECK = '<span class=\"chore-check todo-check\">✓</span>';" in HUB
    assert 'class="todo-check">' not in HUB, "every tappable to-do row goes through TODO_CHECK"
    assert ".todo-check { --pc: var(--accent); border-color: color-mix(in srgb, var(--faint) 62%, var(--ink)); }" in CSS
    assert "@keyframes check-pop" not in CSS and "check-pop" not in CSS
    own = [body for sel, body in re.findall(r"([^{}]+)\{([^{}]*)\}", re.sub(r"/\*.*?\*/", "", CSS, flags=re.S))
           if re.fullmatch(r"\s*\.todo-check\s*", sel)]
    assert len(own) == 1 and "width" not in own[0] and "content" not in own[0]


def test_todo_motion_answers_a_tap_and_never_a_repaint():
    """A done to-do is drawn again on every poll. Anything that animates on
    .done would pop each time; only the class a tap adds (tickJust) may move."""
    seen = 0
    for sel, body in re.findall(r"([^{}]+)\{([^{}]*)\}", re.sub(r"/\*.*?\*/", "", CSS, flags=re.S)):
        m = re.search(r"animation:\s*([a-z-]+)", body)
        if not m or m.group(1) == "none":
            continue
        for one in sel.split(","):
            if re.search(r"\.todo-(row|check|title)", one):
                seen += 1
                assert ".just-ticked" in one, one.strip()
    assert seen == 6, "the check, its ripple and the name, on the card row and the page row"
    assert "tickJust(id, todoRowsOf(id));" in HUB
    still = _block("@media (prefers-reduced-motion: reduce) {\n  /* kill every transition")
    for one in (".todo-row.just-ticked .chore-check,", ".todo-row-full.just-ticked .chore-check::after,",
                ".todo-row-full.just-ticked .todo-title,"):
        assert one in still, one


def test_todo_paints_wait_for_a_lifted_finger():
    """A repaint under a finger replaces the row it is on and the tap is lost.
    Both paints wait; the lift is seen ahead of the grip's own handlers, so a
    drop still repaints at once."""
    assert "if (todoPressHeld()) { todoSlotWaiting = data; return; }" in HUB
    assert "if (todoPressHeld()) { todoPaintWaiting = true; return; }" in HUB
    assert HUB.index("document.addEventListener(evt, todoPressEnded, { passive: true }));") \
        < HUB.index("document.addEventListener('pointerup', onTodoGripUp);")
    assert "return todoPressDown && Date.now() - todoPressAt < TODO_PRESS_STALE_MS;" in HUB


def test_todo_board_is_a_wall_layout_and_the_phone_keeps_one_column():
    m = re.search(r"@media\s*\(min-width:\s*1001px\)\s*\{(.*?)\n\}", CSS, re.S)
    wall = m.group(1)
    assert ".todo-board { display: grid;" in wall and CSS.count(".todo-board { display: grid;") == 1
    assert "grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr) minmax(0, 1fr)" in wall, "Now is the wide one"
    assert ':root:not([data-layout="desktop"]) .todo-cols { grid-template-columns: 1fr; gap: 12px; }' in CSS


def test_phone_tapped_todo_keeps_its_three_lists_on_one_row():
    assert ".todo-move { display: flex; align-items: center; gap: 8px; flex: none; }" in CSS
    assert ':root:not([data-layout="desktop"]) .todo-panel-row:first-of-type { flex-wrap: nowrap; }' in CSS
    assert ':root:not([data-layout="desktop"]) .todo-panel-row .todo-rename { flex: 1 1 0; min-width: 0; }' in CSS
    for later in re.findall(r"\.todo-act[^{]*\{([^}]*)\}", CSS):
        h = re.search(r"min-height:\s*(\d+)px", later)
        assert not h or int(h.group(1)) >= 44, "a .todo-act rule shrinks the tap target"


def test_phone_todo_plate_over_a_photo_is_solid():
    """No blur under anything that takes a tap (the Recently done line)."""
    i = CSS.index(".todos-page :is(.todo-howto, .todo-recent-box) {")
    rule = CSS[i:CSS.index("}", i)]
    assert "backdrop-filter" not in rule and "background: color-mix(in srgb, var(--surface) 90%, transparent)" in rule


def test_todo_add_is_the_one_filled_button_and_reads_on_light():
    assert "background: var(--accent-fill); color: var(--accent-ink); border-color: var(--accent);" in _css_rule(".todo-add .todo-add-btn")
    assert ':root:is([data-theme="light"], [data-theme="soft"]) .todo-add .todo-add-btn { background: color-mix(in srgb, var(--accent) 78%, #000); color: #FFF; }' in CSS
    assert HUB.count('<button class="cal-nav-btn todo-add-btn" type="submit">Add</button>') == 2, "the list and reminders"
    # over a holiday photo the page's plain buttons go see-through; Add must outweigh that rule
    plain = ':root[data-look]:not([data-look="none"]) .look-page :is(.cal-nav-btn:not(.active),'
    add = ':root[data-look]:not([data-look="none"]) .look-page .todo-add .cal-nav-btn.todo-add-btn { background: var(--accent-fill); }'
    assert plain in CSS and add in CSS


def test_reminder_count_chips_get_a_solid_face_over_a_holiday_photo():
    # a see-through chip on a glass card let the picture dim its words (4.1 to 1 on Grey)
    look = ':root[data-look]:not([data-look="none"]) .todo .foot .chip'
    assert look + " { background: color-mix(in srgb, var(--surface) 70%, var(--surface-2)); color: color-mix(in srgb, var(--ink) 70%, var(--dim)); }" in CSS
    assert look + ".now { background: linear-gradient(var(--accent-soft), var(--accent-soft)), var(--surface); color: var(--accent-text); }" in CSS


def test_todo_add_button_keeps_its_own_size_through_every_later_rule():
    """A later rule naming the same button (the word-button group under
    .cal-nav-btn) set it back to 14px. Rules of equal weight go by order, so
    read every plain rule for the button in order and take the last word."""
    said = {}
    for sels, body, _ in _rules():
        if ".todo-add .todo-add-btn" in sels:
            for prop in ("font-size", "font-weight"):
                m = re.search(rf"(?<![\w-]){prop}:\s*([^;]+);", body)
                if m:
                    said[prop] = m.group(1).strip()
    assert said == {"font-size": "16px", "font-weight": "700"}, said


def test_todo_board_layout_is_only_ever_put_on_the_opened_page():
    """The phone's tab section is in the page on the wall too. With the board
    class it would show there (display: grid beats its display: none)."""
    assert "host.classList.toggle('todo-board', host === overlayHost && todoState.source !== 'icloud');" in HUB
    assert "const host = overlayHost || (document.body.dataset.tab === 'todos' ? pageHost : null);" in HUB


def test_section_chip_gets_a_solid_face_over_a_holiday_photo():
    # it sits on the photo itself, so a see-through pill read 2.7 to 1 over the cabin lights
    assert (':root[data-look]:not([data-look="none"]) .wrap .shead-chip { background: color-mix(in srgb, var(--surface) 70%, var(--surface-2));'
            ' color: color-mix(in srgb, var(--ink) 70%, var(--dim)); }') in CSS


def test_release_listeners_for_held_todo_paints_cover_a_canceled_press():
    block = HUB[HUB.index("function todoPressEnded() {"):HUB.index("/* Where a to-do sits:")]
    assert "['pointerup', 'pointercancel'].forEach((evt) =>\n  document.addEventListener(evt, todoPressEnded, { passive: true }));" in block


# ---- the calendar makeover --------------------------------------------------

def _rule(selector):
    """The declarations of the FIRST rule whose selector is exactly `selector`."""
    m = re.search(r"(?m)^" + re.escape(selector) + r" \{([^}]*)\}", CSS)
    assert m, f"no rule for {selector}"
    return m.group(1)


def test_calendar_pictures_ship_cut_out_credited_and_with_their_recipe():
    """Each small picture exists for every name the script can ask for, is a
    96px webp with a clear background (the first cut kept its black square and
    every test passed), and is credited with a recipe that can make it again."""
    from PIL import Image
    folder = STATIC / "cal"
    names = re.search(r"const CAL_PICS = \[([^\]]*)\]", COMMON).group(1)
    names = re.findall(r"'(\w+)'", names)
    assert len(names) == 10 and "birthday" in names and "star" in names
    assert sorted(p.name for p in folder.iterdir()) == sorted([f"{n}.webp" for n in names] + ["CREDITS.md"])
    credits = (folder / "CREDITS.md").read_text()
    root = STATIC.parents[3]
    recipe = json.loads((root / "art/recipes/calendar-pictures.json").read_text())
    assert sorted(p["output"] for p in recipe["pictures"]) == sorted(names)
    assert all(p["seed"] and len(p["prompt"]) > 40 for p in recipe["pictures"])
    assert "art/recipes/calendar-pictures.json" in credits and "FLUX.2 klein 4B" in credits and "Apache 2.0" in credits
    assert "`static/cal/*.webp` | `recipes/calendar-pictures.json` | `art/finish_calendar.py`" in (root / "art/README.md").read_text()
    for n in names:
        assert f"`{n}.webp`" in credits, f"{n}.webp has no credit"
        im = Image.open(folder / f"{n}.webp")
        assert im.format == "WEBP" and im.size == (96, 96), n
        px = im.convert("RGBA")
        assert all(px.getpixel(xy)[3] == 0 for xy in ((0, 0), (95, 0), (0, 95), (95, 95))), f"{n} is not cut out"
        solid = sum(px.getchannel("A").histogram()[201:]) / (96 * 96)
        assert 0.2 < solid < 0.8, f"{n}: {solid:.2f} of the square is solid"
        assert (folder / f"{n}.webp").stat().st_size < 8192, n
    # asked for by a path that works from the page and from /settings alike, never the open internet
    assert 'src="cal/${kind}.webp"' in COMMON and "if (!CAL_PICS.includes(kind)) return '';" in COMMON


def test_what_is_over_on_the_calendar_goes_faint_and_is_never_struck_through():
    """Owner, 2026-12-24: past events go faint with no strike-through and stay
    readable. Faint is an ink (4.5 to 1 on every theme, test_muted_inks...),
    never opacity on the words, which sinks under a photo look."""
    cal = CSS[CSS.index("/* The calendar card (hub.js agendaHtml)"):CSS.index(".fold-row {")]
    page = CSS[CSS.index("/* the Week view: today's card"):CSS.index("/* ==================== event detail card")]
    for block in (cal, page):
        assert "line-through" not in block
    assert ".cal-ev.ended :is(.cal-title, .cal-time) { font-size: 14.5px; font-weight: 500; color: var(--faint); }" in cal
    assert ".mg-ev.ended :is(.mg-ev-title, .mg-ev-time) { color: var(--faint); }" in page
    assert ".cp-ev.ended .cp-title { font-size: 16px; font-weight: 500; color: var(--faint); }" in page
    # only the colored mark beside the words is dimmed with opacity
    for block in (cal, page):
        for sel, body in re.findall(r"([^{}]*\.ended[^{}]*)\{([^}]*)\}", block):
            if "opacity" in body:
                assert re.search(r"(\.cal-rail|\.mg-dot|::before)\s*$", sel.strip()), sel
    # on today's tinted cell faint is too weak (4.2 to 1 measured), so the dim ink
    assert ".mg-today ~ .mg-ev.ended :is(.mg-ev-title, .mg-ev-time) { color: var(--dim); }" in page
    assert not re.search(r"\.(cal|mg|cp)-[\w-]*\.ended[^{]*\{[^}]*text-decoration", CSS)


def test_words_on_a_calendar_color_use_the_measured_ink():
    """A bar is filled with the family's own calendar color, so its words take
    the black or white that inkOn measured for it (4.58 to 1 at worst). A
    tinted row keeps the page ink: the tint is 16% of the color."""
    assert "return `--evc:${escapeHtml(color)};--evi:${inkOn(color) || 'var(--ink)'}`;" in HUB
    assert "background: var(--evc); color: var(--evi);" in _rule(".mg-bar")
    assert "background: color-mix(in srgb, var(--evc) 16%, transparent);" in _rule(".cal-ev-allday")
    assert "color: var(--ink);" in _rule(".cal-ev-allday .cal-title")
    assert "color: var(--ink);" in _rule(".cal-spantag"), "the dim ink fell to 4.3 to 1 on a yellow tint"
    assert ".cp-span :is(.cp-who, .cp-loc, .cp-note), .cp-ev.is-now :is(.cp-who, .cp-time, .cp-loc, .cp-note) { color: var(--ink); }" in CSS


def test_the_day_beside_the_month_scrolls_inside_its_card_and_slides_in_only_when_allowed():
    """The card is glass under a look, and glass that scrolls drags its blur:
    the card holds still and an inner box scrolls. The slide-in moves the
    inside only, with transform and opacity, and stands down for reduced motion."""
    pane = _rule(".cal-pane")
    assert "overflow: hidden;" in pane and "overflow-y" not in pane and "max-height: var(--cal-room, none);" in pane
    inner = _rule(".cal-pane-in")
    assert "overflow-y: auto;" in inner and "overscroll-behavior: contain;" in inner
    assert ".cal-pane-in.is-opening { animation: cal-pane-in 0.22s ease-out both; }" in CSS
    assert "@media (prefers-reduced-motion: reduce) { .cal-pane-in.is-opening { animation: none; } }" in CSS
    for name in ("cal-pane-in", "cal-pane-up"):
        frames = re.search(r"@keyframes " + name + r" \{ from \{([^}]*)\} \}", CSS).group(1)
        assert set(re.findall(r"([\w-]+):", frames)) == {"opacity", "transform"}, name
    # the timer in the script outlasts the animation, so the class is gone only after it has played
    assert int(re.search(r"const CAL_PANE_IN_MS = (\d+);", HUB).group(1)) >= 220
    assert "pane.classList.add('is-opening');" in HUB and "setTimeout(() => pane.classList.remove('is-opening'), CAL_PANE_IN_MS);" in HUB
    assert "is-opening" not in HUB[HUB.index("function calPaneHtml("):HUB.index("function calNextAfter(")], "never in the markup: a poll would replay it"
    # no glass blur and no transform on anything fixed here; the pane is in the page's flow
    assert "position" not in pane and "backdrop-filter" not in pane


def test_the_phone_calendar_has_44px_rows_and_lists_the_day_under_the_month():
    phone = CSS[CSS.index("  /* Phone calendar. Every row that takes a tap is 44px."):]
    phone = phone[:phone.index(".ev-card {")]
    assert ':root:not([data-layout="desktop"]) :is(.cal-special, .cal-ev-allday, .cp-special, .cp-span, .cp-ev) { min-height: 44px; align-items: center; }' in phone
    assert "min-height: 44px" in _rule(".cp-next") and "width: 44px; height: 44px;" in _rule(".cp-close")
    assert ':root:not([data-layout="desktop"]) .cal-month { flex-direction: column;' in phone, "the day list goes under the month"
    assert ':root:not([data-layout="desktop"]) .cal-pane { width: auto; max-height: none; overflow: visible; }' in phone
    assert ':root:not([data-layout="desktop"]) .cal-pane-in { overflow: visible;' in phone, "the page scrolls, not a box inside it"
    # seven columns are too narrow for words: bars and dots, and a tap on one falls through to its day
    for sel in (".mg-bar", ".mg-ev", ".mg-more"):
        rule = re.search(re.escape(f':root:not([data-layout="desktop"]) {sel} {{') + r"([^}]*)\}", phone).group(1)
        assert "pointer-events: none;" in rule, sel
    # a birthday on a holiday: both pictures still show beside the number
    assert ':root:not([data-layout="desktop"]) .mg-sp .cal-pic:nth-child(n+3) { display: none; }' in phone
    assert ".cal-pic:nth-child(n+2) { display: none" not in CSS


def test_the_month_fills_the_screen_and_a_selected_day_is_marked():
    assert ".cal-month { flex-direction: row; align-items: stretch; min-height: var(--cal-room, auto); }" in CSS
    assert "host.style.setProperty('--cal-room', room ? `${room + CAL_MONTH_HEADS}px` : 'auto');" in HUB
    assert ".mg-day.is-sel { box-shadow: inset 0 0 0 2.5px var(--ink); }" in CSS
    assert CSS.index("\n.mg-today {") < CSS.index("\n.mg-day.is-sel {"), "the open day's ring wins on today's cell"
    assert ".cal-day.cal-row + .cal-day.cal-row { border-top: 1px solid var(--edge-soft); }" in CSS


def test_opened_chores_page_gives_air_under_the_header_when_there_is_no_wallet_line():
    """Owner, 2026-12-24: for someone with no wallet line, "Done" and "nothing
    this day" sat tight under the ring. Only the thing right after the header
    moves, so a card with a wallet line (which sits between them) is as it was."""
    assert ".on-page > .person-head + .chore-sec { margin-top: 20px; }" in CSS
    assert ".on-page > .person-head + .cal-empty { margin-top: 16px; }" in CSS
    assert CSS.index(".chore-sec { margin: 12px 0 2px;") < CSS.index(".on-page > .person-head + .chore-sec {")
    # the wallet line is still written between the header and the rows on the page
    assert "+ (page ? walletLine : '')\n    + replay\n    + shieldOfferHtml(p.reward, p.person.id, { readonly, editing })\n    + rows" in HUB
    assert ".on-page > .wallet-line { margin-top: 12px; padding-top: 10px;" in CSS


def _phone_calendar_block():
    """The `@media (max-width: 1000px)` block that holds the phone calendar,
    comments stripped. A rule moved out of it would reach the wall too."""
    marker = "/* Phone calendar. Every row that takes a tap is 44px."
    blocks = [b for b in _media_blocks(CSS, "(max-width: 1000px)") if marker in b]
    assert len(blocks) == 1
    return re.sub(r"/\*.*?\*/", "", blocks[0], flags=re.S)


def _phone_rule(block, selector):
    """The declarations of the one rule `:root:not([data-layout="desktop"]) <selector>` in the block."""
    found = re.findall(re.escape(f':root:not([data-layout="desktop"]) {selector} {{') + r"([^{}]*)\}", block)
    assert len(found) == 1, (selector, len(found))
    return " ".join(found[0].split())


def test_phone_day_list_stacks_the_time_over_the_title_and_drops_the_month_word():
    # Side by side, "11:30am – 12:15pm" ran into the title at 390px. And "Dec 1"
    # pushed the day's pictures out of a 52px cell, so a phone shows the 1 alone.
    # Every rule is read out of the phone media block: the same text outside it
    # would restyle the wall, and would have passed a plain search.
    block = _phone_calendar_block()
    assert _phone_rule(block, ".cp-ev") == "grid-template-columns: 4px minmax(0, 1fr); column-gap: 12px; row-gap: 1px; align-items: start;"
    # the color rail runs the height of both rows, the time and the title
    assert _phone_rule(block, ".cp-ev::before") == "grid-row: 1 / 3; align-self: stretch;"
    assert _phone_rule(block, ".cp-time") == "grid-column: 2; grid-row: 1; font-size: 14px; padding-top: 0;"
    assert _phone_rule(block, ".cp-body") == "grid-column: 2; grid-row: 2;"
    assert _phone_rule(block, ":is(.mg-sp-name, .mg-mon)") == "display: none;"
    # two 15px pictures fit beside a day number in a 52px cell; the third is never sent (CAL_PICS_PHONE)
    assert _phone_rule(block, ".mg-sp .cal-pic") == "width: 15px; height: 15px;"
    assert _phone_rule(block, ".mg-sp .cal-pic:nth-child(n+3)") == "display: none;"
    assert "const CAL_PICS_WALL = 3, CAL_PICS_PHONE = 2;" in COMMON
    assert "calDayPics(special[d], o.phone ? CAL_PICS_PHONE : CAL_PICS_WALL)" in HUB
    assert '<span class="mg-mon">${MONTH_NAMES[w.getMonth()].slice(0, 3)} </span>1' in HUB
    # the taller phone rows center the time on the title
    assert _phone_rule(block, ".cal-ev:not(.cal-ev-allday, .cal-special)") == "padding-right: 16px; align-items: center;"
    # and none of it reaches the wall: outside the phone blocks these selectors carry no such rule
    wall = CSS
    for body in _media_blocks(CSS, "(max-width: 1000px)"):
        wall = wall.replace(body, "")
    for sel in (".cp-ev::before { grid-row: 1 / 3", ".cp-time { grid-column: 2; grid-row: 1; font-size: 14px", ".cp-body { grid-column: 2", ".mg-mon) { display: none", ".mg-sp .cal-pic { width: 15px"):
        assert sel not in wall, sel


def test_the_opened_calendar_is_its_own_render_step_and_old_helpers_are_gone():
    assert "renderStep('renderCalFull', () => renderCalFull())" in HUB
    assert "renderStep('renderCalendar', () => renderCalFull())" not in HUB
    assert "renderCalFull: { label: 'Opened calendar', panel: false }," in HUB
    for gone in ("function eventRow(", "function inkFor(", "gets struck through on the wall"):
        assert gone not in HUB and gone not in COMMON, gone
    assert "A timed event whose end has passed goes small and faint on the wall." in COMMON


# ---------------------------------------------------------------------------
# Small cards makeover (2026-12): house climate, cameras, 3D printer, laundry.
# ---------------------------------------------------------------------------

CAM_NEW = ":is(body:not(.far) .tiles, .camgrid) .tile-camera"
HUB_JS = (STATIC / "hub.js").read_text()


def _r(selector):
    return _rule(selector).strip()


def _small_rules():
    """(selector, body) of every plain rule in styles.css, comments dropped."""
    css = re.sub(r"/\*.*?\*/", "", CSS, flags=re.S)
    return [(m.group(1).strip(), m.group(2)) for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", css)]


def test_the_new_camera_look_never_reaches_the_far_view_the_camera_page_or_full_screen():
    """Every rule of the redrawn tile starts with the main page and Cameras tab
    scope, which leaves out the far view (body.far), the camera page and the
    full-screen view. Only the two hide-by-default rules are unscoped."""
    start = CSS.index("/* ---- camera tiles on the main page and the phone's Cameras tab, redrawn")
    end = CSS.index("/* Demo-mode camera tiles:")
    block = re.sub(r"/\*.*?\*/", "", CSS[start:end], flags=re.S)
    rules = [(m.group(1).strip(), m.group(2)) for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", block)]
    assert len(rules) > 20
    free = [part for sel, _ in rules for part in _parts(sel) if not part.startswith(CAM_NEW)]
    assert free == [".cam-off", ".cam-shade", "from", ".cam-off-b", ".cam-off-s"], free
    assert _r(".cam-off, .cam-shade") == "display: none;"
    # the far view, the camera page and the tap target keep their own rules, word for word
    assert ".far .tiles :is(.cam-frame, .cam-demo) { border-radius: 13px; }" in CSS
    assert ".camera-page .tile-camera { grid-column: auto; min-height: 0; padding: 0; }" in CSS
    assert "pointer-events: none;   /* taps land on the tile -> full-screen overlay */" in CSS
    assert "pointer-events: none" in _r(f"{CAM_NEW} .cam-shade"), "the shade must not take the tap"


def test_a_camera_picture_can_never_be_left_hidden_by_its_fade():
    """The fade names a start only, so the finished, cancelled or never-run
    animation leaves the picture at full strength, and nothing can hold it at
    its first frame."""
    block = CSS[CSS.index("@keyframes cam-in"):]
    assert block.startswith("@keyframes cam-in { from { opacity: 0; } }\n")
    fade = _r(f"{CAM_NEW} .cam-frame:not(.hidden)")
    assert fade == "animation: cam-in .5s ease-out;"
    for bad in ("both", "forwards", "backwards", "infinite", "paused", "delay"):
        assert bad not in fade, bad
    # no rule sets a camera frame's opacity or visibility; only .hidden hides one
    for sel, body in _small_rules():
        if "cam-frame" in sel:
            assert "opacity" not in body and "visibility" not in body, sel
    # nothing pauses an animation on a tile: each pausing rule names its own part of the page
    pausers = [sel for sel, body in _small_rules() if "animation-play-state: paused" in body]
    assert pausers and all("tile" not in s and "cam" not in s and not re.fullmatch(r"\*|:root|html|body", s) for s in pausers), pausers
    # reduced motion: no fade at all, with a selector as strong as the fade's own
    line = f"  {CAM_NEW} .cam-frame:not(.hidden), .ln-m.just-ticked .ln-check,\n"
    at = CSS.index(line)
    block = CSS[CSS.rindex("@media (prefers-reduced-motion: reduce) {", 0, at):at]
    assert "\n}\n" not in block, "the line sits inside the reduced-motion block"
    after = CSS[at:]
    assert after[:after.index("}")].rstrip().endswith("{ animation: none;")


def test_camera_tile_plate_and_words():
    label = _r(f"{CAM_NEW} .tile-label")
    for want in ("text-overflow: ellipsis", "white-space: nowrap", "max-width: calc(100% - 150px)", "color: #FFF", "text-transform: none"):
        assert want in label, want
    plate = _r(f"{CAM_NEW}.no-pic")
    assert "min-height: 61px" in plate and "display: flex" in plate
    assert "min-width: 0" in _r(f"{CAM_NEW}.no-pic .tile-label"), "a long name gives way to the word offline"
    assert "flex: none" in _r(f"{CAM_NEW}.no-pic .tile-offline")
    assert _r(f"{CAM_NEW}.is-offline") == "opacity: 1;", "the shade dims the picture, not the whole card"
    assert _r(f"{CAM_NEW} .tile-live.hidden") == "display: none;"
    assert _r(f"{CAM_NEW} .tile-offline.hidden") == "display: none;"
    # the tile markup still carries what the far view and the camera page read
    assert "`<span class=\"tile-live hidden\">${CAM_LIVE}</span>`" in HUB_JS
    assert "tile.classList.toggle('no-pic', !live && !ok);" in HUB_JS
    assert _r(f"{CAM_NEW}.is-waiting") == "aspect-ratio: 16 / 9; background: #0B0F16;", "as tall as the picture to come, so the page does not jump"


def test_climate_tiles_tint_cool_to_warm_and_the_warning_stays_strongest():
    assert "\n.rooms { --rt-cool: #3E9BE8; --rt-warm: #F0784A; }\n" in CSS
    tint = _r(".room:is(.is-cool, .is-warm):not(.warn, .crit)")
    assert "calc(var(--rt-s, 0) * 46%)" in tint and "var(--surface-2)" in tint
    assert _r(".room.is-cool") == "--rt-h: var(--rt-cool);"
    assert _r(".room.is-warm") == "--rt-h: var(--rt-warm);"
    # the warning pill is a filled color; a tinted tile never is
    pill = _r(".room .rh:is(.st-warn, .st-crit)")
    assert "background: var(--warn)" in pill and "color: #1B1203" in pill
    assert "background: #C8322D" in _r(".room .rh.st-crit")
    assert "ROOM_COOL_OK_F = 55;" in HUB_JS and "ROOM_TREND_MIN_F = 1;" in HUB_JS
    assert ": { side: 'cool', s: Math.min(1, -d / 16) * 0.7 };" in HUB_JS
    # a room's name is one line cut with dots (it comes from the house's settings)
    name = _css_rule(".rk")
    assert "text-overflow: ellipsis" in name and "white-space: nowrap" in name
    up, down = _r(".rtrend.up path"), _r(".rtrend.down path")
    assert "var(--rt-warm)" in up and "var(--ink)" in up and "var(--rt-cool)" in down and "var(--ink)" in down


def test_printer_drawing_shows_on_every_theme_and_the_rest_card_is_left_alone():
    fill = _r(".pr-draw-fill")
    assert "fill: var(--pr-fil, var(--accent))" in fill
    assert "stroke: color-mix(in srgb, var(--ink) 72%, var(--pr-fil, var(--accent)))" in fill, \
        "the edge is mixed from the theme's ink, so a black or a white spool still has an outline"
    assert "var(--ink)" in _r(".pr-draw-lay") and "var(--ink)" in _r(".pr-draw-ghost")
    # every redrawn rule is for .pr-live, the class a resting card never has
    start = CSS.index("/* ---- the 3D printer card, redrawn")
    block = re.sub(r"/\*.*?\*/", "", CSS[start:CSS.index(".printer.pr-live .pr-foot", start)], flags=re.S)
    sels = [m.group(1).strip() for m in re.finditer(r"([^{}]+)\{[^{}]*\}", block)]
    assert len(sels) > 30
    loose = [p for s in sels for p in _parts(s) if not p.startswith((".printer.pr-live", ".pr-draw", ".pr-pct"))]
    assert loose == [], loose
    assert "rest ? ' pr-rest' : ' pr-live'" in HUB_JS
    assert "const art = rest ? printerRingHtml(pct, st.tone)" in HUB_JS
    # the filament units sit two up; one alone takes the row
    assert "grid-template-columns: repeat(2, minmax(0, 1fr))" in _r(".printer.pr-live .pr-ams")
    assert _r(".printer.pr-live .pr-ams-row:only-child") == "grid-column: 1 / -1;"


def test_the_laundry_check_pops_with_the_chores_tick():
    assert _r(".ln-m.just-ticked .ln-check").startswith("animation: tick-pop 340ms")
    assert "if (fresh.length) tickJust(null, fresh);" in HUB_JS
    assert "  laundryFinishTick(ln, host);\n}" in HUB_JS


# ---- review round: scope lists split on top-level commas, later rules, the
# warning order, the shade and the season's trim ----

def _parts(selector):
    """A selector list split on its top-level commas (not the ones inside :is() or :not())."""
    out, depth, cur = [], 0, ""
    for ch in selector:
        if ch in "([":
            depth += 1
        elif ch in ")]":
            depth -= 1
        if ch == "," and depth == 0:
            out.append(cur.strip())
            cur = ""
        else:
            cur += ch
    out.append(cur.strip())
    return [p for p in out if p]


def test_selector_lists_split_on_top_level_commas_only():
    assert _parts(".a, .b") == [".a", ".b"]
    assert _parts(f"{CAM_NEW} .x, .far .tiles .x") == [f"{CAM_NEW} .x", ".far .tiles .x"]
    assert _parts(".a:is(.b, .c) .d,\n.e:not(.f, .g)") == [".a:is(.b, .c) .d", ".e:not(.f, .g)"]


def _block_rules(start_mark, end_mark):
    start = CSS.index(start_mark)
    block = re.sub(r"/\*.*?\*/", "", CSS[start:CSS.index(end_mark, start)], flags=re.S)
    return [(m.group(1).strip(), m.group(2)) for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", block)]


def test_no_part_of_a_camera_selector_list_leaves_the_main_page_scope():
    rules = _block_rules("/* ---- camera tiles on the main page and the phone's Cameras tab, redrawn", "/* Demo-mode camera tiles:")
    assert len(rules) > 20
    free = [part for sel, _ in rules for part in _parts(sel) if not part.startswith(CAM_NEW)]
    assert free == [".cam-off", ".cam-shade", "from", ".cam-off-b", ".cam-off-s"], free


def test_no_part_of_a_printer_selector_list_reaches_the_rest_card():
    rules = _block_rules("/* ---- the 3D printer card, redrawn", ".printer.pr-live .pr-foot")
    assert len(rules) > 30
    loose = [part for sel, _ in rules for part in _parts(sel)
             if not part.startswith((".printer.pr-live", ".pr-draw", ".pr-pct"))]
    assert loose == [], loose


def test_no_later_rule_shows_a_hidden_live_badge_or_blanks_the_print_block():
    """_rule reads the first rule with a selector. These walk every rule."""
    hidden = [(sel, body.strip()) for sel, body in _small_rules()
              if any(p.endswith(".tile-live.hidden") or p.endswith(".tile-offline.hidden") for p in _parts(sel))]
    assert len(hidden) == 2, hidden
    assert all(body == "display: none;" for _, body in hidden), hidden
    # nothing after the redrawn badge sets its display again with a selector as strong
    live = [sel for sel, body in _small_rules() if "display" in body and any(p.endswith(".tile-live") for p in _parts(sel))]
    assert live == [f"{CAM_NEW} .tile-live"], live
    assert CSS.index(f"\n{CAM_NEW} .tile-live.hidden {{") > CSS.index(f"\n{CAM_NEW} .tile-live {{")
    fills = [(sel, body) for sel, body in _small_rules() if any(p.endswith(".pr-draw-fill") for p in _parts(sel))]
    assert [sel for sel, _ in fills] == [".pr-draw-fill", ".pr-draw.tone-crit .pr-draw-fill"], fills
    for sel, body in fills:
        assert re.search(r"(?<![-\w])fill: (var|color-mix)\(", body), sel
        for bad in ("fill: none", "transparent", "display", "opacity", "visibility"):
            assert bad not in body, (sel, bad)


def test_camera_words_sit_at_the_bottom_clear_of_a_burned_in_time_stamp():
    label = _r(f"{CAM_NEW} .tile-label")
    assert "left: 14px; bottom: 10px;" in label and "top:" not in label
    assert "max-width: calc(100% - 150px)" in label, "a long name stops short of the word on the right"
    live = _r(f"{CAM_NEW} .tile-live")
    assert "right: 10px; bottom: 8px;" in live
    assert "background: rgba(6, 9, 15, .8)" in live, "a solid chip, so Live reads over a stamp in that corner"
    assert "font-size: 12.5px" in live and "text-transform: none" in live
    off = _r(f"{CAM_NEW} .tile-offline")
    assert "right: 10px; bottom: 8px;" in off and "background: rgba(6, 9, 15, .8)" in off
    # one shade, along the bottom only
    shade = _r(f"{CAM_NEW} .cam-shade")
    assert "background: linear-gradient(to top, rgba(6, 9, 15, .74)" in shade and "rgba(6, 9, 15, 0) 62px)" in shade
    assert "radial-gradient" not in shade and shade.count("gradient(") == 1
    # the demo badge sits top left
    assert _r(f"{CAM_NEW} .cam-demo") == "align-items: flex-start; padding: 10px 0 0 12px;"


def test_live_is_said_once_and_needs_no_generated_text():
    assert "const CAM_LIVE = '<i aria-hidden=\"true\">●</i> Live';" in HUB_JS
    assert HUB_JS.count("${CAM_LIVE}</span>") == 2 and "● LIVE" not in HUB_JS
    assert 'content: "Live"' not in CSS and "content: 'Live'" not in CSS
    for sel, body in _small_rules():
        if "tile-live" in sel:
            assert "font-size: 0" not in body, sel
            if "content:" in body:
                assert 'content: "";' in body, (sel, "only an empty box may be generated on the badge")
    assert _r(f"{CAM_NEW} .tile-live i") == "display: none;", "the redrawn tile draws its own dot"
    assert "text-transform: uppercase;" in _rule(".tile-live"), "the far view and the camera page still read LIVE"


def test_the_camera_card_is_not_clipped_and_keeps_the_seasons_trim():
    assert _r(CAM_NEW) == "padding: 0;"
    for sel, body in _small_rules():
        if any(p == CAM_NEW or p.startswith(CAM_NEW + ".") or p.startswith(CAM_NEW + ":") for p in _parts(sel)) \
                and not any(" " in p[len(CAM_NEW):] for p in _parts(sel)):
            assert "overflow" not in body and "clip-path" not in body and "contain:" not in body, sel
    # the picture and the shade round their own corners
    assert _r(f"{CAM_NEW} :is(.cam-frame, .cam-demo)") == "border-radius: 13px;"
    assert "border-radius: 13px" in _r(f"{CAM_NEW} .cam-shade")
    # frost and glitter (::after) stay off a picture; the trim on the top edge (::before) is never hidden
    assert _r(f"{CAM_NEW}:not(.no-pic)::after") == "display: none;"
    assert not [p for sel, _ in _small_rules() for p in _parts(sel)
                if "tile-camera" in p and "::before" in p and "tile-live" not in p]


def test_a_room_warning_beats_the_tint_and_red_beats_amber():
    # one rule each for the amber and the red tile
    for band, mix, edge in (("warn", "13%", "70%"), ("crit", "15%", "80%")):
        rules = [body.strip() for sel, body in _small_rules() if sel == f".room.{band}"]
        assert rules == [f"background: color-mix(in srgb, var(--{band}) {mix}, var(--surface-2)); "
                         f"border-color: color-mix(in srgb, var(--{band}) {edge}, transparent);"], rules
    # the tint can never paint a warned tile, whatever the order of the rules
    tints = [sel for sel, body in _small_rules() if "--rt-s" in body and "background" in body]
    assert tints == [".room:is(.is-cool, .is-warm):not(.warn, .crit)"], tints
    assert "const tint = rowCls ? { side: '', s: 0 } : roomTint(room.temp_f);" in HUB_JS
    # the red pill comes after the amber one, with the same strength of selector
    amber = CSS.index("\n.room .rh:is(.st-warn, .st-crit) {")
    red = CSS.index("\n.room .rh.st-crit { color: #FFF; background: #C8322D; }")
    assert red > amber
    assert not [sel for sel, body in _small_rules()[::-1] if "background" in body and ".rh" in sel
                and CSS.index(sel + " {") > red], "nothing repaints the pill after the red rule"


def test_a_room_name_stays_on_one_line_in_the_rule_that_wins():
    rules = [(sel, body) for sel, body in _small_rules() if any(p.endswith(".room .rk") for p in _parts(sel))]
    assert len(rules) >= 1
    for sel, body in rules:
        if "white-space" in body:
            assert "white-space: nowrap" in body, sel
    last_ws = [body for _, body in rules if "white-space" in body][-1]
    assert "white-space: nowrap" in last_ws and "overflow: hidden" in last_ws and "text-overflow: ellipsis" in last_ws
    assert "text-transform" not in "".join(body for _, body in rules), "sentence case, as the house typed it"


def test_unheated_rooms_are_named_and_every_other_room_keeps_its_warnings():
    assert "const ROOM_UNHEATED = /garage|crawl|basement|cellar|attic|\\bsheds?\\b/i;" in HUB_JS
    assert "  bump(roomTempBand(room.temp_f, room.name));" in HUB_JS
    assert "  const tb = roomTempBand(room.temp_f, room.name);" in HUB_JS
    assert HUB_JS.count("roomTempBand(") == 3, "every caller passes the room's name"


def test_paused_and_error_marks_on_the_print_drawing_are_styled():
    assert _r(".pr-draw.is-paused .pr-draw-noz") == "fill: var(--warn);"
    assert "var(--warn)" in _r(".pr-draw.is-paused .pr-draw-rail")
    assert _r(".pr-draw-dot.is-paused") == "fill: var(--warn);"
    assert "stroke: #1B1203" in _r(".pr-draw-bars")
    assert _r(".pr-draw-dot.is-alert") == "fill: #C8322D;"
    assert "stroke: #FFF" in _r(".pr-draw-bang")
    assert CSS.index("\n.pr-draw-dot.is-alert {") > CSS.index("\n.pr-draw-dot {"), "the red mark's rule comes after the green one"
    # the ring is drawn for a resting printer only, and its old warning colors are gone
    for old in (".pr-ring.tone-warn", ".pr-ring.tone-crit", ".pr-ring.tone-good"):
        assert old not in CSS, old


def test_the_pay_box_moves_clear_of_the_wall_keyboard_and_stays():
    """hub.js adds the class while the amount is typed and drops it on close. It
    must not hang on .osk-open: tapping Paid closes the keyboard, and a box that
    moved then would lose the tap."""
    assert ".ev-modal.wpay-top { align-items: flex-start; }" in CSS
    assert ".osk-open .ev-modal" not in CSS
    hub = (STATIC / "hub.js").read_text()
    assert "classList.add('wpay-top')" in hub and hub.count("classList.remove('wpay-top')") == 2
