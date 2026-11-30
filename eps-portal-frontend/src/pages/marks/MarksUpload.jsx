import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api.js';
import { downloadCsv, parseCsv, toRecords } from '../../csv.js';
import { useFlash } from '../../flash.jsx';
import { useFetch } from '../../components/useFetch.js';
import { Field, Loading } from '../../components/ui.jsx';
import { EY_NO_HINDI, EY_UOI } from '../../constants.js';
import { KindTabs, useKind, useLevel } from './shared.jsx';

export default function MarksUpload() {
  const flash = useFlash();
  const { ey, cfgUrl } = useLevel();
  const { data: cfg } = useFetch(cfgUrl);
  const { kind, kc } = useKind(cfg);
  const [sp] = useSearchParams();

  const [grade, setGrade] = useState(sp.get('grade') || '');
  const [section, setSection] = useState(sp.get('section') || '');
  const [number, setNumber] = useState(Number(sp.get('number')) || 1);

  const [parsed, setParsed] = useState(null);
  const [maxBy, setMaxBy] = useState({});
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  if (!cfg) return <Loading />;

  if (!kc) {
    return <div className="alert alert-error">Unknown assessment type.</div>;
  }

  const g = cfg.gradeLocked ? cfg.grades[0] : grade || cfg.grades[0];
  const sec = cfg.sectionLocked ? cfg.sections[0] : section;

  // EY has no Hindi in Nursery/KG-1 and only UOI-1 to UOI-4.
  const hidden = (c) =>
    ey &&
    ((EY_NO_HINDI.includes(g) && c.subject === 'Hindi') ||
      (c.subject === 'Science' && c.strand && !EY_UOI.includes(c.strand)));
  const columns = kc.columns.filter((c) => !hidden(c));

  // One column per strand for strand-based subjects, otherwise one per subject.
  const detected = parsed ? columns.filter((c) => parsed.keys.includes(c.key)) : [];

  // Only columns that have at least one mark need a maximum. Empty columns are ignored.
  const used = parsed ? detected.filter((c) => parsed.records.some((r) => String(r[c.key] ?? '').trim() !== '')) : [];

  const onFile = async (e) => {
    const file = e.target.files[0];
    setResult(null);

    if (!file) {
      setParsed(null);
      return;
    }

    if (!file.name.toLowerCase().endsWith('.csv')) {
      flash('Please choose a .csv file.', 'error');
      setParsed(null);
      return;
    }

    const { keys, records } = toRecords(parseCsv(await file.text()));

    if (!keys.includes('email')) {
      flash('The file needs an "email" column.', 'error');
      setParsed(null);
      return;
    }

    setParsed({ keys, records, fileName: file.name });
  };

  const template = async () => {
    try {
      const d = await api.get(
        `/marks/${kind}/entry?${new URLSearchParams({
          grade: g,
          section: sec,
          subject: kc.subjects[0],
          number,
        })}`
      );

      downloadCsv(`${kind}_marks_template.csv`, [
        ['email', 'name', ...columns.map((c) => c.key)],
        ...d.students.map((s) => [s.email, s.name, ...columns.map(() => '')]),
      ]);
    } catch (err) {
      flash(err.message, 'error');
    }
  };

  const upload = async () => {
    if (used.length === 0) {
      flash('The file has no marks in it. Fill in at least one mark column.', 'error');
      return;
    }

    // Maximum marks must be entered for every column that has marks in the CSV.
    const missingMax = used.filter(
      (c) => maxBy[c.key] === undefined || maxBy[c.key] === '' || Number(maxBy[c.key]) <= 0
    );

    if (missingMax.length > 0) {
      flash(`Please enter maximum marks for: ${missingMax.map((c) => c.label).join(', ')}`, 'error');
      return;
    }

    // Maximum marks use 0.5 increments.
    const invalidMax = used.filter((c) => {
      const value = Number(maxBy[c.key]);
      return !Number.isFinite(value) || value <= 0 || !Number.isInteger(value * 2);
    });

    if (invalidMax.length > 0) {
      flash(`Maximum marks must be in 0.5 increments: ${invalidMax.map((c) => c.label).join(', ')}`, 'error');
      return;
    }

    setBusy(true);

    try {
      const r = await api.put(`/marks/${kind}/bulk`, {
        grade: g,
        section: sec,
        number,

        // Exactly what the teacher entered. No automatic default.
        maxMarks: Object.fromEntries(used.map((c) => [c.key, Number(maxBy[c.key])])),

        rows: parsed.records.map((rec) => ({
          email: rec.email || '',
          marks: Object.fromEntries(used.map((c) => [c.key, rec[c.key]])),
        })),
      });

      setResult(r);
      flash(`Imported ${r.saved} mark(s) across ${r.subjects.join(', ')}.`);
    } catch (err) {
      flash(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <KindTabs kind={kind} isAdmin={cfg.isAdmin} />

      <div className="card" style={{ width: '100%' }}>
        <div className="card-title">
          Upload {kind}
          {number} marks from CSV
        </div>

        {/* GRADE / SECTION / ASSESSMENT */}
        <div className="form-row-3" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
          <Field label="Grade">
            <select
              className="form-input"
              value={g}
              disabled={cfg.gradeLocked}
              onChange={(e) => setGrade(e.target.value)}
            >
              {cfg.grades.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Section">
            <select
              className="form-input"
              value={sec}
              disabled={cfg.sectionLocked}
              onChange={(e) => setSection(e.target.value)}
            >
              {!cfg.sectionLocked && <option value="">All sections</option>}

              {cfg.sections.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          </Field>

          <Field label={`${kind} number`}>
            <select
              className="form-input"
              value={number}
              onChange={(e) => setNumber(Number(e.target.value))}
            >
              {kc.numbers.map((n) => (
                <option key={n} value={n}>
                  {kind}
                  {n}
                </option>
              ))}
            </select>
          </Field>
        </div>

        {/* CSV INFORMATION */}
        <p className="sec-sub" style={{ margin: '4px 0 12px' }}>
          One row per student: <code>email</code> (the student’s school email) then one column per subject. English, Hindi, Urdu and Maths (in FA
          and SA) have one column per strand, for example <code>english - reading</code>. Click{' '}
          <strong>Download template</strong> to get every header. Leave a cell empty to skip it. Columns with no marks at all are ignored, so you only enter a maximum for subjects you are uploading. Only students in the
          chosen grade{sec ? ' and section' : ''} are matched.
        </p>

        {/* MAXIMUM MARKS */}
        <div
          className="card"
          style={{
            marginBottom: 16,
            padding: 16,
            background: 'var(--surface-2, #f8fafc)',
            border: '1px solid var(--border, #e2e8f0)',
          }}
        >
          <div className="card-title" style={{ fontSize: '.9rem', marginBottom: 4 }}>
            Maximum marks
          </div>

          <p className="sec-sub" style={{ margin: '0 0 14px' }}>
            Enter the maximum marks for each subject or strand. You can use 0.5 increments.
          </p>

          <div className="form-row-3" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
            {columns.map((c) => (
              <Field key={c.key} label={c.label}>
                <input
                  className="form-input"
                  type="number"
                  min="0.5"
                  step="0.5"
                  placeholder="Enter max marks"
                  value={maxBy[c.key] ?? ''}
                  onChange={(e) => setMaxBy({ ...maxBy, [c.key]: e.target.value })}
                />
              </Field>
            ))}
          </div>
        </div>

        {/* FILE UPLOAD */}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 14, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={template}>
            Download template
          </button>

          <input type="file" accept=".csv,text/csv" onChange={onFile} aria-label="CSV file" />
        </div>

        {/* PARSED CSV */}
        {parsed && (
          <>
            <div className="alert alert-success">
              {parsed.fileName}: {parsed.records.length} student row(s), columns found:{' '}
              {detected.length ? detected.map((c) => c.label).join(', ') : 'none'}.
            </div>

            {detected.length === 0 ? (
              <div className="alert alert-error">
                No mark columns recognised. Expected headers like: email,
                {columns.slice(0, 3).map((c) => c.key).join(', ')} … Download the template for the full list.
              </div>
            ) : (
              <button className="btn btn-primary" disabled={busy} onClick={upload}>
                {busy ? 'Importing…' : `Import ${parsed.records.length} rows`}
              </button>
            )}
          </>
        )}

        {/* RESULT */}
        {result && (
          <div style={{ marginTop: 14 }}>
            <div className="alert alert-success">
              Saved {result.saved} mark(s); skipped {result.skipped} outside 0–max.
            </div>

            {result.unknownUsers && result.unknownUsers.length > 0 && (
              <div className="alert alert-error">
                Emails not found in {g}
                {sec ? ` ${sec}` : ''}: {result.unknownUsers.slice(0, 20).join(', ')}
                {result.unknownUsers.length > 20 ? '…' : ''}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
