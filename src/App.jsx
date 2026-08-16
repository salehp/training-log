import { useState, useEffect, useCallback } from "react";
import { dbGet, dbSet, lsGet, lsSet, requestPersistence } from "./db.js";

/* ============================================================
   v6 — standalone PWA build.
   Program and progression engine unchanged from v5.
   New in v6:
   · IndexedDB + localStorage persistence (replaces the artifact
     window.storage that never existed — the v5 data-loss bug)
   · Active session persisted continuously; survives reload,
     app-switch, lock, and full app kill (resume on relaunch)
   · Rest + interval timers keyed to absolute timestamps, so
     they stay correct through backgrounding; catch-up on return
   · Screen wake lock during sessions
   · General day-start warm-up routine (A/B/C days)
   · Backfill: log a past session with its real date
   · JSON export / import backup
   ============================================================ */

const BAR = 20;
const PLATES = [20, 15, 10, 5, 2.5, 1.25];

const ROLES = {
  accumulate: {
    primary:   { lo: 6,  hi: 10, rir: "2-3 left in tank" },
    secondary: { lo: 8,  hi: 12, rir: "1-2 left in tank" },
    accessory: { lo: 12, hi: 15, rir: "0-1 left in tank" },
    power:     { lo: 3,  hi: 5,  rir: "fast — stay fresh" },
    core:      { lo: 10, hi: 15, rir: "1-2 left in tank" },
  },
  intensify: {
    primary:   { lo: 3,  hi: 6,  rir: "2-3 left in tank" },
    secondary: { lo: 6,  hi: 10, rir: "1-2 left in tank" },
    accessory: { lo: 10, hi: 12, rir: "0-1 left in tank" },
    power:     { lo: 3,  hi: 5,  rir: "fast — stay fresh" },
    core:      { lo: 10, hi: 15, rir: "1-2 left in tank" },
  },
};

const DAYS = {
  A: {
    name: "Squat + Horizontal", short: "Squat day",
    exercises: [
      { id: "back_squat", name: "Back Squat", kind: "bar", role: "primary", sets: 3,
        start: 50, inc: 5, min: BAR, note: "Brace before you unrack. Depth before load.",
        alts: ["Front Squat", "Safety Bar Squat", "Goblet Squat", "Smith Squat", "Leg Press"] },
      { id: "bench", name: "Bench Press", kind: "bar", role: "primary", sets: 3,
        start: 45, inc: 2.5, min: BAR, note: "Shoulder blades pinned. Touch, pause, drive.",
        alts: ["DB Bench Press", "Incline Barbell Press", "Floor Press", "Smith Bench"] },
      { id: "bb_row", name: "Barbell Row", kind: "bar", role: "secondary", sets: 3,
        start: 40, inc: 2.5, min: BAR, note: "Torso near 45°, pull to the navel. No hip heave.",
        alts: ["Pendlay Row", "Chest-Supported Row", "Single-Arm DB Row", "Seated Cable Row"] },
      { id: "dips", name: "Dips", kind: "bwload", role: "accessory", sets: 2,
        start: 0, inc: 2.5, startReps: 8, note: "Slight forward lean. Stop at upper arms parallel.",
        alts: ["Assisted Dip", "Bench Dip", "Close-Grip Push-Up", "Machine Dip"] },
      { id: "db_rdl", name: "DB Romanian Deadlift", kind: "db", role: "accessory", sets: 2,
        start: 16, inc: 2, min: 6, unit: "per dumbbell",
        note: "Hips back, soft knees. Stop before the back rounds.",
        alts: ["Barbell RDL", "Leg Curl", "Cable Pull-Through", "Good Morning"] },
      { id: "deadbug", name: "Dead Bug", kind: "reps", role: "core", sets: 2, startReps: 10,
        note: "Per side. Lower back pinned to the floor.",
        alts: ["Hollow Body Hold", "Ab Wheel Rollout"] },
      { id: "fin_a", name: "Finisher — Intervals", kind: "interval", role: "core",
        sets: 1, rounds: 5, work: 30, rest: 90,
        note: "On any cardio machine. Hard = can't hold a conversation. Easy = genuinely easy. Optional if the 4×4 happens this week.",
        alts: ["Treadmill", "Bike", "Rower", "Skip"] },
    ],
  },
  B: {
    name: "Hinge + Vertical", short: "Deadlift day",
    exercises: [
      { id: "deadlift", name: "Deadlift", kind: "bar", role: "primary", sets: 3,
        start: 70, inc: 5, min: BAR, note: "Reset every rep. Three hard sets is the whole dose.",
        alts: ["Trap Bar Deadlift", "Rack Pull", "Barbell RDL", "Sumo Deadlift"] },
      { id: "ohp", name: "Overhead Press", kind: "bar", role: "primary", sets: 3,
        start: 30, inc: 2.5, min: BAR, note: "Glutes tight, head through at lockout. Progresses slowly.",
        alts: ["Standing DB Press", "Seated DB Press", "Landmine Press", "Smith OHP"] },
      { id: "pullup", name: "Pull-Ups", kind: "bwload", role: "secondary", sets: 3,
        start: 0, inc: 2.5, startReps: 6, note: "Add weight once every set clears the top of the range.",
        alts: ["Neutral-Grip Pull-Up", "Lat Pulldown", "Assisted Pull-Up", "3s Negatives"] },
      { id: "bulgarian", name: "Bulgarian Split Squat", kind: "db", role: "secondary", sets: 2,
        start: 10, inc: 2, min: 4, unit: "per dumbbell",
        note: "Per side. Rear foot on bench. Start light.",
        alts: ["Reverse Lunge", "Step-Up", "Walking Lunge", "Split Squat"] },
      { id: "face_pull", name: "Cable Face Pull", kind: "cable", role: "accessory", sets: 2,
        start: 15, inc: 2.5, min: 5, note: "Rope to forehead, elbows high. Antidote to desk posture.",
        alts: ["Rear Delt Fly", "Band Pull-Apart", "Reverse Pec Deck"] },
      { id: "pallof", name: "Pallof Press", kind: "cable", role: "core", sets: 2,
        start: 10, inc: 2.5, min: 2.5, note: "Per side. Resist the rotation — slow out, slow back.",
        alts: ["Side Plank", "Suitcase Carry", "Band Anti-Rotation"] },
      { id: "fin_b", name: "Finisher — Incline Walk", kind: "finisher", sets: 1,
        scheme: "10 minutes at 10-12% incline",
        note: "Set the treadmill to 10-12% incline and walk at an easy pace for 10 minutes. It should feel gentle — this is aerobic volume, not a workout on top of a workout.",
        alts: ["Zone 2 bike", "Walk outside", "Skip"] },
    ],
  },
  C: {
    name: "Power + Volume", short: "Power day",
    exercises: [
      { id: "push_press", name: "Push Press", kind: "bar", role: "power", sets: 3,
        start: 35, inc: 2.5, min: BAR, note: "Short dip, violent drive. Stop when bar speed drops.",
        alts: ["DB Push Press", "Barbell Thruster", "DB Snatch", "Med Ball Slam"] },
      { id: "front_squat", name: "Front Squat", kind: "bar", role: "secondary", sets: 3,
        start: 35, inc: 2.5, min: BAR, note: "Elbows high. Lighter than the back squat by design.",
        alts: ["Goblet Squat", "Hack Squat", "Leg Press", "Smith Front Squat"] },
      { id: "incline_db", name: "Incline DB Press", kind: "db", role: "secondary", sets: 3,
        start: 16, inc: 2, min: 6, unit: "per dumbbell",
        note: "30-45° bench. Complements Day A's flat bench.",
        alts: ["Incline Barbell Press", "DB Bench Press", "Cable Press", "Push-Up"] },
      { id: "chinup", name: "Chin-Ups", kind: "bwload", role: "secondary", sets: 3,
        start: 0, inc: 2.5, startReps: 6, note: "Palms toward you — different stress to Day B.",
        alts: ["Pull-Up", "Neutral-Grip Chin-Up", "Lat Pulldown", "Assisted Chin-Up"] },
      { id: "bb_rdl", name: "Barbell RDL", kind: "bar", role: "accessory", sets: 3,
        start: 50, inc: 5, min: BAR, note: "Bar against the legs. Hamstrings, not lower back.",
        alts: ["DB RDL", "Leg Curl", "Good Morning", "Cable Pull-Through"] },
      { id: "carry", name: "Farmer Carry", kind: "db", role: "core", sets: 2,
        start: 24, inc: 2, min: 8, unit: "per dumbbell",
        repLo: 30, repHi: 50, repStep: 5, unitLabel: "steps",
        note: "Steps per side. Stand tall, walk controlled. Add weight once 50 steps feels crisp.",
        alts: ["Suitcase Carry", "Overhead Carry", "Sled Push"] },
      { id: "fin_c", name: "Finisher — Circuit", kind: "finisher", sets: 1,
        scheme: "3 rounds, 30s rest between",
        note: "Each round: 15 air squats, 10 push-ups, 20 mountain climbers. Rest 30 seconds, repeat. Mark done after round three.",
        alts: ["Treadmill", "Rower", "Skip"] },
    ],
  },
  V: {
    name: "Norwegian 4×4", short: "Intervals", conditioning: true,
    exercises: [
      { id: "warmup_v", name: "Warm-Up", kind: "time", role: "core", sets: 1, start: 600,
        note: "10 easy minutes on any machine. Don't skip — the first interval is otherwise brutal.",
        alts: ["Treadmill", "Bike", "Rower", "Outdoor jog"] },
      { id: "interval_v", name: "The Intervals", kind: "interval", role: "core",
        sets: 4, work: 240, rest: 180,
        note: "4 minutes at 85-95% max heart rate — breathing hard, can't converse. Then 3 easy minutes. The timer runs it for you, or log rounds manually if you're using the treadmill's display.",
        alts: ["Treadmill incline", "Bike", "Rower", "Hill repeats"] },
      { id: "cool_v", name: "Cool-Down", kind: "time", role: "core", sets: 1, start: 300,
        note: "5 easy minutes.", alts: ["Walk", "Easy spin"] },
    ],
  },
};

const DAY_ORDER = ["A", "B", "C"];
const ACCENT = { A: "a", B: "b", C: "c", V: "v" };
const LOADED = ["bar", "db", "cable"];
const isLoaded = (ex) => LOADED.includes(ex.kind);

/* general day-start warm-up (A/B/C — the 4×4 has its own built in) */
const WARMUP_BASE = [
  "2 easy minutes on any machine — bike, row, or brisk incline walk",
  "10 arm circles each way, then 10 band pull-aparts or wall slides",
  "10 bodyweight squats — slow, full depth",
  "10 hip hinges — hands slide down the thighs, back flat",
];
const WARMUP_DAY = {
  A: "5 empty-bar back squats with a 2-second pause at the bottom",
  B: "10 empty-bar good mornings, then 5 light Romanian deadlifts",
  C: "5 empty-bar push presses — snappy, not heavy",
};
const warmupItems = (day) => (WARMUP_DAY[day] ? [...WARMUP_BASE, WARMUP_DAY[day]] : []);

function getBlock(week) {
  const b = [
    [1, 8, "accumulate", 1, "Build volume"], [9, 16, "intensify", 2, "Get heavy"],
    [17, 24, "accumulate", 3, "Build volume"], [25, 32, "intensify", 4, "Get heavy"],
    [33, 40, "accumulate", 5, "Build volume"], [41, 48, "intensify", 6, "Get heavy"],
    [49, 52, "intensify", 7, "Peak & test"],
  ].find(([f, t]) => week >= f && week <= t) || [49, 52, "intensify", 7, "Peak & test"];
  return { type: b[2], n: b[3], name: b[4] };
}
const isDeload = (w) => [8, 16, 24, 32, 40, 48, 52].includes(w);

function schemeFor(ex, week) {
  const role = ROLES[getBlock(week).type][ex.role] || ROLES[getBlock(week).type].accessory;
  const repLow = ex.repLo ?? role.lo;
  const repHigh = ex.repHi ?? role.hi;
  let sets = ex.sets;
  if (isDeload(week) && ex.kind !== "finisher") sets = Math.max(1, Math.floor(sets / 2));
  return { sets, repLow, repHigh, rir: role.rir };
}

const round = (v, s) => Math.round(v / s) * s;
const historyFor = (sessions, id) =>
  sessions.map((s) => ({ s, e: s.exercises.find((x) => x.id === id) }))
    .filter((h) => h.e && h.e.sets.some((x) => x.done));
const minRepsOf = (e) => { const d = e.sets.filter((x) => x.done); return d.length ? Math.min(...d.map((x) => +x.r || 0)) : 0; };
const loadOf = (e) => { const d = e.sets.filter((x) => x.done); return d.length ? Math.min(...d.map((x) => +x.w || 0)) : 0; };

function suggest(ex, sessions, week) {
  const { sets, repLow, repHigh, rir } = schemeFor(ex, week);
  if (ex.kind === "finisher") return { sets: 1, kind: "phase", rir: "", reason: ex.scheme };
  if (ex.kind === "interval")
    return { sets, kind: "phase", rir: "85-95% max heart rate",
      reason: `${Math.round(ex.work / 60)} min hard / ${Math.round(ex.rest / 60)} min easy` };

  const h = historyFor(sessions, ex.id);

  if (ex.kind === "time") {
    if (!h.length) return { t: ex.start, sets, kind: "start", rir, reason: "Starting duration" };
    const best = Math.max(...h[h.length - 1].e.sets.filter((s) => s.done).map((s) => +s.t || 0));
    return { t: best, sets, kind: "hold", rir, reason: "Same as last time" };
  }
  if (ex.kind === "reps") {
    if (!h.length) return { r: ex.startReps, sets, kind: "start", rir, reason: "Starting point" };
    const prev = minRepsOf(h[h.length - 1].e);
    if (prev >= repHigh) return { r: repHigh, sets, kind: "hold", rir, reason: "Top of the range — hold here" };
    return { r: prev + 1, sets, kind: "reps", rir, reason: `Chase ${prev + 1} on every set` };
  }

  const bw = ex.kind === "bwload";
  if (!h.length)
    return bw ? { w: 0, r: Math.min(ex.startReps, repHigh), sets, kind: "start", rir, reason: "Bodyweight to start" }
      : { w: ex.start, r: repLow, sets, kind: "start", rir, reason: "Opening estimate — change it if it's wrong" };

  let stalls = 0;
  for (let i = h.length - 1; i > 0; i--) {
    const c = h[i].e, p = h[i - 1].e;
    if (loadOf(c) > loadOf(p) || (loadOf(c) === loadOf(p) && minRepsOf(c) > minRepsOf(p))) break;
    stalls++;
  }
  const last = h[h.length - 1].e, lw = loadOf(last), lr = minRepsOf(last);
  const step = ex.kind === "bar" ? 2.5 : ex.inc;

  if (stalls >= 3) {
    const d = bw ? Math.max(0, lw - ex.inc) : Math.max(ex.min, round(lw * 0.9, step));
    return { w: d, r: repLow, sets, kind: "deload", rir,
      reason: bw && d === 0 ? "Three flat sessions — back to bodyweight" : `Three flat sessions — down to ${d}kg` };
  }
  if (lr >= repHigh)
    return { w: lw + ex.inc, r: repLow, sets, kind: "load", rir, reason: `You earned +${ex.inc}kg` };
  return { w: lw, r: Math.max(repLow, lr + 1), sets, kind: "reps", rir,
    reason: `Get ${Math.max(repLow, lr + 1)} on every set to earn more weight` };
}

function plates(total) {
  let side = (+total - BAR) / 2;
  if (!isFinite(side) || side < 0) return null;
  if (side === 0) return "empty bar";
  const out = [];
  for (const p of PLATES) while (side >= p - 0.001) { out.push(p); side = Math.round((side - p) * 100) / 100; }
  return side > 0.01 ? null : out.join(" + ") + " a side";
}

const toKey = (d) => new Date(d).toISOString().slice(0, 10);
function mondayOf(ds) { const d = new Date(ds + "T12:00:00"); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return toKey(d); }
function weekNumber(start, ds) {
  if (!start) return 1;
  return Math.floor((new Date(mondayOf(ds) + "T12:00:00") - new Date(mondayOf(start) + "T12:00:00")) / 604800000) + 1;
}
const prettyDate = (ds) => new Date(ds + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
const fmtT = (s) => `${Math.floor(s / 60)}:${String(Math.max(0, s) % 60).padStart(2, "0")}`;

/* ---------- storage ---------- */

const KEY = "trainlog-v6";
const AKEY = "trainlog-v6:active";
const EMPTY = { sessions: [], startDate: null, swaps: {}, waist: [] };

function summarize(ex, entry) {
  const d = entry.sets.filter((s) => s.done);
  if (!d.length) return null;
  if (ex.kind === "interval") return `${d.length} round${d.length === 1 ? "" : "s"}`;
  if (isLoaded(ex)) { const w = d[0].w;
    return d.every((s) => s.w === w) ? `${w}kg × ${d.map((s) => s.r).join(", ")}` : d.map((s) => `${s.w}×${s.r}`).join(" · "); }
  if (ex.kind === "bwload") return `${d.map((s) => s.r).join(", ")}${+d[0].w > 0 ? ` +${d[0].w}kg` : ""}`;
  if (ex.kind === "time") return d.map((s) => fmtT(+s.t || 0)).join(", ");
  return d.map((s) => s.r).join(", ");
}

/* ---------- audio: context created/resumed on user gestures so
   beeps still work on iOS after the tap that armed the timer ---------- */

let actx = null;
export function ensureAudio() {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === "suspended") actx.resume();
  } catch (e) {}
}
function beep(freq = 660) {
  try {
    if (!actx) return;
    if (actx.state === "suspended") actx.resume();
    const o = actx.createOscillator(), g = actx.createGain();
    o.connect(g); g.connect(actx.destination); o.frequency.value = freq;
    g.gain.setValueAtTime(0.15, actx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + 0.35);
    o.start(); o.stop(actx.currentTime + 0.35);
  } catch (e) {}
}

async function exportBackup(state) {
  const data = JSON.stringify({ ...state, exportedAt: new Date().toISOString() }, null, 2);
  const name = `training-log-${toKey(new Date())}.json`;
  try {
    const file = new File([data], name, { type: "application/json" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return true; }
      catch (e) { if (e.name === "AbortError") return true; }
    }
  } catch (e) {}
  const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}

/* ============================================================ */

export default function TrainingLog() {
  const [state, setState] = useState(null);
  const [screen, setScreen] = useState("today");
  const [active, setActiveRaw] = useState(null);
  const [stale, setStale] = useState(null);
  const [toast, setToast] = useState(null);
  const [hideInstall, setHideInstall] = useState(() => lsGet("tl-hide-install") === true);

  /* every change to the live session is persisted immediately —
     this is what makes a mid-workout reload/kill recoverable */
  const setActive = useCallback((updater) => {
    setActiveRaw((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      dbSet(AKEY, next);
      lsSet(AKEY, next);
      return next;
    });
  }, []);

  useEffect(() => {
    (async () => {
      requestPersistence();
      const saved = (await dbGet(KEY)) ?? lsGet(KEY) ?? {};
      setState({ ...EMPTY, ...saved });
      const a = (await dbGet(AKEY)) ?? lsGet(AKEY);
      if (a && a.exercises) {
        if (Date.now() - (a.startedAt || 0) < 12 * 3600 * 1000) {
          setActiveRaw(a);
          setToast("Resumed where you left off");
        } else setStale(a);
      }
    })();
  }, []);

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 2400); return () => clearTimeout(t); }, [toast]);

  const persist = useCallback(async (next) => {
    setState(next);
    const okDb = await dbSet(KEY, next);
    const okLs = lsSet(KEY, next);
    if (!okDb && !okLs) setToast("Couldn't save — export a backup now");
  }, []);

  if (!state) return <div className="app"><Style /><div className="boot">Loading…</div></div>;

  const { sessions } = state;
  const today = toKey(new Date());
  const week = state.startDate ? weekNumber(state.startDate, today) : 1;
  const lifts = sessions.filter((s) => s.day !== "V");
  const lastLift = lifts[lifts.length - 1];
  const nextDay = lastLift ? DAY_ORDER[(DAY_ORDER.indexOf(lastLift.day) + 1) % 3] : "A";
  const standalone = window.matchMedia && (window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true);

  function start(dayKey, date = today, backfill = false) {
    ensureAudio();
    const wk = Math.max(1, state.startDate ? weekNumber(state.startDate, date) : 1);
    const exercises = DAYS[dayKey].exercises.map((ex) => {
      const sg = suggest(ex, sessions, wk);
      return { id: ex.id, target: { w: sg.w ?? 0, r: sg.r ?? 0, t: sg.t ?? 0, sets: sg.sets },
        reason: sg.reason, kind: sg.kind, rir: sg.rir,
        sets: Array.from({ length: sg.sets }, () => ({ w: "", r: "", t: "", done: false })) };
    });
    const items = backfill ? [] : warmupItems(dayKey);
    setActive({
      id: Date.now(), date, day: dayKey, week: wk, exercises,
      startedAt: Date.now(), exIdx: 0, rest: null, itimer: null, backfill,
      warmup: { items: items.map(() => false), done: items.length === 0 },
    });
  }

  async function finish() {
    if (!active.exercises.some((e) => e.sets.some((s) => s.done))) { setActive(null); return; }
    const durationMin = active.backfill ? null : Math.max(1, Math.round((Date.now() - active.startedAt) / 60000));
    const startDate = !state.startDate || active.date < state.startDate ? active.date : state.startDate;
    const rec = { id: active.id, date: active.date, day: active.day,
      week: Math.max(1, weekNumber(startDate, active.date)),
      exercises: active.exercises, durationMin };
    const nextSessions = [...sessions, rec].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id));
    await persist({ ...state, startDate, sessions: nextSessions });
    setActive(null);
    setToast(active.backfill ? `Added ${prettyDate(rec.date)} to history` : `Done · ${durationMin} min`);
  }

  if (active)
    return (
      <div className={"app acc-" + ACCENT[active.day]}><Style />
        <Session active={active} setActive={setActive} sessions={sessions} onFinish={finish}
          swaps={state.swaps} onSwap={(id, n) => persist({ ...state, swaps: { ...state.swaps, [id]: n } })} />
        {toast && <div className="toast">{toast}</div>}
      </div>
    );

  return (
    <div className={"app acc-" + ACCENT[nextDay]}><Style />
      <div className="scroll">
        {screen === "today" && <Today sessions={sessions} week={week} nextDay={nextDay}
          onStart={start} swaps={state.swaps} go={setScreen} today={today}
          showInstall={!standalone && !hideInstall}
          onHideInstall={() => { lsSet("tl-hide-install", true); setHideInstall(true); }} />}
        {screen === "progress" && <Progress state={state} week={week}
          onDelete={(id) => persist({ ...state, sessions: sessions.filter((s) => s.id !== id) })}
          onWaist={(v) => persist({ ...state, waist: [...state.waist, { d: today, v: +v }] })}
          onExport={() => exportBackup(state)}
          onImport={async (parsed) => {
            await persist({ ...EMPTY, sessions: parsed.sessions,
              startDate: parsed.startDate ?? null, swaps: parsed.swaps ?? {}, waist: parsed.waist ?? [] });
            setToast(`Imported ${parsed.sessions.length} session${parsed.sessions.length === 1 ? "" : "s"}`);
          }}
          onBadImport={() => setToast("That file doesn't look like a backup")}
          onReset={async () => { await persist(EMPTY); setToast("Cleared"); }} />}
        {screen === "method" && <Method onBack={() => setScreen("today")} />}
      </div>
      {screen !== "method" && (
        <nav className="tabs">
          <button className={screen === "today" ? "on" : ""} onClick={() => setScreen("today")}>Today</button>
          <button className={screen === "progress" ? "on" : ""} onClick={() => setScreen("progress")}>Progress</button>
        </nav>
      )}
      {stale && (
        <div className="veil">
          <div className="ask">
            <p>You have an unfinished {DAYS[stale.day].short} from {prettyDate(stale.date)}.</p>
            <button className="big" style={{ marginTop: 0 }}
              onClick={() => { setActiveRaw(stale); setStale(null); }}>Resume it</button>
            <div style={{ height: 10 }} />
            <button className="ghost" style={{ marginTop: 0 }}
              onClick={() => { setStale(null); dbSet(AKEY, null); lsSet(AKEY, null); }}>Discard it</button>
          </div>
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

/* ============================================================ */

function Today({ sessions, week, nextDay, onStart, swaps, go, today, showInstall, onHideInstall }) {
  const block = getBlock(week);
  const deload = isDeload(week);
  const mon = mondayOf(today);
  const wk = sessions.filter((s) => mondayOf(s.date) === mon);
  const wkLifts = wk.filter((s) => s.day !== "V").map((s) => s.day);
  const wkCardio = wk.filter((s) => s.day === "V").length;
  const [peek, setPeek] = useState(false);
  const [backfill, setBackfill] = useState(false);
  const [bfDate, setBfDate] = useState(today);

  return (
    <div className="page">
      <div className="kicker">Week {week} · {block.name}</div>

      <div className="startcard">
        <h1 className="title">{DAYS[nextDay].short}</h1>
        <p className="sub">{DAYS[nextDay].name} · ~45 min</p>
        {deload && <div className="flag">Deload week — half the sets, same weights</div>}
        <button className="big" onClick={() => onStart(nextDay)}>Start</button>
      </div>

      <div className="weekrow">
        <div className="track">
          <div className="trackdots">
            {[0, 1, 2].map((i) => (
              <i key={i} className={wkLifts[i] ? "on p-" + ACCENT[wkLifts[i]] : ""} />
            ))}
          </div>
          <span>Lifts {wkLifts.length}/3</span>
        </div>
        <div className="track">
          <div className="trackdots"><i className={wkCardio ? "on p-v" : ""} /></div>
          <span>4×4 {wkCardio}/1</span>
        </div>
      </div>

      {showInstall && (
        <div className="install">
          <b>Put it on your home screen</b>
          <p>In Safari: Share → Add to Home Screen. Installed, it opens full-screen, works offline, and iOS never clears your history.</p>
          <button onClick={onHideInstall}>Got it</button>
        </div>
      )}

      <button className="peek" onClick={() => setPeek(!peek)}>
        {peek ? "Hide" : "See"} today's {DAYS[nextDay].exercises.length} exercises
      </button>
      {peek && (
        <div className="list">
          {DAYS[nextDay].exercises.map((ex) => {
            const s = suggest(ex, sessions, week);
            return (
              <div key={ex.id} className="li">
                <span>{swaps[ex.id] || ex.name}</span>
                <b>{ex.kind === "finisher" || ex.kind === "interval" ? s.reason
                  : ex.kind === "time" ? fmtT(s.t)
                  : ex.kind === "reps" ? `${s.sets}×${s.r}`
                  : ex.kind === "bwload" ? `${s.sets}×${s.r}${s.w > 0 ? `+${s.w}` : ""}`
                  : `${s.sets}×${s.r} · ${s.w}kg`}</b>
              </div>
            );
          })}
        </div>
      )}

      <div className="alts">
        {DAY_ORDER.filter((d) => d !== nextDay).map((d) => (
          <button key={d} className={"p-" + ACCENT[d]} onClick={() => onStart(d)}>{DAYS[d].short}</button>
        ))}
        <button className="p-v" onClick={() => onStart("V")}>4×4</button>
      </div>

      <button className="peek" onClick={() => setBackfill(!backfill)}>
        {backfill ? "Close" : "Forgot to log a session? Add it with its real date"}
      </button>
      {backfill && (
        <div className="bf">
          <input type="date" value={bfDate} max={today}
            onChange={(e) => setBfDate(e.target.value || today)} />
          <div className="alts" style={{ marginTop: 12 }}>
            {DAY_ORDER.map((d) => (
              <button key={d} className={"p-" + ACCENT[d]}
                onClick={() => onStart(d, bfDate, true)}>{DAYS[d].short}</button>
            ))}
            <button className="p-v" onClick={() => onStart("V", bfDate, true)}>4×4</button>
          </div>
          <p>Pick the day you did, log what you lifted, hit finish — it lands in history under {prettyDate(bfDate)}. No timers, no warm-up.</p>
        </div>
      )}

      <button className="link" onClick={() => go("method")}>Why the plan works this way →</button>
    </div>
  );
}

/* ============================================================
   SESSION
   ============================================================ */

/* advance an interval timer past every phase boundary that has
   already elapsed — this is what makes the 4×4 survive a locked
   phone: on return we replay the missed transitions instantly */
function advanceIntervals(a, now) {
  let it = a.itimer;
  if (!it) return a;
  const exDef = DAYS[a.day].exercises[it.exIdx];
  const rounds = exDef.rounds ?? a.exercises[it.exIdx].sets.length;
  let exercises = a.exercises;
  const mark = (setIdx, patch) => {
    exercises = exercises.map((e, j) => j !== it.exIdx ? e
      : { ...e, sets: e.sets.map((s, k) => (k === setIdx ? { ...s, ...patch } : s)) });
  };
  let guard = 0;
  while (it && now >= it.endsAt && guard++ < 100) {
    if (it.phase === "work") {
      if (exDef.rounds) { if (it.round === rounds) mark(0, { done: true }); }
      else mark(it.round - 1, { r: 1, done: true });
      it = it.round >= rounds ? null : { ...it, phase: "easy", endsAt: it.endsAt + exDef.rest * 1000 };
    } else {
      it = { ...it, phase: "work", endsAt: it.endsAt + exDef.work * 1000, round: it.round + 1 };
    }
  }
  return { ...a, itimer: it, exercises };
}

function Session({ active, setActive, sessions, onFinish, swaps, onSwap }) {
  const day = DAYS[active.day];
  const i = active.exIdx ?? 0;
  const [drafts, setDrafts] = useState({});
  const [edit, setEdit] = useState(null);
  const [editDraft, setEditDraft] = useState({ reps: 0, load: 0 });
  const [info, setInfo] = useState(false);
  const [swapOpen, setSwapOpen] = useState(false);
  const [exitAsk, setExitAsk] = useState(false);
  const [now, setNow] = useState(Date.now());

  const ex = day.exercises[i];
  const entry = active.exercises[i];
  const setIdx = entry.sets.findIndex((s) => !s.done);
  const allDone = setIdx === -1;
  const isLast = i === day.exercises.length - 1;
  const restSecs = ex.role === "primary" || ex.role === "power" ? 150 : ex.role === "secondary" ? 90 : 60;
  const inWarmup = !active.warmup?.done;

  /* one clock, timestamp-driven: ticks every 500ms in the foreground
     and re-syncs the instant the app becomes visible again */
  useEffect(() => {
    const sync = () => setNow(Date.now());
    const t = setInterval(sync, 500);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("focus", sync);
    window.addEventListener("pageshow", sync);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener("pageshow", sync);
    };
  }, []);

  /* keep the screen awake during a session (iOS 16.4+/18.4+) */
  useEffect(() => {
    let lock = null;
    const grab = async () => {
      try { lock = await navigator.wakeLock?.request?.("screen"); } catch (e) {}
    };
    grab();
    const vis = () => { if (document.visibilityState === "visible") grab(); };
    document.addEventListener("visibilitychange", vis);
    return () => {
      document.removeEventListener("visibilitychange", vis);
      try { lock?.release?.(); } catch (e) {}
    };
  }, []);

  /* rest expiry */
  useEffect(() => {
    if (!active.rest || now < active.rest.endsAt) return;
    if (document.visibilityState === "visible") beep(660);
    setActive((a) => ({ ...a, rest: null }));
  }, [now, active.rest, setActive]);

  /* interval phase transitions (incl. catch-up after lock) */
  useEffect(() => {
    const it = active.itimer;
    if (!it || now < it.endsAt) return;
    if (document.visibilityState === "visible" && now - it.endsAt < 2000)
      beep(it.phase === "work" ? 660 : 880);
    setActive((a) => advanceIntervals(a, now));
  }, [now, active.itimer, setActive]);

  const elapsed = Math.floor((now - active.startedAt) / 1000);
  const restLeft = active.rest ? Math.max(0, Math.ceil((active.rest.endsAt - now) / 1000)) : 0;
  const it = active.itimer && active.itimer.exIdx === i ? active.itimer : null;
  const itLeft = it ? Math.max(0, Math.ceil((it.endsAt - now) / 1000)) : 0;

  const draft = drafts[i] ?? {
    reps: ex.kind === "time" ? +entry.target.t || 0 : +entry.target.r || 0,
    load: +entry.target.w || 0,
  };
  const setDraft = (patch) => setDrafts((d) => ({ ...d, [i]: { ...draft, ...patch } }));

  const write = (idx, patch) => setActive((a) => ({ ...a,
    exercises: a.exercises.map((e, j) => j !== i ? e
      : { ...e, sets: e.sets.map((s, k) => (k === idx ? { ...s, ...patch } : s)) }) }));

  function nav(to) {
    setEdit(null); setInfo(false); setSwapOpen(false);
    setActive((a) => ({ ...a, exIdx: to, itimer: null }));
  }

  function logSet() {
    ensureAudio();
    if (edit !== null) {
      if (ex.kind === "time") write(edit, { t: editDraft.reps });
      else write(edit, { r: editDraft.reps, w: editDraft.load });
      setEdit(null);
      return;
    }
    if (setIdx === -1) return;
    if (ex.kind === "time") write(setIdx, { t: draft.reps, done: true });
    else if (ex.kind === "finisher") write(setIdx, { done: true });
    else if (ex.kind === "interval") write(setIdx, { r: 1, done: true });
    else write(setIdx, { r: draft.reps, w: draft.load, done: true });
    if (!["finisher", "interval"].includes(ex.kind) && !active.backfill)
      setActive((a) => ({ ...a, rest: { endsAt: Date.now() + restSecs * 1000, total: restSecs } }));
  }

  function tapDot(k) {
    const s = entry.sets[k];
    if (!s.done) return;
    if (ex.kind === "finisher" || ex.kind === "interval") { write(k, { done: false }); return; }
    setEdit(k);
    setEditDraft({ reps: ex.kind === "time" ? +s.t || 0 : +s.r || 0, load: +s.w || 0 });
  }

  const addSet = () => setActive((a) => ({ ...a,
    exercises: a.exercises.map((e, j) => j !== i ? e : { ...e, sets: [...e.sets, { w: "", r: "", t: "", done: false }] }) }));

  function tryExit() {
    const logged = active.exercises.some((e) => e.sets.some((s) => s.done));
    logged ? setExitAsk(true) : setActive(null);
  }

  const totalSets = active.exercises.reduce((n, e) => n + e.sets.length, 0);
  const doneSets = active.exercises.reduce((n, e) => n + e.sets.filter((s) => s.done).length, 0);
  const prev = historyFor(sessions, ex.id);
  const lastTime = prev.length ? summarize(ex, prev[prev.length - 1].e) : null;
  const editing = edit !== null;
  const cur = editing ? editDraft : draft;
  const setCur = editing ? (p) => setEditDraft({ ...editDraft, ...p }) : setDraft;
  const pl = ex.kind === "bar" ? plates(cur.load) : null;
  const wStep = ex.kind === "bar" || ex.kind === "bwload" ? 2.5 : ex.inc || 2.5;
  const rStep = ex.kind === "time" ? 30 : ex.repStep || 1;
  const unitLabel = ex.kind === "time" ? "" : ex.unitLabel || "reps";
  const rounds = ex.rounds ?? entry.sets.length;

  /* ---------- general warm-up before the lifting starts ---------- */
  if (inWarmup) {
    const items = warmupItems(active.day);
    const startLifting = () => setActive((a) => ({ ...a, warmup: { ...a.warmup, done: true } }));
    return (
      <>
        <header className="shead">
          <button onClick={tryExit} aria-label="Close session">✕</button>
          <div className="sprog"><i style={{ width: "0%" }} /></div>
          <span>{fmtT(elapsed)}</span>
        </header>
        <div className="scroll">
          <div className="page card">
            <div className="kicker">Before you lift</div>
            <h2 className="exname" style={{ marginTop: 10 }}>Warm-Up</h2>
            <p className="wunote">Five minutes. Raise the temperature, grease today's patterns. Save static stretching for after.</p>
            <div className="wulist">
              {items.map((txt, k) => (
                <button key={k} className={"wu" + (active.warmup.items[k] ? " on" : "")}
                  onClick={() => setActive((a) => ({ ...a,
                    warmup: { ...a.warmup, items: a.warmup.items.map((v, j) => (j === k ? !v : v)) } }))}>
                  <i>{active.warmup.items[k] ? "✓" : k + 1}</i><span>{txt}</span>
                </button>
              ))}
            </div>
            <button className="big" onClick={startLifting}>Start lifting</button>
            <button className="skip" onClick={startLifting}>Skip the warm-up</button>
          </div>
        </div>
        {exitAsk && (
          <div className="veil">
            <div className="ask">
              <p>Leave this workout?</p>
              <button className="dangerYes" onClick={() => setActive(null)}>Discard workout</button>
              <button className="ghost" onClick={() => setExitAsk(false)}>Keep training</button>
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <header className="shead">
        <button onClick={tryExit} aria-label="Close session">✕</button>
        <div className="sprog"><i style={{ width: (totalSets ? (doneSets / totalSets) * 100 : 0) + "%" }} /></div>
        <span>{fmtT(elapsed)}</span>
      </header>

      {active.rest && (
        <div className="restbar">
          <i style={{ width: (restLeft / active.rest.total) * 100 + "%" }} />
          <b>{fmtT(restLeft)}</b><span>rest</span>
          <button onClick={() => setActive((a) => ({ ...a, rest: null }))}>Skip</button>
        </div>
      )}

      <div className="scroll">
        <div className="page card">
          <div className="exnav">
            <button onClick={() => nav(Math.max(0, i - 1))} disabled={i === 0} aria-label="Previous exercise">‹</button>
            <span>{i + 1} of {day.exercises.length}</span>
            <button onClick={() => nav(Math.min(day.exercises.length - 1, i + 1))}
              disabled={isLast} aria-label="Next exercise">›</button>
          </div>

          <h2 className="exname">{swaps[ex.id] || ex.name}</h2>
          <button className="swaplink" onClick={() => setSwapOpen(!swapOpen)}>
            {swapOpen ? "Close" : "Station busy? Swap"}
          </button>

          {swapOpen && (
            <div className="swaps">
              <button className={!swaps[ex.id] ? "on" : ""} onClick={() => { onSwap(ex.id, null); setSwapOpen(false); }}>
                {ex.name}</button>
              {ex.alts.map((a) => (
                <button key={a} className={swaps[ex.id] === a ? "on" : ""}
                  onClick={() => { onSwap(ex.id, a); setSwapOpen(false); }}>{a}</button>))}
            </div>
          )}

          {ex.kind !== "finisher" && (
            <div className="dots">
              {entry.sets.map((s, k) => (
                <button key={k}
                  className={"dot" + (s.done ? " done" : "") + (k === setIdx && !editing ? " now" : "") + (edit === k ? " editing" : "")}
                  onClick={() => tapDot(k)}
                  aria-label={s.done ? `Edit set ${k + 1}` : `Set ${k + 1}`}>
                  {s.done ? (ex.kind === "interval" ? "✓" : ex.kind === "time" ? fmtT(+s.t || 0) : s.r) : k + 1}
                </button>
              ))}
            </div>
          )}

          {/* ---------- interval kinds get the timer ---------- */}
          {ex.kind === "interval" && !allDone && (
            <div className="ibox">
              {it ? (
                <>
                  <div className={"iphase " + it.phase}>{it.phase === "work" ? "HARD" : "EASY"}</div>
                  <div className="itime">{fmtT(itLeft)}</div>
                  <div className="iround">Round {it.round} of {rounds}</div>
                  <button className="ghost" onClick={() => setActive((a) => ({ ...a, itimer: null }))}>Stop timer</button>
                </>
              ) : (
                <>
                  <b>{Math.round(ex.work / 60) >= 1 ? `${Math.round(ex.work / 60)} min` : `${ex.work}s`} hard
                     · {Math.round(ex.rest / 60) >= 1 ? `${Math.round(ex.rest / 60)} min` : `${ex.rest}s`} easy
                     · {rounds} rounds</b>
                  <p>{ex.note}</p>
                  <button className="big" onClick={() => {
                    ensureAudio(); beep(880);
                    setActive((a) => ({ ...a, itimer: { exIdx: i, phase: "work", endsAt: Date.now() + ex.work * 1000, round: 1 } }));
                  }}>
                    Start timer</button>
                  <button className="info" onClick={logSet}>Log a round without the timer</button>
                </>
              )}
            </div>
          )}

          {ex.kind === "finisher" && !allDone && (
            <div className="ibox"><b>{ex.scheme}</b><p>{ex.note}</p></div>
          )}

          {/* ---------- steppers: next set, or the set being edited ---------- */}
          {((!allDone && !["finisher", "interval"].includes(ex.kind)) || editing) && (
            <>
              <div className="stepper">
                <button onClick={() => setCur({ reps: Math.max(0, cur.reps - rStep) })} aria-label="Fewer">−</button>
                <div className="num">
                  <b>{ex.kind === "time" ? fmtT(cur.reps) : cur.reps}</b>
                  {unitLabel && <span>{unitLabel}</span>}
                </div>
                <button onClick={() => setCur({ reps: cur.reps + rStep })} aria-label="More">+</button>
              </div>

              {(isLoaded(ex) || ex.kind === "bwload") && (
                <div className="wrow">
                  <button onClick={() => setCur({ load: Math.max(ex.kind === "bwload" ? 0 : ex.min || 0, cur.load - wStep) })}
                    aria-label="Less weight">−</button>
                  <span>{cur.load === 0 && ex.kind === "bwload" ? "Bodyweight" : `${cur.load} kg`}
                    {ex.unit && cur.load > 0 ? <em>{ex.unit}</em> : null}</span>
                  <button onClick={() => setCur({ load: cur.load + wStep })} aria-label="More weight">+</button>
                </div>
              )}
            </>
          )}

          {allDone && !editing && (
            <div className="ibox">
              <b>{summarize(ex, entry)}</b>
              <p>All {ex.kind === "interval" ? "rounds" : "sets"} logged</p>
              {!["finisher", "interval"].includes(ex.kind) && (
                <button className="ghost" onClick={addSet}>Add another set</button>)}
            </div>
          )}

          {editing ? (
            <>
              <button className="big log" onClick={logSet}>Update set {edit + 1}</button>
              <div className="editrow">
                <button onClick={() => { write(edit, { done: false }); setEdit(null); }}>Remove set</button>
                <button onClick={() => setEdit(null)}>Cancel</button>
              </div>
            </>
          ) : !allDone && !["finisher", "interval"].includes(ex.kind) ? (
            <button className="big log" onClick={logSet}>Log set {setIdx + 1}</button>
          ) : !allDone && ex.kind === "finisher" ? (
            <button className="big log" onClick={logSet}>Mark done</button>
          ) : null}

          {allDone && !isLast && <button className="big" onClick={() => nav(i + 1)}>Next exercise</button>}
          {allDone && isLast && <button className="big" onClick={onFinish}>Finish session</button>}

          <button className="info" onClick={() => setInfo(!info)}>{info ? "Hide detail" : "Detail"}</button>
          {info && (
            <div className="detail">
              <div><b>Aim</b>{entry.rir || "—"}</div>
              <div><b>Why</b>{entry.reason}</div>
              {pl && <div><b>Load</b>{pl}</div>}
              {lastTime && <div><b>Last</b>{lastTime}</div>}
              <div><b>Form</b>{ex.note}</div>
            </div>
          )}

          {!isLast && <button className="skip" onClick={() => nav(i + 1)}>Skip this exercise</button>}
          {isLast && !allDone && <button className="skip" onClick={onFinish}>End session here</button>}
        </div>
      </div>

      {exitAsk && (
        <div className="veil">
          <div className="ask">
            <p>Leave this workout? {doneSets} logged {doneSets === 1 ? "set" : "sets"} will be discarded.</p>
            <button className="dangerYes" onClick={() => setActive(null)}>Discard workout</button>
            <button className="ghost" onClick={() => setExitAsk(false)}>Keep training</button>
          </div>
        </div>
      )}
    </>
  );
}

/* ============================================================
   PROGRESS — calendar first
   ============================================================ */

const MONTHS = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];

function Calendar({ sessions }) {
  const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const today = toKey(now);

  const byDate = {};
  sessions.forEach((s) => { (byDate[s.date] = byDate[s.date] || []).push(s.day); });

  const first = new Date(ym.y, ym.m, 1);
  const daysIn = new Date(ym.y, ym.m + 1, 0).getDate();
  const lead = (first.getDay() + 6) % 7;
  const cells = [...Array(lead).fill(null), ...Array.from({ length: daysIn }, (_, k) => k + 1)];
  const monthCount = sessions.filter((s) => {
    const d = new Date(s.date + "T12:00:00");
    return d.getFullYear() === ym.y && d.getMonth() === ym.m;
  }).length;

  const shift = (d) => setYm(({ y, m }) => {
    const n = new Date(y, m + d, 1); return { y: n.getFullYear(), m: n.getMonth() };
  });

  return (
    <div className="cal">
      <div className="calhead">
        <button onClick={() => shift(-1)} aria-label="Previous month">‹</button>
        <span>{MONTHS[ym.m]} {ym.y}</span>
        <button onClick={() => shift(1)} aria-label="Next month">›</button>
      </div>
      <div className="calgrid caldow">
        {["M", "T", "W", "T", "F", "S", "S"].map((d, k) => <span key={k}>{d}</span>)}
      </div>
      <div className="calgrid">
        {cells.map((d, k) => {
          if (!d) return <span key={k} className="calcell empty" />;
          const key = toKey(new Date(ym.y, ym.m, d, 12));
          const marks = byDate[key] || [];
          return (
            <span key={k} className={"calcell" + (key === today ? " today" : "")}>
              <b>{d}</b>
              {marks.length > 0 && (
                <i className="calmarks">
                  {marks.slice(0, 3).map((m, j) => <em key={j} className={"p-" + ACCENT[m]} />)}
                </i>
              )}
            </span>
          );
        })}
      </div>
      <p className="calsum">{monthCount} session{monthCount === 1 ? "" : "s"} this month</p>
    </div>
  );
}

function Progress({ state, week, onDelete, onWaist, onExport, onImport, onBadImport, onReset }) {
  const { sessions, startDate, waist } = state;
  const [wv, setWv] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [pendingImport, setPendingImport] = useState(null);

  const byWeek = {};
  sessions.forEach((s) => {
    const w = startDate ? weekNumber(startDate, s.date) : 1;
    if (!byWeek[w]) byWeek[w] = 0;
    if (s.day !== "V") byWeek[w]++;
  });
  const lifts = sessions.filter((s) => s.day !== "V").length;
  const pct = week > 0 ? Math.round((lifts / (week * 3)) * 100) : 0;
  const first = waist[0], latest = waist[waist.length - 1];
  const hist = [...sessions].reverse();
  const shown = showAll ? hist : hist.slice(0, 12);

  async function pickFile(e) {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try {
      const parsed = JSON.parse(await f.text());
      if (!parsed || !Array.isArray(parsed.sessions)) throw new Error("bad");
      if (sessions.length) setPendingImport(parsed);
      else onImport(parsed);
    } catch (err) { onBadImport(); }
  }

  return (
    <div className="page">
      <div className="kicker">Progress</div>
      <h1 className="title">Calendar</h1>

      <Calendar sessions={sessions} />

      <div className="legendrow">
        <span><em className="p-a" />Squat</span>
        <span><em className="p-b" />Deadlift</span>
        <span><em className="p-c" />Power</span>
        <span><em className="p-v" />4×4</span>
      </div>

      <h3 className="h3">The year</h3>
      <div className="yearstats">
        <div><b>{lifts}</b><span>lifts</span></div>
        <div><b>{sessions.length - lifts}</b><span>4×4s</span></div>
        <div><b>{pct}%</b><span>of plan</span></div>
      </div>
      <div className="grid">
        {[[1, 13], [14, 26], [27, 39], [40, 52]].map(([f, t]) => (
          <div key={f} className="qrow">
            {Array.from({ length: t - f + 1 }, (_, k) => {
              const w = f + k;
              return <span key={w} className={"cell f" + Math.min(byWeek[w] || 0, 3) +
                (w === week ? " now" : "") + (isDeload(w) ? " dl" : "")}
                title={`Week ${w}`} />;
            })}
          </div>
        ))}
      </div>

      <h3 className="h3">Waist</h3>
      <div className="waist">
        <p>At the navel, first thing in the morning. Target under <b>90cm</b> — the South Asian threshold.</p>
        <div className="waistin">
          <input type="text" inputMode="decimal" value={wv} placeholder="cm"
            onChange={(e) => setWv(e.target.value.replace(/[^0-9.]/g, ""))} />
          <button onClick={() => { if (wv) { onWaist(wv); setWv(""); } }}>Log</button>
        </div>
        {latest && (
          <div className="waistout"><b>{latest.v}cm</b>
            {first && first.v !== latest.v &&
              <em>{latest.v < first.v ? "−" : "+"}{Math.abs(latest.v - first.v).toFixed(1)}cm since you started</em>}
          </div>
        )}
      </div>

      <h3 className="h3">History</h3>
      {!sessions.length ? <p className="empty">Nothing logged yet.</p> : (
        <>
          <div className="hist">
            {shown.map((s) => (
              <div key={s.id} className="hrow">
                <span className={"tag p-" + ACCENT[s.day]}>{DAYS[s.day].short}</span>
                <span className="hmid"><b>{prettyDate(s.date)}</b>
                  <em>Week {s.week}{s.durationMin ? ` · ${s.durationMin} min` : ""}</em></span>
                <button onClick={() => onDelete(s.id)} aria-label="Delete">✕</button>
              </div>
            ))}
          </div>
          {hist.length > 12 && (
            <button className="peek" onClick={() => setShowAll(!showAll)}>
              {showAll ? "Show fewer" : `Show all ${hist.length}`}</button>
          )}
        </>
      )}

      <h3 className="h3">Backup</h3>
      <div className="datarow">
        <button onClick={onExport}>Export backup</button>
        <label>
          Import backup
          <input type="file" accept=".json,application/json" onChange={pickFile} hidden />
        </label>
      </div>
      <p className="datanote">Everything — sessions, waist, swaps — as one JSON file. Save it to Files or iCloud now and then.</p>

      {pendingImport && (
        <div className="ask inline">
          <p>Replace your current {sessions.length} session{sessions.length === 1 ? "" : "s"} with the {pendingImport.sessions.length} in this backup?</p>
          <button className="dangerYes" onClick={() => { onImport(pendingImport); setPendingImport(null); }}>Replace</button>
          <button className="ghost" onClick={() => setPendingImport(null)}>Cancel</button>
        </div>
      )}

      {!confirm ? (
        <button className="danger" onClick={() => setConfirm(true)}>Clear everything</button>
      ) : (
        <div className="ask inline">
          <p>Deletes every session and measurement. No undo.</p>
          <button className="dangerYes" onClick={() => { onReset(); setConfirm(false); }}>Delete</button>
          <button className="ghost" onClick={() => setConfirm(false)}>Cancel</button>
        </div>
      )}
    </div>
  );
}

/* ============================================================ */

function Method({ onBack }) {
  const items = [
    ["Weight only goes up when you earn it",
      "Hit the top of the rep range on every set and the app adds load next time. Miss and it holds. Three flat sessions and it drops 10% so you can rebuild."],
    ["Big lifts stop short, small lifts go hard",
      "Primaries leave 2-3 reps in the tank; accessories go to 0-1. Strength doesn't need the grinding, muscle growth does — so spend the hard efforts where fatigue is cheap."],
    ["Intervals are what move belly fat",
      "Lifting keeps your muscle. In the research, resistance training alone barely touches visceral fat while aerobic work clearly does. If a week gets tight, drop a lift before the 4×4."],
    ["The finishers, explained",
      "Squat day ends with 30s hard / 90s easy × 5 on any machine. Deadlift day ends with an easy 10-minute incline walk. Power day ends with a 3-round bodyweight circuit. All optional in a week where the 4×4 happens."],
    ["Rep ranges change every 8 weeks",
      "6-10 in volume blocks, 3-6 in heavy blocks. Muscle grows across a wide range of loads, so the range is a fatigue dial rather than a magic number."],
    ["Deload every 8th week",
      "Sets halve, weight stays. It's in the plan on purpose — skipping it is how month 10 falls apart."],
    ["Track waist, not the scale",
      "South Asian men carry more visceral fat at a given weight, so the risk thresholds are lower: 90cm waist and BMI 23, against 94cm and 25 for European populations."],
    ["Outside the gym",
      "8-10k steps daily burns more than the three lifts combined. 120-150g protein. Seven hours of sleep — with your job, that's probably the real bottleneck."],
  ];
  return (
    <div className="page">
      <button className="back" onClick={onBack}>← Today</button>
      <h1 className="title">The method</h1>
      <div className="why">{items.map(([h, b]) => <div key={h}><b>{h}</b><p>{b}</p></div>)}</div>
    </div>
  );
}

/* ============================================================ */

function Style() {
  return (<style>{`
.app{--bg:#141613;--card:#1C1F1A;--card2:#252923;--line:#32372F;--text:#F2F0E8;--muted:#9AA394;
  --red:#D64949;--blue:#4676BF;--yellow:#E2B23F;--green:#4FA870;--chalk:#F2F0E8;--inkOnChalk:#141613;
  --mono:ui-monospace,SFMono-Regular,'SF Mono',Menlo,monospace;
  --sans:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;
  position:relative;display:flex;flex-direction:column;height:100%;height:100dvh;
  padding-top:env(safe-area-inset-top);
  background:var(--bg);color:var(--text);font-family:var(--sans);-webkit-font-smoothing:antialiased;overflow:hidden}
.app.acc-a{--acc:var(--red);--accText:#fff}
.app.acc-b{--acc:var(--blue);--accText:#fff}
.app.acc-c{--acc:var(--yellow);--accText:#181203}
.app.acc-v{--acc:var(--green);--accText:#0D1810}
.app *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
.p-a{--p:var(--red)}.p-b{--p:var(--blue)}.p-c{--p:var(--yellow)}.p-v{--p:var(--green)}
.boot{padding:48px 20px;color:var(--muted)}
.scroll{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch}
.page{padding:24px 18px 36px;max-width:480px;margin:0 auto}

.kicker{font-family:var(--mono);font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}
.title{font-size:34px;font-weight:800;letter-spacing:-.03em;margin:10px 0 0;line-height:1}
.sub{color:var(--muted);font-size:14px;margin:8px 0 0}
.h3{font-size:11px;font-family:var(--mono);letter-spacing:.13em;text-transform:uppercase;
  color:var(--muted);margin:36px 0 12px;font-weight:400}
.flag{margin-top:16px;padding:11px 13px;border-radius:9px;font-size:13px;background:rgba(226,178,63,.1);
  color:var(--yellow);border:1px solid rgba(226,178,63,.3)}

.startcard{margin-top:14px;background:var(--card);border:1px solid var(--line);border-left:5px solid var(--acc);
  border-radius:14px;padding:20px}
.big{width:100%;margin-top:20px;background:var(--chalk);color:var(--inkOnChalk);border:none;border-radius:13px;
  padding:19px;font-family:var(--sans);font-size:18px;font-weight:750;letter-spacing:-.01em;cursor:pointer;
  transition:transform .1s ease}
.big:active{transform:scale(.98)}
.big.log{margin-top:20px}

.weekrow{display:flex;gap:26px;margin-top:24px}
.track{display:flex;flex-direction:column;gap:8px}
.trackdots{display:flex;gap:5px}
.trackdots i{width:24px;height:6px;border-radius:3px;background:var(--line);display:block}
.trackdots i.on{background:var(--p,var(--chalk))}
.track span{font-size:11.5px;color:var(--muted);font-family:var(--mono)}

.install{margin-top:24px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px}
.install b{display:block;font-size:14px;font-weight:700;letter-spacing:-.01em}
.install p{margin:8px 0 12px;font-size:13px;color:var(--muted);line-height:1.55}
.install button{background:none;border:1px solid var(--line);color:var(--text);border-radius:9px;
  padding:9px 16px;font-size:12.5px;cursor:pointer;font-family:var(--sans)}

.peek{margin-top:24px;background:none;border:none;color:var(--muted);font-size:13px;padding:6px 0;
  cursor:pointer;font-family:var(--sans);text-decoration:underline;text-underline-offset:4px;display:block}
.list{margin-top:12px;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden}
.li{display:flex;justify-content:space-between;gap:14px;padding:13px 14px;border-bottom:1px solid var(--line);font-size:13.5px}
.li:last-child{border-bottom:none}
.li b{font-family:var(--mono);font-size:12px;color:var(--muted);white-space:nowrap;font-weight:500}

.alts{display:flex;gap:8px;margin-top:26px}
.alts button{flex:1;background:none;border:1px solid var(--line);border-left:3px solid var(--p);color:var(--text);
  border-radius:10px;padding:13px 6px;font-size:12.5px;cursor:pointer;font-family:var(--sans)}
.link{margin-top:26px;background:none;border:none;color:var(--muted);font-size:13px;padding:0;cursor:pointer;font-family:var(--sans)}
.back{background:none;border:none;color:var(--muted);font-size:14px;padding:0 0 16px;cursor:pointer;font-family:var(--sans)}

.bf{margin-top:12px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px}
.bf input{background:var(--card2);border:1px solid var(--line);border-radius:10px;color:var(--text);
  font-family:var(--mono);font-size:15px;padding:11px 12px;outline:none;-webkit-appearance:none;width:100%;
  color-scheme:dark}
.bf input:focus{border-color:var(--chalk)}
.bf .alts{margin-top:12px}
.bf p{margin:12px 0 0;font-size:12.5px;color:var(--muted);line-height:1.55}

/* session */
.shead{display:flex;align-items:center;gap:14px;padding:14px 16px;flex:none;border-bottom:1px solid var(--line)}
.shead button{background:none;border:none;color:var(--muted);font-size:17px;cursor:pointer;padding:0;width:20px}
.shead span{font-family:var(--mono);font-size:13px;color:var(--muted);font-variant-numeric:tabular-nums}
.sprog{flex:1;height:3px;background:var(--line);border-radius:2px;overflow:hidden}
.sprog i{display:block;height:100%;background:var(--acc);transition:width .3s ease}

.restbar{position:relative;display:flex;align-items:center;gap:10px;padding:10px 16px;flex:none;
  border-bottom:1px solid var(--line);overflow:hidden}
.restbar>i{position:absolute;left:0;top:0;bottom:0;background:color-mix(in srgb,var(--acc) 16%,transparent);
  transition:width 1s linear}
.restbar b{position:relative;font-family:var(--mono);font-size:17px;color:var(--acc);font-variant-numeric:tabular-nums}
.restbar span{position:relative;flex:1;font-family:var(--mono);font-size:10px;letter-spacing:.12em;
  text-transform:uppercase;color:var(--muted)}
.restbar button{position:relative;background:none;border:1px solid var(--line);color:var(--text);border-radius:8px;
  padding:7px 13px;font-size:12px;cursor:pointer;font-family:var(--sans)}

.card{text-align:center}
.exnav{display:flex;align-items:center;justify-content:space-between;margin-bottom:20px}
.exnav button{background:var(--card);border:1px solid var(--line);color:var(--text);width:42px;height:42px;
  border-radius:11px;font-size:20px;line-height:1;cursor:pointer}
.exnav button:disabled{opacity:.28;cursor:default}
.exnav span{font-family:var(--mono);font-size:11.5px;color:var(--muted);letter-spacing:.08em}
.exname{font-size:27px;font-weight:750;letter-spacing:-.025em;margin:0;line-height:1.15}
.swaplink{background:none;border:none;color:var(--muted);font-size:12.5px;margin-top:10px;cursor:pointer;
  font-family:var(--sans);text-decoration:underline;text-underline-offset:3px}
.swaps{margin-top:14px;border:1px solid var(--line);border-radius:11px;overflow:hidden;text-align:left}
.swaps button{display:block;width:100%;background:var(--card2);border:none;border-bottom:1px solid var(--line);
  color:var(--text);padding:14px;font-size:14px;cursor:pointer;font-family:var(--sans);text-align:left}
.swaps button:last-child{border-bottom:none}
.swaps button.on{color:var(--acc)}

.wunote{margin:12px 0 0;font-size:13px;color:var(--muted);line-height:1.55}
.wulist{margin-top:20px;border:1px solid var(--line);border-radius:12px;overflow:hidden;text-align:left}
.wu{display:flex;gap:12px;width:100%;background:var(--card);border:none;border-bottom:1px solid var(--line);
  color:var(--text);padding:14px;font-size:13.5px;cursor:pointer;font-family:var(--sans);text-align:left;
  line-height:1.45;align-items:center}
.wu:last-child{border-bottom:none}
.wu i{flex:0 0 26px;height:26px;border-radius:8px;border:1px solid var(--line);display:flex;align-items:center;
  justify-content:center;font-family:var(--mono);font-size:11px;color:var(--muted);font-style:normal}
.wu.on i{background:var(--acc);border-color:var(--acc);color:var(--accText)}
.wu.on span{color:var(--muted)}

.dots{display:flex;justify-content:center;gap:8px;margin:24px 0 4px;flex-wrap:wrap}
.dot{min-width:44px;height:44px;border-radius:11px;background:var(--card);border:1px solid var(--line);
  color:var(--muted);font-family:var(--mono);font-size:13.5px;cursor:default;padding:0 8px}
.dot.done{background:var(--acc);border-color:var(--acc);color:var(--accText);cursor:pointer}
.dot.now{border-color:var(--acc);color:var(--acc)}
.dot.editing{box-shadow:0 0 0 2px var(--bg),0 0 0 4px var(--acc)}

.stepper{display:flex;align-items:center;justify-content:center;gap:8px;margin-top:22px}
.stepper button{width:62px;height:74px;border-radius:14px;background:var(--card);border:1px solid var(--line);
  color:var(--text);font-size:28px;line-height:1;cursor:pointer}
.stepper button:active{background:var(--card2)}
.num{flex:1;max-width:160px}
.num b{display:block;font-family:var(--mono);font-size:50px;font-weight:600;letter-spacing:-.04em;line-height:1}
.num span{display:block;font-size:10.5px;color:var(--muted);font-family:var(--mono);letter-spacing:.1em;
  text-transform:uppercase;margin-top:5px}
.wrow{display:flex;align-items:center;justify-content:center;gap:8px;margin-top:14px}
.wrow button{width:50px;height:50px;border-radius:12px;background:var(--card);border:1px solid var(--line);
  color:var(--muted);font-size:21px;line-height:1;cursor:pointer}
.wrow>span{flex:1;max-width:172px;font-family:var(--mono);font-size:19px;color:var(--acc)}
.wrow em{display:block;font-style:normal;font-size:9.5px;color:var(--muted);letter-spacing:.06em;margin-top:3px}

.ibox{margin-top:24px;padding:22px;background:var(--card);border:1px solid var(--line);border-radius:14px}
.ibox b{display:block;font-family:var(--mono);font-size:17px;color:var(--acc);line-height:1.4}
.ibox p{margin:12px 0 0;font-size:13px;color:var(--muted);line-height:1.55;text-align:left}
.iphase{font-family:var(--mono);font-size:12px;letter-spacing:.22em;color:var(--muted)}
.iphase.work{color:var(--acc)}
.itime{font-family:var(--mono);font-size:60px;font-weight:600;letter-spacing:-.04em;margin-top:8px;
  font-variant-numeric:tabular-nums}
.iround{font-family:var(--mono);font-size:11.5px;color:var(--muted);margin-top:8px;letter-spacing:.08em}
.ghost{margin-top:18px;background:none;border:1px solid var(--line);color:var(--muted);border-radius:10px;
  padding:11px 18px;font-size:12.5px;cursor:pointer;font-family:var(--sans)}
.editrow{display:flex;gap:10px;justify-content:center;margin-top:14px}
.editrow button{background:none;border:none;color:var(--muted);font-size:12.5px;cursor:pointer;
  font-family:var(--sans);text-decoration:underline;text-underline-offset:3px}

.info{margin-top:18px;background:none;border:none;color:var(--muted);font-size:12.5px;cursor:pointer;
  font-family:var(--sans);text-decoration:underline;text-underline-offset:3px;display:inline-block}
.detail{margin-top:12px;text-align:left;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden}
.detail div{display:flex;gap:12px;padding:12px 14px;border-bottom:1px solid var(--line);font-size:12.5px;
  color:var(--muted);line-height:1.5}
.detail div:last-child{border-bottom:none}
.detail b{flex:0 0 46px;font-family:var(--mono);font-size:9.5px;letter-spacing:.1em;text-transform:uppercase;
  color:var(--acc);padding-top:2px;font-weight:500}
.skip{margin-top:22px;background:none;border:none;color:#626B5C;font-size:12px;cursor:pointer;font-family:var(--sans)}

.veil{position:absolute;inset:0;background:rgba(10,12,9,.72);display:flex;align-items:center;
  justify-content:center;padding:24px;z-index:5}
.ask{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:20px;max-width:340px;width:100%}
.ask.inline{margin-top:34px;max-width:none}
.ask p{margin:0 0 16px;font-size:13.5px;color:var(--text);line-height:1.55}
.dangerYes{background:#8A2F2F;border:none;color:#fff;border-radius:10px;padding:12px 20px;font-size:13px;
  cursor:pointer;font-family:var(--sans);margin-right:8px}

/* calendar */
.cal{margin-top:20px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px}
.calhead{display:flex;align-items:center;justify-content:space-between;margin-bottom:14px}
.calhead span{font-size:15px;font-weight:700;letter-spacing:-.01em}
.calhead button{background:var(--card2);border:1px solid var(--line);color:var(--text);width:36px;height:36px;
  border-radius:10px;font-size:17px;line-height:1;cursor:pointer}
.calgrid{display:grid;grid-template-columns:repeat(7,1fr);gap:4px}
.caldow span{text-align:center;font-family:var(--mono);font-size:9.5px;color:var(--muted);
  letter-spacing:.08em;padding-bottom:6px}
.calcell{aspect-ratio:1;border-radius:9px;background:var(--card2);position:relative;display:flex;
  align-items:flex-start;justify-content:flex-start;padding:5px 0 0 6px}
.calcell.empty{background:none}
.calcell b{font-family:var(--mono);font-size:10.5px;font-weight:500;color:var(--muted)}
.calcell.today{box-shadow:inset 0 0 0 1.5px var(--chalk)}
.calcell.today b{color:var(--text)}
.calmarks{position:absolute;left:6px;right:6px;bottom:5px;display:flex;gap:3px}
.calmarks em{width:6px;height:6px;border-radius:50%;background:var(--p);display:block}
.calsum{margin:14px 0 0;font-size:12px;color:var(--muted);font-family:var(--mono)}
.legendrow{display:flex;gap:14px;flex-wrap:wrap;margin-top:12px}
.legendrow span{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--muted)}
.legendrow em{width:8px;height:8px;border-radius:50%;background:var(--p);display:block}

.yearstats{display:flex;gap:26px;margin:0 0 16px}
.yearstats b{display:block;font-family:var(--mono);font-size:26px;font-weight:600;letter-spacing:-.03em}
.yearstats span{display:block;font-size:10.5px;color:var(--muted);margin-top:2px}
.grid{display:flex;flex-direction:column;gap:5px}
.qrow{display:grid;grid-template-columns:repeat(13,1fr);gap:5px}
.cell{aspect-ratio:1;border-radius:3px;background:var(--card);border:1px solid var(--line)}
.cell.f1{background:rgba(242,240,232,.22);border-color:transparent}
.cell.f2{background:rgba(242,240,232,.5);border-color:transparent}
.cell.f3{background:var(--chalk);border-color:var(--chalk)}
.cell.dl{border-style:dashed;border-color:#5A6055}
.cell.now{box-shadow:0 0 0 2px var(--bg),0 0 0 3px var(--chalk)}

.waist{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px}
.waist p{margin:0 0 14px;font-size:13px;color:var(--muted);line-height:1.55}
.waist b{color:var(--green)}
.waistin{display:flex;gap:8px}
.waistin input{flex:0 0 110px;background:var(--card2);border:1px solid var(--line);border-radius:10px;
  color:var(--text);font-family:var(--mono);font-size:16px;padding:12px;outline:none;-webkit-appearance:none}
.waistin input::placeholder{color:#565E51}
.waistin input:focus{border-color:var(--chalk)}
.waistin button{background:none;border:1px solid var(--line);color:var(--text);border-radius:10px;
  padding:0 20px;font-size:13px;cursor:pointer;font-family:var(--sans)}
.waistout{margin-top:14px;padding-top:14px;border-top:1px solid var(--line);display:flex;align-items:baseline;gap:10px}
.waistout b{font-family:var(--mono);font-size:22px;color:var(--text)}
.waistout em{font-style:normal;font-size:12px;color:var(--green)}

.hist{background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden}
.hrow{display:flex;align-items:center;gap:12px;padding:13px 14px;border-bottom:1px solid var(--line)}
.hrow:last-child{border-bottom:none}
.tag{font-family:var(--mono);font-size:10px;color:var(--p);background:var(--card2);padding:5px 8px;
  border-radius:6px;white-space:nowrap;border-left:2.5px solid var(--p)}
.hmid{flex:1;display:flex;flex-direction:column;gap:3px}
.hmid b{font-size:13px;font-weight:600}
.hmid em{font-style:normal;font-family:var(--mono);font-size:10.5px;color:var(--muted)}
.hrow>button{background:none;border:none;color:#565E51;font-size:14px;cursor:pointer;padding:6px}
.empty{font-size:13px;color:var(--muted)}
.danger{margin-top:34px;background:none;border:1px solid var(--line);color:var(--muted);border-radius:10px;
  padding:13px;width:100%;font-size:12.5px;cursor:pointer;font-family:var(--sans)}

.datarow{display:flex;gap:8px}
.datarow button,.datarow label{flex:1;background:var(--card);border:1px solid var(--line);color:var(--text);
  border-radius:10px;padding:13px;font-size:12.5px;cursor:pointer;font-family:var(--sans);text-align:center}
.datanote{margin:10px 0 0;font-size:12px;color:var(--muted);line-height:1.5}

.why{margin-top:22px}
.why>div{padding:18px 0;border-bottom:1px solid var(--line)}
.why>div:last-child{border-bottom:none}
.why b{display:block;font-size:15px;font-weight:700;letter-spacing:-.015em;margin-bottom:8px}
.why p{margin:0;font-size:13.5px;line-height:1.6;color:var(--muted)}

.tabs{display:flex;border-top:1px solid var(--line);flex:none;background:var(--bg);
  padding-bottom:env(safe-area-inset-bottom)}
.tabs button{flex:1;background:none;border:none;color:var(--muted);padding:16px 0 18px;font-size:13px;
  cursor:pointer;font-family:var(--sans);position:relative}
.tabs button.on{color:var(--text);font-weight:650}
.tabs button.on::before{content:'';position:absolute;top:-1px;left:50%;transform:translateX(-50%);
  width:30px;height:2px;background:var(--chalk)}
.toast{position:absolute;left:18px;right:18px;bottom:84px;background:var(--card2);border:1px solid var(--line);
  border-radius:11px;padding:14px;font-size:13.5px;text-align:center;box-shadow:0 12px 32px rgba(0,0,0,.55);z-index:6}
@media (prefers-reduced-motion: reduce){.app *{transition:none!important}}
`}</style>);
}
