import type { BagSpec, GearItem, PlacedItem } from '../../types/packing';
import {
  EPS,
  boxesOverlap,
  fitsInBounds,
  getBagInteriorBounds,
  getBoxFromPlacement,
  getPocketBounds,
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
