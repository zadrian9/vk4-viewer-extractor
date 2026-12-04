import { QcMetric, QcRule, SurfaceStats, UnitType } from '../types/vk4';
import { unitLabel } from './processing';

const QC_STORAGE_KEY = 'vk4_qc_rules_v1';

export const QC_METRIC_LABELS: Record<QcMetric, string> = {
  sz: 'Sz (Peak-Valley)',
  sa: 'Sa (Roughness)',
  sq: 'Sq (RMS)',
  sp: 'Sp (Max Peak)',
  sv: 'Sv (Max Pit)',
  sdr: 'Sdr (Area Ratio %)',
};

export function createDefaultQcRules(): QcRule[] {
  return [
    { id: 'sz', metric: 'sz', enabled: false, min: null, max: null },
    { id: 'sa', metric: 'sa', enabled: false, min: null, max: null },
    { id: 'sq', metric: 'sq', enabled: false, min: null, max: null },
    { id: 'sp', metric: 'sp', enabled: false, min: null, max: null },
    { id: 'sv', metric: 'sv', enabled: false, min: null, max: null },
    { id: 'sdr', metric: 'sdr', enabled: false, min: null, max: null },
  ];
}

export function loadQcRules(): QcRule[] {
  try {
    const raw = localStorage.getItem(QC_STORAGE_KEY);
    if (!raw) return createDefaultQcRules();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return createDefaultQcRules();
    return parsed;
  } catch {
    return createDefaultQcRules();
  }
}

export function saveQcRules(rules: QcRule[]): void {
  try {
    localStorage.setItem(QC_STORAGE_KEY, JSON.stringify(rules));
  } catch {
    // ignore storage errors
  }
}

export interface QcCheckResult {
  rule: QcRule;
  value: number;
  status: 'pass' | 'fail';
}

export interface QcEvaluation {
  overall: 'pass' | 'fail' | 'none';
  checks: QcCheckResult[];
}

export function evaluateQc(stats: SurfaceStats, rules: QcRule[]): QcEvaluation {
  const active = rules.filter(
    (r) => r.enabled && (r.min !== null || r.max !== null)
  );
  if (active.length === 0) {
    return { overall: 'none', checks: [] };
  }

  const checks: QcCheckResult[] = [];
  let allPass = true;
  for (const rule of active) {
    const value = stats[rule.metric];
    const minOk = rule.min === null || value >= rule.min;
    const maxOk = rule.max === null || value <= rule.max;
    const ok = Number.isFinite(value) && minOk && maxOk;
    if (!ok) allPass = false;
    checks.push({ rule, value, status: ok ? 'pass' : 'fail' });
  }

  return { overall: allPass ? 'pass' : 'fail', checks };
}

export interface QcBatchRow {
  fileName: string;
  unit: UnitType;
  stats: SurfaceStats | null;
  evaluation: QcEvaluation;
}

export function exportQcReportCsv(rows: QcBatchRow[], rules: QcRule[]): Blob {
  const active = rules.filter((r) => r.enabled && (r.min !== null || r.max !== null));
  const headers = [
    'File',
    'Status',
    'Unit',
    'Sz',
    'Sa',
    'Sq',
    'Sp',
    'Sv',
    'Ssk',
    'Sku',
    'Sdr_Pct',
    ...active.map((r) => `${r.metric}_check`),
  ];
  const lines = [headers.join(',')];
  for (const row of rows) {
    if (!row.stats) {
      lines.push(`"${row.fileName}",UNPROCESSED,${row.unit},,,,,,,,,`);
      continue;
    }
    const s = row.stats;
    const status = row.evaluation.overall.toUpperCase();
    const checkCols = active.map((r) => {
      const c = row.evaluation.checks.find((x) => x.rule.id === r.id);
      return c ? c.status.toUpperCase() : 'N/A';
    });
    lines.push(
      [
        `"${row.fileName.replace(/"/g, '""')}"`,
        status,
        row.unit,
        s.sz.toFixed(4),
        s.sa.toFixed(4),
        s.sq.toFixed(4),
        s.sp.toFixed(4),
        s.sv.toFixed(4),
        s.ssk.toFixed(4),
        s.sku.toFixed(4),
        s.sdr.toFixed(4),
        ...checkCols,
      ].join(',')
    );
  }
  return new Blob([lines.join('\n') + '\n'], { type: 'text/csv;charset=utf-8' });
}

export function exportQcReportHtml(rows: QcBatchRow[], rules: QcRule[]): Blob {
  const active = rules.filter((r) => r.enabled && (r.min !== null || r.max !== null));
  const evaluated = rows.filter((r) => r.stats && r.evaluation.overall !== 'none');
  const passCount = evaluated.filter((r) => r.evaluation.overall === 'pass').length;
  const passRate =
    evaluated.length > 0 ? ((passCount / evaluated.length) * 100).toFixed(1) : 'N/A';

  const escapeHtml = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const tableRows = rows
    .map((r) => {
      if (!r.stats) {
        return `<tr><td>${escapeHtml(r.fileName)}</td><td>PENDING</td><td colspan="7">Not yet processed</td></tr>`;
      }
      const u = unitLabel(r.unit);
      const badge =
        r.evaluation.overall === 'pass'
          ? '<span class="badge pass">PASS</span>'
          : r.evaluation.overall === 'fail'
            ? '<span class="badge fail">FAIL</span>'
            : '<span class="badge none">INFO</span>';
      return `<tr>
        <td><strong>${escapeHtml(r.fileName)}</strong></td>
        <td>${badge}</td>
        <td>${u}</td>
        <td>${r.stats.sz.toFixed(3)}</td>
        <td>${r.stats.sa.toFixed(3)}</td>
        <td>${r.stats.sq.toFixed(3)}</td>
        <td>${r.stats.sp.toFixed(3)}</td>
        <td>${r.stats.sv.toFixed(3)}</td>
        <td>${r.stats.sdr.toFixed(2)}%</td>
      </tr>`;
    })
    .join('\n');

  const rulesHtml =
    active.length === 0
      ? '<p>No active tolerance gates configured (informational metrology summary).</p>'
      : `<ul>${active
          .map(
            (r) =>
              `<li><strong>${QC_METRIC_LABELS[r.metric]}</strong>: ${
                r.min !== null ? `Min ${r.min}` : '—'
              } to ${r.max !== null ? `Max ${r.max}` : '—'}</li>`
          )
          .join('')}</ul>`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>VK4 Surface Metrology QC Report</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 32px; line-height: 1.5; }
  h1 { margin: 0 0 4px; font-size: 22px; }
  .meta { color: #475569; font-size: 13px; margin-bottom: 20px; }
  .summary { display: flex; gap: 16px; margin-bottom: 20px; }
  .card { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px 16px; min-width: 140px; }
  .card .lbl { font-size: 11px; text-transform: uppercase; color: #64748b; }
  .card .val { font-size: 20px; font-weight: 700; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 13px; }
  th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
  th { background: #f1f5f9; font-weight: 600; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; }
  .pass { background: #dcfce7; color: #166534; }
  .fail { background: #fee2e2; color: #991b1b; }
  .none { background: #e2e8f0; color: #334155; }
</style>
</head>
<body>
  <h1>VK4 Surface Metrology &amp; QC Inspection Report</h1>
  <div class="meta">Generated: ${new Date().toLocaleString()} · Scans: ${rows.length}</div>
  <div class="summary">
    <div class="card"><div class="lbl">Total Scans</div><div class="val">${rows.length}</div></div>
    <div class="card"><div class="lbl">Evaluated</div><div class="val">${evaluated.length}</div></div>
    <div class="card"><div class="lbl">Pass Rate</div><div class="val">${passRate}${passRate === 'N/A' ? '' : '%'}</div></div>
  </div>
  <h3>Tolerance Rules</h3>
  ${rulesHtml}
  <h3>Inspection Results</h3>
  <table>
    <thead>
      <tr><th>Scan</th><th>Result</th><th>Unit</th><th>Sz</th><th>Sa</th><th>Sq</th><th>Sp</th><th>Sv</th><th>Sdr</th></tr>
    </thead>
    <tbody>
      ${tableRows}
    </tbody>
  </table>
</body>
</html>`;

  return new Blob([html], { type: 'text/html;charset=utf-8' });
}
