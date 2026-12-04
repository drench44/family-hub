#!/usr/bin/env python3
"""Cut a family-hub release — the whole ceremony, atomically.

    python scripts/release.py {major|minor|patch} [--dry-run]
    python scripts/release.py --check

``--check`` runs exactly the changelog steps a release runs (read every
``changelog.d/`` fragment, merge ``[Unreleased]`` with them, refuse an empty
release) on the working tree, changes nothing, prints the same error and exits
1, or exits 0. A landing tool runs it before the release is cut, so a fragment
this script would abort on stops the landing early, with this script's own words.

Steps, in order (aborting loudly on any precondition):

  1. Refuse a dirty working tree, and a release with nothing in it (an empty
     ``## [Unreleased]`` and no fragment in ``changelog.d/``).
  2. Bump ``VERSION`` by the given SemVer part.
  3. Roll ``## [Unreleased]`` PLUS every ``changelog.d/<branch>.md`` fragment in
     CHANGELOG.md into ``## [x.y.z] \u2014 <today>`` (bullets grouped by their
     ``### Added|Changed|...`` heading) and open a fresh empty ``[Unreleased]``
     above it. The fragments are deleted: a branch writes its entry in its own
     file, so two open branches never edit the same lines of CHANGELOG.md and
     cannot conflict on it (see changelog.d/README.md).
  4. Stamp every ``?v=`` cache-bust in index.html to the new version — one
     writer, one number, so the css/js busts can never drift again.
  5. ``git commit`` those files (the consumed fragments are removed in the same
     commit), then ``git tag vX.Y.Z``.

It does NOT push (respects the pre-push privacy guard + operator control); it
prints the ``git push --follow-tags`` reminder instead. ``--dry-run`` prints
what it would change and writes nothing.

Stdlib only. The pure transforms below are unit-tested in tests/test_release.py.
"""
from __future__ import annotations

import argparse
import datetime as dt
import re
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
VERSION_FILE = REPO_ROOT / "VERSION"
CHANGELOG_FILE = REPO_ROOT / "CHANGELOG.md"
INDEX_HTML = REPO_ROOT / "src" / "family_hub" / "web" / "static" / "index.html"
FRAGMENT_DIR = REPO_ROOT / "changelog.d"

_SEMVER = re.compile(r"^(\d+)\.(\d+)\.(\d+)$")
_UNRELEASED = re.compile(r"^##\s*\[Unreleased\]\s*$", re.MULTILINE | re.IGNORECASE)
_NEXT_RELEASE = re.compile(r"^##\s*\[", re.MULTILINE)
_CACHE_BUST = re.compile(r"(\?v=)[0-9A-Za-z._-]+")
_CATEGORY = re.compile(r"^###\s+(.+?)\s*$")
_FRAGMENT_NAME = re.compile(r"^[A-Za-z0-9._-]+\.md$")
_BULLET_LINE = re.compile(r"^[-*]\s+\S")
# Keep a Changelog's own order; any other heading follows, in the order seen.
_CATEGORY_ORDER = ["added", "changed", "deprecated", "removed", "fixed", "security"]


class ReleaseError(Exception):
    """A precondition failed or the input was malformed — abort the release."""


# --- pure transforms (unit-tested) ------------------------------------------

def bump_version(version: str, part: str) -> str:
    m = _SEMVER.match(version.strip())
    if not m:
        raise ReleaseError(f"VERSION is not clean SemVer: {version!r}")
    major, minor, patch = (int(x) for x in m.groups())
    if part == "major":
        return f"{major + 1}.0.0"
    if part == "minor":
        return f"{major}.{minor + 1}.0"
    if part == "patch":
        return f"{major}.{minor}.{patch + 1}"
    raise ReleaseError(f"part must be major|minor|patch, got {part!r}")


def unreleased_body(changelog: str) -> str:
    """The text between the ``[Unreleased]`` heading and the next ``## [`` release
    heading (empty string if there's no such section)."""
    m = _UNRELEASED.search(changelog)
    if not m:
        return ""
    rest = changelog[m.end():]
    nxt = _NEXT_RELEASE.search(rest)
    return rest[:nxt.start()] if nxt else rest


def _sections(text: str, what: str) -> list[tuple[str, str]]:
    """Split a changelog body into (category, text) sections. Anything before the
    first ``### `` heading must be blank: a bullet with no category has no place
    in the merged release."""
    out: list[tuple[str, list[str]]] = []
    for line in text.splitlines():
        m = _CATEGORY.match(line)
        if m:
            out.append((m.group(1), []))
        elif out:
            out[-1][1].append(line)
        elif line.strip():
            raise ReleaseError(f"{what}: text before the first '### <category>' heading: {line.strip()[:60]!r}")
    return [(c, "\n".join(lines).strip("\n")) for c, lines in out]


def merge_changelog_bodies(unreleased: str, fragments: list[tuple[str, str]]) -> str:
    """One release body from the ``[Unreleased]`` text and the branch fragments.

    Same-named categories are merged (``[Unreleased]`` first, then fragments in
    file-name order); the known categories come in Keep a Changelog order. Every
    fragment must carry a category heading and at least one bullet, or the whole
    release aborts: a fragment that quietly vanished from the notes is worse
    than a loud stop."""
    merged: dict[str, list[str]] = {}
    names: dict[str, str] = {}

    def add(text: str, what: str, need_bullet: bool) -> None:
        secs = _sections(text, what)
        if need_bullet and not any(_BULLET_LINE.match(ln) for _, body in secs for ln in body.splitlines()):
            raise ReleaseError(f"{what}: no bullet in the fragment")
        for cat, body in secs:
            if body.strip():
                key = cat.lower()
                names.setdefault(key, cat)
                merged.setdefault(key, []).append(body)

    add(unreleased, "[Unreleased]", False)
    for name, text in fragments:
        add(text, f"changelog.d/{name}", True)
    keys = sorted(merged, key=lambda k: (_CATEGORY_ORDER.index(k) if k in _CATEGORY_ORDER
                                         else len(_CATEGORY_ORDER), list(merged).index(k)))
    return "".join(f"\n### {names[k]}\n\n" + "\n".join(merged[k]) + "\n" for k in keys)


def read_fragments(directory: Path) -> list[tuple[str, str]]:
    """``(file name, text)`` of every fragment in ``changelog.d/``, by file name.
    ``README.md`` is the folder's explanation, not a fragment. Any other file
    there (a subfolder, another extension, an odd name) aborts the release."""
    if not directory.is_dir():
        return []
    out = []
    for f in sorted(directory.iterdir()):
        if f.name == "README.md":
            continue
        if not f.is_file() or not _FRAGMENT_NAME.match(f.name):
            raise ReleaseError(f"changelog.d/{f.name}: not a fragment (a flat '<branch>.md' file)")
        out.append((f.name, f.read_text(encoding="utf-8")))
    return out


def roll_changelog(changelog: str, new_version: str, date: str,
                   fragments: list[tuple[str, str]] | None = None) -> str:
    """Move the ``[Unreleased]`` body (plus any branch fragments) into a dated
    ``[new_version]`` section and open a fresh empty ``[Unreleased]`` above it.
    Refuses a release with nothing in it."""
    m = _UNRELEASED.search(changelog)
    if not m:
        raise ReleaseError("no '## [Unreleased]' section in CHANGELOG.md")
    body = unreleased_body(changelog)
    if not body.strip() and not fragments:
        raise ReleaseError("'## [Unreleased]' is empty and changelog.d/ has no fragment, nothing to release")
    before = changelog[:m.start()]
    after = changelog[m.start() + len(m.group(0)) + len(body):]
    text = merge_changelog_bodies(body, fragments) if fragments else body
    fresh = "## [Unreleased]\n\n"
    dated = f"## [{new_version}] \u2014 {date}\n{text.rstrip()}\n\n"
    return f"{before}{fresh}{dated}{after.lstrip(chr(10))}"


def release_problem(changelog: str, directory: Path, allow_empty: bool = False) -> str | None:
    """None when the changelog steps of a release go through on this tree, else the
    error a release would stop on. The ONE function behind ``--check`` and the
    changelog guard (scripts/check_changelog.py), and the same steps ``main`` runs
    (``read_fragments``, then ``roll_changelog``). ``allow_empty`` lets a tree with
    nothing to release pass (the guard judges every PR, most of them not a release);
    ``--check`` does not, since a release of nothing is refused."""
    try:
        fragments = read_fragments(directory)
        if allow_empty and not fragments and not unreleased_body(changelog).strip():
            return None
        roll_changelog(changelog, "0.0.0", dt.date.today().isoformat(), fragments)
    except ReleaseError as e:
        return str(e)
    return None


def stamp_assets(html: str, version: str) -> str:
    """Rewrite every ``?v=...`` cache-bust in index.html to ``?v=<version>``."""
    return _CACHE_BUST.sub(rf"\g<1>{version}", html)


# --- git-facing orchestration -----------------------------------------------

def _git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=REPO_ROOT, check=True,
                          capture_output=True, text=True).stdout.strip()


def _require_clean_tree() -> None:
    if _git("status", "--porcelain"):
        raise ReleaseError("working tree is dirty — commit or stash first")


def _tag_exists(tag: str) -> bool:
    return bool(subprocess.run(["git", "rev-parse", "-q", "--verify",
                                f"refs/tags/{tag}"], cwd=REPO_ROOT,
                               capture_output=True, text=True).returncode == 0)


def _require_paths_inside_root() -> None:
    """Every file a release writes or deletes must sit inside the repo it
    commits in. A fragment folder pointed elsewhere once made a test release
    delete the real checkout's changelog fragment (2026-12-04: the test's
    throwaway repo moved REPO_ROOT but not FRAGMENT_DIR)."""
    root = Path(REPO_ROOT).resolve()
    for p in (VERSION_FILE, CHANGELOG_FILE, INDEX_HTML, FRAGMENT_DIR):
        if not Path(p).resolve().is_relative_to(root):
            raise ReleaseError(f"{p} is outside the repo {root}; refusing to "
                               "write or delete anything")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Cut a family-hub release.")
    ap.add_argument("part", nargs="?", choices=["major", "minor", "patch"])
    ap.add_argument("--check", action="store_true",
                    help="run the release's changelog steps on the working tree and "
                         "change nothing: exit 0, or print the error and exit 1")
    ap.add_argument("--dry-run", action="store_true",
                    help="print what would change and write nothing")
    args = ap.parse_args(argv)
    if args.check == bool(args.part) or (args.check and args.dry_run):
        ap.error("give a part (major, minor or patch), or --check on its own")

    if args.check:
        problem = release_problem(CHANGELOG_FILE.read_text(encoding="utf-8"), FRAGMENT_DIR)
        if problem:
            print(f"release: {problem}", file=sys.stderr)
            return 1
        print("release: --check, the changelog steps of a release go through")
        return 0

    try:
        if not args.dry_run:             # a dry run writes nothing
            _require_paths_inside_root()
            _require_clean_tree()
        old = VERSION_FILE.read_text(encoding="utf-8").strip()
        new = bump_version(old, args.part)
        if not args.dry_run and _tag_exists(f"v{new}"):
            raise ReleaseError(f"tag v{new} already exists — refusing to re-release")
        today = dt.date.today().isoformat()
        fragments = read_fragments(FRAGMENT_DIR)
        changelog = roll_changelog(CHANGELOG_FILE.read_text(encoding="utf-8"), new, today,
                                   fragments)
        html = stamp_assets(INDEX_HTML.read_text(encoding="utf-8"), new)
    except ReleaseError as e:
        print(f"release: {e}", file=sys.stderr)
        return 1

    print(f"release: {old} -> {new}  (tag v{new})")
    if fragments:
        print("release: rolling in changelog.d/: " + ", ".join(n for n, _ in fragments))
    if args.dry_run:
        print("release: --dry-run, nothing written")
        return 0

    rel_paths = ["VERSION", "CHANGELOG.md", str(INDEX_HTML.relative_to(REPO_ROOT))]
    VERSION_FILE.write_text(new + "\n", encoding="utf-8")
    CHANGELOG_FILE.write_text(changelog, encoding="utf-8")
    INDEX_HTML.write_text(html, encoding="utf-8")
    # The fragments are consumed: remove them in the same commit, so main never
    # carries one (the next release would roll the same bullets in again).
    for name, _ in fragments:
        rel_paths.append(str((FRAGMENT_DIR / name).relative_to(REPO_ROOT)))
        (FRAGMENT_DIR / name).unlink()

    # Phase 1: stage + commit. If EITHER fails, the release commit did not land,
    # so restore the tree to HEAD and say so truthfully. `git checkout HEAD --`
    # (not `checkout --`) is required: `git add` already staged the new content,
    # so restoring "from the index" would be a no-op.
    try:
        _git("add", *rel_paths)
        # --no-verify: the release commit is the ONE commit that legitimately
        # empties [Unreleased] (it just rolled it into a dated section), so the
        # pre-commit changelog guard would (correctly, for any other commit)
        # reject it. Skipping the hook here is intentional, not a bypass.
        _git("commit", "--no-verify", "-m", f"release: v{new}")
    except subprocess.CalledProcessError as e:
        # Restore the written-but-uncommitted files to HEAD. Check that the
        # restore actually SUCCEEDED — if it didn't, saying "restored, nothing
        # committed" is a false clean-tree claim the operator would trust and
        # re-run release on top of, double-bumping the version.
        restore = subprocess.run(["git", "checkout", "HEAD", "--", *rel_paths],
                                 cwd=REPO_ROOT, capture_output=True, text=True)
        if restore.returncode == 0:
            print(f"release: commit failed ({e.stderr or e}); restored files to "
                  "HEAD, nothing committed", file=sys.stderr)
        else:
            print(f"release: commit failed ({e.stderr or e}) AND the restore also "
                  f"failed ({restore.stderr.strip() or restore.returncode}) — the "
                  "release files may be left staged/modified; check `git status` "
                  "and reset before re-running", file=sys.stderr)
        return 1

    # Phase 2: the commit is REAL now. If tagging fails, do NOT restore (there's
    # nothing to roll back) and do NOT claim "nothing committed" — report the
    # untagged commit and how to finish or undo it.
    try:
        _git("tag", f"v{new}")
    except subprocess.CalledProcessError as e:
        print(f"release: v{new} committed, but tagging failed ({e.stderr or e}). "
              f"The release commit exists — run  git tag v{new}  to finish, "
              f"or  git reset --hard HEAD~1  to undo it.", file=sys.stderr)
        return 1
    print(f"release: committed and tagged v{new}")
    print("release: push it with  git push --follow-tags")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
