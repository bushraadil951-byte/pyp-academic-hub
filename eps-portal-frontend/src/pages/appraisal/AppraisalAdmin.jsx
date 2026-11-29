import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { useFlash } from '../../flash.jsx';
import { useFetch } from '../../components/useFetch.js';
import { Badge, Empty, Field, Loading, Modal } from '../../components/ui.jsx';
import { downloadCsv, parseCsv, toRecords } from '../../csv.js';
import { Tags } from './appraisalShared.jsx';

// ── Teachers and designations ────────────────────────────────────────────────
function TeacherModal({ teacher, designations, onClose, onSaved }) {
  const flash = useFlash();
  const [staffCode, setStaffCode] = useState(teacher.staffCode || '');
  const [active, setActive] = useState(teacher.active);
  const [picked, setPicked] = useState(new Set(teacher.designations.map((d) => d.id)));
  const [saving, setSaving] = useState(false);
  const toggle = (id) => setPicked((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const save = async () => {
    setSaving(true);
    try { await api.put(`/appraisal/teachers/${teacher.id}`, { staffCode, active, designations: [...picked] }); flash('Saved.'); onSaved(); }
    catch (e) { flash(e.message, 'error'); } finally { setSaving(false); }
  };
  const options = designations.filter((d) => d.active || picked.has(d.id));
  return (
    <Modal title={teacher.name} onClose={onClose}>
      <p className="sec-sub" style={{ marginBottom: 10 }}>Designations are labels shown beside the name. They never assign a subject, grade or section and do not change the descriptor.</p>
      <Field label="Staff code (optional)"><input className="form-input" value={staffCode} onChange={(e) => setStaffCode(e.target.value)} maxLength={40} /></Field>
      <Field label="Designations">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px' }}>
          {options.map((d) => <label key={d.id}><input type="checkbox" checked={picked.has(d.id)} onChange={() => toggle(d.id)} /> {d.name}{!d.active && ' (inactive)'}</label>)}
          {!options.length && <span className="sec-sub">No designations yet. Add some below the table.</span>}
        </div>
      </Field>
      <label style={{ display: 'block', margin: '8px 0 14px' }}><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active teacher</label>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
    </Modal>
  );
}

export function Teachers() {
  const flash = useFlash();
  const { data: d, loading, error, reload } = useFetch('/appraisal/teachers');
  const [edit, setEdit] = useState(null);
  const [name, setName] = useState('');
  if (loading) return <Loading />;
  if (error) return <div className="alert alert-error">{error.message}</div>;
  const add = async () => {
    if (!name.trim()) return;
    try { await api.post('/appraisal/designations', { name }); setName(''); reload(); } catch (e) { flash(e.message, 'error'); }
  };
  const rename = async (x) => {
    const n = window.prompt('Designation name', x.name);
    if (n && n.trim() && n.trim() !== x.name) { try { await api.put(`/appraisal/designations/${x.id}`, { name: n }); reload(); } catch (e) { flash(e.message, 'error'); } }
  };
  const flip = async (x) => { try { await api.put(`/appraisal/designations/${x.id}`, { active: !x.active }); reload(); } catch (e) { flash(e.message, 'error'); } };
  return (
    <>
      <div className="card" style={{ marginBottom: 16 }}><div className="table-wrap"><table>
        <thead><tr><th>Teacher</th><th>Staff code</th><th>Designations</th><th>Class-subjects</th><th>Status</th><th /></tr></thead>
        <tbody>
          {d.teachers.map((t) => (
            <tr key={t.id}>
              <td>{t.name}<div className="sec-sub">{t.email}</div></td><td>{t.staffCode || '—'}</td>
              <td>{t.designations.length ? <Tags list={t.designations} /> : <span className="sec-sub">—</span>}</td>
              <td>{t.assignments || <span className="sec-sub">None</span>}</td>
              <td>{t.active ? <Badge tone="green">Active</Badge> : <Badge tone="gray">Inactive</Badge>}</td>
              <td><button className="btn btn-secondary" onClick={() => setEdit(t)}>Edit</button></td>
            </tr>))}
          {!d.teachers.length && <tr><td colSpan={6}><Empty>No teachers yet.</Empty></td></tr>}
        </tbody>
      </table></div></div>

      <div className="card" style={{ maxWidth: 620 }}>
        <div className="card-title">Designation list</div>
        <p className="sec-sub" style={{ marginBottom: 10 }}>Add new designations here at any time. Turning one off hides it from new choices but keeps it on teachers who already have it.</p>
        {d.designations.map((x) => (
          <div key={x.id} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <span style={{ flex: 1, opacity: x.active ? 1 : 0.55 }}>{x.name}{!x.active && ' (inactive)'}</span>
            <button className="btn btn-secondary" onClick={() => rename(x)}>Rename</button>
            <button className="btn btn-secondary" onClick={() => flip(x)}>{x.active ? 'Turn off' : 'Turn on'}</button>
          </div>))}
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <input className="form-input" placeholder="New designation" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} maxLength={60} />
          <button className="btn btn-primary" onClick={add}>Add</button>
        </div>
      </div>
      {edit && <TeacherModal teacher={edit} designations={d.designations} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </>
  );
}

// ── Teaching assignments ────────────────────────────────────────────────────
function ImportAssignments({ onDone }) {
  const flash = useFlash();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const template = () => downloadCsv('teaching-assignments-template.csv', [['email', 'grade', 'section', 'subject', 'startdate', 'enddate'], ['teacher@e-p-s.in', 'Grade 3', 'A', 'Maths', '', '']]);
  const pick = async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    setBusy(true); setResult(null);
    try {
      const { keys, records } = toRecords(parseCsv(await f.text()));
      for (const k of ['email', 'grade', 'section', 'subject']) if (!keys.includes(k)) throw new Error(`The file needs a “${k}” column. Download the template to see the layout.`);
      const r = await api.post('/appraisal/assignments/import', { rows: records });
      setResult(r); flash(`${r.added} added${r.skippedCount ? `, ${r.skippedCount} skipped` : ''}.`); onDone();
    } catch (err) { flash(err.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-title">Bulk import (CSV)</div>
      <p className="sec-sub" style={{ marginBottom: 8 }}>Columns: email, grade, section, subject, startdate, enddate (the last two are optional). Rows are added to what is already assigned; a row that clashes is skipped and explained.</p>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button className="btn btn-secondary" onClick={template}>Download template</button>
        <input type="file" accept=".csv,text/csv" onChange={pick} disabled={busy} />
      </div>
      {result?.skipped?.length > 0 && (
        <div className="table-wrap" style={{ marginTop: 10 }}><table>
          <thead><tr><th>Line</th><th>Why it was skipped</th></tr></thead>
          <tbody>{result.skipped.map((s) => <tr key={s.line}><td>{s.line}</td><td>{s.reason}</td></tr>)}</tbody>
        </table></div>)}
    </div>
  );
}

export function Assignments() {
  const flash = useFlash();
  const { data: d, loading, error, reload } = useFetch('/appraisal/assignments');
  const [tid, setTid] = useState('');
  const [rows, setRows] = useState([]);
  const [saving, setSaving] = useState(false);
  const teacher = d?.teachers.find((t) => t.id === tid);
  useEffect(() => { setRows(teacher ? teacher.assignments.map((a) => ({ ...a })) : []); }, [tid, d]); // eslint-disable-line
  if (loading) return <Loading />;
  if (error) return <div className="alert alert-error">{error.message}</div>;

  const set = (i, k, v) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const save = async () => {
    if (rows.some((r) => !r.grade || !r.section || !r.subject)) return flash('Choose a grade, section and subject for every row.', 'error');
    setSaving(true);
    try { const r = await api.put(`/appraisal/assignments/${tid}`, { assignments: rows }); flash(`Saved ${r.saved} class-subject${r.saved === 1 ? '' : 's'} for ${teacher.name}.`); reload(); }
    catch (e) { flash(e.message, 'error'); } finally { setSaving(false); }
  };

  return (
    <>
      <p className="sec-sub" style={{ marginBottom: 12 }}>
        One row per class, section and subject. A designation such as HRT does not assign anything: add every subject the teacher teaches. A subject or section can have only one teacher.
      </p>
      <div className="card" style={{ marginBottom: 16 }}>
        <select className="form-input" style={{ maxWidth: 380 }} value={tid} onChange={(e) => setTid(e.target.value)} aria-label="Teacher">
          <option value="">Choose a teacher…</option>
          {d.teachers.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.assignments.length}){t.active ? '' : ' — inactive'}</option>)}
        </select>
        {teacher && <div style={{ marginTop: 6 }}><Tags list={teacher.designations} /></div>}
      </div>
      {teacher && (
        <div className="card">
          <div className="card-title">{teacher.name} teaches</div>
          {rows.length === 0 && <Empty>Nothing assigned yet.</Empty>}
          {rows.map((r, i) => (
            <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <select className="form-input" style={{ width: 130 }} value={r.grade} onChange={(e) => set(i, 'grade', e.target.value)} aria-label="Grade">
                <option value="">Grade</option>{d.grades.map((g) => <option key={g}>{g}</option>)}
              </select>
              <select className="form-input" style={{ width: 100 }} value={r.section} onChange={(e) => set(i, 'section', e.target.value)} aria-label="Section">
                <option value="">Section</option>{d.sections.map((s) => <option key={s}>{s}</option>)}
              </select>
              <select className="form-input" style={{ width: 200 }} value={r.subject} onChange={(e) => set(i, 'subject', e.target.value)} aria-label="Subject">
                <option value="">Subject</option>
                {r.subject === d.homeRoom && <option value={d.homeRoom}>All remaining subjects (older setting)</option>}
                {d.subjects.map((s) => <option key={s}>{s}</option>)}
              </select>
              <input className="form-input" type="date" style={{ width: 150 }} value={r.startDate || ''} onChange={(e) => set(i, 'startDate', e.target.value)} aria-label="Start date (optional)" title="Start date (optional)" />
              <input className="form-input" type="date" style={{ width: 150 }} value={r.endDate || ''} onChange={(e) => set(i, 'endDate', e.target.value)} aria-label="End date (optional)" title="End date (optional)" />
              <button className="btn btn-secondary" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>Remove</button>
            </div>))}
          <div className="sec-sub" style={{ marginBottom: 8 }}>Start and end dates are optional and are kept for the record; every assigned class-subject is counted for the whole year.</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-secondary" onClick={() => setRows((rs) => [...rs, { grade: rs.at(-1)?.grade || '', section: rs.at(-1)?.section || '', subject: '', startDate: '', endDate: '' }])}>+ Add row</button>
            <button className="btn btn-secondary" title="Adds one row for each subject for the grade and section of the last row" onClick={() => {
              const last = rows.at(-1);
              if (!last?.grade || !last?.section) return flash('Add a row with a grade and section first.', 'error');
              setRows((rs) => [...rs, ...d.subjects.filter((s) => !rs.some((r) => r.grade === last.grade && r.section === last.section && r.subject === s)).map((subject) => ({ grade: last.grade, section: last.section, subject, startDate: '', endDate: '' }))]);
            }}>+ All subjects for the last class</button>
            <button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
          </div>
        </div>)}
      <ImportAssignments onDone={reload} />
    </>
  );
}

// ── Settings ────────────────────────────────────────────────────────────────
export function Settings() {
  const flash = useFlash();
  const { data: d, loading, error, reload } = useFetch('/appraisal/settings');
  const [f, setF] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (d) setF({ SA: d.weights12.SA, DT: d.weights12.DT, meeting: d.meeting, exceeding: d.exceeding, descMeeting: d.descMeeting, descExceeding: d.descExceeding, minSample: d.minSample }); }, [d]);
  if (loading || !f) return <Loading />;
  if (error) return <div className="alert alert-error">{error.message}</div>;
  const total = Number(f.SA) + Number(f.DT);
  const save = async () => {
    setSaving(true);
    try {
      await api.put('/appraisal/settings', { weights12: { SA: f.SA, DT: f.DT }, meeting: f.meeting, exceeding: f.exceeding, descMeeting: f.descMeeting, descExceeding: f.descExceeding, minSample: f.minSample });
      flash('Settings saved.'); reload();
    } catch (e) { flash(e.message, 'error'); } finally { setSaving(false); }
  };
  const input = (k, label, max = 100) => (
    <label style={{ display: 'block', marginBottom: 10 }}>
      <div className="sec-sub">{label}</div>
      <input className="form-input" type="number" min="0" max={max} style={{ width: 120 }} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </label>
  );
  return (
    <div className="card" style={{ maxWidth: 560 }}>
      <div className="card-title">Weights</div>
      <p className="sec-sub" style={{ marginBottom: 8 }}>Early Years: SA 100% (fixed). IBT is not counted. Grade 1 and above:</p>
      {input('SA', 'SA weight (%)')}{input('DT', 'DT weight (%)')}
      <div className="sec-sub" style={{ marginBottom: 10, color: total === 100 ? undefined : 'var(--red)' }}>Total {total}% {total === 100 ? '' : '(must be 100%)'}</div>
      <div className="card-title" style={{ marginTop: 14 }}>Student bands (on each student’s weighted score)</div>
      {input('meeting', 'ME from (%)')}{input('exceeding', 'EE from (%)')}
      <p className="sec-sub" style={{ marginBottom: 10 }}>Below the ME figure is Below ME.</p>
      <div className="card-title" style={{ marginTop: 14 }}>Teacher descriptor (share of student-assessments at ME or above)</div>
      {input('descMeeting', 'Meeting Expectation from (%)')}{input('descExceeding', 'Exceeding Expectation from (%)')}
      <p className="sec-sub" style={{ marginBottom: 10 }}>Below the Meeting figure is Below Meeting Expectations.</p>
      <div className="card-title" style={{ marginTop: 14 }}>Reliability</div>
      {input('minSample', 'Minimum student-assessments for a reliable descriptor', 10000)}
      <p className="sec-sub" style={{ marginBottom: 10 }}>Below this number the report shows a “Low sample” flag.</p>
      <button className="btn btn-primary" onClick={save} disabled={saving || total !== 100}>{saving ? 'Saving…' : 'Save settings'}</button>
    </div>
  );
}

// ── Audit log ───────────────────────────────────────────────────────────────
export function AuditLog() {
  const { data, loading, error } = useFetch('/appraisal/audit');
  if (loading) return <Loading />;
  if (error) return <div className="alert alert-error">{error.message}</div>;
  return (
    <div className="card"><div className="table-wrap"><table>
      <thead><tr><th>When</th><th>By</th><th>Change</th><th>Details</th></tr></thead>
      <tbody>
        {data.map((a) => <tr key={a.id}><td>{new Date(a.at).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</td><td>{a.by}</td><td>{a.action}</td><td>{a.detail}</td></tr>)}
        {!data.length && <tr><td colSpan={4}><Empty>No changes recorded yet.</Empty></td></tr>}
      </tbody>
    </table></div>
    <p className="sec-sub" style={{ marginTop: 8 }}>Records changes to settings, designations, teachers, assignments and published reports. Marks are edited in the marks pages and are not logged here.</p></div>
  );
}
