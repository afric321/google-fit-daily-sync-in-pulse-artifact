/**
 * Pulse Weekly · Script B: Drive writer
 *
 * Every hour, collects the latest Fitbit summary from Script A (the Google Health reader) and saves it as
 * "Pulse Weekly health sync.json" in your Google Drive, where Pulse Weekly reads it when you open the dashboard.
 * (Google won't let one script hold Google Health and Drive permissions together, so this part is separate.)
 *
 * Before running: paste Script A's Web app URL and secret key into CONFIG below.
 * Run once:  setup()     authorises, saves the file once, and turns on the hourly schedule.
 * Debugging: pullNow()   collects and saves once, and logs what happened.
 *            stop()      turns the schedule off.
 *
 * This script can only see and change the one Drive file it creates.
 */
const CONFIG = {
  READER_URL: 'PASTE-SCRIPT-A-WEB-APP-URL-HERE',   // ends in /exec
  KEY: 'PASTE-SCRIPT-A-SECRET-KEY-HERE',
  FILE_NAME: 'Pulse Weekly health sync.json',
};

function setup() {
  stop();
  const s = pull_();
  ScriptApp.newTrigger('scheduledPull').timeBased().everyHours(1).create();
  Logger.log('Schedule on: every hour.\n%s', s);
}

function scheduledPull() { pull_(); }

function pullNow() { Logger.log(pull_()); }

function stop() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'scheduledPull').forEach(t => ScriptApp.deleteTrigger(t));
}

function pull_() {
  if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(CONFIG.READER_URL)) throw new Error('Paste Script A\'s Web app URL (ending in /exec) into READER_URL at the top first.');
  if (!/^[0-9a-f]{64}$/.test(CONFIG.KEY)) throw new Error('Paste Script A\'s secret key (64 letters and digits, from its log) into KEY at the top first.');
  const r = UrlFetchApp.fetch(CONFIG.READER_URL + '?key=' + encodeURIComponent(CONFIG.KEY), { muteHttpExceptions: true, followRedirects: true });
  const text = r.getContentText();
  let obj;
  try { obj = JSON.parse(text); } catch (e) {
    throw new Error('Script A answered with something that isn\'t data (HTTP ' + r.getResponseCode() + '). Check that it is deployed as a Web app with access "Anyone". Start of answer: ' + text.slice(0, 200));
  }
  if (obj.error === 'forbidden') throw new Error('Script A refused the key. Run showKey in Script A and paste the key into KEY here.');
  if (obj.error) throw new Error('Script A says: ' + obj.error);
  if (obj.schema !== 'pulse-health-sync/1') throw new Error('Script A\'s answer isn\'t a Pulse Weekly summary.');
  const id = save_(obj);
  const ks = Object.keys(obj.days || {}).sort();
  return `Saved ${ks.length} days (${ks[0] || '–'} to ${ks[ks.length - 1] || '–'}, read by Script A at ${obj.generatedAt}) to Drive file ${id}.`;
}

/* ---------------- Google Drive ---------------- */

// Keeps one file, updated in place. Its id is remembered in the script's properties.
function save_(obj) {
  const props = PropertiesService.getScriptProperties(), auth = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() };
  const body = JSON.stringify(obj);
  let id = props.getProperty('FILE_ID');
  if (id) {
    const r = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files/' + id + '?uploadType=media',
      { method: 'patch', contentType: 'text/plain; charset=UTF-8', payload: body, headers: auth, muteHttpExceptions: true });
    if (r.getResponseCode() === 200) return id;
    if (r.getResponseCode() !== 404) throw new Error('Saving to Drive failed: ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 300));
  }
  const b = 'pulse' + Date.now(), meta = { name: CONFIG.FILE_NAME, mimeType: 'text/plain', description: 'Daily health numbers for Pulse Weekly, written by the Pulse Weekly Script B (Drive writer) from Script A (Google Health reader). Plain JSON text.' };
  const payload = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${body}\r\n--${b}--`;
  const r = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
    { method: 'post', contentType: 'multipart/related; boundary=' + b, payload, headers: auth, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('Creating the Drive file failed: ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 300));
  id = JSON.parse(r.getContentText()).id; props.setProperty('FILE_ID', id);
  return id;
}

