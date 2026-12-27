### Fixed

- The Wyze bridge no longer gets a "no audio" setting that it ignored. Camera tiles are still video only, because the hub asks for video only. The docs now say that the bridge itself does receive the cameras' sound, and the setup guide's hand-written Wyze link is video only too.
- If you run Wyze bridge 5.1 or later, it no longer saves every camera's motion clips to disk by default. Clips it already saved stay in `/media/alerts` until you delete them. To keep saving them, change `ALERTS_INTERVAL` in `docker-compose.yml`, which wins over `data/wyze.env`.
