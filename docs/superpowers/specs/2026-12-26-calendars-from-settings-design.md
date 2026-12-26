# Calendars from Settings

Approved by the owner 2026-12-26.

## Why

Adding a calendar meant editing `config.json` on the server, and for Google a
developer project as well. That is the hardest part of setting up a hub.

## Approaches

1. **Paste the calendar's link (picked).** Works for Google (its secret iCal
   address), iCloud public calendars, schools and teams. Nothing to register.
2. A "Sign in with Google" button. Google wants a public https domain for that,
   and its sign-in for devices without a browser has no calendar access.
3. Let Settings write `config.json`. One file with two writers, and a slip in it
   stops the whole hub.

## Design

- `connections.py` keeps typed calendars in `data/connections.json` (0600).
  `config.json` comes first and is never written. A damaged file is reported in
  `/health/full`, treated as empty, and never written over.
- `safe_link.py` fetches typed links only: https, public addresses only, connect
  to the address that was checked, at most 3 redirects each checked the same
  way, 5 MB and 8 seconds. Links in `config.json` keep their old rules.
- The link is read before it is saved, and its events show at once. Errors
  are fixed sentences. A link never goes back to a browser or into a log.
- Every route needs a home address for the hub and the parent PIN when one is set.
- A change swaps `cfg` whole and wakes the sync loop. Removing a calendar also
  drops its cached events. A new link gives it a new id, so nothing of the old one
  can show again.

## Not in it

A Google sign-in button, editing the `config.json` calendars, calendars on the
home network.
