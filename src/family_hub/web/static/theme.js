/* ================================================================
   FAMILY HUB - theme.js

   Runs SYNCHRONOUSLY from <head>, before the body paints, so the wall
   never flashes the wrong theme (or the wrong layout). It reads the
   persisted preferences and stamps these attributes on <html>:

     data-theme        light | soft | dark | grey | black   (what paints)
     data-theme-choice the same five, or daynight: Light while the sun is up,
                       Gray while it is down (what was picked)
     data-accent       cyan | violet | amber | green | orchid | slate
     data-cols         none | wells | lines | spotlight | sheets | banners
     data-layout       auto | desktop       (the per-device layout CHOICE)
     data-idle-return  on | off             (per-device idle auto-return; hub.js
                                              reads it — behavioral, not visual)
     data-season       on | off             (seasonal looks follow the calendar)
     data-look         none | <look id>     (DERIVED from data-season, a pinned
                                              look (fh.lookPin) and today's date;
                                              see SEASONS below)

   data-layout is the ONLY layout attribute. In "auto" the phone/wall split
   is decided by a pure-CSS width media query (max-width:1000px) — no JS
   needed, so a phone still gets the mobile layout even if this script never
   runs. Choosing "desktop" forces the full wall at ANY width by suppressing
   that media query (the CSS keys the shell off :root:not([data-layout=
   "desktop"])); this is the escape hatch for a TV browser that mis-reports a
   phone-narrow width (e.g. a Fire TV) and would otherwise be stuck in the
   phone layout. Stamping data-layout before paint keeps the wall from
   flashing the phone shell first on such a device.

   Fallback order for each preference:
     1. localStorage  (fh.theme / fh.accent / fh.cols / fh.layout / fh.idleReturn
                       / fh.season): this device's own choice
     2. window.FH_THEME  { mode, accent, columns, layout, idleReturn, season }:
        the house default. hub.js sets it from each /api/hub poll, so it is
        only there after first paint (nothing injects it before this script
        runs); at startup it is normally undefined
     3. localStorage fh.house: the last house default hub.js handed to
        rememberHouseTheme, so a reload paints the house theme at once
        instead of grey-then-house (the next poll corrects a stale copy)
     4. hardcoded default  grey / green / none / auto / on / off

   Exposes setTheme / setAccent / setColumns / setLayout / setIdleReturn /
   setSeason (plus setSeasonLook, see the seasonal looks section): each
   validates its value, writes the localStorage key, and re-stamps live, so a
   control can apply a change without a reload.

   Dependency-free, no network, no house data. LAN wall display safe.
   ================================================================ */
(function () {
  "use strict";

  var root = document.documentElement;

  var THEMES = ["light", "soft", "dark", "grey", "black", "daynight"];
  var DAY_THEME = "light", NIGHT_THEME = "grey";
  var ACCENTS = ["cyan", "violet", "amber", "green", "orchid", "slate"];
  var COLUMNS = ["none", "wells", "lines", "spotlight", "sheets", "banners"];
  var LAYOUTS = ["auto", "desktop"];
  var IDLE_RETURNS = ["on", "off"];

  var DEFAULT_THEME = "grey";
  var DEFAULT_ACCENT = "green";
  var DEFAULT_COLUMNS = "none";
  var DEFAULT_LAYOUT = "auto";
  var DEFAULT_IDLE_RETURN = "on";
  var FAR_VIEWS = ["on", "off"];   // the far view (far.js): each screen chooses, off until it does

  // localStorage can throw (private mode / disabled storage); never let that
  // break first paint.
  function readStored(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }

  function writeStored(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (e) {
      // Storage unavailable/locked-down (e.g. a kiosk TV WebView). The live
      // attribute still updates below, so the CURRENT session is correct — but
      // the choice won't survive a reload. Leave a breadcrumb so a
      // "my forced-Desktop TV reverted after reboot" report is diagnosable
      // rather than silent; never rethrow (that would break first paint).
      try { console.warn("family-hub: could not persist " + key + " (storage unavailable)"); } catch (e2) { /* no console */ }
    }
  }

  // The house default: window.FH_THEME when hub.js has set it (after a poll),
  // else the copy cached under fh.house by rememberHouseTheme below.
  var HOUSE_KEY = "fh.house";
  function cachedHouse() {
    var raw = readStored(HOUSE_KEY);
    if (!raw) return undefined;
    try {
      var v = JSON.parse(raw);
      return v && typeof v === "object" ? v : undefined;
    } catch (e) {
      return undefined;   // a corrupt copy is ignored; the next poll rewrites it
    }
  }
  function configDefault(field) {
    var cfg = window.FH_THEME;
    if (cfg && typeof cfg === "object" && cfg[field] !== undefined) return cfg[field];
    var house = cachedHouse();
    return house ? house[field] : undefined;
  }

  function resolve(allowed, storageKey, configField, hardDefault) {
    var stored = readStored(storageKey);
    if (allowed.indexOf(stored) !== -1) return stored;
    var cfg = configDefault(configField);
    if (allowed.indexOf(cfg) !== -1) return cfg;
    return hardDefault;
  }

  // Keep the house default for the next page load's first paint. Called by
  // hub.js with each /api/hub `theme`. This is NOT a device choice (those are
  // the fh.theme/... keys, which it never touches), so a later house change
  // still reaches every device that never chose. Storage failures are
  // swallowed: the cache only saves a flash, it must never break a poll.
  function rememberHouseTheme(theme) {
    if (!theme || typeof theme !== "object") return;
    var json;
    try { json = JSON.stringify(theme); } catch (e) { return; }
    if (readStored(HOUSE_KEY) === json) return;   // unchanged: skip the write
    try {
      window.localStorage.setItem(HOUSE_KEY, json);
    } catch (e) {
      // storage blocked: the next load paints grey first, as before
    }
  }
  window.rememberHouseTheme = rememberHouseTheme;

  // Day and night follows the sun. hub.js hands over the weather feed's times
  // (rememberSun); the last ones heard are kept for a reload's first paint, and
  // with none yet the sun is up from 7 to 7. sunMem mirrors them for a kiosk
  // whose storage refuses writes.
  var SUN_KEY = "fh.sun";
  var sunMem = null;
  function sunPair(up, down) {
    return typeof up === "number" && typeof down === "number" && up >= 0 && up < down && down <= 24 ? [up, down] : null;
  }
  function sunTimes() {
    if (sunMem) return sunMem;
    var parts = (readStored(SUN_KEY) || "").split(",");
    return (parts.length === 2 && parts[0] && parts[1] && sunPair(Number(parts[0]), Number(parts[1]))) || [7, 19];
  }
  function stampTheme(mode, date) {
    root.setAttribute("data-theme-choice", mode);
    var paint = mode;
    if (mode === "daynight") {
      var d = isDate(date) ? date : new Date();
      var hour = d.getHours() + d.getMinutes() / 60, sun = sunTimes();
      paint = hour >= sun[0] && hour < sun[1] ? DAY_THEME : NIGHT_THEME;
    }
    if (root.getAttribute("data-theme") !== paint) root.setAttribute("data-theme", paint);
  }
  // Called from the clock, so a wall left running turns at sunrise and sunset.
  function refreshTheme(date) {
    if (root.getAttribute("data-theme-choice") === "daynight") stampTheme("daynight", date);
  }
  // The day's sunrise and sunset as hours (7.5 is half past seven). A pair that
  // makes no sense is ignored.
  function rememberSun(up, down) {
    var pair = sunPair(up, down);
    if (!pair || (sunMem && sunMem[0] === up && sunMem[1] === down)) return;
    sunMem = pair;
    writeStored(SUN_KEY, up + "," + down);
  }
  window.refreshTheme = refreshTheme;
  window.rememberSun = rememberSun;
  function stampAccent(name) {
    root.setAttribute("data-accent", name);
  }
  function stampColumns(name) {
    root.setAttribute("data-cols", name);
  }

  // ---- layout: a single data-layout attribute (auto | desktop) ----
  // The CSS does the rest: a width media query handles "auto", and
  // :root:not([data-layout="desktop"]) lets "desktop" suppress the phone shell
  // at any width. No matchMedia and no computed "mode" — keeping the phone
  // layout a pure-CSS concern is what makes it survive this script not running.
  function stampLayout(layout) {
    root.setAttribute("data-layout", layout);
  }

  // ---- idle auto-return: data-idle-return (on | off) ----
  // Behavioral, not visual: hub.js's armIdle() reads this attribute and skips
  // arming the return-home timer when it is "off". Managed here (rather than ad
  // hoc in hub.js) so it shares the same localStorage + house-default + setter
  // machinery as the other device prefs. Default "on" keeps the shared wall's
  // existing drift-back-to-home behavior; a personal phone/TV sets "off".
  function stampIdleReturn(v) {
    root.setAttribute("data-idle-return", v);
  }

  // ---- public setters: validate, persist, re-stamp live ----
  function setTheme(mode) {
    if (THEMES.indexOf(mode) === -1) return;
    writeStored("fh.theme", mode);
    stampTheme(mode);
  }
  function setAccent(name) {
    if (ACCENTS.indexOf(name) === -1) return;
    writeStored("fh.accent", name);
    stampAccent(name);
  }
  function setColumns(name) {
    if (COLUMNS.indexOf(name) === -1) return;
    writeStored("fh.cols", name);
    stampColumns(name);
  }
  function setLayout(layout) {
    if (LAYOUTS.indexOf(layout) === -1) return;
    writeStored("fh.layout", layout);
    stampLayout(layout);
  }
  function setIdleReturn(v) {
    if (IDLE_RETURNS.indexOf(v) === -1) return;
    writeStored("fh.idleReturn", v);
    stampIdleReturn(v);
  }

  window.setTheme = setTheme;
  window.setAccent = setAccent;
  window.setColumns = setColumns;
  window.setLayout = setLayout;
  window.setIdleReturn = setIdleReturn;
  window.setFarView = function (v) {
    if (FAR_VIEWS.indexOf(v) === -1) return;
    writeStored("fh.farView", v);
    root.setAttribute("data-far-view", v);
  };
  // the picture moment (picture.js): each screen chooses, on until it does not
  window.setPicture = function (v) {
    if (v !== "on" && v !== "off") return;
    writeStored("fh.picture", v);
    root.setAttribute("data-picture", v);
  };

  // ---- stamp-only appliers: validate + re-stamp live, WITHOUT persisting ----
  // The house default from server config (window.FH_THEME / /api/hub) is applied
  // through these on a fresh device: it must change the LOOK without writing a
  // localStorage override (that key means "this device chose this"; writing the
  // house value there would freeze the device against future house-default
  // changes). Only the user's own control taps go through the setters above,
  // which do persist. See Task 5.
  function stampThemeIf(mode) {
    if (THEMES.indexOf(mode) !== -1) stampTheme(mode);
  }
  function stampAccentIf(name) {
    if (ACCENTS.indexOf(name) !== -1) stampAccent(name);
  }
  function stampColumnsIf(name) {
    if (COLUMNS.indexOf(name) !== -1) stampColumns(name);
  }
  function stampLayoutIf(layout) {
    if (LAYOUTS.indexOf(layout) !== -1) stampLayout(layout);
  }
  function stampIdleReturnIf(v) {
    if (IDLE_RETURNS.indexOf(v) !== -1) stampIdleReturn(v);
  }
  window.stampTheme = stampThemeIf;
  window.stampAccent = stampAccentIf;
  window.stampColumns = stampColumnsIf;
  window.stampLayout = stampLayoutIf;
  window.stampIdleReturn = stampIdleReturnIf;

  // ---- seasonal looks: data-season (the choice) + data-look (what paints) ----
  // A seasonal look is a real photograph (or public-domain artwork) filling
  // the screen behind glass cards, with a matching accent, leaves drifting
  // down and a small mark by the wordmark. It follows the calendar. The design
  // standards and sourcing rules live in docs/seasonal-looks.md; read that
  // before adding a look. Two prefs drive it:
  //   fh.season          on | off   (house default: FH_THEME.season)
  //   fh.look.<season>   which of that season's looks this device likes
  // and one derived attribute, data-look, names the look actually painted
  // ("none" when the season pref is off or today falls in no season).
  //
  // SEASONS is the one registry: the Settings tiles, the date windows and the
  // allowed look ids all come from it. To add a season, add an entry here, its
  // token blocks + scene rules in styles.css (test_static.py fails until every
  // look has them), and its art in static/seasons/ with a CREDITS.md line.
  // The server never sees look ids, only on/off. Order matters: the FIRST
  // season whose window holds today wins, so a short holiday (Halloween
  // inside fall, say) must be listed BEFORE the broad season it sits in. A
  // window may wrap the new year (from Dec 1 to Feb 28 works). Dates are
  // [month, day], both 1-based.
  var SEASONS = [
    // five days inside summer, so listed first
    { id: "july", name: "Fourth of July", from: [7, 1], to: [7, 5], looks: [
      { id: "july-lake-fireworks", name: "Lake Fireworks", blurb: "Red, white and blue mirrored in the lake", credit: "Made with FLUX.2 (AI)", default: true,
        light: { lamps: [[0.495, 0.9, 0.04]] } },
      { id: "july-town-fireworks", name: "Town Fireworks", blurb: "Fireworks over a small town at dusk", credit: "Made with FLUX.2 (AI)",
        light: { lamps: [[0.04, 0.929, 0.04], [0.133, 0.94, 0.04], [0.2, 0.945, 0.05], [0.31, 0.95, 0.05], [0.5, 0.94, 0.06], [0.6, 0.95, 0.05], [0.73, 0.961, 0.05], [0.862, 0.95, 0.05]] } },
      { id: "july-porch-bunting", name: "Porch Bunting", blurb: "Bunting and geraniums on a white front porch", credit: "Made with FLUX.2 (AI)" },
      { id: "july-sparkler-table", name: "Sparkler Table", blurb: "Sparklers and berries at a backyard table", credit: "Made with FLUX.2 (AI)",
        light: { fire: [[0.345, 0.39, 0.06]], size: 0.014, twinkle: [[0.085, 0.355], [0.16, 0.385], [0.23, 0.405], [0.38, 0.455], [0.412, 0.46], [0.447, 0.48], [0.478, 0.487], [0.507, 0.5], [0.535, 0.507], [0.573, 0.51], [0.605, 0.51], [0.63, 0.51], [0.66, 0.507], [0.685, 0.505], [0.708, 0.5]] } },
      { id: "july-beach-fireworks", name: "Beach Fireworks", blurb: "Fireworks over the sea and a driftwood fire", credit: "Made with FLUX.2 (AI)",
        light: { fire: [[0.5, 0.78, 0.1]] } },
    ] },
    { id: "summer", name: "Summer", from: [6, 1], to: [8, 31], looks: [
      { id: "summer-lake-dock", name: "Lake Dock", blurb: "A lantern on the dock as the sun goes down", credit: "Made with FLUX.2 (AI)", default: true,
        light: { lamps: [[0.39, 0.85, 0.06]] } },
      { id: "summer-firefly-meadow", name: "Firefly Meadow", blurb: "Fireflies over tall grass at the edge of the woods", credit: "Made with FLUX.2 (AI)" },
      { id: "summer-beach-morning", name: "Beach Morning", blurb: "Dune grass and a quiet turquoise sea", credit: "Made with FLUX.2 (AI)" },
      { id: "summer-sunflower-field", name: "Sunflower Field", blurb: "Sunflowers under a wide blue sky", credit: "Made with FLUX.2 (AI)" },
      { id: "summer-porch-lemonade", name: "Porch Lemonade", blurb: "Lemonade on the porch, ferns overhead", credit: "Made with FLUX.2 (AI)" },
      { id: "summer-campfire-lake", name: "Campfire Lake", blurb: "Two chairs by the fire at a purple dusk", credit: "Made with FLUX.2 (AI)",
        light: { fire: [[0.5, 0.8, 0.08]] } },
      { id: "summer-backyard-lights", name: "Backyard Lights", blurb: "String lights over the picnic table", credit: "Made with FLUX.2 (AI)",
        light: { size: 0.01, twinkle: [[0.047, 0.27], [0.112, 0.335], [0.179, 0.367], [0.229, 0.394], [0.279, 0.406], [0.324, 0.419], [0.387, 0.432], [0.418, 0.443], [0.457, 0.431], [0.525, 0.46], [0.572, 0.45], [0.61, 0.435], [0.658, 0.415], [0.694, 0.393], [0.73, 0.4], [0.767, 0.313], [0.838, 0.265], [0.93, 0.2]] } },
      { id: "summer-lavender-sunset", name: "Lavender Sunset", blurb: "Rows of lavender under a pink sky", credit: "Made with FLUX.2 (AI)" },
      { id: "summer-mountain-wildflowers", name: "Mountain Wildflowers", blurb: "A bright alpine meadow under the snow line", credit: "Made with FLUX.2 (AI)" },
      { id: "summer-coast-lighthouse", name: "Coast Lighthouse", blurb: "A white lighthouse over a calm blue sea", credit: "Made with FLUX.2 (AI)" },
    ] },
    // `default: true` marks the look a device gets before it picks one.
    // `credit` is shown on the Settings tile (full attribution lives in
    // static/seasons/CREDITS.md). Ids are storage keys and image file names:
    // renaming a look is free, changing its id resets that choice everywhere.
    // A look may carry `light`: where the photo's own lights are,
    // as fractions of the photo (x, y from its top left), so hub.js can make
    // them glow in place through the cover crop. `lamps` breathe softly (lit
    // windows, a lantern), `fire` flickers, `twinkle` shimmers (string
    // lights, a tree), `size` is a glow's width as a fraction of the photo.
    // `indoor` looks keep the snow outside: it falls only in `panes` (window
    // glass), or not at all when there is no window.
    // Easter moves: `easter` counts days from Easter Sunday (Thursday to Sunday),
    // and windowOf works out the dates for the year. Inside spring, so listed first.
    { id: "easter", name: "Easter", easter: [-3, 0], looks: [
      { id: "easter-bunny-garden", name: "Bunny Garden", blurb: "A rabbit among tulips and painted eggs", credit: "Made with FLUX.2 (AI)", default: true },
      { id: "easter-egg-meadow", name: "Egg Meadow", blurb: "Pastel eggs in the daisies at sunrise", credit: "Made with FLUX.2 (AI)" },
      { id: "easter-porch-basket", name: "Porch Basket", blurb: "Baskets of eggs on the porch steps", credit: "Made with FLUX.2 (AI)" },
      { id: "easter-egg-tree", name: "Egg Tree", blurb: "Painted eggs on ribbons over the daffodils", credit: "Made with FLUX.2 (AI)" },
    ] },
    { id: "spring", name: "Spring", from: [3, 1], to: [5, 31], looks: [
      { id: "spring-blossom-lane", name: "Blossom Lane", blurb: "Cherry trees over a lane of petals and daffodils", credit: "Made with FLUX.2 (AI)", default: true },
      { id: "spring-lamb-pasture", name: "Lamb Pasture", blurb: "Two lambs resting under the blossom", credit: "Made with FLUX.2 (AI)" },
      { id: "spring-meadow-rainbow", name: "Meadow Rainbow", blurb: "A rainbow over a green mountain meadow", credit: "Made with FLUX.2 (AI)" },
      { id: "spring-tulip-fields", name: "Tulip Fields", blurb: "Rows of bright tulips and a white barn at dawn", credit: "Made with FLUX.2 (AI)" },
      { id: "spring-garden-gate", name: "Garden Gate", blurb: "Wisteria and roses around a white gate", credit: "Made with FLUX.2 (AI)" },
      { id: "spring-robins-nest", name: "Robin's Nest", blurb: "Two blue eggs in a nest among the blossom", credit: "Made with FLUX.2 (AI)" },
      { id: "spring-forest-falls", name: "Forest Falls", blurb: "Morning sun on a small waterfall and ferns", credit: "Made with FLUX.2 (AI)" },
      { id: "spring-rain-window", name: "Rain Window", blurb: "Tulips and herbs on the sill, rain outside", credit: "Made with FLUX.2 (AI)",
        light: { indoor: true, panes: [[0.08, 0, 0.953, 0.6]] } },
      { id: "spring-moonlit-blossom", name: "Moonlit Blossom", blurb: "Lanterns under cherry trees by a quiet river", credit: "Made with FLUX.2 (AI)",
        light: { size: 0.012, twinkle: [[0.087, 0.482], [0.178, 0.508], [0.974, 0.478], [0.042, 0.479], [0.322, 0.54], [0.891, 0.485], [0.927, 0.431], [0.129, 0.476], [0.863, 0.507], [0.237, 0.597], [0.826, 0.605], [0.273, 0.522], [0.695, 0.538], [0.789, 0.518]] } },
    ] },
    // one day inside winter, so it is listed first
    { id: "valentine", name: "Valentine's Day", from: [2, 14], to: [2, 14], looks: [
      { id: "valentine-pink-lake", name: "Pink Lake", blurb: "Roses and a lantern on a dock at sunset", credit: "Made with FLUX.2 (AI)", default: true,
        light: { lamps: [[0.507, 0.757, 0.06]] } },
      { id: "valentine-rose-window", name: "Rose Window", blurb: "Roses and chocolates by a snowy window", credit: "Made with FLUX.2 (AI)",
        light: { lamps: [[0.93, 0.27, 0.1], [0.487, 0.83, 0.03]] } },
      { id: "valentine-paper-hearts", name: "Paper Hearts", blurb: "Strings of paper hearts and coffee for two", credit: "Made with FLUX.2 (AI)",
        light: { size: 0.016, twinkle: [[0.19, 0.009], [0.214, 0.055], [0.261, 0.078], [0.372, 0.104], [0.432, 0.091], [0.474, 0.111], [0.525, 0.078], [0.59, 0.069], [0.61, 0.048], [0.729, 0.107], [0.781, 0.098], [0.859, 0.006]] } },
    ] },
    { id: "winter", name: "Winter", from: [1, 3], to: [2, 29], looks: [
      { id: "winter-moonlit-forest", name: "Moonlit Forest", blurb: "A full moon over a silent snowy forest", credit: "Made with FLUX.2 (AI)", default: true },
      { id: "winter-northern-lights", name: "Northern Lights", blurb: "Green and violet lights over a frozen lake", credit: "Made with FLUX.2 (AI)" },
      { id: "winter-blue-dusk", name: "Blue Dusk", blurb: "Snowy pines and a last band of pink sky", credit: "Made with FLUX.2 (AI)" },
      { id: "winter-cozy-cabin", name: "Cozy Cabin", blurb: "Lit windows and woodsmoke in deep snow", credit: "Made with FLUX.2 (AI)",
        light: { lamps: [[0.373, 0.62, 0.05], [0.523, 0.645, 0.06]] } },
      { id: "winter-frozen-falls", name: "Frozen Falls", blurb: "A waterfall turned to blue ice", credit: "Made with FLUX.2 (AI)" },
      { id: "winter-starry-ice", name: "Starry Ice", blurb: "The Milky Way over cracked turquoise ice", credit: "Made with FLUX.2 (AI)" },
      { id: "winter-birch-lane", name: "Birch Lane", blurb: "Low gold sun down a lane of frosted birches", credit: "Made with FLUX.2 (AI)" },
      { id: "winter-sunrise-peaks", name: "Sunrise Peaks", blurb: "First light on the mountains over a misty valley", credit: "Made with FLUX.2 (AI)" },
      { id: "winter-bluebird-morning", name: "Bluebird Morning", blurb: "Deep blue sky, fresh snow and a red cardinal on the fence", credit: "Made with FLUX.2 (AI)" },
      { id: "winter-frosted-window", name: "Frosted Window", blurb: "Cocoa and a candle beside a frosty kitchen window", credit: "Made with FLUX.2 (AI)",
        light: { indoor: true, panes: [[0.18, 0, 0.42, 0.69], [0.42, 0, 0.582, 0.41], [0.582, 0, 0.818, 0.69]], size: 0.012, lamps: [[0.047, 0.2, 0.07], [0.62, 0.742, 0.03]] } },
      { id: "winter-pond-sunset", name: "Pond Sunset", blurb: "Rose and gold light on a frozen pond", credit: "Made with FLUX.2 (AI)" },
    ] },
    { id: "newyear", name: "New Year's", from: [12, 27], to: [1, 2], looks: [
      { id: "newyear-mountain-village", name: "Mountain Village", blurb: "Fireworks over a snowy village in the mountains", credit: "Made with FLUX.2 (AI)", default: true,
        light: { size: 0.012, lamps: [[0.117, 0.676, 0.028], [0.036, 0.806, 0.028], [0.104, 0.792, 0.028], [0.81, 0.852, 0.028], [0.99, 0.819, 0.028], [0.885, 0.676, 0.028], [0.69, 0.866, 0.028], [0.174, 0.815, 0.028], [0.211, 0.819, 0.028], [0.13, 0.833, 0.028]], twinkle: [[0.435, 0.843], [0.253, 0.852], [0.93, 0.796], [0.781, 0.773], [0.862, 0.843], [0.643, 0.856], [0.281, 0.819], [0.318, 0.843], [0.609, 0.866], [0.076, 0.824], [0.359, 0.782], [0.26, 0.759], [0.656, 0.792], [0.896, 0.81], [0.758, 0.889], [0.372, 0.852], [0.732, 0.162], [0.346, 0.245], [0.104, 0.819], [0.211, 0.843], [0.581, 0.856], [0.427, 0.866], [0.799, 0.134], [0.341, 0.412]] } },
      { id: "newyear-sky-lanterns", name: "Sky Lanterns", blurb: "Paper lanterns rising over a frozen lake", credit: "Made with FLUX.2 (AI)",
        light: { size: 0.012, lamps: [[0.714, 0.269, 0.028], [0.776, 0.231, 0.028], [0.172, 0.231, 0.028], [0.229, 0.042, 0.028], [0.854, 0.153, 0.028], [0.151, 0.134, 0.028], [0.237, 0.199, 0.028], [0.461, 0.106, 0.028], [0.833, 0.074, 0.028], [0.615, 0.532, 0.028]], twinkle: [[0.872, 0.38], [0.115, 0.097], [0.435, 0.426], [0.799, 0.157], [0.193, 0.023], [0.703, 0.435], [0.51, 0.528], [0.802, 0.431], [0.599, 0.468], [0.779, 0.384], [0.211, 0.255], [0.643, 0.472], [0.732, 0.491], [0.302, 0.454], [0.508, 0.412], [0.685, 0.523], [0.125, 0.167], [0.716, 0.333], [0.378, 0.347], [0.523, 0.366], [0.612, 0.394], [0.773, 0.398], [0.432, 0.44], [0.698, 0.454]] } },
      { id: "newyear-harbor", name: "Harbor", blurb: "Gold fireworks mirrored in a quiet harbor", credit: "Made with FLUX.2 (AI)",
        light: { size: 0.012, lamps: [[0.997, 0.606, 0.028], [0.734, 0.593, 0.028], [0.023, 0.611, 0.028], [0.188, 0.597, 0.028], [0.044, 0.491, 0.028], [0.693, 0.588, 0.028], [0.799, 0.602, 0.028], [0.091, 0.606, 0.028], [0.289, 0.63, 0.028], [0.87, 0.676, 0.028]], twinkle: [[0.893, 0.611], [0.057, 0.611], [0.01, 0.782], [0.297, 0.556], [0.503, 0.616], [0.336, 0.671], [0.099, 0.736], [0.448, 0.583], [0.182, 0.708], [0.836, 0.727], [0.893, 0.745], [0.125, 0.593], [0.951, 0.745], [0.273, 0.718], [0.841, 0.574], [0.099, 0.801], [0.456, 0.181], [0.096, 0.569], [0.273, 0.588], [0.432, 0.412], [0.01, 0.602], [0.987, 0.773], [0.685, 0.148], [0.987, 0.602]] } },
      { id: "newyear-window-seat", name: "Window Seat", blurb: "Fireworks over town from a cozy window seat", credit: "Made with FLUX.2 (AI)",
        light: { size: 0.012, lamps: [[0.404, 0.653, 0.028], [0.922, 0.366, 0.028], [0.924, 0.477, 0.028], [0.143, 0.741, 0.028], [0.906, 0.75, 0.028], [0.932, 0.625, 0.028], [0.792, 0.745, 0.028], [0.091, 0.31, 0.028], [0.919, 0.843, 0.028], [0.117, 0.093, 0.028]], twinkle: [[0.091, 0.481], [0.786, 0.046], [0.107, 0.745], [0.529, 0.056], [0.091, 0.62], [0.193, 0.218], [0.862, 0.519], [0.367, 0.009], [0.318, 0.028], [0.862, 0.144], [0.797, 0.81], [0.148, 0.681], [0.836, 0.028], [0.737, 0.806], [0.094, 0.69], [0.859, 0.259], [0.367, 0.019], [0.784, 0.037], [0.526, 0.065], [0.37, 0.157], [0.44, 0.236], [0.599, 0.236], [0.375, 0.278], [0.591, 0.366]] } },
      { id: "newyear-sparklers", name: "Sparklers", blurb: "Sparklers glittering in fresh snow", credit: "Made with FLUX.2 (AI)",
        light: { size: 0.012, lamps: [[0.344, 0.69, 0.028], [0.208, 0.329, 0.028], [0.083, 0.44, 0.028], [0.104, 0.296, 0.028], [0.008, 0.134, 0.028], [0.276, 0.157, 0.028], [0.901, 0.032, 0.028], [0.036, 0.185, 0.028], [0.771, 0.167, 0.028], [0.977, 0.301, 0.028]], twinkle: [[0.708, 0.583], [0.133, 0.069], [0.854, 0.394], [0.708, 0.514], [0.5, 0.505], [0.789, 0.324], [0.661, 0.347], [0.263, 0.463], [0.281, 0.639], [0.146, 0.134], [0.802, 0.403], [0.26, 0.528], [0.714, 0.38], [0.19, 0.421], [0.852, 0.287], [0.401, 0.472], [0.828, 0.028], [0.133, 0.13], [0.0, 0.139], [0.622, 0.241], [0.109, 0.278], [0.974, 0.278], [0.826, 0.282], [0.474, 0.287]] } },
      { id: "newyear-cabin", name: "Cabin", blurb: "A log cabin aglow under far-off fireworks", credit: "Made with FLUX.2 (AI)",
        light: { size: 0.012, lamps: [[0.531, 0.671, 0.028], [0.464, 0.62, 0.028], [0.529, 0.611, 0.028], [0.591, 0.736, 0.028], [0.516, 0.745, 0.028], [0.609, 0.676, 0.028], [0.398, 0.681, 0.028], [0.461, 0.69, 0.028], [0.672, 0.736, 0.028], [0.471, 0.75, 0.028]], twinkle: [[0.398, 0.75], [0.495, 0.593], [0.38, 0.63], [0.57, 0.509], [0.674, 0.412], [0.534, 0.542], [0.719, 0.495], [0.339, 0.644], [0.591, 0.625], [0.625, 0.449], [0.651, 0.5], [0.419, 0.625], [0.482, 0.44], [0.776, 0.542], [0.68, 0.532], [0.607, 0.792], [0.492, 0.593], [0.599, 0.699], [0.464, 0.704], [0.839, 0.856], [0.18, 0.884], [0.258, 0.972], [0.615, 0.44], [0.945, 0.861]] } },
      { id: "newyear-castle", name: "Castle", blurb: "A storybook castle over a frozen lake", credit: "Made with FLUX.2 (AI)",
        light: { size: 0.012, lamps: [[0.497, 0.574, 0.028], [0.508, 0.329, 0.028], [0.542, 0.431, 0.028], [0.44, 0.463, 0.028], [0.44, 0.588, 0.028], [0.479, 0.398, 0.028], [0.443, 0.963, 0.028], [0.604, 0.546, 0.028], [0.443, 0.528, 0.028], [0.536, 0.995, 0.028]], twinkle: [[0.479, 0.486], [0.404, 0.491], [0.526, 0.523], [0.503, 0.972], [0.651, 0.866], [0.555, 0.486], [0.526, 0.611], [0.578, 0.606], [0.497, 0.898], [0.589, 0.921], [0.333, 0.134], [0.328, 0.042], [0.292, 0.185], [0.393, 0.551], [0.635, 0.569], [0.359, 0.949], [0.375, 0.171], [0.5, 0.486], [0.583, 0.227], [0.482, 0.616], [0.654, 0.102], [0.578, 0.491], [0.497, 0.903], [0.651, 0.866]] } },
      { id: "newyear-city", name: "City Lights", blurb: "A bright skyline and a sky full of fireworks", credit: "Made with FLUX.2 (AI)",
        light: { size: 0.012, lamps: [[0.581, 0.634, 0.028], [0.034, 0.5, 0.028], [0.953, 0.718, 0.028], [0.24, 0.671, 0.028], [0.552, 0.694, 0.028], [0.052, 0.713, 0.028], [0.299, 0.694, 0.028], [0.977, 0.593, 0.028], [0.083, 0.676, 0.028], [0.755, 0.606, 0.028]], twinkle: [[0.245, 0.611], [0.831, 0.708], [0.74, 0.505], [0.336, 0.694], [0.177, 0.694], [0.88, 0.713], [0.594, 0.699], [0.451, 0.685], [0.792, 0.667], [0.901, 0.625], [0.742, 0.708], [0.583, 0.792], [0.589, 0.856], [0.669, 0.704], [0.401, 0.699], [0.003, 0.681], [0.719, 0.31], [0.336, 0.472], [0.172, 0.505], [0.326, 0.694], [0.586, 0.699], [0.052, 0.708], [0.852, 0.708], [0.984, 0.718]] } },
      { id: "newyear-party-table", name: "Party Table", blurb: "Sparklers and gold party hats by a midnight window", credit: "Made with FLUX.2 (AI)",
        light: { size: 0.012, lamps: [[0.457, 0.48, 0.04], [0.565, 0.496, 0.04], [0.041, 0.191, 0.02], [0.065, 0.237, 0.02], [0.053, 0.367, 0.02], [0.017, 0.491, 0.02], [0.927, 0.081, 0.02], [0.946, 0.28, 0.02], [0.97, 0.385, 0.02], [0.976, 0.509, 0.02]], twinkle: [[0.102, 0.867], [0.435, 0.833], [0.276, 0.931], [0.617, 0.9], [0.691, 0.92], [0.304, 0.767], [0.895, 0.943], [0.693, 0.787], [0.349, 0.93], [0.195, 0.876], [0.542, 0.926], [0.62, 0.77], [0.534, 0.752], [0.977, 0.807], [0.878, 0.787], [0.783, 0.772], [0.822, 0.896], [0.024, 0.794]] } },
    ] },
    { id: "christmas", name: "Christmas", from: [12, 1], to: [12, 26], looks: [
      { id: "christmas-santa-moon", name: "Santa and the Moon", blurb: "Santa's sleigh crossing a full moon over a glowing village", credit: "Made with FLUX.2 (AI)", default: true,
        light: { size: 0.012, lamps: [[0.108, 0.24, 0.08], [0.456, 0.75, 0.025], [0.917, 0.844, 0.035], [0.819, 0.907, 0.025], [0.733, 0.915, 0.025], [0.135, 0.93, 0.025], [0.271, 0.941, 0.025], [0.31, 0.941, 0.025], [0.027, 0.87, 0.025]], twinkle: [[0.029, 0.741], [0.819, 0.893], [0.942, 0.856], [0.302, 0.856], [0.019, 0.885], [0.858, 0.856], [0.731, 0.907], [0.129, 0.919], [0.456, 0.693], [0.254, 0.907], [0.456, 0.57], [0.596, 0.881], [0.471, 0.911], [0.508, 0.867], [0.481, 0.759], [0.427, 0.856], [0.658, 0.878], [0.542, 0.919], [0.902, 0.826], [0.431, 0.759], [0.167, 0.881], [0.375, 0.907], [0.45, 0.81], [0.475, 0.84], [0.445, 0.88], [0.46, 0.64]] } },
      { id: "christmas-santa-lantern", name: "Santa's Lantern", blurb: "Santa walking down to the village through fresh snow", credit: "Made with FLUX.2 (AI)",
        light: { size: 0.012, lamps: [[0.203, 0.702, 0.06], [0.369, 0.674, 0.03], [0.014, 0.642, 0.03], [0.453, 0.73, 0.03], [0.6, 0.796, 0.03], [0.436, 0.845, 0.03]], twinkle: [[0.945, 0.337], [0.959, 0.03], [0.977, 0.681], [0.926, 0.423], [0.961, 0.214], [0.915, 0.067], [0.86, 0.664], [0.853, 0.378], [0.881, 0.251], [0.975, 0.558], [0.903, 0.762], [0.722, 0.594], [0.862, 0.579], [0.747, 0.386], [0.975, 0.46], [0.807, 0.841], [0.86, 0.173], [0.733, 0.779], [0.917, 0.181]] } },
      { id: "christmas-reindeer", name: "Reindeer", blurb: "Two reindeer waiting by a warm stable", credit: "Made with FLUX.2 (AI)",
        light: { size: 0.012, lamps: [[0.821, 0.215, 0.07], [0.84, 0.508, 0.08], [0.66, 0.558, 0.04]], twinkle: [[0.014, 0.359], [0.018, 0.418], [0.029, 0.483], [0.04, 0.435], [0.063, 0.498], [0.059, 0.529], [0.013, 0.534], [0.441, 0.497], [0.436, 0.59], [0.424, 0.691], [0.849, 0.046], [0.703, 0.075], [0.673, 0.157], [0.894, 0.743], [0.945, 0.095], [0.673, 0.01], [0.73, 0.19], [0.956, 0.37], [0.624, 0.186], [0.926, 0.603], [0.943, 0.214], [0.975, 0.603], [0.562, 0.607], [0.989, 0.152]] } },
      { id: "christmas-workshop", name: "Santa's Workshop", blurb: "Toys on the bench, bears on the shelves and snow outside", credit: "Made with FLUX.2 (AI)",
        light: { indoor: true, panes: [[0.427, 0.185, 0.586, 0.555]], size: 0.012, lamps: [[0.305, 0.2, 0.045], [0.694, 0.19, 0.045], [0.232, 0.122, 0.03], [0.773, 0.12, 0.03], [0.502, 0.167, 0.025], [0.4375, 0.17, 0.02], [0.573, 0.157, 0.02], [0.175, 0.07, 0.025]], twinkle: [[0.319, 0.404], [0.327, 0.515], [0.327, 0.615], [0.3, 0.46], [0.29, 0.55], [0.34, 0.57], [0.312, 0.36], [0.679, 0.452], [0.7, 0.519], [0.733, 0.57], [0.69, 0.4], [0.67, 0.55], [0.71, 0.47], [0.665, 0.5], [0.39, 0.165], [0.34, 0.115], [0.651, 0.073], [0.735, 0.165], [0.445, 0.005]] } },
      { id: "christmas-market", name: "Christmas Market", blurb: "Striped stalls and strings of lights over wet cobbles", credit: "Made with FLUX.2 (AI)",
        light: { size: 0.012, lamps: [[0.099, 0.431, 0.045], [0.219, 0.472, 0.04], [0.291, 0.495, 0.03], [0.371, 0.524, 0.025], [0.713, 0.524, 0.025], [0.782, 0.499, 0.03], [0.857, 0.472, 0.04], [0.993, 0.436, 0.045], [0.047, 0.653, 0.03], [0.942, 0.642, 0.025]], twinkle: [[0.535, 0.284], [0.516, 0.432], [0.558, 0.495], [0.497, 0.537], [0.579, 0.568], [0.526, 0.579], [0.934, 0.436], [0.868, 0.195], [0.107, 0.051], [0.812, 0.202], [0.182, 0.101], [0.908, 0.307], [0.563, 0.183], [0.553, 0.405], [0.737, 0.312], [0.662, 0.199], [0.342, 0.331], [0.614, 0.186], [0.255, 0.225], [0.731, 0.202], [0.328, 0.133], [0.686, 0.358], [0.421, 0.147], [0.377, 0.136], [0.233, 0.117], [0.516, 0.327]] } },
      { id: "christmas-north-pole", name: "North Pole", blurb: "A candy-striped workshop and a tall tree under the northern lights", credit: "Made with FLUX.2 (AI)",
        light: { size: 0.012, lamps: [[0.084, 0.561, 0.03], [0.068, 0.764, 0.03], [0.131, 0.764, 0.03], [0.378, 0.747, 0.03], [0.266, 0.744, 0.03], [0.289, 0.478, 0.02], [0.289, 0.622, 0.02], [0.911, 0.561, 0.03], [0.944, 0.756, 0.035], [0.887, 0.756, 0.03], [0.824, 0.628, 0.025], [0.553, 0.694, 0.02], [0.574, 0.689, 0.02], [0.55, 0.761, 0.02]], twinkle: [[0.656, 0.632], [0.65, 0.692], [0.661, 0.551], [0.668, 0.743], [0.699, 0.699], [0.637, 0.794], [0.647, 0.502], [0.612, 0.743], [0.688, 0.627], [0.632, 0.354], [0.576, 0.69], [0.711, 0.762], [0.665, 0.34], [0.608, 0.65], [0.763, 0.757], [0.918, 0.595], [0.999, 0.789], [0.979, 0.681], [0.811, 0.525], [0.819, 0.78], [0.013, 0.727], [0.026, 0.609], [0.128, 0.727], [0.126, 0.417], [0.126, 0.556], [0.487, 0.683], [0.649, 0.27]] } },
      { id: "christmas-morning", name: "Christmas Morning", blurb: "A heap of presents by the tree and a fire in the hearth", credit: "Made with FLUX.2 (AI)",
        light: { indoor: true, panes: [[0.41, 0.115, 0.6, 0.52]], fire: [[0.89, 0.655, 0.06]], size: 0.012, lamps: [[0.965, 0.205, 0.03], [0.757, 0.335, 0.03]], twinkle: [[0.117, 0.193], [0.087, 0.6], [0.179, 0.559], [0.11, 0.3], [0.081, 0.407], [0.142, 0.522], [0.198, 0.641], [0.027, 0.619], [0.11, 0.119], [0.154, 0.252], [0.079, 0.481], [0.056, 0.307], [0.19, 0.426], [0.121, 0.444], [0.087, 0.019], [0.175, 0.326], [0.056, 0.681], [0.054, 0.548], [0.152, 0.141], [0.025, 0.493], [0.138, 0.056], [0.221, 0.563]] } },
      { id: "christmas-stockings", name: "Stockings", blurb: "Knitted stockings, cookies and milk by a crackling fire", credit: "Made with FLUX.2 (AI)",
        light: { indoor: true, size: 0.012, fire: [[0.406, 0.7, 0.1]], lamps: [[0.037, 0.861, 0.015], [0.079, 0.822, 0.015], [0.3, 0.022, 0.015], [0.512, 0.044, 0.015], [0.636, 0.078, 0.015], [0.688, 0.122, 0.015], [0.692, 0.656, 0.015]], twinkle: [[0.197, 0.157], [0.284, 0.241], [0.401, 0.225], [0.065, 0.127], [0.576, 0.213], [0.109, 0.299], [0.661, 0.289], [0.501, 0.262], [0.944, 0.65], [0.9, 0.822], [0.901, 0.509], [0.984, 0.887], [0.848, 0.806], [0.978, 0], [0.964, 0.449], [0.999, 0.657], [0.971, 0.535], [0.943, 0.241], [0.848, 0.706], [0.798, 0.69], [0.993, 0.338], [0.905, 0.63]] } },
      { id: "christmas-main-street", name: "Main Street", blurb: "A snowy street strung with lights, a great tree at the end", credit: "Made with FLUX.2 (AI)",
        light: { size: 0.012, lamps: [[0.297, 0.389, 0.03], [0.646, 0.383, 0.03], [0.831, 0.291, 0.03], [0.929, 0.239, 0.035], [0.357, 0.586, 0.02], [0.406, 0.633, 0.02], [0.65, 0.578, 0.02], [0.591, 0.661, 0.02], [0.043, 0.667, 0.035], [0.084, 0.689, 0.03], [0.175, 0.689, 0.03], [0.906, 0.667, 0.035], [0.759, 0.722, 0.03], [0.966, 0.689, 0.03]], twinkle: [[0.474, 0.688], [0.496, 0.505], [0.527, 0.704], [0.507, 0.565], [0.496, 0.627], [0.557, 0.752], [0.533, 0.611], [0.484, 0.454], [0.512, 0.391], [0.527, 0.451], [0.49, 0.745], [0.548, 0.539], [0.212, 0.521], [0.268, 0.525], [0.793, 0.484], [0.253, 0.31], [0.755, 0.414], [0.78, 0.285], [0.169, 0.377], [0.346, 0.421], [0.193, 0.181], [0.293, 0.398], [0.236, 0.428], [0.264, 0.211]] } },
      { id: "christmas-gingerbread", name: "Gingerbread House", blurb: "A glowing gingerbread house between two warm mugs", credit: "Made with FLUX.2 (AI)",
        light: { indoor: true, size: 0.016, lamps: [[0.444, 0.689, 0.03], [0.506, 0.7, 0.035], [0.628, 0.678, 0.025], [0.662, 0.678, 0.025], [0.441, 0.494, 0.02], [0.506, 0.494, 0.02]], twinkle: [[0.833, 0.562], [0.844, 0.083], [0.965, 0.664], [0.872, 0.403], [0.747, 0.625], [0.936, 0.368], [0.826, 0.294], [0.924, 0.257], [0.948, 0.16], [0.893, 0.567], [0.147, 0.708], [0.049, 0.093], [0.219, 0.606], [0.023, 0.431], [0.073, 0.766], [0.329, 0.431], [0.203, 0.116], [0.122, 0.032]] } },
      { id: "christmas-santas-sleigh", name: "Santa's Sleigh", blurb: "A red sleigh full of presents in a sparkling snowy forest", credit: "Made with FLUX.2 (AI)",
        light: { size: 0.012, lamps: [[0.758, 0.518, 0.04], [0.586, 0.534, 0.04], [0.847, 0.502, 0.035]], twinkle: [[0.979, 0.081], [0.016, 0.121], [0.87, 0.114], [0.019, 0.417], [0.761, 0.328], [0.827, 0.202], [0.825, 0.097], [0.798, 0.271], [0.119, 0.118], [0.893, 0.425], [0.981, 0.51], [0.103, 0.271], [0.811, 0.009], [0.922, 0.542], [0.825, 0.446]] } },
      { id: "christmas-ornament", name: "Ornament", blurb: "A shiny red bauble on a snowy branch", credit: "Made with FLUX.2 (AI)",
        light: { indoor: true, size: 0.016, twinkle: [[0.068, 0.019], [0.987, 0.794], [0.04, 0.479], [0.819, 0.208], [0.125, 0.505], [0.909, 0.715], [0.062, 0.178], [0.941, 0.965], [0.031, 0.924], [0.297, 0.662], [0.91, 0.375], [0.169, 0.928], [0.24, 0.822], [0.404, 0.954]] } },
      { id: "christmas-snow-globe", name: "Snow Globe", blurb: "A little village in a snow globe by a frosty window", credit: "Made with FLUX.2 (AI)",
        light: { indoor: true, panes: [[0.326, 0, 0.826, 0.419]], size: 0.012, lamps: [[0.978, 0.453, 0.05], [0.183, 0.57, 0.06]], twinkle: [[0.501, 0.909], [0.624, 0.879], [0.034, 0.707], [0.685, 0.909], [0.705, 0.237], [0.615, 0.72], [0.559, 0.681], [0.367, 0.729], [0.55, 0.591], [0.416, 0.78], [0.772, 0.005], [0.658, 0.763], [0.438, 0.583], [0.75, 0.853], [0.314, 0.38], [0.79, 0.656], [0.721, 0.647], [0.785, 0.742]] } },
      { id: "christmas-toy-train", name: "Toy Train", blurb: "A toy train and nutcrackers under the tree", credit: "Made with FLUX.2 (AI)",
        light: { indoor: true, size: 0.012, lamps: [[0.237, 0.444, 0.035], [0.434, 0.758, 0.012]], twinkle: [[0.512, 0.444], [0.59, 0.616], [0.466, 0.6], [0.589, 0.484], [0.444, 0.396], [0.559, 0.049], [0.477, 0.204], [0.451, 0.312], [0.483, 0.542], [0.473, 0.095], [0.548, 0.345], [0.518, 0.579], [0.507, 0.289], [0.349, 0.088], [0.589, 0], [0.655, 0.644], [0.539, 0.194], [0.432, 0.477], [0.702, 0.058], [0.729, 0.169], [0.714, 0.278], [0.736, 0.368], [0.71, 0.486]] } },
      { id: "christmas-lit-house", name: "Lit-Up House", blurb: "A house wrapped in lights with a glowing snowman out front", credit: "Made with FLUX.2 (AI)",
        light: { size: 0.012, lamps: [[0.325, 0.4, 0.025], [0.506, 0.4, 0.03], [0.628, 0.433, 0.025], [0.312, 0.667, 0.03], [0.388, 0.656, 0.025], [0.672, 0.678, 0.03], [0.509, 0.667, 0.03], [0.509, 0.561, 0.02], [0.436, 0.603, 0.02], [0.596, 0.611, 0.02], [0.507, 0.128, 0.04], [0.838, 0.811, 0.05]], twinkle: [[0.38, 0.454], [0.319, 0.47], [0.462, 0.509], [0.366, 0.324], [0.521, 0.294], [0.431, 0.454], [0.454, 0.317], [0.316, 0.252], [0.286, 0.326], [0.578, 0.359], [0.397, 0.391], [0.277, 0.558], [0.579, 0.47], [0.24, 0.47], [0.525, 0.451], [0.634, 0.463], [0.328, 0.521], [0.578, 0.697], [0.221, 0.653], [0.488, 0.444]] } },
      { id: "christmas-cabin-eve", name: "Cabin on Christmas Eve", blurb: "A log cabin aglow under a shooting star", credit: "Made with FLUX.2 (AI)",
        light: { size: 0.012, lamps: [[0.309, 0.639, 0.03], [0.609, 0.656, 0.03], [0.719, 0.661, 0.03], [0.48, 0.589, 0.02], [0.141, 0.817, 0.02], [0.178, 0.811, 0.02], [0.261, 0.828, 0.025], [0.642, 0.841, 0.025], [0.681, 0.82, 0.02], [0.803, 0.783, 0.02]], twinkle: [[0.4, 0.322], [0.523, 0.491], [0.424, 0.488], [0.333, 0.229], [0.28, 0.259], [0.353, 0.38], [0.129, 0.558], [0.254, 0.326], [0.451, 0.391], [0.488, 0.424], [0.811, 0.597], [0.829, 0.486], [0.21, 0.405], [0.574, 0.618], [0.71, 0.613], [0.176, 0.579], [0.88, 0.734], [0.913, 0.62], [0.919, 0.47], [0.971, 0.644], [0.965, 0.542], [0.999, 0.394], [0.936, 0.711], [0.935, 0.306], [0.065, 0.637], [0.113, 0.757], [0.026, 0.692], [0.012, 0.361], [0.035, 0.475], [0.048, 0.782]] } },
      { id: "christmas-fairy-lights", name: "Fairy Lights", blurb: "A tree strung with warm little lights", credit: "Photo by Joanna Kosinska",
        light: { size: 0.014, twinkle: [[0.683, 0.289], [0.283, 0.316], [0.541, 0.615], [0.355, 0.378], [0.571, 0.582], [0.505, 0.631], [0.132, 0.656], [0.197, 0.697], [0.102, 0.486], [0.789, 0.526], [0.401, 0.541], [0.334, 0.685], [0.924, 0.712], [0.777, 0.260], [0.512, 0.767], [0.838, 0.821]] } },
      { id: "christmas-tree", name: "Christmas Tree", blurb: "A decorated tree aglow with lights", credit: "Photo by Evelyn (Unsplash)",
        light: { indoor: true, size: 0.016, twinkle: [[0.537, 0.171], [0.641, 0.719], [0.595, 0.132], [0.392, 0.131], [0.523, 0.706], [0.266, 0.491], [0.281, 0.259], [0.728, 0.530], [0.591, 0.549], [0.260, 0.358], [0.344, 0.556], [0.452, 0.306], [0.759, 0.369], [0.300, 0.535], [0.696, 0.352], [0.402, 0.300], [0.702, 0.609], [0.438, 0.598], [0.327, 0.739], [0.531, 0.492]] } },
      { id: "christmas-sleigh-ride", name: "Sleigh Ride", blurb: "Sleighs through a frosted pink town, 1916", credit: "Painting by Boris Kustodiev" },
    ] },
    { id: "thanksgiving", name: "Thanksgiving", from: [11, 1], to: [11, 30], looks: [
      { id: "thanksgiving-harvest-table", name: "Harvest Table", blurb: "Warm pie, candles and cranberries", credit: "Made with FLUX.2 (AI)", default: true,
        light: { lamps: [[0.304, 0.252, 0.09], [0.365, 0.272, 0.07], [0.718, 0.254, 0.09], [0.655, 0.337, 0.06]] } },
      { id: "thanksgiving-pie-window", name: "Pie Window", blurb: "Two pies cooling by a maple window", credit: "Made with FLUX.2 (AI)",
        light: { lamps: [[0.503, 0.546, 0.12]] } },
      { id: "thanksgiving-harvest-porch", name: "Harvest Porch", blurb: "Pumpkins, apples and a lantern on the step", credit: "Made with FLUX.2 (AI)",
        light: { lamps: [[0.698, 0.783, 0.1]] } },
      { id: "thanksgiving-farmhouse", name: "Farmhouse", blurb: "Warm windows and mums along the path", credit: "Made with FLUX.2 (AI)",
        light: { lamps: [[0.334, 0.893, 0.05], [0.673, 0.915, 0.05], [0.36, 0.56, 0.08], [0.49, 0.585, 0.08], [0.63, 0.59, 0.07]] } },
      { id: "thanksgiving-barn-lights", name: "Barn Lights", blurb: "Lights strung through an open red barn", credit: "Made with FLUX.2 (AI)",
        light: { lamps: [[0.495, 0.6, 0.18], [0.289, 0.7, 0.05], [0.698, 0.705, 0.05], [0.878, 0.668, 0.04]] } },
      { id: "thanksgiving-village-bridge", name: "Village Bridge", blurb: "Lanterns on a wooden bridge into town", credit: "Made with FLUX.2 (AI)",
        light: { lamps: [[0.152, 0.717, 0.09], [0.371, 0.654, 0.05], [0.261, 0.282, 0.06], [0.145, 0.368, 0.05]] } },
      { id: "thanksgiving-pumpkin-patch", name: "Pumpkin Patch", blurb: "Pumpkins in warm late sun by the corn", credit: "Photo by Bonnie Kittle" },
      { id: "thanksgiving-golden-hour", name: "Golden Hour", blurb: "Hay bales as the sun goes down", credit: "Photo by Annie Spratt" },
      { id: "thanksgiving-cranberry-bog", name: "Cranberry Bog", blurb: "A flooded bog full of floating cranberries", credit: "Photo by Jeff the quiet" },
      { id: "thanksgiving-corn-shocks", name: "Corn Shocks", blurb: "Corn shocks by a white farmhouse", credit: "Photo by Jeff the quiet" },
      { id: "thanksgiving-hudson-autumn", name: "Hudson Autumn", blurb: "Red and gold trees over the Hudson, 1860", credit: "Painting by Jasper Cropsey" },
      { id: "thanksgiving-wheat-stacks", name: "Wheat Stacks", blurb: "Stacks of wheat at the end of the day, 1890", credit: "Painting by Claude Monet" },
    ] },
    { id: "halloween", name: "Halloween", from: [10, 1], to: [10, 31], looks: [
      { id: "halloween-pumpkin-porch", name: "Pumpkin Porch", blurb: "Three grinning pumpkins under a violet dusk", credit: "Made with FLUX.2 (AI)", default: true,
        light: { lamps: [[0.399, 0.70, 0.09], [0.504, 0.70, 0.08], [0.605, 0.70, 0.09]] } },
      { id: "halloween-haunted-mansion", name: "Haunted Mansion", blurb: "A crooked house on a hill under a huge moon", credit: "Made with FLUX.2 (AI)",
        light: { lamps: [[0.125, 0.922, 0.07], [0.208, 0.925, 0.06], [0.355, 0.897, 0.05], [0.905, 0.924, 0.08], [0.831, 0.623, 0.04], [0.49, 0.56, 0.05]] } },
      { id: "halloween-pumpkin-path", name: "Pumpkin Path", blurb: "Lanterns and pumpkins lining a purple wood", credit: "Made with FLUX.2 (AI)",
        light: { lamps: [[0.103, 0.83, 0.1], [0.245, 0.762, 0.06], [0.703, 0.769, 0.06], [0.898, 0.844, 0.1], [0.228, 0.226, 0.06], [0.78, 0.249, 0.06], [0.73, 0.305, 0.05]] } },
      { id: "halloween-front-porch", name: "Front Porch", blurb: "Cobwebs, corn stalks and a bowl of candy", credit: "Made with FLUX.2 (AI)",
        light: { lamps: [[0.31, 0.867, 0.06], [0.403, 0.73, 0.06], [0.601, 0.783, 0.07], [0.671, 0.877, 0.07], [0.762, 0.886, 0.07], [0.296, 0.597, 0.04], [0.676, 0.597, 0.04]] } },
      { id: "halloween-pumpkin-village", name: "Pumpkin Village", blurb: "Lights strung over a cobbled lane", credit: "Made with FLUX.2 (AI)",
        light: { lamps: [[0.103, 0.865, 0.07], [0.928, 0.867, 0.07], [0.195, 0.835, 0.05], [0.785, 0.789, 0.05], [0.09, 0.64, 0.08], [0.945, 0.6, 0.08]] } },
      { id: "halloween-main-street", name: "Main Street", blurb: "Shop lights on a wet street at midnight", credit: "Made with FLUX.2 (AI)",
        light: { lamps: [[0.064, 0.872, 0.07], [0.915, 0.883, 0.07], [0.738, 0.733, 0.05], [0.79, 0.748, 0.05], [0.06, 0.52, 0.09], [0.92, 0.5, 0.1]] } },
      { id: "halloween-treehouse", name: "Treehouse Village", blurb: "Glowing treehouses joined by rope bridges", credit: "Made with FLUX.2 (AI)",
        light: { lamps: [[0.238, 0.337, 0.07], [0.12, 0.33, 0.05], [0.08, 0.86, 0.09], [0.3, 0.91, 0.06], [0.8, 0.62, 0.04]] } },
      { id: "halloween-ghost-ship", name: "Ghost Ship", blurb: "A green-lit ship on a purple lake", credit: "Made with FLUX.2 (AI)",
        light: { lamps: [[0.075, 0.904, 0.09], [0.168, 0.908, 0.06], [0.231, 0.91, 0.05], [0.739, 0.898, 0.05], [0.8, 0.922, 0.05], [0.867, 0.92, 0.06], [0.94, 0.904, 0.08]] } },
      { id: "halloween-iron-gate", name: "Iron Gate", blurb: "An old gate left open in the mist", credit: "Made with FLUX.2 (AI)",
        light: { lamps: [[0.351, 0.579, 0.06], [0.664, 0.583, 0.06]] } },
      { id: "halloween-candy-window", name: "Candy Window", blurb: "Candles and a bowl of treats on a rainy sill", credit: "Made with FLUX.2 (AI)",
        light: { lamps: [[0.244, 0.746, 0.09], [0.345, 0.81, 0.06], [0.655, 0.81, 0.06], [0.674, 0.716, 0.06], [0.763, 0.732, 0.07]] } },
      { id: "halloween-witch-kitchen", name: "Witch's Kitchen", blurb: "A green cauldron bubbling under the moon", credit: "Made with FLUX.2 (AI)",
        light: { lamps: [[0.371, 0.857, 0.07], [0.652, 0.86, 0.07], [0.322, 0.867, 0.05], [0.708, 0.862, 0.05]] } },
      { id: "halloween-two-lanterns", name: "Lantern Night", blurb: "Two carved pumpkins glowing in the dark", credit: "Photo by Beth Teutschmann" },
      { id: "halloween-purple-sky", name: "Witching Hour", blurb: "The Milky Way over a violet horizon", credit: "Photo by Vincentiu Solomon" },
      { id: "halloween-purple-pines", name: "Haunted Pines", blurb: "Black pines against a purple night sky", credit: "Photo by Ryan Hutton" },
      { id: "halloween-moonrise", name: "Moonrise", blurb: "A full moon through the trees", credit: "Photo by the National Park Service" },
      { id: "halloween-branches", name: "Bare Branches", blurb: "A stand of bare trees at deep dusk", credit: "Photo by Vladimir Agafonkin" },
    ] },
    { id: "fall", name: "Fall", from: [9, 1], to: [11, 30], looks: [
      { id: "fall-aspen-grove", name: "Aspen Grove", blurb: "Sunlit gold under a blue sky", credit: "Photo by Patrick Myers, NPS", default: true },
      { id: "fall-misty-road", name: "Misty Road", blurb: "A quiet road through fog and fallen leaves", credit: "Photo by Bernd Schulz" },
      { id: "fall-maple-sky", name: "Maple Sky", blurb: "Red maple leaves against a clear blue sky", credit: "Photo by Aaron Burden" },
      { id: "fall-aspen-sky", name: "Aspen Sky", blurb: "Looking up through golden aspens", credit: "Photo by Andrew Preble" },
      { id: "fall-autumn-road", name: "Autumn Road", blurb: "A road through orange autumn woods", credit: "Photo by Patrick Tomasso" },
      { id: "fall-white-mountains", name: "White Mountains", blurb: "An autumn sunrise in the mountains, 1857", credit: "Painting by Jasper Cropsey" },
      { id: "fall-lake-cabin", name: "Lake Cabin", blurb: "A red canoe on a misty autumn lake", credit: "Made with FLUX.2 (AI)",
        light: { lamps: [[0.547, 0.723, 0.05], [0.23, 0.513, 0.07]] } },
      { id: "fall-apple-orchard", name: "Apple Orchard", blurb: "Baskets of apples in the low sun", credit: "Made with FLUX.2 (AI)" },
      { id: "fall-reading-nook", name: "Reading Nook", blurb: "Books and a blanket by a maple window", credit: "Made with FLUX.2 (AI)" },
    ] },
    // No dates of its own: it paints on the birthday of someone on this hub
    // (setBirthday below), over whatever season it is.
    { id: "birthday", name: "Birthday", birthday: true, looks: [
      { id: "birthday-confetti-table", name: "Confetti Table", blurb: "Cupcakes, party hats and falling confetti", credit: "Made with FLUX.2 (AI)", default: true },
      { id: "birthday-balloon-morning", name: "Balloon Morning", blurb: "Presents by the couch and a floor full of balloons", credit: "Made with FLUX.2 (AI)" },
      { id: "birthday-balloon-sky", name: "Balloon Sky", blurb: "Balloons let go into a blue summer sky", credit: "Made with FLUX.2 (AI)" },
      { id: "birthday-kitchen-cake", name: "Kitchen Cake", blurb: "A chocolate cake on the kitchen table, candles lit", credit: "Made with FLUX.2 (AI)",
        light: { fire: [[0.34, 0.56, 0.12]], size: 0.014, twinkle: [[0.273, 0.525], [0.323, 0.514], [0.314, 0.55], [0.367, 0.533], [0.407, 0.53]] } },
      { id: "birthday-candle-glow", name: "Candle Glow", blurb: "Just the candles, right before the wish", credit: "Made with FLUX.2 (AI)",
        light: { fire: [[0.245, 0.54, 0.24]], size: 0.016, twinkle: [[0.109, 0.51], [0.13, 0.486], [0.152, 0.483], [0.188, 0.468], [0.232, 0.485], [0.266, 0.482], [0.29, 0.525], [0.316, 0.479], [0.341, 0.483], [0.381, 0.496]], lamps: [[0.525, 0.128, 0.05], [0.64, 0.15, 0.06]] } },
      { id: "birthday-treehouse-party", name: "Treehouse Party", blurb: "String lights, balloons and a picnic under the treehouse", credit: "Made with FLUX.2 (AI)",
        light: { lamps: [[0.235, 0.335, 0.1], [0.363, 0.375, 0.08], [0.438, 0.392, 0.05]], size: 0.012, twinkle: [[0.048, 0.111], [0.096, 0.208], [0.121, 0.258], [0.185, 0.242], [0.111, 0.4], [0.458, 0.44], [0.493, 0.468], [0.527, 0.485], [0.568, 0.432], [0.652, 0.392], [0.752, 0.354]] } },
    ] },
  ];
  // ---- house looks: a family's own photos, kept out of this public repo ----
  // A deploy's private overlay may ship seasons/house/looks.js, which sets
  // window.FH_HOUSE_LOOKS (the engine's own copy sets an empty list), plus
  // the photos and their glass copies in seasons/house/ and their credits.
  // That is how a house uses photos whose licences allow use on its own
  // wall but not redistribution in a public repo (Pixabay, Unsplash,
  // Pexels). Each entry joins its season like a built-in look:
  //   { id, season, name, blurb, credit, file, pos,
  //     accent: [darkAccent, darkInk, lightAccent], light, default }
  // id must start with its season's prefix (christmas-...), so every
  // season rule (snow, lights, frost) applies. House looks come first in
  // their season; `default: true` makes one the season's default. Anything
  // malformed is skipped with a warning, and every value that reaches CSS
  // is matched against a strict pattern, so a typo can't break the page.
  var HOUSE_FILE = /^[a-z0-9][a-z0-9-]*\.webp$/;
  var HOUSE_POS_PART = "(left|center|right|top|bottom|\\d{1,3}%)";
  var HOUSE_POS = new RegExp("^" + HOUSE_POS_PART + "( " + HOUSE_POS_PART + ")?$");
  var HOUSE_HEX = /^#[0-9A-Fa-f]{6}$/;
  var houseLooksCss = "";
  function rgbOf(hex) {
    return parseInt(hex.slice(1, 3), 16) + "," + parseInt(hex.slice(3, 5), 16) + "," + parseInt(hex.slice(5, 7), 16);
  }
  function houseLookCss(l) {
    var id = l.id, a = l.accent, stem = l.file.replace(/\.webp$/, "");
    return ':root[data-look="' + id + '"][data-theme][data-accent],\n.look-swatch[data-look="' + id + '"] {\n'
      + "  --accent:" + a[0] + "; --accent-ink:" + a[1] + "; --accent-soft:rgba(" + rgbOf(a[0]) + ",.18);\n"
      + '  --sn-scene:url("seasons/house/' + l.file + '"); --sn-glass:url("seasons/house/glass/' + stem + '.webp"); --sn-pos:' + l.pos + ";\n}\n"
      + ':root[data-look="' + id + '"][data-accent]:is([data-theme="light"],[data-theme="soft"]),\n'
      + ':root:is([data-theme="light"],[data-theme="soft"]) .look-swatch[data-look="' + id + '"] {\n'
      + "  --accent:" + a[2] + "; --accent-ink:#FFFFFF; --accent-soft:rgba(" + rgbOf(a[2]) + ",.13);\n}\n";
  }
  function houseLookProblem(l) {
    if (!l || typeof l !== "object") return "not an object";
    var season = null;
    for (var i = 0; i < SEASONS.length; i++) if (SEASONS[i].id === l.season) season = SEASONS[i];
    if (!season) return "no season " + l.season;
    if (typeof l.id !== "string" || !/^[a-z]+-[a-z0-9-]+$/.test(l.id) || l.id.indexOf(season.id + "-") !== 0) return "id must start with " + season.id + "-";
    for (var j = 0; j < SEASONS.length; j++) {
      for (var k = 0; k < SEASONS[j].looks.length; k++) if (SEASONS[j].looks[k].id === l.id) return "id already used";
    }
    if (typeof l.name !== "string" || !l.name) return "no name";
    if (typeof l.file !== "string" || !HOUSE_FILE.test(l.file)) return "file must be a lowercase .webp name";
    if (typeof l.pos !== "string" || !HOUSE_POS.test(l.pos)) return "pos must be like 'center 55%'";
    if (!Array.isArray(l.accent) || l.accent.length !== 3) return "accent must be [dark, dark ink, light]";
    for (var m = 0; m < 3; m++) if (!HOUSE_HEX.test(l.accent[m])) return "accent colors must be #RRGGBB";
    // the light-theme accent carries white text: too pale and buttons can't be read
    var c = l.accent[2], lum = 0.2126 * parseInt(c.slice(1, 3), 16) + 0.7152 * parseInt(c.slice(3, 5), 16) + 0.0722 * parseInt(c.slice(5, 7), 16);
    if (lum > 150 && typeof console !== "undefined") console.warn("house look " + l.id + ": the light accent " + c + " is pale for white text");
    return "";
  }
  // `light` reaches hub.js's placement maths: fractions of the photo only
  function houseLightOk(g) {
    var frac = function (v) { return typeof v === "number" && v >= 0 && v <= 1; };
    var pts = function (a, len) {
      if (a === undefined) return true;
      if (!Array.isArray(a)) return false;
      for (var i = 0; i < a.length; i++) {
        if (!Array.isArray(a[i]) || a[i].length !== len) return false;
        for (var j = 0; j < len; j++) if (!frac(a[i][j])) return false;
      }
      return true;
    };
    return !!g && typeof g === "object" && pts(g.lamps, 3) && pts(g.fire, 3) && pts(g.twinkle, 2) && pts(g.panes, 4)
      && (g.size === undefined || frac(g.size)) && (g.indoor === undefined || typeof g.indoor === "boolean");
  }
  function mergeHouseLooks(list) {
    if (list === undefined) return 0;
    if (!Array.isArray(list)) {
      if (typeof console !== "undefined") console.warn("FH_HOUSE_LOOKS is not a list; no house looks");
      return 0;
    }
    var css = [], placed = {}, n = 0, houseDefault = {};
    for (var i = 0; i < list.length; i++) {
      var l = list[i], why = houseLookProblem(l);
      if (why) {
        if (typeof console !== "undefined") console.warn("house look skipped (" + why + "):", l && l.id);
        continue;
      }
      var season = null;
      for (var s = 0; s < SEASONS.length; s++) if (SEASONS[s].id === l.season) season = SEASONS[s];
      var look = { id: l.id, name: l.name };
      if (typeof l.blurb === "string") look.blurb = l.blurb;
      if (typeof l.credit === "string") look.credit = l.credit;
      if (l.light !== undefined) {
        if (houseLightOk(l.light)) look.light = l.light;
        else if (typeof console !== "undefined") console.warn("house look " + l.id + ": its light points are not fractions of the photo; it shows without glows");
      }
      if (l.default === true) {
        if (houseDefault[season.id] && typeof console !== "undefined") {
          console.warn("house looks " + houseDefault[season.id] + " and " + l.id + " are both marked default; " + l.id + " wins");
        }
        for (var d = 0; d < season.looks.length; d++) delete season.looks[d].default;
        look.default = true;
        houseDefault[season.id] = l.id;
      } else if (l.default !== undefined && typeof console !== "undefined") {
        console.warn("house look " + l.id + ": default must be true or left out");
      }
      // first in their season, in the order the house listed them
      placed[season.id] = placed[season.id] || 0;
      season.looks.splice(placed[season.id]++, 0, look);
      css.push(houseLookCss(l));
      n++;
    }
    houseLooksCss = css.join("");
    if (houseLooksCss && document.createElement && document.head) {
      var el = document.createElement("style");
      el.id = "fh-house-looks";
      el.textContent = houseLooksCss;
      document.head.appendChild(el);
    }
    return n;
  }
  // guarded: this file must finish (it stamps the theme before first paint)
  // whatever a house list holds
  try { mergeHouseLooks(window.FH_HOUSE_LOOKS); } catch (e) {
    try { console.warn("house looks failed to load; showing the built-in looks", e); } catch (e2) { /* no console */ }
  }
  window.houseLooksCss = function () { return houseLooksCss; };

  var SEASON_PREFS = ["on", "off"];
  var DEFAULT_SEASON = "off";

  function seasonById(id) {
    for (var i = 0; i < SEASONS.length; i++) if (SEASONS[i].id === id) return SEASONS[i];
    return null;
  }
  function seasonOfLook(lookId) {
    for (var i = 0; i < SEASONS.length; i++) {
      var looks = SEASONS[i].looks;
      for (var j = 0; j < looks.length; j++) if (looks[j].id === lookId) return SEASONS[i];
    }
    return null;
  }
  // month*100+day compares calendar dates without a year; a window whose start
  // is later than its end wraps the new year.
  // Easter Sunday of a year (Gregorian; the Meeus/Jones/Butcher method).
  function easterSunday(year) {
    var a = year % 19, b = Math.floor(year / 100), c = year % 100;
    var e = b % 4, g = Math.floor((8 * b + 13) / 25);
    var h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30;
    var l = (32 + 2 * e + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
    var m = Math.floor((a + 11 * h + 22 * l) / 451);
    var n = h + l - 7 * m + 114;
    return new Date(year, Math.floor(n / 31) - 1, (n % 31) + 1);
  }
  // A season's { from, to } as [month, day] in a given year.
  function windowOf(season, year) {
    if (!season.easter) return season;
    var sunday = easterSunday(year);
    var md = function (days) {
      var d = new Date(year, sunday.getMonth(), sunday.getDate() + days);
      return [d.getMonth() + 1, d.getDate()];
    };
    return { from: md(season.easter[0]), to: md(season.easter[1]) };
  }
  function inWindow(season, date) {
    if (season.birthday) return false;   // seasonFor asks isBirthday instead
    var win = windowOf(season, date.getFullYear());
    var md = (date.getMonth() + 1) * 100 + date.getDate();
    var from = win.from[0] * 100 + win.from[1];
    var to = win.to[0] * 100 + win.to[1];
    return from <= to ? (md >= from && md <= to) : (md >= from || md <= to);
  }
  // duck-typed, not instanceof: a Date from another realm (an iframe, a test
  // sandbox) is still a Date
  function isDate(d) {
    return !!d && typeof d.getMonth === "function" && !isNaN(d.getTime());
  }
  // The day ('YYYY-MM-DD', '' for none) someone on this hub has a birthday, as
  // bday.js reads it off the hub's answer. Held as a date and not as a yes, so
  // it is over at midnight even with the hub out of reach.
  var birthdayDay = "";
  function setBirthday(day) {
    if (birthdayDay === (day || "")) return;
    birthdayDay = day || "";
    refreshLook();
  }
  function isBirthday(d) {
    var two = function (n) { return (n < 10 ? "0" : "") + n; };
    return birthdayDay === d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate());
  }
  function seasonFor(date) {
    if (isBirthday(date)) {
      for (var j = 0; j < SEASONS.length; j++) if (SEASONS[j].birthday) return SEASONS[j];
    }
    for (var i = 0; i < SEASONS.length; i++) if (inWindow(SEASONS[i], date)) return SEASONS[i];
    return null;
  }
  // This session's picks, held in memory as well as storage: on a kiosk WebView
  // where setItem throws, a tap must still repaint now (the same "the CURRENT
  // session is correct" promise writeStored makes for every other pref).
  var lookPicks = {};
  // The look a season paints on this device: the device's favourite if it is
  // still one of the season's looks, else the season's default look (or its
  // first, if none is marked).
  function lookFor(season) {
    var fav = lookPicks[season.id] || readStored("fh.look." + season.id);
    for (var i = 0; i < season.looks.length; i++) if (season.looks[i].id === fav) return fav;
    for (var j = 0; j < season.looks.length; j++) if (season.looks[j].default) return season.looks[j].id;
    return season.looks[0].id;
  }

  // A pinned look paints every day, whatever the date: the owner asked that
  // looks not be locked to their season. fh.lookPin holds the look id; no key
  // (or an id no longer in SEASONS) means "follow the calendar". lookPinMem
  // mirrors it for this session (undefined: not touched yet, read storage;
  // "": cleared), for the same kiosk-storage reason as lookPicks.
  var PIN_KEY = "fh.lookPin";
  var lookPinMem;
  // a look that changed season keeps its pin under its new name
  var MOVED_LOOKS = { "fall-wheat-stacks": "thanksgiving-wheat-stacks" };
  function pinnedLook() {
    var id = lookPinMem !== undefined ? lookPinMem : readStored(PIN_KEY);
    if (id && MOVED_LOOKS.hasOwnProperty(id)) id = MOVED_LOOKS[id];
    return id && seasonOfLook(id) ? id : null;
  }
  function removeStored(key) {
    try {
      window.localStorage.removeItem(key);
    } catch (e) {
      try { console.warn("family-hub: could not clear " + key + " (storage unavailable)"); } catch (e2) { /* no console */ }
    }
  }

  function stampSeason(v) {
    root.setAttribute("data-season", v);
  }
  // Re-derive data-look from the season pref and the date. hub.js calls this on
  // its clock tick, so a wall left running rolls into (and out of) a season at
  // midnight with no reload. `date` is optional (tests pass a fixed one).
  function refreshLook(date) {
    var d = isDate(date) ? date : new Date();
    var on = root.getAttribute("data-season") === "on";
    var pin = on ? pinnedLook() : null;
    var season = on && !pin ? seasonFor(d) : null;
    var look = pin || (season ? lookFor(season) : "none");
    if (root.getAttribute("data-look") !== look) root.setAttribute("data-look", look);
    return look;
  }
  // Did someone on THIS device choose the season pref this session? The house
  // default only applies to a device that never chose, and hub.js asks this
  // as well as localStorage, because on a kiosk where storage refuses writes
  // the next poll would otherwise stamp the house value over a fresh tap.
  var seasonChosen = false;
  function seasonChoiceMade() { return seasonChosen; }
  function setSeason(v) {
    if (SEASON_PREFS.indexOf(v) === -1) return;
    seasonChosen = true;
    writeStored("fh.season", v);
    stampSeason(v);
    refreshLook();
  }
  function stampSeasonIf(v) {
    if (SEASON_PREFS.indexOf(v) === -1) return;
    stampSeason(v);
    refreshLook();
  }
  // Tapping a look shows it now and keeps it, any day of the year (a pin).
  // It also becomes that season's favourite, so going back to the calendar
  // paints it whenever its season comes round. Choosing a look is a clear "I
  // want seasonal looks", so it turns the season pref on AND saves that as
  // this device's own choice (even when a house default already stamped "on":
  // otherwise a later house change to "off" would undo the pick).
  function setSeasonLook(lookId) {
    var season = seasonOfLook(lookId);
    if (!season) return;
    lookPicks[season.id] = lookId;
    lookPinMem = lookId;
    seasonChosen = true;
    writeStored("fh.look." + season.id, lookId);
    writeStored(PIN_KEY, lookId);
    writeStored("fh.season", "on");
    stampSeason("on");
    refreshLook();
  }
  // Following the calendar, a tapped look becomes the one its season uses. It
  // shows now only when that season is on. Turns looks on, and drops any pin.
  function chooseSeasonLook(lookId) {
    var season = seasonOfLook(lookId);
    if (!season) return;
    lookPicks[season.id] = lookId;
    writeStored("fh.look." + season.id, lookId);
    followCalendar();
  }
  // Back to the calendar: drop the pin and turn seasonal looks on.
  function followCalendar() {
    lookPinMem = "";
    seasonChosen = true;
    removeStored(PIN_KEY);
    writeStored("fh.season", "on");
    stampSeason("on");
    refreshLook();
  }
  // The look a season would paint on this device right now (for the Settings
  // tiles' "selected" mark), and the season in force on a date (or null).
  function seasonLook(seasonId) {
    var season = seasonById(seasonId);
    return season ? lookFor(season) : null;
  }
  function activeSeason(date) {
    var s = seasonFor(isDate(date) ? date : new Date());
    return s ? s.id : null;
  }

  window.FH_SEASONS = SEASONS;
  window.setSeason = setSeason;
  window.stampSeason = stampSeasonIf;
  window.setSeasonLook = setSeasonLook;
  window.chooseSeasonLook = chooseSeasonLook;
  window.followCalendar = followCalendar;
  window.pinnedLook = pinnedLook;
  window.seasonChoiceMade = seasonChoiceMade;
  // A season's dates as Settings words them: this year's, or next year's once
  // this year's are over (only Easter differs from year to year).
  window.seasonWindow = function (season, date) {
    var d = isDate(date) ? date : new Date();
    var win = windowOf(season, d.getFullYear());
    var over = (d.getMonth() + 1) * 100 + d.getDate() > win.to[0] * 100 + win.to[1];
    return season.easter && over ? windowOf(season, d.getFullYear() + 1) : win;
  };
  // The season whose window opens soonest after `date` (or null with no
  // seasons): lets the UI say "Fall starts Sep 1" when nothing is in season.
  window.nextSeason = function (date) {
    var d = isDate(date) ? date : new Date();
    var today = (d.getMonth() + 1) * 100 + d.getDate();
    var best = null, bestGap = Infinity;
    for (var i = 0; i < SEASONS.length; i++) {
      if (SEASONS[i].birthday) continue;   // whose is next is the hub's to know
      // days-ish ordering is enough: compare month*100+day, wrapping the year
      var from = windowOf(SEASONS[i], d.getFullYear()).from;
      var gap = from[0] * 100 + from[1] - today;
      if (gap <= 0) {
        from = windowOf(SEASONS[i], d.getFullYear() + 1).from;
        gap = from[0] * 100 + from[1] + 1300 - today;
      }
      if (gap < bestGap) { bestGap = gap; best = SEASONS[i]; }
    }
    return best;
  };
  window.refreshLook = refreshLook;
  window.setBirthday = setBirthday;
  window.seasonLook = seasonLook;
  window.activeSeason = activeSeason;

  function stampAll() {
    stampTheme(resolve(THEMES, "fh.theme", "mode", DEFAULT_THEME));
    stampAccent(resolve(ACCENTS, "fh.accent", "accent", DEFAULT_ACCENT));
    stampColumns(resolve(COLUMNS, "fh.cols", "columns", DEFAULT_COLUMNS));
    stampLayout(resolve(LAYOUTS, "fh.layout", "layout", DEFAULT_LAYOUT));
    stampIdleReturn(resolve(IDLE_RETURNS, "fh.idleReturn", "idleReturn", DEFAULT_IDLE_RETURN));
    root.setAttribute("data-far-view", readStored("fh.farView") === "on" ? "on" : "off");
    root.setAttribute("data-picture", readStored("fh.picture") === "off" ? "off" : "on");
    stampSeason(resolve(SEASON_PREFS, "fh.season", "season", DEFAULT_SEASON));
    refreshLook();
  }
  // Settings' "Start this screen over": forget every choice made on this
  // device, so the house default applies again (and later house changes too).
  window.startScreenOver = function () {
    ["fh.theme", "fh.accent", "fh.cols", "fh.layout", "fh.idleReturn", "fh.farView", "fh.picture", "fh.season", PIN_KEY].forEach(removeStored);
    SEASONS.forEach(function (s) { removeStored("fh.look." + s.id); });
    lookPicks = {};
    lookPinMem = "";
    seasonChosen = false;
    stampAll();
  };

  // ---- initial stamp (synchronous, before paint) ----
  stampAll();
})();
