### Added

- The settings backup now also saves the camera links (`data/go2rtc.yaml`) and an iCloud login typed into Settings (`data/caldav.json`), so a new box gets them back.

### Changed

- The hub refuses changes sent by any other web page. Home Assistant, scripts and the hub's own pages work as before.
- An iCloud password, a backup password or a parent PIN can be set or removed only when the hub is opened by an address or name from your home network. If you open it by another name, or your proxy changes the `Host` header and taps are refused, list that name in `HUB_HOSTS` in `.env`.

### Fixed

- A calendar that fails to load no longer puts its private link or email address in the error it sends to the wall.
