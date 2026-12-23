import type { BagSpec, GearItem, PlacedItem } from '../../types/packing';
import {
  EPS,
  boxesOverlap,
  fitsInBounds,
  getBagInteriorBounds,
  getBoxFromPlacement,
  getPocketBounds,
  getPocketTaperedBoundsAtY,
  placementsActuallyOverlap,
  round2,
} from './geometry';
import { isExternalPocket } from './pocketValidation';

export interface GravityDropResult {
  placement: PlacedItem;
  valid: boolean;
  reason?: string;
}

/**
 * Drops a placed item straight down onto the highest supporting surface strictly within
 * its assigned pocket (never resting across separate compartments). Validates final
 * pocket bounds, bag envelope, and global collisions before accepting the move.
 */
export function dropItemToSurfaceDetailed(
  placement: PlacedItem,
  allPlacements: PlacedItem[],
  bag: BagSpec,
  itemsById?: Map<string, GearItem>
): GravityDropResult {
  const pocket = bag.pockets.find((p) => p.id === placement.pocketId);
  if (!pocket) {
    return {
      placement,
      valid: false,
      reason: 'Assigned pocket no longer exists.',
    };
  }

  const pb = getPocketBounds(pocket);
  const halfX = placement.size.x / 2;
  const halfY = placement.size.y / 2;
  const halfZ = placement.size.z / 2;

  let targetBottomY = pb.minY;

  for (const other of allPlacements) {
    if (other.instanceId === placement.instanceId) continue;
    // Restrict supporting surface strictly to the same compartment
    if (other.pocketId !== placement.pocketId) continue;

    const oBox = getBoxFromPlacement(other);
    const overlapsXZ =
      placement.position.x - halfX < oBox.maxX - EPS &&
      placement.position.x + halfX > oBox.minX + EPS &&
      placement.position.z - halfZ < oBox.maxZ - EPS &&
      placement.position.z + halfZ > oBox.minZ + EPS;

    if (overlapsXZ && oBox.maxY <= placement.position.y + halfY + 0.5) {
      if (oBox.maxY > targetBottomY) {
        targetBottomY = oBox.maxY;
      }
    }
  }

  const candidate: PlacedItem = {
    ...placement,
    position: {
      ...placement.position,
      y: round2(targetBottomY + halfY),
    },
  };

  const candBox = getBoxFromPlacement(candidate);
  if (!fitsInBounds(candBox, pb, EPS)) {
    return {
      placement,
      valid: false,
      reason: `Cannot settle inside ${pocket.name} bounds.`,
    };
  }

  if (!isExternalPocket(pocket)) {
    const interior = getBagInteriorBounds(bag);
    if (!fitsInBounds(candBox, interior, EPS + 0.15)) {
      return {
        placement,
        valid: false,
        reason: 'Settled position extends outside the bag interior envelope.',
      };
    }
  }

  for (const other of allPlacements) {
    if (other.instanceId === placement.instanceId) continue;
    if (boxesOverlap(candBox, getBoxFromPlacement(other), EPS)) {
      const otherName = itemsById?.get(other.itemId)?.name ?? other.itemId;
      return {
        placement,
        valid: false,
        reason: `Settled position collides with ${otherName}.`,
      };
    }
  }

  return { placement: candidate, valid: true };
}

/** Backwards-compatible wrapper returning the validated settled placement (or original if blocked) */
export function dropItemToSurface(
  placement: PlacedItem,
  allPlacements: PlacedItem[],
  bag: BagSpec
): PlacedItem {
  return dropItemToSurfaceDetailed(placement, allPlacements, bag).placement;
}

/**
 * Searches expanding concentric offsets inside the item's pocket (and resting on its current Y
 * or pocket floor) to snap a colliding/out-of-bounds placement to the nearest valid spot.
 */
export function findNearestValidPlacement(
  placement: PlacedItem,
  allPlacements: PlacedItem[],
  bag: BagSpec,
  itemsById: Map<string, GearItem>
): GravityDropResult {
  const pocket = bag.pockets.find((p) => p.id === placement.pocketId);
  if (!pocket) {
    return { placement, valid: false, reason: 'Assigned pocket not found.' };
  }

  const pb = getPocketBounds(pocket);
  const interior = getBagInteriorBounds(bag);
  const external = isExternalPocket(pocket);
  const itemShape = itemsById.get(placement.itemId)?.shape;
  const others = allPlacements.filter((p) => p.instanceId !== placement.instanceId);

  const isSpotValid = (pos: { x: number; y: number; z: number }): boolean => {
    const test: PlacedItem = { ...placement, position: pos };
    const box = getBoxFromPlacement(test);
    if (!fitsInBounds(box, pb, EPS)) return false;
    if ((pocket.topTaperCm ?? 0) > 0 && !fitsInBounds(box, getPocketTaperedBoundsAtY(pocket, box.maxY), EPS)) {
      return false;
    }
    if (!external && !fitsInBounds(box, interior, EPS + 0.15)) return false;
    for (const other of others) {
      if (
        placementsActuallyOverlap(
          box,
          getBoxFromPlacement(other),
          itemShape,
          itemsById.get(other.itemId)?.shape,
          test.rotationDeg,
          other.rotationDeg,
          EPS
        )
      ) {
        return false;
      }
    }
    return true;
  };

  const clampCenter = (x: number, y: number, z: number) => {
    const hx = placement.size.x / 2;
    const hy = placement.size.y / 2;
    const hz = placement.size.z / 2;
    return {
      x: round2(Math.max(pb.minX + hx, Math.min(pb.maxX - hx, x))),
      y: round2(Math.max(pb.minY + hy, Math.min(pb.maxY - hy, y))),
      z: round2(Math.max(pb.minZ + hz, Math.min(pb.maxZ - hz, z))),
    };
  };

  const base = clampCenter(placement.position.x, placement.position.y, placement.position.z);
  if (isSpotValid(base)) {
    return { placement: { ...placement, position: base }, valid: true };
  }

  const candidateYs = Array.from(
    new Set([
      base.y,
      round2(pb.minY + placement.size.y / 2),
      ...others
        .filter((o) => o.pocketId === pocket.id)
        .map((o) => round2(o.position.y + o.size.y / 2 + placement.size.y / 2)),
    ])
  ).sort((a, b) => Math.abs(a - base.y) - Math.abs(b - base.y));

  let bestPos: { x: number; y: number; z: number } | null = null;
  let bestDist = Infinity;

  const step = 1.5;
  for (const y of candidateYs) {
    if (y - placement.size.y / 2 < pb.minY - EPS || y + placement.size.y / 2 > pb.maxY + EPS) continue;
    for (let x = pb.minX + placement.size.x / 2; x <= pb.maxX - placement.size.x / 2 + 0.01; x += step) {
      for (let z = pb.minZ + placement.size.z / 2; z <= pb.maxZ - placement.size.z / 2 + 0.01; z += step) {
        const pos = { x: round2(x), y, z: round2(z) };
        const d = Math.hypot(
          pos.x - placement.position.x,
          pos.y - placement.position.y,
          pos.z - placement.position.z
        );
        if (d < bestDist && isSpotValid(pos)) {
          bestDist = d;
          bestPos = pos;
        }
      }
    }
  }

  if (!bestPos) {
    return {
      placement,
      valid: false,
      reason: `No valid non-overlapping spot found inside ${pocket.name}.`,
    };
  }
  return {
    placement: { ...placement, position: bestPos },
    valid: true,
  };
}

