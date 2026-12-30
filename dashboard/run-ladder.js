/* ========== Adaptive run-walk ==========
   Run-walk sessions follow your own Fitbit runs, not the calendar. Each run is scored against what was set for that day:
   finished (90 %+ of the time) with heart rate under control → the next run steps up one level;
   most of it, or heart rate high → repeat; under 60 % of the time → one level back.
   Two solid repeats in a row also step up. 11+ days without a run → one level back (22+ → two).
   At most 2 levels ahead of the calendar plan. Once you can run 25 min non-stop, the weekly plan takes over. */
const LADDER = [[1,1.5,10],[1.5,1.5,9],[2,1,8],[3,1,6],[4,1,5],[5,1,4],[6,1,4],[8,1,3],[10,1,3],[15,0,1],[20,0,1],[25,0,1]];
const LAD_TOP = LADDER.length - 1;
const STEP_LAD = [0,0,2,3,3,5,7,10,11,11,11,11,11];
const ladTxt = (i, x = 0) => { const [r,w,n] = LADDER[i]; return w ? `Run ${r} / walk ${w} × ${n + x}` : `${r + x*5} min non-stop, very easy`; };
const ladMin = (i, x = 0) => { const [r,w,n] = LADDER[i]; return w ? Math.round((r + w) * (n + x)) : r + x*5; };
const ladCap = k => { const p = PLAN.find(q => k >= q.ws && k <= add(q.ws,6)); if (!p) return k < PLAN_START ? 3 : LAD_TOP; const e = effSteps().find(q => q.n === p.n); return Math.min(LAD_TOP, STEP_LAD[e.eff] + 2); };
const daysBetween = (a, b) => Math.round((ms(b) - ms(a)) / DAY);
function gapBack(lvl, last, k){ if (!last) return {lvl, gap:0}; const g = daysBetween(last, k); return {lvl: Math.max(0, lvl - (g >= 22 ? 2 : g >= 11 ? 1 : 0)), gap:g}; }
let _RH = null, _RHkey = "";
function runHistory(){
  const days = Object.keys(S.days).filter(k => k >= "2026-11-24").sort().map(k => [k, fitOf(k).filter(w => w.c === "run")]).filter(d => d[1].length);
  const key = DATA_END() + "|" + JSON.stringify(days.map(d => [d[0], d[1].map(w => w.min)]));
  if (_RH && _RHkey === key) return _RH;
  const Z = hrZones(), ev = []; let lvl = 0, last = null, reps = 0;
  for (const [k, runs] of days) {
    const w = runs.reduce((a,b) => b.min > a.min ? b : a), g = gapBack(lvl, last, k);
    lvl = Math.min(g.lvl, ladCap(k));
    const plan = ladMin(lvl), r = w.min / plan, x = w.x || {}, es = easyShare(x), pk = x.pk || null;
    const high = (es != null && es < 0.6) || (pk != null && pk >= 0.88 * Z.mx) || (es == null && x.hr != null && x.hr > 0.8 * Z.mx);
    let step, v;
    if (r < 0.6) { step = -1; v = lvl ? "Cut short, so one level back." : "Cut short, so repeat this level."; reps = 0; }
    else if (r >= 0.9 && !high) { step = 1; v = "Finished with heart rate under control, so one level up."; reps = 0; }
    else { reps++; if (reps >= 2 && r >= 0.8 && !high) { step = 1; v = "Second solid run at this level, so one level up."; reps = 0; } else { step = 0; v = high ? "Heart rate ran high, so repeat this level." : "Most of it done, so repeat this level."; } }
    const next = Math.max(0, Math.min(LAD_TOP, lvl + step));
    ev.push({k, w, lvl, plan, r, es, pk, step, v, next}); lvl = next; last = k;
  }
  _RHkey = key; _RH = ev; return ev;
}
/* What the next run on day k should be, and why. */
function runAdvice(k){
  const ev = runHistory().filter(e => e.k < k), e = ev[ev.length - 1];
  if (!e) return {lvl:0, why:"No run recorded yet. Start here: each Fitbit run sets the next one."};
  const g = gapBack(e.next, e.k, k), lvl = Math.min(g.lvl, ladCap(k)), x = e.w.x || {};
  let why = `Last run ${WD[dow(e.k)].slice(0,3)} ${lab(e.k)}: ${e.w.min} of ${e.plan} min${e.es != null ? `, ${Math.round(e.es*100)} % easy` : ""}${x.pk ? `, peak ${x.pk} bpm` : ""}. ${e.v}`;
  if (g.lvl < e.next) why += ` ${g.gap} days since then, so ${e.next - g.lvl === 2 ? "two levels" : "one level"} back.`;
  if (lvl < g.lvl) why += " Held at the plan's pace for this week.";
  return {lvl, why, ev:e};
}
/* The week's run sessions, rewritten from your runs while you're still building to 25 min non-stop. */
function adaptSt(k, st, e){
  if (k > add(DATA_END(), 7) && k > add(TODAY, 7)) return st;
  const A = runAdvice(k), l = A.lvl;
  if (e.eff >= 8 && l >= LAD_TOP) return st;
  const long = st.dl ? 0 : 2;
  return {...st, tue:[ladTxt(l), ladMin(l) + 5], thu:[ladTxt(l), ladMin(l) + 5], sat:[ladTxt(l, long), ladMin(l, long) + 5], hard:0, ms: st.ms === "Test" || st.ms === "5 km" ? null : st.ms, lad:l};
}
function raHtml(A){
  const Z = hrZones();
  return `<div class="adj" style="border-color:var(--c-run)"><b>Run-walk level ${A.lvl + 1} of ${LADDER.length}: ${esc(ladTxt(A.lvl))}</b><span>${esc(A.why)}</span>${A.lvl < LAD_TOP ? `<span class="sub">Next: ${esc(ladTxt(A.lvl + 1))}. Finish 90 % of today's time, mostly under ${esc(Z.z3.split("–")[0])} bpm, and you move up.</span>` : ""}</div>`;
}

