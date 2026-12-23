import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  Crosshair,
  Grid,
  Layers,
  Lock,
  MoveVertical,
  PanelLeftClose,
  PanelLeftOpen,
  Redo2,
  RotateCw,
  Scan,
  Scissors,
  Tag,
  Undo2,
  Unlock,
  Wand2,
} from 'lucide-react';
import { BAG_PRESETS, DEFAULT_GEAR_ITEMS } from './data/presets';
import {
  compareStrategies,
  computeMetrics,
  computePackingSuggestions,
  detectCollisions,
  dropItemToSurfaceDetailed,
  expandItemInstances,
  findNearestValidPlacement,
  rotatePlacement90,
  run3DBinPacking,
  type PackingSuggestion,
} from './lib/binPacking';
import {
  formatItemWeight,
  formatLength,
  formatLengthTriplet,
  formatTotalWeight,
  formatVolume,
  loadUnitSystem,
  saveUnitSystem,
  type UnitSystem,
} from './lib/units';
import {
  applyDragMove,
  commitHistorySnapshot,
  finishDragTransaction,
  type DragHistoryState,
} from './lib/dragSession';
import {
  loadLibrary,
  saveLibrary,
  upsertLibraryBag,
  upsertLibraryItem,
} from './lib/library';
import { parseWorkspaceSnapshot } from './lib/workspaceStorage';
import type {
  BagSpec,
  GearItem,
  LockedConflict,
  MeasurementLibrary,
  PackingSnapshot,
  PackingStrategy,
  PlacedItem,
  StrategyComparisonEntry,
  Vec3,
} from './types/packing';
import { BabylonViewport, type CameraPreset } from './components/BabylonViewport';
import { BagPocketPanel } from './components/BagPocketPanel';
import { ItemsPanel } from './components/ItemsPanel';
import { PackerPanel } from './components/PackerPanel';
import { ManifestPanel } from './components/ManifestPanel';

type InspectorTab = 'bag' | 'items' | 'packer' | 'manifest';

const STORAGE_KEY = 'packform_studio_v1';

interface SavedState {
  bag: BagSpec;
  items: GearItem[];
  placements: PlacedItem[];
  unpackedInstanceIds?: string[];
  strategy: PackingStrategy;
  applyCompression: boolean;
  snapshots: PackingSnapshot[];
}

function computeUnpackedFromState(items: GearItem[], placements: PlacedItem[]): string[] {
  const placedIds = new Set(placements.map((p) => p.instanceId));
  return expandItemInstances(items)
    .filter((inst) => !placedIds.has(inst.instanceId))
    .map((inst) => inst.instanceId);
}

function loadInitialState(): SavedState & { unpackedInstanceIds: string[] } {
  try {
    const parsed = parseWorkspaceSnapshot(localStorage.getItem(STORAGE_KEY));
    if (parsed) {
      const placements =
        parsed.placements ??
        run3DBinPacking(parsed.bag, parsed.items, {
          strategy: parsed.strategy,
          applyCompression: parsed.applyCompression,
        }).placements;
      return {
        bag: parsed.bag,
        items: parsed.items,
        placements,
        // Always recompute unpacked IDs authoritatively from manifest vs restored placements
        unpackedInstanceIds: computeUnpackedFromState(parsed.items, placements),
        strategy: parsed.strategy,
        applyCompression: parsed.applyCompression,
        snapshots: parsed.snapshots,
      };
    }
  } catch {
    // Ignore storage read errors
  }
  const initialBag = BAG_PRESETS[0];
  const initialItems = DEFAULT_GEAR_ITEMS;
  const packed = run3DBinPacking(initialBag, initialItems, {
    strategy: 'volume',
    applyCompression: true,
  });
  return {
    bag: initialBag,
    items: initialItems,
    placements: packed.placements,
    unpackedInstanceIds: packed.unpackedInstanceIds,
    strategy: 'volume',
    applyCompression: true,
    snapshots: [],
  };
}

export default function App() {
  const initial = useMemo(() => loadInitialState(), []);

  const [tab, setTab] = useState<InspectorTab>('items');
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const [bag, setBag] = useState<BagSpec>(initial.bag);
  const [items, setItems] = useState<GearItem[]>(initial.items);
  const [placements, setPlacements] = useState<PlacedItem[]>(initial.placements);
  const [unpackedInstanceIds, setUnpackedInstanceIds] = useState<string[]>(
    initial.unpackedInstanceIds
  );
  const [lockedConflicts, setLockedConflicts] = useState<LockedConflict[]>([]);
  const [excludedPocketIds, setExcludedPocketIds] = useState<string[]>([]);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [lastRuntimeMs, setLastRuntimeMs] = useState(0);

  const [strategy, setStrategy] = useState<PackingStrategy>(initial.strategy);
  const [applyCompression, setApplyCompression] = useState<boolean>(initial.applyCompression);
  const [snapToGrid, setSnapToGrid] = useState<boolean>(true);
  const [unitSystem, setUnitSystem] = useState<UnitSystem>(() => loadUnitSystem());
  const [snapshots, setSnapshots] = useState<PackingSnapshot[]>(initial.snapshots);
  const [library, setLibrary] = useState<MeasurementLibrary>(() => loadLibrary());
  const [isDragging, setIsDragging] = useState(false);

  // Authoritative synchronous drag + undo/redo history state (never stale under React batching)
  const dragHistoryRef = useRef<DragHistoryState>({
    current: initial.placements,
    history: [initial.placements],
    historyIndex: 0,
    dragStartSnapshot: null,
  });
  const [history, setHistory] = useState<PlacedItem[][]>([initial.placements]);
  const [historyIndex, setHistoryIndex] = useState(0);

  // Lazy cached strategy comparison (never recomputes 12 passes on edits in other tabs or while dragging)
  const comparisonCacheRef = useRef<Map<string, StrategyComparisonEntry[]>>(new Map());
  const [strategyComparison, setStrategyComparison] = useState<StrategyComparisonEntry[]>([]);
  const [comparisonKey, setComparisonKey] = useState<string | null>(null);

  // Viewport controls
  const [selectedInstanceId, setSelectedInstanceId] = useState<string | null>(null);
  const [activePocketId, setActivePocketId] = useState<string | null>(null);
  const [xrayMode, setXrayMode] = useState(false);
  const [explodeAmount, setExplodeAmount] = useState(0);
  const [cutawayRatio, setCutawayRatio] = useState(0);
  const [showLabels, setShowLabels] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [showCoG, setShowCoG] = useState(false);
  const [showBagPhoto, setShowBagPhoto] = useState(true);
  const [dragAxisMode, setDragAxisMode] = useState<'xz' | 'y'>('xz');
  const captureScreenshotRef = useRef<(() => string | null) | null>(null);
  const [cameraPresetRequest, setCameraPresetRequest] = useState<{
    preset: CameraPreset;
    seq: number;
  } | null>(null);

  // Playback sequence
  const [playbackStepLimit, setPlaybackStepLimit] = useState<number | null>(null);
  const [isPlayingSequence, setIsPlayingSequence] = useState(false);

  // Derived real-time collisions & spatial metrics
  const itemsById = useMemo(() => new Map(items.map((it) => [it.id, it])), [items]);
  const collisions = useMemo(
    () => detectCollisions(placements, bag, itemsById),
    [placements, bag, itemsById]
  );
  const metrics = useMemo(
    () =>
      computeMetrics(
        bag,
        items,
        placements,
        unpackedInstanceIds,
        lastRuntimeMs,
        collisions.status
      ),
    [bag, items, placements, unpackedInstanceIds, lastRuntimeMs, collisions.status]
  );

  const currentComparisonKey = useMemo(
    () =>
      JSON.stringify({
        b: {
          w: bag.width,
          h: bag.height,
          d: bag.depth,
          wt: bag.wallThicknessCm,
          ba: bag.bulgeAllowanceCm ?? 0,
          cb: bag.clearanceBufferCm ?? 0,
          ew: bag.emptyWeightG,
          mw: bag.maxWeightG,
          pw: bag.preferredMaxWeightG,
          ec: bag.emptyBagCog ?? null,
          p: bag.pockets.map((p) => [
            p.id,
            p.type,
            p.width,
            p.height,
            p.depth,
            p.offsetX,
            p.offsetY,
            p.offsetZ,
            p.external,
            p.topTaperCm ?? 0,
            p.accessPriority,
          ]),
        },
        i: items.map((it) => [
          it.id,
          it.category,
          it.shape,
          it.width,
          it.height,
          it.depth,
          it.weightG,
          it.allowRotation,
          it.keepUpright,
          it.fragile,
          it.compressible,
          it.compressionRatio,
          it.preferredPocketId,
          it.quantity,
        ]),
        c: applyCompression,
      }),
    [bag, items, applyCompression]
  );

  const runStrategyComparison = useCallback(() => {
    const cached = comparisonCacheRef.current.get(currentComparisonKey);
    if (cached) {
      setStrategyComparison(cached);
      setComparisonKey(currentComparisonKey);
      return;
    }
    const next = compareStrategies(bag, items, { applyCompression, existingPlacements: [] });
    if (comparisonCacheRef.current.size > 16) {
      const oldest = comparisonCacheRef.current.keys().next().value;
      if (oldest !== undefined) comparisonCacheRef.current.delete(oldest);
    }
    comparisonCacheRef.current.set(currentComparisonKey, next);
    setStrategyComparison(next);
    setComparisonKey(currentComparisonKey);
  }, [bag, items, applyCompression, currentComparisonKey]);

  // Populate comparison lazily only when Packer tab is open and user is not dragging
  useEffect(() => {
    if (tab !== 'packer' || isDragging) return;
    if (comparisonKey === currentComparisonKey) return;
    const cached = comparisonCacheRef.current.get(currentComparisonKey);
    if (cached) {
      setStrategyComparison(cached);
      setComparisonKey(currentComparisonKey);
    }
  }, [tab, isDragging, comparisonKey, currentComparisonKey]);

  // Persist local measurement library & unit preference
  useEffect(() => {
    saveLibrary(library);
  }, [library]);

  useEffect(() => {
    saveUnitSystem(unitSystem);
  }, [unitSystem]);

  // Deterministic what-if suggestions for unpacked items or overweight loads
  const suggestions = useMemo(() => {
    if (tab !== 'packer' || isDragging) return [];
    if (unpackedInstanceIds.length === 0 && !collisions.weightLimitViolation) return [];
    return computePackingSuggestions(bag, items, placements, collisions, unpackedInstanceIds, {
      strategy,
      applyCompression,
      formatWeight: (g) => formatTotalWeight(g, unitSystem, 2),
    });
  }, [
    tab,
    isDragging,
    bag,
    items,
    placements,
    collisions,
    unpackedInstanceIds,
    strategy,
    applyCompression,
    unitSystem,
  ]);

  // Persist workspace locally (debounced)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const data: SavedState = {
          bag,
          items,
          placements,
          unpackedInstanceIds,
          strategy,
          applyCompression,
          snapshots,
        };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      } catch {
        // Ignore localStorage quota overflow when large photos are uploaded
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [bag, items, placements, unpackedInstanceIds, strategy, applyCompression, snapshots]);

  const commitPlacements = useCallback((next: PlacedItem[], nextUnpacked?: string[]) => {
    const committed = commitHistorySnapshot(dragHistoryRef.current, next, 30);
    dragHistoryRef.current = committed;
    setPlacements(committed.current);
    setHistory(committed.history);
    setHistoryIndex(committed.historyIndex);
    if (nextUnpacked) {
      setUnpackedInstanceIds(nextUnpacked);
    }
  }, []);

  const runPack = useCallback(
    (
      nextBag: BagSpec = bag,
      nextItems: GearItem[] = items,
      nextStrategy: PackingStrategy = strategy,
      nextCompression: boolean = applyCompression,
      keepLocked = true
    ) => {
      const result = run3DBinPacking(nextBag, nextItems, {
        strategy: nextStrategy,
        applyCompression: nextCompression,
        existingPlacements: keepLocked ? dragHistoryRef.current.current : [],
      });
      setLockedConflicts(result.lockedConflicts);
      setExcludedPocketIds(result.excludedPocketIds);
      setLastRuntimeMs(result.metrics.runtimeMs);
      setPlaybackStepLimit(null);
      setIsPlayingSequence(false);
      const messages: string[] = [];
      if (result.lockedConflicts.length > 0) {
        messages.push(
          `${result.lockedConflicts.length} locked item(s) had conflicts and were re-evaluated.`
        );
      }
      if (result.excludedPocketIds.length > 0) {
        messages.push(
          `${result.excludedPocketIds.length} invalid pocket(s) excluded from auto-pack.`
        );
      }
      setStatusNotice(messages.length > 0 ? messages.join(' ') : null);
      commitPlacements(result.placements, result.unpackedInstanceIds);
    },
    [bag, items, strategy, applyCompression, commitPlacements]
  );

  // Playback timer
  useEffect(() => {
    if (!isPlayingSequence) return;
    const total = placements.length;
    if (total === 0) {
      setIsPlayingSequence(false);
      return;
    }
    const timer = window.setInterval(() => {
      setPlaybackStepLimit((prev) => {
        const cur = prev === null ? 0 : prev;
        if (cur >= total) {
          setIsPlayingSequence(false);
          return null;
        }
        return cur + 1;
      });
    }, 520);
    return () => window.clearInterval(timer);
  }, [isPlayingSequence, placements.length]);

  const handleTogglePlaySequence = () => {
    if (isPlayingSequence) {
      setIsPlayingSequence(false);
    } else {
      setPlaybackStepLimit((prev) => (prev === null || prev >= placements.length ? 0 : prev));
      setIsPlayingSequence(true);
    }
  };

  const handleUndo = useCallback(() => {
    const h = dragHistoryRef.current;
    if (h.historyIndex <= 0) return;
    const nextIdx = h.historyIndex - 1;
    const target = h.history[nextIdx];
    dragHistoryRef.current = { ...h, current: target, historyIndex: nextIdx, dragStartSnapshot: null };
    setHistoryIndex(nextIdx);
    setPlacements(target);
    setUnpackedInstanceIds(computeUnpackedFromState(items, target));
  }, [items]);

  const handleRedo = useCallback(() => {
    const h = dragHistoryRef.current;
    if (h.historyIndex >= h.history.length - 1) return;
    const nextIdx = h.historyIndex + 1;
    const target = h.history[nextIdx];
    dragHistoryRef.current = { ...h, current: target, historyIndex: nextIdx, dragStartSnapshot: null };
    setHistoryIndex(nextIdx);
    setPlacements(target);
    setUnpackedInstanceIds(computeUnpackedFromState(items, target));
  }, [items]);

  const handleMovePlacement = useCallback((instanceId: string, newPos: Vec3, newPocketId: string) => {
    const wasDragging = dragHistoryRef.current.dragStartSnapshot !== null;
    const nextState = applyDragMove(dragHistoryRef.current, instanceId, newPos, newPocketId);
    dragHistoryRef.current = nextState;
    if (!wasDragging) setIsDragging(true);
    setPlacements(nextState.current);
  }, []);

  const handleDragEnd = useCallback(() => {
    const { state: nextState, committed } = finishDragTransaction(dragHistoryRef.current, 30);
    dragHistoryRef.current = nextState;
    setIsDragging(false);
    if (committed) {
      setPlacements(nextState.current);
      setHistory(nextState.history);
      setHistoryIndex(nextState.historyIndex);
    }
  }, []);

  const handleRotateSelected = useCallback(
    (axis: 'x' | 'y' | 'z') => {
      if (!selectedInstanceId) return;
      const next = dragHistoryRef.current.current.map((p) =>
        p.instanceId === selectedInstanceId ? rotatePlacement90(p, axis) : p
      );
      commitPlacements(next);
    },
    [selectedInstanceId, commitPlacements]
  );

  const handleDropSelected = useCallback(() => {
    if (!selectedInstanceId) return;
    const current = dragHistoryRef.current.current;
    const target = current.find((p) => p.instanceId === selectedInstanceId);
    if (!target) return;
    const res = dropItemToSurfaceDetailed(target, current, bag, itemsById);
    if (!res.valid) {
      setStatusNotice(res.reason ?? 'Could not drop item into a valid spot.');
      return;
    }
    setStatusNotice(null);
    const next = current.map((p) => (p.instanceId === selectedInstanceId ? res.placement : p));
    commitPlacements(next);
  }, [selectedInstanceId, bag, itemsById, commitPlacements]);

  const handleFixOverlapSelected = useCallback(() => {
    if (!selectedInstanceId) return;
    const current = dragHistoryRef.current.current;
    const target = current.find((p) => p.instanceId === selectedInstanceId);
    if (!target) return;
    const res = findNearestValidPlacement(target, current, bag, itemsById);
    if (!res.valid) {
      setStatusNotice(res.reason ?? 'Could not find a valid non-overlapping spot in this pocket.');
      return;
    }
    setStatusNotice(null);
    const next = current.map((p) => (p.instanceId === selectedInstanceId ? res.placement : p));
    commitPlacements(next);
  }, [selectedInstanceId, bag, itemsById, commitPlacements]);

  const handleDropAllGravity = useCallback(() => {
    const sorted = [...dragHistoryRef.current.current].sort((a, b) => a.position.y - b.position.y);
    const settled: PlacedItem[] = [];
    let blockedCount = 0;
    for (const pl of sorted) {
      if (pl.locked) {
        settled.push(pl);
      } else {
        const res = dropItemToSurfaceDetailed(pl, settled, bag, itemsById);
        settled.push(res.placement);
        if (!res.valid) blockedCount += 1;
      }
    }
    setStatusNotice(
      blockedCount > 0
        ? `${blockedCount} item(s) could not settle without leaving pocket bounds or colliding.`
        : null
    );
    commitPlacements(settled);
  }, [bag, itemsById, commitPlacements]);

  const handleToggleLock = useCallback(
    (instanceId: string) => {
      const next = dragHistoryRef.current.current.map((p) =>
        p.instanceId === instanceId ? { ...p, locked: !p.locked } : p
      );
      commitPlacements(next);
    },
    [commitPlacements]
  );

  const handleChangeSelectedPocket = (pocketId: string) => {
    if (!selectedInstanceId) return;
    const pocket = bag.pockets.find((p) => p.id === pocketId);
    if (!pocket) return;
    const next = dragHistoryRef.current.current.map((p) => {
      if (p.instanceId !== selectedInstanceId) return p;
      return {
        ...p,
        pocketId,
        position: {
          x: pocket.offsetX,
          y: pocket.offsetY + p.size.y / 2,
          z: pocket.offsetZ,
        },
      };
    });
    commitPlacements(next);
  };

  const handleApplySuggestion = useCallback(
    (sg: PackingSuggestion) => {
      if (sg.kind === 'enable_compression') {
        setApplyCompression(true);
        runPack(bag, items, strategy, true, false);
        setStatusNotice('Enabled compression and re-packed.');
      } else if (sg.kind === 'switch_strategy' && sg.strategy) {
        setStrategy(sg.strategy);
        runPack(bag, items, sg.strategy, applyCompression, false);
        setStatusNotice(`Switched strategy to ${sg.strategy} and re-packed.`);
      } else if (sg.kind === 'enable_rotation' && sg.itemId) {
        const nextItems = items.map((it) =>
          it.id === sg.itemId ? { ...it, allowRotation: true } : it
        );
        setItems(nextItems);
        runPack(bag, nextItems, strategy, applyCompression, false);
        setStatusNotice('Allowed free rotation and re-packed.');
      } else if (sg.kind === 'mark_compressible' && sg.itemId) {
        const nextItems = items.map((it) =>
          it.id === sg.itemId ? { ...it, compressible: true, compressionRatio: 0.25 } : it
        );
        setItems(nextItems);
        setApplyCompression(true);
        runPack(bag, nextItems, strategy, true, false);
        setStatusNotice('Marked item compressible (25%) and re-packed.');
      } else if (sg.kind === 'remove_heavy_item' && sg.itemId) {
        const nextItems = items.filter((it) => it.id !== sg.itemId);
        setItems(nextItems);
        if (
          selectedInstanceId &&
          dragHistoryRef.current.current.some(
            (p) => p.instanceId === selectedInstanceId && p.itemId === sg.itemId
          )
        ) {
          setSelectedInstanceId(null);
        }
        runPack(bag, nextItems, strategy, applyCompression, true);
        setStatusNotice(sg.title);
      }
    },
    [bag, items, strategy, applyCompression, selectedInstanceId, runPack]
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (inInput) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (e.key === 'Escape') {
        setSelectedInstanceId(null);
      } else if (e.key.toLowerCase() === 'r' && selectedInstanceId) {
        e.preventDefault();
        handleRotateSelected(e.shiftKey ? 'x' : 'y');
      } else if (e.key.toLowerCase() === 'd' && selectedInstanceId) {
        e.preventDefault();
        handleDropSelected();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedInstanceId, handleUndo, handleRedo, handleRotateSelected, handleDropSelected]);

  const requestCamera = (preset: CameraPreset) => {
    setCameraPresetRequest((prev) => ({ preset, seq: (prev?.seq ?? 0) + 1 }));
  };

  const selectedPlacement = placements.find((p) => p.instanceId === selectedInstanceId) ?? null;
  const selectedItem = selectedPlacement ? itemsById.get(selectedPlacement.itemId) ?? null : null;

  const navTabs: Array<{ id: InspectorTab; label: string }> = [
    { id: 'bag', label: 'Bag & Pockets' },
    { id: 'items', label: 'Items' },
    { id: 'packer', label: 'Packer' },
    { id: 'manifest', label: 'Manifest' },
  ];

  return (
    <div className="h-[100dvh] w-full flex flex-col overflow-hidden bg-[#F4F5F7] text-[#111827]">
      {/* Top Bar Contract: 3 clean zones separated by gap-8 */}
      <header className="no-print h-14 px-5 bg-white border-b border-slate-200 flex items-center justify-between gap-8 shrink-0 z-20">
        <span
          className="text-lg font-semibold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          PackForm
        </span>

        <nav className="flex items-center gap-6 overflow-x-auto no-scrollbar">
          {navTabs.map((t) => {
            const active = tab === t.id && sidebarOpen;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  setSidebarOpen(true);
                }}
                className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'text-slate-900'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                {t.label}
                {active && (
                  <span className="absolute left-0 right-0 -bottom-[17px] h-[2px] bg-[#EA580C]" />
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <div
            role="group"
            aria-label="Unit system"
            className="h-8 p-0.5 rounded-lg border border-slate-200 bg-slate-50 flex items-center text-[11px] font-medium"
          >
            <button
              type="button"
              onClick={() => setUnitSystem('metric')}
              className={`px-2 h-full rounded-md transition-colors whitespace-nowrap ${
                unitSystem === 'metric'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              cm / g
            </button>
            <button
              type="button"
              onClick={() => setUnitSystem('imperial')}
              className={`px-2 h-full rounded-md transition-colors whitespace-nowrap ${
                unitSystem === 'imperial'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              in / lb
            </button>
          </div>
          <button
            type="button"
            onClick={() => runPack(bag, items, strategy, applyCompression, true)}
            className="px-4 py-2 rounded-lg bg-[#EA580C] text-white text-xs font-semibold hover:bg-[#C2410C] active:scale-[0.99] transition-all whitespace-nowrap shrink-0"
          >
            Auto-Pack 3D
          </button>
        </div>
      </header>

      {/* Main studio workspace */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        {/* Left inspector sidebar */}
        {sidebarOpen && (
          <aside className="no-print w-[336px] max-w-[92vw] h-full bg-white border-r border-slate-200 flex flex-col shrink-0 z-10 max-md:absolute max-md:left-0 max-md:top-0 max-md:bottom-0 max-md:shadow-xl">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 truncate">{bag.name}</div>
                <div className="font-mono tabular-nums text-[11px] text-slate-500 truncate">
                  {formatLengthTriplet(bag.width, bag.height, bag.depth, unitSystem)} ·{' '}
                  {formatVolume(metrics.totalCapacityLiters, unitSystem)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                aria-label="Collapse inspector panel"
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-800 hover:bg-slate-100 transition-colors"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto studio-scroll p-4">
              {tab === 'bag' && (
                <BagPocketPanel
                  bag={bag}
                  presets={BAG_PRESETS}
                  savedBags={library.bags}
                  activePocketId={activePocketId}
                  showBagPhoto={showBagPhoto}
                  unitSystem={unitSystem}
                  onToggleShowBagPhoto={() => setShowBagPhoto((v) => !v)}
                  onSelectPreset={(preset) => {
                    setBag(preset);
                    setActivePocketId(null);
                    setSelectedInstanceId(null);
                    runPack(preset, items, strategy, applyCompression, false);
                    requestCamera('iso');
                  }}
                  onUpdateBag={(nextBag, repack) => {
                    setBag(nextBag);
                    if (repack) {
                      runPack(nextBag, items, strategy, applyCompression, false);
                      requestCamera('iso');
                    }
                  }}
                  onSaveBagToLibrary={(toSave) => {
                    setLibrary((prev) => upsertLibraryBag(prev, toSave));
                    setStatusNotice(`Saved "${toSave.name}" to your bag library.`);
                  }}
                  onDeleteSavedBag={(bagId) => {
                    setLibrary((prev) => ({
                      ...prev,
                      bags: prev.bags.filter((b) => b.id !== bagId),
                    }));
                  }}
                  onFocusPocket={setActivePocketId}
                />
              )}

              {tab === 'items' && (
                <ItemsPanel
                  bag={bag}
                  items={items}
                  libraryItems={library.items}
                  placements={placements}
                  unpackedInstanceIds={unpackedInstanceIds}
                  selectedInstanceId={selectedInstanceId}
                  unitSystem={unitSystem}
                  onAddItems={(newItems) => {
                    const next = [...items, ...newItems];
                    setItems(next);
                    runPack(bag, next, strategy, applyCompression, true);
                  }}
                  onReplaceItems={(nextItems, label) => {
                    setItems(nextItems);
                    setSelectedInstanceId(null);
                    runPack(bag, nextItems, strategy, applyCompression, false);
                    setStatusNotice(`Loaded "${label}" template (${nextItems.length} items).`);
                  }}
                  onUpdateItem={(itemId, patch) => {
                    const dimEdited =
                      'width' in patch ||
                      'height' in patch ||
                      'depth' in patch ||
                      'weightG' in patch;
                    const next = items.map((it) => {
                      if (it.id !== itemId) return it;
                      const upgraded =
                        dimEdited &&
                        it.measurementSource === 'ai_estimate' &&
                        !('measurementSource' in patch)
                          ? { measurementSource: 'user_confirmed' as const }
                          : {};
                      return { ...it, ...patch, ...upgraded };
                    });
                    setItems(next);
                    runPack(bag, next, strategy, applyCompression, true);
                  }}
                  onDeleteItem={(itemId) => {
                    const next = items.filter((it) => it.id !== itemId);
                    setItems(next);
                    if (selectedItem?.id === itemId) setSelectedInstanceId(null);
                    runPack(bag, next, strategy, applyCompression, true);
                  }}
                  onSaveItemToLibrary={(toSave) => {
                    setLibrary((prev) => upsertLibraryItem(prev, toSave));
                    setStatusNotice(`Saved "${toSave.name}" to your gear library.`);
                  }}
                  onDeleteLibraryItem={(libItemId) => {
                    setLibrary((prev) => ({
                      ...prev,
                      items: prev.items.filter((it) => it.id !== libItemId),
                    }));
                  }}
                  onSelectInstance={(id) => {
                    setSelectedInstanceId(id);
                  }}
                  onToggleLock={handleToggleLock}
                />
              )}

              {tab === 'packer' && (
                <PackerPanel
                  bag={bag}
                  strategy={strategy}
                  strategyComparison={strategyComparison}
                  suggestions={suggestions}
                  comparisonStale={comparisonKey !== currentComparisonKey}
                  onRefreshComparison={runStrategyComparison}
                  onApplySuggestion={handleApplySuggestion}
                  applyCompression={applyCompression}
                  snapToGrid={snapToGrid}
                  metrics={metrics}
                  collisions={collisions}
                  excludedPocketIds={excludedPocketIds}
                  totalPlaced={placements.length}
                  playbackStepLimit={playbackStepLimit}
                  isPlayingSequence={isPlayingSequence}
                  unitSystem={unitSystem}
                  onChangeStrategy={(nextStrategy) => {
                    setStrategy(nextStrategy);
                    runPack(bag, items, nextStrategy, applyCompression, true);
                  }}
                  onToggleCompression={(nextComp) => {
                    setApplyCompression(nextComp);
                    runPack(bag, items, strategy, nextComp, true);
                  }}
                  onToggleSnapToGrid={setSnapToGrid}
                  onRunAutoPack={() => runPack(bag, items, strategy, applyCompression, false)}
                  onDropAllGravity={handleDropAllGravity}
                  onSetPlaybackStep={(step) => {
                    setIsPlayingSequence(false);
                    setPlaybackStepLimit(step);
                  }}
                  onTogglePlaySequence={handleTogglePlaySequence}
                  onFocusPocket={setActivePocketId}
                />
              )}

              {tab === 'manifest' && (
                <ManifestPanel
                  bag={bag}
                  items={items}
                  placements={placements}
                  unpackedInstanceIds={unpackedInstanceIds}
                  metrics={metrics}
                  strategy={strategy}
                  applyCompression={applyCompression}
                  snapshots={snapshots}
                  unitSystem={unitSystem}
                  onSaveSnapshot={(label) => {
                    const snap: PackingSnapshot = {
                      id: `snap-${Date.now()}`,
                      label,
                      savedAt: new Date().toISOString(),
                      bagId: bag.id,
                      bagName: bag.name,
                      strategy,
                      placements: placements.map((p) => ({ ...p })),
                      utilizationPct: metrics.utilizationPct,
                      balanceScorePct: metrics.balanceScorePct,
                      packedCount: metrics.packedItemsCount,
                      weightG: metrics.totalWeightG,
                      validationStatus: collisions.status,
                    };
                    setSnapshots((prev) => [snap, ...prev]);
                  }}
                  onLoadSnapshot={(snap) => {
                    setStrategy(snap.strategy);
                    commitPlacements(snap.placements, computeUnpackedFromState(items, snap.placements));
                  }}
                  onDeleteSnapshot={(snapId) => {
                    setSnapshots((prev) => prev.filter((s) => s.id !== snapId));
                  }}
                  onSelectInstance={(id) => {
                    setSelectedInstanceId(id);
                  }}
                  onImportWorkspace={(ws) => {
                    setBag(ws.bag);
                    setItems(ws.items);
                    setStrategy(ws.strategy);
                    setApplyCompression(ws.applyCompression);
                    setSnapshots(ws.snapshots);
                    setSelectedInstanceId(null);
                    if (ws.placements) {
                      commitPlacements(ws.placements, computeUnpackedFromState(ws.items, ws.placements));
                    } else {
                      runPack(ws.bag, ws.items, ws.strategy, ws.applyCompression, false);
                    }
                    setStatusNotice(`Imported workspace backup "${ws.bag.name}".`);
                  }}
                  onCaptureScreenshot={() => captureScreenshotRef.current?.() ?? null}
                />
              )}
            </div>
          </aside>
        )}

        {/* Dominant 3D viewport */}
        <main className="flex-1 min-w-0 h-full relative bg-[#ECEFF4]">
          <BabylonViewport
            bag={bag}
            items={items}
            placements={placements}
            collisions={collisions}
            metrics={metrics}
            selectedInstanceId={selectedInstanceId}
            activePocketId={activePocketId}
            onSelectInstance={setSelectedInstanceId}
            onMovePlacement={handleMovePlacement}
            onDragEnd={handleDragEnd}
            xrayMode={xrayMode}
            explodeAmount={explodeAmount}
            cutawayRatio={cutawayRatio}
            showLabels={showLabels}
            unitSystem={unitSystem}
            captureRef={captureScreenshotRef}
            showGrid={showGrid}
            showCoG={showCoG}
            showBagPhoto={showBagPhoto}
            dragAxisMode={dragAxisMode}
            snapToGrid={snapToGrid}
            playbackStepLimit={playbackStepLimit}
            cameraPresetRequest={cameraPresetRequest}
          />

          {/* Top-left floating camera & tool bar */}
          <div className="no-print absolute top-3.5 left-3.5 z-10 flex flex-wrap items-center gap-1.5 max-w-[calc(100%-260px)]">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="Open inspector panel"
                className="h-8 px-2.5 rounded-lg bg-white/88 backdrop-blur-md border border-slate-200/90 shadow-sm text-slate-700 hover:text-slate-900 inline-flex items-center gap-1.5 text-xs font-medium"
              >
                <PanelLeftOpen className="w-3.5 h-3.5" /> Panel
              </button>
            )}

            <div className="h-8 p-0.5 rounded-lg bg-white/88 backdrop-blur-md border border-slate-200/90 shadow-sm flex items-center gap-0.5">
              {(['iso', 'front', 'top', 'side'] as CameraPreset[]).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => requestCamera(preset)}
                  className="px-2.5 h-full rounded-md text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors capitalize whitespace-nowrap"
                >
                  {preset}
                </button>
              ))}
            </div>

            <div className="h-8 p-0.5 rounded-lg bg-white/88 backdrop-blur-md border border-slate-200/90 shadow-sm flex items-center gap-0.5">
              <ViewportToggle
                active={xrayMode}
                onClick={() => setXrayMode((v) => !v)}
                label="X-Ray"
                icon={<Scan className="w-3.5 h-3.5" />}
              />
              <ViewportToggle
                active={showGrid}
                onClick={() => setShowGrid((v) => !v)}
                label="Grid"
                icon={<Grid className="w-3.5 h-3.5" />}
              />
              <ViewportToggle
                active={showCoG}
                onClick={() => setShowCoG((v) => !v)}
                label="CoG"
                icon={<Crosshair className="w-3.5 h-3.5" />}
              />
              <ViewportToggle
                active={showLabels}
                onClick={() => setShowLabels((v) => !v)}
                label="Labels"
                icon={<Tag className="w-3.5 h-3.5" />}
              />
              <ViewportToggle
                active={dragAxisMode === 'y'}
                onClick={() => setDragAxisMode((m) => (m === 'xz' ? 'y' : 'xz'))}
                label={dragAxisMode === 'y' ? 'Lift Y' : 'Move XZ'}
                icon={<MoveVertical className="w-3.5 h-3.5" />}
              />
            </div>

            <div className="h-8 px-2.5 rounded-lg bg-white/88 backdrop-blur-md border border-slate-200/90 shadow-sm flex items-center gap-2">
              <Layers className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span className="text-[11px] font-medium text-slate-600 whitespace-nowrap">
                Explode
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={explodeAmount}
                onChange={(e) => setExplodeAmount(parseFloat(e.target.value))}
                aria-label="Explode pockets view"
                className="cad-slider w-14"
              />
              <span aria-hidden="true" className="text-slate-200">|</span>
              <Scissors className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span className="text-[11px] font-medium text-slate-600 whitespace-nowrap">
                Cutaway
              </span>
              <input
                type="range"
                min={0}
                max={0.95}
                step={0.02}
                value={cutawayRatio}
                onChange={(e) => setCutawayRatio(parseFloat(e.target.value))}
                aria-label="Cutaway depth slice"
                className="cad-slider w-14"
              />
            </div>

            <div className="h-8 p-0.5 rounded-lg bg-white/88 backdrop-blur-md border border-slate-200/90 shadow-sm flex items-center">
              <button
                type="button"
                disabled={historyIndex <= 0}
                onClick={handleUndo}
                title="Undo (Ctrl+Z)"
                aria-label="Undo"
                className="px-2 h-full rounded-md text-slate-600 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-35"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={historyIndex >= history.length - 1}
                onClick={handleRedo}
                title="Redo (Ctrl+Shift+Z)"
                aria-label="Redo"
                className="px-2 h-full rounded-md text-slate-600 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-35"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Top-right compact numeric & validation readout */}
          <div className="no-print absolute top-3.5 right-3.5 z-10 h-8 px-3 rounded-lg bg-white/88 backdrop-blur-md border border-slate-200/90 shadow-sm flex items-center gap-3 text-xs font-mono tabular-nums text-slate-800 whitespace-nowrap">
            <span>{metrics.utilizationPct}% full</span>
            <span aria-hidden="true" className="text-slate-300">|</span>
            <span>{formatTotalWeight(metrics.totalWeightG, unitSystem, 2)}</span>
            <span aria-hidden="true" className="text-slate-300">|</span>
            <span
              className={
                isDragging
                  ? 'text-slate-600 font-medium'
                  : collisions.status === 'invalid'
                  ? 'text-red-600 font-semibold inline-flex items-center gap-1'
                  : collisions.status === 'warning'
                  ? 'text-amber-700 font-semibold inline-flex items-center gap-1'
                  : 'text-emerald-700 font-medium'
              }
            >
              {!isDragging && collisions.status !== 'valid' && (
                <AlertTriangle className="w-3.5 h-3.5" />
              )}
              {isDragging
                ? 'Dragging…'
                : collisions.status === 'valid'
                ? 'Valid'
                : `${collisions.totalIssues} ${collisions.totalIssues === 1 ? 'issue' : 'issues'}`}
            </span>
          </div>

          {/* Contextual floating selected-item toolbar */}
          {selectedPlacement && selectedItem && (
            <div className="no-print absolute bottom-9 left-1/2 -translate-x-1/2 z-10 max-w-[94%] px-3 py-2 rounded-xl bg-white/95 backdrop-blur-md border border-slate-200 shadow-lg flex flex-wrap items-center gap-2.5 text-xs">
              <div className="flex items-center gap-2 pr-2 border-r border-slate-200 min-w-0">
                <span
                  className="w-3 h-3 rounded-sm shrink-0 border border-black/10"
                  style={{ backgroundColor: selectedItem.color }}
                />
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 truncate max-w-[160px]">
                    {selectedItem.name}
                  </div>
                  <div className="font-mono tabular-nums text-[10px] text-slate-500">
                    {formatLengthTriplet(
                      selectedPlacement.size.x,
                      selectedPlacement.size.y,
                      selectedPlacement.size.z,
                      unitSystem
                    )}{' '}
                    · {formatItemWeight(selectedItem.weightG, unitSystem)}
                  </div>
                </div>
              </div>

              <select
                value={selectedPlacement.pocketId}
                onChange={(e) => handleChangeSelectedPocket(e.target.value)}
                aria-label="Move item to pocket"
                className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 focus:outline-none focus:border-[#EA580C]"
              >
                {bag.pockets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => handleRotateSelected('y')}
                title="Rotate 90° horizontally (R)"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium whitespace-nowrap"
              >
                <RotateCw className="w-3.5 h-3.5" /> Rot Y
              </button>
              <button
                type="button"
                onClick={() => handleRotateSelected('x')}
                title="Tilt 90° forward (Shift+R)"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium whitespace-nowrap"
              >
                <RotateCw className="w-3.5 h-3.5" /> Tilt X
              </button>
              <button
                type="button"
                onClick={handleDropSelected}
                title="Drop onto surface (D)"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium whitespace-nowrap"
              >
                <ArrowDownToLine className="w-3.5 h-3.5" /> Drop
              </button>
              {(collisions.collidingIds.has(selectedPlacement.instanceId) ||
                collisions.boundaryIds.has(selectedPlacement.instanceId)) && (
                <button
                  type="button"
                  onClick={handleFixOverlapSelected}
                  title="Move item to nearest valid non-overlapping spot"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#EA580C]/40 bg-[#EA580C]/10 hover:bg-[#EA580C]/15 text-[#C2410C] font-semibold whitespace-nowrap"
                >
                  <Wand2 className="w-3.5 h-3.5" /> Fix overlap
                </button>
              )}
              <button
                type="button"
                onClick={() => handleToggleLock(selectedPlacement.instanceId)}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border font-medium whitespace-nowrap ${
                  selectedPlacement.locked
                    ? 'border-[#EA580C] bg-[#EA580C]/10 text-[#C2410C]'
                    : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                }`}
              >
                {selectedPlacement.locked ? (
                  <>
                    <Lock className="w-3.5 h-3.5" /> Locked
                  </>
                ) : (
                  <>
                    <Unlock className="w-3.5 h-3.5" /> Lock
                  </>
                )}
              </button>
            </div>
          )}

          {/* Live collision / lock conflict alert toast */}
          {(collisions.totalIssues > 0 || lockedConflicts.length > 0 || statusNotice) && (
            <div
              role="alert"
              className={`no-print absolute bottom-9 right-3.5 z-10 w-72 rounded-xl border bg-white/95 backdrop-blur-md shadow-lg p-3 space-y-2 ${
                collisions.status === 'invalid' ? 'border-red-200' : 'border-amber-200'
              }`}
            >
              <div
                className={`flex items-center justify-between gap-1.5 text-xs font-semibold ${
                  collisions.status === 'invalid' ? 'text-red-700' : 'text-amber-800'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  {collisions.totalIssues > 0
                    ? `${collisions.totalIssues} validation ${collisions.totalIssues === 1 ? 'issue' : 'issues'}`
                    : lockedConflicts.length > 0
                    ? `${lockedConflicts.length} lock conflict(s)`
                    : 'Notice'}
                </span>
                {collisions.totalIssues === 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setLockedConflicts([]);
                      setStatusNotice(null);
                    }}
                    className="text-[11px] font-medium text-slate-500 hover:text-slate-800"
                  >
                    Dismiss
                  </button>
                )}
              </div>
              <div className="text-[11px] text-slate-600 space-y-0.5 max-h-28 overflow-y-auto">
                {statusNotice && <div>{statusNotice}</div>}
                {lockedConflicts.slice(0, 2).map((lc) => (
                  <div key={lc.instanceId} className="truncate text-amber-800">
                    {lc.message}
                  </div>
                ))}
                {collisions.pairs.slice(0, 3).map((p) => (
                  <div key={p.id} className="truncate">
                    {p.aName} ↔ {p.bName}
                    {p.crossPocket ? ' (cross-pocket)' : ''}{' '}
                    <span className="font-mono text-red-600">
                      ({formatLengthTriplet(p.overlapX, p.overlapY, p.overlapZ, unitSystem)})
                    </span>
                  </div>
                ))}
                {collisions.boundaries.slice(0, 2).map((b) => (
                  <div key={`${b.scope}::${b.instanceId}`} className="truncate">
                    {b.itemName} outside {b.scope === 'bag_envelope' ? 'bag' : b.pocketName}{' '}
                    <span className="font-mono text-red-600">
                      (+{formatLength(b.maxOverflowCm, unitSystem)})
                    </span>
                  </div>
                ))}
                {collisions.fragileViolations.slice(0, 2).map((fv) => (
                  <div key={fv.id} className="truncate text-amber-800">
                    Heavy {fv.heavyItemName} on fragile {fv.fragileItemName}
                  </div>
                ))}
                {collisions.pocketIssues.slice(0, 2).map((pi) => (
                  <div key={pi.id} className="truncate text-amber-800">
                    {pi.message}
                  </div>
                ))}
                {collisions.stabilityWarnings.slice(0, 2).map((sw) => (
                  <div key={sw.id} className="truncate text-amber-800">
                    {sw.itemName} support only {sw.supportRatioPct}%
                  </div>
                ))}
                {collisions.weightLimitViolation && (
                  <div
                    className={`truncate ${
                      collisions.weightLimitViolation.severity === 'invalid'
                        ? 'text-red-700 font-medium'
                        : 'text-amber-800'
                    }`}
                  >
                    {collisions.weightLimitViolation.kind === 'max_weight'
                      ? `Weight ${formatTotalWeight(collisions.weightLimitViolation.totalWeightG, unitSystem)} > max ${formatTotalWeight(collisions.weightLimitViolation.limitG, unitSystem)}`
                      : `Weight ${formatTotalWeight(collisions.weightLimitViolation.totalWeightG, unitSystem)} > target ${formatTotalWeight(collisions.weightLimitViolation.limitG, unitSystem)}`}
                  </div>
                )}
                {collisions.hazardWarnings.slice(0, 2).map((hw) => (
                  <div key={hw.id} className="truncate text-amber-800">
                    {hw.liquidItemName} near {hw.sensitiveItemName} ({formatLength(hw.distanceCm, unitSystem)})
                  </div>
                ))}
              </div>
              {collisions.totalIssues > 0 && (
                <button
                  type="button"
                  onClick={() => runPack(bag, items, strategy, applyCompression, false)}
                  className="w-full py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 transition-colors"
                >
                  Resolve issues
                </button>
              )}
            </div>
          )}

          {/* Discreet interaction hint */}
          <div className="no-print pointer-events-none absolute bottom-2.5 left-3.5 text-[11px] text-slate-500">
            Drag item to move · Hold Shift to lift vertically · Drag empty space to orbit · R to
            rotate
          </div>
        </main>
      </div>
    </div>
  );
}

const ViewportToggle: React.FC<{
  active: boolean;
  onClick: () => void;
  label: string;
  icon: React.ReactNode;
}> = ({ active, onClick, label, icon }) => (
  <button
    type="button"
    onClick={onClick}
    className={`px-2 h-full rounded-md inline-flex items-center gap-1 text-xs font-medium transition-colors whitespace-nowrap ${
      active
        ? 'bg-slate-900 text-white'
        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
    }`}
  >
    {icon}
    <span className="hidden lg:inline">{label}</span>
  </button>
);
