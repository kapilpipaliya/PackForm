import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  CheckSquare,
  Download,
  FileSpreadsheet,
  FileText,
  Printer,
  Square,
  Trash2,
} from 'lucide-react';
import { buildPackingCsv, buildPackingMarkdown } from '../lib/binPacking';
import type {
  BagSpec,
  GearItem,
  PackingMetrics,
  PackingSnapshot,
  PlacedItem,
} from '../types/packing';

interface ManifestPanelProps {
  bag: BagSpec;
  items: GearItem[];
  placements: PlacedItem[];
  unpackedInstanceIds: string[];
  metrics: PackingMetrics;
  snapshots: PackingSnapshot[];
  onSaveSnapshot: (label: string) => void;
  onLoadSnapshot: (snap: PackingSnapshot) => void;
  onDeleteSnapshot: (snapId: string) => void;
  onSelectInstance: (instanceId: string) => void;
}

export const ManifestPanel: React.FC<ManifestPanelProps> = ({
  bag,
  items,
  placements,
  unpackedInstanceIds,
  metrics,
  snapshots,
  onSaveSnapshot,
  onLoadSnapshot,
  onDeleteSnapshot,
  onSelectInstance,
}) => {
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const [snapLabel, setSnapLabel] = useState('');

  const itemMap = useMemo(() => new Map(items.map((it) => [it.id, it])), [items]);
  const pocketMap = useMemo(() => new Map(bag.pockets.map((p) => [p.id, p])), [bag.pockets]);

  const ordered = useMemo(
    () => [...placements].sort((a, b) => a.packOrder - b.packOrder),
    [placements]
  );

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

  const handleExportMarkdown = () => {
    const md = buildPackingMarkdown(bag, items, ordered, metrics, unpackedInstanceIds);
    triggerDownload(md, 'text/markdown;charset=utf-8', 'instructions.md');
  };

  const handleExportCsv = () => {
    const csv = buildPackingCsv(bag, items, ordered);
    triggerDownload(csv, 'text/csv;charset=utf-8', 'manifest.csv');
  };

  return (
    <div className="space-y-6">
      <section className="space-y-2.5">
        <div className="flex items-baseline justify-between">
          <h2 className="text-[13px] font-semibold text-slate-900">Packing checklist</h2>
          <span className="font-mono tabular-nums text-[11px] text-slate-500">
            {checked.size} / {ordered.length} done
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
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
            <Download className="w-3.5 h-3.5" /> JSON
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors"
          >
            <Printer className="w-3.5 h-3.5" /> Print sheet
          </button>
        </div>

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
                        {item.weightG}g
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                      {pocket?.name ?? 'Main'}
                      <span aria-hidden="true" className="mx-1.5">·</span>
                      <span className="font-mono tabular-nums">
                        {pl.size.x}×{pl.size.y}×{pl.size.z} cm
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

      {/* Saved plan comparison */}
      <section className="space-y-2.5 pt-4 border-t border-slate-200">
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
                      {(snap.weightG / 1000).toFixed(1)}kg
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
        )}
      </section>
    </div>
  );
};
