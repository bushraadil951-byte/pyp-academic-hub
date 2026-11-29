// Teacher appraisal, worked out from student results. Pure functions (no database access) so the maths is easy to test.
//
// Rules (Teacher Performance Appraisal Module, v1):
//   Early Years (Nursery, KG-1, KG-2): SA only (100%).   Grade 1 and above: SA + DT (default 50% / 50%, editable).   IBT is not used.
//   Each student gets a weighted score from the assessments they took (a student who missed one is still counted on the other,
//   with the weights rescaled). A class-subject is Complete only when every required assessment has been uploaded for the class;
//   otherwise it is left out of the totals and flagged Provisional.
//   Student bands: below ME (under 60%), ME (60% to below 80%), EE (80% and above).
//   A teacher's counts are pooled over all Complete class-subjects; the descriptor comes from the share of student-assessments at
//   ME or above (ME+ %). Percentages are always worked out from raw counts and only rounded for display.
import { collapseStrands } from './marksMath.js';
import { round1, safeAvg } from './math.js';

export const EY_GRADES = ['Nursery', 'KG-1', 'KG-2'];
export const SUBJECTS = ['English', 'Hindi', 'Urdu', 'Maths', 'Science', 'ICT', 'Arts', 'PE', 'Islamic Studies'];
export const HOME_ROOM = 'ALL';                                   // legacy assignment meaning "every subject of this class not given to someone else"
export const DEFAULT_SETTINGS = { weights12: { SA: 50, DT: 50 }, meeting: 60, exceeding: 80, descMeeting: 60, descExceeding: 80, minSample: 10 };
export const BAND_LABELS = { EE: 'Exceeding Expectation', ME: 'Meeting Expectation', BME: 'Below Meeting Expectations' };

export const typesFor = (grade) => (EY_GRADES.includes(grade) ? ['SA'] : ['SA', 'DT']);
export const weightsFor = (grade, settings) => (EY_GRADES.includes(grade) ? { SA: 100 } : (settings.weights12 || DEFAULT_SETTINGS.weights12));
export const basisText = (grade, settings) => { const w = weightsFor(grade, settings); return typesFor(grade).map((t) => `${t} ${w[t]}%`).join(' + '); };

// Descriptor for a share of student-assessments at ME or above.
export function bandOf(pct, settings) {
  if (pct === null || pct === undefined) return null;
  const meeting = settings.descMeeting ?? settings.meeting, exceeding = settings.descExceeding ?? settings.exceeding;
  return pct >= exceeding ? 'EE' : pct >= meeting ? 'ME' : 'BME';
}
// Band for one student's own weighted score.
export const studentBand = (score, settings) => (score >= settings.exceeding ? 'EE' : score >= settings.meeting ? 'ME' : 'BME');

// students: [{ id, grade, section }]    sheets: lean MarkSheet docs (kind SA / DT)
// tests: [{ id, subject }]              results: [{ student, test, percent }]
export function buildLookups({ students, sheets, tests, results }) {
  const gradeOf = new Map(students.map((s) => [s.id, s.grade]));
  const roster = new Map();
  for (const s of students) {
    const k = `${s.grade}|${s.section}`;
    if (!roster.has(k)) roster.set(k, []);
    roster.get(k).push(s.id);
  }

  // marks[studentId] = Map('SA|Maths' -> [percent, ...]), one percent per numbered assessment.
  // A sheet for one section wins over a whole-grade sheet for the same assessment.
  const slot = new Map();                                                    // 'student|kind|number|subject' -> percent
  const ordered = [...collapseStrands(sheets)].sort((a, b) => (a.section ? 1 : 0) - (b.section ? 1 : 0));
  for (const sh of ordered) {
    for (const m of sh.marks) {
      const id = String(m.student);
      const max = m.max ?? sh.maxMarks;
      if (gradeOf.get(id) !== sh.grade || !(max > 0)) continue;
      slot.set(`${id}|${sh.kind}|${sh.number}|${sh.subject}`, (m.marks / max) * 100);
    }
  }
  const marks = new Map();
  const byNum = new Map();                                                   // id -> Map('KIND|Subject' -> Map(number -> percent))
  for (const [key, pct] of slot) {
    const [id, kind, number, subject] = key.split('|');
    if (!byNum.has(id)) byNum.set(id, new Map());
    const nk = `${kind}|${subject}`;
    if (!byNum.get(id).has(nk)) byNum.get(id).set(nk, new Map());
    byNum.get(id).get(nk).set(number, pct);
    if (!marks.has(id)) marks.set(id, new Map());
    const mk = `${kind}|${subject}`;
    if (!marks.get(id).has(mk)) marks.get(id).set(mk, []);
    marks.get(id).get(mk).push(pct);
  }

  // ibt[studentId] = Map('Mathematics' -> [percent, ...])
  const testSubject = new Map(tests.map((t) => [String(t.id), t.subject]));
  const ibt = new Map();
  for (const r of results) {
    const subject = testSubject.get(String(r.test));
    if (!subject || typeof r.percent !== 'number') continue;
    const id = String(r.student);
    if (!ibt.has(id)) ibt.set(id, new Map());
    if (!ibt.get(id).has(subject)) ibt.get(id).set(subject, []);
    ibt.get(id).get(subject).push(r.percent);
  }
  return { roster, marks, ibt, byNum };
}

const avg = (a) => (a && a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const pctOf = (n, d) => (d > 0 ? round1((n / d) * 100) : null);

// ── One class and subject ────────────────────────────────────────────────────
// Returns the counts and averages for the students who have every required mark. When a required assessment has not been
// uploaded for the class, the row is not Complete and carries a reason instead of counts.
export function scoreClassSubject(lookups, grade, section, subject, settings) {
  const ids = lookups.roster.get(`${grade}|${section}`) || [];
  const types = typesFor(grade);
  const W = weightsFor(grade, settings);
  const present = Object.fromEntries(types.map((t) => [t, false]));
  const counted = [];
  for (const id of ids) {
    const vals = {};
    for (const t of types) { const v = avg(lookups.marks.get(id)?.get(`${t}|${subject}`)); if (v !== null) { vals[t] = v; present[t] = true; } }
    const have = types.filter((t) => vals[t] !== undefined);
    if (have.length) {                                                      // counted on whatever they took
      const w = have.map((t) => Math.max(0, Number(W[t]) || 0)), tot = w.reduce((a, b) => a + b, 0);
      counted.push({ vals, score: tot > 0 ? have.reduce((s, t, i) => s + vals[t] * w[i], 0) / tot : avg(have.map((t) => vals[t])) });
    }
  }
  const missing = types.filter((t) => !present[t]);
  const base = { roster: ids.length, types, missing, basis: basisText(grade, settings) };
  if (missing.length) {
    return { ...base, complete: false, hasData: types.some((t) => present[t]), reason: missing.length === types.length ? 'No results uploaded yet' : `${missing.join(', ')} not yet uploaded`, assessed: 0 };
  }
  if (!counted.length) return { ...base, complete: false, hasData: true, reason: 'No results uploaded yet', assessed: 0 };
  const n = counted.length;
  const bands = counted.map((c) => studentBand(c.score, settings));
  const ee = bands.filter((b) => b === 'EE').length, me = bands.filter((b) => b === 'ME').length, bme = bands.length - ee - me;
  return {
    ...base, complete: true, hasData: true, reason: null,
    assessed: n,
    // SA and DT on their own (same students as the combined figure): average and ME / EE / below counts for each.
    by: Object.fromEntries(types.map((t) => {
      const v = counted.map((c) => c.vals[t]).filter((x) => x !== undefined), k = v.length;
      const e = v.filter((x) => x >= settings.exceeding).length, m = v.filter((x) => x >= settings.meeting && x < settings.exceeding).length;
      return [t, { assessed: k, avg: round1(safeAvg(v)), me: m, ee: e, bme: k - m - e, mePct: pctOf(m, k), eePct: pctOf(e, k), moaPct: pctOf(m + e, k) }];
    })),
    scoreSum: counted.reduce((s, c) => s + c.score, 0),
    achievement: round1(safeAvg(counted.map((c) => c.score))),
    me, ee, bme, mePct: pctOf(me, n), eePct: pctOf(ee, n), bmePct: pctOf(bme, n), moaPct: pctOf(me + ee, n),
    band: bandOf(((me + ee) / n) * 100, settings),                                   // from the raw share, never from a rounded one
  };
}

// Adds up the counts of Complete rows. Percentages come from the pooled counts.
export function pool(rows, settings) {
  const c = rows.filter((r) => r.complete);
  const n = c.reduce((s, r) => s + r.assessed, 0);
  const me = c.reduce((s, r) => s + r.me, 0), ee = c.reduce((s, r) => s + r.ee, 0), bme = c.reduce((s, r) => s + r.bme, 0);
  if (!n) return { assessed: 0, me: 0, ee: 0, bme: 0, mePct: null, eePct: null, bmePct: null, moaPct: null, achievement: null, band: null, rows: 0, by: {} };
  const by = {};
  for (const t of ['SA', 'DT']) {
    const L = c.filter((r) => r.by?.[t]);
    if (!L.length) continue;
    const a = L.reduce((s, r) => s + r.by[t].assessed, 0), m = L.reduce((s, r) => s + r.by[t].me, 0), e = L.reduce((s, r) => s + r.by[t].ee, 0);
    by[t] = { assessed: a, me: m, ee: e, bme: a - m - e, mePct: pctOf(m, a), eePct: pctOf(e, a), moaPct: pctOf(m + e, a), avg: round1(L.reduce((s, r) => s + r.by[t].avg * r.by[t].assessed, 0) / a) };
  }
  return {
    assessed: n, me, ee, bme, rows: c.length, by,
    mePct: pctOf(me, n), eePct: pctOf(ee, n), bmePct: pctOf(bme, n), moaPct: pctOf(me + ee, n),
    achievement: round1(c.reduce((s, r) => s + r.scoreSum, 0) / n),
    band: bandOf(((me + ee) / n) * 100, settings),
  };
}

const gradeNo = (g) => (EY_GRADES.includes(g) ? EY_GRADES.indexOf(g) - 10 : parseInt(String(g).replace(/\D/g, ''), 10) || 99);
const byClass = (x, y) => gradeNo(x.grade) - gradeNo(y.grade) || x.section.localeCompare(y.section) || (x.subject || '').localeCompare(y.subject || '');
const group = (rows, keyFn, mk) => { const m = new Map(); for (const r of rows) { const k = keyFn(r); if (!m.has(k)) m.set(k, { ...mk(r), list: [] }); m.get(k).list.push(r); } return [...m.values()]; };

// assignments: [{ teacher, grade, section, subject }] for everyone (needed to know which subjects a home room teacher does NOT teach)
// Returns { [teacherId]: { rows, sections, subjects, totals, assigned, counted, status, lowSample, band } }
export function computeAppraisals({ assignments, lookups, settings }) {
  const explicit = new Map();
  for (const a of assignments) {
    if (a.subject === HOME_ROOM) continue;
    const k = `${a.grade}|${a.section}`;
    if (!explicit.has(k)) explicit.set(k, new Set());
    explicit.get(k).add(a.subject);
  }
  const out = {};
  for (const a of assignments) {
    const t = (out[a.teacher] ??= { rows: [] });
    const legacyAll = a.subject === HOME_ROOM;
    let subjects = [a.subject];
    if (legacyAll) {
      const taken = explicit.get(`${a.grade}|${a.section}`) || new Set();
      subjects = SUBJECTS.filter((s) => !taken.has(s) && scoreClassSubject(lookups, a.grade, a.section, s, settings).hasData);
      if (!subjects.length) t.rows.push({ grade: a.grade, section: a.section, subject: 'All subjects', complete: false, reason: 'No results uploaded yet', assessed: 0, types: typesFor(a.grade), missing: typesFor(a.grade) });
    }
    for (const subject of subjects) t.rows.push({ grade: a.grade, section: a.section, subject, ...scoreClassSubject(lookups, a.grade, a.section, subject, settings) });
  }
  for (const t of Object.values(out)) {
    t.rows.sort(byClass);
    t.assigned = t.rows.length;
    t.totals = pool(t.rows, settings);
    t.counted = t.totals.rows;
    t.sections = group(t.rows, (r) => `${r.grade}|${r.section}`, (r) => ({ grade: r.grade, section: r.section }))
      .map(({ list, ...g }) => ({ ...g, subjects: list.length, ...pool(list, settings) })).sort(byClass);
    t.subjects = group(t.rows, (r) => r.subject, (r) => ({ subject: r.subject }))
      .map(({ list, ...g }) => ({ ...g, classes: list.map((r) => `${r.grade} ${r.section}`), counted: list.filter((r) => r.complete).length, ...pool(list, settings) }))
      .sort((x, y) => x.subject.localeCompare(y.subject));
    t.excluded = t.rows.filter((r) => !r.complete).map((r) => ({ grade: r.grade, section: r.section, subject: r.subject, reason: r.reason }));
    t.lowSample = t.counted > 0 && t.totals.assessed < (settings.minSample ?? 10);
    t.status = t.assigned === 0 ? 'NO_LOAD' : t.counted === 0 ? 'NO_DATA' : t.counted < t.assigned ? 'PROVISIONAL' : 'COMPLETE';
    t.band = t.totals.band;
  }
  return out;
}

// ── Performance classification (ME / EE counts per class and subject) ────────
export const CLASS_SUBJECTS = ['English', 'Hindi', 'Maths', 'Science', 'Urdu', 'ICT'];           // Science is shown as UOI

// One percentage per student who has results in this subject.
//   kind 'DT' | 'SA'  -> the student's average over the chosen numbered assessment (number 'all' = every one, averaged)
//   kind 'APPRAISAL'  -> the student's weighted score over the assessments they took (a missed one is simply not counted)
export function studentPercents(lookups, grade, section, subject, { kind, number = 'all', settings }) {
  const ids = lookups.roster.get(`${grade}|${section}`) || [];
  const out = [];
  const typeAvg = (id, type) => {
    const key = `${type}|${subject}`;
    if (type === kind && number !== 'all') { const v = lookups.byNum.get(id)?.get(key)?.get(String(number)); return v === undefined ? null : v; }
    return avg(lookups.marks.get(id)?.get(key));
  };
  for (const id of ids) {
    if (kind === 'DT' || kind === 'SA') {
      if (kind === 'DT' && EY_GRADES.includes(grade)) continue;
      const v = typeAvg(id, kind);
      if (v !== null) out.push(v);
    } else {
      const types = typesFor(grade), W = weightsFor(grade, settings);
      const have = types.map((t) => [t, typeAvg(id, t)]).filter(([, v]) => v !== null);
      if (!have.length) continue;                                           // counted on whatever they took
      const w = have.map(([t]) => Math.max(0, Number(W[t]) || 0)), tot = w.reduce((a, b) => a + b, 0);
      out.push(tot > 0 ? have.reduce((sum, [, v], i) => sum + v * w[i], 0) / tot : avg(have.map(([, v]) => v)));
    }
  }
  return out;
}

function cellOf(vals, settings) {
  const n = vals.length;
  if (!n) return null;
  const ee = vals.filter((v) => v >= settings.exceeding).length;
  const me = vals.filter((v) => v >= settings.meeting && v < settings.exceeding).length;
  return { assessed: n, me, ee, bme: n - me - ee };
}
const withPct = (c) => (c ? { ...c, mePct: pctOf(c.me, c.assessed), eePct: pctOf(c.ee, c.assessed), moaPct: pctOf(c.me + c.ee, c.assessed) } : null);

// allowed: null (whole school) or Set of 'grade|section|subject' (one teacher's own subjects and classes)
// Rows are one per section, with a pooled "Overall" row after each grade; `total` pools every section, `average` is the mean of section %.
export function classificationReport({ lookups, settings, kind, number, allowed = null }) {
  const classes = [...lookups.roster.keys()].map((k) => { const [grade, section] = k.split('|'); return { grade, section, students: lookups.roster.get(k).length }; })
    .filter((c) => !(kind === 'DT' && EY_GRADES.includes(c.grade)))
    .sort(byClass);
  const rows = [];
  const acc = Object.fromEntries(CLASS_SUBJECTS.map((s) => [s, { assessed: 0, me: 0, ee: 0, mes: [], ees: [] }]));
  const emptyAcc = () => Object.fromEntries(CLASS_SUBJECTS.map((s) => [s, { assessed: 0, me: 0, ee: 0 }]));
  let gradeAcc = null, gradeName = null, gradeStudents = 0;
  const flush = () => {
    if (gradeAcc && gradeName) {
      const cells = Object.fromEntries(CLASS_SUBJECTS.map((s) => [s, gradeAcc[s].assessed ? withPct({ ...gradeAcc[s], bme: gradeAcc[s].assessed - gradeAcc[s].me - gradeAcc[s].ee }) : null]));
      if (CLASS_SUBJECTS.some((s) => cells[s])) rows.push({ grade: gradeName, section: 'Overall', students: gradeStudents, overall: true, basis: kind === 'APPRAISAL' ? basisText(gradeName, settings) : kind, cells });
    }
  };
  for (const c of classes) {
    const cells = {};
    let any = false;
    for (const sub of CLASS_SUBJECTS) {
      if (allowed && !allowed.has(`${c.grade}|${c.section}|${sub}`)) { cells[sub] = null; continue; }
      const x = withPct(cellOf(studentPercents(lookups, c.grade, c.section, sub, { kind, number, settings }), settings));
      cells[sub] = x;
      if (x) { any = true; const a = acc[sub]; a.assessed += x.assessed; a.me += x.me; a.ee += x.ee; a.mes.push(x.mePct); a.ees.push(x.eePct); }
    }
    if (!any) continue;
    if (c.grade !== gradeName) { flush(); gradeName = c.grade; gradeAcc = emptyAcc(); gradeStudents = 0; }
    for (const sub of CLASS_SUBJECTS) if (cells[sub]) { gradeAcc[sub].assessed += cells[sub].assessed; gradeAcc[sub].me += cells[sub].me; gradeAcc[sub].ee += cells[sub].ee; }
    gradeStudents += c.students;
    rows.push({ ...c, basis: kind === 'APPRAISAL' ? basisText(c.grade, settings) : kind, cells });
  }
  flush();
  const total = {}, average = {};
  for (const sub of CLASS_SUBJECTS) {
    const a = acc[sub];
    total[sub] = a.assessed ? withPct({ assessed: a.assessed, me: a.me, ee: a.ee, bme: a.assessed - a.me - a.ee }) : null;
    average[sub] = a.mes.length ? { mePct: round1(safeAvg(a.mes)), eePct: round1(safeAvg(a.ees)) } : null;
  }
  return { subjects: CLASS_SUBJECTS, rows, total, average, totalStudents: rows.filter((r) => !r.overall).reduce((n, r) => n + r.students, 0) };
}
