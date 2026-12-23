import React, { useState } from 'react';
import { BookmarkPlus, ChevronDown, ChevronRight, Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import type { BagSpec, PocketSpec, PocketType } from '../types/packing';
import { POCKET_COLORS } from '../data/presets';
import { analyzePhotoWithAI } from '../lib/imageUtils';
import { PhotoUploadZone } from './PhotoUploadZone';

interface BagPocketPanelProps {
  bag: BagSpec;
  presets: BagSpec[];
  savedBags: BagSpec[];
  activePocketId: string | null;
  showBagPhoto: boolean;
  onToggleShowBagPhoto: () => void;
  onSelectPreset: (preset: BagSpec) => void;
  onUpdateBag: (nextBag: BagSpec, repack?: boolean) => void;
  onSaveBagToLibrary: (bag: BagSpec) => void;
  onDeleteSavedBag: (bagId: string) => void;
  onFocusPocket: (pocketId: string | null) => void;
}

const POCKET_TYPES: Array<{ value: PocketType; label: string }> = [
  { value: 'main', label: 'Main Cavity' },
  { value: 'laptop', label: 'Laptop Sleeve' },
  { value: 'front', label: 'Front Pocket' },
  { value: 'top', label: 'Top Stash' },
  { value: 'side', label: 'Side Sleeve' },
  { value: 'shoe', label: 'Shoe Tunnel' },
  { value: 'mesh', label: 'Mesh Organizer' },
];

export const BagPocketPanel: React.FC<BagPocketPanelProps> = ({
  bag,
  presets,
  savedBags,
  activePocketId,
  showBagPhoto,
  onToggleShowBagPhoto,
  onSelectPreset,
  onUpdateBag,
  onSaveBagToLibrary,
  onDeleteSavedBag,
  onFocusPocket,
}) => {
  const [bagBusy, setBagBusy] = useState(false);
  const [bagError, setBagError] = useState<string | null>(null);
  const [pocketBusy, setPocketBusy] = useState(false);
  const [pocketError, setPocketError] = useState<string | null>(null);
  const [expandedPocketId, setExpandedPocketId] = useState<string | null>(null);

  const totalPocketLiters = bag.pockets.reduce(
    (sum, p) => sum + (p.width * p.height * p.depth) / 1000,
    0
  );

  const handleBagPhoto = async (dataUrl: string, hint: string) => {
    setBagBusy(true);
    setBagError(null);
    try {
      const analyzed = await analyzePhotoWithAI('bag', dataUrl, hint);
      const nextPockets: PocketSpec[] =
        analyzed.pockets && analyzed.pockets.length > 0
          ? analyzed.pockets.map((p, idx) => ({
              id: `pocket-${Date.now()}-${idx}`,
              name: p.name || `Pocket ${idx + 1}`,
              type: p.type || 'main',
              external: p.type === 'side',
              width: p.width,
              height: p.height,
              depth: p.depth,
              offsetX: p.offsetX,
              offsetY: p.offsetY,
              offsetZ: p.offsetZ,
              color: p.color || POCKET_COLORS[idx % POCKET_COLORS.length],
              accessPriority: p.accessPriority ?? 3,
              description: p.description,
              measurementSource: 'ai_estimate',
              measurementConfidence: p.confidence ?? analyzed.confidence,
            }))
          : bag.pockets;

      onUpdateBag(
        {
          id: `custom-bag-${Date.now()}`,
          name: analyzed.name || 'Uploaded Bag',
          brand: 'Photo Scan',
          style: analyzed.style || 'backpack',
          width: analyzed.width,
          height: analyzed.height,
          depth: analyzed.depth,
          wallThicknessCm: 0.5,
          bulgeAllowanceCm: 0,
          clearanceBufferCm: 0,
          emptyWeightG: analyzed.emptyWeightG,
          maxWeightG: analyzed.maxWeightG,
          preferredMaxWeightG: undefined,
          emptyBagCog: undefined,
          shellColor: analyzed.shellColor || '#374151',
          accentColor: '#EA580C',
          material: analyzed.material || 'Fabric',
          photoUrl: dataUrl,
          measurementSource: 'ai_estimate',
          measurementConfidence: analyzed.confidence,
          pockets: nextPockets,
        },
        true
      );
    } catch (err) {
      setBagError(err instanceof Error ? err.message : 'Bag photo analysis failed.');
    } finally {
      setBagBusy(false);
    }
  };

  const handlePocketPhoto = async (dataUrl: string, hint: string) => {
    setPocketBusy(true);
    setPocketError(null);
    try {
      const analyzed = await analyzePhotoWithAI('pocket', dataUrl, hint);
      const offsetZ =
        analyzed.type === 'laptop'
          ? -bag.depth * 0.36
          : analyzed.type === 'front' || analyzed.type === 'top'
          ? bag.depth * 0.42
          : 0;
      const offsetX =
        analyzed.type === 'side' || analyzed.type === 'shoe' ? bag.width * 0.56 : 0;
      const newPocket: PocketSpec = {
        id: `pocket-${Date.now()}`,
        name: analyzed.name || 'New Pocket',
        type: analyzed.type || 'front',
        external: analyzed.type === 'side',
        width: Math.min(analyzed.width, bag.width + 6),
        height: Math.min(analyzed.height, bag.height),
        depth: Math.min(analyzed.depth, bag.depth),
        offsetX: Math.round(offsetX * 10) / 10,
        offsetY: analyzed.type === 'top' ? Math.max(1, Math.round(bag.height - analyzed.height - 2)) : 2,
        offsetZ: Math.round(offsetZ * 10) / 10,
        color: analyzed.color || POCKET_COLORS[bag.pockets.length % POCKET_COLORS.length],
        accessPriority: analyzed.accessPriority ?? 2,
        photoUrl: dataUrl,
        description: analyzed.description,
        measurementSource: 'ai_estimate',
        measurementConfidence: analyzed.confidence,
      };
      onUpdateBag({ ...bag, pockets: [...bag.pockets, newPocket] }, false);
      setExpandedPocketId(newPocket.id);
      onFocusPocket(newPocket.id);
    } catch (err) {
      setPocketError(err instanceof Error ? err.message : 'Pocket photo analysis failed.');
    } finally {
      setPocketBusy(false);
    }
  };

  const addBlankPocket = () => {
    const idx = bag.pockets.length;
    const newPocket: PocketSpec = {
      id: `pocket-${Date.now()}`,
      name: `Pocket ${idx + 1}`,
      type: 'front',
      width: Math.min(20, Math.round(bag.width * 0.65)),
      height: Math.min(18, Math.round(bag.height * 0.35)),
      depth: 4,
      offsetX: 0,
      offsetY: 4,
      offsetZ: Math.round((bag.depth / 2 + 2.2) * 10) / 10,
      color: POCKET_COLORS[idx % POCKET_COLORS.length],
      accessPriority: 2,
    };
    onUpdateBag({ ...bag, pockets: [...bag.pockets, newPocket] }, false);
    setExpandedPocketId(newPocket.id);
    onFocusPocket(newPocket.id);
  };

  const updatePocketField = (pocketId: string, patch: Partial<PocketSpec>) => {
    const dimKeys: Array<keyof PocketSpec> = [
      'width',
      'height',
      'depth',
      'offsetX',
      'offsetY',
      'offsetZ',
    ];
    const touchedDims = dimKeys.some((k) => k in patch);
    const pockets = bag.pockets.map((p) => {
      if (p.id !== pocketId) return p;
      const upgraded =
        touchedDims && p.measurementSource === 'ai_estimate' && !('measurementSource' in patch)
          ? { measurementSource: 'user_confirmed' as const }
          : {};
      return { ...p, ...patch, ...upgraded };
    });
    onUpdateBag({ ...bag, pockets }, false);
  };

  const updateBagDimensions = (patch: Partial<BagSpec>) => {
    const upgraded =
      bag.measurementSource === 'ai_estimate'
        ? { measurementSource: 'user_confirmed' as const }
        : {};
    onUpdateBag({ ...bag, ...patch, ...upgraded });
  };

  const removePocket = (pocketId: string) => {
    if (bag.pockets.length <= 1) return;
    const pockets = bag.pockets.filter((p) => p.id !== pocketId);
    onUpdateBag({ ...bag, pockets }, true);
    if (activePocketId === pocketId) onFocusPocket(null);
  };

  return (
    <div className="space-y-6">
      {/* Bag photo upload */}
      <section className="space-y-2.5">
        <div className="flex items-baseline justify-between">
          <h2 className="text-[13px] font-semibold text-slate-900">Bag photo scan</h2>
          <span className="text-[11px] text-slate-400">Auto-sizes compartments</span>
        </div>
        <PhotoUploadZone
          title="Upload a photo of your bag"
          subtitle="Estimates outer dimensions, material, and internal pocket layout in 3D."
          buttonLabel="Scan bag photo"
          hintPlaceholder="Optional note, e.g. 35L hiking pack or carry-on"
          busy={bagBusy}
          error={bagError}
          onImageReady={handleBagPhoto}
        />

        {bag.photoUrl && (
          <div className="flex items-center gap-3 pt-1">
            <img
              src={bag.photoUrl}
              alt={bag.name}
              referrerPolicy="no-referrer"
              className="w-14 h-14 object-cover rounded-lg border border-slate-200 bg-white shrink-0"
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-slate-800 truncate">{bag.name}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">Reference photo loaded</div>
              <button
                type="button"
                onClick={onToggleShowBagPhoto}
                className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#EA580C] hover:text-[#C2410C]"
              >
                {showBagPhoto ? (
                  <>
                    <EyeOff className="w-3 h-3" /> Hide on 3D shell
                  </>
                ) : (
                  <>
                    <Eye className="w-3 h-3" /> Show on 3D shell
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Preset switcher */}
      <section className="space-y-2 pt-4 border-t border-slate-200">
        <div className="text-[13px] font-semibold text-slate-900">Preset bag silhouettes</div>
        <div className="grid grid-cols-1 gap-1.5">
          {presets.map((preset) => {
            const active = bag.id === preset.id;
            const cap = preset.pockets.reduce((s, p) => s + (p.width * p.height * p.depth) / 1000, 0);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onSelectPreset(preset)}
                className={`w-full text-left px-3 py-2 rounded-lg border transition-colors ${
                  active
                    ? 'border-[#EA580C] bg-[#EA580C]/5 text-slate-900'
                    : 'border-slate-200 bg-white hover:border-slate-300 text-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold truncate">{preset.name}</span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                    {cap.toFixed(1)} L
                  </span>
                </div>
                <div className="font-mono tabular-nums text-[11px] text-slate-500 mt-0.5">
                  {preset.width} × {preset.height} × {preset.depth} cm
                  <span aria-hidden="true" className="mx-1.5">·</span>
                  {preset.pockets.length} pockets
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Saved bag library */}
      {savedBags.length > 0 && (
        <section className="space-y-2 pt-4 border-t border-slate-200">
          <div className="flex items-baseline justify-between">
            <h3 className="text-[13px] font-semibold text-slate-900">Saved bags</h3>
            <span className="font-mono tabular-nums text-[11px] text-slate-400">
              {savedBags.length}
            </span>
          </div>
          <div className="space-y-1.5">
            {savedBags.map((sb) => {
              const active = bag.id === sb.id;
              const cap = sb.pockets.reduce((s, p) => s + (p.width * p.height * p.depth) / 1000, 0);
              return (
                <div
                  key={sb.id}
                  className={`flex items-center gap-1.5 px-2.5 py-2 rounded-lg border transition-colors ${
                    active ? 'border-[#EA580C] bg-[#EA580C]/5' : 'border-slate-200 bg-white'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectPreset(sb)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="text-xs font-medium text-slate-900 truncate">{sb.name}</div>
                    <div className="font-mono tabular-nums text-[10px] text-slate-500 mt-0.5">
                      {sb.width}×{sb.height}×{sb.depth} cm · {cap.toFixed(1)} L
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteSavedBag(sb.id)}
                    aria-label={`Delete saved bag ${sb.name}`}
                    className="p-1 text-slate-300 hover:text-red-600 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Outer dimensions */}
      <section className="space-y-2.5 pt-4 border-t border-slate-200">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-slate-900">Outer shell dimensions</h3>
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono tabular-nums text-[11px] text-slate-500">
              {totalPocketLiters.toFixed(1)} L
            </span>
            <button
              type="button"
              onClick={() => onSaveBagToLibrary(bag)}
              title="Save bag to local library"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#EA580C] hover:text-[#C2410C] whitespace-nowrap"
            >
              <BookmarkPlus className="w-3.5 h-3.5" /> Save
            </button>
          </div>
        </div>

        {bag.measurementSource === 'ai_estimate' && (
          <div className="flex items-center justify-between gap-2 rounded-md bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px] text-amber-900">
            <span>
              Estimated from photo ({Math.round((bag.measurementConfidence ?? 0.65) * 100)}% conf.)
            </span>
            <button
              type="button"
              onClick={() => onUpdateBag({ ...bag, measurementSource: 'user_confirmed' })}
              className="font-semibold text-[#C2410C] hover:underline whitespace-nowrap"
            >
              Confirm
            </button>
          </div>
        )}

        <input
          type="text"
          value={bag.name}
          onChange={(e) => onUpdateBag({ ...bag, name: e.target.value })}
          aria-label="Bag name"
          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:outline-none focus:border-[#EA580C]"
        />

        <div className="grid grid-cols-3 gap-2">
          <DimensionField
            label="Width (cm)"
            value={bag.width}
            min={12}
            max={90}
            onChange={(v) => updateBagDimensions({ width: v })}
          />
          <DimensionField
            label="Height (cm)"
            value={bag.height}
            min={12}
            max={95}
            onChange={(v) => updateBagDimensions({ height: v })}
          />
          <DimensionField
            label="Depth (cm)"
            value={bag.depth}
            min={8}
            max={45}
            onChange={(v) => updateBagDimensions({ depth: v })}
          />
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <DimensionField
            label="Empty wt (g)"
            value={bag.emptyWeightG}
            min={100}
            max={8000}
            step={50}
            onChange={(v) => updateBagDimensions({ emptyWeightG: Math.round(v) })}
          />
          <DimensionField
            label="Max load (g)"
            value={bag.maxWeightG}
            min={1000}
            max={35000}
            step={250}
            onChange={(v) => updateBagDimensions({ maxWeightG: Math.round(v) })}
          />
          <label className="block">
            <span className="text-[10px] text-slate-500 block leading-tight mb-0.5">
              Target (g)
            </span>
            <input
              type="number"
              value={bag.preferredMaxWeightG ?? ''}
              placeholder="Optional"
              min={1000}
              max={35000}
              step={250}
              onChange={(e) => {
                const raw = e.target.value.trim();
                if (!raw) {
                  onUpdateBag({ ...bag, preferredMaxWeightG: undefined });
                  return;
                }
                const parsed = parseFloat(raw);
                if (Number.isFinite(parsed)) {
                  onUpdateBag({
                    ...bag,
                    preferredMaxWeightG: Math.max(1000, Math.min(35000, Math.round(parsed))),
                  });
                }
              }}
              className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono tabular-nums text-xs text-slate-900 placeholder:text-slate-300 focus:outline-none focus:border-[#EA580C]"
            />
          </label>
        </div>

        <div className="pt-1 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-slate-500">
              Empty-bag CoG (modeled, normalized)
            </span>
            {bag.emptyBagCog && (
              <button
                type="button"
                onClick={() => onUpdateBag({ ...bag, emptyBagCog: undefined })}
                className="text-[10px] font-medium text-[#EA580C] hover:text-[#C2410C]"
              >
                Reset auto
              </button>
            )}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <DimensionField
              label="X (-1..1)"
              value={bag.emptyBagCog?.x ?? 0}
              min={-1}
              max={1}
              step={0.05}
              onChange={(x) =>
                onUpdateBag({
                  ...bag,
                  emptyBagCog: {
                    x,
                    y: bag.emptyBagCog?.y ?? 0.48,
                    z: bag.emptyBagCog?.z ?? -0.36,
                  },
                })
              }
            />
            <DimensionField
              label="Y (0..1)"
              value={bag.emptyBagCog?.y ?? 0.48}
              min={0}
              max={1}
              step={0.05}
              onChange={(y) =>
                onUpdateBag({
                  ...bag,
                  emptyBagCog: {
                    x: bag.emptyBagCog?.x ?? 0,
                    y,
                    z: bag.emptyBagCog?.z ?? -0.36,
                  },
                })
              }
            />
            <DimensionField
              label="Z (-1..1)"
              value={bag.emptyBagCog?.z ?? -0.36}
              min={-1}
              max={1}
              step={0.05}
              onChange={(z) =>
                onUpdateBag({
                  ...bag,
                  emptyBagCog: {
                    x: bag.emptyBagCog?.x ?? 0,
                    y: bag.emptyBagCog?.y ?? 0.48,
                    z,
                  },
                })
              }
            />
          </div>
        </div>

        <div className="pt-1 grid grid-cols-2 gap-2">
          <DimensionField
            label="Bulge allowance (cm)"
            value={bag.bulgeAllowanceCm ?? 0}
            min={0}
            max={8}
            step={0.5}
            onChange={(v) => onUpdateBag({ ...bag, bulgeAllowanceCm: v })}
          />
          <label className="block">
            <span className="text-[10px] text-slate-500 block leading-tight mb-0.5">
              Auto-pack clearance
            </span>
            <select
              value={String(bag.clearanceBufferCm ?? 0)}
              onChange={(e) =>
                onUpdateBag({ ...bag, clearanceBufferCm: parseFloat(e.target.value) || 0 })
              }
              className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 focus:outline-none focus:border-[#EA580C]"
            >
              <option value="0">Tight (0 cm)</option>
              <option value="0.3">Standard (0.3 cm)</option>
              <option value="0.8">Relaxed (0.8 cm)</option>
            </select>
          </label>
        </div>
      </section>

      {/* Pockets list & photo upload */}
      <section className="space-y-3 pt-4 border-t border-slate-200">
        <div className="flex items-center justify-between">
          <h3 className="text-[13px] font-semibold text-slate-900">
            Pocket options ({bag.pockets.length})
          </h3>
          <button
            type="button"
            onClick={addBlankPocket}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#EA580C] hover:text-[#C2410C] whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" /> Add pocket
          </button>
        </div>

        <PhotoUploadZone
          compact
          title="Scan a pocket or pouch"
          subtitle="Adds a sized compartment option from your photo."
          buttonLabel="Add from photo"
          busy={pocketBusy}
          error={pocketError}
          onImageReady={handlePocketPhoto}
        />

        <div className="space-y-1.5">
          {bag.pockets.map((pocket) => {
            const expanded = expandedPocketId === pocket.id;
            const focused = activePocketId === pocket.id;
            const liters = (pocket.width * pocket.height * pocket.depth) / 1000;
            return (
              <div
                key={pocket.id}
                className={`rounded-lg border transition-colors bg-white ${
                  focused ? 'border-[#EA580C]' : 'border-slate-200'
                }`}
              >
                <div
                  className="flex items-center gap-2 px-2.5 py-2"
                  onMouseEnter={() => onFocusPocket(pocket.id)}
                  onMouseLeave={() => {
                    if (!expanded) onFocusPocket(null);
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      const next = expanded ? null : pocket.id;
                      setExpandedPocketId(next);
                      onFocusPocket(next);
                    }}
                    className="flex items-center gap-2 min-w-0 flex-1 text-left"
                  >
                    {expanded ? (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: pocket.color }}
                    />
                    <span className="text-xs font-medium text-slate-800 truncate">
                      {pocket.name}
                    </span>
                  </button>
                  <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                    {liters.toFixed(1)} L
                  </span>
                  {bag.pockets.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removePocket(pocket.id)}
                      aria-label={`Remove ${pocket.name}`}
                      className="p-1 text-slate-400 hover:text-red-600 transition-colors shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {expanded && (
                  <div className="px-3 pb-3 pt-2 border-t border-slate-100 space-y-2.5">
                    {pocket.photoUrl && (
                      <img
                        src={pocket.photoUrl}
                        alt={pocket.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-20 object-cover rounded-md border border-slate-200"
                      />
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="text-[11px] text-slate-500">Name</span>
                        <input
                          type="text"
                          value={pocket.name}
                          onChange={(e) => updatePocketField(pocket.id, { name: e.target.value })}
                          className="mt-0.5 w-full rounded-md border border-slate-200 px-2 py-1 text-xs focus:outline-none focus:border-[#EA580C]"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] text-slate-500">Type</span>
                        <select
                          value={pocket.type}
                          onChange={(e) =>
                            updatePocketField(pocket.id, { type: e.target.value as PocketType })
                          }
                          className="mt-0.5 w-full rounded-md border border-slate-200 px-2 py-1 text-xs bg-white focus:outline-none focus:border-[#EA580C]"
                        >
                          {POCKET_TYPES.map((t) => (
                            <option key={t.value} value={t.value}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      <DimensionField
                        label="W (cm)"
                        value={pocket.width}
                        min={4}
                        max={70}
                        onChange={(v) => updatePocketField(pocket.id, { width: v })}
                      />
                      <DimensionField
                        label="H (cm)"
                        value={pocket.height}
                        min={4}
                        max={80}
                        onChange={(v) => updatePocketField(pocket.id, { height: v })}
                      />
                      <DimensionField
                        label="D (cm)"
                        value={pocket.depth}
                        min={2}
                        max={40}
                        onChange={(v) => updatePocketField(pocket.id, { depth: v })}
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      <DimensionField
                        label="Off X"
                        value={pocket.offsetX}
                        min={-40}
                        max={40}
                        step={0.5}
                        onChange={(v) => updatePocketField(pocket.id, { offsetX: v })}
                      />
                      <DimensionField
                        label="Base Y"
                        value={pocket.offsetY}
                        min={0}
                        max={70}
                        step={0.5}
                        onChange={(v) => updatePocketField(pocket.id, { offsetY: v })}
                      />
                      <DimensionField
                        label="Off Z"
                        value={pocket.offsetZ}
                        min={-30}
                        max={30}
                        step={0.5}
                        onChange={(v) => updatePocketField(pocket.id, { offsetZ: v })}
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="grid grid-cols-2 gap-2 items-end">
                        <DimensionField
                          label="Opening taper (approx, cm)"
                          value={pocket.topTaperCm ?? 0}
                          min={0}
                          max={Math.max(0, Math.min(pocket.width, pocket.depth) - 3)}
                          step={0.5}
                          onChange={(v) => updatePocketField(pocket.id, { topTaperCm: v })}
                        />
                        <label className="flex items-center gap-1.5 text-[11px] text-slate-600 pb-1.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={Boolean(pocket.external)}
                            onChange={(e) =>
                              updatePocketField(pocket.id, { external: e.target.checked })
                            }
                            className="accent-[#EA580C]"
                          />
                          External pocket
                        </label>
                      </div>
                      {(pocket.topTaperCm ?? 0) > 0 && (
                        <p className="text-[10px] text-slate-400 leading-snug">
                          Conservative symmetric narrowing at top opening, not an exact tapered solid.
                        </p>
                      )}
                    </div>

                    {pocket.measurementSource === 'ai_estimate' && (
                      <div className="flex items-center justify-between gap-2 rounded-md bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px] text-amber-900">
                        <span>
                          Estimated ({Math.round((pocket.measurementConfidence ?? 0.65) * 100)}% conf.)
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updatePocketField(pocket.id, { measurementSource: 'user_confirmed' })
                          }
                          className="font-semibold text-[#C2410C] hover:underline whitespace-nowrap"
                        >
                          Confirm
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};

interface DimensionFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
}

const DimensionField: React.FC<DimensionFieldProps> = ({
  label,
  value,
  min,
  max,
  step = 0.5,
  onChange,
}) => (
  <label className="block">
    <span className="text-[10px] text-slate-500 block leading-tight mb-0.5">{label}</span>
    <input
      type="number"
      value={value}
      min={min}
      max={max}
      step={step}
      onChange={(e) => {
        const parsed = parseFloat(e.target.value);
        if (Number.isFinite(parsed)) onChange(Math.max(min, Math.min(max, parsed)));
      }}
      className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono tabular-nums text-xs text-slate-900 focus:outline-none focus:border-[#EA580C]"
    />
  </label>
);
