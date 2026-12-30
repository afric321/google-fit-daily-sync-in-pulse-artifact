/**
 * Pulse Weekly · Script A: Google Health reader
 *
 * Every 2 hours, reads your own Fitbit data (Fitbit Air → Google Health app) from the Google Health API and keeps
 * a summary of the last 7 days inside this script. It hands that summary out at this script's web-app address,
 * only to requests carrying your secret key. Script B (the Drive writer) collects it and saves it to Google Drive,
 * where Pulse Weekly reads it.
 *
 * The Google Health API only accepts a sign-in that carries nothing but Google Health permissions, so this script
 * signs in to Google Health with its own OAuth client (CLIENT_ID / CLIENT_SECRET below) instead of the script's own login.
 *
 * Run once:  authorize()       logs a link: open it, approve Google Health, close the tab.
 *            setup()           does a first sync, turns on the 2-hourly schedule, and logs your secret key.
 * Then:      Deploy → New deployment → Web app (Execute as: Me · Who has access: Anyone) and copy the Web app URL.
 * Debugging: testConnection()  reads three days of resting heart rate and logs what came back.
 *            syncNow()         runs one sync right away and logs a summary.
 *            showKey()         logs the secret key again.
 *            newKey()          replaces the secret key (then update Script B).
 *            stop()            turns the schedule off.
 *            finishAuth()      Plan B for sign-in: see AUTH_URL below authCallback.
 *            backfillSteps()   fetches Google Health's daily step totals for the past year (fixes doubled Takeout steps).
 *
 * This script talks only to Google. Without the secret key its web address returns nothing.
 */
const CONFIG = {
  DOB: 'YYYY-MM-DD',                       // your date of birth, e.g. 1990-01-31: sets heart-rate zones (max HR = 208 − 0.7 × age)
  WINDOW_DAYS: 7,                          // days re-read on every run, so late phone syncs and edits get picked up
  FIRST_RUN_DAYS: 14,                      // days read by setup()
  EVERY_HOURS: 2,
  HISTORY_DAYS: 365,                       // backfillSteps(): daily step totals this far back, sent with every sync
  CLIENT_ID: 'PASTE-OAUTH-CLIENT-ID-HERE',         // from Google Cloud → Credentials → your Web application client
  CLIENT_SECRET: 'PASTE-OAUTH-CLIENT-SECRET-HERE',
};

const API = 'https://health.googleapis.com/v4/users/me/dataTypes/';
const MIN = 60000, DAY = 86400000;

const HEALTH_SCOPES = [
  'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly',
  'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly',
  'https://www.googleapis.com/auth/googlehealth.sleep.readonly',
];

/* ---------------- entry points ---------------- */

// Logs the redirect URI (for the OAuth client) and a sign-in link. Open the link, approve, close the tab.
function authorize() {
  if (!/\.apps\.googleusercontent\.com$/.test(CONFIG.CLIENT_ID) || /PASTE/.test(CONFIG.CLIENT_SECRET)) {
    Logger.log('Step 1: create an OAuth client (Web application) and add this Authorized redirect URI:\n%s\n\nStep 2: paste its Client ID and Client secret into CLIENT_ID and CLIENT_SECRET at the top, save, and run authorize again.', redirectUri_());
    return;
  }
  const state = ScriptApp.newStateToken().withMethod('authCallback').withTimeout(900).createToken();
  const url = 'https://accounts.google.com/o/oauth2/v2/auth?' + query_({
    client_id: CONFIG.CLIENT_ID, redirect_uri: redirectUri_(), response_type: 'code', scope: HEALTH_SCOPES.join(' '),
    access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false', state,
  });
  Logger.log('Redirect URI (must be listed on your OAuth client):\n%s\n\nOpen this link, approve Google Health (tick every box), then close the tab:\n%s', redirectUri_(), url);
}

// Google sends the browser here after you approve. Not run by hand.
function authCallback(req) {
  const p = req.parameter || {};
  return HtmlService.createHtmlOutput('<p style="font:16px sans-serif">' + (p.error ? 'Not connected: ' + p.error + '. Run authorize() again.' : exchange_(p.code)) + '</p>');
}

// Plan B, if the page after "Continue" says "Authorization is required to perform that action":
// copy that page's whole web address (it holds your sign-in code), paste it into AUTH_URL below, save, run finishAuth.
// The code works for about 10 minutes, once.
const AUTH_URL = 'PASTE-THE-WHOLE-ADDRESS-HERE';
function finishAuth() {
  const m = String(AUTH_URL).match(/[?&]code=([^&#]+)/);
  if (!m) { Logger.log('No sign-in code found. Run authorize(), open the link, press Continue, then copy the whole address of the page you land on into AUTH_URL.'); return; }
  Logger.log(exchange_(decodeURIComponent(m[1])));
}

function exchange_(code) {
  client_();
  const r = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', { method: 'post', muteHttpExceptions: true, payload: {
    code, client_id: CONFIG.CLIENT_ID, client_secret: CONFIG.CLIENT_SECRET, redirect_uri: redirectUri_(), grant_type: 'authorization_code' } });
  const j = JSON.parse(r.getContentText() || '{}');
  if (!j.refresh_token) return 'Sign-in failed (' + r.getResponseCode() + ' ' + (j.error || '') + ' ' + (j.error_description || '') + '). The code may be used or older than 10 minutes: run authorize() and try again.';
  PropertiesService.getScriptProperties().setProperty('HEALTH_REFRESH', j.refresh_token);
  CacheService.getScriptCache().put('HEALTH_AT', j.access_token, Math.max(60, Math.min(3000, (j.expires_in || 3600) - 300)));
  const missing = HEALTH_SCOPES.filter(sc => !String(j.scope || '').includes(sc)).map(sc => sc.split('googlehealth.')[1]);
  return missing.length ? 'Connected, but these were not ticked: ' + missing.join(', ') + '. Run authorize() again and tick every box.'
    : 'Connected to Google Health. Now run setup().';
}

function setup() {
  stop();
  key_();
  try { Logger.log(backfillSteps_()); } catch (e) { Logger.log('Step history skipped: %s', e.message); }
  const s = runSync_(CONFIG.FIRST_RUN_DAYS);
  ScriptApp.newTrigger('scheduledSync').timeBased().everyHours(CONFIG.EVERY_HOURS).create();
  Logger.log('Schedule on: every %s hours.\n%s\n\nYour secret key (paste it into Script B): %s', CONFIG.EVERY_HOURS, s, key_());
}

// Google Health's own daily step totals (one device per moment, no phone + tracker double count) for the past year.
// Kept in this script and sent with every sync, so Pulse Weekly replaces step counts from older Takeout imports.
function backfillSteps() { Logger.log(backfillSteps_()); Logger.log(runSync_(CONFIG.WINDOW_DAYS)); }
function backfillSteps_() {
  const today = todayKey_(), from = addDays_(today, -CONFIG.HISTORY_DAYS), m = {};
  rollup_('steps', from, today).forEach(p => { const k = dateKey_(p.civilStartTime && p.civilStartTime.date), v = p.steps && num_(p.steps.countSum); if (k && v != null) m[k] = Math.round(v); });
  const ks = Object.keys(m).sort();
  PropertiesService.getScriptProperties().setProperty('HIST_STEPS', JSON.stringify(m));
  return `Step history: ${ks.length} days (${ks[0] || '–'} to ${ks[ks.length - 1] || '–'}).`;
}

function scheduledSync() { runSync_(CONFIG.WINDOW_DAYS); }

function syncNow() { Logger.log(runSync_(CONFIG.WINDOW_DAYS)); }

function stop() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'scheduledSync').forEach(t => ScriptApp.deleteTrigger(t));
}

function showKey() { Logger.log('Your secret key: %s', key_()); }

function newKey() { PropertiesService.getScriptProperties().deleteProperty('KEY'); Logger.log('New secret key (update Script B): %s', key_()); }

function testConnection() {
  const t = todayKey_(), from = addDays_(t, -3);
  const pts = list_('daily-resting-heart-rate', `daily_resting_heart_rate.date >= "${from}" AND daily_resting_heart_rate.date < "${t}"`, 100);
  Logger.log('Google Health API answered with %s resting-heart-rate points for %s to %s:\n%s', pts.length, from, addDays_(t, -1), JSON.stringify(pts, null, 1).slice(0, 3000));
}

// The web-app address. Script B calls it with ?key=…; anything else gets an empty answer.
function doGet(e) {
  const k = e && e.parameter && e.parameter.key, out = ContentService.createTextOutput().setMimeType(ContentService.MimeType.JSON);
  if (!k || k !== PropertiesService.getScriptProperties().getProperty('KEY')) return out.setContent('{"error":"forbidden"}');
  return out.setContent(load_() || '{"error":"no sync yet: run setup"}');
}

/* ---------------- sync ---------------- */

function runSync_(windowDays) {
  const today = todayKey_(), toExcl = addDays_(today, 1), from = addDays_(today, -windowDays);
  const out = collect_(from, toExcl, today);
  let hist = {}; try { hist = JSON.parse(PropertiesService.getScriptProperties().getProperty('HIST_STEPS') || '{}'); } catch (e) {}
  for (const k in hist) if (k < from) out.days[k] = { steps: hist[k] };
  const file = {
    schema: 'pulse-health-sync/1',
    generatedAt: new Date().toISOString(),
    timeZone: Session.getScriptTimeZone(),
    from, to: today, partialDay: today,
    days: out.days, today: out.soFar, me: out.me, counts: out.counts, errors: out.errors,
  };
  store_(JSON.stringify(file));
  const ks = Object.keys(out.days).sort(), errs = Object.keys(out.errors);
  return `Kept ${ks.length} days (${ks[0] || '–'} to ${ks[ks.length - 1] || '–'}) for Script B to collect.` +
    `\nPoints read: ${JSON.stringify(out.counts)}` + (errs.length ? `\nProblems: ${JSON.stringify(out.errors)}` : '\nNo problems.');
}

// Builds Pulse Weekly's day objects for [from, toExcl). `today` is only partly recorded: it gets last night's
// sleep and the morning's daily values and workouts. Its steps, calories, zone minutes and heart rate so far go
// into a separate `soFar` object, so Pulse can review the day without counting a half day in weekly averages.
function collect_(from, toExcl, today) {
  const days = {}, D = k => (days[k] = days[k] || {}), errors = {}, counts = {}, me = {};
  const soFar = { d: today, asOf: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'HH:mm') };
  const A = k => (k === today ? soFar : D(k));
  const safe = (name, fn) => { try { fn(); } catch (e) { errors[name] = String(e && e.message || e).slice(0, 400); } };
  const inRange = k => k && k >= from && k < toExcl;
  const range = f => `${f} >= "${from}" AND ${f} < "${toExcl}"`;

  // 1. Daily values (one per day, dated by Google in your time zone).
  const DAILY = [
    ['daily-resting-heart-rate', 'daily_resting_heart_rate', 'dailyRestingHeartRate', 'rhr', p => num_(p.beatsPerMinute), 1],
    ['daily-heart-rate-variability', 'daily_heart_rate_variability', 'dailyHeartRateVariability', 'hrv', p => num_(p.averageHeartRateVariabilityMilliseconds), 1],
    ['daily-respiratory-rate', 'daily_respiratory_rate', 'dailyRespiratoryRate', 'rr', p => num_(p.breathsPerMinute), 1],
    ['daily-oxygen-saturation', 'daily_oxygen_saturation', 'dailyOxygenSaturation', 'spo2', p => num_(p.averagePercentage), 1],
    ['daily-sleep-temperature-derivations', 'daily_sleep_temperature_derivations', 'dailySleepTemperatureDerivations', 'temp', p => num_(p.nightlyTemperatureCelsius), 2],
    ['daily-vo2-max', 'daily_vo2_max', 'dailyVo2Max', 'vo2', p => num_(p.vo2Max), 1],
  ];
  DAILY.forEach(([type, field, key, out, get, dp]) => safe(type, () => {
    const pts = list_(type, range(field + '.date'), 1000); counts[type] = pts.length;
    pts.forEach(p => { const v = p[key]; if (!v) return; const k = dateKey_(v.date), x = get(v); if (inRange(k) && x != null) D(k)[out] = round_(x, dp); });
  }));
  const vo2Days = Object.keys(days).filter(k => days[k].vo2 != null).sort();
  if (vo2Days.length) { const k = vo2Days[vo2Days.length - 1]; me.last_vo2 = { d: k, v: days[k].vo2 }; }

  // 2. Sleep: main sleep per night (Google flags it; otherwise the longest), other sleeps count as naps.
  //    A sleep ending after 4 pm belongs to the next night, as in the Takeout import.
  const sleepWin = {};
  safe('sleep', () => {
    const pts = list_('sleep', `sleep.interval.civil_end_time >= "${addDays_(from, -1)}" AND sleep.interval.civil_end_time < "${toExcl}"`, 25);
    counts.sleep = pts.length;
    const byDay = {};
    pts.forEach(p => {
      const s = p.sleep; if (!s || !s.interval) return;
      const iv = s.interval, st = local_(iv.startTime, iv.startUtcOffset, iv.civilStartTime), en = local_(iv.endTime, iv.endUtcOffset, iv.civilEndTime);
      if (st == null || en == null || en <= st) return;
      const sm = s.summary || {}, stg = {};
      (sm.stagesSummary || []).forEach(x => { stg[x.type] = (stg[x.type] || 0) + (num_(x.minutes) || 0); });
      const awake = num_(sm.minutesAwake) ?? stg.AWAKE ?? 0;
      let asleep = num_(sm.minutesAsleep); if (asleep == null) asleep = (en - st) / MIN - awake;
      const wakeDay = dkey_(en), endMin = (en - dayMs_(wakeDay)) / MIN, day = endMin <= 16 * 60 ? wakeDay : addDays_(wakeDay, 1);
      (byDay[day] = byDay[day] || []).push({ start: st, end: en, asleep, awake, deep: stg.DEEP || 0, rem: stg.REM || 0, light: stg.LIGHT || 0,
        stages: s.type === 'STAGES' || (stg.DEEP || 0) + (stg.REM || 0) > 0, main: !!(s.metadata && s.metadata.mainSleep) });
    });
    for (const day in byDay) {
      if (!inRange(day)) continue;
      // The same night can come from two sources: sleeps overlapping by more than half are one sleep.
      const kept = [];
      byDay[day].sort((a, b) => b.asleep - a.asleep).forEach(s => {
        const k = kept.find(x => Math.min(x.end, s.end) - Math.max(x.start, s.start) > 0.5 * Math.min(x.end - x.start, s.end - s.start));
        if (!k) kept.push(s); else { if (!k.stages && s.stages) Object.assign(k, { deep: s.deep, rem: s.rem, light: s.light, stages: true }); if (s.main) k.main = true; }
      });
      const main = kept.find(x => x.main) || kept[0];
      if (!main || main.asleep < 60) continue;
      const o = D(day), mid = dayMs_(day);
      Object.assign(o, { sleep: Math.round(main.asleep), awake: Math.round(main.awake), bed: Math.round((main.start - mid) / MIN), wake: Math.round((main.end - mid) / MIN) });
      if (main.stages) Object.assign(o, { deep: Math.round(main.deep), rem: Math.round(main.rem), core: Math.round(main.light) });
      const nap = kept.filter(x => x !== main).reduce((a, x) => a + x.asleep, 0); if (nap >= 15) o.nap = Math.round(nap);
      sleepWin[day] = [main.start, main.end];
    }
  });

  // 3. Heart rate, minute by minute (from noon the day before, so the first night's sleep is covered).
  const hr = new Map();
  safe('heart-rate', () => {
    const pts = list_('heart-rate', `heart_rate.sample_time.civil_time >= "${addDays_(from, -1)}T12:00:00" AND heart_rate.sample_time.civil_time < "${toExcl}"`, 10000);
    counts['heart-rate'] = pts.length;
    pts.forEach(p => { const h = p.heartRate; if (!h || !h.sampleTime) return; const t = local_(h.sampleTime.physicalTime, h.sampleTime.utcOffset, h.sampleTime.civilTime), b = num_(h.beatsPerMinute); if (t != null && b) hr.set(Math.floor(t / MIN) * MIN, b); });
  });
  if (hr.size) {
    // Each sample stands for the minutes until the next one (max 5), in 5-bpm bins from 80 bpm: same as the Takeout import.
    const ks = [...hr.keys()].sort((a, b) => a - b);
    for (let i = 0; i < ks.length; i++) {
      const t = ks[i], k = dkey_(t); if (!inRange(k)) continue;
      const gap = i + 1 < ks.length ? Math.min(5, (ks[i + 1] - t) / MIN) : 1, o = A(k), bpm = hr.get(t);
      o.hrMin = (o.hrMin || 0) + gap; if (bpm < 80) continue;
      (o.hrb = o.hrb || Array(25).fill(0))[Math.min(24, Math.floor((bpm - 80) / 5))] += gap;
    }
    for (const o of [...Object.values(days), soFar]) { if (o.hrMin) o.hrMin = Math.round(o.hrMin); if (o.hrb) o.hrb = o.hrb.map(Math.round); }
    // Sleeping heart rate: average, and the lowest 30-minute-ish rolling average, inside the main sleep.
    for (const k in sleepWin) {
      const [s, e] = sleepWin[k], v = [];
      for (let t = Math.ceil(s / MIN) * MIN; t <= e; t += MIN) { const b = hr.get(t); if (b) v.push(b); }
      if (v.length < 20) continue;
      const o = D(k); o.shr = round_(v.reduce((a, b) => a + b, 0) / v.length, 1);
      const w = Math.max(3, Math.floor(v.length / 12)); let lo = Infinity, sm = 0;
      for (let i = 0; i < v.length; i++) { sm += v[i]; if (i >= w) sm -= v[i - w]; if (i >= w - 1) lo = Math.min(lo, sm / w); }
      o.lhr = round_(lo, 1);
    }
  }

  // 4. Workouts, with heart-rate zones worked out from the minute-by-minute heart rate.
  safe('exercise', () => {
    const pts = list_('exercise', range('exercise.interval.civil_start_time'), 25); counts.exercise = pts.length;
    const mx = 208 - 0.7 * ageOn_(CONFIG.DOB, today), STR = /weight|strength|lift|circuit|crossfit|core|bootcamp|functional/i;
    const ex = pts.map(p => p.exercise).filter(Boolean).map(e => {
      const iv = e.interval || {}, t0 = local_(iv.startTime, iv.startUtcOffset, iv.civilStartTime), t1 = local_(iv.endTime, iv.endUtcOffset, iv.civilEndTime);
      return { e, t0, t1 };
    }).filter(x => x.t0 != null).sort((a, b) => a.t0 - b.t0);
    ex.forEach(({ e, t0, t1 }) => {
      const k = dkey_(t0); if (!inRange(k)) return;
      let min = (dur_(e.activeDuration) || 0) / 60; if (!min && t1 != null) min = (t1 - t0) / MIN;
      if (!(min > 0 && min < 600)) return;
      const end = t1 != null ? t1 : t0 + min * MIN, m = e.metricsSummary || {}, x = {};
      const sd = new Date(t0); x.s = pad_(sd.getUTCHours()) + ':' + pad_(sd.getUTCMinutes());
      const z = [0, 0, 0, 0, 0]; let n = 0, sum = 0, pk = 0;
      for (let t = Math.ceil(t0 / MIN) * MIN; t <= end; t += MIN) { const b = hr.get(t); if (!b) continue; n++; sum += b; pk = Math.max(pk, b); const pct = b / mx; if (pct >= 0.5) z[Math.min(4, Math.floor((pct - 0.5) / 0.1))]++; }
      let avgHr = num_(m.averageHeartRateBeatsPerMinute);
      if (n >= Math.min(10, min * 0.5)) { x.z = z; x.n = n; if (!avgHr) avgHr = sum / n; x.pk = pk; }
      if (avgHr) x.hr = Math.round(avgHr);
      const mm = num_(m.distanceMillimeters); if (mm) x.km = round_(mm / 1e6, 2);
      const st = num_(m.steps); if (st) x.st = Math.round(st);
      const kc = num_(m.caloriesKcal); if (kc) x.kc = Math.round(kc);
      const name = String(e.displayName || pretty_(e.exerciseType) || 'Workout');
      const o = D(k); (o.wk = o.wk || []).push([name, Math.round(min), x]);
      if (STR.test(name) || STR.test(e.exerciseType || '')) o.str = (o.str || 0) + Math.round(min);
      if (kc) o.wkKcal = Math.round((o.wkKcal || 0) + kc);
    });
  });

  // 5. Daily totals (today's so far go into soFar).
  const actEnd = toExcl;
  safe('steps', () => { const r = rollup_('steps', from, actEnd); counts.steps = r.length;
    r.forEach(p => { const k = dateKey_(p.civilStartTime && p.civilStartTime.date), v = p.steps && num_(p.steps.countSum); if (inRange(k) && v != null) A(k).steps = Math.round(v); }); });
  safe('total-calories', () => { const r = rollup_('total-calories', from, actEnd); counts['total-calories'] = r.length;
    r.forEach(p => { const k = dateKey_(p.civilStartTime && p.civilStartTime.date), v = p.totalCalories && num_(p.totalCalories.kcalSum); if (inRange(k) && v) A(k).kcalTotal = Math.round(v); }); });
  safe('active-zone-minutes', () => { const r = rollup_('active-zone-minutes', from, actEnd); counts['active-zone-minutes'] = r.length;
    r.forEach(p => { const k = dateKey_(p.civilStartTime && p.civilStartTime.date), a = p.activeZoneMinutes; if (!inRange(k) || !a) return;
      const v = (num_(a.sumInFatBurnHeartZone) || 0) + (num_(a.sumInCardioHeartZone) || 0) + (num_(a.sumInPeakHeartZone) || 0); if (v > 0) A(k).azm = Math.round(v); }); });

  // 6. Weigh-ins and body fat.
  [['weight', 'weight', p => num_(p.weightGrams) / 1000, 'weight'], ['body-fat', 'body_fat', p => num_(p.percentage), 'fat']].forEach(([type, field, get, out]) => safe(type, () => {
    const pts = list_(type, range(field + '.sample_time.civil_time'), 1000); counts[type] = pts.length;
    let last = null;
    pts.forEach(p => { const v = p[type === 'weight' ? 'weight' : 'bodyFat']; if (!v || !v.sampleTime) return;
      const t = local_(v.sampleTime.physicalTime, v.sampleTime.utcOffset, v.sampleTime.civilTime), x = get(v); if (t == null || !(x > 0)) return;
      const k = dkey_(t); if (!inRange(k)) return; D(k)[out] = round_(x, 1); if (!last || t > last.t) last = { t, d: k, v: round_(x, 1) }; });
    if (last) me['last_' + out] = { d: last.d, v: last.v };
  }));

  for (const k in days) if (!Object.keys(days[k]).length) delete days[k];
  return { days, soFar, me, counts, errors };
}

/* ---------------- Google Health API ---------------- */

function call_(method, path, params, body) {
  let url = API + path;
  if (params) url += '?' + Object.keys(params).filter(k => params[k] != null).map(k => k + '=' + encodeURIComponent(params[k])).join('&');
  const opt = { method, headers: { Authorization: 'Bearer ' + token_() }, muteHttpExceptions: true };
  if (body) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(body); }
  let last = '', renewed = false;
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = UrlFetchApp.fetch(url, opt), code = r.getResponseCode();
    if (code === 200) return JSON.parse(r.getContentText() || '{}');
    last = code + ' ' + apiError_(r.getContentText());
    if (code === 401 && !renewed) { renewed = true; CacheService.getScriptCache().remove('HEALTH_AT'); opt.headers.Authorization = 'Bearer ' + token_(); continue; }
    if (code === 429 || code >= 500) { Utilities.sleep(1500 * Math.pow(2, attempt)); continue; }
    break;
  }
  throw new Error(method.toUpperCase() + ' ' + path + ' failed with ' + last);
}

// A short, plain error text (no JSON, quotes or line breaks) so the saved file stays easy to read.
function apiError_(text) {
  let m = '';
  try { const e = JSON.parse(text).error || {}; m = [e.status, e.message].filter(Boolean).join(': '); } catch (x) {}
  return (m || String(text)).replace(/[\s"\\]+/g, ' ').trim().slice(0, 200);
}

/* ---------------- Google Health sign-in ---------------- */

function client_() {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(CONFIG.DOB)) throw new Error('Put your date of birth into DOB at the top first, as YYYY-MM-DD.');
  if (!/\.apps\.googleusercontent\.com$/.test(CONFIG.CLIENT_ID) || /PASTE/.test(CONFIG.CLIENT_SECRET))
    throw new Error('Paste your OAuth client ID and client secret into CLIENT_ID and CLIENT_SECRET at the top first.');
}

function redirectUri_() { return 'https://script.google.com/macros/d/' + ScriptApp.getScriptId() + '/usercallback'; }

function token_() {
  const cache = CacheService.getScriptCache(), cached = cache.get('HEALTH_AT');
  if (cached) return cached;
  client_();
  const rt = PropertiesService.getScriptProperties().getProperty('HEALTH_REFRESH');
  if (!rt) throw new Error('Not signed in to Google Health yet: run authorize() and open the link it logs.');
  const r = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', { method: 'post', muteHttpExceptions: true, payload: {
    refresh_token: rt, client_id: CONFIG.CLIENT_ID, client_secret: CONFIG.CLIENT_SECRET, grant_type: 'refresh_token' } });
  const j = JSON.parse(r.getContentText() || '{}');
  if (!j.access_token) {
    if (j.error === 'invalid_grant') throw new Error('Google Health sign-in expired (Testing mode does this every 7 days): run authorize() again and open the link.');
    throw new Error('Google Health sign-in failed: ' + r.getResponseCode() + ' ' + (j.error || '') + ' ' + (j.error_description || ''));
  }
  cache.put('HEALTH_AT', j.access_token, Math.max(60, Math.min(3000, (j.expires_in || 3600) - 300)));
  return j.access_token;
}

function query_(o) { return Object.keys(o).map(k => k + '=' + encodeURIComponent(o[k])).join('&'); }

function list_(type, filter, pageSize) {
  const out = []; let token = null, pages = 0;
  do {
    const r = call_('get', type + '/dataPoints', { filter, pageSize, pageToken: token });
    (r.dataPoints || []).forEach(p => out.push(p));
    token = r.nextPageToken || null;
  } while (token && ++pages < 300);
  return out;
}

// Daily totals by calendar day in your time zone; 14 days per request (the limit for calories).
function rollup_(type, from, toExcl) {
  const out = [];
  for (let s = from; s < toExcl;) {
    const e = addDays_(s, 14) < toExcl ? addDays_(s, 14) : toExcl;
    let token = null;
    do {
      const body = { range: { start: { date: dateObj_(s) }, end: { date: dateObj_(e) } }, windowSizeDays: 1 };
      if (token) body.pageToken = token;
      const r = call_('post', type + '/dataPoints:dailyRollUp', null, body);
      (r.rollupDataPoints || []).forEach(p => out.push(p));
      token = r.nextPageToken || null;
    } while (token);
    s = e;
  }
  return out;
}

/* ---------------- storage inside this script ---------------- */

// Script properties hold up to 9 KB per value, so the summary is kept in 4,000-character pieces.
function store_(text) {
  const p = PropertiesService.getScriptProperties(), old = +(p.getProperty('N') || 0), n = Math.ceil(text.length / 4000), o = { N: String(n) };
  for (let i = 0; i < n; i++) o['C' + i] = text.slice(i * 4000, (i + 1) * 4000);
  p.setProperties(o);
  for (let i = n; i < old; i++) p.deleteProperty('C' + i);
}
function load_() {
  const p = PropertiesService.getScriptProperties(), n = +(p.getProperty('N') || 0);
  let s = ''; for (let i = 0; i < n; i++) s += p.getProperty('C' + i) || '';
  return s;
}
function key_() {
  const p = PropertiesService.getScriptProperties();
  let k = p.getProperty('KEY');
  if (!k) { k = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''); p.setProperty('KEY', k); }
  return k;
}

/* ---------------- dates ---------------- */

const pad_ = n => String(n).padStart(2, '0');
const num_ = v => { if (v == null || v === '') return null; const x = parseFloat(v); return isFinite(x) ? x : null; };
const round_ = (x, d) => Math.round(x * Math.pow(10, d)) / Math.pow(10, d);
function todayKey_() { return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'); }
function dkey_(ms) { const d = new Date(ms); return d.getUTCFullYear() + '-' + pad_(d.getUTCMonth() + 1) + '-' + pad_(d.getUTCDate()); }
function dayMs_(k) { return Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10)); }
function addDays_(k, n) { return dkey_(dayMs_(k) + n * DAY); }
function dateObj_(k) { return { year: +k.slice(0, 4), month: +k.slice(5, 7), day: +k.slice(8, 10) }; }
function dateKey_(d) { return d && d.year ? d.year + '-' + pad_(d.month) + '-' + pad_(d.day) : null; }
function dur_(s) { if (s == null) return null; const m = /^(-?[\d.]+)s$/.exec(String(s)); return m ? +m[1] : num_(s); }
function ageOn_(dob, k) { const a = +k.slice(0, 4) - +dob.slice(0, 4); return k.slice(5) < dob.slice(5, 10) ? a - 1 : a; }
function pretty_(t) { return t ? String(t).toLowerCase().replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()) : ''; }
// Local clock time as "naive" ms (the clock on your wrist, wherever you were): Google's civil time when given,
// otherwise the UTC time plus its offset.
function local_(physical, offset, civil) {
  if (civil && civil.date) { const t = civil.time || {}; return Date.UTC(civil.date.year, civil.date.month - 1, civil.date.day, t.hours || 0, t.minutes || 0, t.seconds || 0); }
  if (!physical) return null;
  const ms = Date.parse(physical); if (!isFinite(ms)) return null;
  return ms + (dur_(offset) || 0) * 1000;
}
