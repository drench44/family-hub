"""scripts/release.py — the version bump + changelog roll + asset stamp ceremony.

These pin the pure transforms (no real git needed): SemVer math, rolling
`[Unreleased]` into a dated release with a fresh empty `[Unreleased]` on top,
and stamping every `?v=` in index.html to the new version so the cache-busts
can never drift.
"""
import importlib.util
import re
from pathlib import Path

import pytest

_SPEC = importlib.util.spec_from_file_location(
    "release", Path(__file__).resolve().parents[1] / "scripts" / "release.py")
release = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(release)


# --- bump_version -----------------------------------------------------------

@pytest.mark.parametrize("version,part,expected", [
    ("1.2.3", "major", "2.0.0"),
    ("1.2.3", "minor", "1.3.0"),
    ("1.2.3", "patch", "1.2.4"),
    ("0.0.0", "minor", "0.1.0"),
])
def test_bump_version(version, part, expected):
    assert release.bump_version(version, part) == expected


def test_bump_version_rejects_bad_part():
    with pytest.raises(release.ReleaseError):
        release.bump_version("1.2.3", "sideways")


def test_bump_version_rejects_non_semver():
    with pytest.raises(release.ReleaseError):
        release.bump_version("v1.2", "patch")


# --- changelog roll ---------------------------------------------------------

CHANGELOG = """\
# Changelog

## [Unreleased]

### Added
- A new thing

## [1.0.0] — 2026-08-17
### Added
- Baseline
"""


def test_roll_changelog_moves_unreleased_into_a_dated_release():
    out = release.roll_changelog(CHANGELOG, "1.1.0", "2026-08-20")
    assert "## [1.1.0] — 2026-08-20" in out
    # the moved body rides along under the new dated heading
    dated = out.split("## [1.1.0]")[1].split("## [1.0.0]")[0]
    assert "- A new thing" in dated


def test_roll_changelog_opens_a_fresh_empty_unreleased_on_top():
    out = release.roll_changelog(CHANGELOG, "1.1.0", "2026-08-20")
    assert out.count("## [Unreleased]") == 1
    # the surviving [Unreleased] sits ABOVE the new release and carries no bullets
    head = out.split("## [1.1.0]")[0]
    assert "## [Unreleased]" in head
    assert "- A new thing" not in head


def test_unreleased_body_detects_content_and_emptiness():
    assert release.unreleased_body(CHANGELOG).strip() != ""
    empty = "# Changelog\n\n## [Unreleased]\n\n## [1.0.0] — 2026-08-17\n- x\n"
    assert release.unreleased_body(empty).strip() == ""


def test_roll_changelog_refuses_empty_unreleased():
    empty = "# Changelog\n\n## [Unreleased]\n\n## [1.0.0] — 2026-08-17\n- x\n"
    with pytest.raises(release.ReleaseError):
        release.roll_changelog(empty, "1.1.0", "2026-08-20")


# --- asset stamping ---------------------------------------------------------

def test_stamp_assets_rewrites_every_cache_bust_to_the_version():
    html = ('<link href="styles.css?v=80">\n'
            '<script src="theme.js?v=7"></script>\n'
            '<script src="hub.js?v=79"></script>')
    out = release.stamp_assets(html, "1.1.0")
    assert "styles.css?v=1.1.0" in out
    assert "theme.js?v=1.1.0" in out
    assert "hub.js?v=1.1.0" in out
    assert "?v=80" not in out and "?v=79" not in out and "?v=7" not in out


def test_stamp_assets_is_idempotent():
    html = '<script src="hub.js?v=1.1.0"></script>'
    assert release.stamp_assets(html, "1.1.0") == html


# --- main() : preconditions + the real commit/tag ceremony ------------------

import subprocess


def test_require_clean_tree_raises_when_dirty(monkeypatch):
    monkeypatch.setattr(release, "_git",
                        lambda *a: "M foo" if a and a[0] == "status" else "")
    with pytest.raises(release.ReleaseError):
        release._require_clean_tree()


def test_require_clean_tree_ok_when_clean(monkeypatch):
    monkeypatch.setattr(release, "_git", lambda *a: "")
    release._require_clean_tree()   # must not raise


def test_main_dry_run_writes_nothing(tmp_path, monkeypatch):
    """--dry-run must not mutate the release files (or touch git). Runs against a
    fixture with a NON-EMPTY [Unreleased] so it is independent of the live repo's
    release state: right after a real release [Unreleased] is empty, which makes
    a cut abort (rc 1) — so pinning this to the live tree broke the moment the
    first real release landed. The fixture keeps the intent (dry-run mutates
    nothing) without that coupling."""
    vf = tmp_path / "VERSION"
    vf.write_text("1.2.3\n")
    cf = tmp_path / "CHANGELOG.md"
    cf.write_text("# Changelog\n\n## [Unreleased]\n\n### Added\n- a change\n\n"
                  "## [1.2.3] — 2026-01-01\n\n### Added\n- prior\n")
    hf = tmp_path / "index.html"
    hf.write_text('<link href="styles.css?v=1.2.3">\n')
    monkeypatch.setattr(release, "VERSION_FILE", vf)
    monkeypatch.setattr(release, "CHANGELOG_FILE", cf)
    monkeypatch.setattr(release, "INDEX_HTML", hf)
    before = [f.read_bytes() for f in (vf, cf, hf)]
    rc = release.main(["patch", "--dry-run"])
    assert rc == 0, "dry-run against a releasable tree succeeds"
    assert [f.read_bytes() for f in (vf, cf, hf)] == before, "dry-run writes nothing"


def _git(repo, *a):
    return subprocess.run(["git", *a], cwd=repo, check=True,
                          capture_output=True, text=True, encoding="utf-8").stdout


def _release_repo(tmp_path, monkeypatch):
    """A throwaway repo wired exactly like a real clone: the changelog guard
    installed as a pre-commit hook (core.hooksPath=.githooks). Points release.py's
    file/root constants at it."""
    from pathlib import Path
    src_root = Path(__file__).resolve().parents[1]
    repo = tmp_path / "repo"
    (repo / "src" / "family_hub" / "web" / "static").mkdir(parents=True)
    (repo / "scripts").mkdir()
    (repo / ".githooks").mkdir()
    # the real guard + hook, so the release commit meets the same gate a clone has
    (repo / "scripts" / "check_changelog.py").write_text(
        (src_root / "scripts" / "check_changelog.py").read_text(encoding="utf-8"),
        encoding="utf-8")
    hook = repo / ".githooks" / "pre-commit"
    hook.write_text((src_root / ".githooks" / "pre-commit").read_text(encoding="utf-8"),
                    encoding="utf-8")
    hook.chmod(0o755)
    (repo / "VERSION").write_text("1.0.0\n", encoding="utf-8")
    (repo / "CHANGELOG.md").write_text(
        "## [Unreleased]\n### Added\n- a shipped-this-cycle thing\n\n"
        "## [1.0.0] — 2026-08-17\n### Added\n- base\n", encoding="utf-8")
    (repo / "src" / "family_hub" / "web" / "static" / "index.html").write_text(
        '<link href="styles.css?v=1.0.0"><script src="hub.js?v=1.0.0"></script>\n',
        encoding="utf-8")
    _git(repo, "init", "-q")
    _git(repo, "config", "user.email", "t@example.com")
    _git(repo, "config", "user.name", "T")
    _git(repo, "config", "commit.gpgsign", "false")
    _git(repo, "config", "core.hooksPath", ".githooks")
    _git(repo, "add", "-A"); _git(repo, "commit", "-q", "--no-verify", "-m", "init")
    monkeypatch.setattr(release, "REPO_ROOT", repo)
    monkeypatch.setattr(release, "VERSION_FILE", repo / "VERSION")
    monkeypatch.setattr(release, "CHANGELOG_FILE", repo / "CHANGELOG.md")
    monkeypatch.setattr(release, "INDEX_HTML",
                        repo / "src" / "family_hub" / "web" / "static" / "index.html")
    # every path, the fragment folder included: left pointing at the real
    # checkout, a branch's own fragment got rolled in and deleted (2026-12-04)
    monkeypatch.setattr(release, "FRAGMENT_DIR", repo / "changelog.d")
    return repo


def test_release_refuses_a_path_outside_the_repo_and_deletes_nothing(
        tmp_path, monkeypatch):
    repo = _release_repo(tmp_path, monkeypatch)
    outside = tmp_path / "elsewhere"
    outside.mkdir()
    frag = outside / "feat-x.md"
    frag.write_text("### Added\n\n- a thing\n", encoding="utf-8")
    monkeypatch.setattr(release, "FRAGMENT_DIR", outside)
    assert release.main(["minor"]) == 1
    assert frag.exists()
    assert (repo / "VERSION").read_text(encoding="utf-8") == "1.0.0\n"


def test_main_release_commits_and_tags_despite_the_pre_commit_hook(tmp_path, monkeypatch):
    """The release commit empties [Unreleased], which the changelog guard would
    (correctly, for any other commit) reject. release.py must still succeed on a
    hooks-installed clone — it commits with --no-verify. Without that, this
    release aborts and leaves a dirty, half-released tree."""
    repo = _release_repo(tmp_path, monkeypatch)
    rc = release.main(["minor"])
    assert rc == 0
    assert (repo / "VERSION").read_text(encoding="utf-8").strip() == "1.1.0"
    assert "## [1.1.0]" in (repo / "CHANGELOG.md").read_text(encoding="utf-8")
    assert _git(repo, "tag", "--list", "v1.1.0").strip() == "v1.1.0"
    # tree is clean (everything committed, nothing half-written)
    assert _git(repo, "status", "--porcelain").strip() == ""
    # the cache-busts were stamped to the new version
    assert "?v=1.1.0" in (repo / "src" / "family_hub" / "web" / "static"
                          / "index.html").read_text(encoding="utf-8")


def test_main_refuses_when_tag_already_exists(tmp_path, monkeypatch):
    repo = _release_repo(tmp_path, monkeypatch)
    _git(repo, "tag", "v1.0.1")           # the patch target already taken
    rc = release.main(["patch"])
    assert rc == 1
    assert (repo / "VERSION").read_text(encoding="utf-8").strip() == "1.0.0"  # untouched
    assert _git(repo, "status", "--porcelain").strip() == ""


def test_main_rolls_back_when_the_commit_fails(tmp_path, monkeypatch):
    """If the commit fails after the files are written (e.g. signing is required
    and fails — --no-verify skips hooks, not signing), the tree must be restored
    to HEAD: not left with staged bumped files, and no false 'restored' when it
    wasn't. git checkout -- (from the index) is a no-op after `git add`; the fix
    must restore from HEAD."""
    repo = _release_repo(tmp_path, monkeypatch)
    _git(repo, "config", "commit.gpgsign", "true")
    _git(repo, "config", "gpg.program", "/bin/false")   # signing always fails
    rc = release.main(["minor"])
    assert rc == 1
    assert (repo / "VERSION").read_text(encoding="utf-8").strip() == "1.0.0", \
        "VERSION must be restored to HEAD, not left bumped"
    assert _git(repo, "status", "--porcelain").strip() == "", \
        "no staged/half-written files may linger after a failed release"


def test_main_does_not_falsely_roll_back_a_landed_commit(tmp_path, monkeypatch):
    """If the commit LANDS but tagging fails, the release commit is real — the
    script must NOT restore (there's nothing to restore) and must NOT claim
    'nothing committed'. It reports the untagged commit instead."""
    repo = _release_repo(tmp_path, monkeypatch)
    real_git = release._git

    def fake_git(*a):
        if a and a[0] == "tag":
            raise subprocess.CalledProcessError(1, ["git", "tag"], stderr="boom")
        return real_git(*a)

    monkeypatch.setattr(release, "_git", fake_git)
    rc = release.main(["minor"])
    assert rc == 1
    # the commit is real and left intact
    assert real_git("log", "-1", "--format=%s").strip() == "release: v1.1.0"
    assert (repo / "VERSION").read_text(encoding="utf-8").strip() == "1.1.0"
    # the tag genuinely did not get created
    assert real_git("tag", "--list", "v1.1.0").strip() == ""


def test_main_reports_honestly_when_the_restore_also_fails(tmp_path, monkeypatch, capsys):
    """Commit fails AND the git-checkout restore ALSO fails: the script must NOT
    claim 'restored, nothing committed' (a false clean-tree claim the operator
    would trust and re-run release on top of). It reports the double failure."""
    repo = _release_repo(tmp_path, monkeypatch)
    _git(repo, "config", "commit.gpgsign", "true")
    _git(repo, "config", "gpg.program", "/bin/false")   # commit fails
    real_run = release.subprocess.run

    def fake_run(cmd, *a, **k):
        if list(cmd[:3]) == ["git", "checkout", "HEAD"]:
            return subprocess.CompletedProcess(cmd, 1, stdout="", stderr="restore boom")
        return real_run(cmd, *a, **k)

    monkeypatch.setattr(release.subprocess, "run", fake_run)
    rc = release.main(["minor"])
    assert rc == 1
    err = capsys.readouterr().err.lower()
    assert "restore also failed" in err
    assert "git status" in err


def test_release_commit_matches_the_ci_policy_main_allowlist(tmp_path, monkeypatch):
    """The release commit is the one commit that reaches main without a PR.
    drench44/ci-shared's main-watch lets it through only because its allowlist
    (policy/main-allowlist.json, read at the SHA .github/workflows/main-watch.yml
    pins) accepts exactly this subject and file set. A release that writes any
    other file, or another subject, opens a main-watch issue on every release.
    If this test has to change, change that allowlist rule (a ci-shared PR) and
    bump the pinned SHA here in the same breath."""
    repo = _release_repo(tmp_path, monkeypatch)
    assert release.main(["minor"]) == 0
    subject = _git(repo, "log", "-1", "--format=%s").strip()
    assert re.fullmatch(r"release: v\d+\.\d+\.\d+", subject), subject
    files = _git(repo, "show", "--name-only", "--format=", "HEAD").split()
    allowed = {"VERSION", "CHANGELOG.md", "src/family_hub/web/static/index.html"}
    assert files and all(f in allowed for f in files), files


# --- changelog.d/ fragments: a branch's own entry, rolled in at release -------

FRAG_A = "### Added\n- Branch A thing\n"
FRAG_B = "### Fixed\n- Branch B fix\n\n### Added\n- Branch B thing\n"


def test_fragments_alone_make_a_release_and_group_by_category():
    empty = "# Changelog\n\n## [Unreleased]\n\n## [1.0.0] \u2014 2026-08-17\n### Added\n- Baseline\n"
    out = release.roll_changelog(empty, "1.1.0", "2026-08-20",
                                 [("a.md", FRAG_A), ("b.md", FRAG_B)])
    rolled = out.split("## [1.1.0] \u2014 2026-08-20", 1)[1].split("## [1.0.0]", 1)[0]
    assert rolled.index("### Added") < rolled.index("### Fixed"), "Keep a Changelog order"
    assert rolled.count("### Added") == 1, "same category merged"
    assert "- Branch A thing" in rolled and "- Branch B thing" in rolled and "- Branch B fix" in rolled
    assert rolled.index("Branch A thing") < rolled.index("Branch B thing"), "file-name order"
    assert out.index("## [Unreleased]") < out.index("## [1.1.0]")


def test_unreleased_bullets_and_fragments_roll_together():
    out = release.roll_changelog(CHANGELOG, "1.1.0", "2026-08-20", [("a.md", FRAG_A)])
    rolled = out.split("## [1.1.0] \u2014 2026-08-20", 1)[1].split("## [1.0.0]", 1)[0]
    assert "- A new thing" in rolled and "- Branch A thing" in rolled
    assert rolled.count("### Added") == 1


def test_no_fragments_rolls_exactly_as_before():
    assert release.roll_changelog(CHANGELOG, "1.1.0", "2026-08-20", []) == \
        release.roll_changelog(CHANGELOG, "1.1.0", "2026-08-20")


def test_a_release_with_neither_unreleased_nor_fragments_is_refused():
    empty = "## [Unreleased]\n\n## [1.0.0] \u2014 2026-08-17\n- x\n"
    with pytest.raises(release.ReleaseError):
        release.roll_changelog(empty, "1.1.0", "2026-08-20", [])


@pytest.mark.parametrize("text", ["- a bullet with no category\n", "### Added\n\n", ""])
def test_a_malformed_fragment_aborts_the_release_loudly(text):
    with pytest.raises(release.ReleaseError):
        release.roll_changelog(CHANGELOG, "1.1.0", "2026-08-20", [("bad.md", text)])


def test_read_fragments_skips_the_readme_and_refuses_anything_else(tmp_path):
    d = tmp_path / "changelog.d"
    d.mkdir()
    (d / "README.md").write_text("explains the folder\n")
    (d / "b-branch.md").write_text(FRAG_B)
    (d / "a-branch.md").write_text(FRAG_A)
    assert [n for n, _ in release.read_fragments(d)] == ["a-branch.md", "b-branch.md"]
    (d / "notes.txt").write_text("x")
    with pytest.raises(release.ReleaseError):
        release.read_fragments(d)
    assert release.read_fragments(tmp_path / "missing") == []


def test_main_rolls_fragments_in_and_removes_them_in_the_release_commit(tmp_path, monkeypatch):
    repo = _release_repo(tmp_path, monkeypatch)
    frag_dir = repo / "changelog.d"
    frag_dir.mkdir()
    (frag_dir / "README.md").write_text("explains the folder\n")
    (frag_dir / "feat-x.md").write_text(FRAG_A)
    (frag_dir / "fix-y.md").write_text(FRAG_B)
    _git(repo, "add", "-A"); _git(repo, "commit", "-q", "--no-verify", "-m", "fragments")
    monkeypatch.setattr(release, "FRAGMENT_DIR", frag_dir)
    assert release.main(["minor"]) == 0
    text = (repo / "CHANGELOG.md").read_text(encoding="utf-8")
    for bullet in ("Branch A thing", "Branch B thing", "Branch B fix", "a shipped-this-cycle thing"):
        assert bullet in text, bullet
    assert not (frag_dir / "feat-x.md").exists() and not (frag_dir / "fix-y.md").exists()
    assert (frag_dir / "README.md").exists(), "the README stays"
    assert _git(repo, "status", "--porcelain").strip() == "", "the removals are committed"
    files = _git(repo, "show", "--name-only", "--format=", "HEAD").split()
    assert "changelog.d/feat-x.md" in files and "changelog.d/fix-y.md" in files


def test_two_branches_with_their_own_fragments_rebase_without_a_changelog_conflict(tmp_path, monkeypatch):
    """The reason fragments exist: two branches that each write their entry
    rebase over each other (and over a release on main) with no conflict in
    CHANGELOG.md. The old shape, both editing [Unreleased], conflicted every time."""
    repo = _release_repo(tmp_path, monkeypatch)
    main_branch = _git(repo, "rev-parse", "--abbrev-ref", "HEAD").strip()
    frag_dir = repo / "changelog.d"
    for name, frag in (("one", FRAG_A), ("two", FRAG_B)):
        _git(repo, "checkout", "-q", "-b", name, main_branch)
        frag_dir.mkdir(exist_ok=True)
        (frag_dir / f"{name}.md").write_text(frag)
        _git(repo, "add", "-A"); _git(repo, "commit", "-q", "--no-verify", "-m", name)
    # branch one lands and is released on main
    _git(repo, "checkout", "-q", main_branch)
    _git(repo, "merge", "-q", "--ff-only", "one")
    monkeypatch.setattr(release, "FRAGMENT_DIR", frag_dir)
    assert release.main(["minor"]) == 0
    # branch two rebases over the release commit: no conflict
    _git(repo, "checkout", "-q", "two")
    _git(repo, "rebase", main_branch)   # raises CalledProcessError on a conflict
    assert (frag_dir / "two.md").exists() and not (frag_dir / "one.md").exists()
