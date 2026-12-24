import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  GripVertical,
  Lock,
  Plus,
  Search,
  Shirt,
  Trash2,
  Unlock,
} from 'lucide-react';
import type {
  BagSpec,
  GearItem,
  ItemCategory,
  ItemShape,
  PlacedItem,
  TripDuration,
} from '../types/packing';
import { ITEM_COLORS } from '../data/presets';
import { TRIP_TEMPLATES } from '../data/tripTemplates';
import { analyzePhotoWithAI } from '../lib/imageUtils';
import { getTripEssentialWarnings, TRIP_DURATION_OPTIONS } from '../lib/tripEssentials';
import { resolveItemImage } from '../lib/itemImages';
import { PhotoUploadZone } from './PhotoUploadZone';
import { UnitNumberInput } from './UnitNumberInput';
import {
  formatItemWeight,
  formatLengthTriplet,
  fromDisplayLength,
  fromDisplaySmallWeight,
  lenUnit,
  smallWtUnit,
  toDisplayLength,
  toDisplaySmallWeight,
  type UnitSystem,
} from '../lib/units';

interface ItemsPanelProps {
  bag: BagSpec;
  items: GearItem[];
  allTripItems?: GearItem[];
  libraryItems: GearItem[];
  placements: PlacedItem[];
  unpackedInstanceIds: string[];
  selectedInstanceId: string | null;
  unitSystem: UnitSystem;
  hasSecondBag?: boolean;
  otherBagName?: string;
  tripDuration?: TripDuration;
  onChangeTripDuration?: (duration: TripDuration) => void;
  onMoveItemToOtherBag?: (itemId: string) => void;
  onAddItems: (newItems: GearItem[]) => void;
  onReplaceItems: (nextItems: GearItem[], label: string) => void;
  onUpdateItem: (itemId: string, patch: Partial<GearItem>) => void;
  onDeleteItem: (itemId: string) => void;
  onSaveItemToLibrary: (item: GearItem) => void;
  onDeleteLibraryItem: (itemId: string) => void;
  onSelectInstance: (instanceId: string | null) => void;
  onToggleLock: (instanceId: string) => void;
  onDropItemToPocket?: (itemId: string, pocketId: string) => void;
}

const SHAPES: Array<{ value: ItemShape; label: string }> = [
  { value: 'box', label: 'Box / Cube' },
  { value: 'cylinder', label: 'Cylinder' },
  { value: 'capsule', label: 'Capsule / Roll' },
  { value: 'flat', label: 'Flat Slab' },
];

const CATEGORIES: Array<{ value: ItemCategory; label: string }> = [
  { value: 'apparel', label: 'Apparel' },
  { value: 'electronics', label: 'Electronics' },
  { value: 'toiletries', label: 'Toiletries' },
  { value: 'footwear', label: 'Footwear' },
  { value: 'liquids', label: 'Liquids' },
  { value: 'camera', label: 'Camera' },
  { value: 'documents', label: 'Documents' },
  { value: 'accessories', label: 'Accessories' },
  { value: 'gear', label: 'Gear' },
];

export const ItemsPanel: React.FC<ItemsPanelProps> = ({
  bag,
  items,
  allTripItems,
  libraryItems,
  placements,
  unpackedInstanceIds,
  selectedInstanceId,
  unitSystem,
  hasSecondBag = false,
  otherBagName,
  tripDuration = 'weekend',
  onChangeTripDuration,
  onMoveItemToOtherBag,
  onAddItems,
  onReplaceItems,
  onUpdateItem,
  onDeleteItem,
  onSaveItemToLibrary,
  onDeleteLibraryItem,
  onSelectInstance,
  onToggleLock,
  onDropItemToPocket,
}) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filterPocket, setFilterPocket] = useState<string>('all');
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [showLibrary, setShowLibrary] = useState(false);
  const [lastDetectedCount, setLastDetectedCount] = useState<number | null>(null);
  const [draggingItemId, setDraggingItemId] = useState<string | null>(null);
  const [dropZoneId, setDropZoneId] = useState<string | null>(null);

  const [draft, setDraft] = useState({
    name: '',
    width: 18,
    height: 10,
    depth: 8,
    weightG: 350,
    shape: 'box' as ItemShape,
    category: 'gear' as ItemCategory,
    color: ITEM_COLORS[0],
    preferredPocketId: 'auto' as string | 'auto',
    fragile: false,
    compressible: false,
    keepUpright: false,
  });

  const placementByItemId = useMemo(() => {
    const map = new Map<string, PlacedItem[]>();
    for (const pl of placements) {
      const list = map.get(pl.itemId) ?? [];
      list.push(pl);
      map.set(pl.itemId, list);
    }
    return map;
  }, [placements]);

  const unpackedSet = useMemo(() => new Set(unpackedInstanceIds), [unpackedInstanceIds]);

  const essentialWarnings = useMemo(
    () => getTripEssentialWarnings(allTripItems ?? items, tripDuration),
    [allTripItems, items, tripDuration]
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (q && !it.name.toLowerCase().includes(q) && !it.category.includes(q)) return false;
      if (filterPocket === 'worn') {
        return Boolean(it.wornOnPerson);
      }
      if (filterPocket === 'unpacked') {
        if (it.wornOnPerson) return false;
        const list = placementByItemId.get(it.id) ?? [];
        return list.length < it.quantity;
      }
      if (filterPocket !== 'all') {
        const list = placementByItemId.get(it.id) ?? [];
        return list.some((p) => p.pocketId === filterPocket) || it.preferredPocketId === filterPocket;
      }
      return true;
    });
  }, [items, search, filterPocket, placementByItemId]);

  const handlePhotoUpload = async (dataUrl: string, hint: string) => {
    setBusy(true);
    setError(null);
    setLastDetectedCount(null);
    try {
      const detected = await analyzePhotoWithAI('items', dataUrl, hint);
      if (!Array.isArray(detected) || detected.length === 0) {
        throw new Error('No packable items could be identified in this photo.');
      }
      const created: GearItem[] = detected.map((d, idx) => {
        const fragile = Boolean(d.fragile);
        const compressible = !fragile && Boolean(d.compressible);
        return {
          id: `item-${Date.now()}-${idx}`,
          name: d.name || `Item ${idx + 1}`,
          category: d.category || 'gear',
          shape: d.shape || 'box',
          width: d.width,
          height: d.height,
          depth: d.depth,
          weightG: d.weightG,
          color: d.color || ITEM_COLORS[(items.length + idx) % ITEM_COLORS.length],
          allowRotation: d.allowRotation ?? true,
          keepUpright: d.keepUpright ?? false,
          fragile,
          compressible,
          compressionRatio: compressible ? Math.min(0.35, Math.max(0.1, d.compressionRatio || 0.2)) : 0,
          preferredPocketId: 'auto',
          quantity: 1,
          photoUrl: detected.length === 1 ? dataUrl : undefined,
          notes: d.notes,
          measurementSource: 'ai_estimate',
          measurementConfidence: d.confidence,
        };
      });
      onAddItems(created);
      setLastDetectedCount(created.length);
      if (created.length === 1) {
        setExpandedItemId(created[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Item photo analysis failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateManual = (e: React.FormEvent) => {
    e.preventDefault();
    const newItem: GearItem = {
      id: `item-${Date.now()}`,
      name: draft.name.trim() || 'Custom Item',
      category: draft.category,
      shape: draft.shape,
      width: draft.width,
      height: draft.height,
      depth: draft.depth,
      weightG: draft.weightG,
      color: draft.color,
      allowRotation: !draft.keepUpright,
      keepUpright: draft.keepUpright,
      fragile: draft.fragile,
      compressible: draft.compressible,
      compressionRatio: draft.compressible ? 0.2 : 0,
      preferredPocketId: draft.preferredPocketId,
      quantity: 1,
    };
    onAddItems([newItem]);
    setDraft((prev) => ({
      ...prev,
      name: '',
      color: ITEM_COLORS[(items.length + 1) % ITEM_COLORS.length],
    }));
    setShowAddForm(false);
  };

  return (
    <div className="space-y-5">
      {/* Multi-item photo detection */}
      <section className="space-y-2">
        <div className="flex items-baseline justify-between">
          <h2 className="text-[13px] font-semibold text-slate-900">Item photo scan</h2>
          <span className="text-[11px] text-slate-400">Single or flat-lay</span>
        </div>
        <PhotoUploadZone
          title="Upload item or flat-lay photo"
          subtitle="Detects multiple items and estimates size, weight, shape, and fragility."
          buttonLabel="Detect items"
          hintPlaceholder="Optional scale hint, e.g. next to a phone or 1L bottle"
          busy={busy}
          error={error}
          onImageReady={handlePhotoUpload}
        />
        {lastDetectedCount !== null && (
          <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
            Added {lastDetectedCount} {lastDetectedCount === 1 ? 'item' : 'items'} and re-packed in 3D.
          </div>
        )}
      </section>

      {/* Reusable trip templates */}
      <section className="pt-3 border-t border-slate-200 space-y-2">
        <div className="flex items-baseline justify-between">
          <h3 className="text-[13px] font-semibold text-slate-900">Trip templates</h3>
          <span className="text-[10px] text-slate-400">Replaces current list</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {TRIP_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() =>
                onReplaceItems(
                  tpl.items.map((it) => ({ ...it, preferredPocketId: 'auto' })),
                  tpl.name
                )
              }
              className="text-left rounded-lg border border-slate-200 bg-white px-2.5 py-2 hover:border-[#EA580C] hover:bg-slate-50 transition-colors"
            >
              <div className="text-[11px] font-semibold text-slate-800 leading-tight">
                {tpl.name}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5 leading-snug line-clamp-1">
                {tpl.items.reduce((s, it) => s + it.quantity, 0)} pcs
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Manual add item toggle */}
      <section className="pt-3 border-t border-slate-200">
        <div className="flex items-center justify-between mb-2.5">
          <h3 className="text-[13px] font-semibold text-slate-900">
            Gear list ({items.reduce((s, it) => s + it.quantity, 0)})
          </h3>
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#EA580C] hover:text-[#C2410C]"
          >
            <Plus className="w-3.5 h-3.5" /> {showAddForm ? 'Cancel' : 'Add manually'}
          </button>
        </div>

        {showAddForm && (
          <form
            onSubmit={handleCreateManual}
            className="mb-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5"
          >
            <input
              type="text"
              placeholder="Item name (e.g. Sony Headphones)"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:outline-none focus:border-[#EA580C]"
              required
            />
            <div className="grid grid-cols-3 gap-1.5">
              <UnitNumberInput
                compact
                label={`W (${lenUnit(unitSystem)})`}
                value={draft.width}
                toDisplay={(v) => toDisplayLength(v, unitSystem)}
                fromDisplay={(v) => fromDisplayLength(v, unitSystem)}
                min={0.5}
                max={70}
                step={unitSystem === 'imperial' ? 0.2 : 0.5}
                onChange={(v) => v !== undefined && setDraft({ ...draft, width: v })}
              />
              <UnitNumberInput
                compact
                label={`H (${lenUnit(unitSystem)})`}
                value={draft.height}
                toDisplay={(v) => toDisplayLength(v, unitSystem)}
                fromDisplay={(v) => fromDisplayLength(v, unitSystem)}
                min={0.5}
                max={70}
                step={unitSystem === 'imperial' ? 0.2 : 0.5}
                onChange={(v) => v !== undefined && setDraft({ ...draft, height: v })}
              />
              <UnitNumberInput
                compact
                label={`D (${lenUnit(unitSystem)})`}
                value={draft.depth}
                toDisplay={(v) => toDisplayLength(v, unitSystem)}
                fromDisplay={(v) => fromDisplayLength(v, unitSystem)}
                min={0.5}
                max={70}
                step={unitSystem === 'imperial' ? 0.2 : 0.5}
                onChange={(v) => v !== undefined && setDraft({ ...draft, depth: v })}
              />
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <UnitNumberInput
                compact
                label={`Weight (${smallWtUnit(unitSystem)})`}
                value={draft.weightG}
                toDisplay={(v) => toDisplaySmallWeight(v, unitSystem)}
                fromDisplay={(v) => fromDisplaySmallWeight(v, unitSystem)}
                min={10}
                max={15000}
                step={unitSystem === 'imperial' ? 0.5 : 25}
                onChange={(v) => v !== undefined && setDraft({ ...draft, weightG: Math.round(v) })}
              />
              <label className="block">
                <span className="text-[10px] text-slate-500 block mb-0.5">Shape</span>
                <select
                  value={draft.shape}
                  onChange={(e) => setDraft({ ...draft, shape: e.target.value as ItemShape })}
                  className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs focus:outline-none focus:border-[#EA580C]"
                >
                  {SHAPES.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <label className="block">
                <span className="text-[10px] text-slate-500 block mb-0.5">Category</span>
                <select
                  value={draft.category}
                  onChange={(e) => setDraft({ ...draft, category: e.target.value as ItemCategory })}
                  className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs focus:outline-none focus:border-[#EA580C]"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-500 block mb-0.5">Pocket</span>
                <select
                  value={draft.preferredPocketId}
                  onChange={(e) => setDraft({ ...draft, preferredPocketId: e.target.value })}
                  className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs focus:outline-none focus:border-[#EA580C]"
                >
                  <option value="auto">Auto assign</option>
                  {bag.pockets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex flex-wrap gap-3 text-[11px] text-slate-700 pt-0.5">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={draft.fragile}
                  onChange={(e) => setDraft({ ...draft, fragile: e.target.checked })}
                />
                Fragile
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={draft.compressible}
                  onChange={(e) => setDraft({ ...draft, compressible: e.target.checked })}
                />
                Compressible
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={draft.keepUpright}
                  onChange={(e) => setDraft({ ...draft, keepUpright: e.target.checked })}
                />
                Keep upright
              </label>
            </div>

            <button
              type="submit"
              className="w-full py-1.5 rounded-lg bg-[#EA580C] text-white text-xs font-semibold hover:bg-[#C2410C] transition-colors"
            >
              Add & pack item
            </button>
          </form>
        )}

        {/* Search & filter */}
        <div className="flex items-center gap-2 mb-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter gear…"
              className="w-full rounded-lg border border-slate-200 bg-white pl-8 pr-2.5 py-1.5 text-xs focus:outline-none focus:border-[#EA580C]"
            />
          </div>
          <select
            value={filterPocket}
            onChange={(e) => setFilterPocket(e.target.value)}
            aria-label="Filter by pocket"
            className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 focus:outline-none focus:border-[#EA580C] max-w-[115px]"
          >
            <option value="all">All pockets</option>
            {bag.pockets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value="unpacked">Unpacked</option>
            <option value="worn">Worn on person</option>
          </select>
        </div>

        {/* Trip-length essential checks */}
        {onChangeTripDuration && (
          <div className="mb-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-600">Trip length</span>
              <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5">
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
            {essentialWarnings.length > 0 && (
              <div className="space-y-1 pt-0.5">
                {essentialWarnings.slice(0, 3).map((w) => (
                  <div
                    key={w.id}
                    className="flex items-center justify-between gap-2 text-[10px] text-amber-900 bg-amber-50 border border-amber-200/80 rounded px-2 py-1"
                  >
                    <span className="truncate">
                      <AlertTriangle className="w-3 h-3 inline mr-1 -mt-0.5 text-amber-600" />
                      {w.label}
                    </span>
                    {w.suggestedItem && (
                      <button
                        type="button"
                        onClick={() =>
                          onAddItems([
                            {
                              ...w.suggestedItem!,
                              id: `ess-${Date.now()}-${w.id}`,
                            },
                          ])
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

        {/* Interactive Pocket / Worn / Bag Drop Strip shown during drag */}
        {draggingItemId && onDropItemToPocket && (
          <div className="mb-2.5 rounded-lg border border-dashed border-[#EA580C] bg-[#EA580C]/5 p-2 space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-[#C2410C]">
              Drop onto a compartment or onto the 3D bag
            </div>
            <div className="flex flex-wrap gap-1.5">
              {bag.pockets.map((pk) => (
                <div
                  key={pk.id}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dropZoneId !== pk.id) setDropZoneId(pk.id);
                  }}
                  onDragLeave={() => setDropZoneId((z) => (z === pk.id ? null : z))}
                  onDrop={(e) => {
                    e.preventDefault();
                    const id = e.dataTransfer.getData('application/x-packform-item') || draggingItemId;
                    setDraggingItemId(null);
                    setDropZoneId(null);
                    if (id) onDropItemToPocket(id, pk.id);
                  }}
                  className={`px-2 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-copy ${
                    dropZoneId === pk.id
                      ? 'border-[#EA580C] bg-[#EA580C] text-white'
                      : 'border-slate-300 bg-white text-slate-700'
                  }`}
                >
                  {pk.name}
                </div>
              ))}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dropZoneId !== '__worn__') setDropZoneId('__worn__');
                }}
                onDragLeave={() => setDropZoneId((z) => (z === '__worn__' ? null : z))}
                onDrop={(e) => {
                  e.preventDefault();
                  const id = e.dataTransfer.getData('application/x-packform-item') || draggingItemId;
                  setDraggingItemId(null);
                  setDropZoneId(null);
                  if (id) onUpdateItem(id, { wornOnPerson: true });
                }}
                className={`px-2 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-copy ${
                  dropZoneId === '__worn__'
                    ? 'border-teal-600 bg-teal-600 text-white'
                    : 'border-teal-200 bg-teal-50 text-teal-800'
                }`}
              >
                Worn on person
              </div>
              {hasSecondBag && onMoveItemToOtherBag && (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dropZoneId !== '__other__') setDropZoneId('__other__');
                  }}
                  onDragLeave={() => setDropZoneId((z) => (z === '__other__' ? null : z))}
                  onDrop={(e) => {
                    e.preventDefault();
                    const id = e.dataTransfer.getData('application/x-packform-item') || draggingItemId;
                    setDraggingItemId(null);
                    setDropZoneId(null);
                    if (id) onMoveItemToOtherBag(id);
                  }}
                  className={`px-2 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-copy ${
                    dropZoneId === '__other__'
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-300 bg-slate-100 text-slate-800'
                  }`}
                >
                  → {otherBagName ?? 'Bag 2'}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Item cards */}
        <div className="space-y-1.5">
          {filteredItems.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">
              No items match this filter.
            </div>
          ) : (
            filteredItems.map((item) => {
              const placedList = placementByItemId.get(item.id) ?? [];
              const firstPlaced = placedList[0];
              const isSelected = Boolean(
                selectedInstanceId && placedList.some((p) => p.instanceId === selectedInstanceId)
              );
              const isExpanded = expandedItemId === item.id;
              const isWorn = Boolean(item.wornOnPerson);
              const isAnyUnpacked =
                !isWorn && (placedList.length < item.quantity || unpackedSet.has(item.id));
              const pocketName = isWorn
                ? 'Worn on person'
                : firstPlaced
                ? bag.pockets.find((p) => p.id === firstPlaced.pocketId)?.name ?? 'Bag'
                : 'Unpacked';

              return (
                <div
                  key={item.id}
                  draggable={!isWorn}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-packform-item', item.id);
                    e.dataTransfer.effectAllowed = 'move';
                    setDraggingItemId(item.id);
                  }}
                  onDragEnd={() => {
                    setDraggingItemId(null);
                    setDropZoneId(null);
                  }}
                  className={`rounded-lg border bg-white transition-all ${
                    draggingItemId === item.id
                      ? 'border-[#EA580C] opacity-55 shadow-sm'
                      : isSelected
                      ? 'border-[#EA580C]'
                      : isAnyUnpacked
                      ? 'border-amber-300'
                      : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-1.5 pl-1.5 pr-2 py-2">
                    <span
                      title="Drag onto a pocket or the 3D bag"
                      className={`text-slate-300 shrink-0 ${
                        isWorn ? 'opacity-25' : 'cursor-grab active:cursor-grabbing hover:text-slate-500'
                      }`}
                    >
                      <GripVertical className="w-3.5 h-3.5" />
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setExpandedItemId(isExpanded ? null : item.id);
                        if (firstPlaced) onSelectInstance(firstPlaced.instanceId);
                      }}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left"
                    >
                      {(() => {
                        const thumb = resolveItemImage(item);
                        return thumb ? (
                          <img
                            src={thumb}
                            alt={item.name}
                            referrerPolicy="no-referrer"
                            className="w-9 h-9 rounded-md object-cover border border-slate-200 bg-[#F1F5F9] shrink-0"
                          />
                        ) : (
                          <span
                            className="w-9 h-9 rounded-md shrink-0 border border-black/10"
                            style={{ backgroundColor: item.color }}
                          />
                        );
                      })()}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-medium text-slate-900 truncate">
                            {item.name}
                          </span>
                          {item.quantity > 1 && (
                            <span className="font-mono text-[10px] text-slate-500">
                              ×{item.quantity}
                            </span>
                          )}
                        </div>
                        <div className="font-mono tabular-nums text-[10px] text-slate-500 truncate mt-0.5">
                          {formatLengthTriplet(item.width, item.height, item.depth, unitSystem)} ·{' '}
                          {formatItemWeight(item.weightG, unitSystem)} ·{' '}
                          <span
                            className={
                              isAnyUnpacked
                                ? 'text-amber-700 font-medium'
                                : isWorn
                                ? 'text-teal-700 font-medium'
                                : ''
                            }
                          >
                            {isAnyUnpacked ? 'Does not fit' : pocketName}
                          </span>
                          {item.measurementSource === 'ai_estimate' && (
                            <>
                              {' · '}
                              <span className="text-amber-700">
                                Est. {Math.round((item.measurementConfidence ?? 0.65) * 100)}%
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                      {isAnyUnpacked && onDropItemToPocket && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const targetPk =
                              item.preferredPocketId !== 'auto'
                                ? item.preferredPocketId
                                : bag.pockets[0]?.id ?? 'main';
                            onDropItemToPocket(item.id, targetPk);
                          }}
                          title="Try placing this item into the bag"
                          className="px-1.5 py-0.5 rounded bg-amber-100 hover:bg-amber-200 text-amber-900 text-[10px] font-semibold shrink-0"
                        >
                          Place
                        </button>
                      )}
                      {isAnyUnpacked && !onDropItemToPocket && (
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      )}
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onUpdateItem(item.id, { wornOnPerson: !isWorn })}
                      title={
                        isWorn
                          ? 'Move back into bag'
                          : 'Mark as worn on person (excluded from bag volume & weight)'
                      }
                      aria-label={isWorn ? `Pack ${item.name} in bag` : `Mark ${item.name} worn`}
                      className={`p-1 transition-colors shrink-0 ${
                        isWorn
                          ? 'text-teal-600'
                          : 'text-slate-300 hover:text-slate-600'
                      }`}
                    >
                      <Shirt className="w-3.5 h-3.5" />
                    </button>
                    {hasSecondBag && onMoveItemToOtherBag && (
                      <button
                        type="button"
                        onClick={() => onMoveItemToOtherBag(item.id)}
                        title={`Move to ${otherBagName ?? 'other bag'}`}
                        aria-label={`Move ${item.name} to ${otherBagName ?? 'other bag'}`}
                        className="p-1 text-slate-300 hover:text-[#EA580C] transition-colors shrink-0"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {firstPlaced && !isWorn && (
                      <button
                        type="button"
                        onClick={() => onToggleLock(firstPlaced.instanceId)}
                        title={firstPlaced.locked ? 'Unlock position' : 'Lock position during re-pack'}
                        className={`p-1 transition-colors shrink-0 ${
                          firstPlaced.locked
                            ? 'text-[#EA580C]'
                            : 'text-slate-300 hover:text-slate-600'
                        }`}
                      >
                        {firstPlaced.locked ? (
                          <Lock className="w-3.5 h-3.5" />
                        ) : (
                          <Unlock className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteItem(item.id)}
                      aria-label={`Remove ${item.name}`}
                      className="p-1 text-slate-300 hover:text-red-600 transition-colors shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {isExpanded && (
                    <div className="px-3 pb-3 pt-2 border-t border-slate-100 space-y-2.5">
                      <div className="grid grid-cols-3 gap-1.5">
                        <UnitNumberInput
                          compact
                          label={`W (${lenUnit(unitSystem)})`}
                          value={item.width}
                          toDisplay={(v) => toDisplayLength(v, unitSystem)}
                          fromDisplay={(v) => fromDisplayLength(v, unitSystem)}
                          min={0.5}
                          max={70}
                          step={unitSystem === 'imperial' ? 0.2 : 0.5}
                          onChange={(v) => v !== undefined && onUpdateItem(item.id, { width: v })}
                        />
                        <UnitNumberInput
                          compact
                          label={`H (${lenUnit(unitSystem)})`}
                          value={item.height}
                          toDisplay={(v) => toDisplayLength(v, unitSystem)}
                          fromDisplay={(v) => fromDisplayLength(v, unitSystem)}
                          min={0.5}
                          max={70}
                          step={unitSystem === 'imperial' ? 0.2 : 0.5}
                          onChange={(v) => v !== undefined && onUpdateItem(item.id, { height: v })}
                        />
                        <UnitNumberInput
                          compact
                          label={`D (${lenUnit(unitSystem)})`}
                          value={item.depth}
                          toDisplay={(v) => toDisplayLength(v, unitSystem)}
                          fromDisplay={(v) => fromDisplayLength(v, unitSystem)}
                          min={0.5}
                          max={70}
                          step={unitSystem === 'imperial' ? 0.2 : 0.5}
                          onChange={(v) => v !== undefined && onUpdateItem(item.id, { depth: v })}
                        />
                      </div>

                      <div className="grid grid-cols-3 gap-1.5">
                        <UnitNumberInput
                          compact
                          label={`Weight (${smallWtUnit(unitSystem)})`}
                          value={item.weightG}
                          toDisplay={(v) => toDisplaySmallWeight(v, unitSystem)}
                          fromDisplay={(v) => fromDisplaySmallWeight(v, unitSystem)}
                          min={10}
                          max={15000}
                          step={unitSystem === 'imperial' ? 0.5 : 20}
                          onChange={(v) => v !== undefined && onUpdateItem(item.id, { weightG: Math.round(v) })}
                        />
                        <MiniNum
                          label="Qty"
                          val={item.quantity}
                          min={1}
                          max={10}
                          step={1}
                          set={(v) => onUpdateItem(item.id, { quantity: Math.max(1, Math.round(v)) })}
                        />
                        <label className="block">
                          <span className="text-[10px] text-slate-500 block mb-0.5">Shape</span>
                          <select
                            value={item.shape}
                            onChange={(e) =>
                              onUpdateItem(item.id, { shape: e.target.value as ItemShape })
                            }
                            className="w-full rounded-md border border-slate-200 bg-white px-1.5 py-1 text-xs focus:outline-none focus:border-[#EA580C]"
                          >
                            {SHAPES.map((s) => (
                              <option key={s.value} value={s.value}>
                                {s.label.split(' ')[0]}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>

                      <label className="block">
                        <span className="text-[10px] text-slate-500 block mb-0.5">
                          Preferred pocket
                        </span>
                        <select
                          value={item.preferredPocketId}
                          onChange={(e) =>
                            onUpdateItem(item.id, { preferredPocketId: e.target.value })
                          }
                          className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs focus:outline-none focus:border-[#EA580C]"
                        >
                          <option value="auto">Auto assign (recommended)</option>
                          {bag.pockets.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </label>

                      <div className="grid grid-cols-2 gap-y-1.5 gap-x-2 text-[11px] text-slate-700 pt-0.5">
                        <label className="inline-flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={item.allowRotation}
                            onChange={(e) =>
                              onUpdateItem(item.id, { allowRotation: e.target.checked })
                            }
                          />
                          Allow rotation
                        </label>
                        <label className="inline-flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={item.keepUpright}
                            onChange={(e) =>
                              onUpdateItem(item.id, { keepUpright: e.target.checked })
                            }
                          />
                          Keep upright
                        </label>
                        <label className="inline-flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={item.fragile}
                            onChange={(e) =>
                              onUpdateItem(item.id, {
                                fragile: e.target.checked,
                                ...(e.target.checked ? { compressible: false, compressionRatio: 0 } : {}),
                              })
                            }
                          />
                          Fragile
                        </label>
                        <label
                          className={`inline-flex items-center gap-1.5 ${
                            item.fragile ? 'opacity-45' : ''
                          }`}
                        >
                          <input
                            type="checkbox"
                            disabled={item.fragile}
                            checked={!item.fragile && item.compressible}
                            onChange={(e) =>
                              onUpdateItem(item.id, {
                                compressible: e.target.checked,
                                compressionRatio: e.target.checked
                                  ? item.compressionRatio || 0.2
                                  : 0,
                              })
                            }
                          />
                          Compressible
                        </label>
                        <label className="inline-flex items-center gap-1.5 col-span-2 text-teal-800">
                          <input
                            type="checkbox"
                            checked={Boolean(item.wornOnPerson)}
                            onChange={(e) =>
                              onUpdateItem(item.id, { wornOnPerson: e.target.checked })
                            }
                            className="accent-teal-600"
                          />
                          Worn on person (not inside bag)
                        </label>
                      </div>

                      {item.measurementSource === 'ai_estimate' && (
                        <div className="flex items-center justify-between gap-2 rounded-md bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px] text-amber-900">
                          <span>
                            Estimated from photo ({Math.round((item.measurementConfidence ?? 0.65) * 100)}% conf.)
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateItem(item.id, { measurementSource: 'user_confirmed' })
                            }
                            className="font-semibold text-[#C2410C] hover:underline whitespace-nowrap"
                          >
                            Confirm
                          </button>
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <div className="flex items-center gap-1.5">
                          {ITEM_COLORS.slice(0, 8).map((c) => (
                            <button
                              key={c}
                              type="button"
                              onClick={() => onUpdateItem(item.id, { color: c })}
                              aria-label={`Set color ${c}`}
                              className={`w-4 h-4 rounded-sm border transition-transform ${
                                item.color === c
                                  ? 'border-slate-900 scale-125'
                                  : 'border-black/10 hover:scale-110'
                              }`}
                              style={{ backgroundColor: c }}
                            />
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => onSaveItemToLibrary(item)}
                          title="Save item measurements to library"
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#EA580C] hover:text-[#C2410C] whitespace-nowrap shrink-0"
                        >
                          <BookmarkPlus className="w-3.5 h-3.5" /> Save
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Saved gear library */}
      {libraryItems.length > 0 && (
        <section className="pt-3 border-t border-slate-200 space-y-2">
          <button
            type="button"
            onClick={() => setShowLibrary((v) => !v)}
            className="w-full flex items-center justify-between text-left"
          >
            <span className="text-[13px] font-semibold text-slate-900 inline-flex items-center gap-1.5">
              {showLibrary ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              )}
              Gear library ({libraryItems.length})
            </span>
            <span className="text-[11px] text-slate-400">
              {showLibrary ? 'Hide' : 'Quick add'}
            </span>
          </button>

          {showLibrary && (
            <div className="space-y-1.5">
              {libraryItems.map((libItem) => (
                <div
                  key={libItem.id}
                  className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
                >
                  {(() => {
                    const thumb = resolveItemImage(libItem);
                    return thumb ? (
                      <img
                        src={thumb}
                        alt={libItem.name}
                        referrerPolicy="no-referrer"
                        className="w-7 h-7 rounded object-cover border border-slate-200 bg-[#F1F5F9] shrink-0"
                      />
                    ) : (
                      <span
                        className="w-3.5 h-3.5 rounded-sm shrink-0 border border-black/10"
                        style={{ backgroundColor: libItem.color }}
                      />
                    );
                  })()}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-slate-900 truncate">
                      {libItem.name}
                    </div>
                    <div className="font-mono tabular-nums text-[10px] text-slate-500">
                      {formatLengthTriplet(libItem.width, libItem.height, libItem.depth, unitSystem)} ·{' '}
                      {formatItemWeight(libItem.weightG, unitSystem)}
                      {libItem.measurementSource === 'user_confirmed' ? ' · Confirmed' : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onAddItems([
                        {
                          ...libItem,
                          id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                          quantity: 1,
                        },
                      ])
                    }
                    className="px-2 py-1 rounded-md border border-slate-200 text-[11px] font-medium text-slate-800 hover:bg-slate-50 shrink-0"
                  >
                    Add
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteLibraryItem(libItem.id)}
                    aria-label={`Delete ${libItem.name} from library`}
                    className="p-1 text-slate-300 hover:text-red-600 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};

const MiniNum: React.FC<{
  label: string;
  val: number;
  min?: number;
  max?: number;
  step?: number;
  set: (v: number) => void;
}> = ({ label, val, min = 0.5, max = 70, step = 0.5, set }) => (
  <label className="block">
    <span className="text-[10px] text-slate-500 block leading-tight mb-0.5">{label}</span>
    <input
      type="number"
      value={val}
      min={min}
      max={max}
      step={step}
      onChange={(e) => {
        const parsed = parseFloat(e.target.value);
        if (Number.isFinite(parsed)) set(Math.max(min, Math.min(max, parsed)));
      }}
      className="w-full rounded-md border border-slate-200 bg-white px-1.5 py-1 font-mono tabular-nums text-xs focus:outline-none focus:border-[#EA580C]"
    />
  </label>
);
