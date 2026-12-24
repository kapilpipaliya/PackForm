import type {
  BagSpec,
  GearItem,
  PackingSnapshot,
  PackingStrategy,
  PlacedItem,
  PocketSpec,
  TripDuration,
  Vec3,
} from '../types/packing.ts';
import { expandItemInstances } from './packing/geometry.ts';

export interface ParsedSecondaryBag {
  bag: BagSpec;
  placements: PlacedItem[];
  unpackedInstanceIds: string[];
  strategy: PackingStrategy;
  applyCompression: boolean;
  snapshots: PackingSnapshot[];
}

export interface ParsedWorkspace {
  bag: BagSpec;
  items: GearItem[];
  placements: PlacedItem[] | null;
  unpackedInstanceIds: string[] | null;
  strategy: PackingStrategy;
  applyCompression: boolean;
  snapshots: PackingSnapshot[];
  tripDuration?: TripDuration;
  secondaryBag?: ParsedSecondaryBag | null;
  activeBagIndex?: 0 | 1;
  packedChecklistIds?: string[];
}

const VALID_STRATEGIES = new Set<PackingStrategy>(['volume', 'weight', 'access']);
const VALID_DURATIONS = new Set<TripDuration>(['day', 'weekend', 'week', 'extended']);

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isVec3(v: unknown): v is Vec3 {
  if (!v || typeof v !== 'object') return false;
  const obj = v as Record<string, unknown>;
  return isFiniteNum(obj.x) && isFiniteNum(obj.y) && isFiniteNum(obj.z);
}

function isValidPocket(v: unknown): v is PocketSpec {
  if (!v || typeof v !== 'object') return false;
  const p = v as Record<string, unknown>;
  return (
    typeof p.id === 'string' &&
    p.id.length > 0 &&
    typeof p.name === 'string' &&
    typeof p.type === 'string' &&
    isFiniteNum(p.width) &&
    p.width > 0 &&
    isFiniteNum(p.height) &&
    p.height > 0 &&
    isFiniteNum(p.depth) &&
    p.depth > 0 &&
    isFiniteNum(p.offsetX) &&
    isFiniteNum(p.offsetY) &&
    isFiniteNum(p.offsetZ)
  );
}

function isValidBag(v: unknown): v is BagSpec {
  if (!v || typeof v !== 'object') return false;
  const b = v as Record<string, unknown>;
  if (
    typeof b.id !== 'string' ||
    typeof b.name !== 'string' ||
    !isFiniteNum(b.width) ||
    b.width <= 0 ||
    !isFiniteNum(b.height) ||
    b.height <= 0 ||
    !isFiniteNum(b.depth) ||
    b.depth <= 0 ||
    !isFiniteNum(b.emptyWeightG) ||
    b.emptyWeightG < 0 ||
    !isFiniteNum(b.maxWeightG) ||
    b.maxWeightG <= 0 ||
    !Array.isArray(b.pockets) ||
    b.pockets.length === 0
  ) {
    return false;
  }
  return b.pockets.every(isValidPocket);
}

function isValidItem(v: unknown): v is GearItem {
  if (!v || typeof v !== 'object') return false;
  const it = v as Record<string, unknown>;
  return (
    typeof it.id === 'string' &&
    it.id.length > 0 &&
    typeof it.name === 'string' &&
    isFiniteNum(it.width) &&
    it.width > 0 &&
    isFiniteNum(it.height) &&
    it.height > 0 &&
    isFiniteNum(it.depth) &&
    it.depth > 0 &&
    isFiniteNum(it.weightG) &&
    it.weightG >= 0 &&
    isFiniteNum(it.quantity) &&
    it.quantity >= 1
  );
}

function isValidPlacement(v: unknown): v is PlacedItem {
  if (!v || typeof v !== 'object') return false;
  const p = v as Record<string, unknown>;
  return (
    typeof p.instanceId === 'string' &&
    p.instanceId.length > 0 &&
    typeof p.itemId === 'string' &&
    p.itemId.length > 0 &&
    isFiniteNum(p.copyIndex) &&
    typeof p.pocketId === 'string' &&
    isVec3(p.position) &&
    isVec3(p.size) &&
    isVec3(p.rotationDeg)
  );
}

/**
 * Strictly validates persisted browser-storage workspace JSON.
 * Returns null for corrupt JSON, outdated/incomplete schemas, or invalid dimensions
 * so the caller safely falls back to calibrated presets instead of crashing.
 */
export function parseWorkspaceSnapshot(raw: string | null): ParsedWorkspace | null {
  if (!raw || typeof raw !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;

  if (!isValidBag(obj.bag)) return null;
  if (!Array.isArray(obj.items) || !obj.items.every(isValidItem)) return null;

  const bag: BagSpec = {
    ...obj.bag,
    emptyBagCog: isVec3(obj.bag.emptyBagCog) ? obj.bag.emptyBagCog : undefined,
  };
  const items: GearItem[] = obj.items;

  const validPlacements = Array.isArray(obj.placements)
    ? obj.placements.filter(isValidPlacement)
    : null;
  const placements = validPlacements && validPlacements.length > 0 ? validPlacements : null;

  let unpackedInstanceIds: string[] | null = null;
  if (placements) {
    const placedIds = new Set(placements.map((p) => p.instanceId));
    const bag1Items = items.filter((it) => !it.bagId || it.bagId === 'bag-1');
    unpackedInstanceIds = expandItemInstances(bag1Items)
      .filter((inst) => !placedIds.has(inst.instanceId))
      .map((inst) => inst.instanceId);
  }

  const strategy: PackingStrategy =
    typeof obj.strategy === 'string' && VALID_STRATEGIES.has(obj.strategy as PackingStrategy)
      ? (obj.strategy as PackingStrategy)
      : 'volume';

  const applyCompression =
    typeof obj.applyCompression === 'boolean' ? obj.applyCompression : true;

  const snapshots: PackingSnapshot[] = Array.isArray(obj.snapshots)
    ? obj.snapshots.filter(
        (s): s is PackingSnapshot =>
          Boolean(s) &&
          typeof s === 'object' &&
          typeof (s as Record<string, unknown>).id === 'string' &&
          typeof (s as Record<string, unknown>).label === 'string' &&
          Array.isArray((s as Record<string, unknown>).placements)
      )
    : [];

  const tripDuration =
    typeof obj.tripDuration === 'string' && VALID_DURATIONS.has(obj.tripDuration as TripDuration)
      ? (obj.tripDuration as TripDuration)
      : undefined;

  let secondaryBag: ParsedSecondaryBag | null = null;
  if (obj.secondaryBag && typeof obj.secondaryBag === 'object') {
    const sb = obj.secondaryBag as Record<string, unknown>;
    if (isValidBag(sb.bag)) {
      const secPlacements = Array.isArray(sb.placements)
        ? sb.placements.filter(isValidPlacement)
        : [];
      const secPlacedIds = new Set(secPlacements.map((p) => p.instanceId));
      const bag2Items = items.filter((it) => it.bagId === 'bag-2');
      const secUnpacked = expandItemInstances(bag2Items)
        .filter((inst) => !secPlacedIds.has(inst.instanceId))
        .map((inst) => inst.instanceId);
      const secStrategy: PackingStrategy =
        typeof sb.strategy === 'string' && VALID_STRATEGIES.has(sb.strategy as PackingStrategy)
          ? (sb.strategy as PackingStrategy)
          : 'volume';
      const secCompression =
        typeof sb.applyCompression === 'boolean' ? sb.applyCompression : true;
      const secSnapshots: PackingSnapshot[] = Array.isArray(sb.snapshots)
        ? sb.snapshots.filter(
            (s): s is PackingSnapshot =>
              Boolean(s) &&
              typeof s === 'object' &&
              typeof (s as Record<string, unknown>).id === 'string' &&
              typeof (s as Record<string, unknown>).label === 'string' &&
              Array.isArray((s as Record<string, unknown>).placements)
          )
        : [];
      secondaryBag = {
        bag: {
          ...sb.bag,
          emptyBagCog: isVec3(sb.bag.emptyBagCog) ? sb.bag.emptyBagCog : undefined,
        },
        placements: secPlacements,
        unpackedInstanceIds: secUnpacked,
        strategy: secStrategy,
        applyCompression: secCompression,
        snapshots: secSnapshots,
      };
    }
  }

  const activeBagIndex: 0 | 1 = secondaryBag && obj.activeBagIndex === 1 ? 1 : 0;

  const packedChecklistIds = Array.isArray(obj.packedChecklistIds)
    ? obj.packedChecklistIds.filter((id): id is string => typeof id === 'string')
    : undefined;

  return {
    bag,
    items,
    placements,
    unpackedInstanceIds,
    strategy,
    applyCompression,
    snapshots,
    tripDuration,
    secondaryBag,
    activeBagIndex,
    packedChecklistIds,
  };
}
