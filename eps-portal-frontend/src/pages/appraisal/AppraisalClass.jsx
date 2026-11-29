import { useState } from 'react';
import { useFetch } from '../../components/useFetch.js';
import { Empty, Loading } from '../../components/ui.jsx';
import { downloadCsv } from '../../csv.js';
import { Band, SUB_LABEL, num } from './appraisalShared.jsx';

const KINDS = [['DT', 'Diagnostic Tests (DT)'], ['SA', 'Summative (SA)'], ['APPRAISAL', 'Teacher appraisal (SA + DT)']];
const pc = (v) => (v == null ? '' : `${Number(v).toFixed(1)}%`);
const cellVals = (c) => (c ? [c.me, pc(c.mePct), c.ee, pc(c.eePct)] : ['', '', '', '']);

// Grade and section overview (also the DT / SA performance classification report):
// ME and EE counts and percentages for every class and subject, a Grade Overall row for each grade, a total and an average.
export function Classification() {
  const [kind, setKind] = useState('APPRAISAL');
  const [number, setNumber] = useState('all');
  const [teacher, setTeacher] = useState('');
  const { data: tl } = useFetch('/appraisal/assignments');
  const qs = `kind=${kind}&number=${number}${kind === 'APPRAISAL' && teacher ? `&teacher=${teacher}` : ''}`;
  const { data: d, loading, error } = useFetch(`/appraisal/classification?${qs}`);

  const title = kind === 'APPRAISAL' ? 'Grade and Section Overview (teacher appraisal basis)' : `Performance Classification Report (${kind})`;
  const download = () => {
    const subs = d.subjects;
    const rows = [
      [title + (d.teacher ? ` — ${d.teacher.name}` : '')],
      [`ME (Meeting Expectations): students scoring between ${d.settings.meeting}% and ${d.settings.exceeding - 1}% | EE (Exceeding Expectations): students scoring ${d.settings.exceeding}% and above.`],
      ['ME % / EE %: percentage of students achieving ME/EE out of total students assessed in that subject.'],
      ['Note: Total Students = number of students in the respective section.'], [],
      ['Grade', 'Section', 'Total Students', 'Basis', ...subs.flatMap((x) => [SUB_LABEL[x] || x, '', '', ''])],
      ['', '', '', '', ...subs.flatMap(() => ['ME Count', 'ME %', 'EE Count', 'EE %'])],
    ];
    let last = '';
    for (const r of d.rows) { rows.push([r.grade === last ? '' : r.grade.replace('Grade ', ''), r.section, r.students, r.basis, ...subs.flatMap((x) => cellVals(r.cells[x]))]); last = r.grade; }
    rows.push(['Total->', '', d.totalStudents, '', ...subs.flatMap((x) => cellVals(d.total[x]))]);
    rows.push(['Average of sections', '', '', '', ...subs.flatMap((x) => { const c = d.average[x]; return c ? ['', pc(c.mePct), '', pc(c.eePct)] : ['', '', '', '']; })]);
    downloadCsv(`overview-${kind}${d.teacher ? '-' + d.teacher.name.replace(/\s+/g, '-') : ''}.csv`, rows);
  };

  const ctr = { textAlign: 'center' };
  const cells = (c, key) => (c ? cellVals(c).map((v, j) => <td key={key + j} style={ctr}>{v}</td>) : [0, 1, 2, 3].map((j) => <td key={key + j} style={ctr}>—</td>));
  return (
    <>
      <div className="card" style={{ marginBottom: 16, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <select className="form-input" style={{ width: 280 }} value={kind} onChange={(e) => { setKind(e.target.value); setNumber('all'); }} aria-label="Report type">
          {KINDS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
        </select>
        {kind !== 'APPRAISAL' && (
          <select className="form-input" style={{ width: 200 }} value={number} onChange={(e) => setNumber(e.target.value)} aria-label="Assessment">
            <option value="all">All {kind}s (averaged)</option>
            {(d?.numbers?.[kind] || []).map((n) => <option key={n} value={n}>{kind} {n}</option>)}
          </select>)}
        {kind === 'APPRAISAL' && (
          <select className="form-input" style={{ width: 260 }} value={teacher} onChange={(e) => setTeacher(e.target.value)} aria-label="Teacher">
            <option value="">Whole school (all classes)</option>
            {(tl?.teachers || []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>)}
        <div style={{ flex: 1 }} />
        <button className="btn btn-secondary" onClick={download} disabled={!d?.rows?.length}>Download CSV</button>
        <button className="btn btn-secondary" onClick={() => window.print()}>Print</button>
      </div>
      {loading ? <Loading /> : error ? <div className="alert alert-error">{error.message}</div> : !d.rows.length ? <Empty>No results for this selection yet.</Empty> : (
        <div className="card">
          <div className="card-title">{title}{d.teacher ? ` — ${d.teacher.name}` : ''}</div>
          <p className="sec-sub" style={{ marginBottom: 10 }}>
            ME: {d.settings.meeting}% to below {d.settings.exceeding}% · EE: {d.settings.exceeding}% and above · ME % and EE % are out of the students assessed in that subject. “Overall” rows pool the sections of a grade.
            {kind === 'APPRAISAL' && ' Each student’s score uses the appraisal weights; a student counts only when every required assessment has a mark.'}
          </p>
          <div className="table-wrap"><table style={{ fontSize: '.85rem' }}>
            <thead>
              <tr><th rowSpan={2}>Grade</th><th rowSpan={2}>Section</th><th rowSpan={2}>Total Students</th><th rowSpan={2}>Basis</th>{d.subjects.map((x) => <th key={x} colSpan={4} style={ctr}>{SUB_LABEL[x] || x}</th>)}</tr>
              <tr>{d.subjects.flatMap((x) => ['ME Count', 'ME %', 'EE Count', 'EE %'].map((h) => <th key={x + h} style={ctr}>{h}</th>))}</tr>
            </thead>
            <tbody>
              {d.rows.map((r, i) => (
                <tr key={`${r.grade}${r.section}`} style={r.overall ? { fontWeight: 700, background: 'var(--surface2)' } : undefined}>
                  <td>{r.overall || (i && d.rows[i - 1].grade === r.grade) ? '' : r.grade.replace('Grade ', '')}</td><td>{r.overall ? 'Grade overall' : r.section}</td><td>{r.students}</td><td>{r.basis}</td>
                  {d.subjects.flatMap((x) => cells(r.cells[x], x))}
                </tr>))}
              <tr style={{ fontWeight: 700, background: 'var(--surface2)' }}>
                <td colSpan={2}>Total →</td><td>{d.totalStudents}</td><td />
                {d.subjects.flatMap((x) => cells(d.total[x], x))}
              </tr>
              <tr style={{ fontWeight: 700, background: 'var(--surface2)' }}>
                <td colSpan={4}>Average of sections</td>
                {d.subjects.flatMap((x) => { const c = d.average[x]; return c ? ['', pc(c.mePct), '', pc(c.eePct)].map((v, j) => <td key={x + j} style={ctr}>{v}</td>) : [0, 1, 2, 3].map((j) => <td key={x + j} style={ctr}>—</td>); })}
              </tr>
            </tbody>
          </table></div>
        </div>)}
    </>
  );
}

// School-wide tables from every teacher's counted class-subjects.
export function Reports() {
  const { data: d, loading, error } = useFetch('/appraisal/reports');
  if (loading) return <Loading />;
  if (error) return <div className="alert alert-error">{error.message}</div>;
  const L = d.labels;
  const table = (title, head, body) => (
    <div className="card" style={{ marginBottom: 16 }}><div className="card-title">{title}</div>
      <div className="table-wrap"><table><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{body}</tbody></table></div></div>);
  const pooled = (g) => [<td key="a">{g.assessed}</td>, <td key="b">{g.me}</td>, <td key="c">{num(g.mePct)}</td>, <td key="d">{g.ee}</td>, <td key="e">{num(g.eePct)}</td>, <td key="f"><strong>{num(g.moaPct)}</strong></td>, <td key="g">{num(g.achievement)}</td>, <td key="h"><Band band={g.band} labels={L} /></td>];
  const H = ['Assessed', 'ME', 'ME %', 'EE', 'EE %', 'ME+ %', 'Student Achievement', 'Descriptor'];
  return (
    <>
      <p className="sec-sub" style={{ marginBottom: 12 }}>Only Complete class-subjects (every required assessment uploaded) are counted. Percentages come from the pooled counts. The descriptor comes from ME+ % (students at ME or above).</p>
      {table('By grade', ['Grade', 'Class-subjects', ...H], d.grades.map((g) => <tr key={g.grade}><td>{g.grade}</td><td>{g.count}</td>{pooled(g)}</tr>))}
      {table('By subject', ['Subject', 'Class-subjects', ...H], d.subjects.map((g) => <tr key={g.subject}><td>{g.subject}</td><td>{g.count}</td>{pooled(g)}</tr>))}
      {table('By section and subject (with teacher)', ['Class', 'Subject', 'Teacher', ...H], d.classes.map((r, i) => <tr key={i}><td>{r.grade} {r.section}</td><td>{r.subject}</td><td>{r.teacher}</td>{pooled({ ...r, achievement: r.achievement })}</tr>))}
    </>
  );
}
