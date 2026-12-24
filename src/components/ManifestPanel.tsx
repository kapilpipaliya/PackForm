import React, { useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  CheckCircle2,
  CheckSquare,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Link2,
  Plane,
  Plus,
  Printer,
  QrCode,
  Shirt,
  Square,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  evaluateAirlineCompliance,
  getAllAirlinePolicies,
  type AirlinePolicy,
} from '../data/airlines';
import {
  buildPackingCsv,
  buildPackingMarkdown,
  getBagEffectiveOuterDimensions,
} from '../lib/binPacking';
import { parseWorkspaceSnapshot, type ParsedWorkspace } from '../lib/workspaceStorage';
import { getTripEssentialWarnings, TRIP_DURATION_OPTIONS } from '../lib/tripEssentials';
import { resolveItemImage } from '../lib/itemImages';
import {
  formatItemWeight,
  formatLengthCompact,
  formatLengthTriplet,
  formatSignedWeight,
  formatTotalWeight,
  fromDisplayLength,
  G_PER_LB,
  lenUnit,
  toDisplayLength,
  type UnitSystem,
} from '../lib/units';
import type {
  BagSpec,
  GearItem,
  PackingMetrics,
  PackingSnapshot,
  PackingStrategy,
  PlacedItem,
  TripDuration,
} from '../types/packing';

interface ManifestPanelProps {
  bag: BagSpec;
  items: GearItem[];
  allTripItems?: GearItem[];
  placements: PlacedItem[];
  unpackedInstanceIds: string[];
  metrics: PackingMetrics;
  strategy: PackingStrategy;
  applyCompression: boolean;
  snapshots: PackingSnapshot[];
  unitSystem: UnitSystem;
  checkedIds: Set<string>;
  customAirlinePolicies: AirlinePolicy[];
  tripDuration?: TripDuration;
  wornWeightG?: number;
  tripTotalWeightG?: number;
  onToggleChecked: (instanceId: string) => void;
  onClearChecked?: () => void;
  onAddCustomAirlinePolicy: (policy: AirlinePolicy) => void;
  onDeleteCustomAirlinePolicy: (id: string) => void;
  onChangeTripDuration?: (duration: TripDuration) => void;
  onAddSuggestedItem?: (item: GearItem) => void;
  onBuildShareUrl?: () => Promise<{ url: string; charLength: number; qrSafe: boolean }>;
  onBuildBackupJson?: () => string;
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
  allTripItems,
  placements,
  unpackedInstanceIds,
  metrics,
  strategy,
  applyCompression,
  snapshots,
  unitSystem,
  checkedIds,
  customAirlinePolicies,
  tripDuration = 'weekend',
  wornWeightG = 0,
  tripTotalWeightG,
  onToggleChecked,
  onClearChecked,
  onAddCustomAirlinePolicy,
  onDeleteCustomAirlinePolicy,
  onChangeTripDuration,
  onAddSuggestedItem,
  onBuildShareUrl,
  onBuildBackupJson,
  onSaveSnapshot,
  onLoadSnapshot,
  onDeleteSnapshot,
  onSelectInstance,
  onImportWorkspace,
  onCaptureScreenshot,
}) => {
  const [snapLabel, setSnapLabel] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [printSnapshotUrl, setPrintSnapshotUrl] = useState<string | null>(null);
  const [compareA, setCompareA] = useState<string>('');
  const [compareB, setCompareB] = useState<string>('');
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // Share link & QR state
  const [shareOpen, setShareOpen] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [shareQrSafe, setShareQrSafe] = useState(true);
  const [shareQrDataUrl, setShareQrDataUrl] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

  // Custom airline rule form state
  const [showAddRule, setShowAddRule] = useState(false);
  const [ruleCarrier, setRuleCarrier] = useState('');
  const [ruleType, setRuleType] = useState<'carry_on' | 'personal_item'>('carry_on');
  const [ruleL, setRuleL] = useState<string>(() => String(Math.round(toDisplayLength(55, unitSystem) * 10) / 10));
  const [ruleW, setRuleW] = useState<string>(() => String(Math.round(toDisplayLength(40, unitSystem) * 10) / 10));
  const [ruleH, setRuleH] = useState<string>(() => String(Math.round(toDisplayLength(20, unitSystem) * 10) / 10));
  const [ruleMaxWt, setRuleMaxWt] = useState<string>('');

  const itemMap = useMemo(() => new Map(items.map((it) => [it.id, it])), [items]);
  const pocketMap = useMemo(() => new Map(bag.pockets.map((p) => [p.id, p])), [bag.pockets]);

  const ordered = useMemo(
    () => [...placements].sort((a, b) => a.packOrder - b.packOrder),
    [placements]
  );

  const wornItems = useMemo(
    () => (allTripItems ?? items).filter((it) => it.wornOnPerson),
    [allTripItems, items]
  );

  const essentialWarnings = useMemo(
    () => getTripEssentialWarnings(allTripItems ?? items, tripDuration),
    [allTripItems, items, tripDuration]
  );

  const allPolicies = useMemo(
    () => getAllAirlinePolicies(customAirlinePolicies),
    [customAirlinePolicies]
  );

  const airlineResults = useMemo(
    () => allPolicies.map((pol) => evaluateAirlineCompliance(bag, metrics.totalWeightG, pol)),
    [allPolicies, bag, metrics.totalWeightG]
  );

  const effOuter = useMemo(() => getBagEffectiveOuterDimensions(bag), [bag]);

  const snapA = snapshots.find((s) => s.id === compareA) ?? snapshots[0] ?? null;
  const snapB = snapshots.find((s) => s.id === compareB) ?? snapshots[1] ?? null;

  const doneCount = ordered.filter((p) => checkedIds.has(p.instanceId)).length;

  const handleOpenShare = async () => {
    if (!onBuildShareUrl) return;
    setShareOpen(true);
    setShareBusy(true);
    setShareError(null);
    setShareCopied(false);
    try {
      const res = await onBuildShareUrl();
      setShareUrl(res.url);
      setShareQrSafe(res.qrSafe);
      if (res.qrSafe) {
        const dataUrl = await QRCode.toDataURL(res.url, {
          width: 240,
          margin: 1,
          errorCorrectionLevel: 'L',
          color: { dark: '#0F172A', light: '#FFFFFF' },
        });
        setShareQrDataUrl(dataUrl);
      } else {
        setShareQrDataUrl(null);
      }
    } catch {
      setShareError('Could not generate share link. Try exporting a backup JSON instead.');
    } finally {
      setShareBusy(false);
    }
  };

  const handleCopyShareUrl = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 1800);
    } catch {
      setShareError('Clipboard blocked — copy the link manually below.');
    }
  };

  const handleAddAirlineRule = (e: React.FormEvent) => {
    e.preventDefault();
    const name = ruleCarrier.trim();
    const d1 = fromDisplayLength(Number(ruleL), unitSystem);
    const d2 = fromDisplayLength(Number(ruleW), unitSystem);
    const d3 = fromDisplayLength(Number(ruleH), unitSystem);
    if (!name || ![d1, d2, d3].every((n) => Number.isFinite(n) && n >= 5 && n <= 120)) return;
    const rawWt = ruleMaxWt.trim();
    let maxWeightG: number | null = null;
    if (rawWt !== '') {
      const numWt = Number(rawWt);
      if (Number.isFinite(numWt) && numWt > 0) {
        maxWeightG = Math.round(
          unitSystem === 'imperial' ? numWt * G_PER_LB : numWt * 1000
        );
      }
    }
    const sorted = [d1, d2, d3].sort((a, b) => b - a) as [number, number, number];
    onAddCustomAirlinePolicy({
      id: `custom-airline-${Date.now()}`,
      carrier: name,
      allowanceType: ruleType,
      maxDimsCm: [
        Math.round(sorted[0] * 10) / 10,
        Math.round(sorted[1] * 10) / 10,
        Math.round(sorted[2] * 10) / 10,
      ],
      maxWeightG,
      isCustom: true,
    });
    setRuleCarrier('');
    setRuleMaxWt('');
    setShowAddRule(false);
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
    if (onBuildBackupJson) {
      triggerDownload(onBuildBackupJson(), 'application/json', 'trip-backup.json');
      return;
    }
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
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-[13px] font-semibold text-slate-900">Packing checklist</h2>
          <div className="flex items-center gap-2">
            {doneCount > 0 && onClearChecked && (
              <button
                type="button"
                onClick={onClearChecked}
                className="text-[10px] text-slate-400 hover:text-slate-700 no-print"
              >
                Reset
              </button>
            )}
            <span className="font-mono tabular-nums text-[11px] text-slate-500">
              {doneCount} / {ordered.length} done
            </span>
          </div>
        </div>
        <p className="text-[10px] text-slate-500 no-print">
          Check off packed items to dim them in 3D. Tap any row to highlight it.
        </p>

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

        {/* Full workspace backup + share link / QR */}
        <div className="flex items-center gap-1.5 no-print">
          {onBuildShareUrl && (
            <button
              type="button"
              onClick={() => void handleOpenShare()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg bg-slate-900 text-white text-[11px] font-medium hover:bg-slate-800 transition-colors"
            >
              <QrCode className="w-3 h-3" /> Share / QR
            </button>
          )}
          <button
            type="button"
            onClick={handleExportBackup}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 hover:bg-slate-100 transition-colors"
          >
            <Download className="w-3 h-3" /> Backup
          </button>
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 hover:bg-slate-100 transition-colors"
          >
            <Upload className="w-3 h-3" /> Restore
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => void handleImportFile(e.target.files?.[0])}
          />
        </div>
        {shareOpen && (
          <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5 no-print">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 inline-flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5 text-[#EA580C]" /> Shareable packing link
              </span>
              <button
                type="button"
                onClick={() => setShareOpen(false)}
                aria-label="Close share card"
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {shareBusy ? (
              <div className="text-[11px] text-slate-500 py-3 text-center">Generating link & QR…</div>
            ) : shareError ? (
              <div className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-md px-2 py-1.5">
                {shareError}
              </div>
            ) : (
              shareUrl && (
                <>
                  {shareQrDataUrl ? (
                    <div className="flex flex-col items-center gap-1.5 py-1">
                      <img
                        src={shareQrDataUrl}
                        alt="QR code for packing plan"
                        className="w-36 h-36 rounded-lg border border-slate-200 bg-white p-1"
                      />
                      <a
                        href={shareQrDataUrl}
                        download={`${bag.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-qr.png`}
                        className="text-[10px] font-medium text-[#EA580C] hover:underline"
                      >
                        Download QR PNG
                      </a>
                    </div>
                  ) : (
                    !shareQrSafe && (
                      <div className="text-[10px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1.5">
                        This trip plan is too detailed for a single QR code, but the copyable link below includes the full layout.
                      </div>
                    )
                  )}
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      readOnly
                      value={shareUrl}
                      onFocus={(e) => e.currentTarget.select()}
                      aria-label="Shareable plan URL"
                      className="flex-1 min-w-0 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[10px] text-slate-700"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyShareUrl()}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-900 text-white text-[10px] font-medium hover:bg-slate-800 shrink-0"
                    >
                      {shareCopied ? (
                        <>
                          <Check className="w-3 h-3" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" /> Copy
                        </>
                      )}
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-400">
                    Link stores geometry & checklist locally in the URL (photos omitted). No server upload.
                  </p>
                </>
              )
            )}
          </div>
        )}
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
              const isDone = checkedIds.has(pl.instanceId);
              return (
                <div
                  key={pl.instanceId}
                  className={`flex items-start gap-2.5 px-3 py-2.5 transition-colors hover:bg-slate-50 ${
                    isDone ? 'opacity-55' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onToggleChecked(pl.instanceId)}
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
                    className="min-w-0 flex-1 text-left flex items-center gap-2"
                  >
                    {(() => {
                      const thumb = resolveItemImage(item);
                      return thumb ? (
                        <img
                          src={thumb}
                          alt={item.name}
                          referrerPolicy="no-referrer"
                          className="w-8 h-8 rounded object-cover border border-slate-200 bg-[#F1F5F9] shrink-0"
                        />
                      ) : (
                        <span
                          className="w-3 h-3 rounded-sm shrink-0 border border-black/10"
                          style={{ backgroundColor: item.color }}
                        />
                      );
                    })()}
                    <div className="min-w-0 flex-1">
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
                    </div>
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Worn-on-person summary */}
        {(wornItems.length > 0 || (tripTotalWeightG !== undefined && tripTotalWeightG > metrics.totalWeightG + 1)) && (
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 space-y-1 text-[11px]">
            <div className="flex items-center justify-between font-mono tabular-nums text-slate-700">
              <span>In bag</span>
              <span>{formatTotalWeight(metrics.totalWeightG, unitSystem, 2)}</span>
            </div>
            {wornItems.length > 0 && (
              <div className="flex items-center justify-between font-mono tabular-nums text-teal-800">
                <span className="inline-flex items-center gap-1">
                  <Shirt className="w-3 h-3" /> Worn ({wornItems.length})
                </span>
                <span>{formatTotalWeight(wornWeightG, unitSystem, 2)}</span>
              </div>
            )}
            {tripTotalWeightG !== undefined && (
              <div className="flex items-center justify-between font-mono tabular-nums font-semibold text-slate-900 pt-1 border-t border-slate-200">
                <span>Trip total</span>
                <span>{formatTotalWeight(tripTotalWeightG, unitSystem, 2)}</span>
              </div>
            )}
          </div>
        )}

        {/* Quick missing-essentials check */}
        {onChangeTripDuration && (
          <div className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2 no-print">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-800">Trip essentials</span>
              <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5">
                {TRIP_DURATION_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeTripDuration(opt.id)}
                    className={`px-1.5 py-0.5 text-[10px] font-medium rounded transition-colors ${
                      tripDuration === opt.id
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            {essentialWarnings.length === 0 ? (
              <div className="text-[11px] text-emerald-700 inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" /> Core essentials look covered for a{' '}
                {tripDuration} trip.
              </div>
            ) : (
              <div className="space-y-1">
                {essentialWarnings.map((w) => (
                  <div
                    key={w.id}
                    className="flex items-start justify-between gap-2 rounded bg-amber-50 border border-amber-200/80 px-2 py-1 text-[10px] text-amber-900"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold">{w.label}:</span> {w.detail}
                    </div>
                    {w.suggestedItem && onAddSuggestedItem && (
                      <button
                        type="button"
                        onClick={() =>
                          onAddSuggestedItem({
                            ...w.suggestedItem!,
                            id: `ess-${Date.now()}-${w.id}`,
                          })
                        }
                        className="font-semibold text-[#C2410C] hover:underline shrink-0"
                      >
                        + Add
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Airline carry-on & personal item compliance checker */}
      <section className="space-y-2 pt-4 border-t border-slate-200">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-slate-900 inline-flex items-center gap-1.5">
            <Plane className="w-3.5 h-3.5 text-slate-500" /> Airline compliance
          </h3>
          <button
            type="button"
            onClick={() => setShowAddRule((v) => !v)}
            className="text-[11px] font-medium text-[#EA580C] hover:text-[#C2410C] inline-flex items-center gap-0.5 no-print"
          >
            <Plus className="w-3 h-3" /> Custom rule
          </button>
        </div>

        {showAddRule && (
          <form
            onSubmit={handleAddAirlineRule}
            className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-2 no-print"
          >
            <div className="grid grid-cols-3 gap-1.5">
              <input
                type="text"
                required
                value={ruleCarrier}
                onChange={(e) => setRuleCarrier(e.target.value)}
                placeholder="Airline / rule name"
                className="col-span-2 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] focus:outline-none focus:border-[#EA580C]"
              />
              <select
                value={ruleType}
                onChange={(e) => setRuleType(e.target.value as 'carry_on' | 'personal_item')}
                aria-label="Allowance type"
                className="rounded border border-slate-200 bg-white px-1.5 py-1 text-[10px]"
              >
                <option value="carry_on">Carry-on</option>
                <option value="personal_item">Personal</option>
              </select>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              <input
                type="number"
                step="0.1"
                required
                value={ruleL}
                onChange={(e) => setRuleL(e.target.value)}
                placeholder={`L (${lenUnit(unitSystem)})`}
                aria-label={`Max length (${lenUnit(unitSystem)})`}
                className="rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] font-mono"
              />
              <input
                type="number"
                step="0.1"
                required
                value={ruleW}
                onChange={(e) => setRuleW(e.target.value)}
                placeholder={`W (${lenUnit(unitSystem)})`}
                aria-label={`Max width (${lenUnit(unitSystem)})`}
                className="rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] font-mono"
              />
              <input
                type="number"
                step="0.1"
                required
                value={ruleH}
                onChange={(e) => setRuleH(e.target.value)}
                placeholder={`H (${lenUnit(unitSystem)})`}
                aria-label={`Max height (${lenUnit(unitSystem)})`}
                className="rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] font-mono"
              />
              <input
                type="number"
                step="0.5"
                min="0"
                value={ruleMaxWt}
                onChange={(e) => setRuleMaxWt(e.target.value)}
                placeholder={`Max ${unitSystem === 'imperial' ? 'lb' : 'kg'}`}
                aria-label={`Max weight (${unitSystem === 'imperial' ? 'lb' : 'kg'})`}
                className="rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] font-mono"
              />
            </div>
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setShowAddRule(false)}
                className="px-2 py-1 rounded text-[11px] text-slate-600 hover:bg-slate-200/70"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-2.5 py-1 rounded bg-[#EA580C] text-white text-[11px] font-semibold hover:bg-[#C2410C]"
              >
                Save rule
              </button>
            </div>
          </form>
        )}

        <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono tabular-nums">
          <span>
            Bag: {formatLengthTriplet(effOuter.x, effOuter.y, effOuter.z, unitSystem)}
          </span>
          {(bag.bulgeAllowanceCm ?? 0) > 0 && (
            <span>+{formatLengthCompact(bag.bulgeAllowanceCm ?? 0, unitSystem)} bulge</span>
          )}
        </div>
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden divide-y divide-slate-100">
          {airlineResults.map((res) => (
            <div key={res.policy.id} className="px-2.5 py-1.5 flex items-center gap-2 text-[11px]">
              {res.pass ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              ) : (
                <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <div className="font-medium text-slate-800 truncate">
                  {res.policy.carrier}
                  {res.policy.isCustom && (
                    <span className="ml-1.5 text-[9px] uppercase tracking-wide text-[#EA580C] font-semibold">
                      Custom
                    </span>
                  )}
                </div>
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
              <div className="flex items-center gap-1.5 shrink-0 font-mono tabular-nums text-[10px]">
                {res.pass ? (
                  <span className="text-emerald-700 font-medium">Pass</span>
                ) : (
                  <span className="text-red-600">
                    {!res.dimsPass ? 'Size' : ''}
                    {!res.dimsPass && !res.weightPass ? ' + ' : ''}
                    {!res.weightPass ? `+${formatTotalWeight(res.weightOverG, unitSystem, 1)}` : ''}
                  </span>
                )}
                {res.policy.isCustom && (
                  <button
                    type="button"
                    onClick={() => onDeleteCustomAirlinePolicy(res.policy.id)}
                    aria-label={`Delete custom rule ${res.policy.carrier}`}
                    className="text-slate-300 hover:text-red-600 no-print"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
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

