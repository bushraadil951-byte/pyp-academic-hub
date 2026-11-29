// Teacher appraisal (administrator only): designations, who teaches what, and how their students perform.
import { Router } from 'express';
import { ACADEMIC_YEAR, MARK_SECTIONS, ROLES } from '../config.js';
import { User } from '../models/User.js';
import { MarkSheet } from '../models/MarkSheet.js';
import { TeachingAssignment } from '../models/TeachingAssignment.js';
import { AppraisalSettings } from '../models/AppraisalSettings.js';
import { Designation, DEFAULT_DESIGNATIONS } from '../models/Designation.js';
import { TeacherProfile } from '../models/TeacherProfile.js';
import { AppraisalSnapshot } from '../models/AppraisalSnapshot.js';
import { AppraisalAudit } from '../models/AppraisalAudit.js';
import { requireAuth } from '../middleware/auth.js';
import { HttpError, bad, notFound, oid, wrap, str } from '../utils/helpers.js';
import { BAND_LABELS, DEFAULT_SETTINGS, HOME_ROOM, SUBJECTS, basisText, buildLookups, classificationReport, computeAppraisals, pool } from '../utils/appraisalMath.js';

const router = Router();
router.use(requireAuth(ROLES.ADMIN));

const GRADES = ['Nursery', 'KG-1', 'KG-2', 'Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const gradeNo = (g) => GRADES.indexOf(g);
const label = (s) => (s === HOME_ROOM ? 'all remaining subjects' : s);

const audit = (req, action, detail = '') => AppraisalAudit.create({ by: req.user?.name || req.user?.email || 'Administrator', action, detail }).catch(() => {});

async function getSettings() {
  const d = await AppraisalSettings.findOne({ key: 'settings' }).lean();
  const D = DEFAULT_SETTINGS;
  if (!d) return D;
  return {
    weights12: { ...D.weights12, ...(d.weights12 || {}) },
    meeting: d.meeting ?? D.meeting, exceeding: d.exceeding ?? D.exceeding,
    descMeeting: d.descMeeting ?? D.descMeeting, descExceeding: d.descExceeding ?? D.descExceeding,
    minSample: d.minSample ?? D.minSample,
  };
}
const settingsOut = async () => ({ ...(await getSettings()), labels: BAND_LABELS });

// ── Settings ─────────────────────────────────────────────────────────────────
router.get('/settings', wrap(async (_req, res) => res.json(await settingsOut())));

router.put('/settings', wrap(async (req, res) => {
  const w = req.body.weights12 || {};
  const weights12 = {};
  for (const k of ['SA', 'DT']) {
    const v = Number(w[k]);
    if (!Number.isFinite(v) || v < 0 || v > 100) throw bad(`The ${k} weight must be a number from 0 to 100.`);
    weights12[k] = v;
  }
  if (Math.abs(weights12.SA + weights12.DT - 100) > 0.001) throw bad('The SA and DT weights must total 100%.');
  const pair = (a, b, name) => {
    const x = Number(a), y = Number(b);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x <= 0 || y > 100 || x >= y) throw bad(`${name}: Meeting must start below Exceeding, both between 0 and 100.`);
    return [x, y];
  };
  const [meeting, exceeding] = pair(req.body.meeting, req.body.exceeding, 'Student bands');
  const [descMeeting, descExceeding] = pair(req.body.descMeeting, req.body.descExceeding, 'Teacher descriptor');
  const minSample = Number(req.body.minSample);
  if (!Number.isInteger(minSample) || minSample < 0 || minSample > 10000) throw bad('The minimum sample must be a whole number.');
  await AppraisalSettings.findOneAndUpdate({ key: 'settings' }, { $set: { weights12, meeting, exceeding, descMeeting, descExceeding, minSample } }, { upsert: true, new: true, setDefaultsOnInsert: true });
  await audit(req, 'Settings changed', `SA ${weights12.SA}% + DT ${weights12.DT}%; student bands ${meeting}/${exceeding}; descriptor ${descMeeting}/${descExceeding}; minimum sample ${minSample}`);
  res.json(await settingsOut());
}));

// ── Designations (labels only) ───────────────────────────────────────────────
async function designations() {
  if (!(await Designation.estimatedDocumentCount())) await Designation.insertMany(DEFAULT_DESIGNATIONS.map((name) => ({ name }))).catch(() => {});
  return Designation.find({}).collation({ locale: 'en' }).sort({ name: 1 }).lean();
}
const dOut = (d) => ({ id: String(d._id), name: d.name, active: d.active !== false });

router.get('/designations', wrap(async (_req, res) => res.json((await designations()).map(dOut))));

router.post('/designations', wrap(async (req, res) => {
  const name = str(req.body.name);
  if (!name || name.length > 60) throw bad('Enter a designation name (up to 60 characters).');
  try { const d = await Designation.create({ name }); await audit(req, 'Designation added', name); res.status(201).json(dOut(d)); }
  catch (e) { if (e.code === 11000) throw new HttpError(409, `“${name}” already exists.`); throw e; }
}));

router.put('/designations/:id', wrap(async (req, res) => {
  const d = await Designation.findById(oid(req.params.id));
  if (!d) throw notFound('Designation not found.');
  if (req.body.name !== undefined) { const name = str(req.body.name); if (!name || name.length > 60) throw bad('Enter a designation name (up to 60 characters).'); d.name = name; }
  if (req.body.active !== undefined) d.active = !!req.body.active;
  try { await d.save(); } catch (e) { if (e.code === 11000) throw new HttpError(409, 'That name already exists.'); throw e; }
  await audit(req, 'Designation changed', `${d.name}${d.active ? '' : ' (inactive)'}`);
  res.json(dOut(d));
}));

// ── Teacher directory ────────────────────────────────────────────────────────
async function teacherList() {
  const [users, profiles, ds, counts] = await Promise.all([
    User.find({ role: ROLES.TEACHER }).collation({ locale: 'en' }).sort({ name: 1 }).select('name email').lean(),
    TeacherProfile.find({}).lean(),
    designations(),
    TeachingAssignment.aggregate([{ $match: { academicYear: ACADEMIC_YEAR } }, { $group: { _id: '$teacher', n: { $sum: 1 } } }]),
  ]);
  const dName = new Map(ds.map((d) => [String(d._id), d.name]));
  const prof = new Map(profiles.map((p) => [String(p.teacher), p]));
  const cnt = new Map(counts.map((c) => [String(c._id), c.n]));
  return users.map((u) => {
    const p = prof.get(String(u._id));
    return {
      id: String(u._id), name: u.name, email: u.email || '', staffCode: p?.staffCode || '', active: p ? p.active !== false : true,
      designations: (p?.designations || []).map((x) => ({ id: String(x), name: dName.get(String(x)) })).filter((x) => x.name),
      assignments: cnt.get(String(u._id)) || 0,
    };
  });
}

router.get('/teachers', wrap(async (_req, res) => res.json({ teachers: await teacherList(), designations: (await designations()).map(dOut) })));

router.put('/teachers/:id', wrap(async (req, res) => {
  const u = await User.findOne({ _id: oid(req.params.id), role: ROLES.TEACHER }).select('name').lean();
  if (!u) throw notFound('Teacher not found.');
  const ids = [...new Set((Array.isArray(req.body.designations) ? req.body.designations : []).map(String))];
  const found = ids.length ? await Designation.find({ _id: { $in: ids.map(oid) } }).select('name').lean() : [];
  if (found.length !== ids.length) throw bad('One of the designations no longer exists.');
  const staffCode = str(req.body.staffCode).slice(0, 40);
  await TeacherProfile.findOneAndUpdate({ teacher: u._id }, { $set: { staffCode, active: req.body.active !== false, designations: found.map((d) => d._id) } }, { upsert: true, new: true, setDefaultsOnInsert: true });
  await audit(req, 'Teacher updated', `${u.name}: ${found.map((d) => d.name).join(', ') || 'no designations'}${req.body.active === false ? ' · inactive' : ''}`);
  res.json({ ok: true });
}));

// ── Teaching assignments (independent of designations) ───────────────────────
router.get('/assignments', wrap(async (_req, res) => {
  const [teachers, rows] = await Promise.all([teacherList(), TeachingAssignment.find({ academicYear: ACADEMIC_YEAR }).lean()]);
  const by = new Map();
  for (const a of rows) { const k = String(a.teacher); if (!by.has(k)) by.set(k, []); by.get(k).push({ grade: a.grade, section: a.section, subject: a.subject, startDate: a.startDate || '', endDate: a.endDate || '' }); }
  const sort = (x, y) => gradeNo(x.grade) - gradeNo(y.grade) || x.section.localeCompare(y.section) || x.subject.localeCompare(y.subject);
  res.json({ academicYear: ACADEMIC_YEAR, grades: GRADES, sections: MARK_SECTIONS, subjects: SUBJECTS, homeRoom: HOME_ROOM, teachers: teachers.map((t) => ({ ...t, assignments: (by.get(t.id) || []).sort(sort) })) });
}));

function cleanRow(a, where = '') {
  if (!GRADES.includes(a.grade)) throw bad(`${where}Choose a grade for every row.`);
  if (!MARK_SECTIONS.includes(a.section)) throw bad(`${where}Choose a section for every row.`);
  if (a.subject !== HOME_ROOM && !SUBJECTS.includes(a.subject)) throw bad(`${where}Choose a subject for every row.`);
  const startDate = str(a.startDate), endDate = str(a.endDate);
  if ((startDate && !DATE.test(startDate)) || (endDate && !DATE.test(endDate))) throw bad(`${where}Dates must look like 2026-08-15.`);
  if (startDate && endDate && endDate < startDate) throw bad(`${where}The end date is before the start date.`);
  return { grade: a.grade, section: a.section, subject: a.subject, startDate, endDate };
}

// Replaces everything one teacher teaches. body: { assignments: [{ grade, section, subject, startDate?, endDate? }] }
router.put('/assignments/:teacherId', wrap(async (req, res) => {
  const teacher = await User.findOne({ _id: oid(req.params.teacherId), role: ROLES.TEACHER }).select('name').lean();
  if (!teacher) throw notFound('Teacher not found.');
  const input = Array.isArray(req.body.assignments) ? req.body.assignments : [];
  if (input.length > 300) throw bad('That is too many rows for one teacher.');
  const seen = new Set(), rows = [];
  for (const a of input) {
    const r = cleanRow(a);
    const key = `${r.grade}|${r.section}|${r.subject}`;
    if (seen.has(key)) throw bad(`${r.grade} ${r.section} ${label(r.subject)} is listed twice.`);
    seen.add(key);
    rows.push({ ...r, teacher: teacher._id, academicYear: ACADEMIC_YEAR });
  }
  if (rows.length) {
    const clash = await TeachingAssignment.find({ academicYear: ACADEMIC_YEAR, teacher: { $ne: teacher._id }, $or: rows.map((r) => ({ grade: r.grade, section: r.section, subject: r.subject })) }).populate('teacher', 'name').lean();
    if (clash.length) { const c = clash[0]; throw new HttpError(409, `${c.grade} ${c.section} ${label(c.subject)} is already assigned to ${c.teacher?.name || 'another teacher'}. Remove it from them first.`); }
  }
  await TeachingAssignment.deleteMany({ academicYear: ACADEMIC_YEAR, teacher: teacher._id });
  if (rows.length) await TeachingAssignment.insertMany(rows);
  await audit(req, 'Assignments saved', `${teacher.name}: ${rows.length} class-subject${rows.length === 1 ? '' : 's'}`);
  res.json({ saved: rows.length });
}));

// Bulk import. body: { rows: [{ email, grade, section, subject, startDate?, endDate? }] }. Adds to what is there; skips and explains what it cannot add.
router.post('/assignments/import', wrap(async (req, res) => {
  const input = Array.isArray(req.body.rows) ? req.body.rows : [];
  if (!input.length) throw bad('The file has no rows.');
  if (input.length > 1500) throw bad('Please import up to 1500 rows at a time.');
  const users = await User.find({ role: ROLES.TEACHER }).select('name email').lean();
  const byEmail = new Map(users.map((u) => [String(u.email || '').toLowerCase(), u]));
  const existing = await TeachingAssignment.find({ academicYear: ACADEMIC_YEAR }).lean();
  const taken = new Map(existing.map((a) => [`${a.grade}|${a.section}|${a.subject}`, String(a.teacher)]));
  const add = [], skipped = [];
  input.forEach((raw, i) => {
    const line = i + 2;
    try {
      const u = byEmail.get(str(raw.email).toLowerCase());
      if (!u) throw bad('No teacher with that email.');
      const r = cleanRow({ ...raw, subject: /^all/i.test(str(raw.subject)) ? HOME_ROOM : str(raw.subject) });
      const key = `${r.grade}|${r.section}|${r.subject}`;
      const holder = taken.get(key);
      if (holder === String(u._id)) throw bad('Already assigned to this teacher.');
      if (holder) throw bad('Already assigned to another teacher.');
      taken.set(key, String(u._id));
      add.push({ ...r, teacher: u._id, academicYear: ACADEMIC_YEAR });
    } catch (e) { skipped.push({ line, reason: e.message }); }
  });
  if (add.length) await TeachingAssignment.insertMany(add);
  await audit(req, 'Assignments imported', `${add.length} added, ${skipped.length} skipped`);
  res.json({ added: add.length, skipped: skipped.slice(0, 100), skippedCount: skipped.length });
}));

// ── Results ──────────────────────────────────────────────────────────────────
async function compute() {
  const [settings, assignments, students, sheets, teachers] = await Promise.all([
    getSettings(),
    TeachingAssignment.find({ academicYear: ACADEMIC_YEAR }).lean(),
    User.find({ role: ROLES.STUDENT }).select('grade section').lean(),
    MarkSheet.find({ academicYear: ACADEMIC_YEAR, kind: { $in: ['SA', 'DT'] } }).lean(),
    teacherList(),
  ]);
  const lookups = buildLookups({ students: students.map((s) => ({ id: String(s._id), grade: s.grade, section: s.section })), sheets, tests: [], results: [] });
  const byTeacher = computeAppraisals({ assignments: assignments.map((a) => ({ teacher: String(a.teacher), grade: a.grade, section: a.section, subject: a.subject })), lookups, settings });
  const numbers = { DT: [], SA: [] };
  for (const sh of sheets) { const n = numbers[sh.kind]; if (n && !n.includes(sh.number)) n.push(sh.number); }
  numbers.DT.sort((a, b) => a - b); numbers.SA.sort((a, b) => a - b);
  return { settings, teachers, byTeacher, lookups, numbers };
}

const EMPTY = { rows: [], sections: [], subjects: [], excluded: [], totals: pool([], DEFAULT_SETTINGS), assigned: 0, counted: 0, status: 'NO_LOAD', lowSample: false, band: null };
const reportOf = (t, byTeacher, settings) => ({
  academicYear: ACADEMIC_YEAR, settings, labels: BAND_LABELS,
  teacher: { id: t.id, name: t.name, email: t.email, staffCode: t.staffCode, active: t.active, designations: t.designations },
  basis: `${basisText('Grade 1', settings)} (Early Years: SA 100%)`,
  reportDate: new Date().toISOString().slice(0, 10),
  ...(byTeacher[t.id] || EMPTY),
});

// Every teacher with their headline figures.
router.get('/overview', wrap(async (_req, res) => {
  const { settings, teachers, byTeacher } = await compute();
  res.json({
    academicYear: ACADEMIC_YEAR, settings, labels: BAND_LABELS,
    teachers: teachers.map((t) => {
      const a = byTeacher[t.id] || EMPTY;
      return { id: t.id, name: t.name, email: t.email, active: t.active, designations: t.designations, status: a.status, lowSample: a.lowSample, assigned: a.assigned, counted: a.counted,
        classes: a.sections.map((s) => `${s.grade} ${s.section}`), assessed: a.totals.assessed, me: a.totals.me, ee: a.totals.ee, bme: a.totals.bme, moaPct: a.totals.moaPct, achievement: a.totals.achievement, band: a.band };
    }),
  });
}));

// One teacher's report (Tables A to D).
router.get('/teacher/:id', wrap(async (req, res) => {
  const { settings, teachers, byTeacher } = await compute();
  const t = teachers.find((x) => x.id === String(oid(req.params.id)));
  if (!t) throw notFound('Teacher not found.');
  res.json(reportOf(t, byTeacher, settings));
}));

// Publish: keep a copy of the report, the settings used and the date.
router.post('/teacher/:id/publish', wrap(async (req, res) => {
  const { settings, teachers, byTeacher } = await compute();
  const t = teachers.find((x) => x.id === String(oid(req.params.id)));
  if (!t) throw notFound('Teacher not found.');
  const report = reportOf(t, byTeacher, settings);
  if (report.status === 'NO_LOAD' || report.status === 'NO_DATA') throw bad('There is nothing to publish yet: this teacher has no counted class-subjects.');
  const s = await AppraisalSnapshot.create({ teacher: t.id, academicYear: ACADEMIC_YEAR, publishedBy: req.user?.name || req.user?.email || 'Administrator', settings, report });
  await audit(req, 'Report published', `${t.name}: ${report.band ? BAND_LABELS[report.band] : '—'}, ${report.status}`);
  res.status(201).json({ id: String(s._id), publishedAt: s.publishedAt });
}));

router.get('/teacher/:id/snapshots', wrap(async (req, res) => {
  const list = await AppraisalSnapshot.find({ teacher: oid(req.params.id) }).sort({ publishedAt: -1 }).limit(50).lean();
  res.json(list.map((s) => ({ id: String(s._id), academicYear: s.academicYear, publishedAt: s.publishedAt, publishedBy: s.publishedBy, band: s.report?.band || null, moaPct: s.report?.totals?.moaPct ?? null, status: s.report?.status })));
}));

router.get('/snapshots/:sid', wrap(async (req, res) => {
  const s = await AppraisalSnapshot.findById(oid(req.params.sid)).lean();
  if (!s) throw notFound('Snapshot not found.');
  res.json({ ...s.report, snapshot: { id: String(s._id), publishedAt: s.publishedAt, publishedBy: s.publishedBy } });
}));

// School-wide tables from every teacher's counted class-subjects: by grade, by subject, and each class-subject with its teacher.
router.get('/reports', wrap(async (_req, res) => {
  const { settings, teachers, byTeacher } = await compute();
  const name = new Map(teachers.map((t) => [t.id, t.name]));
  const rows = [];
  for (const [tid, a] of Object.entries(byTeacher)) for (const r of a.rows) if (r.complete) rows.push({ ...r, teacher: name.get(tid) || '—' });
  const sum = (key, mk) => { const m = new Map(); for (const r of rows) { const k = key(r); if (!m.has(k)) m.set(k, { ...mk(r), list: [] }); m.get(k).list.push(r); } return [...m.values()].map(({ list, ...g }) => ({ ...g, count: list.length, ...pool(list, settings) })); };
  const g = (x, y) => gradeNo(x.grade) - gradeNo(y.grade);
  res.json({
    academicYear: ACADEMIC_YEAR, settings, labels: BAND_LABELS,
    classes: rows.sort((x, y) => g(x, y) || x.section.localeCompare(y.section) || x.subject.localeCompare(y.subject)),
    grades: sum((r) => r.grade, (r) => ({ grade: r.grade })).sort(g),
    subjects: sum((r) => r.subject, (r) => ({ subject: r.subject })).sort((x, y) => x.subject.localeCompare(y.subject)),
  });
}));

// Performance classification / grade and section overview: ME and EE counts and % per class and subject, with Grade Overall rows, a total and an average.
//   ?kind=DT | SA | APPRAISAL   &number=all|1|2…   &teacher=<id> (APPRAISAL only: just that teacher's classes and subjects)
router.get('/classification', wrap(async (req, res) => {
  const kind = ['DT', 'SA', 'APPRAISAL'].includes(req.query.kind) ? req.query.kind : 'DT';
  const number = kind === 'APPRAISAL' || !req.query.number ? 'all' : String(req.query.number);
  const { settings, teachers, byTeacher, lookups, numbers } = await compute();
  let allowed = null, teacher = null;
  if (kind === 'APPRAISAL' && req.query.teacher) {
    const t = teachers.find((x) => x.id === String(oid(req.query.teacher)));
    if (!t) throw notFound('Teacher not found.');
    teacher = { id: t.id, name: t.name };
    allowed = new Set((byTeacher[t.id]?.rows || []).map((r) => `${r.grade}|${r.section}|${r.subject}`));
  }
  res.json({ academicYear: ACADEMIC_YEAR, kind, number, numbers, teacher, settings, ...classificationReport({ lookups, settings, kind, number, allowed }) });
}));

// ── Audit log ────────────────────────────────────────────────────────────────
router.get('/audit', wrap(async (_req, res) => {
  const list = await AppraisalAudit.find({}).sort({ at: -1 }).limit(300).lean();
  res.json(list.map((a) => ({ id: String(a._id), at: a.at, by: a.by, action: a.action, detail: a.detail })));
}));

export default router;
