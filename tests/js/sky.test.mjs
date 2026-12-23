// The day's light and weather on a seasonal look (sky.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'family_hub', 'web', 'static');
const hub = readFileSync(join(dir, 'hub.js'), 'utf8');
/* hub.js's own small functions, not copies of them. */
const own = (name) => {
  // a one-liner, or everything down to the closing brace at the margin
  const m = hub.match(new RegExp(`^function ${name}\\(.*(?:\\}$|\\{\\n[\\s\\S]*?^\\})`, 'm'));
  assert.ok(m, `${name} is not in hub.js`);
  return m[0];
};
const at = (h, m = 0, s = 0) => new Date(2030, 3, 9, h, m, s).getTime();
const WX = { available: true, stale: false, conditions: 'Clear', sunrise: '06:30', sunset: '19:30', wind: 3, wind_unit: 'mph' };

function page(wx = WX) {
  const props = {}, attrs = {};
  const warned = [];
  let writes = 0;
  const box = {
    Date, Math, String, Number, weatherData: wx, console: { warn: (m) => warned.push(m) },
    document: { documentElement: {
      style: { setProperty: (k, v) => { props[k] = v; writes += 1; } },
      setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: (k) => { delete attrs[k]; },
    } },
  };
  vm.createContext(box);
  vm.runInContext(['wxCondKey', 'fracHour', 'parseHmm'].map(own).join('\n'), box);
  vm.runInContext(readFileSync(join(dir, 'sky.js'), 'utf8'), box);
  return { box, props, attrs, warned, writes: () => writes, sky: () => attrs['data-sky'] || '' };
}

test('morning is cool, midday is plain, evening is warm, and before dawn is neither', () => {
  const { box } = page();
  const light = (h) => ({ ...box.skyLight(h, 6.5, 19.5) });
  assert.deepEqual(light(7), { am: 1, pm: 0 });
  assert.deepEqual(light(12), { am: 0, pm: 0 });
  assert.deepEqual(light(21), { am: 0, pm: 1 });
  assert.deepEqual(light(0.5), { am: 0, pm: 1 });
  assert.deepEqual(light(5), { am: 0, pm: 0 });
});

test('it follows the real sun, and falls back to 7 and 7', () => {
  const { box } = page();
  assert.equal(box.skyLight(17.5, 7.8, 16.5).pm, 1, 'a December evening starts early');
  assert.equal(box.skyLight(17.5, 5.4, 21).pm, 0, 'a June one does not');
  for (const [a, b] of [[null, null], [null, 19], [20, 6]]) {
    assert.deepEqual({ ...box.skyLight(20, a, b) }, { am: 0, pm: 1 });
    assert.deepEqual({ ...box.skyLight(7.5, a, b) }, { am: 1, pm: 0 });
  }
});

test('no minute of the day changes the light enough to see', () => {
  const { box } = page();
  for (const [up, down] of [[6.5, 19.5], [7.8, 16.5], [5.4, 21]]) {
    let was = box.skyLight(24 - 1 / 60, up, down);
    for (let m = 0; m < 1440; m++) {
      const is = box.skyLight(m / 60, up, down);
      assert.ok(Math.abs(is.am - was.am) <= 0.041 && Math.abs(is.pm - was.pm) <= 0.041, `${up} ${down} at minute ${m}`);
      assert.ok(is.am >= 0 && is.am <= 1 && is.pm >= 0 && is.pm <= 1);
      was = is;
    }
  }
});

test('one kind of weather at a time, snow first, and only when the feed is fresh', () => {
  const { box } = page();
  const w = (o) => box.skyWeather({ ...WX, ...o });
  assert.equal(w({}), '');
  assert.equal(w({ conditions: 'Light Snow', wind: 30 }), 'snow');
  assert.equal(w({ conditions: 'Rain Showers', wind: 30 }), 'rain');
  assert.equal(w({ conditions: 'Thunderstorm' }), 'rain');
  assert.equal(w({ wind: 12 }), 'wind');
  assert.equal(w({ wind: 11.9 }), '');
  for (const c of ['Rain Possible', 'Snow Likely', 'Chance of Rain']) assert.equal(w({ conditions: c }), '', c);
  assert.equal(w({ conditions: 'Chance of Rain', wind: 20 }), 'wind');
  assert.equal(w({ conditions: 'Snow', stale: true }), '');
  assert.equal(w({ conditions: 'Snow', available: false }), '');
  assert.equal(box.skyWeather(null), '');
});

test('wind counts in the units it comes in, and an unknown one is no wind', () => {
  const { box } = page();
  const windy = (wind, wind_unit) => box.skyWeather({ ...WX, wind, wind_unit }) === 'wind';
  assert.ok(windy(20, 'km/h') && !windy(19, 'km/h'));
  assert.ok(windy(5.4, 'm/s') && !windy(5.3, 'm/s'));
  assert.ok(windy(10.5, 'kn') && windy('13', 'MPH'));
  for (const [v, u] of [[99, 'furlongs'], [99, null], [null, 'mph'], ['', 'mph'], ['calm', 'mph']]) assert.ok(!windy(v, u), `${v} ${u}`);
});

test('the page gets the light at once and writes again only when it moves', () => {
  const p = page();
  p.box.skyTick(at(21));
  assert.deepEqual(p.props, { '--sn-am': 0, '--sn-pm': 1 });
  assert.ok('data-eve' in p.attrs, 'evening');
  const n = p.writes();
  for (let s = 0; s < 60; s++) p.box.skyTick(at(21, 1, s));
  assert.equal(p.writes(), n);
});

test('the light works without any weather at all', () => {
  const p = page(null);
  p.box.skyTick(at(21));
  assert.equal(p.props['--sn-pm'], 1);
  assert.equal(p.sky(), '');
});

test('the weather shows when the page opens, then a change has to last five minutes', () => {
  const p = page({ ...WX, conditions: 'Rain' });
  p.box.skyTick(at(10));
  assert.equal(p.sky(), 'rain');
  p.box.weatherData = WX;
  p.box.skyTick(at(10, 1));
  p.box.skyTick(at(10, 5, 59));
  assert.equal(p.sky(), 'rain', 'a gap in a shower');
  p.box.weatherData = { ...WX, conditions: 'Rain' };
  p.box.skyTick(at(10, 6));
  p.box.weatherData = WX;
  p.box.skyTick(at(10, 7));
  p.box.skyTick(at(10, 11));
  assert.equal(p.sky(), 'rain', 'the wait starts over');
  p.box.skyTick(at(10, 12));
  assert.equal(p.sky(), '');
});

test('the first weather to arrive shows at once, and lost weather is taken down', () => {
  const p = page(null);
  p.box.skyTick(at(10));
  p.box.weatherData = { ...WX, conditions: 'Snow' };
  p.box.skyTick(at(10, 0, 1));
  assert.equal(p.sky(), 'snow');
  p.box.weatherData = { available: false };
  p.box.skyTick(at(10, 1));
  p.box.skyTick(at(10, 7));
  assert.equal(p.sky(), '');
});

test('the page follows the real sun and keeps moving through the day', () => {
  const p = page({ ...WX, sunrise: '08:00', sunset: '16:30' });
  p.box.skyTick(at(8, 45));
  assert.deepEqual(p.props, { '--sn-am': 1, '--sn-pm': 0 });
  p.box.skyTick(at(12, 30));
  assert.deepEqual(p.props, { '--sn-am': 0, '--sn-pm': 0 });
  assert.ok(!('data-eve' in p.attrs), 'no fireflies at noon');
  p.box.skyTick(at(17, 30));   // 7 and 7 would still say 0
  assert.deepEqual(p.props, { '--sn-am': 0, '--sn-pm': 1 });
  assert.ok('data-eve' in p.attrs, 'evening');
});

test('a weather feed that drops out does not move the light', () => {
  const p = page({ ...WX, sunrise: '08:00', sunset: '16:30' });
  p.box.skyTick(at(17, 30));
  p.box.weatherData = { available: false };
  p.box.skyTick(at(17, 31));
  assert.equal(p.props['--sn-pm'], 1);
});

test('rain that is over goes after five minutes even if the wind comes and goes', () => {
  const p = page({ ...WX, conditions: 'Rain' });
  p.box.skyTick(at(10));
  for (let m = 1; m <= 6; m++) {
    p.box.weatherData = { ...WX, wind: m % 2 ? 20 : 3 };
    p.box.skyTick(at(10, m));
  }
  assert.notEqual(p.sky(), 'rain');
});

test('a clock set back starts the wait over instead of holding for hours', () => {
  const p = page();
  p.box.skyTick(at(10));
  p.box.weatherData = { ...WX, conditions: 'Rain' };
  p.box.skyTick(at(10, 30));
  p.box.skyTick(at(9));
  p.box.skyTick(at(9, 5));
  assert.equal(p.sky(), 'rain');
});

test('an unknown wind unit is said once', () => {
  const p = page({ ...WX, wind: 9, wind_unit: 'furlongs' });
  for (let s = 0; s < 5; s++) p.box.skyTick(at(10, 0, s));
  assert.equal(p.warned.length, 1);
});

test('every tick hands the clock and the feed\'s sun to the theme, so Day and night can turn', () => {
  const p = page(), suns = [], ticks = [];
  p.box.rememberSun = (up, down) => suns.push([up, down]);
  p.box.refreshTheme = (d) => ticks.push(d.getTime());
  p.box.skyTick(at(21));
  assert.deepEqual(suns, [[6.5, 19.5]]);
  assert.deepEqual(ticks, [at(21)]);
  p.box.weatherData = null;
  p.box.skyTick(at(21, 1));
  p.box.weatherData = { ...WX, sunset: 'soon' };
  p.box.skyTick(at(21, 2));
  assert.equal(suns.length, 1, 'half a sun is not handed over');
  assert.equal(ticks.length, 3, 'the clock goes on without the weather');
});
