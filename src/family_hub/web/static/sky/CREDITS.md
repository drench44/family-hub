# Weather sky artwork

The skies behind the weather card, and the clouds, mist and lightning that
move over them. Every file was made for family-hub on 2026-12-24 with
FLUX.2 klein 4B (Black Forest Labs, Apache 2.0), run locally, with no outside
source. Apache 2.0 model; the files are released under this repo's MIT licence.
The recipe (prompt and seed of each) is `art/recipes/weather-sky.json`, and
`art/finish_sky.py` makes these files from it.

| File | What | Changed |
| --- | --- | --- |
| `clear-*.webp`, `partly-*.webp`, `cloudy-*.webp`, `rain-*.webp`, `storm-*.webp`, `snow-*.webp`, `fog-*.webp` | A sky for each kind of weather at dawn, by day, at dusk and at night, each in two sizes (`-720` for the wall, `-1200` for phones) | Resized. `partly-dawn` is `partly-dusk` mirrored. The dawn and dusk ones of the other weathers keep only their lower two thirds, where the light is. The palest ones (`snow-day`, `fog-day`, `fog-dawn`, `cloudy-day`, `cloudy-dawn`, `cloudy-dusk`, `rain-day`) are darkened to a cloud gray so white words read over them |
| `cumulus-a-*.webp`, `cumulus-b-*.webp`, `cumulus-c-*.webp` | Two single clouds (`c` is `a` mirrored), in a daylight, a warm and a night tone | Cut out from their black background (brightness became transparency), recolored to the tone, resized |
| `mist-a-*.webp` | A bank of mist, in a daylight, a night and a storm tone | Cut out the same way, its edges faded, recolored, resized |
| `bolt-a.webp` | A lightning bolt | Cut out the same way, resized |
