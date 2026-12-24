import type { BagSpec, GearItem, PlacedItem, PocketSpec, Vec3 } from '../../types/packing';
import {
  EPS,
  fitsInBounds,
  getBagInteriorBounds,
  getBoxFromPlacement,
  getEffectiveSize,
  getPocketBounds,
  getPocketTaperedBoundsAtY,
  placementsActuallyOverlap,
  round2,
} from './geometry';
import { isExternalPocket } from './pocketValidation';
import { dropItemToSurfaceDetailed, findNearestValidPlacement } from './gravity';

export interface MagneticSnapResult {
  x: number;
  z: number;
  snappedX: boolean;
  snappedZ: boolean;
  snapLabel: string | null;
  /** World-space line coordinate of the snapped vertical X plane (if any) */
  guideX: number | null;
  /** World-space line coordinate of the snapped vertical Z plane (if any) */
  guideZ: number | null;
}

export interface DropPreviewResult {
  landingPos: Vec3;
  valid: boolean;
  reason?: string;
  supportName: string | null;
  settledY: number;
}

export type AlignMode = 'left' | 'right' | 'back' | 'front' | 'center' | 'back-left' | 'back-right';

/**
 * Computes magnetic edge/center snapping for a dragged item against pocket walls
 * and nearby items in the same pocket. Returns the exact snapped XZ center and
 * guide coordinates so the 3D mesh, collision cage, and guides move together.
 */
export function computeMagneticSnap(params: {
  x: number;
  y: number;
  z: number;
  size: Vec3;
  instanceId: string;
  pocket: PocketSpec;
  allPlacements: PlacedItem[];
  itemsById: Map<string, GearItem>;
  gridStep?: number;
  snapThreshold?: number;
  bypass?: boolean;
}): MagneticSnapResult {
  const {
    x,
    y,
    z,
    size,
    instanceId,
    pocket,
    allPlacements,
    itemsById,
    gridStep = 0.5,
    snapThreshold = 1.25,
    bypass = false,
  } = params;

  if (bypass) {
    return {
      x: round2(x),
      z: round2(z),
      snappedX: false,
      snappedZ: false,
      snapLabel: null,
      guideX: null,
      guideZ: null,
    };
  }

  const pb = getPocketBounds(pocket);
  const hx = size.x / 2;
  const hz = size.z / 2;
  const hy = size.y / 2;

  let bestX = x;
  let bestDx = snapThreshold + 0.001;
  let snappedX = false;
  let labelX: string | null = null;
  let guideX: number | null = null;

  let bestZ = z;
  let bestDz = snapThreshold + 0.001;
  let snappedZ = false;
  let labelZ: string | null = null;
  let guideZ: number | null = null;

  const tryX = (targetCenterX: number, label: string, edgeWorldX: number) => {
    const d = Math.abs(targetCenterX - x);
    if (d < bestDx) {
      bestDx = d;
      bestX = targetCenterX;
      snappedX = true;
      labelX = label;
      guideX = edgeWorldX;
    }
  };

  const tryZ = (targetCenterZ: number, label: string, edgeWorldZ: number) => {
    const d = Math.abs(targetCenterZ - z);
    if (d < bestDz) {
      bestDz = d;
      bestZ = targetCenterZ;
      snappedZ = true;
      labelZ = label;
      guideZ = edgeWorldZ;
    }
  };

  // 1. Pocket wall & center magnetic snaps
  tryX(pb.minX + hx, 'Left wall', pb.minX);
  tryX(pb.maxX - hx, 'Right wall', pb.maxX);
  tryX((pb.minX + pb.maxX) / 2, 'Center X', (pb.minX + pb.maxX) / 2);

  tryZ(pb.minZ + hz, 'Back wall', pb.minZ);
  tryZ(pb.maxZ - hz, 'Front wall', pb.maxZ);
  tryZ((pb.minZ + pb.maxZ) / 2, 'Center Z', (pb.minZ + pb.maxZ) / 2);

  // 2. Neighbor item edge-to-edge & aligned-face snaps in the same pocket
  for (const other of allPlacements) {
    if (other.instanceId === instanceId || other.pocketId !== pocket.id) continue;
    const oBox = getBoxFromPlacement(other);
    const oName = itemsById.get(other.itemId)?.name ?? 'item';
    // Only snap strongly to items near the same horizontal layer OR resting region beneath
    const nearY = y - hy <= oBox.maxY + 4 && y + hy >= oBox.minY - 4;
    const belowY = oBox.maxY <= y + hy + 0.5;
    if (!nearY && !belowY) continue;

    // Flush side-by-side (left/right edges touching)
    tryX(oBox.minX - hx, `Flush w/ ${oName}`, oBox.minX);
    tryX(oBox.maxX + hx, `Flush w/ ${oName}`, oBox.maxX);
    // Align same left/right edge or center
    tryX(oBox.minX + hx, `Aligned w/ ${oName}`, oBox.minX);
    tryX(oBox.maxX - hx, `Aligned w/ ${oName}`, oBox.maxX);
    tryX(other.position.x, `Center w/ ${oName}`, other.position.x);

    // Flush front-to-back
    tryZ(oBox.minZ - hz, `Flush w/ ${oName}`, oBox.minZ);
    tryZ(oBox.maxZ + hz, `Flush w/ ${oName}`, oBox.maxZ);
    // Align same front/back edge or center
    tryZ(oBox.minZ + hz, `Aligned w/ ${oName}`, oBox.minZ);
    tryZ(oBox.maxZ - hz, `Aligned w/ ${oName}`, oBox.maxZ);
    tryZ(other.position.z, `Center w/ ${oName}`, other.position.z);
  }

  // 3. Fallback subtle grid snap for whichever axis didn't magnetically snap
  if (!snappedX && gridStep > 0) {
    bestX = Math.round(x / gridStep) * gridStep;
  }
  if (!snappedZ && gridStep > 0) {
    bestZ = Math.round(z / gridStep) * gridStep;
  }

  const snapLabel = labelX && labelZ ? `${labelX} · ${labelZ}` : labelX ?? labelZ ?? null;

  return {
    x: round2(bestX),
    z: round2(bestZ),
    snappedX,
    snappedZ,
    snapLabel,
    guideX,
    guideZ,
  };
}

/**
 * Computes the exact live landing preview spot directly beneath a dragged item,
 * showing whether dropping at the current XZ will land cleanly or hit a wall/item.
 */
export function computeDropPreview(
  placement: PlacedItem,
  allPlacements: PlacedItem[],
  bag: BagSpec,
  itemsById: Map<string, GearItem>
): DropPreviewResult {
  const pocket = bag.pockets.find((p) => p.id === placement.pocketId);
  if (!pocket) {
    return {
      landingPos: placement.position,
      valid: false,
      reason: 'Outside pocket',
      supportName: null,
      settledY: placement.position.y,
    };
  }

  const pb = getPocketBounds(pocket);
  const hx = placement.size.x / 2;
  const hy = placement.size.y / 2;
  const hz = placement.size.z / 2;
  const itemShape = itemsById.get(placement.itemId)?.shape;

  let supportTopY = pb.minY;
  let supportName: string | null = null;

  for (const other of allPlacements) {
    if (other.instanceId === placement.instanceId || other.pocketId !== pocket.id) continue;
    const oBox = getBoxFromPlacement(other);
    const otherShape = itemsById.get(other.itemId)?.shape;
    const candXZ = {
      minX: placement.position.x - hx,
      maxX: placement.position.x + hx,
      minY: 0,
      maxY: 1,
      minZ: placement.position.z - hz,
      maxZ: placement.position.z + hz,
    };
    const otherXZ = {
      minX: oBox.minX,
      maxX: oBox.maxX,
      minY: 0,
      maxY: 1,
      minZ: oBox.minZ,
      maxZ: oBox.maxZ,
    };
    const overlapsXZ = placementsActuallyOverlap(
      candXZ,
      otherXZ,
      itemShape,
      otherShape,
      placement.rotationDeg,
      other.rotationDeg,
      EPS
    );
    if (overlapsXZ && oBox.maxY <= placement.position.y + hy + 0.5 && oBox.maxY > supportTopY) {
      supportTopY = oBox.maxY;
      supportName = itemsById.get(other.itemId)?.name ?? null;
    }
  }

  const settledY = round2(supportTopY + hy);
  const landingPos: Vec3 = {
    x: round2(placement.position.x),
    y: settledY,
    z: round2(placement.position.z),
  };

  const candBox = getBoxFromPlacement({ ...placement, position: landingPos });

  if (!fitsInBounds(candBox, pb, EPS)) {
    return {
      landingPos,
      valid: false,
      reason: `Outside ${pocket.name}`,
      supportName,
      settledY,
    };
  }
  if (
    (pocket.topTaperCm ?? 0) > 0 &&
    !fitsInBounds(candBox, getPocketTaperedBoundsAtY(pocket, candBox.maxY), EPS)
  ) {
    return {
      landingPos,
      valid: false,
      reason: `Exceeds tapered opening`,
      supportName,
      settledY,
    };
  }
  if (!isExternalPocket(pocket)) {
    const interior = getBagInteriorBounds(bag);
    if (!fitsInBounds(candBox, interior, EPS + 0.15)) {
      return {
        landingPos,
        valid: false,
        reason: 'Outside bag envelope',
        supportName,
        settledY,
      };
    }
  }

  for (const other of allPlacements) {
    if (other.instanceId === placement.instanceId) continue;
    const otherShape = itemsById.get(other.itemId)?.shape;
    if (
      placementsActuallyOverlap(
        candBox,
        getBoxFromPlacement(other),
        itemShape,
        otherShape,
        placement.rotationDeg,
        other.rotationDeg,
        EPS
      )
    ) {
      const otherName = itemsById.get(other.itemId)?.name ?? 'item';
      return {
        landingPos,
        valid: false,
        reason: `Overlaps ${otherName}`,
        supportName,
        settledY,
      };
    }
  }

  return { landingPos, valid: true, supportName, settledY };
}

/**
 * Aligns an item flush to a pocket wall, corner, or center, then settles it cleanly
 * onto the floor/surface underneath (or nearest valid spot if blocked).
 */
export function alignPlacementInPocket(
  placement: PlacedItem,
  mode: AlignMode,
  allPlacements: PlacedItem[],
  bag: BagSpec,
  itemsById: Map<string, GearItem>
): { placement: PlacedItem; valid: boolean; reason?: string } {
  const pocket = bag.pockets.find((p) => p.id === placement.pocketId);
  if (!pocket) {
    return { placement, valid: false, reason: 'Assigned pocket not found.' };
  }

  const pb = getPocketBounds(pocket);
  const hx = placement.size.x / 2;
  const hz = placement.size.z / 2;

  let targetX = placement.position.x;
  let targetZ = placement.position.z;

  switch (mode) {
    case 'left':
      targetX = pb.minX + hx;
      break;
    case 'right':
      targetX = pb.maxX - hx;
      break;
    case 'back':
      targetZ = pb.minZ + hz;
      break;
    case 'front':
      targetZ = pb.maxZ - hz;
      break;
    case 'center':
      targetX = (pb.minX + pb.maxX) / 2;
      targetZ = (pb.minZ + pb.maxZ) / 2;
      break;
    case 'back-left':
      targetX = pb.minX + hx;
      targetZ = pb.minZ + hz;
      break;
    case 'back-right':
      targetX = pb.maxX - hx;
      targetZ = pb.minZ + hz;
      break;
  }

  const moved: PlacedItem = {
    ...placement,
    position: {
      x: round2(Math.max(pb.minX + hx, Math.min(pb.maxX - hx, targetX))),
      y: placement.position.y,
      z: round2(Math.max(pb.minZ + hz, Math.min(pb.maxZ - hz, targetZ))),
    },
  };

  const dropped = dropItemToSurfaceDetailed(moved, allPlacements, bag, itemsById);
  if (dropped.valid) {
    return dropped;
  }
  return findNearestValidPlacement(moved, allPlacements, bag, itemsById);
}

/**
 * Nudges a placement along X, Y, or Z by `delta`, clamped cleanly within its pocket bounds.
 */
export function nudgePlacement(
  placement: PlacedItem,
  delta: Partial<Vec3>,
  bag: BagSpec
): PlacedItem {
  const pocket = bag.pockets.find((p) => p.id === placement.pocketId);
  const raw: Vec3 = {
    x: placement.position.x + (delta.x ?? 0),
    y: placement.position.y + (delta.y ?? 0),
    z: placement.position.z + (delta.z ?? 0),
  };
  if (!pocket) {
    return {
      ...placement,
      position: { x: round2(raw.x), y: round2(Math.max(placement.size.y / 2, raw.y)), z: round2(raw.z) },
    };
  }
  const pb = getPocketBounds(pocket);
  const hx = placement.size.x / 2;
  const hy = placement.size.y / 2;
  const hz = placement.size.z / 2;
  return {
    ...placement,
    position: {
      x: round2(Math.max(pb.minX + hx, Math.min(pb.maxX - hx, raw.x))),
      y: round2(Math.max(pb.minY + hy, Math.min(pb.maxY - hy, raw.y))),
      z: round2(Math.max(pb.minZ + hz, Math.min(pb.maxZ - hz, raw.z))),
    },
  };
}

/**
 * Slides all unlocked items inside a pocket tightly toward the back-left corner
 * and settles them vertically so gaps created during manual organizing close neatly.
 */
export function compactPocketPlacements(
  pocketId: string,
  allPlacements: PlacedItem[],
  bag: BagSpec,
  itemsById: Map<string, GearItem>
): { placements: PlacedItem[]; movedCount: number } {
  const pocket = bag.pockets.find((p) => p.id === pocketId);
  if (!pocket) return { placements: allPlacements, movedCount: 0 };
  const pb = getPocketBounds(pocket);

  const others = allPlacements.filter((p) => p.pocketId !== pocketId);
  const inPocket = allPlacements.filter((p) => p.pocketId === pocketId);
  const locked = inPocket.filter((p) => p.locked);
  const unlocked = inPocket
    .filter((p) => !p.locked)
    .sort((a, b) => a.position.y - b.position.y || a.position.z - b.position.z || a.position.x - b.position.x);

  const fixed: PlacedItem[] = [...others, ...locked];
  let movedCount = 0;

  for (const pl of unlocked) {
    const cornerTarget: PlacedItem = {
      ...pl,
      position: {
        x: round2(pb.minX + pl.size.x / 2),
        y: round2(pb.minY + pl.size.y / 2),
        z: round2(pb.minZ + pl.size.z / 2),
      },
    };
    const res = findNearestValidPlacement(cornerTarget, fixed, bag, itemsById);
    const chosen = res.valid ? res.placement : pl;
    const dist = Math.hypot(
      chosen.position.x - pl.position.x,
      chosen.position.y - pl.position.y,
      chosen.position.z - pl.position.z
    );
    if (dist > 0.15) movedCount++;
    fixed.push(chosen);
  }

  // Keep original instance ordering where convenient
  const byId = new Map(fixed.map((p) => [p.instanceId, p]));
  return {
    placements: allPlacements.map((p) => byId.get(p.instanceId) ?? p),
    movedCount,
  };
}

/**
 * Swaps the pocket and horizontal position of two placed items, settling both cleanly.
 */
export function swapPlacementsPositions(
  idA: string,
  idB: string,
  allPlacements: PlacedItem[],
  bag: BagSpec,
  itemsById: Map<string, GearItem>
): { placements: PlacedItem[]; valid: boolean; reason?: string } {
  const plA = allPlacements.find((p) => p.instanceId === idA);
  const plB = allPlacements.find((p) => p.instanceId === idB);
  if (!plA || !plB || idA === idB) {
    return { placements: allPlacements, valid: false, reason: 'Select two different items to swap.' };
  }
  if (plA.locked || plB.locked) {
    return { placements: allPlacements, valid: false, reason: 'Unlock both items before swapping.' };
  }

  const others = allPlacements.filter((p) => p.instanceId !== idA && p.instanceId !== idB);
  const nextA: PlacedItem = {
    ...plA,
    pocketId: plB.pocketId,
    position: { ...plB.position },
  };
  const nextB: PlacedItem = {
    ...plB,
    pocketId: plA.pocketId,
    position: { ...plA.position },
  };

  const settledA = findNearestValidPlacement(nextA, others, bag, itemsById);
  const settledB = findNearestValidPlacement(nextB, [...others, settledA.placement], bag, itemsById);

  if (!settledA.valid || !settledB.valid) {
    return {
      placements: allPlacements,
      valid: false,
      reason: 'Items could not swap cleanly without overlapping or exceeding pocket bounds.',
    };
  }

  return {
    placements: allPlacements.map((p) =>
      p.instanceId === idA ? settledA.placement : p.instanceId === idB ? settledB.placement : p
    ),
    valid: true,
  };
}

/**
 * Places an unpacked instance of `item` into `pocketId` near `targetXZ` (or pocket center),
 * automatically settling it onto a valid non-overlapping spot inside that pocket.
 */
export function placeUnpackedItemInPocket(params: {
  item: GearItem;
  pocketId: string;
  allPlacements: PlacedItem[];
  bag: BagSpec;
  itemsById: Map<string, GearItem>;
  applyCompression: boolean;
  targetPos?: Vec3;
}): { placements: PlacedItem[]; placedInstanceId: string | null; valid: boolean; reason?: string } {
  const { item, pocketId, allPlacements, bag, itemsById, applyCompression, targetPos } = params;
  const pocket = bag.pockets.find((p) => p.id === pocketId);
  if (!pocket) {
    return { placements: allPlacements, placedInstanceId: null, valid: false, reason: 'Pocket not found.' };
  }

  // Pick first missing copy instanceId
  let missingInstanceId: string | null = null;
  let missingCopyIndex = 1;
  const existingIds = new Set(allPlacements.map((p) => p.instanceId));
  for (let i = 1; i <= Math.max(1, item.quantity); i++) {
    const instId = item.quantity === 1 ? item.id : `${item.id}#${i}`;
    if (!existingIds.has(instId)) {
      missingInstanceId = instId;
      missingCopyIndex = i;
      break;
    }
  }
  if (!missingInstanceId) {
    return {
      placements: allPlacements,
      placedInstanceId: null,
      valid: false,
      reason: `All copies of ${item.name} are already placed.`,
    };
  }

  const pb = getPocketBounds(pocket);
  const effSize = getEffectiveSize(item, applyCompression);
  const cx = targetPos ? targetPos.x : (pb.minX + pb.maxX) / 2;
  const cz = targetPos ? targetPos.z : (pb.minZ + pb.maxZ) / 2;
  const cy = targetPos ? Math.max(pb.minY + effSize.y / 2, targetPos.y) : pb.minY + effSize.y / 2;

  const seed: PlacedItem = {
    instanceId: missingInstanceId,
    itemId: item.id,
    copyIndex: missingCopyIndex,
    pocketId: pocket.id,
    position: {
      x: round2(cx),
      y: round2(cy),
      z: round2(cz),
    },
    baseSize: { ...effSize },
    size: { ...effSize },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: allPlacements.length + 1,
    locked: false,
    compressed:
      applyCompression && !item.fragile && item.compressible && item.compressionRatio > 0,
  };

  const dropped = dropItemToSurfaceDetailed(seed, allPlacements, bag, itemsById);
  if (dropped.valid) {
    return {
      placements: [...allPlacements, dropped.placement],
      placedInstanceId: missingInstanceId,
      valid: true,
    };
  }

  const resolved = findNearestValidPlacement(seed, allPlacements, bag, itemsById);
  if (resolved.valid) {
    return {
      placements: [...allPlacements, resolved.placement],
      placedInstanceId: missingInstanceId,
      valid: true,
    };
  }

  return {
    placements: allPlacements,
    placedInstanceId: null,
    valid: false,
    reason: `${item.name} does not fit inside ${pocket.name}.`,
  };
}
