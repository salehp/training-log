/* ============================================================
   Insights engine — pure functions over the session log.
   Everything here is derived; nothing is stored, so history
   edits and imports automatically recompute all insights.
   ============================================================ */

/* Epley estimated 1RM — the standard app formula, reliable for
   1-10 reps, unusable much past 12. */
export function e1rm(w, r) {
  w = +w; r = +r;
  if (!w || !r || r < 1 || r > 12) return null;
  if (r === 1) return w;
  return w * (1 + r / 30);
}

const doneSets = (entry) => entry.sets.filter((s) => s.done);

/* best e1RM within one logged exercise entry */
export function bestE1rm(entry) {
  let best = null;
  for (const s of doneSets(entry)) {
    const v = e1rm(s.w, s.r);
    if (v && (!best || v > best.v)) best = { v, w: +s.w, r: +s.r };
  }
  return best;
}

/* time series of best e1RM per session for one exercise id:
   [{date, v, w, r}] oldest → newest */
export function e1rmSeries(sessions, exId, entryFilter) {
  const out = [];
  for (const s of sessions) {
    const entry = s.exercises.find((x) => x.id === exId);
    if (!entry || (entryFilter && !entryFilter(entry))) continue;
    const best = bestE1rm(entry);
    if (best) out.push({ date: s.date, v: best.v, w: best.w, r: best.r });
  }
  return out;
}

/* heaviest weight ever moved for reps on an exercise (actual, not estimated) */
export function bestWeight(sessions, exId) {
  let best = null;
  for (const s of sessions) {
    const entry = s.exercises.find((x) => x.id === exId);
    if (!entry) continue;
    for (const set of doneSets(entry))
      if (+set.w > 0 && +set.r > 0 && (!best || +set.w > best.w))
        best = { w: +set.w, r: +set.r, date: s.date };
  }
  return best;
}

/* ---------- PR detection at the moment a set is logged ----------
   Compares a just-logged set against all history for the exercise.
   Returns null or {kind, label} — kinds ranked: weight > e1rm > reps.
   bodyweightMode (dips/pull-ups): weight-0 sets count, rep PRs are
   per added load, and e1RM is skipped (meaningless on added load). */
export function checkPR(sessions, exId, w, r, bodyweightMode = false, variant = null, legacyMatches = true) {
  w = +w || 0; r = +r;
  if (!r || (!bodyweightMode && !w)) return null;
  let maxW = -1, maxE = 0, maxRepsAtW = 0, any = false;
  for (const s of sessions) {
    const entry = s.exercises.find((x) => x.id === exId);
    if (!entry) continue;
    // a PR only counts against the same movement's history; entries
    // logged before variant tracking belong to the base equipment kind
    if (entry.variant === undefined ? !legacyMatches
      : (entry.variant || null) !== (variant || null)) continue;
    for (const set of doneSets(entry)) {
      const sw = +set.w || 0;
      if (!(+set.r > 0) || (!bodyweightMode && !(sw > 0))) continue;
      any = true;
      if (sw > maxW) maxW = sw;
      if (!bodyweightMode) {
        const e = e1rm(sw, set.r);
        if (e && e > maxE) maxE = e;
      }
      if (sw === w && +set.r > maxRepsAtW) maxRepsAtW = +set.r;
    }
  }
  if (!any) return null; // first session: everything is a "PR", celebrate nothing
  if (w > maxW)
    return { kind: "weight", label: bodyweightMode ? `+${w}kg added — heaviest ever` : `${w}kg — heaviest ever` };
  if (!bodyweightMode) {
    const e = e1rm(w, r);
    if (e && maxE && e > maxE) return { kind: "e1rm", label: `Strength PR — est. 1RM ${Math.round(e)}kg` };
  }
  if (maxRepsAtW && r > maxRepsAtW)
    return { kind: "reps", label: `Rep PR — ${r} at ${w === 0 ? "bodyweight" : w + "kg"}` };
  return null;
}

/* ---------- trend over a window ----------
   Change in best e1RM between the first and last third of the
   window (noise-resistant vs point-to-point). Returns null if
   fewer than 3 data points in window. */
export function trend(series, days = 42, today = new Date()) {
  const cutoff = new Date(today.getTime() - days * 86400000).toISOString().slice(0, 10);
  const win = series.filter((p) => p.date >= cutoff);
  if (win.length < 3) return null;
  const third = Math.max(1, Math.floor(win.length / 3));
  const head = win.slice(0, third), tail = win.slice(-third);
  const avg = (a) => a.reduce((n, p) => n + p.v, 0) / a.length;
  const from = avg(head), to = avg(tail);
  const span = (new Date(win[win.length - 1].date) - new Date(win[0].date)) / 86400000 || 1;
  return {
    from, to,
    deltaKg: to - from,
    pctPerWeek: ((to - from) / from) * (7 / span) * 100,
    kgPerWeek: (to - from) * (7 / span),
    points: win.length,
  };
}

/* latest logged value from a {d, v} measurement log */
export const latestOf = (log) => (log && log.length ? log[log.length - 1].v : null);

/* ============================================================
   Training-science layer. Numbers sourced from strengthlevel.com
   percentile standards (~25M lifts), Helms/Morgan progression
   framework, Nuckols (SBS), Nippard & RP deload guidance, and the
   Coleman/Schoenfeld 2024 deload RCT. See research notes in repo.
   ============================================================ */

/* male bodyweight-ratio 1RM standards (strengthlevel.com, kg) */
export const STANDARDS = {
  back_squat: { name: "Squat",    levels: [0.75, 1.0, 1.25, 1.75, 2.25, 2.75] },
  bench:      { name: "Bench",    levels: [0.5, 0.75, 1.0, 1.25, 1.5, 2.0] },
  deadlift:   { name: "Deadlift", levels: [1.0, 1.25, 1.5, 2.0, 2.5, 3.25] },
  ohp:        { name: "Press",    levels: [0.35, 0.45, 0.55, 0.8, 1.05, 1.35] },
};
export const LEVEL_NAMES = ["Beginner", "Beginner+", "Novice", "Intermediate", "Advanced", "Elite"];

/* where does e1RM sit on the standards ladder for this bodyweight */
export function standardFor(exId, e1, bw) {
  const std = STANDARDS[exId];
  if (!std || !e1 || !bw) return null;
  const ratio = e1 / bw;
  let idx = -1;
  std.levels.forEach((m, i) => { if (ratio >= m) idx = i; });
  const next = idx + 1 < std.levels.length
    ? { name: LEVEL_NAMES[idx + 1], kg: std.levels[idx + 1] * bw } : null;
  const base = idx >= 0 ? std.levels[idx] * bw : 0;
  const prog = next ? Math.min(1, Math.max(0, (e1 - base) / (next.kg - base))) : 1;
  return { level: idx >= 0 ? LEVEL_NAMES[idx] : null, idx, ratio, next, prog };
}

/* local history helpers (self-contained on purpose) */
const entriesFor = (sessions, exId, filter) => {
  const out = [];
  for (const s of sessions) {
    const e = s.exercises.find((x) => x.id === exId);
    if (e && e.sets.some((x) => x.done) && (!filter || filter(e))) out.push({ date: s.date, e });
  }
  return out;
};
const minReps = (e) => { const d = doneSets(e); return d.length ? Math.min(...d.map((x) => +x.r || 0)) : 0; };
const minLoad = (e) => { const d = doneSets(e); return d.length ? Math.min(...d.map((x) => +x.w || 0)) : 0; };

/* consecutive sessions without a load or rep improvement (the same
   rule the progression engine deloads on at 3) */
export function stallCount(sessions, exId, filter) {
  const h = entriesFor(sessions, exId, filter);
  let stalls = 0;
  for (let i = h.length - 1; i > 0; i--) {
    const c = h[i].e, p = h[i - 1].e;
    if (minLoad(c) > minLoad(p) || (minLoad(c) === minLoad(p) && minReps(c) > minReps(p))) break;
    stalls++;
  }
  return stalls;
}

/* Systemic fatigue check (RP's MRV criterion, Bell 2024 practice):
   a single stalled lift is programming; simultaneous regression on
   2+ different lifts is fatigue → suggest pulling the deload forward.
   Regression = latest session strictly worse (same-or-lower load AND
   fewer min reps) than the one before. */
export function fatigueCheck(sessions, exIds) {
  const names = [];
  for (const exId of exIds) {
    const h = entriesFor(sessions, exId);
    if (h.length < 2) continue;
    const c = h[h.length - 1].e, p = h[h.length - 2].e;
    if (minLoad(c) <= minLoad(p) && minReps(c) < minReps(p)) names.push(exId);
  }
  return { flagged: names.length >= 2, ids: names };
}

/* verdict per lift: is this moving at a believable pace?
   Anchors (Helms/Morgan, Nuckols): novice = load moves near-weekly;
   early intermediate ≈ +2.5kg/mo upper, +2.5-5kg/mo lower; everyone's
   curve flattens hard inside the first 1-2 years (Steele model). */
const LOWER_BODY = ["back_squat", "deadlift", "front_squat", "bb_rdl"];
export function liftVerdict(sessions, exId, today = new Date(), entryFilter) {
  const series = e1rmSeries(sessions, exId, entryFilter);
  if (series.length < 3) return { code: "new", text: "Logging — trend appears after 3 sessions" };
  const t = trend(series, 42, today);
  if (!t) return { code: "new", text: "Not enough recent sessions for a trend" };
  const lower = LOWER_BODY.includes(exId);
  const on = lower ? 0.55 : 0.3;   // kg/week ≈ solid intermediate pace
  const fast = lower ? 1.2 : 0.7;  // ≈ novice-speed gains
  const stalls = stallCount(sessions, exId, entryFilter);
  if (stalls >= 3)
    return { code: "stall", text: `Stalled ${stalls} sessions — the plan resets it 10% next time to rebuild momentum`, t };
  if (stalls >= 2)
    return { code: "stall", text: `Flat ${stalls} sessions — one more and the plan drops it 10% to rebuild. Normal, not failure`, t };
  if (t.kgPerWeek >= fast)
    return { code: "fast", text: `+${t.deltaKg.toFixed(1)}kg est. 1RM in ${t.points} sessions — novice-speed gains, ride them`, t };
  if (t.kgPerWeek >= on)
    return { code: "up", text: `+${t.deltaKg.toFixed(1)}kg est. 1RM — right on expected pace`, t };
  if (t.kgPerWeek <= -on)
    return { code: "down", text: `Est. 1RM slipping — if another lift is too, deload; if just this one, it resets 10% after 3 flat sessions`, t };
  return { code: "flat", text: "Holding steady — slower gains are the norm after the first months (add reps, the weight follows)", t };
}

/* ---------- milestones ----------
   Plate math the whole gym understands + bodyweight-ratio flags.
   Achieved = first date a real top set met the mark (actual weight,
   not estimated). */
const PLATE_MARKS = [60, 100, 140, 180, 220];
const RATIO_MARKS = { bench: 1.0, back_squat: 1.5, deadlift: 2.0, ohp: 0.75 };
const PLATE_LABEL = { 60: "1 plate a side", 100: "2 plates", 140: "3 plates", 180: "4 plates", 220: "5 plates" };

export function milestonesFor(sessions, bw, entryFilter) {
  const done = [], next = [];
  for (const exId of Object.keys(STANDARDS)) {
    const name = STANDARDS[exId].name;
    const hist = entriesFor(sessions, exId, entryFilter);
    if (!hist.length) continue;
    let top = 0;
    const firstAt = (kg) => {
      for (const { date, e } of hist)
        for (const s of doneSets(e))
          if (+s.w >= kg && +s.r > 0) return date;
      return null;
    };
    for (const { e } of hist)
      for (const s of doneSets(e)) if (+s.w > top && +s.r > 0) top = +s.w;

    const marks = PLATE_MARKS.map((kg) => ({ kg, label: `${kg}kg ${name.toLowerCase()} — ${PLATE_LABEL[kg]}` }));
    if (bw && RATIO_MARKS[exId]) {
      const kg = Math.round(RATIO_MARKS[exId] * bw / 2.5) * 2.5;
      marks.push({ kg, label: `${RATIO_MARKS[exId]}× bodyweight ${name.toLowerCase()} (${kg}kg)` });
    }
    marks.sort((a, b) => a.kg - b.kg);
    for (const m of marks) {
      const at = firstAt(m.kg);
      if (at) done.push({ ...m, exId, name, date: at });
      else { next.push({ ...m, exId, name, top, toGo: m.kg - top }); break; }
    }
  }
  done.sort((a, b) => (a.date < b.date ? 1 : -1));
  next.sort((a, b) => a.toGo - b.toGo);
  return { done, next };
}
