// Teacher dashboard: live class view, remote validation, details per student, difficulty report.
'use strict';

const $ = (id) => document.getElementById(id);
// Numbers and states written by a student's browser are forced to what they should be (never shown as HTML).
const nb = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
const okStatus = (st) => (['locked', 'open', 'passed', 'validated'].includes(st) ? st : 'locked');
const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const T = {
  code: localStorage.getItem('mbsim.teacherCode') || '',
  live: [], serverNow: 0, liveTimer: null, help: [], classctl: {}, roster: null,
  files: [], // full progress files (with programs)
  viewWs: null,
};

// Progress dots: one per challenge, click to see the student's code for that challenge.
const STATUS_TEXT = { locked: 'locked', open: 'in progress', passed: 'passed', validated: 'passed' };
// The tests of a student, per part (the latest test that has this part): from the live snapshot (examParts) or a full
// work file (exams)
function examPartsOf(s) {
  if (s.examParts) return s.examParts;
  return Object.fromEntries(Object.entries(s.exams || {}).map(([eid, e]) => [eid, { title: e.title, startedAt: e.startedAt, done: !!e.done,
    slots: Object.fromEntries(Object.entries(e.slots || {}).map(([cid, sl]) => [cid, { c: sl.checks || 0, b: sl.best, p: !!(sl.program || sl.answers) }])) }]));
}
function partStatus(s, c) {
  const parts = examPartsOf(s);
  const found = Object.entries(parts).filter(([, e]) => e.slots && e.slots[c.id] && (e.slots[c.id].c || e.slots[c.id].p))
    .sort((a, b) => (b[1].startedAt || 0) - (a[1].startedAt || 0))[0];
  const e = s.challenges && s.challenges[c.id];
  if (found) {
    const [eid, ex] = found, sl = ex.slots[c.id];
    return { st: sl.c ? 'validated' : 'open', slot: eid + '-' + c.id, text: `${ex.title || 'Test'}: ${sl.c ? `submitted${nb(sl.b) !== null ? ' · best ' + nb(sl.b) + ' %' : ''}` : 'started, not submitted yet'}` };
  }
  const st = okStatus(e && e.status);
  return { st, slot: c.id, text: STATUS_TEXT[st] + (e && nb(e.bestScore) !== null ? ' · best ' + nb(e.bestScore) + ' %' : '') };
}
const partsDone = (s) => CHALLENGES.filter((c) => partStatus(s, c).st === 'validated').length;
function dotsHtml(s, ref) {
  const now = s.live && s.live.exam ? s.live.exam.challenge : s.mode !== 'free' ? s.current : null;
  return '<span class="dots">' + CHALLENGES.map((c, i) => {
    const p = partStatus(s, c);
    const gap = i && CHALLENGES[i - 1].cat !== c.cat ? '<span class="dot-gap"></span>' : '';
    const tip = `${categoryOf(c).icon} ${c.title}: ${p.text} · click to see the code`;
    return `${gap}<button class="dot ${p.st}${now === c.id ? ' cur' : ''}" data-dot="${esc(ref)}" data-ch="${esc(p.slot)}" title="${esc(tip)}"></button>`;
  }).join('') + '</span>';
}

// A browser sends news at least every 15 s (class server) or 20 s (online): 45 s without news = offline.
const ONLINE_SECONDS = 60; // online, a browser says "I am here" every 30 s
const isOnline = (s) => T.serverNow - (s.receivedAt || 0) <= ONLINE_SECONDS && !(s.live && s.live.status === 'left');
function liveStatus(s) {
  const age = T.serverNow - (s.receivedAt || 0);
  const cur = s.challenges && s.challenges[s.current];
  const ex = s.live && s.live.exam;
  if (ex && ex.practice && age <= ONLINE_SECONDS && s.live.status !== 'left') return { cls: '', text: ex.over || ex.done ? '🧪 Blank test finished' : `🧪 Blank test · ${esc(chShort(ex.challenge))}` };
  if (ex && !ex.practice && !ex.over && !ex.done && (ex.away || age > ONLINE_SECONDS || s.live.status === 'left')) {
    const why = ex.away ? 'NOT on the test page' : 'test page closed';
    return { cls: 'away', text: `🚨 ${why}${ex.awayN ? ` <span class="away-n">· left ${ex.awayN}× · ${fmtTime(Math.round((ex.awayMs || 0) / 1000))}</span>` : ''}` };
  }
  if (s.live && s.live.status === 'left') return { cls: 'off', text: '👋 Left' };
  if (age > ONLINE_SECONDS) return { cls: 'off', text: `⚪ Offline (${fmtTime(age)})` };
  if (s.live && s.live.exam) {
    const x = s.live.exam;
    const left = x.awayN ? ` <span class="away-n" title="Left the test page ${x.awayN} time(s), ${fmtTime(Math.round((x.awayMs || 0) / 1000))} in all">⚠️ left ${x.awayN}× · ${fmtTime(Math.round((x.awayMs || 0) / 1000))}</span>` : '';
    if (x.done) return { cls: 'exam', text: '✅ Test submitted' + left };
    if (x.over) return { cls: 'exam', text: '📝 Exam finished' + left };
    if (x.away) return { cls: 'away', text: '🚨 NOT on the test page' + left };
    return { cls: 'exam', text: `📝 Exam · ${esc(chShort(x.challenge))}${s.live.status === 'evaluating' ? ' (sending)' : ''}` + left };
  }
  const st = s.live && s.live.status;
  if (st === 'evaluating') return { cls: '', text: '✅ Checking their answer' };
  return { cls: '', text: '✏️ Programming' };
}

function rowHtml(s, i, stats, source) {
  const a = analyzeStudent(s, stats);
  const cur = s.challenges && s.challenges[s.current];
  const free = s.mode === 'free';
  const modeCell = free ? '🛠️ Free' : '🧭 Challenges';
  const status = source === 'live' ? liveStatus(s) : { cls: '', text: s.lastSavedAt ? new Date(s.lastSavedAt).toLocaleString() : '—' };
  const canValidate = source === 'live' && s.mode === 'guided' && cur && cur.status !== 'validated';
  return `<tr class="${status.cls === 'wait' ? 'waiting' : status.cls === 'away' ? 'away-row' : ''}${flagClass(s.studentId, s.className, s.name)}">
    <td>${source === 'live' && T.help.some((h) => h.studentId === s.studentId) ? '<span class="help-badge" title="Asked for help">🙋</span>' : ''}${source === 'live' ? `<span class="pres ${isOnline(s) ? 'on' : 'off'}" title="${isOnline(s) ? 'Connected now' : 'Not connected now'}"></span>` : ''}<b>${esc(s.name)}</b>${s.className && source !== 'live' ? ` <span class="muted">${esc(s.className)}</span>` : ''}${flagBits(s.studentId, s.name, s.className)}</td>
    <td>${modeCell}</td>
    <td>${dotsHtml(s, source + ':' + i)}<span class="muted">${partsDone(s)} / ${CHALLENGES.length}</span></td>
    <td>${free ? `<button class="linklike" data-dot="${source}:${i}" data-ch="free">free programming</button>` : esc(chShort(s.current))}</td>
    <td>${free ? fmtTime(s.freeTime) : fmtTime(cur && cur.timeSpent)}</td>
    <td>${nb(free ? s.free && s.free.runs : cur && cur.runs) || 0}</td>
    <td>${source === 'live' ? gradeCell(s) : !free && cur && nb(cur.bestScore) !== null ? nb(cur.bestScore) + ' %' : '—'}</td>
    <td class="st ${status.cls}">${status.text}</td>
    <td style="white-space:nowrap">${canValidate ? `<button class="mini" data-validate="${i}" title="Mark this challenge as passed and unlock the next one">Unlock next</button> ` : ''}${source === 'live' ? `<button class="mini primary" data-watch="${i}" title="See their blocks live and run their program">👁 View</button> <button class="mini" data-reset="${i}" title="Clear this student: everything is deleted, they are logged out and start again">↺</button> ` : ''}${source === 'live' ? testButton(s) + corrButton(s) : ''}<button class="mini" data-details="${i}" data-src="${source}">Details</button></td>
  </tr>`;
}
// ▶ Test on a student's row: the latest test of their class for this student only (not done yet, extra time, another
// day): their own time, no password; ⏹ while it runs
function testButton(s) {
  const e = T.latest && T.latest[s.className];
  if (!e) return '';
  const now = Date.now() / 1000;
  if (!s.studentId) { // never connected: it starts when they open 📝 Test (class + name), their minutes from then
    const p = (e.resumes || {})['name:' + nkey(s.name)];
    if (p && p.pending && now < p.until) return `<button class="mini own-time" data-teststop-name="${esc(s.name)}" data-cls="${esc(s.className)}" title="${esc(e.title)}: starts for ${esc(s.name)} when they choose their class and name and click Test (no password), ${p.minutes} min from then. Click to cancel">⏳ ${p.minutes} min · waiting</button> `;
    return `<button class="mini" data-teststart-name="${esc(s.name)}" data-cls="${esc(s.className)}" title="Start &quot;${esc(e.title)}&quot; for ${esc(s.name)} only: it opens when they choose their class and name and click Test (no password), with their own time">▶ Test</button> `;
  }
  const own = (e.resumes || {})[s.studentId];
  if (own && now < own.until) {
    const t = new Date(own.until * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return `<button class="mini own-time" data-teststop="${esc(s.studentId)}" title="${esc(e.title)}: their own time until ${t}. Click to end it now (what they did is kept)">⏹ until ${t}</button> `;
  }
  return `<button class="mini" data-teststart="${esc(s.studentId)}" title="Start &quot;${esc(e.title)}&quot; for ${esc(s.name)} only (not done yet, extra time…): their own time, no password, everything they did is kept">▶ Test</button> `;
}
// ✏️ on a student's row: their correction of the latest test, exactly as they will see it (also before it is shared)
function corrButton(s) {
  const g = s.studentId && (T.grades || {})[s.studentId];
  if (!g) return '';
  const url = `correction.html?e=${encodeURIComponent(g.examId)}&s=${encodeURIComponent(s.studentId)}&preview=1${g.g7 !== undefined ? '&g=' + g.g7 : ''}`;
  return `<button class="mini" data-corr="${esc(url)}" title="${esc(s.name)}'s correction of &quot;${esc(g.title)}&quot;, as they will see it">✏️</button> `;
}
async function testAction(sid, start, fresh) {
  const s = fresh || T.live.find((x) => x.studentId === sid), e = s && T.latest && T.latest[s.className];
  if (!e) return;
  let minutes = 0;
  if (start) {
    const m = prompt(fresh ? `Start "${e.title}" for ${s.name} only.\n\nIt opens when they choose their class and name and click Test (no password). Their time (minutes, from then):`
      : `Start "${e.title}" now for ${s.name} only.\n\nTheir time (minutes):`, '20');
    if (m === null) return;
    minutes = Math.max(1, Math.min(240, Math.round(Number(m)) || 20));
  } else if (!confirm(fresh ? `Cancel the test for ${s.name}?` : `End ${s.name}'s time now? What they did is kept.`)) return;
  try {
    await tpost('api/exam', { action: start ? 'resume' : 'resume-stop', examId: e.id, minutes, ...(fresh ? { newNames: [s.name] } : { studentIds: [sid], names: { [sid]: s.name } }) });
    await refreshGrades(true);
  } catch (err) { alert(err.message); }
}

// ---------- Live class ----------
// Requests that need the teacher code (only asked when the dashboard is opened from another computer).
const tfetch = (url, opts = {}) => fetch(url, { cache: 'no-store', ...opts, headers: { ...(opts.headers || {}), 'X-Teacher-Code': T.code } });

async function startLive() {
  try {
    const r = await tfetch('api/progress');
    if (r.status === 403 || r.status === 401) {
      $('codeRow').hidden = false;
      if (T.code) $('codeMsg').textContent = T.hosted ? 'Wrong code. It is the TEACHER_CODE you set in Vercel.' : 'Wrong code. The code is shown in the server window on the teacher\'s computer.';
      setTimeout(() => $('tcode').focus(), 50);
      return;
    }
    if (!r.ok) throw new Error('no server');
    $('loginCard').hidden = true;
    $('liveArea').hidden = false;
    showServerInfo(); // now with the teacher password: the class code is in the link
    await loadTeacherRoster(); // the class lists need the password too: load them again now
    await refreshLive();
    clearInterval(T.liveTimer);
    // every 3 s with the class server, every 5 s online (database quota)
    // not while the tab is hidden: a dashboard left open in the background would use the database for nothing
    const loop = () => { T.liveTimer = setTimeout(async () => { if (!document.hidden) await refreshLive(); loop(); }, T.hosted ? 5000 : 3000); };
    clearTimeout(T.liveTimer);
    loop();
  } catch (e) {
    $('serverInfo').innerHTML = `<p>⚠️ The live dashboard needs the class server. On this computer, run <code>python3 server.py</code> (or double-click <code>start.command</code>) and open this page from the address it shows. You can still use <b>Report from saved files</b>.</p>`;
  }
}

async function refreshLive() {
  try {
    const r = await tfetch('api/progress');
    const data = await r.json();
    T.live = (data.students || []).sort(byClassThenName);
    T.serverNow = data.now;
    T.help = (data.help || []).sort((a, b) => a.since - b.since);
    T.classctl = data.classctl || {};
    renderHelpQueue();
    renderLive();
    voiceAlerts();
    refreshGrades();
    autoBackupExams();
    $('liveStatus').textContent = '● Live · updated ' + new Date().toLocaleTimeString();
    $('liveStatus').classList.add('on');
  } catch (e) {
    $('liveStatus').textContent = '⚠️ Server unreachable';
    $('liveStatus').classList.remove('on');
  }
}

// ---------- 🔊 Voice alert: say it out loud when a student leaves the exam page (can be turned off) ----------
const VOICE_KEY = 'mbsim.voiceAlerts';
const voiceOn = () => { try { return localStorage.getItem(VOICE_KEY) !== 'off'; } catch (e) { return true; } };
function renderVoiceButton() {
  const b = $('btnVoice');
  if (!b) return;
  const on = voiceOn();
  b.textContent = on ? '🔊 Voice alerts on' : '🔇 Voice alerts off';
  b.classList.toggle('on', on);
}
function say(text) {
  if (!voiceOn() || !window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-GB';
  u.rate = 1;
  speechSynthesis.speak(u);
}
// once per departure: a new count of "left the page", or the page closed during the exam
function voiceAlerts() {
  T.announced = T.announced || new Set();
  const first = !T.voiceReady;
  for (const s of T.live) {
    const ex = s.live && s.live.exam;
    if (!ex || ex.practice || ex.over || ex.done) continue;
    const st = liveStatus(s);
    if (st.cls !== 'away') continue;
    const key = `${s.studentId}:${ex.id}:${ex.awayN || 0}:${ex.away ? 'away' : 'closed'}`;
    if (T.announced.has(key)) continue;
    T.announced.add(key);
    if (!first) say(ex.away ? `${s.name} left the exam page` : `${s.name} closed the exam page`);
  }
  T.voiceReady = true; // what was already happening when the dashboard opened is not announced
}

// ---------- Test grades: the latest test of each class, with the marks changed by the teacher ----------
async function refreshGrades(force) {
  if (!force && Date.now() - (T.gradesAt || 0) < 20000) return;
  T.gradesAt = Date.now();
  try {
    const d = await (await tfetch('api/exams')).json();
    const latest = {};
    for (const e of d.exams || []) if (!latest[e.className] || e.startedAt > latest[e.className].startedAt) latest[e.className] = e;
    const grades = {};
    T.boundsGroups = [];
    T.latest = latest; // the latest test of each class (▶ Test on a student's row)
    const all = await Promise.all(Object.values(latest).map(async (e) => ({ exam: e, results: ((await (await tfetch('api/exam/results?examId=' + encodeURIComponent(e.id))).json()).results) || [] })));
    for (const { exam: e, results } of all) {
      // the grade boundaries come from the raw totals of every class that took the same test
      const g7 = examGrades(e, results, poolTotals(e, all.filter((o) => sameTest(o.exam, e)), results));
      for (const res of results) grades[res.studentId] = { ...markSheet(e.challenges, res), g7: g7[res.studentId], title: e.title, examId: e.id, className: e.className, ai: aiStatus(e.challenges, res) };
      // one boundaries panel per test (the classes that took the same test share it)
      if (!T.boundsGroups.some((gr) => sameTest(gr.exam, e))) {
        const same = all.filter((o) => sameTest(o.exam, e));
        const pool = poolTotals(e, same, results);
        T.boundsGroups.push({ exam: e, classes: same.map((o) => ({ name: o.exam.className, n: doneResults(o.results).length })), pool, bd: examBounds(e, results, pool), max: examMax(e) });
      }
    }
    T.grades = grades;
    await loadFlags();
    renderBounds();
    renderLive();
  } catch (e) { /* next time */ }
}
// ---------- 🏷 The teacher's marks on students: a colour for the row and a short note (left to check…) ----------
const FLAG_COLORS = [['yellow', '#ffe58a'], ['orange', '#ffc27a'], ['red', '#ff9e9e'], ['green', '#9fe0aa'], ['blue', '#9cc8ff'], ['purple', '#c9b3ff']];
async function loadFlags() { try { T.flags = (await (await tfetch('api/flags')).json()).flags || {}; } catch (e) { /* next time */ } }
// the key of a mark: the class and the name (also for a student who never connected), else the student id
const flagKey = (sid, cls, name) => (name && cls ? `name:${cls}:${nkey(name)}` : sid || '');
const flagOf = (sid, cls, name) => (T.flags && ((name && cls && T.flags[flagKey(null, cls, name)]) || (sid && T.flags[sid]))) || null;
const flagClass = (sid, cls, name) => { const f = flagOf(sid, cls, name); return f && f.color ? ' flag-' + f.color : ''; };
// next to the name: the 🏷 button, and the note under it
function flagBits(sid, name, cls) {
  const key = flagKey(sid, cls, name);
  if (!key) return '';
  const f = flagOf(sid, cls, name);
  return ` <button class="flag-btn${f ? ' on' : ''}" data-flag="${esc(key)}" data-fsid="${esc(sid || '')}" data-fname="${esc(name || '')}" title="${f && f.note ? esc(f.note) + ' · click to change' : 'Colour this row / add a note (left to check…)'}">🏷</button>${f && f.note ? `<div class="flag-note">📝 ${esc(f.note)}</div>` : ''}`;
}
// the small window to choose the colour and write the note (next to the button, the rest of the page stays)
function flagEditor(btn) {
  document.querySelectorAll('.flag-pop').forEach((p) => p.remove());
  const sid = btn.dataset.flag, f = (T.flags || {})[sid] || (btn.dataset.fsid && (T.flags || {})[btn.dataset.fsid]) || {};
  const pop = document.createElement('div');
  pop.className = 'flag-pop';
  pop.innerHTML = `<b>🏷 ${esc(btn.dataset.fname)}</b><div class="flag-cols"><button class="flag-col none${!f.color ? ' sel' : ''}" data-c="" title="No colour">∅</button>${FLAG_COLORS.map(([c, hex]) => `<button class="flag-col${f.color === c ? ' sel' : ''}" data-c="${c}" style="background:${hex}" title="${c}"></button>`).join('')}</div>
    <textarea rows="2" maxlength="300" placeholder="Note: what is left to do (only you see it)">${esc(f.note || '')}</textarea>
    <div class="actions"><button class="mini" data-x="clear">Remove</button><span style="flex:1"></span><button class="mini" data-x="cancel">Cancel</button><button class="mini primary" data-x="save">Save</button></div>`;
  document.body.appendChild(pop);
  const r = btn.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(window.innerWidth - pop.offsetWidth - 8, r.left)) + 'px';
  pop.style.top = (r.bottom + 6 + pop.offsetHeight > window.innerHeight ? Math.max(8, r.top - pop.offsetHeight - 6) : r.bottom + 6) + 'px';
  let color = f.color || '';
  pop.querySelectorAll('.flag-col').forEach((b) => { b.onclick = () => { color = b.dataset.c; pop.querySelectorAll('.flag-col').forEach((x) => x.classList.toggle('sel', x === b)); }; });
  const ta = pop.querySelector('textarea');
  ta.focus();
  const save = async (c, note) => {
    try {
      const d = await tpost('api/flags', { key: sid, color: c, note, name: btn.dataset.fname });
      if (d.flag) T.flags[sid] = d.flag; else delete T.flags[sid];
      // a mark saved earlier under the student id: now under the class and name
      const old = btn.dataset.fsid;
      if (old && old !== sid && T.flags[old]) { await tpost('api/flags', { key: old, color: '', note: '' }); delete T.flags[old]; }
      pop.remove();
      renderLive();
      if (typeof X !== 'undefined' && X.exam && document.querySelector('.exam-table')) { const box = $('modal').querySelector('.modal-box'), y = box.scrollTop; renderExamResults(); $('modal').querySelector('.modal-box').scrollTop = y; }
    } catch (err) { alert('Not saved: ' + err.message); }
  };
  pop.querySelector('[data-x=save]').onclick = () => save(color, ta.value.trim());
  pop.querySelector('[data-x=clear]').onclick = () => save('', '');
  pop.querySelector('[data-x=cancel]').onclick = () => pop.remove();
  ta.onkeydown = (ev) => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); save(color, ta.value.trim()); } if (ev.key === 'Escape') pop.remove(); };
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-flag]');
  if (b) { e.stopPropagation(); e.preventDefault(); flagEditor(b); return; }
  if (!e.target.closest('.flag-pop')) document.querySelectorAll('.flag-pop').forEach((p) => p.remove());
}, true);

// 📏 Grade boundaries on the dashboard: the same for all the classes of a test, typed in marks or in %, ↺ Automatic
function renderBounds() {
  const box = $('boundsPanel');
  if (box.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return; // being typed in: not now
  const groups = (T.boundsGroups || []).filter((gr) => gr.pool.length);
  box.hidden = !groups.length;
  if (!groups.length) return;
  const fm = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(1));
  box.innerHTML = groups.map((gr, k) => {
    const { bd, max, pool } = gr, hist = [1, 2, 3, 4, 5, 6, 7].map((g) => pool.filter((t) => gradeOf(t, bd.bounds) === g).length);
    return `<div class="bounds-group" data-bg="${k}"><div class="bounds-head"><b>📏 Grade boundaries · ${esc(gr.exam.title)}</b> <span class="muted">the same for ${gr.classes.map((c) => `${esc(c.name)} (${c.n})`).join(', ')} · out of ${fm(max)}</span></div>
      <div class="muted">${bd.manual ? '✎ Set by you, for every class of this test.' : `Automatic: the standard ${BOUNDS_PCT.join(' / ')} % ${bd.scale < 1 ? `× ${bd.scale.toFixed(2)} (the best 10 % of all classes scored ${fm(Math.round(bd.top * 10) / 10)} / ${fm(max)}, not 90 %)` : '(the best 10 % of all classes reached 90 %)'}. Type a mark or a % to change them.`}</div>
      <table class="bounds"><tr><th>Grade</th>${[2, 3, 4, 5, 6, 7].map((g) => `<th>${g}</th>`).join('')}<th></th></tr>
        <tr><th>From (marks)</th>${bd.bounds.map((b, i) => `<td><input type="number" class="bd-in" data-i="${i}" min="0" max="${max}" step="0.5" value="${b}"></td>`).join('')}<td>${bd.manual ? '<button class="mini bd-auto">↺ Automatic</button>' : ''}</td></tr>
        <tr><th>or in %</th>${bd.bounds.map((b, i) => `<td><input type="number" class="bd-pct" data-i="${i}" min="0" max="100" step="1" value="${max ? Math.round(b / max * 1000) / 10 : 0}"> %</td>`).join('')}<td class="bd-msg muted"></td></tr></table>
      <div class="muted">${pool.length} students · grades of all classes: ${hist.map((n, i) => `<b>${i + 1}</b>: ${n}`).join(' · ')}</div></div>`;
  }).join('');
  box.querySelectorAll('.bounds-group').forEach((el) => {
    const gr = groups[Number(el.dataset.bg)], max = gr.max, msg = el.querySelector('.bd-msg');
    const save = async (bounds) => {
      if (bounds && bounds.some((v, i) => i && v <= bounds[i - 1])) { msg.textContent = '⚠ Each grade needs more than the one before.'; return; }
      msg.textContent = 'saving…';
      try { await tpost('api/exam', { action: 'bounds', examId: gr.exam.id, bounds }); await refreshGrades(true); if (msg.isConnected) msg.textContent = '✓ saved'; } catch (err) { msg.textContent = '⚠ ' + err.message; }
    };
    const marks = () => [...el.querySelectorAll('.bd-in')].map((x) => Math.max(0, Math.min(max, halfMark(Number(x.value) || 0))));
    el.querySelectorAll('.bd-in').forEach((x) => { x.onchange = () => save(marks()); });
    el.querySelectorAll('.bd-pct').forEach((x) => { x.onchange = () => { const b = marks(); b[Number(x.dataset.i)] = Math.max(0, Math.min(max, halfMark((Number(x.value) || 0) / 100 * max))); save(b); }; });
    const auto = el.querySelector('.bd-auto');
    if (auto) auto.onclick = () => save(null);
  });
}
function gradeCell(s) {
  const g = (T.grades || {})[s.studentId];
  if (!g) return '<span class="muted">—</span>';
  const t = Number.isInteger(g.total) ? g.total : g.total.toFixed(1);
  return `<button class="linklike" data-grade="${esc(g.examId)}" data-sid="${esc(s.studentId)}" title="${esc(g.title)}: ${t} / ${g.max} marks · click to see all the answers and change the marks">${t}/${g.max} · ${g.pct} % · <b>${g.g7 === undefined ? '—' : g.g7 + '/7'}</b></button>${aiIcon(g.ai)}`;
}

// ---------- Classes (chosen by the teacher in Manage) ----------
// Classes: those of the class lists (edited in Manage) plus js/config.js.
let CLASSES = CLASSROOM.classes || [];
const teacherRoster = () => T.roster || ROSTER;
function refreshClasses() {
  CLASSES = [...new Set([...Object.keys(teacherRoster()), ...(CLASSROOM.classes || [])])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
const classRank = (c) => { const i = CLASSES.indexOf(c || ''); return i >= 0 ? i : c ? CLASSES.length : CLASSES.length + 1; };
const byClassThenName = (a, b) => classRank(a.className) - classRank(b.className) || (a.className || '').localeCompare(b.className || '') || a.name.localeCompare(b.name);
const classLabel = (c) => c || 'No class yet';
function fillClassFilter(sel, list, allLabel) {
  const cur = sel.value;
  const extra = [...new Set(list.map((s) => s.className || ''))].filter((c) => c && !CLASSES.includes(c));
  const opts = CLASSES.concat(extra.sort());
  sel.innerHTML = `<option value="">${allLabel}</option>` + opts.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')
    + (list.some((s) => !s.className) ? '<option value="-">No class yet</option>' : '');
  sel.value = [...sel.options].some((o) => o.value === cur) ? cur : '';
}
const inClassFilter = (s, f) => !f || (f === '-' ? !s.className : (s.className || '') === f);
// Rows grouped under one header per class. items: [{ s, html }] already sorted inside each class.
function groupedHtml(items, cols, { selectable = false } = {}) {
  const groups = new Map();
  for (const it of items.slice().sort((a, b) => classRank(a.s.className) - classRank(b.s.className) || (a.s.className || '').localeCompare(b.s.className || ''))) {
    const k = it.s.className || '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(it.html);
  }
  return [...groups].map(([c, rows]) => `<tr class="grp"><td colspan="${cols}">${selectable ? `<input type="checkbox" class="mg-grp" data-cls="${esc(c)}" title="Select every student of ${esc(classLabel(c))}"> ` : ''}🏫 ${esc(classLabel(c))} <span class="muted">· ${rows.length} student${rows.length > 1 ? 's' : ''}</span></td></tr>${rows.join('')}`).join('');
}

// Live class: every student of the class lists (js/roster.js), one block per class, connected or not.
const nkey = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLowerCase();
function renderLive() {
  const stats = classStats(T.live);
  const rosterStudents = Object.entries(teacherRoster()).flatMap(([c, names]) => names.map((name) => ({ name, className: c })));
  fillClassFilter($('liveClass'), T.live.concat(rosterStudents), 'All classes');
  const f = $('liveClass').value;
  const groups = new Map();
  const group = (c) => { if (!groups.has(c)) groups.set(c, []); return groups.get(c); };
  const used = new Set();
  for (const r of rosterStudents) {
    // the most recent work of this student (class + name)
    const i = T.live.reduce((best, s, k) => (nkey(s.name) === nkey(r.name) && nkey(s.className) === nkey(r.className) && (best < 0 || (s.updatedAt || '') > (T.live[best].updatedAt || '')) ? k : best), -1);
    if (i >= 0) used.add(i);
    group(r.className).push(i >= 0 ? { s: T.live[i], i } : { s: r, i: -1 });
  }
  T.live.forEach((s, i) => { if (!used.has(i)) group(s.className || '').push({ s, i }); });
  const order = [...groups.keys()].sort((a, b) => classRank(a) - classRank(b) || a.localeCompare(b)).filter((c) => inClassFilter({ className: c }, f));
  let html = '', online = 0, total = 0, help = 0;
  order.forEach((c, gi) => {
    const rows = groups.get(c).sort((a, b) => a.s.name.localeCompare(b.s.name, undefined, { sensitivity: 'base' }));
    const on = rows.filter((r) => r.i >= 0 && isOnline(r.s)).length;
    online += on; total += rows.length;
    help += rows.filter((r) => r.i >= 0 && analyzeStudent(r.s, stats).level === 'help').length;
    html += `${gi ? '<tr class="grp-gap"><td colspan="9"></td></tr>' : ''}<tr class="grp"><td colspan="9"><div class="grp-row">🏫 ${esc(classLabel(c))} <span class="grp-count${on ? ' on' : ''}">${on} / ${rows.length} connected</span>${c ? classCtlHtml(c) : ''}</div></td></tr>`;
    html += rows.map((r) => (r.i >= 0 ? rowHtml(r.s, r.i, stats, 'live')
      : `<tr class="absent${flagClass(null, r.s.className, r.s.name)}"><td><span class="pres never" title="Never connected"></span><b>${esc(r.s.name)}</b>${flagBits(null, r.s.name, r.s.className)}</td><td colspan="6"></td><td class="st off">○ Not connected yet</td><td style="white-space:nowrap">${testButton(r.s)}</td></tr>`)).join('');
  });
  $('liveRows').innerHTML = html || '<tr><td colspan="9" class="muted">No student in this class.</td></tr>';
  $('classKpis').innerHTML = `<span class="kpi"><b>${online} / ${total}</b>connected</span><span class="kpi"><b>${help}</b>need help</span>`;
}

async function validateLive(i) {
  const s = T.live[i];
  const r = await tfetch('api/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ studentId: s.studentId, challengeId: s.current }) });
  if (r.ok) {
    const btn = document.querySelector(`[data-validate="${i}"]`);
    if (btn) { btn.textContent = 'Unlocked ✓'; btn.disabled = true; }
  }
}

function qrSvg(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
}
// One link (and QR code) per class: it carries the code of that class, which only opens that class.
function showShare(base) {
  T.publicBase = base;
  $('shareBox').hidden = false;
  const classes = Object.keys(T.classCodes || {}).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const sel = $('shareClass');
  const cur = sel.value && classes.includes(sel.value) ? sel.value : classes[0] || '';
  sel.innerHTML = classes.map((c) => `<option value="${esc(c)}"${c === cur ? ' selected' : ''}>${esc(c)}</option>`).join('');
  sel.hidden = !classes.length;
  const code = (T.classCodes || {})[cur] || '';
  const url = base + (code ? '?c=' + encodeURIComponent(code) : '');
  $('shareUrl').textContent = url;
  $('shareCode').innerHTML = code ? `Code of <b>${esc(cur)}</b>: <b>${esc(code)}</b> <span class="muted">(in the link and the QR code; it only opens ${esc(cur)}. Each class has its own code: Manage → Class lists)</span>` : '';
  $('shareQr').innerHTML = qrSvg(url);
  $('btnCopy').onclick = () => navigator.clipboard.writeText(url).then(() => { $('btnCopy').textContent = '✓ Copied'; });
  $('btnShow').onclick = () => openModal(`<div class="big-share"><h2>${esc(cur)} · Open the micro:bit Simulator</h2>${qrSvg(url)}<div class="share-url">${esc(url)}</div><p class="muted">Scan the QR code or type the link${code ? ` (class code <b>${esc(code)}</b>)` : ''}, then choose your name.</p></div>`);
}

async function showServerInfo() {
  try {
    const r = await tfetch('api/info');
    const { ips, host, port, publicUrl, hosted, classCodes, testCodes } = await r.json();
    T.hosted = !!hosted;
    T.classCodes = classCodes || {};
    T.testCodes = testCodes || {};
    // the link and the QR code carry the code of the class: students who scan them get in directly
    if (publicUrl) showShare(publicUrl);
    else setTimeout(showServerInfo, 3000); // the public link takes a few seconds to open
    const urls = ips.map((ip) => `<code>http://${ip}:${port}/</code>`).concat(host ? [`<code>http://${host}:${port}/</code>`] : []).join(' or ');
    $('serverInfo').innerHTML = publicUrl ? '' : `<p>✅ Class server running. <b>No public link yet</b>: it appears here a few seconds after starting <code>start.command</code>. Same Wi-Fi only: ${urls}</p>`;
    $('serverInfo2').innerHTML = publicUrl ? '' : `Same Wi-Fi only: ${urls}`;
  } catch (e) {
    $('serverInfo').innerHTML = `<p>⚠️ The live dashboard needs the class server. On this computer, run <code>python3 server.py</code> (or double-click <code>start.command</code>) and open this page from the address it shows. You can still use <b>Report from saved files</b>.</p>`;
  }
}

// ---------- Saved files ----------
async function addFiles(list) {
  for (const f of list) {
    try {
      const d = JSON.parse(await f.text());
      if (d.type !== 'mb-progress') throw new Error('not a micro:bit Simulator work file');
      const i = T.files.findIndex((x) => x.studentId === d.studentId);
      if (i >= 0) T.files[i] = d; else T.files.push(d);
    } catch (e) {
      alert(`${f.name}: ${e.message}`);
    }
  }
  renderFiles();
}
function renderFiles() {
  const stats = classStats(T.files);
  T.files.sort(byClassThenName);
  $('fileRows').innerHTML = groupedHtml(T.files.map((s, i) => ({ s, html: rowHtml(s, i, stats, 'files') })), 9) || '<tr><td colspan="9" class="muted">No files yet.</td></tr>';
  $('filesCount').textContent = T.files.length ? `${T.files.length} student${T.files.length > 1 ? 's' : ''}` : '';
}

// ---------- Details ----------
function showDetails(s, all, isLive) {
  const stats = classStats(all);
  const a = analyzeStudent(s, stats);
  const rows = CHALLENGES.map((c) => {
    const e = s.challenges[c.id];
    if (!e) return '';
    const errs = Object.entries(e.errors || {}).sort((x, y) => y[1] - x[1]).slice(0, 2).map(([k, n]) => `${esc(k)} ×${n}`).join('<br>');
    const crit = Object.entries(e.failedCriteria || {}).sort((x, y) => y[1] - x[1]).slice(0, 2).map(([k, n]) => `${esc(k)} ×${n}`).join('<br>');
    const prog = e.program ? `<button class="mini" data-prog="${c.id}">Program</button>` : c.quiz && e.answers ? `<button class="mini" data-dot="id:${esc(s.studentId)}" data-ch="${c.id}">Answers</button>` : '';
    return `<tr><td>${esc(c.title)}</td><td>${{ locked: '🔒', open: '✏️ open', passed: '✅ passed', validated: '✅ passed' }[e.status]}</td><td>${fmtTime(e.timeSpent)}</td><td>${nb(e.runs) || 0}</td><td>${(Array.isArray(e.gradings) ? e.gradings : []).length}${nb(e.bestScore) !== null ? ` (best ${nb(e.bestScore)} %)` : ''}</td><td>${nb(e.hints) || 0}</td><td class="muted">${errs}</td><td class="muted">${crit}</td><td>${prog}</td></tr>`;
  }).join('');
  const events = (s.events || []).slice(-25).reverse().map((ev) => `<div><span class="muted">${new Date(ev.t).toLocaleTimeString()}</span> ${esc(ev.type)}${ev.ch ? ' · ' + esc(chShort(ev.ch)) : ''}${ev.d !== undefined ? ' · ' + esc(ev.d) : ''}</div>`).join('');
  openModal(`<h2>${esc(s.name)} ${s.className ? `<span class="muted">${esc(s.className)}</span>` : ''}</h2>
    <p><span class="lvl ${a.level}">${LEVEL_LABEL[a.level]}</span> · ${a.validated} / ${CHALLENGES.length} challenges validated · total active time ${fmtTime(s.totalTime)}</p>
    ${a.summary.length ? `<p>${esc(a.summary.join(' '))}</p>` : ''}
    ${a.perChallenge.filter((p) => p.notes.length).map((p) => `<p><b>${esc(chTitle(p.id))}</b><ul>${p.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></p>`).join('')}
    <table><tr><th>Challenge</th><th>Status</th><th>Time</th><th>Runs</th><th>Checks</th><th>Hints</th><th>Errors</th><th>Failed criteria</th><th></th></tr>${rows}</table>
    <div id="progView" hidden style="height:360px;border:1px solid var(--border);border-radius:8px;margin-top:10px"></div>
    ${isLive ? '<p><button class="mini" id="btnResetStudent">↺ Reset this student\'s data…</button> <button class="mini" id="btnForget">Remove this student from the live list</button></p>' : ''}
    <h3>Recent activity</h3><div style="font-size:12px;max-height:220px;overflow:auto">${events || '<span class="muted">No activity</span>'}</div>`);
  const rb = $('btnResetStudent');
  if (rb) rb.onclick = () => resetStudentsDialog([s.studentId]);
  const fb = $('btnForget');
  if (fb) fb.onclick = async () => {
    if (!confirm(`Remove ${s.name} from the live list? (their saved work is kept)`)) return;
    await tfetch('api/forget', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ studentId: s.studentId }) });
    closeModal();
    refreshLive();
  };
  document.querySelectorAll('[data-prog]').forEach((b) => {
    b.onclick = () => {
      const pv = $('progView');
      pv.hidden = false;
      if (T.viewWs) T.viewWs.dispose();
      T.viewWs = Blockly.inject(pv, { readOnly: true, renderer: 'makecode', theme: MB_THEME, media: 'lib/blockly/media/', zoom: { controls: true, wheel: true, startScale: 0.7 }, move: { scrollbars: true, drag: true, wheel: true } });
      Blockly.serialization.workspaces.load(s.challenges[b.dataset.prog].program, T.viewWs);
      T.viewWs.scrollCenter();
    };
  });
}

// ---------- Report ----------
function buildReport(students, title) {
  const stats = classStats(students);
  const analyses = students.map((s) => ({ s, a: analyzeStudent(s, stats) }));
  const hardest = CHALLENGES.filter((c) => stats[c.id].worked).map((c) => {
    const st = stats[c.id];
    const topErr = Object.entries(st.errors).sort((a, b) => b[1] - a[1])[0];
    const topCrit = Object.entries(st.criteria).sort((a, b) => b[1] - a[1])[0];
    return `<tr><td>${esc(c.title)}</td><td>${st.worked}</td><td>${st.validated}</td><td>${fmtTime(st.medTime)}</td><td>${Math.round(st.medRuns)}</td><td class="muted">${topErr ? esc(topErr[0]) + ' ×' + topErr[1] : ''}</td><td class="muted">${topCrit ? esc(topCrit[0]) + ' ×' + topCrit[1] : ''}</td></tr>`;
  }).join('');
  const count = (l) => analyses.filter((x) => x.a.level === l).length;
  const order = { help: 0, some: 1, ok: 2 };
  const per = analyses.sort((x, y) => order[x.a.level] - order[y.a.level] || x.s.name.localeCompare(y.s.name)).map(({ s, a }) => `
    <div class="rep-student">
      <b>${esc(s.name)}</b> ${s.className ? `<span class="muted">${esc(s.className)}</span>` : ''} · <span class="lvl ${a.level}">${LEVEL_LABEL[a.level]}</span>
      · ${a.validated} / ${CHALLENGES.length} validated · ${s.mode === 'free' ? 'free programming' : 'now on: ' + esc(chShort(s.current))} · active time ${fmtTime(s.totalTime)}
      ${a.summary.length ? `<div>${esc(a.summary.join(' '))}</div>` : ''}
      <ul>${a.perChallenge.filter((p) => p.notes.length).map((p) => `<li><b>${esc(chShort(p.id))}:</b> ${p.notes.map(esc).join('; ')}</li>`).join('')}</ul>
    </div>`).join('');
  $('report').innerHTML = `
    <div class="actions no-print" style="justify-content:flex-end"><button class="primary" onclick="window.print()">🖨 Print / PDF</button><button onclick="document.getElementById('report').hidden=true">Close</button></div>
    <h2>Difficulty report: ${esc(title)}</h2>
    <p class="muted">Generated ${new Date().toLocaleString()} · ${students.length} students · a challenge is passed when "Check my answer" reaches the pass score (or when you unlocked the next one).</p>
    <div class="kpis"><span class="kpi"><b>${count('help')}</b>🔴 need help</span><span class="kpi"><b>${count('some')}</b>🟠 some difficulties</span><span class="kpi"><b>${count('ok')}</b>🟢 at ease</span></div>
    <h3>Challenges</h3>
    <table class="cls"><tr><th>Challenge</th><th>Worked on</th><th>Validated</th><th>Median time</th><th>Median runs</th><th>Most common error</th><th>Most failed criterion</th></tr>${hardest}</table>
    <h3>Students</h3>${per || '<p class="muted">No students.</p>'}`;
  $('report').hidden = false;
  $('report').scrollIntoView({ behavior: 'smooth' });
}

function exportCsv(students, name) {
  const stats = classStats(students);
  const head = ['Class', 'Student', 'Mode', 'Validated', 'Current challenge', 'Total active time (min)', 'Difficulty', 'Summary'];
  for (const c of CHALLENGES) head.push(`${c.title}: status`, `${c.title}: minutes`, `${c.title}: runs`, `${c.title}: best check %`, `${c.title}: hints`);
  const rows = [head];
  for (const s of students) {
    const a = analyzeStudent(s, stats);
    const row = [s.className, s.name, s.mode, a.validated, chTitle(s.current), Math.round((s.totalTime || 0) / 60), LEVEL_LABEL[a.level].slice(2), a.summary.concat(a.perChallenge.flatMap((p) => p.notes.map((n) => `${chShort(p.id)}: ${n}`))).join(' | ')];
    for (const c of CHALLENGES) {
      const e = s.challenges[c.id] || {};
      row.push(e.status || '', Math.round((e.timeSpent || 0) / 60), e.runs || 0, e.bestScore === null || e.bestScore === undefined ? '' : e.bestScore, e.hints || 0);
    }
    rows.push(row);
  }
  const csv = '﻿' + rows.map((r) => r.map((c) => `"${String(c === undefined || c === null ? '' : c).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
}


// ---------- Manage: settings, students, backup, reset ----------
const adminPost = (body) => tfetch('api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
const studentLabel = (s) => `${s.name}${s.className ? ' (' + s.className + ')' : ''}`;

async function loadSettingsForm() {
  try {
    const st = await (await tfetch('api/settings')).json();
    $('setPass').value = st.passScore;
    $('setReminder').value = st.saveReminderMinutes;
    $('setGuided').checked = st.allowGuided !== false;
    $('setFree').checked = st.allowFree !== false;
  } catch (e) { /* no server */ }
}
async function saveSettings() {
  if (!$('setGuided').checked && !$('setFree').checked) { $('settingsMsg').textContent = 'At least one mode must be allowed.'; return; }
  const body = { passScore: Number($('setPass').value) || 80, saveReminderMinutes: Number($('setReminder').value) || 20, allowGuided: $('setGuided').checked, allowFree: $('setFree').checked };
  const r = await tfetch('api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  $('settingsMsg').textContent = r.ok ? '✓ Saved. Students get the new settings within 30 seconds.' : 'Could not save (teacher code?).';
  if (r.ok) showServerInfo();
  if (r.ok) Object.assign(CLASSROOM, body);
}

function manageList() {
  return T.live.filter((s) => inClassFilter(s, $('mgClass').value));
}
const classOptions = (cur) => '<option value="">—</option>' + CLASSES.concat(cur && !CLASSES.includes(cur) ? [cur] : []).map((c) => `<option value="${esc(c)}"${c === cur ? ' selected' : ''}>${esc(c)}</option>`).join('');
function renderManage() {
  fillClassFilter($('mgClass'), T.live, 'All');
  $('mgClassTo').innerHTML = '<option value="">— class —</option>' + CLASSES.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('') + '<option value="-">No class</option>';
  const list = manageList();
  const selected = new Set([...document.querySelectorAll('.mg-sel:checked')].map((c) => c.dataset.id));
  const unlockOpts = CHALLENGES.map((c, i) => `<option value="${i}">${esc(c.title)}</option>`).join('');
  $('mgRows').innerHTML = groupedHtml(list.map((s) => ({ s, html: (() => {
    const done = partsDone(s);
    const last = s.updatedAt ? new Date(s.updatedAt).toLocaleString() : '—';
    return `<tr data-id="${esc(s.studentId)}">
      <td><input type="checkbox" class="mg-sel" data-id="${esc(s.studentId)}"${selected.has(s.studentId) ? ' checked' : ''}></td>
      <td><input type="text" class="mg-name" value="${esc(s.name)}"></td>
      <td><select class="mg-class" title="Choose the class: it is saved at once">${classOptions(s.className || '')}</select></td>
      <td>${s.mode === 'free' ? '🛠️ Free' : '🧭 Challenges'}</td>
      <td>${dotsHtml(s, 'id:' + s.studentId)} <span class="muted">${done} / ${CHALLENGES.length}</span></td>
      <td class="muted">${last}</td>
      <td style="white-space:nowrap">
        <button class="mini mg-save" hidden>Save name</button>
        <select class="mg-to" title="Unlock up to this challenge">${unlockOpts}</select><button class="mini mg-unlock">🔓</button>
        <button class="mini mg-reset" title="Reset this student's data">↺</button>
        <button class="mini mg-dl" title="Download this student's work">💾</button>
        <button class="mini danger mg-del" title="Delete this student">🗑</button>
      </td></tr>`;
  })() })), 7, { selectable: true }) || `<tr><td colspan="7" class="muted">${T.live.length ? 'No student in this class.' : 'No students yet.'}</td></tr>`;
  $('mgUnlockTo').innerHTML = unlockOpts;
  updateSelCount();
}
function updateSelCount() { $('mgSelCount').textContent = `${document.querySelectorAll('.mg-sel:checked').length} selected`; }
const selectedIds = () => [...document.querySelectorAll('.mg-sel:checked')].map((c) => c.dataset.id);
const byId = (id) => T.live.find((s) => s.studentId === id);

async function changeWork(id, fn) {
  const r = await tfetch('api/work/' + id);
  if (!r.ok) throw new Error('work not found');
  const work = await r.json();
  fn(work);
  work.events = (work.events || []).concat([{ t: new Date().toISOString(), type: 'teacher' }]);
  work.updatedAt = new Date().toISOString();
  return adminPost({ action: 'put-work', work });
}
function unlockUpTo(work, idx) {
  CHALLENGES.forEach((c, i) => {
    const e = work.challenges[c.id] || (work.challenges[c.id] = newChallengeEntry('locked'));
    if (i < idx && e.status !== 'validated') { e.status = 'validated'; e.validatedAt = new Date().toISOString(); e.validatedBy = 'teacher'; }
    if (i === idx && e.status === 'locked') e.status = 'open';
  });
  work.current = CHALLENGES[idx].id;
}
async function bulk(ids, label, fn) {
  if (!ids.length) { alert('Select students first.'); return; }
  if (!confirm(`${label}: ${ids.map((id) => studentLabel(byId(id) || { name: id })).join(', ')}?`)) return;
  for (const id of ids) {
    try { await fn(id); } catch (e) { alert(`${studentLabel(byId(id) || { name: id })}: ${e.message}`); }
  }
  await refreshLive();
  renderManage();
}
function downloadJson(name, obj) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }));
  a.download = name;
  a.click();
}

function setupManage() {
  $('btnSaveSettings').onclick = saveSettings;
  $('mgClass').onchange = renderManage;
  $('liveClass').onchange = renderLive;
  $('mgClassSel').onclick = () => {
    const v = $('mgClassTo').value;
    if (!v) { alert('Choose a class first.'); return; }
    const cls = v === '-' ? '' : v;
    bulk(selectedIds(), `Put in ${cls || 'no class'}`, (sid) => changeWork(sid, (w) => { w.className = cls; }));
  };
  $('mgAll').onchange = (e) => { document.querySelectorAll('.mg-sel').forEach((c) => { c.checked = e.target.checked; }); updateSelCount(); };
  // select all the students shown, none, or a whole class (checkbox in its header)
  $('mgSelAll').onclick = () => { document.querySelectorAll('.mg-sel, .mg-grp, #mgAll').forEach((c) => { c.checked = true; }); updateSelCount(); };
  $('mgSelNone').onclick = () => { document.querySelectorAll('.mg-sel, .mg-grp, #mgAll').forEach((c) => { c.checked = false; }); updateSelCount(); };
  $('mgRows').addEventListener('change', async (e) => {
    if (e.target.classList.contains('mg-grp')) {
      document.querySelectorAll('#mgRows tr[data-id]').forEach((tr) => {
        const st = byId(tr.dataset.id);
        if (st && (st.className || '') === e.target.dataset.cls) tr.querySelector('.mg-sel').checked = e.target.checked;
      });
      updateSelCount();
    }
    if (e.target.classList.contains('mg-sel')) updateSelCount();
    if (e.target.classList.contains('mg-class')) {
      const id = e.target.closest('tr').dataset.id;
      e.target.disabled = true;
      try { await changeWork(id, (w) => { w.className = e.target.value; }); } catch (err) { alert(err.message); }
      await refreshLive(); renderManage();
    }
  });
  $('mgRows').addEventListener('input', (e) => {
    if (e.target.matches('.mg-name')) e.target.closest('tr').querySelector('.mg-save').hidden = false;
  });
  $('mgRows').addEventListener('click', async (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (!tr) return;
    const id = tr.dataset.id, s = byId(id);
    if (e.target.classList.contains('mg-save')) {
      const name = tr.querySelector('.mg-name').value.trim();
      if (!name) return;
      const key = (n) => String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLowerCase();
      const clash = T.live.find((o) => o.studentId !== id && key(o.name) === key(name) && key(o.className) === key(s && s.className));
      if (clash) { alert(`"${name}" is already used by another student${clash.className ? ' (' + clash.className + ')' : ''}. The first name identifies each student: add an initial, e.g. "${name} M.".`); return; }
      await changeWork(id, (w) => { w.name = name; });
      await refreshLive(); renderManage();
    }
    if (e.target.classList.contains('mg-unlock')) {
      const idx = Number(tr.querySelector('.mg-to').value);
      await bulk([id], `Unlock up to "${CHALLENGES[idx].title}" for`, (sid) => changeWork(sid, (w) => unlockUpTo(w, idx)));
    }
    if (e.target.classList.contains('mg-reset')) resetStudentsDialog([id]);
    if (e.target.classList.contains('mg-del')) await bulk([id], 'Delete (a copy of their work is kept for 180 days)', (sid) => adminPost({ action: 'delete', studentIds: [sid] }));
    if (e.target.classList.contains('mg-dl')) {
      const work = await (await tfetch('api/work/' + id)).json();
      downloadJson(`${slugName(s.name)}${s.className ? '_' + slugName(s.className) : ''}_microbit-work.json`, work);
    }
  });
  $('mgUnlockSel').onclick = () => { const idx = Number($('mgUnlockTo').value); bulk(selectedIds(), `Unlock up to "${CHALLENGES[idx].title}" for`, (sid) => changeWork(sid, (w) => unlockUpTo(w, idx))); };
  $('mgResetSel').onclick = () => { const ids = selectedIds(); if (!ids.length) alert('Select students first.'); else resetStudentsDialog(ids); };
  $('mgDeleteSel').onclick = () => bulk(selectedIds(), 'Delete (a copy of their work is kept for 180 days)', async (sid) => adminPost({ action: 'delete', studentIds: [sid] }));
  $('btnBackup').onclick = async () => {
    const r = await tfetch('api/admin/backup');
    if (!r.ok) { alert('Backup needs the class server and the teacher code.'); return; }
    downloadJson(`microbit-class-backup_${new Date().toISOString().slice(0, 10)}.json`, await r.json());
  };
  $('restoreFiles').onchange = async (e) => {
    const works = [];
    for (const f of e.target.files) {
      try {
        const d = JSON.parse(await f.text());
        if (d.type === 'mb-class-backup') works.push(...d.works);
        else if (d.type === 'mb-progress') works.push(d);
      } catch (err) { alert(`${f.name}: not a valid file`); }
    }
    e.target.value = '';
    if (!works.length) return;
    if (!confirm(`Restore ${works.length} student work(s)? Existing work of the same students is replaced.`)) return;
    const res = await adminPost({ action: 'restore', works });
    $('mgMsg').textContent = `✓ ${res.restored} student work(s) restored.`;
    await refreshLive(); renderManage();
  };
  $('btnResetAll').onclick = async () => {
    const answer = prompt('This deletes ALL students and their work (a copy is kept in data/archive/).\nType RESET to confirm.');
    if (answer !== 'RESET') return;
    const res = await adminPost({ action: 'reset-all' });
    $('mgMsg').textContent = res.ok ? `✓ Everything was reset. Archive: ${res.archive}` : 'Reset failed.';
    await refreshLive(); renderManage();
  };
}


// ---------- Watch a student's session live: blocks (refreshed) + their program on a micro:bit ----------
const W = { timer: null, ws: null, mb: null, view: null, last: '', id: null, slot: null, raf: null };

// opts.slot: challenge to show first; opts.work: a saved work file (no live refresh).
async function watchStudent(id, opts = {}) {
  closeModal();
  W.id = id;
  W.last = '';
  W.slot = opts.slot || null;
  W.static = opts.work || null;
  openModal(`<div class="watch-head">${opts.back ? '<button id="wBack" title="Back to where you were">← Back</button>' : ''}<h2 id="wTitle" style="margin:0"></h2>${W.static ? '<span class="muted">saved file</span>' : '<span class="live-dot">● live</span>'}
      <label>Program <select id="wSlot"></select></label><span id="wStatus" class="muted"></span></div>
    <div id="wHist" class="hist-bar"></div>
    <div class="watch">
      <div style="position:relative"><div id="watchWs"></div><div id="watchQuiz" class="watch-quiz" hidden></div></div>
      <div class="watch-side">
        <div id="watchBoard" class="mc-boards" style="padding:0"></div>
        <div class="actions"><button id="wRun" title="Start their program again on the micro:bit">↻ Restart</button><button class="primary" id="wCheck" title="Run the automatic check on their program">✅ Check their answer</button><span id="wResult" class="muted"></span></div>
        <div id="wCriteria"></div>
        <div class="w-notes"><div class="actions"><b>💬 Comments</b><span class="spacer" style="flex:1"></span><button id="wNoteBtn" class="mini" disabled title="Click a block in their program first">💬 Comment on the selected block</button></div>
          <div id="wNoteForm" hidden><textarea id="wNoteText" rows="2" placeholder="e.g. What happens when the light level is exactly 50?"></textarea><div class="actions"><button class="mini primary" id="wNoteSend">Send to the student</button><button class="mini" id="wNoteCancel">Cancel</button></div></div>
          <div id="wNotes"></div></div>
        <div><b>Recent errors</b><div id="wErrors" class="log"></div></div>
      </div>
    </div>`);
  $('modal').querySelector('.modal-box').style.maxWidth = '1300px';
  W.ws = Blockly.inject('watchWs', { readOnly: true, renderer: 'makecode', theme: MB_THEME, media: 'lib/blockly/media/', zoom: { controls: true, wheel: true, startScale: 0.75 }, move: { scrollbars: true, drag: true, wheel: true } });
  W.view = new BoardView($('watchBoard'), () => W.mb);
  $('wSlot').onchange = () => { W.slot = $('wSlot').value; W.last = ''; W.version = null; W.histKey = ''; refreshWatch(); };
  setupWatchExtras();
  if (opts.back) $('wBack').onclick = () => { stopWatch(); opts.back(); };
  $('wRun').onclick = () => startWatchedBoard();
  $('wCheck').onclick = checkWatched;
  let last = performance.now();
  const loop = (now) => {
    if (!W.view) return;
    if (W.mb) W.mb.advance(Math.min(100, now - last), 20);
    last = now;
    W.view.update();
    W.raf = requestAnimationFrame(loop);
  };
  W.raf = requestAnimationFrame(loop);
  await refreshWatch(true);
  if (!W.static) W.timer = setInterval(refreshWatch, 3000);
}

function watchSlots(work) {
  const mark = { locked: '🔒', open: '✏️', passed: '✅', validated: '✅' };
  const slots = CHALLENGES.map((c) => {
    const e = work.challenges[c.id] || { status: 'locked' };
    const cur = work.mode !== 'free' && work.current === c.id ? ' (current)' : '';
    const has = c.quiz ? e.answers : e.program;
    return [c.id, `${mark[e.status] || ''} ${c.n}. ${c.title}${c.quiz ? ' (quiz)' : ''}${cur}${has ? '' : ' (nothing yet)'}`];
  });
  // a program of a challenge that is no longer in the app (an older test): still shown
  for (const [id, e] of Object.entries(work.challenges || {})) {
    if (!CHALLENGES.some((c) => c.id === id) && e && (e.program || e.answers)) slots.unshift([id, `📝 ${id}${e.answers ? ' (quiz)' : ''}`]);
  }
  slots.push(['free', `🛠️ Free programming${work.free && work.free.program ? '' : ' (no code yet)'}`]);
  // exams, most recent first: the slot is "<exam id>-<challenge id>", like their history
  const exams = Object.entries(work.exams || {}).sort((a, b) => (b[1].startedAt || 0) - (a[1].startedAt || 0));
  const ex = exams.flatMap(([eid, e]) => Object.entries(e.slots || {}).map(([cid, sl]) => {
    const c = CHALLENGES.find((x) => x.id === cid);
    return [eid + '-' + cid, `📝 ${e.title || 'Exam'} · ${c ? c.n + '. ' + c.title : cid}${sl.best !== null && sl.best !== undefined ? ' · best ' + sl.best + ' %' : ''}${sl.program || sl.answers ? '' : ' (nothing yet)'}`];
  }));
  return ex.concat(slots);
}
// a slot of the watched work: a challenge, "free", or "<exam id>-<challenge id>"
function watchSlot(work, slot) {
  if (slot === 'free') return { entry: work.free, chId: null };
  if (work.challenges[slot]) return { entry: work.challenges[slot], chId: slot };
  for (const [eid, e] of Object.entries(work.exams || {})) {
    if (slot && slot.startsWith(eid + '-')) { const cid = slot.slice(eid.length + 1); return { entry: (e.slots || {})[cid], chId: cid }; }
  }
  return { entry: null, chId: null };
}
const watchedChallenge = () => W.work && CHALLENGES.find((c) => c.id === watchSlot(W.work, W.slot).chId);

async function refreshWatch(first) {
  if (!W.id || $('modal').hidden) return stopWatch();
  let work;
  try { work = W.static || await (await tfetch('api/work/' + W.id)).json(); } catch (e) { return; }
  if (!work || !work.challenges) return;
  W.work = work;
  const snap = T.live.find((s) => s.studentId === W.id);
  $('wTitle').textContent = `${work.name}${work.className ? ' · ' + work.className : ''}`;
  $('wStatus').textContent = snap ? liveStatus(snap).text : '';
  const slots = watchSlots(work);
  const liveExam = snap && snap.live && snap.live.exam;
  if (!W.slot) W.slot = liveExam && liveExam.challenge ? liveExam.id + '-' + liveExam.challenge : work.mode === 'free' ? 'free' : work.current;
  const sel = $('wSlot');
  const html = slots.map(([v, l]) => `<option value="${esc(v)}"${v === W.slot ? ' selected' : ''}>${esc(l)}</option>`).join('');
  if (sel.innerHTML !== html) sel.innerHTML = html;
  const entry = watchSlot(work, W.slot).entry;
  const ch = watchedChallenge();
  if (ch && ch.quiz) { renderWatchQuiz(ch, entry); return; }
  $('watchQuiz').hidden = true;
  $('watchWs').style.visibility = '';
  const liveKey = JSON.stringify((entry && entry.program) || null);
  if (liveKey !== W.histKey) { W.histKey = liveKey; loadWatchHistory(); } // a new version may have been recorded
  const program = watchProgram(entry).program;
  const key = (W.version !== null && W.version !== undefined ? 'v' + W.version : '') + JSON.stringify(program || null);
  if (key !== W.last) {
    W.last = key;
    const view = W.ws.getMetricsManager().getViewMetrics();
    W.ws.clear();
    if (program) { try { Blockly.serialization.workspaces.load(program, W.ws); } catch (e) { console.error(e); } }
    $('wResult').textContent = program ? '' : 'No code yet for this one.';
    $('wCriteria').innerHTML = '';
    if (first) W.ws.scrollCenter(); else W.ws.scroll(-view.left, -view.top);
    W.selBlock = null;
    $('wNoteBtn').disabled = true;
    renderWatchNotes();
    startWatchedBoard();
  }
  const errs = (work.events || []).filter((e) => e.type === 'error').slice(-8).reverse();
  $('wErrors').innerHTML = errs.map((e) => `<div class="error">${new Date(e.t).toLocaleTimeString()} · ${esc(e.d || '')}</div>`).join('') || '<span class="muted">No errors</span>';
}

// Quizzes: the answers of the student, right or wrong
function renderWatchQuiz(ch, entry) {
  $('watchWs').style.visibility = 'hidden';
  const box = $('watchQuiz');
  box.hidden = false;
  const answers = (entry && entry.answers) || [];
  const res = gradeQuiz(ch, answers);
  box.innerHTML = `<h3 style="margin-top:0">❓ ${esc(ch.title)} · ${answers.filter((a) => a !== null && a !== undefined).length} / ${ch.questions.length} answered · ${res.score} % right</h3>`
    + ch.questions.map((q, i) => `<div class="mc-q"><p>${i + 1}. ${esc(q.q)}${q.multi ? ' <span class="q-multi">(several answers)</span>' : ''}</p>${q.code ? `<div class="q-code" data-q="${i}"></div>` : ''}${q.open ? openAnswerHtml(q, answers[i]) : q.options.map((o, k) => { const p = quizPicked(q, answers[i], k), r = quizRight(q, k); return `<div class="wq-opt${r ? ' right' : ''}${p ? (r ? ' picked-ok' : ' picked-ko') : ''}">${p ? (r ? '✔' : '✖') : r ? '○' : '·'} ${esc(o)}</div>`; }).join('')}</div>`).join('');
  renderQuizCode(box, ch.questions);
  W.mb = null;
  $('wResult').textContent = entry && nb(entry.bestScore) !== null ? `Best check: ${nb(entry.bestScore)} %` : '';
  $('wCriteria').innerHTML = '';
}

// Their program, running on the micro:bit of the dashboard (click A, B, shake… like the student)
function startWatchedBoard() {
  const ch = watchedChallenge();
  if (ch && ch.quiz) return;
  const entry = watchProgram(watchSlot(W.work, W.slot).entry);
  if (!entry || !entry.program) { W.mb = null; W.view.setFeatures({}); return; }
  try {
    const prog = programFromState(entry.program);
    W.prog = prog;
    W.mb = new Microbit({ seed: Math.floor(Math.random() * 1e9) });
    W.mb.load(prog.code, { variables: JSON.parse(JSON.stringify(prog.variables)) });
    W.view.setFeatures(prog.features);
  } catch (e) {
    W.mb = null;
    $('wResult').textContent = 'Cannot run: ' + e.message;
  }
}
function checkWatched() {
  const ch = watchedChallenge();
  const entry = watchProgram(watchSlot(W.work, W.slot).entry);
  if (!ch || ch.quiz) { $('wResult').textContent = ch ? 'Quiz: see the answers on the left.' : 'Free programming has no check.'; return; }
  if (!entry || !entry.program) { $('wResult').textContent = 'No program yet.'; return; }
  const res = evaluateChallenge(ch, programFromState(entry.program));
  $('wResult').textContent = `Check: ${res.score} %`;
  $('wCriteria').innerHTML = '<ul class="criteria">' + res.criteria.map((k) => `<li class="${k.points === k.max ? 'ok' : k.points > 0 ? 'part' : 'ko'}"><span>${esc(k.label)}</span><span class="pts">${k.points} / ${k.max}</span></li>`).join('') + '</ul>';
}

function stopWatch() {
  clearInterval(W.timer);
  W.timer = null;
  W.id = null;
  W.static = null;
  W.version = null;
  W.hist = [];
  W.mb = null;
  if (W.raf) cancelAnimationFrame(W.raf);
  W.view = null;
  if (W.ws) { W.ws.dispose(); W.ws = null; }
  if (typeof stopExamViewer === 'function') stopExamViewer();
}

function openModal(html) { $('modalBody').innerHTML = html; $('modal').hidden = false; }
function closeModal() {
  $('modal').hidden = true;
  $('modal').querySelector('.modal-box').style.maxWidth = '';
  stopWatch();
  if (T.viewWs) { T.viewWs.dispose(); T.viewWs = null; }
}

function init() {
  document.querySelectorAll('.tabs2 button').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('.tabs2 button').forEach((x) => x.classList.toggle('active', x === b));
      $('liveTab').hidden = b.dataset.tab !== 'liveTab';
      $('filesTab').hidden = b.dataset.tab !== 'filesTab';
      $('manageTab').hidden = b.dataset.tab !== 'manageTab';
      if (b.dataset.tab === 'manageTab') {
        const locked = $('liveArea').hidden; // no server or no teacher code yet
        $('manageLocked').hidden = !locked;
        $('manageArea').hidden = locked;
        loadSettingsForm();
        renderManage();
      }
      $('report').hidden = true;
    };
  });
  // Click on a progress dot: open that student's code for that challenge.
  document.addEventListener('click', (e) => {
    const d = e.target.closest('[data-dot]');
    if (!d) return;
    e.stopPropagation();
    const [src, ref] = d.dataset.dot.split(/:(.*)/s);
    if (src === 'files') { const w = T.files[Number(ref)]; watchStudent(w.studentId, { slot: d.dataset.ch, work: w }); }
    else watchStudent(src === 'id' ? ref : T.live[Number(ref)].studentId, { slot: d.dataset.ch });
  }, true);
  $('liveRows').addEventListener('click', (e) => {
    const v = e.target.closest('[data-validate]');
    if (v) validateLive(Number(v.dataset.validate));
    const w = e.target.closest('[data-watch]');
    if (w) watchStudent(T.live[Number(w.dataset.watch)].studentId);
    const gr = e.target.closest('[data-grade]');
    if (gr) openStudentExam(gr.dataset.grade, gr.dataset.sid);
    const cb = e.target.closest('[data-corr]');
    if (cb) { window.open(cb.dataset.corr, '_blank'); return; }
    const ts = e.target.closest('[data-teststart],[data-teststop]');
    if (ts) { testAction(ts.dataset.teststart || ts.dataset.teststop, !!ts.dataset.teststart); return; }
    const tn = e.target.closest('[data-teststart-name],[data-teststop-name]');
    if (tn) { testAction(null, !!tn.dataset.teststartName, { name: tn.dataset.teststartName || tn.dataset.teststopName, className: tn.dataset.cls }); return; }
    const d = e.target.closest('[data-details]');
    if (d) {
      const snap = T.live[Number(d.dataset.details)];
      tfetch('api/work/' + snap.studentId).then((r) => (r.ok ? r.json() : snap)).catch(() => snap)
        .then((full) => showDetails({ ...snap, ...full, challenges: Object.fromEntries(Object.entries(full.challenges || snap.challenges).map(([k, v]) => [k, { ...(snap.challenges[k] || {}), ...v }])) }, T.live, true));
    }
  });
  $('fileRows').addEventListener('click', (e) => {
    const d = e.target.closest('[data-details]');
    if (d) showDetails(T.files[Number(d.dataset.details)], T.files, false);
  });
  const liveSel = () => { const f = $('liveClass').value; return T.live.filter((s) => inClassFilter(s, f)); };
  const liveName = () => { const f = $('liveClass').value; return f ? (f === '-' ? 'no class' : 'class ' + f) : 'live class'; };
  $('btnReportLive').onclick = () => buildReport(liveSel(), liveName());
  $('btnCsvLive').onclick = () => exportCsv(liveSel().slice().sort(byClassThenName), `microbit-${liveName().replace(/\s+/g, '-')}-progress.csv`);
  $('btnReportFiles').onclick = () => buildReport(T.files, 'saved work files');
  $('btnCsvFiles').onclick = () => exportCsv(T.files, 'microbit-class-progress.csv');
  $('btnClearFiles').onclick = () => { T.files = []; renderFiles(); };
  $('files').onchange = (e) => { addFiles([...e.target.files]); e.target.value = ''; };
  const drop = $('drop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles([...e.dataTransfer.files]); });
  $('modalClose').onclick = closeModal;
  $('modal').addEventListener('pointerdown', (e) => { if (e.target === $('modal')) closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
  renderFiles();
  showServerInfo();
  $('shareClass').onchange = () => showShare(T.publicBase);
  renderVoiceButton();
  $('btnVoice').onclick = () => {
    const on = !voiceOn();
    try { localStorage.setItem(VOICE_KEY, on ? 'on' : 'off'); } catch (e) { /* private window */ }
    renderVoiceButton();
    if (on) say('Voice alerts on'); else if (window.speechSynthesis) speechSynthesis.cancel();
  };
  $('btnLogout').onclick = () => { localStorage.removeItem('mbsim.teacherCode'); location.href = 'index.html'; };
  $('btnCode').onclick = () => { T.code = $('tcode').value.trim(); localStorage.setItem('mbsim.teacherCode', T.code); startLive(); };
  $('tcode').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btnCode').click(); });
  setupManage();
  startLive().then(() => {
    // development: teacher.html#watch=<name>&slot=<challenge id>
    const p = new URLSearchParams(location.hash.slice(1));
    const s = p.get('watch') && T.live.find((x) => x.name === p.get('watch'));
    if (s) watchStudent(s.studentId, { slot: p.get('slot') || undefined });
  });
}
window.addEventListener('load', init);
