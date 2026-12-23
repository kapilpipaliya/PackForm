import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  CheckSquare,
  Download,
  Printer,
  Square,
  Trash2,
} from 'lucide-react';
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

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      bag,
      metrics,
      items,
      placements: ordered,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${bag.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-packplan.json`;
    a.click();
    URL.revokeObjectURL(url);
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

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportJson}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors"
          >
            <Download className="w-3.5 h-3.5" /> Export JSON
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors"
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

      {/* Saved snapshots */}
      <section className="space-y-2.5 pt-4 border-t border-slate-200">
        <h3 className="text-[13px] font-semibold text-slate-900">Saved arrangements</h3>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSaveSnapshot(snapLabel.trim() || `Layout ${snapshots.length + 1}`);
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
            Save alternative layouts to compare volume and weight balance locally.
          </p>
        ) : (
          <div className="space-y-1.5">
            {snapshots.map((snap) => (
              <div
                key={snap.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2"
              >
                <button
                  type="button"
                  onClick={() => onLoadSnapshot(snap)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="text-xs font-medium text-slate-900 truncate">{snap.label}</div>
                  <div className="font-mono tabular-nums text-[10px] text-slate-500 mt-0.5">
                    {snap.utilizationPct}% · {(snap.weightG / 1000).toFixed(2)} kg ·{' '}
                    {snap.strategy}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteSnapshot(snap.id)}
                  aria-label={`Delete snapshot ${snap.label}`}
                  className="p-1 text-slate-300 hover:text-red-600 shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
