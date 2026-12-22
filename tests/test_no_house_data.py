"""The public engine must never contain house data — and this test must
never BE house data.

Hard rule learned the hard way: a public "no house data" test that lists
the operator's real strings (surname, hostnames, subnets, camera slugs,
email handle) as its scan patterns publishes every one of them. So this
file carries ZERO house-specific literals. It asserts only:

  * structure — the tree is git-enumerable and fail-closed in CI, so the
    guard can never silently pass having scanned nothing; and
  * generic shapes that are never OK in any public repo: real-format MAC
    addresses, house-precision GPS coordinate pairs, private-key blocks,
    phone numbers and email addresses, none of which name a specific
    household. A shape catches what no word list can know in advance.

House-SPECIFIC detection (the actual subnets, hostnames, family names,
camera slugs, operator handles) lives ONLY in the private scanner's
denylist in the private deploy overlay and is enforced by the operator-side pre-push
hook. That denylist is itself house data and can never live in a public
repo — which is the whole reason it is kept separate from this file.
"""
import os
import re
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SELF = Path(__file__).resolve()

# Generic shapes only — NEVER add a house-specific literal here (a surname,
# hostname, subnet, camera slug, operator handle). Those belong solely to the
# private denylist; putting them here would republish the very leak the guard
# exists to prevent.
FORBIDDEN = [
    r"\b[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){5}\b",   # real-format MAC (colon form)
    r"\b[0-9A-Fa-f]{2}(-[0-9A-Fa-f]{2}){5}\b",   # real-format MAC (hyphen form)
    # Paired GPS coordinates at house precision: 4+ decimals on BOTH numbers.
    # Examples/docs must use <= 3 decimals (city precision) to stay clear.
    r"-?\d{1,3}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}",
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----",       # PEM private-key block
    # RFC1918 private-IP dotted-quads (10/8, 172.16/12, 192.168/16) — the most
    # likely accidental leak (a real subnet pasted into a config or comment).
    # A private-IP SHAPE is generic, not house-specific, so it belongs here; the
    # one legitimate LAN IP in this repo is the canonical placeholder, stripped
    # via ALLOWED_LINES below so a real OTHER subnet is still caught.
    r"\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}"
    r"|192\.168\.\d{1,3}\.\d{1,3}"
    r"|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b",
    # A US phone number. Made-up ones use 555-0100 to 555-0199, the range set
    # aside for fiction, stripped via ALLOWED_LINES below.
    r"(?<!\d)(?<!\d\.)(?:\+?1[-. ]?)?(?:\([2-9]\d{2}\)[-. ]?|[2-9]\d{2}[-. ])[2-9]\d{2}[-. ]\d{4}(?!\d)",
    # The same with no separators, only behind +1, tel: or sms:. A bare run of
    # ten digits is too often a timestamp or an id.
    r"(?:\+1|(?:tel|sms):\+?1?)[2-9]\d{2}[2-9]\d{6}(?!\d)",
    # Any email address. Made-up ones use example.com.
    r"(?i)[\w.%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b",
]

# Placeholder substrings that are NOT leaks. Each is stripped from a line
# BEFORE the FORBIDDEN check, so exempting a placeholder never exempts a real
# value that happens to share the line. Generic placeholders ONLY.
ALLOWED_LINES = [
    r"(?i)AA:BB:CC:DD:EE:FF|00:11:22:33:44:55",  # doc-placeholder MACs
    r"192\.168\.1\.50",   # the repo's single canonical placeholder LAN IP
    r"(?:\([2-9]\d{2}\) ?|[2-9]\d{2}[-.])555[-.]01\d{2}(?!\d)",   # fiction-only phone range
    # Each address below is bounded on both sides, so a longer real address
    # that starts or ends like a placeholder is not exempt.
    r"(?i)(?<![\w.%+-])[\w.%+-]+@(?:[a-z0-9-]+\.)*example\.(?:com|org|net)(?![\w-]|\.\w)",
    # Placeholders in the setup examples, where the provider's domain is the point.
    r"(?<![\w.%+-])(?:you|partner|holiday|bot|bot-appleid)@"
    r"(?:gmail\.com|icloud\.com|group\.v\.calendar\.google\.com)(?![\w-]|\.\w)",
    r"(?<![\w.%+-])noreply@anthropic\.com(?![\w-]|\.\w)",   # the commit trailer quoted in docs
]

SKIP_DIRS = {".git", "__pycache__", ".pytest_cache", "node_modules", ".venv"}
SKIP_SUFFIXES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".woff", ".woff2", ".db"}


def _tracked_files():
    """Files git actually tracks — i.e. what would ship to the PUBLIC repo.

    Scanning these (rather than everything, and skipping when a local
    config.json exists) is fail-CLOSED: an untracked/gitignored
    config.json is naturally excluded WITHOUT disabling the scan, and a
    config.json force-added to the index would be scanned and caught.
    Returns None if not a git checkout.
    """
    try:
        out = subprocess.run(["git", "ls-files", "-z"], cwd=ROOT,
                             capture_output=True, check=True).stdout
    except Exception:
        return None
    return [s for s in out.decode().split("\0") if s]


def _text(raw):
    """File bytes as text. UTF-16 read as UTF-8 hides every pattern behind
    NUL bytes, so honor its byte order mark."""
    utf16 = raw.startswith((b"\xff\xfe", b"\xfe\xff"))
    return raw.decode("utf-16" if utf16 else "utf-8", errors="ignore")


def test_no_house_data():
    tracked = _tracked_files()
    # `not tracked` catches BOTH None (git ls-files failed — e.g. the merged
    # deploy tree has no .git) AND an empty list (git ran but enumerated zero
    # files — sparse/partial checkout, wrong cwd). Either way the scan would
    # cover nothing, so in CI that must FAIL, never pass: a guard that skips
    # is a guard that isn't there.
    if not tracked:
        if os.environ.get("CI"):
            pytest.fail(
                "guard could not enumerate a non-empty tracked tree in CI — "
                "refusing to pass by default (a guard that skips is a guard "
                "that isn't there)")
        pytest.skip(
            "no enumerable git tree: the merged private deploy tree (or a "
            "non-git checkout), where house data is expected — the guard "
            "protects the public engine repo only")
    hits = []
    for rel in tracked:
        p = ROOT / rel
        if not p.is_file() or p == SELF:
            continue
        if SKIP_DIRS & set(Path(rel).parts) or p.suffix in SKIP_SUFFIXES:
            continue
        text = _text(p.read_bytes())
        for lineno, line in enumerate(text.splitlines(), 1):
            # Strip only the placeholder matches, then check the remainder —
            # so a real value sharing a line with a placeholder is NOT
            # exempted along with it.
            scrubbed = line
            for a in ALLOWED_LINES:
                scrubbed = re.sub(a, " ", scrubbed)
            for pat in FORBIDDEN:
                m = re.search(pat, scrubbed)
                if m:
                    hits.append(f"{rel}:{lineno}: {m.group(0)!r}")
    assert not hits, \
        "generic-secret shapes in the public engine:\n" + "\n".join(hits)


def _line_hits(line):
    """Apply the same scrub-then-match logic the scan uses, to one synthetic
    line — so the guard's own regexes are unit-tested without touching the tree."""
    scrubbed = line
    for a in ALLOWED_LINES:
        scrubbed = re.sub(a, " ", scrubbed)
    return any(re.search(pat, scrubbed) for pat in FORBIDDEN)


def test_private_ip_shape_catches_real_subnets_but_allows_placeholder():
    # A real (non-placeholder) LAN IP in any RFC1918 range is caught — this is
    # the most likely accidental leak the guard now covers.
    assert _line_hits('server = "http://192.168.7.42:8138"')
    assert _line_hits("host 10.0.0.5")
    assert _line_hits("gateway 172.16.4.1")
    # The canonical placeholder is intentional documentation, so it's exempt.
    assert not _line_hits('"url": "http://192.168.1.50:8137/"')
    # Version-like numbers and bind defaults must NOT false-positive.
    assert not _line_hits("starlette 0.52, httpx 10.2 shipped")
    assert not _line_hits("binds 127.0.0.1 and 0.0.0.0 by default")


# Built from parts, so this file never holds a full number or address.
_A, _B, _C = "415", "867", "5309"


@pytest.mark.parametrize("line", [
    f"{_A}-{_B}-{_C}", f"{_A}.{_B}.{_C}", f"{_A} {_B} {_C}",
    f"({_A}) {_B}-{_C}", f"({_A}){_B}-{_C}", f"({_A})-{_B}-{_C}",
    f"({_A}) {_B} {_C}", f"({_A}) {_B}.{_C}",
    f"1-{_A}-{_B}-{_C}", f"+1 {_A} {_B} {_C}", f"+1({_A}){_B}-{_C}",
    f"+1{_A}{_B}{_C}", f"tel:+1{_A}{_B}{_C}", f"tel:{_A}{_B}{_C}", f"sms:{_A}{_B}{_C}",
    f"phone-{_A}-{_B}-{_C}",
    f"212-555-0142 or {_A}-{_B}-{_C}",      # shares the line with a placeholder
    "-".join([_A, "555", "1234"]),          # 555, but outside the fiction range
    "-".join([_A, _B, "0142"]),             # 01xx, but not a 555 number
    "-".join([_A, "555", "0242"]),
])
def test_real_phone_shapes_are_caught(line):
    assert _line_hits(line)


@pytest.mark.parametrize("user, domain", [
    ("someone", "gmail.com"), ("SOMEONE", "GMAIL.COM"), ("_jo", "acme.io"),
    ("info", "mail.some-company.co.uk"),
    # Each looks like a placeholder but is not one.
    ("jane.you", "gmail.com"), ("jane-bot", "gmail.com"), ("jane+partner", "icloud.com"),
    ("you", "gmail.com.real-co.io"), ("you", "acme.io"),
    ("jo", "notexample.com"), ("jo", "example.com.real-co.io"), ("jo", "example.community"),
    ("noreply", "acme.io"), ("jane", "anthropic.com"), ("x.noreply", "anthropic.com"),
])
def test_real_email_shapes_are_caught(user, domain):
    assert _line_hits(f"mail {user}@{domain} now")


@pytest.mark.parametrize("line", [
    "call 212-555-0142 or (212) 555-0199, 212.555.0100",
    "ava@example.com, Ava@mail.example.org. you@gmail.com",
    "bot-appleid@icloud.com holiday@group.v.calendar.google.com noreply@anthropic.com",
    # Dates, versions, sizes, ids and decorators are not phones or emails.
    "2026-08-14T12:00:00, v1.46.0, 1920x1080, id 415-867-53090",
    "Date.now() is 1786723200000, id 4158675309",
    "@media (max-width: 1000px), uses: actions/checkout@v7.0.0",
])
def test_made_up_values_and_plain_numbers_pass(line):
    assert not _line_hits(line)


def test_utf16_text_is_read_not_skipped():
    line = f"call {_A}-{_B}-{_C}"
    assert _line_hits(_text(line.encode("utf-16")))
    assert _line_hits(_text(line.encode("utf-8")))
