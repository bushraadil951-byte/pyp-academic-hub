// DT (Diagnostic Tests), FA and SA: marks entry, CSV bulk upload, analytics, student progress.
import { Router } from 'express';
import { ACADEMIC_YEAR, MARK_GRADES, MARK_KINDS, MARK_SECTIONS, ROLES, columnsFor } from '../config.js';
import { User } from '../models/User.js';
import { MarkSheet } from '../models/MarkSheet.js';
import { requireAuth } from '../middleware/auth.js';
import { bad, notFound, str, wrap } from '../utils/helpers.js';
import { collapseStrands, computeCrossGrade, computeGradeAnalytics, computeStudentSeries } from '../utils/marksMath.js';
import { computeStrandAnalytics, computeStudentStrands } from '../utils/strandMath.js';
import { assertViewGrade, canEditSlot, loadAccess, sectionQuery, uiScope, viewGrades } from '../utils/teacherAccess.js';


const router = Router();
const staff = requireAuth(ROLES.TEACHER, ROLES.ADMIN);
const adminOnly = requireAuth(ROLES.ADMIN);
const EY_GRADES = ['Nursery', 'KG-1', 'KG-2'];
const EY_NO_HINDI = ['Nursery', 'KG-1'];
const EY_UOI = ['UOI-1', 'UOI-2', 'UOI-3', 'UOI-4'];
const isEy = (g) => EY_GRADES.includes(g);
const ALL_GRADES = [...MARK_GRADES, ...EY_GRADES];   // MARK_GRADES stays primary-only: do not add EY to config.js

// Teacher access (rules built in utils/teacherAccess.js). Admins: acc is null, nothing is restricted.
const teacherAcc = async (req) => (req.user?.role === ROLES.TEACHER ? loadAccess(req.user.id) : null);
const checkEditPerm = async (req, grade, section) => {
  const acc = await teacherAcc(req);
  if (acc && !canEditSlot(acc, grade, section)) {
    throw bad(section ? `You do not have editing access for ${grade} section ${section}.` : `You do not have editing access for all of ${grade}: choose one of your sections.`);
  }
};
router.param('kind', (req, _res, next, raw) => {
  const rawStr = String(raw || '').trim().toUpperCase();
  if (rawStr === 'CONFIG' || rawStr === 'HUB') return next();
  const matchKey = Object.keys(MARK_KINDS).find((k) => k.toUpperCase() === rawStr);
  if (!matchKey || !MARK_KINDS[matchKey]) return next(notFound());
  req.kind = matchKey;
  req.cfg = MARK_KINDS[matchKey];
  next();
});

function slot(req, source) {
  const grade = source.grade;
  const section = str(source.section) || null;
  const subject = req.cfg.subjects.find((s) => s.toLowerCase() === str(source.subject).toLowerCase());
  const number = Number(source.number);
  if (!ALL_GRADES.includes(grade)) throw bad('Choose a valid grade.');
  if (section && !MARK_SECTIONS.includes(section)) throw bad('Choose a valid section.');
  if (!subject) throw bad('Choose a valid subject.');
  if (isEy(grade) && req.kind === 'DT') throw bad('EY classes have FA and SA only.');
  if (EY_NO_HINDI.includes(grade) && subject === 'Hindi') throw bad('Hindi is not taught in Nursery and KG-1.');
  return { kind: req.kind, grade, section, subject, strand: null, number, academicYear: ACADEMIC_YEAR };
}

// The strands of a subject for this assessment type, or null when the subject has a single mark (Science, DT).
const strandsOf = (req, subject, grade) => {
  if (subject === 'Science' && isEy(grade) && req.cfg.strands?.Science) return EY_UOI;
  return req.cfg.strands?.[subject] || null;
};
const strandMap = (req, grade) => {
  const m = { ...(req.cfg.strands || {}) };
  if (isEy(grade) && m.Science) m.Science = EY_UOI;
  return m;
};

const studentsOf = (grade, section) =>
  User.find({ role: ROLES.STUDENT, grade, ...(section ? { section } : {}) }).sort({ name: 1 }).select('name email section').lean();
const asStudent = (u) => ({ id: String(u._id), name: u.name, email: u.email || '', section: u.section || '' });

// Sheets for this slot, one per strand (or one with strand null). A sheet for the whole grade (section null) or this
// section; the section-specific one wins. Returns { [strandOrNull]: sheetDoc }.
async function findSheets(s, strands) {
  const wanted = strands || [null];
  const found = await MarkSheet.find({ kind: s.kind, number: s.number, subject: s.subject, grade: s.grade, academicYear: s.academicYear, strand: { $in: wanted }, section: { $in: [null, s.section] } });
  const out = {};
  for (const strand of wanted) {
    const list = found.filter((x) => (x.strand ?? null) === strand);
    out[strand ?? ''] = list.find((x) => x.section) || list[0] || null;
  }
  return out;
}
const getOrCreateSheet = (s, createdBy) => MarkSheet.findOneAndUpdate(
  { kind: s.kind, number: s.number, subject: s.subject, strand: s.strand ?? null, grade: s.grade, section: s.section, academicYear: s.academicYear },
  { $setOnInsert: { ...s, strand: s.strand ?? null, createdBy } }, { upsert: true, new: true });

function applyMark(sheet, studentId, value, remarks, enteredBy) {
  const i = sheet.marks.findIndex((m) => String(m.student) === studentId);
  const entry = { student: studentId, marks: value, remarks: remarks || '', enteredBy, enteredAt: new Date() };
  if (i >= 0) sheet.marks.set(i, entry); else sheet.marks.push(entry);
}
const dropMark = (sheet, studentId) => { sheet.marks = sheet.marks.filter((m) => String(m.student) !== studentId); };
const parseValue = (v, max) => {
  if (v === '' || v === null || v === undefined) return { blank: true };
  const n = Number(String(v).trim());
  return Number.isFinite(n) && n >= 0 && n <= max ? { value: n } : { invalid: true };
};

// ── Student progress (own marks only) ───────────────────────────────────────
router.get('/config', staff, wrap(async (req, res) => {
  const ey = req.query.level === 'ey';
  const levelGrades = ey ? EY_GRADES : MARK_GRADES;
  const scope = uiScope(await teacherAcc(req), levelGrades, MARK_SECTIONS);
  const kinds = Object.entries(MARK_KINDS).filter(([k]) => !ey || k !== 'DT');
  res.json({ academicYear: ACADEMIC_YEAR, kinds: Object.fromEntries(kinds.map(([k, c]) => [k, { ...c, strands: c.strands || {}, columns: columnsFor(c) }])), ...scope, isAdmin: req.user.role === ROLES.ADMIN });
}));

router.get('/hub', staff, wrap(async (req, res) => {
  const acc = await teacherAcc(req);
  const sheets = await MarkSheet.find({ academicYear: ACADEMIC_YEAR, ...(acc ? { grade: { $in: viewGrades(acc) } } : {}) }).select('kind marks.student').lean();
  res.json(Object.entries(MARK_KINDS).map(([kind, cfg]) => {
    const mine = sheets.filter((s) => s.kind === kind);
    return { kind, label: cfg.label, totalSheets: mine.length, totalMarks: mine.reduce((n, s) => n + s.marks.length, 0) };
  }));
}));

// ── Student progress: a student's own DT marks (the student portal page calls this) ──
router.get('/student-progress/:kind', requireAuth(ROLES.STUDENT), wrap(async (req, res) => {
  const s = await User.findById(req.user.id).select('name grade section').lean();
  if (!s) throw notFound('Student not found.');
  if (!ALL_GRADES.includes(s.grade)) throw bad('No marks are recorded for your grade.');
  if (isEy(s.grade) && req.kind === 'DT') throw bad('EY classes have FA and SA only.');
  const subjects = req.cfg.subjects.filter((sub) => !(sub === 'Hindi' && EY_NO_HINDI.includes(s.grade)));
  const section = s.section || null;
  const raw = await MarkSheet.find({ kind: req.kind, grade: s.grade, academicYear: ACADEMIC_YEAR }).lean();
  const strandsBySubject = Object.fromEntries(Object.entries(strandMap(req, s.grade)).filter(([sub]) => subjects.includes(sub)));
  res.json({
    kind: req.kind, label: req.cfg.label, academicYear: ACADEMIC_YEAR,
    student: { id: String(s._id), name: s.name, grade: s.grade, section: s.section || '' },
    ...computeStudentSeries({ sheets: collapseStrands(raw), studentId: s._id, studentSection: section, subjects, numbers: req.cfg.numbers }),
    strands: computeStudentStrands({ sheets: raw, studentId: s._id, studentSection: section, strandsBySubject, numbers: req.cfg.numbers }),
  });
}));

router.get('/:kind/dashboard', staff, wrap(async (req, res) => {
  const ey = req.query.level === 'ey';
  const levelGrades = ey ? EY_GRADES : MARK_GRADES;
  const acc = await teacherAcc(req);
  const grades = acc ? levelGrades.filter((g) => viewGrades(acc).includes(g)) : levelGrades;
  const sheets = await MarkSheet.find({ kind: req.kind, academicYear: ACADEMIC_YEAR, grade: { $in: grades } }).select('marks.student').lean();
  const counts = await Promise.all(grades.map((g) => User.countDocuments({ role: ROLES.STUDENT, grade: g, ...sectionQuery(acc, g, null) })));
  res.json({
    label: req.cfg.label, academicYear: ACADEMIC_YEAR, numbers: req.cfg.numbers,
    totalSheets: sheets.length, totalMarks: sheets.reduce((n, s) => n + s.marks.length, 0), totalStudents: counts.reduce((a, b) => a + b, 0),
    grades: grades.map((g, i) => ({ grade: g, studentCount: counts[i] })),
  });
}));
// ── Entry (one subject + number + grade/section) ────────────────────────────
// Strand subjects (FA/SA English, Hindi, Urdu, Maths) are entered strand by strand: each strand has its own
// maximum marks and its own column.
router.get('/:kind/entry', staff, wrap(async (req, res) => {
  const acc = await teacherAcc(req);
  const defaultGrade = req.query.grade || (acc ? viewGrades(acc)[0] : null) || MARK_GRADES[0];
  assertViewGrade(acc, defaultGrade);
  const defaultSub = req.query.subject || req.cfg?.subjects?.[0] || 'English';
  const defaultNum = Number(req.query.number || req.cfg?.numbers?.[0] || 1);
  const s = slot(req, { ...req.query, grade: defaultGrade, subject: defaultSub, number: defaultNum });
  const strands = strandsOf(req, s.subject, s.grade);
  const secFilter = sectionQuery(acc, s.grade, s.section).section;
  const [students, sheets] = await Promise.all([studentsOf(s.grade, secFilter), findSheets(s, strands)]);
  const slotOut = { grade: s.grade, section: s.section || '', subject: s.subject, number: s.number };

  if (!strands) {
    const sheet = sheets[''];
    const marks = {};
    for (const m of sheet?.marks || []) marks[String(m.student)] = { marks: m.marks, remarks: m.remarks || '' };
    return res.json({
      slot: slotOut, strands: null, students: students.map(asStudent),
      sheet: sheet ? { maxMarks: sheet.maxMarks, testDate: sheet.testDate, section: sheet.section } : null, marks,
    });
  }
  const strandSheets = {}; const marks = {};
  for (const strand of strands) {
    const sh = sheets[strand];
    strandSheets[strand] = sh ? { maxMarks: sh.maxMarks, testDate: sh.testDate } : null;
    for (const m of sh?.marks || []) {
      const row = (marks[String(m.student)] ??= { remarks: '', strands: {} });
      row.strands[strand] = m.marks;
      if (!row.remarks && m.remarks) row.remarks = m.remarks;
    }
  }
  const testDate = strands.map((st) => strandSheets[st]?.testDate).find(Boolean) || null;
  res.json({ slot: slotOut, strands, students: students.map(asStudent), strandSheets, testDate, marks });
}));
router.put('/:kind/entry', staff, wrap(async (req, res) => {
  const s = slot(req, req.body);
  await checkEditPerm(req, s.grade, s.section);
  const strands = strandsOf(req, s.subject, s.grade);
  const rows = Array.isArray(req.body.rows) ? req.body.rows : [];
  const roster = new Map((await studentsOf(s.grade, s.section)).map((u) => [String(u._id), u.name]));
  const testDate = req.body.testDate ? new Date(req.body.testDate) : null;

  let removed = 0; const invalid = []; const savedStudents = new Set();
  const saveInto = async (strand, maxMarks, valueOf) => {
    const sheet = await getOrCreateSheet({ ...s, strand }, req.user.id);
    sheet.maxMarks = maxMarks;
    if (testDate && !Number.isNaN(testDate.getTime())) sheet.testDate = testDate;
    for (const row of rows) {
      const id = String(row.studentId);
      if (!roster.has(id)) continue;
      const v = parseValue(valueOf(row), maxMarks);
      if (v.blank) { const before = sheet.marks.length; dropMark(sheet, id); removed += before - sheet.marks.length; }   // blank = absent
      else if (v.invalid) invalid.push(strand ? `${roster.get(id)} (${strand})` : roster.get(id));
      else { applyMark(sheet, id, v.value, str(row.remarks), req.user.id); savedStudents.add(id); }
    }
    await sheet.save();
  };

  if (!strands) {
    const maxMarks = Number(req.body.maxMarks ?? 25);
    if (!Number.isFinite(maxMarks) || maxMarks <= 0) throw bad('Maximum marks must be more than 0.');
    await saveInto(null, maxMarks, (row) => row.marks);
  } else {
    const maxBy = req.body.maxMarks && typeof req.body.maxMarks === 'object' ? req.body.maxMarks : {};
    for (const strand of strands) {
      const maxMarks = Number(maxBy[strand] ?? 10);
      if (!Number.isFinite(maxMarks) || maxMarks <= 0) throw bad(`Maximum marks for "${strand}" must be more than 0.`);
      await saveInto(strand, maxMarks, (row) => row.strands?.[strand]);
    }
  }
  res.json({ saved: savedStudents.size, removed, invalid });
}));

// ── CSV bulk upload: one row per student, one column per subject
// (or per strand for strand subjects) ────────────────────────────────
router.put('/:kind/bulk', staff, wrap(async (req, res) => {
  const base = slot(req, {
    ...req.body,
    subject: req.cfg.subjects[0],
  });
  await checkEditPerm(req, base.grade, base.section);

  const rows = Array.isArray(req.body.rows)
    ? req.body.rows.slice(0, 1000)
    : [];

  // Students are matched by their school email (their login).
  const byEmail = new Map();
  for (const u of await studentsOf(base.grade, base.section)) {
    if (u.email) byEmail.set(String(u.email).trim().toLowerCase(), String(u._id));
  }

  const columns = columnsFor(req.cfg);

  // Only columns that have at least one mark are used. Empty columns are ignored and need no maximum.
  const hasMark = (v) => v !== undefined && v !== null && String(v).trim() !== '';
  const inFile = [
    ...new Set(
      rows.flatMap((r) =>
        Object.entries(r.marks || {}).filter(([, v]) => hasMark(v)).map(([k]) => k)
      )
    ),
  ]
    .map((k) =>
      columns.find(
        (c) =>
          c.key ===
          k.trim().toLowerCase()
      )
    )
    .filter(Boolean);

  if (!inFile.length) {
    throw bad(
      `The file has no marks in it. Expected headers like: email,${columns
        .slice(0, 3)
        .map((c) => c.key)
        .join(',')}`
    );
  }

  // ------------------------------------------------------------
  // Validate maximum marks BEFORE saving anything.
  // Teacher must explicitly enter a maximum mark.
  // Maximum marks may be whole numbers or .5 increments.
  // ------------------------------------------------------------

  const maxMarksByColumn = {};

  for (const col of inFile) {
    const rawMax =
      req.body.maxMarks?.[col.key];

    if (
      rawMax === undefined ||
      rawMax === null ||
      String(rawMax).trim() === ''
    ) {
      throw bad(
        `Maximum marks for "${col.label}" must be entered.`
      );
    }

    const max = Number(rawMax);

    if (
      !Number.isFinite(max) ||
      max <= 0
    ) {
      throw bad(
        `Maximum marks for "${col.label}" must be greater than 0.`
      );
    }

    // Allow only 0.5 increments:
    // 10, 10.5, 11, 11.5, 12, etc.
    if (!Number.isInteger(max * 2)) {
      throw bad(
        `Maximum marks for "${col.label}" must be in 0.5 increments.`
      );
    }

    maxMarksByColumn[col.key] = max;
  }

  let saved = 0;
  let skipped = 0;

  const unknownUsers = new Set();

  // ------------------------------------------------------------
  // Import marks
  // ------------------------------------------------------------

  for (const col of inFile) {
    const max =
      maxMarksByColumn[col.key];

    const sheet =
      await getOrCreateSheet(
        {
          ...base,
          subject: col.subject,
          strand: col.strand,
        },
        req.user.id
      );

    sheet.maxMarks = max;

    for (const row of rows) {
      const who =
        str(row.email);

      const id =
        byEmail.get(who.toLowerCase());

      if (!id) {
        if (who) {
          unknownUsers.add(who);
        }

        continue;
      }

      const raw =
        Object.entries(
          row.marks || {}
        ).find(
          ([k]) =>
            k.trim().toLowerCase() ===
            col.key
        )?.[1];

      const v =
        parseValue(
          raw,
          max
        );

      // Empty CSV cell = skip
      if (v.blank) {
        continue;
      }

      // Invalid or above maximum = skip
      if (v.invalid) {
        skipped += 1;
        continue;
      }

      // IMPORTANT:
      // v.value is stored exactly as a number.
      // 17.5 remains 17.5.
      applyMark(
        sheet,
        id,
        v.value,
        '',
        req.user.id
      );

      saved += 1;
    }

    await sheet.save();
  }

  res.json({
    saved,
    skipped,
    subjects: inFile.map(
      (c) => c.label
    ),
    unknownUsers: [
      ...unknownUsers,
    ],
  });
}));

// ── Analytics ───────────────────────────────────────────────────────────────
router.get('/:kind/analytics', staff, wrap(async (req, res) => {
  const acc = await teacherAcc(req);
  const grade = req.query.grade || (acc ? viewGrades(acc)[0] : null) || MARK_GRADES[0];
  if (!ALL_GRADES.includes(grade)) throw bad('Choose a valid grade.');
  assertViewGrade(acc, grade);
  const section = str(req.query.section) || null;
  const [students, raw] = await Promise.all([studentsOf(grade, sectionQuery(acc, grade, section).section), MarkSheet.find({ kind: req.kind, grade, academicYear: ACADEMIC_YEAR }).lean()]);
  const list = students.map(asStudent);
  res.json({
    grade, section: section || '', academicYear: ACADEMIC_YEAR,
    ...computeGradeAnalytics({ students: list, sheets: collapseStrands(raw), subjects: req.cfg.subjects, numbers: req.cfg.numbers }),
    strandAnalytics: computeStrandAnalytics({ students: list, sheets: raw, strandsBySubject: strandMap(req, grade), numbers: req.cfg.numbers }),
  });
}));

router.get('/:kind/cross-grade', adminOnly, wrap(async (req, res) => {
  const raw = await MarkSheet.find({ kind: req.kind, academicYear: ACADEMIC_YEAR }).lean();
  const counts = await Promise.all(MARK_GRADES.map((g) => User.countDocuments({ role: ROLES.STUDENT, grade: g })));
  const studentCounts = Object.fromEntries(MARK_GRADES.map((g, i) => [g, counts[i]]));
  res.json({ subjects: req.cfg.subjects, grades: computeCrossGrade({ grades: MARK_GRADES, studentCounts, sheets: collapseStrands(raw), subjects: req.cfg.subjects }) });
}));

export default router;
