### Added

- Cameras can be added, renamed and removed in Settings, on the wall or a phone. Pick the brand (UniFi Protect, Reolink, Tapo, Amcrest, Dahua, Hikvision, or any camera with an RTSP link) and see its picture before it goes on the wall.
- A new hub starts from `config.starter.json` and `go2rtc.yaml.example` as they are. The server's address and time zone in `.env` are the only things left to type in a file.
- If the sharper link for full screen doesn't work, the form says so, and why, before the camera is added.
- A camera removed while the camera server is down is taken off it as soon as it is back, even if the hub restarted in between.
