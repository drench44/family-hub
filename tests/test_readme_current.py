"""The GitHub page (README.md) must not fall out of date.

The README is what a stranger sees first, so a feature that ships without a
word in it, a Settings section nobody mentions, a picture link that 404s or a
gallery that shows a wall from months ago all make the project look dead.
These checks catch each of those in CI and in the deploy gate.

Rebuild the pictures with `python art/make_gallery.py`; see art/README.md.
The tests that read repo files are marked engine_checkout (conftest skips them
on the staged deploy tree, which has no .git and the house README).
"""
import json
import os
import pathlib
import re
import subprocess
from types import SimpleNamespace

import pytest

from family_hub.integrations import available_integrations

ROOT = pathlib.Path(__file__).resolve().parents[1]
README = ROOT / "README.md"
# The long version of every feature. The README names each one and links here.
FEATURES = ROOT / "docs" / "features.md"
# The seasonal looks, each on its own kitchen screen.
LOOKS = ROOT / "docs" / "looks.md"
STATIC = ROOT / "src" / "family_hub" / "web" / "static"

# How many commits to the files that change how the wall looks may pass since
# the gallery was last rebuilt. The count on 2026-11-27 was 4; 40 is roughly
# "a few weeks of ordinary work" for this repo, enough that a real redesign
# trips it and a tweak does not.
MAX_UI_CHANGES = 40
UI_FILES = ("src/family_hub/web/static/styles.css",
            "src/family_hub/web/static/hub.js",
            "src/family_hub/web/static/common.js",
            "src/family_hub/web/static/now.js",
            "src/family_hub/web/static/settings.js",
            "src/family_hub/web/static/preview.js",
            "src/family_hub/web/static/far.js",
            "src/family_hub/web/static/newyear.js",
            "src/family_hub/web/static/xmas.js",
            "src/family_hub/web/static/winter.js",
            "src/family_hub/web/static/days.js",
            "src/family_hub/web/static/sky.js",
            "src/family_hub/web/static/camzoom.js")

# Registry id -> words the README may use for it (any one is enough, case
# does not matter). A new registry id with no entry here fails the test, so
# whoever adds an integration decides how the README names it.
README_NAMES = {
    "chores": ("chores",),
    "rewards": ("chore wallet",),
    "todos": ("to-dos",),
    "year_review": ("year in review",),
    "right_now": ("right now",),
    "evening": ("evening view",),
    "backups": ("backups",),
    "google_calendar": ("google calendar",),
    "ics_calendar": ("ics feed", "ics/webcal"),
    "icloud_caldav": ("icloud",),
    "cameras": ("cameras",),
    "weather": ("weather",),
    "climate": ("climate",),
    "laundry": ("laundry",),
    "fleet": ("fleet console",),
    "printer": ("3d printer",),
    "away_dim": ("dim when nobody is home",),
    "calendar_birthdays": ("family birthdays",),
}
# Registry ids that are deliberately not in the README. Say why.
README_EXEMPT: dict[str, str] = {}

# The README shows a few pictures, each of something different. The owner, about
# the strip of looks it once had: "I don't think we need 20 pictures that look
# nearly identical." More pictures belong in features.md or looks.md.
MAX_README_PICTURES = 4


# ---- pure helpers (tested on broken input below) ----

def registry_ids() -> list[str]:
    """Every integration id the registry can list, available or not."""
    cfg = SimpleNamespace(calendars=[], fleet=None, laundry=None)
    return [i["id"] for i in available_integrations(cfg, {})]


def has_phrase(low: str, phrase: str) -> bool:
    """Whole-word match, so "ics" is not found inside "heuristics"."""
    return bool(re.search(rf"(?<![\w-]){re.escape(phrase)}(?![\w-])", low))


def integrations_missing(readme: str, ids, names=README_NAMES, exempt=README_EXEMPT):
    low = readme.lower()
    out = []
    for iid in ids:
        if iid in exempt:
            continue
        if iid not in names:
            out.append(f"{iid} (no README name chosen in README_NAMES)")
        elif not any(has_phrase(low, w) for w in names[iid]):
            out.append(f"{iid} (README should say {names[iid][0]!r})")
    return out


def settings_sections(js: str) -> list[str]:
    """The groups down the side of Settings, by the name a person sees."""
    block = re.search(r"const ST_PAGES = \{(.*?)\n\};", js, re.S)
    assert block, "ST_PAGES not found in settings.js"
    return re.findall(r"^  \w+: \{ ic: '\w+', name: '([^']+)'", block.group(1), re.M)


def sections_missing(readme: str, labels):
    """A label counts only in its bold form (**Display**), which the README's
    Settings bullet uses; plain words like "display" or "looks" appear everywhere.
    The app writes curly apostrophes and the README straight ones."""
    plain = readme.replace("\u2019", "'")
    return [s for s in labels if f"**{s.replace(chr(0x2019), chr(39))}**" not in plain]


def linked_pictures(text: str, folder: str = "") -> set[str]:
    """Pictures a page links, as paths from the repo root. `folder` is where
    the page sits ("docs/" for the pages in docs)."""
    kinds = r"[\w./-]+\.(?:png|jpe?g|webp)"
    return {folder + p for p in re.findall(rf'(?:src|href)="({kinds})"', text)
            + re.findall(rf"\]\(({kinds})\)", text)}


def shown_pictures(readme: str) -> list[str]:
    """The pictures a visitor sees on the page, moving ones too. Badges are
    from other sites, and a link to a picture shows nothing."""
    kinds = r"[\w./-]+\.(?:png|jpe?g|webp|gif)"
    return re.findall(rf'<img\b[^>]*?\ssrc="({kinds})"', readme) + re.findall(rf"!\[[^\]]*\]\(({kinds})\)", readme)


def produced_pictures(cfg: dict) -> set[str]:
    """What art/make_gallery.py writes for the pages, from gallery.json."""
    out = {f"docs/{n}" for n in ("kitchen.webp", "hub.png", "phone.png", "seasons.jpg", "streak.jpg", "year.jpg",
                                 "settings.jpg", "far.jpg", "pages.jpg")}
    for s in cfg["shots"]:
        out |= {f"docs/gallery/{s['name']}.jpg", f"docs/gallery/{s['name']}-thumb.jpg"}
    return out


def picture_problems(linked: set[str], cfg: dict, on_disk: set[str]):
    produced = produced_pictures(cfg)
    problems = [f"a page links {p}, which does not exist" for p in sorted(linked - on_disk)]
    problems += [f"{p} is built by make_gallery.py but no page shows it"
                 for p in sorted(produced - linked)]
    problems += [f"{p} is in docs/gallery but gallery.json does not make it"
                 for p in sorted(p for p in on_disk
                                 if p.startswith("docs/gallery/") and p not in produced)]
    return problems


def staleness_message(n: int, limit: int = MAX_UI_CHANGES):
    if n > limit:
        return (f"The README pictures are {n} UI changes old; rebuild them "
                f"with `python art/make_gallery.py`.")
    return None


# ---- the helpers catch what they claim to (broken copies) ----

def test_missing_integration_is_caught():
    assert integrations_missing("Chores and weather only", ["laundry"])
    assert integrations_missing("Laundry", ["brand_new"])        # unmapped id
    assert not integrations_missing("Laundry", ["brand_new"], exempt={"brand_new": "internal"})


def test_missing_settings_section_is_caught():
    assert sections_missing("**Display** only", ["Display", "Backups"]) == ["Backups"]
    assert sections_missing("the display modes and looks", ["Display", "Looks"]) == ["Display", "Looks"]
    assert sections_missing("**What's on**", ["What\u2019s on", "What\u2019s off"]) == ["What\u2019s off"]


def test_heuristics_is_not_ics():
    assert integrations_missing("a few heuristics here", ["ics_calendar"])
    assert not integrations_missing("any ICS feed works", ["ics_calendar"])
    assert not integrations_missing("any ICS/webcal feeds", ["ics_calendar"])


def test_broken_pictures_are_caught():
    cfg = {"shots": [{"name": "dark"}]}
    linked = linked_pictures('<img src="gallery/dark.jpg"> ![x](gallery/gone.jpg)', "docs/")
    assert linked == {"docs/gallery/dark.jpg", "docs/gallery/gone.jpg"}
    on_disk = {"docs/gallery/dark.jpg", "docs/gallery/stray.jpg"}
    text = "\n".join(picture_problems(linked, cfg, on_disk))
    assert "gone.jpg, which does not exist" in text          # dead link
    assert "dark-thumb.jpg is built" in text                 # orphan produced
    assert "stray.jpg is in docs/gallery" in text            # orphan on disk


def test_a_picture_is_counted_when_it_shows_and_not_when_it_is_only_linked():
    page = ('[![CI](https://x.test/badge.svg)](https://x.test) ![a](docs/a.png) '
            '<a href="docs/b.jpg"><img src="docs/c.webp" alt="c"></a><img width="50%" src="docs/d.png">')
    assert sorted(shown_pictures(page)) == ["docs/a.png", "docs/c.webp", "docs/d.png"]


def test_staleness_message_is_plain():
    assert staleness_message(41) == ("The README pictures are 41 UI changes old; "
                                     "rebuild them with `python art/make_gallery.py`.")
    assert staleness_message(40) is None


# ---- the real README ----

@pytest.mark.engine_checkout
def test_every_integration_is_in_the_readme():
    missing = integrations_missing(README.read_text(), registry_ids())
    assert not missing, "The README does not name: " + "; ".join(missing)


@pytest.mark.engine_checkout
def test_every_settings_section_is_in_the_features_page():
    labels = settings_sections((STATIC / "settings.js").read_text())
    assert len(labels) >= 11, labels
    # only its own section: "Dimming" and "Backups" are bold elsewhere too
    section = re.search(r"^## Settings\n(.*?)(?=^## |\Z)", FEATURES.read_text(), re.M | re.S)
    assert section, "docs/features.md has no Settings section"
    missing = sections_missing(section.group(1), labels)
    assert not missing, "docs/features.md never names these Settings sections: " + ", ".join(missing)


@pytest.mark.engine_checkout
def test_every_integration_is_in_the_features_page():
    missing = integrations_missing(FEATURES.read_text(), registry_ids())
    assert not missing, "docs/features.md does not name: " + "; ".join(missing)


def heading_anchors(text: str) -> set[str]:
    """The #anchors GitHub gives a page's headings; a repeat gets -1, -2."""
    out, seen = set(), {}
    text = re.sub(r"^```.*?^```", "", text, flags=re.M | re.S)
    for h in re.findall(r"^#+ (.+)$", text, re.M):
        slug = re.sub(r"[^\w\- ]", "", h.strip().lower()).replace(" ", "-")
        n = seen.get(slug, 0)
        seen[slug] = n + 1
        out.add(f"{slug}-{n}" if n else slug)
    return out


def test_heading_anchors_match_github():
    text = "# \u2708 Trip\n## A & b\n## A & b\n```\n# not a heading\n```\n"
    assert heading_anchors(text) == {"-trip", "a--b", "a--b-1"}


def broken_links(page: pathlib.Path) -> list[str]:
    """Links to a file that is not there, or to a heading the page lacks."""
    out = []
    text = page.read_text()
    for target in re.findall(r"\]\(([^)\s]+)\)", text) + re.findall(r'<a\b[^>]*?\shref="([^"]+)"', text):
        if re.match(r"[a-z]+:", target):
            continue
        path, _, anchor = target.partition("#")
        dest = (page.parent / path).resolve() if path else page
        if not dest.exists():
            out.append(f"{page.name}: {target}")
        elif anchor and dest.suffix == ".md":
            if anchor not in heading_anchors(dest.read_text()):
                out.append(f"{page.name}: {target}")
    return out


def test_a_broken_link_is_caught(tmp_path):
    (tmp_path / "b.md").write_text("## Two words\n")
    page = tmp_path / "a.md"
    page.write_text("[x](b.md) [x](b.md#two-words) [x](https://x.test/gone.md)")
    assert broken_links(page) == []
    page.write_text("[x](gone.md) [x](b.md#nope) [x](#nope)")
    assert broken_links(page) == ["a.md: gone.md", "a.md: b.md#nope", "a.md: #nope"]
    page.write_text('<a href="b.md">x</a> <a class="y" href="gone.md">x</a>')
    assert broken_links(page) == ["a.md: gone.md"]


@pytest.mark.engine_checkout
def test_the_readme_and_the_pages_it_was_split_into_have_no_dead_links():
    pages = [README, ROOT / "CONTRIBUTING.md", FEATURES, LOOKS,
             ROOT / "docs" / "configuration.md", ROOT / "docs" / "how-it-works.md",
             ROOT / "docs" / "adding-a-feature.md"]
    assert [b for p in pages for b in broken_links(p)] == []


@pytest.mark.engine_checkout
def test_the_pictures_exist_and_none_are_orphans():
    cfg = json.loads((ROOT / "art" / "gallery.json").read_text())
    on_disk = {p.relative_to(ROOT).as_posix() for p in (ROOT / "docs").rglob("*")
               if p.suffix in (".png", ".jpg", ".jpeg", ".webp")}
    linked = (linked_pictures(README.read_text()) | linked_pictures(FEATURES.read_text(), "docs/")
              | linked_pictures(LOOKS.read_text(), "docs/"))
    problems = picture_problems(linked, cfg, on_disk)
    assert not problems, "\n".join(problems)


@pytest.mark.engine_checkout
def test_the_readme_shows_a_few_different_pictures():
    shown = shown_pictures(README.read_text())
    assert len(shown) == len(set(shown)) <= MAX_README_PICTURES, shown
    assert {"docs/kitchen.webp", "docs/hub.png", "docs/phone.png", "docs/streak.jpg"} <= set(shown)


# The last commit that made or retook a picture. Taking one away is not
# retaking the rest, so a commit that only deletes does not count.
LAST_REBUILD = ("log", "-1", "--format=%H", "--diff-filter=AM", "--")


def _git(*args, cwd=ROOT):
    return subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, timeout=60)


def test_deleting_a_picture_does_not_count_as_retaking_them(tmp_path):
    def run(*args):
        r = _git("-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false",
                 "-c", "core.hooksPath=/dev/null", *args, cwd=tmp_path)
        assert r.returncode == 0, r.stderr
        return r.stdout.strip()
    gal = tmp_path / "docs" / "gallery"
    gal.mkdir(parents=True)
    for n in ("a.jpg", "b.jpg"):
        (gal / n).write_text(n)
    run("init", "-q")
    run("add", "-A")
    run("commit", "-qm", "made")
    made = run("rev-parse", "HEAD")
    (gal / "b.jpg").unlink()
    run("commit", "-qam", "deleted")
    assert run(*LAST_REBUILD, "docs/gallery") == made
    (gal / "a.jpg").write_text("new")
    run("commit", "-qam", "retaken")
    assert run(*LAST_REBUILD, "docs/gallery") == run("rev-parse", "HEAD") != made


@pytest.mark.engine_checkout
@pytest.mark.parametrize("pictures", ["docs/gallery", "docs/hub.png"])
def test_readme_pictures_are_not_stale(pictures):
    probe = _git("rev-parse", "--is-shallow-repository")
    if probe.returncode != 0:
        pytest.skip("git history is not available here")
    if probe.stdout.strip() == "true":
        why = ("shallow clone: the history needed to count UI changes is missing "
               "(CI checks out with fetch-depth: 0)")
        if os.environ.get("CI"):
            pytest.fail(why + "; in CI that means the check never ran")
        pytest.skip(why)
    last = _git(*LAST_REBUILD, pictures)
    sha = last.stdout.strip()
    if last.returncode != 0 or not sha:
        # The gallery pictures exist (the orphan test requires them), so a
        # history that never touched them means a rename or a broken pathspec,
        # never "nothing to check".
        if (ROOT / pictures).exists():
            pytest.fail(f"{pictures} exists but no commit touches it: was it renamed?")
        pytest.skip(f"no commit has touched {pictures} yet")
    n = _git("rev-list", "--count", f"{sha}..HEAD", "--", *UI_FILES)
    assert n.returncode == 0, n.stderr
    msg = staleness_message(int(n.stdout))
    assert msg is None, msg


@pytest.mark.engine_checkout
def test_the_docs_count_the_looks():
    looks = re.findall(r'\{ id: "[a-z]+-[a-z0-9-]+", name:', (STATIC / "theme.js").read_text())
    assert len(looks) > 50
    assert f"{len(looks)} seasonal looks" in README.read_text()
    assert f"*{len(looks)} looks" in FEATURES.read_text()
