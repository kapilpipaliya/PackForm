import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  CheckSquare,
  Download,
  FileSpreadsheet,
  FileText,
  Plane,
  Printer,
  Square,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { AIRLINE_POLICIES, evaluateAirlineCompliance } from '../data/airlines';
import {
  buildPackingCsv,
  buildPackingMarkdown,
  getBagEffectiveOuterDimensions,
} from '../lib/binPacking';
import { parseWorkspaceSnapshot, type ParsedWorkspace } from '../lib/workspaceStorage';
import {
  formatItemWeight,
  formatLengthCompact,
  formatLengthTriplet,
  formatSignedWeight,
  formatTotalWeight,
  type UnitSystem,
} from '../lib/units';
import type {
  BagSpec,
  GearItem,
  PackingMetrics,
  PackingSnapshot,
  PackingStrategy,
  PlacedItem,
} from '../types/packing';

interface ManifestPanelProps {
  bag: BagSpec;
  items: GearItem[];
  placements: PlacedItem[];
  unpackedInstanceIds: string[];
  metrics: PackingMetrics;
  strategy: PackingStrategy;
  applyCompression: boolean;
  snapshots: PackingSnapshot[];
  unitSystem: UnitSystem;
  onSaveSnapshot: (label: string) => void;
  onLoadSnapshot: (snap: PackingSnapshot) => void;
  onDeleteSnapshot: (snapId: string) => void;
  onSelectInstance: (instanceId: string) => void;
  onImportWorkspace: (workspace: ParsedWorkspace) => void;
  onCaptureScreenshot?: () => string | null;
}

export const ManifestPanel: React.FC<ManifestPanelProps> = ({
  bag,
  items,
  placements,
  unpackedInstanceIds,
  metrics,
  strategy,
  applyCompression,
  snapshots,
  unitSystem,
  onSaveSnapshot,
  onLoadSnapshot,
  onDeleteSnapshot,
  onSelectInstance,
  onImportWorkspace,
  onCaptureScreenshot,
}) => {
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const [snapLabel, setSnapLabel] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [printSnapshotUrl, setPrintSnapshotUrl] = useState<string | null>(null);
  const [compareA, setCompareA] = useState<string>('');
  const [compareB, setCompareB] = useState<string>('');
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const itemMap = useMemo(() => new Map(items.map((it) => [it.id, it])), [items]);
  const pocketMap = useMemo(() => new Map(bag.pockets.map((p) => [p.id, p])), [bag.pockets]);

  const ordered = useMemo(
    () => [...placements].sort((a, b) => a.packOrder - b.packOrder),
    [placements]
  );

  const airlineResults = useMemo(
    () => AIRLINE_POLICIES.map((pol) => evaluateAirlineCompliance(bag, metrics.totalWeightG, pol)),
    [bag, metrics.totalWeightG]
  );

  const effOuter = useMemo(() => getBagEffectiveOuterDimensions(bag), [bag]);

  const snapA = snapshots.find((s) => s.id === compareA) ?? snapshots[0] ?? null;
  const snapB = snapshots.find((s) => s.id === compareB) ?? snapshots[1] ?? null;

  const toggleCheck = (id: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const triggerDownload = (content: string, mime: string, suffix: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug = bag.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    a.href = url;
    a.download = `${slug}-${suffix}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      bag,
      metrics,
      items,
      placements: ordered,
    };
    triggerDownload(JSON.stringify(payload, null, 2), 'application/json', 'packplan.json');
  };

  const handleExportBackup = () => {
    const backup = {
      exportedAt: new Date().toISOString(),
      bag,
      items,
      placements: ordered,
      unpackedInstanceIds,
      strategy,
      applyCompression,
      snapshots,
    };
    triggerDownload(JSON.stringify(backup, null, 2), 'application/json', 'workspace-backup.json');
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    setImportError(null);
    try {
      const text = await file.text();
      const parsed = parseWorkspaceSnapshot(text);
      if (!parsed) {
        setImportError('File is not a valid PackForm workspace backup JSON.');
        return;
      }
      onImportWorkspace(parsed);
    } catch {
      setImportError('Could not read the selected backup file.');
    } finally {
      if (importInputRef.current) importInputRef.current.value = '';
    }
  };

  const handleExportMarkdown = () => {
    const md = buildPackingMarkdown(bag, items, ordered, metrics, unpackedInstanceIds);
    triggerDownload(md, 'text/markdown;charset=utf-8', 'instructions.md');
  };

  const handleExportCsv = () => {
    const csv = buildPackingCsv(bag, items, ordered);
    triggerDownload(csv, 'text/csv;charset=utf-8', 'manifest.csv');
  };

  const handlePrintSheet = () => {
    const shot = onCaptureScreenshot ? onCaptureScreenshot() : null;
    setPrintSnapshotUrl(shot);
    window.setTimeout(() => {
      window.print();
    }, 120);
  };

  return (
    <div className="space-y-6">
      {/* Illustrated print-only header & 3D snapshot */}
      <div className="hidden print:block space-y-2 pb-3 border-b border-slate-300">
        <div className="text-base font-bold text-slate-900">
          {bag.name} — Packing Sheet
        </div>
        <div className="font-mono text-[11px] text-slate-600">
          {formatLengthTriplet(effOuter.x, effOuter.y, effOuter.z, unitSystem)} outer
          {(bag.bulgeAllowanceCm ?? 0) > 0
            ? ` (incl. ${formatLengthCompact(bag.bulgeAllowanceCm ?? 0, unitSystem)} bulge)`
            : ''}{' '}
          · {metrics.utilizationPct}% used · {formatTotalWeight(metrics.totalWeightG, unitSystem, 2)} total ·{' '}
          Modeled balance {metrics.balanceScorePct}%
        </div>
        {printSnapshotUrl && (
          <img
            src={printSnapshotUrl}
            alt="3D packing layout snapshot"
            className="w-full max-h-64 object-contain rounded border border-slate-200 bg-slate-50"
          />
        )}
      </div>

      <section className="space-y-2.5">
        <div className="flex items-baseline justify-between">
          <h2 className="text-[13px] font-semibold text-slate-900">Packing checklist</h2>
          <span className="font-mono tabular-nums text-[11px] text-slate-500">
            {checked.size} / {ordered.length} done
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5 no-print">
          <button
            type="button"
            onClick={handleExportMarkdown}
            className="inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors"
          >
            <FileText className="w-3.5 h-3.5" /> Markdown
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> CSV
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors"
          >
            <Download className="w-3.5 h-3.5" /> Plan JSON
          </button>
          <button
            type="button"
            onClick={handlePrintSheet}
            className="inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors"
          >
            <Printer className="w-3.5 h-3.5" /> Illustrated PDF
          </button>
        </div>

        {/* Full workspace backup export / import */}
        <div className="flex items-center gap-1.5 no-print">
          <button
            type="button"
            onClick={handleExportBackup}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 hover:bg-slate-100 transition-colors"
          >
            <Download className="w-3 h-3" /> Export backup
          </button>
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 hover:bg-slate-100 transition-colors"
          >
            <Upload className="w-3 h-3" /> Import backup
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => void handleImportFile(e.target.files?.[0])}
          />
        </div>
        {importError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700">
            {importError}
          </div>
        )}

        {unpackedInstanceIds.length > 0 && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              {unpackedInstanceIds.length} item(s) did not fit. Try enabling compression, changing
              strategy, or adding a pocket.
            </span>
          </div>
        )}

        <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white overflow-hidden">
          {ordered.length === 0 ? (
            <div className="p-4 text-xs text-slate-400 text-center">No packed items yet.</div>
          ) : (
            ordered.map((pl) => {
              const item = itemMap.get(pl.itemId);
              const pocket = pocketMap.get(pl.pocketId);
              if (!item) return null;
              const isDone = checked.has(pl.instanceId);
              return (
                <div
                  key={pl.instanceId}
                  className={`flex items-start gap-2.5 px-3 py-2.5 transition-colors hover:bg-slate-50 ${
                    isDone ? 'opacity-55' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleCheck(pl.instanceId)}
                    className="mt-0.5 text-slate-400 hover:text-[#EA580C] shrink-0"
                    aria-label={`Mark ${item.name} packed`}
                  >
                    {isDone ? (
                      <CheckSquare className="w-4 h-4 text-[#EA580C]" />
                    ) : (
                      <Square className="w-4 h-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectInstance(pl.instanceId)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span
                        className={`text-xs font-medium text-slate-900 truncate ${
                          isDone ? 'line-through' : ''
                        }`}
                      >
                        {pl.packOrder}. {item.name}
                      </span>
                      <span className="font-mono tabular-nums text-[10px] text-slate-500 shrink-0">
                        {formatItemWeight(item.weightG, unitSystem)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                      {pocket?.name ?? 'Main'}
                      <span aria-hidden="true" className="mx-1.5">·</span>
                      <span className="font-mono tabular-nums">
                        {formatLengthTriplet(pl.size.x, pl.size.y, pl.size.z, unitSystem)}
                      </span>
                      {pl.compressed && (
                        <>
                          <span aria-hidden="true" className="mx-1.5">·</span>
                          compressed
                        </>
                      )}
                    </div>
                  </button>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Airline carry-on & personal item compliance checker */}
      <section className="space-y-2 pt-4 border-t border-slate-200">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-slate-900 inline-flex items-center gap-1.5">
            <Plane className="w-3.5 h-3.5 text-slate-500" /> Airline compliance
          </h3>
          <span className="font-mono tabular-nums text-[10px] text-slate-500">
            {formatLengthTriplet(effOuter.x, effOuter.y, effOuter.z, unitSystem)}
          </span>
        </div>
        {(bag.bulgeAllowanceCm ?? 0) > 0 && (
          <p className="text-[10px] text-slate-500">
            Includes +{formatLengthCompact(bag.bulgeAllowanceCm ?? 0, unitSystem)} soft-bag bulge allowance on depth.
          </p>
        )}
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden divide-y divide-slate-100">
          {airlineResults.map((res) => (
            <div key={res.policy.id} className="px-2.5 py-1.5 flex items-center gap-2 text-[11px]">
              {res.pass ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              ) : (
                <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <div className="font-medium text-slate-800 truncate">{res.policy.carrier}</div>
                <div className="font-mono tabular-nums text-[10px] text-slate-400">
                  {formatLengthTriplet(
                    res.policy.maxDimsCm[0],
                    res.policy.maxDimsCm[1],
                    res.policy.maxDimsCm[2],
                    unitSystem
                  )}
                  {res.policy.maxWeightG !== null
                    ? ` · ${formatTotalWeight(res.policy.maxWeightG, unitSystem, 0)}`
                    : ''}
                </div>
              </div>
              <div className="text-right shrink-0 font-mono tabular-nums text-[10px]">
                {res.pass ? (
                  <span className="text-emerald-700 font-medium">Pass</span>
                ) : (
                  <span className="text-red-600">
                    {!res.dimsPass ? 'Size' : ''}
                    {!res.dimsPass && !res.weightPass ? ' + ' : ''}
                    {!res.weightPass ? `+${formatTotalWeight(res.weightOverG, unitSystem, 1)}` : ''}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Saved plan comparison */}
      <section className="space-y-2.5 pt-4 border-t border-slate-200 no-print">
        <h3 className="text-[13px] font-semibold text-slate-900">Plan comparison</h3>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSaveSnapshot(snapLabel.trim() || `Plan ${snapshots.length + 1}`);
            setSnapLabel('');
          }}
          className="flex items-center gap-1.5"
        >
          <input
            type="text"
            value={snapLabel}
            onChange={(e) => setSnapLabel(e.target.value)}
            placeholder="Snapshot name…"
            className="flex-1 min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:outline-none focus:border-[#EA580C]"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <BookmarkPlus className="w-3.5 h-3.5" /> Save
          </button>
        </form>

        {snapshots.length === 0 ? (
          <p className="text-[11px] text-slate-400">
            Save alternative layouts to compare volume, balance, and weight side-by-side.
          </p>
        ) : (
          <div className="space-y-2.5">
            <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
              <table className="w-full text-[11px]">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-2 py-1.5">Plan</th>
                    <th className="text-right font-medium px-1 py-1.5">Vol</th>
                    <th className="text-right font-medium px-1 py-1.5">Bal</th>
                    <th className="text-right font-medium px-1 py-1.5">Wt</th>
                    <th className="px-1.5 py-1.5" aria-label="Delete" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {snapshots.map((snap) => (
                    <tr key={snap.id} className="hover:bg-slate-50">
                      <td className="px-2 py-1.5 max-w-[120px]">
                        <button
                          type="button"
                          onClick={() => onLoadSnapshot(snap)}
                          className="text-left w-full min-w-0"
                        >
                          <div className="font-medium text-slate-900 truncate">{snap.label}</div>
                          <div className="text-[10px] text-slate-400 truncate capitalize">
                            {snap.strategy}
                            {snap.packedCount !== undefined ? ` · ${snap.packedCount} pcs` : ''}
                            {snap.validationStatus ? ` · ${snap.validationStatus}` : ''}
                          </div>
                        </button>
                      </td>
                      <td className="px-1 py-1.5 text-right font-mono tabular-nums text-slate-700 align-top">
                        {snap.utilizationPct}%
                      </td>
                      <td className="px-1 py-1.5 text-right font-mono tabular-nums text-slate-700 align-top">
                        {snap.balanceScorePct !== undefined ? `${snap.balanceScorePct}%` : '—'}
                      </td>
                      <td className="px-1 py-1.5 text-right font-mono tabular-nums text-slate-700 align-top whitespace-nowrap">
                        {formatTotalWeight(snap.weightG, unitSystem, 1)}
                      </td>
                      <td className="px-1 py-1.5 text-right align-top">
                        <button
                          type="button"
                          onClick={() => onDeleteSnapshot(snap.id)}
                          aria-label={`Delete snapshot ${snap.label}`}
                          className="p-0.5 text-slate-300 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {snapshots.length >= 2 && snapA && snapB && (
              <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-2.5 space-y-2">
                <div className="text-[11px] font-semibold text-slate-700">Side-by-side diff</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={snapA.id}
                    onChange={(e) => setCompareA(e.target.value)}
                    aria-label="First snapshot to compare"
                    className="rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] text-slate-800"
                  >
                    {snapshots.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={snapB.id}
                    onChange={(e) => setCompareB(e.target.value)}
                    aria-label="Second snapshot to compare"
                    className="rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] text-slate-800"
                  >
                    {snapshots.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-3 gap-1.5 text-center font-mono tabular-nums text-[10px]">
                  <div className="rounded bg-white border border-slate-200 py-1 px-1">
                    <div className="text-slate-400">Vol Δ</div>
                    <div className="font-semibold text-slate-800">
                      {snapB.utilizationPct - snapA.utilizationPct >= 0 ? '+' : ''}
                      {snapB.utilizationPct - snapA.utilizationPct}%
                    </div>
                  </div>
                  <div className="rounded bg-white border border-slate-200 py-1 px-1">
                    <div className="text-slate-400">Bal Δ</div>
                    <div className="font-semibold text-slate-800">
                      {(snapB.balanceScorePct ?? 0) - (snapA.balanceScorePct ?? 0) >= 0 ? '+' : ''}
                      {(snapB.balanceScorePct ?? 0) - (snapA.balanceScorePct ?? 0)}%
                    </div>
                  </div>
                  <div className="rounded bg-white border border-slate-200 py-1 px-1">
                    <div className="text-slate-400">Wt Δ</div>
                    <div className="font-semibold text-slate-800">
                      {formatSignedWeight(snapB.weightG - snapA.weightG, unitSystem, 2)}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};

