# Changelog fragments

Each code-changing PR writes its changelog entry here, in its OWN flat file named for the branch with any `/` turned into `-` (branch `feat/chore-tips` writes `changelog.d/feat-chore-tips.md`), not under `## [Unreleased]` in `CHANGELOG.md`. A subfolder or any other kind of file here stops the release.

The file starts with a category heading and holds bullets, the same shape as a release section:

```
### Added

- What changed, in words the family would use.
```

At release, `python scripts/release.py` (run by `ship land --bump`) rolls every fragment, plus anything still under `## [Unreleased]`, into the dated section (bullets grouped under `### Added`, `### Changed`, `### Fixed` and so on), then deletes the fragments in the release commit. Main never carries a fragment. A fragment with no category heading or no bullet stops the release loudly.

Why: two open PRs that both edited the top of `CHANGELOG.md` conflicted on every rebase (4 of 4 in November 2026). Separate files never touch the same lines.

The CI `changelog-guard` job and the pre-commit hook accept either a new bullet under `[Unreleased]` or a new bullet in a fragment.
