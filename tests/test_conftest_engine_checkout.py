"""The engine_checkout hook in tests/conftest.py, exercised end to end.

A scratch tree with a copy of the real conftest and one marked test stands in
for each situation: a git checkout, a staged deploy tree (no .git), and a
no-.git copy where FH_REQUIRE_ENGINE_CHECKS=1 says the engine checks must run
(the OMEN test script sets it). Each runs in a child pytest so the real hook
code is what decides.
"""
import ast
import os
import pathlib
import shutil
import subprocess
import sys

REPO = pathlib.Path(__file__).resolve().parents[1]

PYTEST_INI = """[pytest]
markers =
    engine_checkout: engine repo shape checks
"""
SAMPLE = """import pytest

@pytest.mark.engine_checkout
def test_marked():
    pass

def test_unmarked():
    pass
"""


def _run(tmp_path, *, git, require):
    tests = tmp_path / "tests"
    tests.mkdir()
    shutil.copy(REPO / "tests" / "conftest.py", tests / "conftest.py")
    (tests / "test_sample.py").write_text(SAMPLE)
    (tmp_path / "pytest.ini").write_text(PYTEST_INI)
    if git:
        (tmp_path / ".git").mkdir()
    env = {k: v for k, v in os.environ.items() if k != "FH_REQUIRE_ENGINE_CHECKS"}
    env["PYTHONPATH"] = str(REPO / "src")
    if require is not None:
        env["FH_REQUIRE_ENGINE_CHECKS"] = require
    return subprocess.run(
        [sys.executable, "-m", "pytest", "tests", "-q", "-rs", "-p", "no:cacheprovider"],
        cwd=tmp_path, env=env, capture_output=True, text=True, timeout=120)


def test_git_checkout_runs_marked_test(tmp_path):
    r = _run(tmp_path, git=True, require=None)
    assert r.returncode == 0, r.stdout
    assert "2 passed" in r.stdout


def test_git_checkout_with_requirement_still_runs(tmp_path):
    r = _run(tmp_path, git=True, require="1")
    assert r.returncode == 0, r.stdout
    assert "2 passed" in r.stdout


def test_staged_tree_skips_marked_test(tmp_path):
    """The deploy's staged tree has no .git and must keep skipping."""
    r = _run(tmp_path, git=False, require=None)
    assert r.returncode == 0, r.stdout
    assert "1 passed" in r.stdout and "1 skipped" in r.stdout


def test_requirement_unset_zero_or_empty_still_skips(tmp_path):
    for value in ("", "0"):
        sub = tmp_path / ("v" + (value or "empty"))
        sub.mkdir()
        r = _run(sub, git=False, require=value)
        assert r.returncode == 0, r.stdout
        assert "1 skipped" in r.stdout


def test_requirement_without_git_errors_not_skips(tmp_path):
    r = _run(tmp_path, git=False, require="1")
    assert r.returncode != 0, r.stdout
    assert "1 passed" in r.stdout and "1 error" in r.stdout
    assert "FH_REQUIRE_ENGINE_CHECKS" in r.stdout
    assert "skipped" not in r.stdout


# What a house's private overlay may replace with its own copy on deploy.
OVERLAID = ("README.md", "go2rtc.yaml.example", "google-auth.py")
# These check the house's own copy on purpose.
ON_PURPOSE = {"test_google_auth_script_writes_token_owner_only"}


def _names(node):
    return {n.id for n in ast.walk(node) if isinstance(n, ast.Name)}


def _opens_overlaid(node):
    """Does this code join a path to an overlaid file, other than one under
    tmp_path (a copy the test wrote itself)?"""
    own = {"tmp_path"}
    for _ in range(3):              # d = tmp_path / "x"; e = d / "y"
        for n in ast.walk(node):
            if isinstance(n, ast.Assign) and _names(n.value) & own:
                own |= {t.id for t in n.targets if isinstance(t, ast.Name)}
    return any(isinstance(n, ast.BinOp) and isinstance(n.op, ast.Div)
               and isinstance(n.right, ast.Constant) and n.right.value in OVERLAID
               and not _names(n.left) & own for n in ast.walk(node))


def _unmarked(source):
    """The tests that open an overlaid file, themselves or through a name or a
    helper of their file, and would not skip on the staged tree."""
    body = ast.parse(source).body
    tests = [n for n in body if isinstance(n, ast.FunctionDef) and n.name.startswith("test_")]
    shared = {}
    for n in body:
        if isinstance(n, ast.Assign):
            shared.update({t.id: n for t in n.targets if isinstance(t, ast.Name)})
        elif isinstance(n, ast.FunctionDef) and n not in tests:
            shared[n.name] = n
    reach = {k for k, n in shared.items() if _opens_overlaid(n)}
    while more := {k for k, n in shared.items() if k not in reach and _names(n) & reach}:
        reach |= more
    return [f.name for f in tests
            if (_opens_overlaid(f) or (_names(f) | {a.arg for a in f.args.args}) & reach)
            and "engine_checkout" not in " ".join(ast.unparse(d) for d in f.decorator_list)
            and "pytest.skip" not in ast.unparse(f) and f.name not in ON_PURPOSE]


def test_a_test_that_reads_an_overlaid_file_skips_on_the_staged_tree():
    """Such a test passes in CI and then stops the deploy, where the house's own
    file sits in that place. It did three times before this looked for it."""
    missed = [f"{path.name}::{name}" for path in sorted(pathlib.Path(__file__).parent.glob("test_*.py"))
              for name in _unmarked(path.read_text(encoding="utf-8"))]
    assert missed == [], f"mark these @pytest.mark.engine_checkout: {missed}"


def test_the_look_for_unmarked_tests_sees_every_way_in():
    assert _unmarked('''
README = ROOT / "README.md"
def _load(): return (ROOT / "scripts" / "google-auth.py").read_text()
def _twice(): return _load()
def test_itself(): (ROOT / "go2rtc.yaml.example").read_text()
def test_by_name(): README.read_text()
def test_by_helper(tmp_path): _twice()
@pytest.mark.engine_checkout
def test_marked(): README.read_text()
def test_own_copy(tmp_path):
    d = tmp_path / "x"
    (d / "README.md").write_text("")
def test_only_a_word(): check(["README.md"])
''') == ["test_itself", "test_by_name", "test_by_helper"]
