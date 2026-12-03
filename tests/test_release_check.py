"""scripts/release.py --check: the release's own changelog steps, on the working
tree, changing nothing. One function (release_problem) behind --check and the
changelog guard, so a landing tool that runs --check sees exactly what a release
would stop on (2026-12-03: three copies of the fragment rules had drifted)."""
import importlib.util
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]


def _load(name, rel):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / rel)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


release = _load("release_check_release", "release.py")
guard = _load("release_check_guard", "check_changelog.py")

EMPTY = "# Changelog\n\n## [Unreleased]\n\n## [1.0.0] - 2026-08-17\n### Added\n- Baseline\n"
WITH_BULLETS = "# Changelog\n\n## [Unreleased]\n\n### Added\n- A thing\n\n## [1.0.0] - 2026-08-17\n### Added\n- Baseline\n"
UNCATEGORIZED = "# Changelog\n\n## [Unreleased]\n\n- A bullet with no category\n\n## [1.0.0] - 2026-08-17\n### Added\n- Baseline\n"
GOOD = "### Fixed\n- A fix\n"


@pytest.fixture
def tree(tmp_path, monkeypatch):
    d = tmp_path / "changelog.d"
    d.mkdir()
    cf = tmp_path / "CHANGELOG.md"
    monkeypatch.setattr(release, "CHANGELOG_FILE", cf)
    monkeypatch.setattr(release, "FRAGMENT_DIR", d)
    return cf, d


def _before(cf, d):
    return cf.read_bytes(), sorted((p.name, p.read_bytes()) for p in d.iterdir())


def test_check_passes_with_a_good_fragment_and_changes_nothing(tree, capsys):
    cf, d = tree
    cf.write_text(EMPTY, encoding="utf-8")
    (d / "feat-a.md").write_text(GOOD)
    before = _before(cf, d)
    assert release.main(["--check"]) == 0
    assert _before(cf, d) == before
    assert "go through" in capsys.readouterr().out


def test_check_passes_with_unreleased_bullets_and_no_fragment(tree):
    cf, d = tree
    cf.write_text(WITH_BULLETS, encoding="utf-8")
    assert release.main(["--check"]) == 0


def test_check_refuses_an_empty_release(tree, capsys):
    cf, d = tree
    cf.write_text(EMPTY, encoding="utf-8")
    assert release.main(["--check"]) == 1
    assert "nothing to release" in capsys.readouterr().err


@pytest.mark.parametrize("text", ["- a bullet with no category\n", "### Added\n\n", ""])
def test_check_prints_the_release_error_for_a_bad_fragment(tree, capsys, text):
    cf, d = tree
    cf.write_text(EMPTY, encoding="utf-8")
    (d / "bad.md").write_text(text)
    assert release.main(["--check"]) == 1
    assert "changelog.d/bad.md" in capsys.readouterr().err


def test_check_refuses_a_bad_sibling_file(tree, capsys):
    cf, d = tree
    cf.write_text(EMPTY, encoding="utf-8")
    (d / "feat-a.md").write_text(GOOD)
    (d / "notes.txt").write_text("x")
    assert release.main(["--check"]) == 1
    assert "not a fragment" in capsys.readouterr().err


def test_check_refuses_an_uncategorized_unreleased_bullet_beside_a_fragment(tree, capsys):
    cf, d = tree
    cf.write_text(UNCATEGORIZED, encoding="utf-8")
    (d / "feat-a.md").write_text(GOOD)
    assert release.main(["--check"]) == 1
    assert "[Unreleased]" in capsys.readouterr().err


def test_check_says_exactly_what_a_real_release_says(tree, capsys, monkeypatch):
    """The same input stops --check and a real cut with the same message."""
    cf, d = tree
    cf.write_text(EMPTY, encoding="utf-8")
    (d / "bad.md").write_text("- no heading\n")
    release.main(["--check"])
    check_err = capsys.readouterr().err
    monkeypatch.setattr(release, "VERSION_FILE", cf.parent / "VERSION")
    (cf.parent / "VERSION").write_text("1.0.0\n")
    monkeypatch.setattr(release, "INDEX_HTML", cf.parent / "index.html")
    (cf.parent / "index.html").write_text("")
    assert release.main(["patch", "--dry-run"]) == 1
    assert capsys.readouterr().err == check_err


def test_check_needs_no_clean_tree_and_no_part(tree):
    cf, d = tree
    cf.write_text(WITH_BULLETS, encoding="utf-8")
    assert release.main(["--check"]) == 0


@pytest.mark.parametrize("argv", [[], ["patch", "--check"], ["--check", "--dry-run"]])
def test_a_part_or_check_but_not_both_or_neither(argv):
    with pytest.raises(SystemExit):
        release.main(argv)


def test_the_guard_uses_the_same_function_as_check(tree):
    """The guard passes a tree with nothing to release, and stops on what --check stops on."""
    cf, d = tree
    assert guard.fragment_problem(d, EMPTY) is None
    (d / "bad.md").write_text("- no heading\n")
    assert guard.fragment_problem(d, EMPTY) == release.release_problem(EMPTY, d)
    (d / "bad.md").unlink()
    (d / "feat-a.md").write_text(GOOD)
    assert guard.fragment_problem(d, UNCATEGORIZED) == release.release_problem(UNCATEGORIZED, d)
    assert guard.fragment_problem(d, UNCATEGORIZED) is not None
