"""scripts/check_changelog.py — the enforced "did you log this change?" guard.

Runs in CI (blocking on PRs) and as a local pre-commit hook. A change under
src/ must add a bullet to the CHANGELOG's [Unreleased] section; docs-only and
test-only diffs are exempt (mirrors the review-exemption rule in CLAUDE.md).
"""
import importlib.util
from pathlib import Path

import pytest

_SPEC = importlib.util.spec_from_file_location(
    "check_changelog",
    Path(__file__).resolve().parents[1] / "scripts" / "check_changelog.py")
cc = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(cc)


# --- requires_entry ---------------------------------------------------------

def test_src_code_change_requires_an_entry():
    assert cc.requires_entry(["src/family_hub/app.py"]) is True


def test_docs_only_change_is_exempt():
    assert cc.requires_entry(["README.md", "docs/adding-a-feature.md"]) is False


def test_test_only_change_is_exempt():
    assert cc.requires_entry(["tests/test_api.py", "tests/js/hub-dom.test.mjs"]) is False


def test_src_markdown_is_exempt():
    assert cc.requires_entry(["src/family_hub/notes.md"]) is False


def test_mixed_change_with_src_code_requires_entry():
    assert cc.requires_entry(["README.md", "src/family_hub/app.py"]) is True


# --- gained_entry -----------------------------------------------------------

BASE = "## [Unreleased]\n### Added\n- old line\n\n## [1.0.0] — 2026-08-17\n- x\n"
HEAD_NEW = "## [Unreleased]\n### Added\n- old line\n- brand new line\n\n## [1.0.0] — 2026-08-17\n- x\n"


def test_gained_entry_true_when_a_new_bullet_appears():
    assert cc.gained_entry(BASE, HEAD_NEW) is True


def test_gained_entry_false_when_unreleased_unchanged():
    assert cc.gained_entry(BASE, BASE) is False


def test_gained_entry_false_when_only_a_released_section_changed():
    head = BASE.replace("- x", "- x\n- released tweak")
    assert cc.gained_entry(BASE, head) is False


def test_gained_entry_true_when_the_pr_also_cuts_the_release():
    """The house habit: a PR adds its bullets and runs release.py before merge,
    so its bullets land in a NEW dated section and [Unreleased] is empty."""
    head = ("## [Unreleased]\n\n## [1.1.0] - 2026-08-18\n### Added\n- old line\n"
            "- brand new line\n\n## [1.0.0] - 2026-08-17\n- x\n")
    assert cc.gained_entry(BASE, head) is True


def test_gained_entry_false_when_a_release_only_rolls_existing_bullets():
    """Rolling bullets that were already written is not a new entry."""
    head = ("## [Unreleased]\n\n## [1.1.0] - 2026-08-18\n### Added\n- old line\n"
            "\n## [1.0.0] - 2026-08-17\n- x\n")
    assert cc.gained_entry(BASE, head) is False


def test_gained_entry_false_when_an_old_bullet_is_copied_into_a_new_section():
    head = ("## [Unreleased]\n\n## [1.1.0] - 2026-08-18\n- x\n"
            "\n## [1.0.0] - 2026-08-17\n- x\n")
    assert cc.gained_entry(BASE, head) is False


# --- main() integration: the actual BLOCK/PASS enforcement -------------------
# The pure predicates above don't prove the guard blocks. These drive main() in
# a throwaway git repo so a defanged guard (inverted condition, wrong ref,
# silent-open on git error) fails a test instead of silently shipping.

import subprocess


def _git(repo, *a):
    return subprocess.run(["git", *a], cwd=repo, check=True,
                          capture_output=True, text=True, encoding="utf-8").stdout


def _write(repo, rel, text):
    p = repo / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf-8")


def _repo(tmp_path):
    repo = tmp_path / "repo"
    repo.mkdir()
    _git(repo, "init", "-q")
    _git(repo, "config", "user.email", "t@example.com")
    _git(repo, "config", "user.name", "T")
    _git(repo, "config", "commit.gpgsign", "false")
    # Hermetic: a machine-wide core.hooksPath (a global pre-commit guard) must
    # not judge the throwaway repo's fixture commits.
    _git(repo, "config", "core.hooksPath", str(tmp_path / "no-hooks"))
    return repo


_SEED = ("## [Unreleased]\n### Added\n- seed\n\n"
         "## [1.0.0] — 2026-08-17\n### Added\n- base\n")


def test_main_staged_BLOCKS_src_change_without_entry(tmp_path, monkeypatch):
    repo = _repo(tmp_path)
    _write(repo, "CHANGELOG.md", _SEED)
    _write(repo, "src/family_hub/app.py", "x = 1\n")
    _git(repo, "add", "-A"); _git(repo, "commit", "-q", "-m", "init")
    _write(repo, "src/family_hub/app.py", "x = 2\n")   # src change, NO new bullet
    _git(repo, "add", "src/family_hub/app.py")
    monkeypatch.setattr(cc, "REPO_ROOT", repo)
    assert cc.main(["--staged"]) == 1


def test_main_staged_PASSES_when_entry_added(tmp_path, monkeypatch):
    repo = _repo(tmp_path)
    _write(repo, "CHANGELOG.md", _SEED)
    _write(repo, "src/family_hub/app.py", "x = 1\n")
    _git(repo, "add", "-A"); _git(repo, "commit", "-q", "-m", "init")
    _write(repo, "src/family_hub/app.py", "x = 2\n")
    _write(repo, "CHANGELOG.md", _SEED.replace("- seed\n", "- seed\n- new thing\n"))
    _git(repo, "add", "-A")
    monkeypatch.setattr(cc, "REPO_ROOT", repo)
    assert cc.main(["--staged"]) == 0


def test_main_staged_EXEMPTS_docs_only(tmp_path, monkeypatch):
    repo = _repo(tmp_path)
    _write(repo, "CHANGELOG.md", _SEED)
    _write(repo, "README.md", "hi\n")
    _git(repo, "add", "-A"); _git(repo, "commit", "-q", "-m", "init")
    _write(repo, "README.md", "hi there\n")
    _git(repo, "add", "README.md")
    monkeypatch.setattr(cc, "REPO_ROOT", repo)
    assert cc.main(["--staged"]) == 0


def test_main_base_BLOCKS_pr_branched_before_a_release(tmp_path, monkeypatch):
    """A PR branched before a release, changing src with no new bullet, must be
    BLOCKED — even though the release emptied [Unreleased] on the base tip.
    Reading the tip (empty) instead of the merge base let this pass for free."""
    repo = _repo(tmp_path)
    _write(repo, "CHANGELOG.md", _SEED)               # [Unreleased] has 'seed'
    _write(repo, "src/family_hub/app.py", "x = 1\n")
    _git(repo, "add", "-A"); _git(repo, "commit", "-q", "-m", "M")
    default = _git(repo, "rev-parse", "--abbrev-ref", "HEAD").strip()
    _git(repo, "checkout", "-q", "-b", "feature")
    _write(repo, "src/family_hub/app.py", "x = 2\n")   # src change, NO new bullet
    _git(repo, "add", "-A"); _git(repo, "commit", "-q", "-m", "feature")
    _git(repo, "checkout", "-q", default)
    # cut a release on the base: [Unreleased] goes empty
    _write(repo, "CHANGELOG.md",
           "## [Unreleased]\n\n## [1.1.0] — 2026-08-18\n### Added\n- seed\n\n"
           "## [1.0.0] — 2026-08-17\n### Added\n- base\n")
    _git(repo, "add", "-A"); _git(repo, "commit", "-q", "-m", "release 1.1.0")
    _git(repo, "checkout", "-q", "feature")
    monkeypatch.setattr(cc, "REPO_ROOT", repo)
    assert cc.main(["--base", default]) == 1


def test_main_base_fails_LOUD_on_unresolvable_ref(tmp_path, monkeypatch):
    """An enforcement gate must fail CLOSED: a bad ref raises, it does not
    silently pass (the old _show swallowed git errors and waved PRs through)."""
    repo = _repo(tmp_path)
    _write(repo, "CHANGELOG.md", _SEED)
    _write(repo, "src/family_hub/app.py", "x = 1\n")
    _git(repo, "add", "-A"); _git(repo, "commit", "-q", "-m", "init")
    monkeypatch.setattr(cc, "REPO_ROOT", repo)
    with pytest.raises(subprocess.CalledProcessError):
        cc.main(["--base", "no-such-ref"])


# --- is_release exemption (a release rolls [Unreleased], can't add a bullet) --

def test_release_diff_is_recognized():
    assert cc.is_release(["VERSION", "CHANGELOG.md",
                          "src/family_hub/web/static/index.html"]) is True


def test_non_release_src_change_is_not_a_release():
    assert cc.is_release(["src/family_hub/app.py", "CHANGELOG.md"]) is False


def test_feature_diff_that_also_bumps_version_is_not_a_release():
    """Touching VERSION alone used to exempt the whole diff, so a feature PR
    that bumped VERSION skipped the changelog rule. Only a diff limited to the
    files release.py writes is a release."""
    assert cc.is_release(["VERSION", "CHANGELOG.md",
                          "src/family_hub/web/static/index.html",
                          "src/family_hub/app.py"]) is False
    assert cc.is_release(["VERSION", "src/family_hub/app.py"]) is False


def test_release_needs_version_among_the_release_files():
    assert cc.is_release(["CHANGELOG.md",
                          "src/family_hub/web/static/index.html"]) is False
    assert cc.is_release(["VERSION"]) is True


def test_release_file_list_matches_what_release_py_writes():
    """The exemption must track release.py, or a real release would be judged
    against a stale list."""
    spec = importlib.util.spec_from_file_location(
        "release", Path(__file__).resolve().parents[1] / "scripts" / "release.py")
    rel = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(rel)
    written = {"VERSION", "CHANGELOG.md",
               str(rel.INDEX_HTML.relative_to(rel.REPO_ROOT))}
    assert set(cc.RELEASE_FILES) == written


def test_main_staged_BLOCKS_version_bump_riding_on_a_src_change(tmp_path, monkeypatch):
    repo = _repo(tmp_path)
    _write(repo, "CHANGELOG.md", _SEED)
    _write(repo, "VERSION", "1.0.0\n")
    _write(repo, "src/family_hub/app.py", "x = 1\n")
    _git(repo, "add", "-A"); _git(repo, "commit", "-q", "-m", "init")
    _write(repo, "VERSION", "1.0.1\n")
    _write(repo, "src/family_hub/app.py", "x = 2\n")   # no new bullet
    _git(repo, "add", "-A")
    monkeypatch.setattr(cc, "REPO_ROOT", repo)
    assert cc.main(["--staged"]) == 1


def test_main_staged_PASSES_a_real_release(tmp_path, monkeypatch):
    repo = _repo(tmp_path)
    _write(repo, "CHANGELOG.md", _SEED)
    _write(repo, "VERSION", "1.0.0\n")
    _write(repo, "src/family_hub/web/static/index.html", "hub.js?v=1.0.0\n")
    _git(repo, "add", "-A"); _git(repo, "commit", "-q", "-m", "init")
    _write(repo, "VERSION", "1.1.0\n")
    _write(repo, "src/family_hub/web/static/index.html", "hub.js?v=1.1.0\n")
    _write(repo, "CHANGELOG.md", "## [Unreleased]\n\n## [1.1.0] - 2026-08-18\n"
           "### Added\n- seed\n\n## [1.0.0] - 2026-08-17\n### Added\n- base\n")
    _git(repo, "add", "-A")
    monkeypatch.setattr(cc, "REPO_ROOT", repo)
    assert cc.main(["--staged"]) == 0


def test_main_base_PASSES_a_feature_pr_that_cuts_its_own_release(tmp_path, monkeypatch):
    repo = _repo(tmp_path)
    _write(repo, "CHANGELOG.md", _SEED)
    _write(repo, "VERSION", "1.0.0\n")
    _write(repo, "src/family_hub/app.py", "x = 1\n")
    _git(repo, "add", "-A"); _git(repo, "commit", "-q", "-m", "M")
    default = _git(repo, "rev-parse", "--abbrev-ref", "HEAD").strip()
    _git(repo, "checkout", "-q", "-b", "feature")
    _write(repo, "src/family_hub/app.py", "x = 2\n")
    _write(repo, "VERSION", "1.1.0\n")
    _write(repo, "CHANGELOG.md",
           "## [Unreleased]\n\n## [1.1.0] - 2026-08-18\n### Fixed\n- the new fix\n"
           "### Added\n- seed\n\n## [1.0.0] - 2026-08-17\n### Added\n- base\n")
    _git(repo, "add", "-A"); _git(repo, "commit", "-q", "-m", "feature + release")
    monkeypatch.setattr(cc, "REPO_ROOT", repo)
    assert cc.main(["--base", default]) == 0


# --- changelog.d/ fragments ---------------------------------------------------

def test_is_fragment_only_matches_flat_md_files_other_than_the_readme():
    assert cc.is_fragment("changelog.d/feat-x.md")
    assert not cc.is_fragment("changelog.d/README.md")
    assert not cc.is_fragment("changelog.d/sub/x.md")
    assert not cc.is_fragment("changelog.d/x.txt")
    assert not cc.is_fragment("docs/changelog.d/x.md")


def test_fragment_gained_entry_needs_a_bullet_the_base_lacked():
    assert cc.fragment_gained_entry({}, {"changelog.d/a.md": "### Added\n- new\n"})
    assert not cc.fragment_gained_entry({}, {"changelog.d/a.md": "### Added\n"})
    assert not cc.fragment_gained_entry({"changelog.d/a.md": "- same\n"}, {"changelog.d/a.md": "- same\n"})
    assert cc.fragment_gained_entry({"changelog.d/a.md": "- same\n"}, {"changelog.d/a.md": "- same\n- more\n"})
    assert not cc.fragment_gained_entry({}, {"changelog.d/README.md": "- not an entry\n"})


def test_a_release_that_deletes_fragments_is_still_a_release():
    assert cc.is_release(["VERSION", "CHANGELOG.md", "src/family_hub/web/static/index.html",
                          "changelog.d/feat-x.md"]) is True
    assert cc.is_release(["VERSION", "src/family_hub/app.py", "changelog.d/feat-x.md"]) is False


def test_main_staged_PASSES_a_src_change_with_a_new_fragment(tmp_path, monkeypatch):
    repo = _repo(tmp_path)
    _write(repo, "CHANGELOG.md", _SEED)
    _write(repo, "src/family_hub/app.py", "x = 1\n")
    _git(repo, "add", "-A"); _git(repo, "commit", "-q", "-m", "init")
    _write(repo, "src/family_hub/app.py", "x = 2\n")
    _write(repo, "changelog.d/feat-x.md", "### Added\n- the new thing\n")
    _git(repo, "add", "-A")
    monkeypatch.setattr(cc, "REPO_ROOT", repo)
    assert cc.main(["--staged"]) == 0


def test_main_staged_BLOCKS_a_src_change_with_an_empty_or_readme_only_fragment(tmp_path, monkeypatch):
    repo = _repo(tmp_path)
    _write(repo, "CHANGELOG.md", _SEED)
    _write(repo, "src/family_hub/app.py", "x = 1\n")
    _git(repo, "add", "-A"); _git(repo, "commit", "-q", "-m", "init")
    _write(repo, "src/family_hub/app.py", "x = 2\n")
    _write(repo, "changelog.d/feat-x.md", "### Added\n")          # a heading, no bullet
    _write(repo, "changelog.d/README.md", "- explains the folder\n")
    _git(repo, "add", "-A")
    monkeypatch.setattr(cc, "REPO_ROOT", repo)
    assert cc.main(["--staged"]) == 1


def test_main_staged_BLOCKS_a_second_src_commit_that_adds_no_new_bullet(tmp_path, monkeypatch):
    repo = _repo(tmp_path)
    _write(repo, "CHANGELOG.md", _SEED)
    _write(repo, "src/family_hub/app.py", "x = 1\n")
    _write(repo, "changelog.d/feat-x.md", "### Added\n- the new thing\n")
    _git(repo, "add", "-A"); _git(repo, "commit", "-q", "-m", "init")
    _write(repo, "src/family_hub/app.py", "x = 2\n")             # more code, same bullet
    _git(repo, "add", "-A")
    monkeypatch.setattr(cc, "REPO_ROOT", repo)
    assert cc.main(["--staged"]) == 1


def test_main_base_PASSES_a_feature_pr_with_a_fragment_and_no_changelog_edit(tmp_path, monkeypatch):
    repo = _repo(tmp_path)
    _write(repo, "CHANGELOG.md", _SEED)
    _write(repo, "src/family_hub/app.py", "x = 1\n")
    _git(repo, "add", "-A"); _git(repo, "commit", "-q", "-m", "M")
    default = _git(repo, "rev-parse", "--abbrev-ref", "HEAD").strip()
    _git(repo, "checkout", "-q", "-b", "feature")
    _write(repo, "src/family_hub/app.py", "x = 2\n")
    _write(repo, "changelog.d/feature.md", "### Fixed\n- the new fix\n")
    _git(repo, "add", "-A"); _git(repo, "commit", "-q", "-m", "feature")
    monkeypatch.setattr(cc, "REPO_ROOT", repo)
    assert cc.main(["--base", default]) == 0
    # and the same PR without the fragment is blocked
    _git(repo, "rm", "-q", "changelog.d/feature.md"); _git(repo, "commit", "-q", "-m", "drop it")
    assert cc.main(["--base", default]) == 1


# --- the guard runs the release's own fragment-shape check -------------------

def _staged_repo(tmp_path, monkeypatch, files):
    repo = _repo(tmp_path)
    _write(repo, "CHANGELOG.md", _SEED)
    _write(repo, "src/family_hub/app.py", "x = 1\n")
    _git(repo, "add", "-A"); _git(repo, "commit", "-q", "-m", "init")
    _write(repo, "src/family_hub/app.py", "x = 2\n")
    for rel, text in files.items():
        _write(repo, rel, text)
    _git(repo, "add", "-A")
    monkeypatch.setattr(cc, "REPO_ROOT", repo)
    return repo


def test_guard_BLOCKS_a_fragment_with_a_bullet_but_no_category_heading(tmp_path, monkeypatch, capsys):
    _staged_repo(tmp_path, monkeypatch, {"changelog.d/feat-x.md": "- the new thing\n"})
    assert cc.main(["--staged"]) == 1
    err = capsys.readouterr().err
    assert "text before the first '### <category>' heading" in err   # release.py's message
    assert "'### Added'" in err                                       # and how to fix it


def test_guard_PASSES_a_well_formed_fragment(tmp_path, monkeypatch):
    _staged_repo(tmp_path, monkeypatch, {"changelog.d/feat-x.md": "### Added\n\n- the new thing\n"})
    assert cc.main(["--staged"]) == 0


def test_guard_BLOCKS_a_non_md_file_or_a_subfolder_in_changelog_d(tmp_path, monkeypatch, capsys):
    for name in ("changelog.d/notes.txt", "changelog.d/sub/feat-x.md"):
        case = tmp_path / name.replace("/", "_")
        case.mkdir()
        _staged_repo(case, monkeypatch,
                     {"changelog.d/feat-x.md": "### Added\n- ok\n", name: "### Added\n- x\n"})
        assert cc.main(["--staged"]) == 1, name
        assert "not a fragment" in capsys.readouterr().err


def test_guard_checks_every_fragment_even_on_a_docs_only_change(tmp_path, monkeypatch):
    repo = _repo(tmp_path)
    _write(repo, "CHANGELOG.md", _SEED)
    _write(repo, "changelog.d/old.md", "- no heading, committed earlier\n")
    _git(repo, "add", "-A"); _git(repo, "commit", "-q", "-m", "init")
    _write(repo, "docs/x.md", "hi\n")                       # exempt on its own
    _git(repo, "add", "-A")
    monkeypatch.setattr(cc, "REPO_ROOT", repo)
    assert cc.main(["--staged"]) == 1


def test_guard_BLOCKS_a_heading_with_no_bullet(tmp_path, monkeypatch, capsys):
    _staged_repo(tmp_path, monkeypatch, {"changelog.d/feat-x.md": "### Added\n"})
    assert cc.main(["--staged"]) == 1
    assert "no bullet in the fragment" in capsys.readouterr().err
