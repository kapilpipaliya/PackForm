import React from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  CheckCircle2,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import type {
  BagSpec,
  CollisionReport,
  PackingMetrics,
  PackingStrategy,
  StrategyComparisonEntry,
} from '../types/packing';
import type { PackingSuggestion } from '../lib/binPacking';
import {
  formatItemWeight,
  formatLength,
  formatLengthCompact,
  formatLengthTriplet,
  formatTotalWeight,
  formatVolume,
  lenUnit,
  toDisplayLength,
  type UnitSystem,
} from '../lib/units';

interface PackerPanelProps {
  bag: BagSpec;
  strategy: PackingStrategy;
  strategyComparison: StrategyComparisonEntry[];
  suggestions: PackingSuggestion[];
  applyCompression: boolean;
  snapToGrid: boolean;
  metrics: PackingMetrics;
  collisions: CollisionReport;
  excludedPocketIds: string[];
  totalPlaced: number;
  playbackStepLimit: number | null;
  isPlayingSequence: boolean;
  unitSystem: UnitSystem;
  wornWeightG?: number;
  tripTotalWeightG?: number;
  onChangeStrategy: (s: PackingStrategy) => void;
  onApplySuggestion: (suggestion: PackingSuggestion) => void;
  onRefreshComparison?: () => void;
  comparisonStale?: boolean;
  onToggleCompression: (v: boolean) => void;
  onToggleSnapToGrid: (v: boolean) => void;
  onRunAutoPack: () => void;
  onRunFreshPack?: () => void;
  onDropAllGravity: () => void;
  onSetPlaybackStep: (step: number | null) => void;
  onTogglePlaySequence: () => void;
  onFocusPocket: (pocketId: string | null) => void;
}

const STRATEGIES: Array<{ id: PackingStrategy; label: string; desc: string }> = [
  {
    id: 'volume',
    label: 'Volume Heuristic',
    desc: 'Multi-start Extreme-Point heuristic with tight wall contact and 6-axis rotation.',
  },
  {
    id: 'weight',
    label: 'Weight Balanced',
    desc: 'Optimizes global center of gravity (empty bag + cargo) low and near the back panel.',
  },
  {
    id: 'access',
    label: 'Quick Access',
    desc: 'Routes essentials, documents, and fragile gear to outer and upper layers.',
  },
];

export const PackerPanel: React.FC<PackerPanelProps> = ({
  bag,
  strategy,
  strategyComparison,
  suggestions,
  applyCompression,
  snapToGrid,
  metrics,
  collisions,
  excludedPocketIds,
  totalPlaced,
  playbackStepLimit,
  isPlayingSequence,
  unitSystem,
  wornWeightG = 0,
  tripTotalWeightG,
  onChangeStrategy,
  onApplySuggestion,
  onRefreshComparison,
  comparisonStale,
  onToggleCompression,
  onToggleSnapToGrid,
  onRunAutoPack,
  onRunFreshPack,
  onDropAllGravity,
  onSetPlaybackStep,
  onTogglePlaySequence,
  onFocusPocket,
}) => {
  const maxStep = Math.max(1, totalPlaced);
  const currentStep = playbackStepLimit === null ? maxStep : playbackStepLimit;

  // CoG dot inside SVG box (top-down X/Z)
  const cogTopX = 50 + metrics.cogNormalized.x * 36;
  const cogTopY = 50 + metrics.cogNormalized.z * 36;
  const overweight = metrics.totalWeightG > bag.maxWeightG;

  return (
    <div className="space-y-6">
      {/* Algorithm strategy */}
      <section className="space-y-2.5">
        <div className="flex items-baseline justify-between">
          <h2 className="text-[13px] font-semibold text-slate-900">3D bin packing strategy</h2>
          <span className="font-mono tabular-nums text-[11px] text-slate-400">
            {metrics.runtimeMs.toFixed(1)} ms
          </span>
        </div>

        <div className="space-y-1.5">
          {STRATEGIES.map((s) => {
            const active = strategy === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => onChangeStrategy(s.id)}
                className={`w-full text-left rounded-lg border px-3 py-2 transition-colors ${
                  active
                    ? 'border-[#EA580C] bg-[#EA580C]/5'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="text-xs font-semibold text-slate-900">{s.label}</div>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{s.desc}</p>
              </button>
            );
          })}
        </div>

        <div className="space-y-2 pt-1">
          <label className="flex items-center justify-between gap-2 text-xs text-slate-700">
            <span>Compress soft apparel & pouches</span>
            <input
              type="checkbox"
              checked={applyCompression}
              onChange={(e) => onToggleCompression(e.target.checked)}
              className="accent-[#EA580C]"
            />
          </label>
          <label className="flex items-center justify-between gap-2 text-xs text-slate-700">
            <span>Snap drag to {formatLengthCompact(0.5, unitSystem, 1)} grid</span>
            <input
              type="checkbox"
              checked={snapToGrid}
              onChange={(e) => onToggleSnapToGrid(e.target.checked)}
              className="accent-[#EA580C]"
            />
          </label>
        </div>

        <div className="space-y-2 pt-1">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onRunAutoPack}
              className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[#EA580C] text-white text-xs font-semibold hover:bg-[#C2410C] transition-colors whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" /> Auto-Pack
            </button>
            <button
              type="button"
              onClick={onDropAllGravity}
              className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-medium hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" /> Settle gravity
            </button>
          </div>
          {onRunFreshPack && (
            <button
              type="button"
              onClick={onRunFreshPack}
              className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-lg border border-slate-200 bg-slate-50 text-slate-600 text-[11px] font-medium hover:bg-slate-100 hover:text-slate-900 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" /> Fresh re-pack from scratch
            </button>
          )}
        </div>

        {/* Strategy comparison matrix (cached / on-demand) */}
        <div className="pt-2">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-medium text-slate-500">
              Strategy comparison
            </span>
            {onRefreshComparison && (
              <button
                type="button"
                onClick={onRefreshComparison}
                className="text-[11px] font-medium text-[#EA580C] hover:text-[#C2410C] whitespace-nowrap"
              >
                {strategyComparison.length === 0 ? 'Compare modes' : comparisonStale ? 'Refresh' : 'Re-run'}
              </button>
            )}
          </div>
          {strategyComparison.length > 0 && (
            <div className="rounded-lg border border-slate-200 overflow-hidden bg-white">
              <table className="w-full text-[11px]">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-2 py-1.5">Mode</th>
                    <th className="text-right font-medium px-1.5 py-1.5">Fit</th>
                    <th className="text-right font-medium px-1.5 py-1.5">Vol</th>
                    <th className="text-right font-medium px-1.5 py-1.5">Bal</th>
                    <th className="text-right font-medium px-2 py-1.5">Check</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {strategyComparison.map((row) => {
                    const active = row.strategy === strategy;
                    const shortLabel =
                      row.strategy === 'volume'
                        ? 'Volume'
                        : row.strategy === 'weight'
                        ? 'Weight'
                        : 'Access';
                    return (
                      <tr
                        key={row.strategy}
                        onClick={() => onChangeStrategy(row.strategy)}
                        className={`cursor-pointer transition-colors ${
                          active ? 'bg-[#EA580C]/6 text-slate-900' : 'hover:bg-slate-50 text-slate-700'
                        }`}
                      >
                        <td className="px-2 py-1.5 font-medium whitespace-nowrap">
                          {shortLabel}
                        </td>
                        <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">
                          {row.packedCount}/{row.totalCount}
                        </td>
                        <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">
                          {row.utilizationPct}%
                        </td>
                        <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">
                          {row.balanceScorePct}%
                        </td>
                        <td
                          className={`px-2 py-1.5 text-right font-medium capitalize ${
                            row.validationStatus === 'valid'
                              ? 'text-emerald-700'
                              : row.validationStatus === 'warning'
                              ? 'text-amber-700'
                              : 'text-red-600'
                          }`}
                        >
                          {row.validationStatus === 'valid' ? 'OK' : row.issueCount}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Packing sequence playback */}
      <section className="space-y-2.5 pt-4 border-t border-slate-200">
        <div className="flex items-baseline justify-between">
          <h3 className="text-[13px] font-semibold text-slate-900">Step-by-step playback</h3>
          <span className="font-mono tabular-nums text-[11px] text-slate-500">
            {currentStep} / {maxStep}
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onTogglePlaySequence}
            className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center hover:bg-slate-800 transition-colors shrink-0"
            aria-label={isPlayingSequence ? 'Pause packing sequence' : 'Play packing sequence'}
          >
            {isPlayingSequence ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
          </button>
          <input
            type="range"
            min={0}
            max={maxStep}
            value={currentStep}
            onChange={(e) => {
              const v = Number(e.target.value);
              onSetPlaybackStep(v >= maxStep ? null : v);
            }}
            aria-label="Packing step slider"
            className="cad-slider flex-1"
          />
          {playbackStepLimit !== null && (
            <button
              type="button"
              onClick={() => onSetPlaybackStep(null)}
              className="text-[11px] font-medium text-[#EA580C] hover:text-[#C2410C] whitespace-nowrap"
            >
              All
            </button>
          )}
        </div>
      </section>

      {/* Key metrics */}
      <section className="pt-4 border-t border-slate-200 space-y-3">
        <h3 className="text-[13px] font-semibold text-slate-900">Spatial efficiency</h3>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[11px] text-slate-500">Volume used</div>
            <div className="font-mono tabular-nums text-lg font-semibold text-slate-900 mt-0.5">
              {metrics.utilizationPct}%
            </div>
            <div className="font-mono tabular-nums text-[10px] text-slate-400">
              {formatVolume(metrics.packedVolumeLiters, unitSystem)} / {formatVolume(metrics.totalCapacityLiters, unitSystem)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Total weight</div>
            <div
              className={`font-mono tabular-nums text-lg font-semibold mt-0.5 ${
                overweight ? 'text-red-600' : 'text-slate-900'
              }`}
            >
              {formatTotalWeight(metrics.totalWeightG, unitSystem, 2)}
            </div>
            <div className="font-mono tabular-nums text-[10px] text-slate-400">
              max {formatTotalWeight(bag.maxWeightG, unitSystem, 1)}
              {wornWeightG > 0 && (
                <span className="block text-slate-500 mt-0.5">
                  +{formatTotalWeight(wornWeightG, unitSystem, 2)} worn
                </span>
              )}
              {tripTotalWeightG !== undefined &&
                tripTotalWeightG > metrics.totalWeightG + wornWeightG + 1 && (
                  <span className="block text-slate-500">
                    Trip {formatTotalWeight(tripTotalWeightG, unitSystem, 2)}
                  </span>
                )}
            </div>
          </div>
        </div>

        {/* Center of Gravity diagram */}
        <div className="flex items-center gap-3 pt-1">
          <svg
            viewBox="0 0 100 100"
            className="w-20 h-20 rounded-lg border border-slate-200 bg-slate-50 shrink-0"
            aria-label="Top-down center of gravity balance chart"
          >
            <line x1="50" y1="8" x2="50" y2="92" stroke="#CBD5E1" strokeDasharray="3 3" />
            <line x1="8" y1="50" x2="92" y2="50" stroke="#CBD5E1" strokeDasharray="3 3" />
            <rect
              x="16"
              y="18"
              width="68"
              height="64"
              rx="4"
              fill="none"
              stroke="#94A3B8"
              strokeWidth="1.2"
            />
            <text x="50" y="13" textAnchor="middle" fontSize="8" fill="#64748B">
              Back
            </text>
            <text x="50" y="95" textAnchor="middle" fontSize="8" fill="#64748B">
              Front
            </text>
            <circle cx="50" cy="43" r="5" fill="#10B981" fillOpacity="0.16" stroke="#10B981" strokeWidth="1" />
            <circle cx={cogTopX} cy={cogTopY} r="4.5" fill="#EA580C" stroke="#FFFFFF" strokeWidth="1.5" />
          </svg>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="text-xs font-semibold text-slate-900">
              Modeled balance {metrics.balanceScorePct}%
            </div>
            <div className="font-mono tabular-nums text-[11px] text-slate-500">
              X {metrics.cogCm.x >= 0 ? '+' : ''}
              {toDisplayLength(metrics.cogCm.x, unitSystem, 1).toFixed(1)} · Y{' '}
              {toDisplayLength(metrics.cogCm.y, unitSystem, 1).toFixed(1)} · Z{' '}
              {metrics.cogCm.z >= 0 ? '+' : ''}
              {toDisplayLength(metrics.cogCm.z, unitSystem, 1).toFixed(1)} {lenUnit(unitSystem)}
            </div>
            <p className="text-[11px] text-slate-500 leading-snug">
              {bag.emptyBagCog
                ? 'Custom empty-bag CoG plus placed cargo (modeled objective, not ergonomic measurement).'
                : 'Approximated empty-bag mass center (center-back, 48% height) plus cargo — modeled score, not ergonomic measurement.'}
            </p>
          </div>
        </div>
      </section>

      {/* Per-pocket utilization */}
      <section className="space-y-2.5 pt-4 border-t border-slate-200">
        <h3 className="text-[13px] font-semibold text-slate-900">Compartment load</h3>
        <div className="space-y-2.5">
          {metrics.pocketMetrics.map((pm) => (
            <div
              key={pm.pocketId}
              className="space-y-1"
              onMouseEnter={() => onFocusPocket(pm.pocketId)}
              onMouseLeave={() => onFocusPocket(null)}
            >
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="font-medium text-slate-800 truncate">{pm.name}</span>
                <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                  {pm.utilizationPct}% · {formatTotalWeight(pm.weightG, unitSystem, 2)}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-200"
                  style={{
                    width: `${pm.utilizationPct}%`,
                    backgroundColor: pm.color,
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Collision & constraint validation */}
      <section className="pt-4 border-t border-slate-200 space-y-2">
        <div className="flex items-baseline justify-between">
          <h3 className="text-[13px] font-semibold text-slate-900">Constraint validation</h3>
          <span
            className={`text-[11px] font-medium capitalize ${
              collisions.status === 'valid'
                ? 'text-emerald-700'
                : collisions.status === 'warning'
                ? 'text-amber-700'
                : 'text-red-700'
            }`}
          >
            {collisions.status}
          </span>
        </div>
        {collisions.totalIssues === 0 ? (
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Geometrically valid under the model; pockets, envelope, and rules pass.</span>
            </div>
            <p className="text-[10px] text-slate-500 leading-snug">
              Model uses bounding boxes (refined for upright cylinders); confirm tight fits physically in the real bag.
            </p>
          </div>
        ) : (
          <div className="space-y-1.5">
            {collisions.pairs.map((pair) => (
              <div
                key={pair.id}
                className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-800"
              >
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <div className="font-medium leading-snug">
                    {pair.aName} overlaps {pair.bName}
                    {pair.crossPocket ? ' (cross-pocket)' : ''}
                  </div>
                  <div className="font-mono tabular-nums text-[10px] text-red-600 mt-0.5">
                    {formatLengthTriplet(pair.overlapX, pair.overlapY, pair.overlapZ, unitSystem)} overlap
                  </div>
                </div>
              </div>
            ))}
            {collisions.boundaries.map((b) => (
              <div
                key={`${b.scope}::${b.instanceId}`}
                className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-800"
              >
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <div className="font-medium leading-snug">
                    {b.itemName} outside{' '}
                    {b.scope === 'bag_envelope' ? 'bag interior' : b.pocketName}
                  </div>
                  <div className="font-mono tabular-nums text-[10px] text-red-600 mt-0.5">
                    +{formatLength(b.maxOverflowCm, unitSystem)} ({b.axes.join(', ')})
                  </div>
                </div>
              </div>
            ))}
            {collisions.fragileViolations.map((fv) => (
              <div
                key={fv.id}
                className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-900"
              >
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <div className="font-medium leading-snug">
                    {fv.heavyItemName} ({formatItemWeight(fv.heavyWeightG, unitSystem)}) rests on fragile {fv.fragileItemName}
                  </div>
                </div>
              </div>
            ))}
            {collisions.pocketIssues.map((pi) => (
              <div
                key={pi.id}
                className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-900"
              >
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <div className="min-w-0 leading-snug">{pi.message}</div>
              </div>
            ))}
            {collisions.stabilityWarnings.map((sw) => (
              <div
                key={sw.id}
                className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-900"
              >
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <div className="min-w-0 leading-snug">
                  <span className="font-medium">{sw.itemName}</span> has only{' '}
                  <span className="font-mono tabular-nums">{sw.supportRatioPct}%</span> bottom
                  support in {sw.pocketName}
                </div>
              </div>
            ))}
            {excludedPocketIds.length > 0 && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <div className="min-w-0 leading-snug">
                  Excluded {excludedPocketIds.length} invalid pocket
                  {excludedPocketIds.length === 1 ? '' : 's'} from automatic packing until geometry
                  is corrected.
                </div>
              </div>
            )}
            {collisions.weightLimitViolation && (
              <div
                className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-xs ${
                  collisions.weightLimitViolation.severity === 'invalid'
                    ? 'border-red-200 bg-red-50 text-red-800'
                    : 'border-amber-200 bg-amber-50 text-amber-900'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <div className="min-w-0 leading-snug">
                  {collisions.weightLimitViolation.kind === 'max_weight'
                    ? `Total weight ${formatTotalWeight(collisions.weightLimitViolation.totalWeightG, unitSystem)} exceeds max ${formatTotalWeight(collisions.weightLimitViolation.limitG, unitSystem)} (+${formatTotalWeight(collisions.weightLimitViolation.overByG, unitSystem)}).`
                    : `Total weight ${formatTotalWeight(collisions.weightLimitViolation.totalWeightG, unitSystem)} exceeds target ${formatTotalWeight(collisions.weightLimitViolation.limitG, unitSystem)} (+${formatTotalWeight(collisions.weightLimitViolation.overByG, unitSystem)}).`}
                </div>
              </div>
            )}
            {collisions.hazardWarnings.map((hw) => (
              <div
                key={hw.id}
                className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-900"
              >
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <div className="min-w-0 leading-snug">
                  Liquid <span className="font-medium">{hw.liquidItemName}</span> is{' '}
                  <span className="font-mono tabular-nums">{formatLength(hw.distanceCm, unitSystem)}</span> from{' '}
                  <span className="font-medium">{hw.sensitiveItemName}</span> in {hw.pocketName}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* What-if fixes for unpacked or overweight gear */}
      {suggestions.length > 0 && (
        <section className="pt-4 border-t border-slate-200 space-y-2">
          <div className="flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#EA580C]" />
            <h3 className="text-[13px] font-semibold text-slate-900">What-if fixes</h3>
          </div>
          <div className="space-y-1.5">
            {suggestions.map((sg) => (
              <div
                key={sg.id}
                className={`rounded-lg border px-2.5 py-2 flex items-start justify-between gap-2 text-xs ${
                  sg.severity === 'critical'
                    ? 'border-red-200 bg-red-50/70 text-red-900'
                    : sg.severity === 'warning'
                    ? 'border-amber-200 bg-amber-50/70 text-amber-900'
                    : 'border-slate-200 bg-slate-50 text-slate-800'
                }`}
              >
                <div className="min-w-0">
                  <div className="font-semibold leading-snug">{sg.title}</div>
                  <div className="text-[11px] opacity-80 leading-snug mt-0.5">{sg.detail}</div>
                </div>
                <button
                  type="button"
                  onClick={() => onApplySuggestion(sg)}
                  className="px-2 py-1 rounded-md bg-white border border-slate-200 text-[11px] font-semibold text-[#C2410C] hover:border-[#EA580C] whitespace-nowrap shrink-0"
                >
                  Apply
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
