import { Badge } from '../../components/ui.jsx';

export const BAND_TONE = { EE: 'green', ME: 'blue', BME: 'red' };
export const num = (v) => (v == null ? '—' : `${Number(v).toFixed(1)}%`);
export const cnt = (v) => (v == null ? '—' : v);
export const STATUS_LABEL = { COMPLETE: 'Complete', PROVISIONAL: 'Provisional', NO_DATA: 'No data', NO_LOAD: 'No teaching load' };
export const STATUS_TONE = { COMPLETE: 'green', PROVISIONAL: 'amber', NO_DATA: 'gray', NO_LOAD: 'gray' };

export function Band({ band, labels }) {
  if (!band) return <span className="sec-sub">—</span>;
  return <Badge tone={BAND_TONE[band]}>{labels?.[band] || band}</Badge>;
}

export function Status({ status, lowSample }) {
  return (
    <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
      <Badge tone={STATUS_TONE[status] || 'gray'}>{STATUS_LABEL[status] || status}</Badge>
      {lowSample && <Badge tone="amber">Low sample</Badge>}
    </span>
  );
}

// Designations are labels only; they never decide what a teacher teaches.
export function Tags({ list }) {
  if (!list?.length) return null;
  return <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap', marginTop: 2 }}>{list.map((d) => <Badge key={d.id || d.name} tone="gray">{d.name}</Badge>)}</span>;
}

export const SUB_LABEL = { Science: 'UOI' };
