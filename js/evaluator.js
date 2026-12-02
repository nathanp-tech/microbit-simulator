// Automatic checking of a challenge: the program runs on a fresh simulated micro:bit, a test script presses the
// buttons, shakes the board, changes the light or the temperature… and looks at what the board shows.
'use strict';

const TEST_REAL_MS = 4000; // a test that takes longer than this (real time) stops: endless loop without pause

class Tester {
  constructor(prog, seed = 1) {
    this.prog = prog;
    this.mb = new Microbit({ seed });
    this.started = performance.now();
    try {
      this.mb.load(prog.code, { variables: JSON.parse(JSON.stringify(prog.variables || {})) });
    } catch (e) {
      this.loadError = e.message;
      this.mb.running = false;
    }
  }
  get t() { return this.mb.now; }
  wait(ms) {
    const end = this.mb.now + ms;
    while (this.mb.now < end) {
      if (performance.now() - this.started > TEST_REAL_MS) { this.timedOut = true; this.mb.now = end; this.mb.running = false; return this; }
      this.mb.advance(Math.min(200, end - this.mb.now), 400);
    }
    return this;
  }
  // the last time something was shown (a new picture, or a show block run)
  lastShown() { const f = this.mb.frames, l = this.mb.log; return Math.max(f.length ? f[f.length - 1].t : 0, l.length ? l[l.length - 1].t : 0); }
  // waits until the board has finished showing things (nothing new for quietMs), at most maxMs: a word that scrolls
  // before the number, a pause then clear screen… are all waited for, whatever the way the program is written
  settle(quietMs = 1000, maxMs = 10000) {
    const end = this.mb.now + maxMs;
    while (this.mb.now < end && !this.timedOut) {
      this.wait(200);
      if (this.mb.now - this.lastShown() >= quietMs && !this.busy()) break;
    }
    return this;
  }
  // "on start" or a button / shake handler is still running (a pause before the clear screen…)
  busy() { return !this.mb.mainDone || Object.values(this.mb.handlers || {}).some((h) => h.running || h.queue.length); }
  // the last picture shown after t0 (from the show blocks, even if the screen was cleared after)
  lastImage(t0 = 0, t1 = Infinity) { const im = this.images(t0, t1); return im.length ? im[im.length - 1] : null; }
  click(b, after = 0) { this.mb.buttonDown(b); this.wait(100); this.mb.buttonUp(b); return this.wait(after); }
  shake(after = 0) { this.mb.doGesture('Shake'); return this.wait(after); }
  gesture(g, after = 0) { this.mb.doGesture(g); return this.wait(after); }
  setLight(v) { this.mb.light = v; return this; }
  setTemp(v) { this.mb.temperature = v; return this; }
  setHeading(v) { this.mb.heading = v; return this; }
  setSound(v) { this.mb.setSoundLevel(v); return this; }

  // ---- what was shown ----
  log(t0 = 0, t1 = Infinity) { return this.mb.log.filter((e) => e.t >= t0 && e.t <= t1); }
  texts(t0 = 0, t1 = Infinity) { return this.log(t0, t1).filter((e) => e.kind === 'text' || e.kind === 'number').map((e) => String(typeof e.value === 'number' ? numStr(e.value) : e.value)); }
  numbers(t0 = 0, t1 = Infinity) {
    return this.log(t0, t1).flatMap((e) => (e.kind === 'number' ? [Number(e.value)] : e.kind === 'text' ? (String(e.value).match(/-?\d+(\.\d+)?/g) || []).map(Number) : []));
  }
  sawText(re, t0 = 0, t1 = Infinity) { return this.texts(t0, t1).some((s) => (re instanceof RegExp ? re.test(s) : s.toUpperCase().includes(String(re).toUpperCase()))); }
  // images shown with show leds / show icon / show arrow / show image
  images(t0 = 0, t1 = Infinity) { return this.log(t0, t1).filter((e) => ['leds', 'icon', 'arrow', 'image'].includes(e.kind)).map((e) => (e.kind === 'icon' ? patternKey(ICONS[e.value]) : e.kind === 'arrow' ? patternKey(ARROWS[e.value]) : e.value)).filter((k) => k && k.includes('1')); }
  frames(t0 = 0, t1 = Infinity) {
    const fr = this.mb.frames;
    const out = [];
    for (let i = 0; i < fr.length; i++) {
      const next = fr[i + 1] ? fr[i + 1].t : Infinity;
      if (next > t0 && fr[i].t <= t1) out.push({ t: fr[i].t, until: next, img: fr[i].img });
    }
    return out;
  }
  sawPattern(pattern, t0 = 0, t1 = Infinity) { const k = patternKey(pattern); return this.frames(t0, t1).some((f) => f.img === k); }
  firstPatternTime(pattern, t0 = 0, t1 = Infinity) { const k = patternKey(pattern); const f = this.frames(t0, t1).find((x) => x.img === k && x.t >= t0); return f ? f.t : null; }
  screen() { return this.mb.leds.map((v) => (v > 0 ? '1' : '0')).join(''); }
  litCount() { return this.mb.leds.filter((v) => v > 0).length; }
  uses(type) { return (this.prog.blockTypes || []).includes(type); }
  count(type) { return (this.prog.blockTypes || []).filter((t) => t === type).length; }
}
// Swiss grade from a percentage: 1 to 6, linear (60 % → 4), rounded to the half point
function swissGrade(pct) { return Math.round((1 + 5 * pct / 100) * 2) / 2; }
const patternKey = (p) => (p ? String(p).replace(/\s/g, '').split('').map((c) => (c === '#' ? '1' : '0')).join('') : '');
const FULL = '1'.repeat(25), EMPTY = '0'.repeat(25);

// Runs every criterion of a challenge (each one on a fresh micro:bit). Returns { score, criteria }.
function evaluateChallenge(ch, prog) {
  if (ch.quiz) return null;
  const probe = new Tester(prog);
  if (probe.loadError) {
    const c = [{ label: 'Your program cannot run: ' + probe.loadError, points: 0, max: 1, ok: false }];
    return { score: 0, criteria: c, trials: [{ score: 0, criteria: c }] };
  }
  const criteria = [];
  // Event challenges: a forever loop that shows things by itself (without the button or the shake) is not an answer
  const quiet = !ch.quietCheck || ch.quietCheck((seed = 1) => new Tester(prog, seed));
  for (const test of ch.tests) {
    // shows things without waiting for the event: 0, or a part (quietPart) when the right thing is shown all the time
    if (!quiet && !test.always && !ch.quietPart) { criteria.push({ label: test.label, points: 0, max: test.points, ok: false }); continue; }
    let points = 0, detail = '';
    try {
      const r = test.run((seed = 1) => new Tester(prog, seed), prog);
      if (typeof r === 'number') points = Math.max(0, Math.min(test.points, Math.round(r * test.points)));
      else if (r && typeof r === 'object') { points = r.ok ? test.points : Math.round((r.part || 0) * test.points); detail = r.detail || ''; }
      else points = r ? test.points : 0;
    } catch (e) {
      detail = e.message;
    }
    if (!quiet && !test.always) { points = Math.round(points * ch.quietPart); if (points) detail = (detail ? detail + ', ' : '') + 'half marks: it must wait for the button'; }
    criteria.push({ label: test.label + (detail ? ` (${detail})` : ''), points, max: test.points, ok: points === test.points });
  }
  if (ch.quietCheck) criteria.push({ label: ch.quietLabel, points: 0, max: 0, ok: quiet });
  const max = criteria.reduce((a, c) => a + c.max, 0);
  const pts = criteria.reduce((a, c) => a + c.points, 0);
  return { score: max ? Math.round(pts / max * 100) : 0, criteria, trials: [{ score: max ? Math.round(pts / max * 100) : 0, criteria }] };
}

// Program of a workspace for the checker (also used by the teacher page, with a headless workspace)
function programForCheck(ws) {
  const p = generateProgram(ws);
  const types = [];
  for (const top of runnableTops(ws)) for (const b of top.getDescendants(false)) if (b.isEnabled() && !b.isShadow()) types.push(b.type);
  p.blockTypes = types;
  return p;
}
function programFromState(state) {
  const ws = new Blockly.Workspace();
  try {
    Blockly.serialization.workspaces.load(state || { blocks: { blocks: [] } }, ws);
    return programForCheck(ws);
  } finally { ws.dispose(); }
}

// Quizzes: answers -> score
function gradeQuiz(ch, answers) {
  const criteria = ch.questions.map((q, i) => {
    const given = answers ? answers[i] : null;
    let pts;
    if (q.multi) {
      // tick all the right ones: +1 per right tick, −1 per wrong tick (never below 0)
      const g = Array.isArray(given) ? given : [];
      const hits = g.filter((k) => q.answer.includes(k)).length, wrong = g.length - hits;
      pts = Math.max(0, (hits - wrong) / q.answer.length);
    } else if (q.open) pts = openRight(q, given) ? 1 : 0;
    else pts = given === q.answer ? 1 : 0;
    return { label: `${i + 1}. ${q.q}`, points: Math.round(pts * 100) / 100, max: 1, ok: pts === 1, given };
  });
  const pts = criteria.reduce((a, c) => a + c.points, 0);
  const score = Math.round(pts / ch.questions.length * 100);
  return { score, criteria, trials: [{ score, criteria }] };
}

// ---------- Marks of a test ----------
// Each challenge and each quiz question has its marks (ch.marks, q.marks). The automatic marks come from the check
// (score % × marks) or from the answer, rounded to half marks. The teacher can change any mark (res.marks[key]).
const halfMark = (x) => Math.round(x * 2) / 2;
const chMarks = (ch) => (ch.quiz ? ch.questions.reduce((a, q) => a + (q.marks || 1), 0) : ch.marks || 4);
// "5 marks", or "5 bonus marks" for a bonus part (not counted in the maximum: a student gets 100 % without it)
const marksLabel = (ch) => `${chMarks(ch)}${ch.bonus ? ' bonus' : ''} mark${chMarks(ch) === 1 ? '' : 's'}`;
function examItems(challengeIds) {
  const items = [];
  for (const id of challengeIds) {
    const ch = CHALLENGES.find((c) => c.id === id);
    if (!ch) { items.push({ key: id, chId: id, q: null, label: id, short: id, max: 0 }); continue; }
    if (ch.quiz) ch.questions.forEach((q, i) => items.push({ key: `${id}#${i}`, chId: id, q: i, label: `Quiz ${i + 1}: ${q.q}`, short: `Q${i + 1}`, max: q.marks || 1 }));
    else items.push({ key: id, chId: id, q: null, label: ch.title + (ch.bonus ? ' (bonus)' : ''), short: ch.title, max: ch.marks || 4, bonus: !!ch.bonus });
  }
  return items;
}
// res: { challenges: { id: { score, program } }, marks: { key: number } } (an exam result, or the slots of the blank test)
function markSheet(challengeIds, res) {
  const chs = (res && res.challenges) || {}, over = (res && res.marks) || {};
  const quizCache = {};
  const items = examItems(challengeIds).map((it) => {
    const c = chs[it.chId];
    let auto = 0;
    // the AI mark when there is one (a program, a typed answer), else the checks / the answer key
    let tests = null, ai = null;
    // a program: the AI read the program and the checks
    if (c && it.q === null) {
      auto = tests = halfMark((Number(c.score) || 0) / 100 * it.max);
      const a = res && res.ai && res.ai[it.chId];
      if (a && typeof a.mark === 'number' && !(c.at > a.at)) auto = ai = Math.max(0, Math.min(it.max, halfMark(a.mark)));
    }
    if (c && it.q !== null) {
      const ch = CHALLENGES.find((x) => x.id === it.chId);
      const answers = (c.program && c.program.answers) || [];
      const g = quizCache[it.chId] || (quizCache[it.chId] = gradeQuiz(ch, answers));
      auto = tests = halfMark(g.criteria[it.q].points * it.max);
      const a = ch.questions[it.q].open && res && res.ai && res.ai[it.key];  // a typed answer read by the AI
      if (a && typeof a.mark === 'number' && !(c.at > a.at)) auto = ai = Math.max(0, Math.min(it.max, halfMark(a.mark)));
    }
    const has = Object.prototype.hasOwnProperty.call(over, it.key) && over[it.key] !== null;
    return { ...it, submitted: !!c, auto, tests, ai, mark: has ? Number(over[it.key]) : auto, changed: has };
  });
  // a bonus part is not in the maximum: its marks make up for marks lost elsewhere, up to the maximum (100 %)
  const max = items.filter((i) => !i.bonus).reduce((a, i) => a + i.max, 0);
  const raw = items.reduce((a, i) => a + i.mark, 0), bonus = items.filter((i) => i.bonus).reduce((a, i) => a + i.mark, 0);
  const total = Math.min(max, raw);
  const pct = max ? Math.round(total / max * 100) : 0;
  return { items, total, max, pct, grade: swissGrade(pct), raw, bonus };
}

// ---------- 🤖 Marked by the AI? ----------
// What the AI can mark in a result (each program handed in, each typed answer) and how much of it it has marked
// (a part handed in again after the AI marking counts as not marked). { todo, done, at: the latest AI marking }
function aiStatus(challengeIds, res) {
  let todo = 0, done = 0, at = 0;
  const ai = (res && res.ai) || {};
  for (const id of challengeIds) {
    const ch = CHALLENGES.find((c) => c.id === id), c = res && res.challenges && res.challenges[id];
    if (!ch || !c || !c.program) continue;
    const keys = ch.quiz ? ch.questions.map((q, i) => (q.open && typeof (c.program.answers || [])[i] === 'string' && c.program.answers[i].trim() ? `${id}#${i}` : null)).filter(Boolean) : [id];
    for (const k of keys) {
      todo++;
      if (ai[k] && !(c.at > ai[k].at)) { done++; at = Math.max(at, ai[k].at || 0); }
    }
  }
  return { todo, done, at };
}
// the little 🤖 next to a student: marked by the AI (all of it), partly, or nothing (no icon)
function aiIcon(st) {
  if (!st || !st.done) return '';
  const when = new Date(st.at * 1000).toLocaleString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return st.done >= st.todo
    ? `<span class="ai-icon" title="Marked by the AI on ${when} (${st.done} part${st.done > 1 ? 's' : ''}: programs and typed answers)">🤖</span>`
    : `<span class="ai-icon part" title="Partly marked by the AI (${st.done} of ${st.todo}, last on ${when}): click 🤖 AI marking again for the rest">🤖</span>`;
}

// ---------- Grade out of 7: grade boundaries, the same for all the classes of a test ----------
// The standard boundaries (% of the marks needed for 2, 3, 4, 5, 6, 7) are lowered when the test was hard for everybody:
// the best 10 % of ALL the classes should reach 90 % of the marks; if they reach less, every boundary is lowered in the
// same proportion (never below half). The teacher can type other boundaries (exam.bounds, the same for all classes).
const BOUNDS_PCT = [25, 40, 50, 60, 70, 80];
const doneResults = (results) => results.filter((r) => r && Object.keys(r.challenges || {}).length + Object.keys(r.marks || {}).length > 0);
const examMax = (exam) => examItems(exam.challenges).filter((i) => !i.bonus).reduce((a, i) => a + i.max, 0);
function suggestBounds(totals, max) {
  const t = totals.slice().sort((a, b) => b - a);
  const k = Math.max(1, Math.ceil(t.length * 0.1));
  const top = t.length ? t.slice(0, k).reduce((a, b) => a + b, 0) / k : 0.9 * max;
  const scale = Math.max(0.5, Math.min(1, max ? top / (0.9 * max) : 1));
  return { bounds: BOUNDS_PCT.map((p) => halfMark(p / 100 * max * scale)), scale, top, n: t.length };
}
const gradeOf = (total, bounds) => bounds.reduce((g, b, i) => (total >= b ? i + 2 : g), 1);
// the boundaries of a test: the teacher's, else lowered from the raw totals of every class (pool), else of this class
function examBounds(exam, results, pool) {
  if (Array.isArray(exam.bounds) && exam.bounds.length === 6) return { bounds: exam.bounds, manual: true };
  const totals = pool || doneResults(results).map((r) => markSheet(exam.challenges, r).total);
  return { ...suggestBounds(totals, examMax(exam)), manual: false };
}
// grades of the results of one exam: { studentId: grade }
function examGrades(exam, results, pool) {
  const { bounds } = examBounds(exam, results, pool);
  return Object.fromEntries(doneResults(results).map((r) => [r.studentId, gradeOf(markSheet(exam.challenges, r).total, bounds)]));
}
// the raw totals of every class that took the same test (the latest test of each class with the same parts); own: the
// results of this exam as the teacher sees them now (replayed, marks changed)
const sameTest = (a, b) => a.challenges.join() === b.challenges.join();
function poolTotals(exam, others, own) {
  const t = doneResults(own).map((r) => markSheet(exam.challenges, r).total);
  for (const o of others) if (o.exam.id !== exam.id) t.push(...doneResults(o.results || []).map((r) => markSheet(o.exam.challenges, r).total));
  return t;
}
