import { useState } from 'react';
import { api } from '../../api.js';
import { useFlash } from '../../flash.jsx';
import { useFetch } from '../../components/useFetch.js';
import { Badge, Empty, Loading } from '../../components/ui.jsx';
import { downloadCsv } from '../../csv.js';
import { Band, Status, Tags, num, cnt } from './appraisalShared.jsx';
import { Classification, Reports } from './AppraisalClass.jsx';
import { AuditLog, Assignments, Settings, Teachers } from './AppraisalAdmin.jsx';

const fmtDay = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

// Leadership view: one headline figure and a bar of how the counted student-assessments split into EE, ME and Below ME.
function AchievementBar({ T, title = 'Combined student achievement' }) {
  if (!T || !T.assessed) return null;
  const ee = T.eePct ?? 0, me = T.mePct ?? 0, below = T.bmePct ?? 0;
  const seg = (w, bg) => (w > 0 ? <div style={{ width: `${(T.assessed ? (w / (ee + me + below)) * 100 : 0)}%`, background: bg, minWidth: 2 }} /> : null);
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-title">{title}</div>
      <div style={{ fontSize: '2.2rem', fontWeight: 700, color: 'var(--green)', margin: '6px 0 2px' }}>{num(T.moaPct)}</div>
      <div className="sec-sub" style={{ marginBottom: 12 }}>Students meeting or exceeding expectations ({T.assessed} student-assessments)</div>
      <div role="img" aria-label={`EE ${num(ee)}, ME ${num(me)}, Below ME ${num(below)}`} style={{ display: 'flex', gap: 2, height: 20, borderRadius: 10, overflow: 'hidden', background: '#d1d5db' }}>
        {seg(ee, '#16a34a')}{seg(me, '#3b82f6')}{seg(below, '#d1d5db')}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10, fontSize: '.9rem', fontWeight: 600 }}>
        <span style={{ color: '#15803d' }}>EE: {num(ee)}</span>
        <span style={{ color: '#2563eb' }}>ME: {num(me)}</span>
        <span style={{ color: 'var(--muted, #6b7280)' }}>Below: {num(below)}</span>
      </div>
    </div>
  );
}

// ── One teacher's appraisal report (Tables A to D) ───────────────────────────
function TeacherReport({ url, snapshotId, teacherId, onBack }) {
  const flash = useFlash();
  const { data: d, loading, error } = useFetch(url);
  const { data: snaps, reload: reloadSnaps } = useFetch(`/appraisal/teacher/${teacherId}/snapshots`);
  const [openSnap, setOpenSnap] = useState(null);
  const [publishing, setPublishing] = useState(false);
  if (openSnap) return <TeacherReport url={`/appraisal/snapshots/${openSnap}`} snapshotId={openSnap} teacherId={teacherId} onBack={() => setOpenSnap(null)} />;
  if (loading) return <Loading />;
  if (error) return <div className="alert alert-error">{error.message}</div>;
  const L = d.labels, T = d.totals, S = d.settings;
  const noLoad = d.status === 'NO_LOAD';

  const publish = async () => {
    if (!window.confirm('Publish this report? A copy of today’s figures and settings is kept, and later changes to marks or weights will not alter it.')) return;
    setPublishing(true);
    try { await api.post(`/appraisal/teacher/${teacherId}/publish`, {}); flash('Report published.'); reloadSnaps(); } catch (e) { flash(e.message, 'error'); } finally { setPublishing(false); }
  };
  const download = () => downloadCsv(`appraisal-${d.teacher.name.replace(/\s+/g, '-')}.csv`, [
    ['Teacher Performance Appraisal', d.teacher.name, (d.teacher.designations || []).map((x) => x.name).join('; '), d.academicYear],
    ['Basis', d.basis, 'Report date', d.reportDate], [],
    ['Teacher Performance Descriptor', d.band ? L[d.band] : '', 'Students at ME or above', T.moaPct ?? '', 'Student Achievement', T.achievement ?? '', 'Student-assessments counted', T.assessed, 'Class-subjects counted', `${d.counted} of ${d.assigned}`, 'Data status', d.status], [],
    ['Table A. Overall totals'], ['Based on', 'Student-assessments', 'ME', 'ME %', 'EE', 'EE %', 'Below ME', 'Below ME %', 'ME+ %'],
    ...['SA', 'DT'].filter((k) => T.by?.[k]).map((k) => [`${k} only`, T.by[k].assessed, T.by[k].me, T.by[k].mePct ?? '', T.by[k].ee, T.by[k].eePct ?? '', T.by[k].bme, '', T.by[k].moaPct ?? '']),
    ['Combined (final)', T.assessed, T.me, T.mePct ?? '', T.ee, T.eePct ?? '', T.bme, T.bmePct ?? '', T.moaPct ?? ''], [],
    ['Table B. Subject summary'], ['Subject', 'Classes', 'Assessed', 'ME', 'ME %', 'EE', 'EE %', 'Below ME', 'ME+ %', 'Student Achievement', 'Descriptor'],
    ...d.subjects.map((x) => [x.subject, x.classes.join('; '), x.assessed, x.me, x.mePct ?? '', x.ee, x.eePct ?? '', x.bme, x.moaPct ?? '', x.achievement ?? '', x.band ? L[x.band] : '']), [],
    ['Table C. Section summary'], ['Class', 'Assessed', 'ME', 'EE', 'Below ME', 'ME+ %', 'Student Achievement', 'Descriptor'],
    ...d.sections.map((x) => [`${x.grade} ${x.section}`, x.assessed, x.me, x.ee, x.bme, x.moaPct ?? '', x.achievement ?? '', x.band ? L[x.band] : '']), [],
    ['Table D. Class-subject detail'], ['Class', 'Subject', 'Assessed', 'SA avg', 'DT avg', 'Student Achievement', 'SA ME', 'SA EE', 'DT ME', 'DT EE', 'Combined ME', 'Combined ME %', 'Combined EE', 'Combined EE %', 'Combined Below ME', 'ME+ %', 'Descriptor', 'Data status'],
    ...d.rows.map((r) => [`${r.grade} ${r.section}`, r.subject, r.complete ? r.assessed : '', r.by?.SA?.avg ?? '', r.by?.DT?.avg ?? '', r.achievement ?? '', r.by?.SA?.me ?? '', r.by?.SA?.ee ?? '', r.by?.DT?.me ?? '', r.by?.DT?.ee ?? '', r.me ?? '', r.mePct ?? '', r.ee ?? '', r.eePct ?? '', r.bme ?? '', r.moaPct ?? '', r.band ? L[r.band] : '', r.complete ? 'Complete' : `Provisional: ${r.reason}`]),
  ]);

  return (
    <>
      {d.snapshot && <div className="alert" style={{ marginBottom: 12 }}>Published report, saved {fmtDay(d.snapshot.publishedAt)} by {d.snapshot.publishedBy}. These figures and settings are fixed.</div>}
      <div className="sec-header">
        <div>
          <div className="sec-title">{d.teacher.name}{!d.teacher.active && <> <Badge tone="gray">Inactive</Badge></>}</div>
          <Tags list={d.teacher.designations} />
          <div className="sec-sub">{d.teacher.email}{d.teacher.staffCode ? ` · ${d.teacher.staffCode}` : ''} · {d.academicYear} · Basis: {d.basis} · Report date {fmtDay(d.reportDate)}</div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-secondary" onClick={onBack}>← Back</button>
          <button className="btn btn-secondary" onClick={download} disabled={noLoad}>Download CSV</button>
          <button className="btn btn-secondary" onClick={() => window.print()}>Print / PDF</button>
          {!snapshotId && <button className="btn btn-primary" onClick={publish} disabled={publishing || noLoad || d.status === 'NO_DATA'}>{publishing ? 'Publishing…' : 'Publish report'}</button>}
        </div>
      </div>

      {noLoad ? <Empty>No teaching load. Add this teacher’s classes and subjects in the “Teaching assignments” tab.</Empty> : (
        <>
          <div className="card" style={{ marginBottom: 16 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: 16 }}>
              <div><div className="sec-sub">Teacher Performance Descriptor</div><div style={{ marginTop: 4 }}><Band band={d.band} labels={L} /></div></div>
              <div><div className="sec-sub">Students at ME or above</div><span style={{ fontSize: '1.7rem', fontWeight: 700 }}>{num(T.moaPct)}</span></div>
              <div><div className="sec-sub">Student Achievement (average mark)</div><span style={{ fontSize: '1.7rem', fontWeight: 700 }}>{num(T.achievement)}</span></div>
              <div><div className="sec-sub">Student-assessments counted</div><span style={{ fontSize: '1.7rem', fontWeight: 700 }}>{T.assessed}</span></div>
              <div><div className="sec-sub">Class-subjects counted</div><span style={{ fontSize: '1.7rem', fontWeight: 700 }}>{d.counted} of {d.assigned}</span></div>
              <div><div className="sec-sub">Data status</div><div style={{ marginTop: 4 }}><Status status={d.status} lowSample={d.lowSample} /></div></div>
            </div>
            <div className="sec-sub" style={{ marginTop: 10 }}>Data status: <strong>Complete</strong> = every class-subject assigned to this teacher has all its required marks (SA and DT) and is counted. <strong>Provisional</strong> = some assigned class-subjects are left out of the totals because a required assessment has not been uploaded yet (the reason is shown in Table D); the descriptor covers only the counted ones. <strong>No data</strong> = nothing could be counted yet. <strong>Low sample</strong> = fewer than {S.minSample} student-assessments.</div>
            {d.lowSample && <div className="sec-sub" style={{ marginTop: 10 }}>Low sample: fewer than {S.minSample} student-assessments, so treat this descriptor with caution.</div>}
          </div>

          <AchievementBar T={T} />

          <div className="card" style={{ marginBottom: 16 }}>
            <div className="card-title">A. Overall totals</div>
            <p className="sec-sub" style={{ marginBottom: 8 }}>
              Every student is counted on the assessments they took. If a student missed one (for example SA but wrote DT), that student still counts on the other. The SA row counts everyone who took SA, the DT row everyone who took DT, and the <strong>Combined</strong> row counts each student once using their weighted score ({d.basis}; a missed assessment is left out and the weights rescaled). The final descriptor is based on the Combined row.
            </p>
            <div className="table-wrap"><table>
              <thead><tr><th>Based on</th><th>Student-assessments</th><th>ME</th><th>ME %</th><th>EE</th><th>EE %</th><th>Below ME</th><th>Below ME %</th><th>ME+ %</th></tr></thead>
              <tbody>
                {['SA', 'DT'].filter((k) => T.by?.[k]).map((k) => { const x = T.by[k]; return (
                  <tr key={k}><td>{k} only</td><td>{x.assessed}</td><td>{x.me}</td><td>{num(x.mePct)}</td><td>{x.ee}</td><td>{num(x.eePct)}</td><td>{x.bme}</td><td>{num(x.assessed ? Math.round((x.bme / x.assessed) * 1000) / 10 : null)}</td><td>{num(x.moaPct)}</td></tr>); })}
                <tr style={{ fontWeight: 700, background: 'var(--surface2)' }}><td>Combined (final)</td><td>{T.assessed}</td><td>{T.me}</td><td>{num(T.mePct)}</td><td>{T.ee}</td><td>{num(T.eePct)}</td><td>{T.bme}</td><td>{num(T.bmePct)}</td><td>{num(T.moaPct)}</td></tr>
              </tbody>
            </table></div>
            <div className="sec-sub" style={{ marginTop: 6 }}>A student taught by this teacher in three subjects counts three times, so these are student-assessments, not students.</div>
          </div>

          <div className="card" style={{ marginBottom: 16 }}>
            <div className="card-title">B. Subject summary (across all classes)</div>
            <div className="table-wrap"><table>
              <thead><tr><th>Subject</th><th>Classes</th><th>Assessed</th><th>ME</th><th>ME %</th><th>EE</th><th>EE %</th><th>Below ME</th><th>ME+ %</th><th>Student Achievement</th><th>Descriptor</th></tr></thead>
              <tbody>{d.subjects.map((x) => (
                <tr key={x.subject}><td>{x.subject}</td><td>{x.classes.join(', ')}</td><td>{x.assessed}</td><td>{x.me}</td><td>{num(x.mePct)}</td><td>{x.ee}</td><td>{num(x.eePct)}</td><td>{x.bme}</td><td><strong>{num(x.moaPct)}</strong></td><td>{num(x.achievement)}</td><td><Band band={x.band} labels={L} /></td></tr>))}</tbody>
            </table></div>
          </div>

          <div className="card" style={{ marginBottom: 16 }}>
            <div className="card-title">C. Section summary</div>
            <div className="table-wrap"><table>
              <thead><tr><th>Class</th><th>Assessed</th><th>ME</th><th>EE</th><th>Below ME</th><th>ME+ %</th><th>Student Achievement</th><th>Descriptor</th></tr></thead>
              <tbody>{d.sections.map((x) => (
                <tr key={`${x.grade}${x.section}`}><td>{x.grade} {x.section}</td><td>{x.assessed}</td><td>{x.me}</td><td>{x.ee}</td><td>{x.bme}</td><td><strong>{num(x.moaPct)}</strong></td><td>{num(x.achievement)}</td><td><Band band={x.band} labels={L} /></td></tr>))}</tbody>
            </table></div>
          </div>

          <div className="card" style={{ marginBottom: 16 }}>
            <div className="card-title">D. Class-subject detail</div>
            <div className="table-wrap"><table>
              <thead>
                <tr><th rowSpan={2}>Class</th><th rowSpan={2}>Subject</th><th rowSpan={2}>Assessed</th><th rowSpan={2}>SA avg</th><th rowSpan={2}>DT avg</th><th rowSpan={2}>Student Achievement</th><th colSpan={2} style={{ textAlign: 'center' }}>SA only</th><th colSpan={2} style={{ textAlign: 'center' }}>DT only</th><th colSpan={6} style={{ textAlign: 'center' }}>Combined (final)</th><th rowSpan={2}>Descriptor</th><th rowSpan={2}>Data status</th></tr>
                <tr><th>ME</th><th>EE</th><th>ME</th><th>EE</th><th>ME</th><th>ME %</th><th>EE</th><th>EE %</th><th>Below ME</th><th>ME+ %</th></tr>
              </thead>
              <tbody>{d.rows.map((r, i) => (
                <tr key={i} style={r.complete ? undefined : { opacity: 0.75 }}>
                  <td>{r.grade} {r.section}</td><td>{r.subject}</td>
                  <td>{r.complete ? r.assessed : '—'}</td>
                  <td>{num(r.by?.SA?.avg)}</td><td>{r.types?.includes('DT') ? num(r.by?.DT?.avg) : <span className="sec-sub">n/a</span>}</td>
                  <td>{num(r.achievement)}</td>
                  <td>{cnt(r.by?.SA?.me)}</td><td>{cnt(r.by?.SA?.ee)}</td>
                  <td>{r.types?.includes('DT') ? cnt(r.by?.DT?.me) : <span className="sec-sub">n/a</span>}</td><td>{r.types?.includes('DT') ? cnt(r.by?.DT?.ee) : <span className="sec-sub">n/a</span>}</td>
                  <td>{cnt(r.me)}</td><td>{num(r.mePct)}</td><td>{cnt(r.ee)}</td><td>{num(r.eePct)}</td><td>{cnt(r.bme)}</td><td><strong>{num(r.moaPct)}</strong></td>
                  <td><Band band={r.band} labels={L} /></td>
                  <td>{r.complete ? <Badge tone="green">Complete</Badge> : <><Badge tone="amber">Provisional</Badge><div className="sec-sub">{r.reason} · left out of totals</div></>}</td>
                </tr>))}</tbody>
            </table></div>
          </div>
          <p className="sec-sub">
            ME: {S.meeting}% to below {S.exceeding}% · EE: {S.exceeding}% and above, on each student’s own weighted score ({d.basis}). The descriptor comes from the share of student-assessments at ME or above across all counted class-subjects: {S.descExceeding}% and above is {L.EE}, {S.descMeeting}% and above is {L.ME}, below that is {L.BME}. It is one input to the appraisal, not a full measure of professional effectiveness.
          </p>
        </>)}

      {!snapshotId && snaps?.length > 0 && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="card-title">Published reports</div>
          <div className="table-wrap"><table>
            <thead><tr><th>Published</th><th>By</th><th>ME+ %</th><th>Descriptor</th><th /></tr></thead>
            <tbody>{snaps.map((s) => <tr key={s.id}><td>{fmtDay(s.publishedAt)}</td><td>{s.publishedBy}</td><td>{num(s.moaPct)}</td><td><Band band={s.band} labels={L} /></td><td><button className="btn btn-secondary" onClick={() => setOpenSnap(s.id)}>View</button></td></tr>)}</tbody>
          </table></div>
        </div>)}
    </>
  );
}

// ── All teachers ─────────────────────────────────────────────────────────────
function Overview() {
  const { data: d, loading, error } = useFetch('/appraisal/overview');
  const [open, setOpen] = useState(null);
  const [showInactive, setShowInactive] = useState(false);
  if (open) return <TeacherReport url={`/appraisal/teacher/${open}`} teacherId={open} onBack={() => setOpen(null)} />;
  if (loading) return <Loading />;
  if (error) return <div className="alert alert-error">{error.message}</div>;
  const L = d.labels, S = d.settings;
  const list = d.teachers.filter((t) => showInactive || t.active);
  const rated = list.filter((t) => t.moaPct != null);
  return (
    <>
      <p className="sec-sub" style={{ marginBottom: 12 }}>
        {d.academicYear}. Early Years uses SA; Grade 1 and above use SA + DT. Each student is banded on their own score (Below ME under {S.meeting}%, ME {S.meeting}% to below {S.exceeding}%, EE {S.exceeding}% and above). A teacher’s descriptor comes from the share of student-assessments at ME or above: {L.EE} at {S.descExceeding}% and above · {L.ME} at {S.descMeeting}% and above · {L.BME} below {S.descMeeting}%.
        {rated.length > 0 && <> {rated.length} teacher{rated.length === 1 ? '' : 's'} with results.</>}
      </p>
      <label className="sec-sub" style={{ display: 'block', marginBottom: 8 }}><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show inactive teachers</label>
      <div className="card"><div className="table-wrap"><table>
        <thead><tr><th>Teacher</th><th>Classes</th><th>Student-assessments</th><th>ME</th><th>EE</th><th>ME+ %</th><th>Student Achievement</th><th>Teacher Performance Descriptor</th><th>Data status</th><th /></tr></thead>
        <tbody>
          {list.map((t) => (
            <tr key={t.id}>
              <td>{t.name}{!t.active && <> <Badge tone="gray">Inactive</Badge></>}<div><Tags list={t.designations} /></div></td>
              <td>{t.classes.length ? t.classes.join(', ') : <span className="sec-sub">—</span>}</td>
              <td>{t.status === 'NO_LOAD' || t.status === 'NO_DATA' ? '—' : t.assessed}</td><td>{cnt(t.status === 'NO_LOAD' || t.status === 'NO_DATA' ? null : t.me)}</td><td>{cnt(t.status === 'NO_LOAD' || t.status === 'NO_DATA' ? null : t.ee)}</td>
              <td><strong>{num(t.moaPct)}</strong></td><td>{num(t.achievement)}</td>
              <td><Band band={t.band} labels={L} /></td>
              <td><Status status={t.status} lowSample={t.lowSample} /></td>
              <td><button className="btn btn-secondary" onClick={() => setOpen(t.id)}>View report</button></td>
            </tr>))}
          {!list.length && <tr><td colSpan={10}><Empty>No teachers yet.</Empty></td></tr>}
        </tbody>
      </table></div></div>
    </>
  );
}

export default function Appraisal() {
  const [tab, setTab] = useState('overview');
  const tabs = [['overview', 'Teacher appraisal'], ['class', 'Grade & section overview'], ['reports', 'School reports'], ['teachers', 'Teachers & designations'], ['assign', 'Teaching assignments'], ['settings', 'Settings'], ['audit', 'Audit log']];
  return (
    <>
      <div className="sec-header"><div><div className="sec-title">Teacher appraisal</div><div className="sec-sub">Based on student results (SA and DT). Visible to administrators only.</div></div></div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
        {tabs.map(([k, n]) => <button key={k} className={`btn ${tab === k ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab(k)}>{n}</button>)}
      </div>
      {tab === 'overview' && <Overview />}
      {tab === 'class' && <Classification />}
      {tab === 'reports' && <Reports />}
      {tab === 'teachers' && <Teachers />}
      {tab === 'assign' && <Assignments />}
      {tab === 'settings' && <Settings />}
      {tab === 'audit' && <AuditLog />}
    </>
  );
}
