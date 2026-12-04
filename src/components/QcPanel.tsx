import React from 'react';
import { CheckCircle2, ClipboardCheck, FileSpreadsheet, FileText, XCircle } from 'lucide-react';
import { LoadedFileEntry, ProcessedScan, QcRule } from '../types/vk4';
import {
  evaluateQc,
  exportQcReportCsv,
  exportQcReportHtml,
  QC_METRIC_LABELS,
  QcBatchRow,
} from '../core/qc';
import { unitLabel } from '../core/processing';

interface QcPanelProps {
  rules: QcRule[];
  onChangeRules: (next: QcRule[]) => void;
  activeProcessed: ProcessedScan;
  activeFileName: string;
  allFiles: LoadedFileEntry[];
}

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export const QcPanel: React.FC<QcPanelProps> = ({
  rules,
  onChangeRules,
  activeProcessed,
  activeFileName,
  allFiles,
}) => {
  const activeEval = evaluateQc(activeProcessed.stats, rules);
  const uLabel = unitLabel(activeProcessed.unit);

  const updateRule = (id: string, patch: Partial<QcRule>) => {
    onChangeRules(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const batchRows: QcBatchRow[] = allFiles.map((f) => {
    const stats = f.processed?.stats ?? null;
    return {
      fileName: f.fileName,
      unit: f.processed?.unit ?? f.settings.unit,
      stats,
      evaluation: stats ? evaluateQc(stats, rules) : { overall: 'none', checks: [] },
    };
  });

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-slate-300">
          <ClipboardCheck className="w-3.5 h-3.5 text-sky-400" />
          <span>QC Tolerance Gates</span>
        </div>
        {activeEval.overall !== 'none' && (
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
              activeEval.overall === 'pass'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
            }`}
          >
            {activeEval.overall === 'pass' ? (
              <CheckCircle2 className="w-3 h-3" />
            ) : (
              <XCircle className="w-3 h-3" />
            )}
            {activeEval.overall}
          </span>
        )}
      </div>

      {/* Tolerance Rules */}
      <div className="space-y-1.5">
        {rules.map((rule) => {
          const check = activeEval.checks.find((c) => c.rule.id === rule.id);
          const curVal = activeProcessed.stats[rule.metric];
          const unitStr = rule.metric === 'sdr' ? '%' : uLabel;

          return (
            <div
              key={rule.id}
              className={`p-2 rounded-lg border space-y-1.5 ${
                check?.status === 'fail'
                  ? 'bg-rose-950/20 border-rose-500/40'
                  : check?.status === 'pass'
                    ? 'bg-emerald-950/20 border-emerald-500/40'
                    : 'bg-slate-950/60 border-slate-800'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 cursor-pointer text-slate-200 font-medium">
                  <input
                    type="checkbox"
                    checked={rule.enabled}
                    onChange={(e) => updateRule(rule.id, { enabled: e.target.checked })}
                    className="accent-sky-400"
                  />
                  <span className="text-[11px]">{QC_METRIC_LABELS[rule.metric]}</span>
                </label>
                <span className="font-mono tabular-nums text-[10px] text-slate-400">
                  {curVal.toFixed(2)} {unitStr}
                </span>
              </div>

              {rule.enabled && (
                <div className="grid grid-cols-2 gap-1.5 pl-4">
                  <input
                    type="number"
                    step="any"
                    placeholder={`Min (${unitStr})`}
                    value={rule.min ?? ''}
                    onChange={(e) =>
                      updateRule(rule.id, {
                        min: e.target.value === '' ? null : Number(e.target.value),
                      })
                    }
                    className="bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 font-mono text-[11px] text-slate-200"
                  />
                  <input
                    type="number"
                    step="any"
                    placeholder={`Max (${unitStr})`}
                    value={rule.max ?? ''}
                    onChange={(e) =>
                      updateRule(rule.id, {
                        max: e.target.value === '' ? null : Number(e.target.value),
                      })
                    }
                    className="bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 font-mono text-[11px] text-slate-200"
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Active & Batch Inspection Summary */}
      <div className="p-2.5 rounded-lg bg-slate-950/60 border border-slate-800 space-y-2">
        <div className="text-[11px] font-semibold text-slate-300">
          Loaded Scans ({batchRows.length})
        </div>
        <div className="max-h-36 overflow-y-auto space-y-1">
          {batchRows.map((row, idx) => (
            <div
              key={`${row.fileName}-${idx}`}
              className="flex items-center justify-between gap-2 text-[11px] py-0.5 border-b border-slate-800/50 last:border-0"
            >
              <span
                className={`truncate ${
                  row.fileName === activeFileName ? 'text-sky-300 font-medium' : 'text-slate-300'
                }`}
              >
                {row.fileName}
              </span>
              <span
                className={`font-mono text-[10px] px-1.5 rounded uppercase shrink-0 ${
                  row.evaluation.overall === 'pass'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : row.evaluation.overall === 'fail'
                      ? 'bg-rose-500/20 text-rose-300'
                      : 'bg-slate-800 text-slate-400'
                }`}
              >
                {row.stats
                  ? row.evaluation.overall === 'none'
                    ? `Sz ${row.stats.sz.toFixed(1)}`
                    : row.evaluation.overall
                  : 'Lazy'}
              </span>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-1.5 pt-1">
          <button
            onClick={() =>
              downloadBlob(
                exportQcReportHtml(batchRows, rules),
                'vk4_qc_inspection_report.html'
              )
            }
            className="flex items-center justify-center gap-1 py-1.5 px-2 rounded bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/50 text-sky-300 font-medium text-[11px] cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            HTML Report
          </button>
          <button
            onClick={() =>
              downloadBlob(
                exportQcReportCsv(batchRows, rules),
                'vk4_qc_inspection_report.csv'
              )
            }
            className="flex items-center justify-center gap-1 py-1.5 px-2 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium text-[11px] cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
            CSV Report
          </button>
        </div>
      </div>
    </div>
  );
};
