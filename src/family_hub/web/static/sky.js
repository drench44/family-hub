/* A seasonal look keeps the day's own light and weather. Both are slow: nobody
   should see them change, only notice that the wall feels like today.

   - Light: a cool, bright wash over the photo around sunrise that is gone by
     late morning, and a warm one that comes up as the sun sets. The photo's
     own lamps and fire glow a little stronger with the evening.
   - Weather, one thing at a time, from the weather card's own feed: real snow
     thickens the snow on a Christmas or winter look, real rain swaps the leaves
     or petals of a warm look for rain, real wind leans whatever is falling.

   It is two numbers (--sn-am, --sn-pm) and two marks (data-sky, data-eve) on the page;
   styles.css does the rest. Rain and the extra snow fall behind the cards only. skyLight, skyWeather
   and skyMph are pure; skyTick reads hub.js at call time. */

const SKY_WINDY_MPH = 12;
const SKY_HOLD_MS = 5 * 60000;   // new weather has to last this long to count
const SKY_MPH = { mph: 1, 'km/h': 0.6214, kph: 0.6214, kmh: 0.6214, 'm/s': 2.2369, mps: 2.2369, kn: 1.1508, kt: 1.1508, kts: 1.1508, knots: 1.1508 };

/* How much morning and evening is in the light at `hour`, 0 to 1 each, in
   steps too small to see. Without a sunrise and sunset, 7 and 7. */
function skyLight(hour, sunrise, sunset) {
  const real = sunrise != null && sunset != null && sunrise < sunset;
  const up = real ? sunrise : 7, down = real ? sunset : 19;
  const ramp = (from, to) => Math.min(1, Math.max(0, (hour - from) / (to - from)));
  const step = (k) => Math.round(k * 50) / 50;
  // the evening's warmth lasts past midnight and is gone before dawn
  const late = hour < 4 ? 1 - ramp(2, 4) : 0;
  return {
    am: step(Math.min(ramp(up - 0.75, up + 0.5), 1 - ramp(up + 1, up + 4))),
    pm: step(Math.max(ramp(down - 0.75, down + 0.5), late)),
  };
}

function skyMph(speed, unit) {
  const k = SKY_MPH[String(unit || '').trim().toLowerCase()];
  if (!k && speed && skyWarned !== String(unit)) {
    skyWarned = String(unit);
    console.warn(`sky: wind unit ${unit} is not one we know, so the wind never leans anything`);
  }
  return k && speed != null && speed !== '' && Number.isFinite(Number(speed)) ? Number(speed) * k : 0;
}

/* 'snow', 'rain', 'wind' or '' for the weather outside right now. Old or
   missing weather is no weather. */
function skyWeather(wx) {
  if (!wx || !wx.available || wx.stale) return '';
  // "Rain Possible" is a forecast, not rain
  const cond = /possible|likely|chance/i.test(wx.conditions || '') ? '' : wxCondKey(wx.conditions);
  if (cond === 'snow') return 'snow';
  if (cond === 'rain' || cond === 'storm') return 'rain';
  return skyMph(wx.wind, wx.wind_unit) >= SKY_WINDY_MPH ? 'wind' : '';
}

// skySince: when the weather outside stopped matching the wall. skySun: the last
// sunrise and sunset we heard, so a dropped feed never moves the light.
let skyNow = null, skySince = null, skyLit = '', skySun = [null, null], skyWarned = '';

/* Once a second, from the clock. */
function skyTick(now = Date.now()) {
  const root = document.documentElement, wx = weatherData && weatherData.available ? weatherData : {};
  const sun = [parseHmm(wx.sunrise), parseHmm(wx.sunset)];
  if (sun[0] != null && sun[1] != null) {
    skySun = sun;
    if (typeof rememberSun === 'function') rememberSun(sun[0], sun[1]);
  }
  if (typeof refreshTheme === 'function') refreshTheme(new Date(now));
  const { am, pm } = skyLight(fracHour(new Date(now)), skySun[0], skySun[1]);
  if (`${am} ${pm}` !== skyLit) {
    skyLit = `${am} ${pm}`;
    root.style.setProperty('--sn-am', am);
    root.style.setProperty('--sn-pm', pm);
    // the fireflies of a daylight picture are not even drawn until evening
    if (pm > 0) root.setAttribute('data-eve', ''); else root.removeAttribute('data-eve');
  }
  if (!weatherData) return;       // the first answer is not in yet
  const next = skyWeather(weatherData);
  if (next === skyNow) { skySince = null; return; }
  // a page that just opened shows the weather at once; after that a shower at
  // the edge of raining must not switch the wall back and forth. Timed from when
  // the wall was last right, so rain that is over goes even if the wind comes
  // and goes meanwhile.
  if (skyNow !== null) {
    if (skySince === null || now < skySince) skySince = now;
    if (now - skySince < SKY_HOLD_MS) return;
  }
  skyNow = next; skySince = null;
  if (next) root.setAttribute('data-sky', next); else root.removeAttribute('data-sky');
}
