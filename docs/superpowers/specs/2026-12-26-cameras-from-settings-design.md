# Cameras from Settings

Approved by the owner 2026-12-26.

## Why

Adding a camera meant writing its stream in `go2rtc.yaml`, naming it again in
`config.json` and restarting two containers.

## Approaches

1. **Hand typed cameras to go2rtc while it runs (picked).** `PATCH /api/streams`
   keeps a stream in memory, so its file stays read-only and the hub hands the
   cameras over again when go2rtc has forgotten them.
2. Let the hub write `go2rtc.yaml`. That file can make go2rtc run programs, so
   the mount is read-only on purpose.
3. Finding cameras by itself. Needs the hub on the host's network, and every
   brand still needs a sign-in.

## Design

- `camera_setup.py` holds the makers' stream paths, the link rules, the look and
  the handing over. Only `rtsp`, `rtsps` and `rtspx` pass, never the hub's own
  computer, and every link ends in `#media=video`.
- A look asks go2rtc for one still under a throwaway name, within 18 seconds. The
  hub first checks that anything answers at the address, which tells "wrong
  address" from "wrong password".
- An rtsp link whose path is the name of a stream go2rtc already has would show
  that one instead, so it is refused.
- Saved in `data/connections.json` beside the calendars. Streams are named
  `hub_<12 hex>` and `hub_<12 hex>_hd`. The hub drops only names of that shape.
- A task looks every 30 seconds and hands over what is missing. With no typed
  cameras it asks nothing.
- A page draws its camera tiles once, so a changed set changes the build token and
  idle screens reload.
- A new password or address means removing the camera and adding it again.
