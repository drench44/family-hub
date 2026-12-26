# Working on family-hub

## Adding a feature

Work through [`docs/adding-a-feature.md`](docs/adding-a-feature.md) as a
checklist: registry toggle, fail-soft backend, demo payload, mobile surface,
tests and guards, visual gates, docs + screenshot, review, and post-deploy
verification. Every item cites the real bug that created it; the wall ships
nothing that skipped a gate.

## Tests

Four layers, no external services needed (Python 3.12):

```bash
pip install -r requirements.txt -c requirements.lock pytest   # pinned deps CI + the image use, + pytest
PYTHONPATH=src python3 -m pytest tests -q
```

Pure chore logic (rotation/streak math) · API (FastAPI + temp SQLite, all
upstreams mocked) · static frontend contracts (every referenced class styled,
no external resources, no hardcoded URLs) · executable JS helpers
(`node --test`, needs Node ≥ 20).

The JS layer runs via `tests/test_js.py`, which shells out to `node` (or a
Docker `node:20-alpine` fallback). If neither is present it **skips**. A skip
means the JS layer went unchecked, not that it passed, so install Node or Docker
to exercise it.

## Versioning & releases

The hub carries a real [SemVer](https://semver.org) in the root `VERSION` file,
and every change is recorded in [`CHANGELOG.md`](CHANGELOG.md)
([Keep a Changelog](https://keepachangelog.com) format). That changelog and the
git tags / GitHub Releases are the "what's new". The running app exposes only a
small **debug readout**: `GET /api/version` returns `{version, build}`, and the
Settings overlay shows a quiet `family-hub v1.2.3` line so you can see what's
deployed without a shell. Nothing release-notes-y shows on the family wall.

Every code-changing PR writes its changelog entry in its own file,
`changelog.d/<branch>.md` (the branch name with `/` turned into `-`), starting
with a `### Added`, `### Changed` or `### Fixed` heading. This is enforced: a
CI check and a local `pre-commit` hook both block a `src/**` change that forgot
its entry (docs-only and test-only diffs are exempt). Run
`scripts/install-hooks.sh` once to enable the local hook. Separate files never
touch the same lines of `CHANGELOG.md`, so two open branches cannot conflict on
it (four of four rebases did when both edited `## [Unreleased]`); the release
rolls every fragment into the dated section and deletes them
([`changelog.d/README.md`](changelog.d/README.md)).

Cut a release with one command. It bumps `VERSION`, dates the changelog
section (rolling in `## [Unreleased]` and every `changelog.d/` fragment), stamps the static-asset cache-busts to the new version, commits, and
tags:

```bash
python scripts/release.py {major|minor|patch}   # then: git push --follow-tags
```

Pushing the `vX.Y.Z` tag triggers the `release` workflow, which publishes a
GitHub Release whose notes are that version's changelog section, so the
changelog is the single source for the release notes too. The asset `?v=`
cache-busts are unified to the app version, so one release busts every asset at
once (a test guards against any drift).

The release commit is the only commit that reaches `main` without a pull
request. Two shared checks from
[drench44/ci-shared](https://github.com/drench44/ci-shared) run here:
`pr-policy` on every PR (the body states which review band ran, a PR that says
it fixes a regression changes a test, a size limit, and a rules file is never
changed with no review), and `main-watch` on
every push to `main`, which opens an issue labeled `main-watch` for any commit
that did not come through a merged PR with green checks. It needs every check
on the PR head green, waits (an hourly scheduled run re-checks, up to 3 hours)
for checks still running when the PR was merged, and marks each commit it
judges with a `ci-policy/main-watch` status that the hosted audit
reads to notice a main-watch that never ran. Its allowlist accepts
exactly `release: vX.Y.Z` commits that touch only `VERSION`, `CHANGELOG.md` and
`src/family_hub/web/static/index.html`, which is what `release.py` writes.
