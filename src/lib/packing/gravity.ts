import type { BagSpec, GearItem, PlacedItem } from '../../types/packing';
import {
  EPS,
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
 * pocket bounds, tapered opening approximation, bag envelope, and global shape-aware
 * collisions before accepting the move.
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
  const itemShape = itemsById?.get(placement.itemId)?.shape;

  let targetBottomY = pb.minY;

  for (const other of allPlacements) {
    if (other.instanceId === placement.instanceId) continue;
    // Restrict supporting surface strictly to the same compartment
    if (other.pocketId !== placement.pocketId) continue;

    const oBox = getBoxFromPlacement(other);
    const otherShape = itemsById?.get(other.itemId)?.shape;
    // Project both into overlapping Y slice so horizontal shape refinement matches final collision check
    const candXZBox = {
      minX: placement.position.x - halfX,
      maxX: placement.position.x + halfX,
      minY: 0,
      maxY: 1,
      minZ: placement.position.z - halfZ,
      maxZ: placement.position.z + halfZ,
    };
    const otherXZBox = {
      minX: oBox.minX,
      maxX: oBox.maxX,
      minY: 0,
      maxY: 1,
      minZ: oBox.minZ,
      maxZ: oBox.maxZ,
    };
    const overlapsXZ = placementsActuallyOverlap(
      candXZBox,
      otherXZBox,
      itemShape,
      otherShape,
      placement.rotationDeg,
      other.rotationDeg,
      EPS
    );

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

  if (
    (pocket.topTaperCm ?? 0) > 0 &&
    !fitsInBounds(candBox, getPocketTaperedBoundsAtY(pocket, candBox.maxY), EPS)
  ) {
    return {
      placement,
      valid: false,
      reason: `Settled position exceeds the approximate tapered opening of ${pocket.name}.`,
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
    const otherShape = itemsById?.get(other.itemId)?.shape;
    if (
      placementsActuallyOverlap(
        candBox,
        getBoxFromPlacement(other),
        itemShape,
        otherShape,
        candidate.rotationDeg,
        other.rotationDeg,
        EPS
      )
    ) {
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
  bag: BagSpec,
  itemsById?: Map<string, GearItem>
): PlacedItem {
  return dropItemToSurfaceDetailed(placement, allPlacements, bag, itemsById).placement;
}

function roundUp2(n: number): number {
  return Math.ceil((n - 1e-9) * 100) / 100;
}

function roundDown2(n: number): number {
  return Math.floor((n + 1e-9) * 100) / 100;
}

/**
 * Resolves a colliding/out-of-bounds placement to the nearest valid spot inside its pocket
 * while respecting tapered openings, bag interior bounds, and configured clearance spacing.
 * Tests exact obstacle-face and pocket/taper boundary coordinates first, then falls back
 * to a 1.5 cm grid scan so narrow feasible slots are not missed.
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
  const clearance = Math.max(0, Math.min(2, bag.clearanceBufferCm ?? 0));
  const overlapTol = clearance > 0 ? -clearance : EPS;

  const hx = placement.size.x / 2;
  const hy = placement.size.y / 2;
  const hz = placement.size.z / 2;

  const isSpotValid = (pos: { x: number; y: number; z: number }): boolean => {
    const test: PlacedItem = { ...placement, position: pos };
    const box = getBoxFromPlacement(test);
    if (!fitsInBounds(box, pb, EPS)) return false;
    if (
      (pocket.topTaperCm ?? 0) > 0 &&
      !fitsInBounds(box, getPocketTaperedBoundsAtY(pocket, box.maxY), EPS)
    ) {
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
          overlapTol
        )
      ) {
        return false;
      }
    }
    return true;
  };

  const clampCenter = (x: number, y: number, z: number) => ({
    x: round2(Math.max(pb.minX + hx, Math.min(pb.maxX - hx, x))),
    y: round2(Math.max(pb.minY + hy, Math.min(pb.maxY - hy, y))),
    z: round2(Math.max(pb.minZ + hz, Math.min(pb.maxZ - hz, z))),
  });

  const base = clampCenter(placement.position.x, placement.position.y, placement.position.z);
  if (isSpotValid(base)) {
    return { placement: { ...placement, position: base }, valid: true };
  }

  const candidateYs = Array.from(
    new Set([
      base.y,
      round2(pb.minY + hy),
      round2(pb.maxY - hy),
      ...others.flatMap((o) => {
        if (o.pocketId !== pocket.id) return [];
        const oBox = getBoxFromPlacement(o);
        return [
          clearance > 0 ? roundUp2(oBox.maxY + hy + clearance) : round2(oBox.maxY + hy),
          clearance > 0 ? roundDown2(oBox.minY - hy - clearance) : round2(oBox.minY - hy),
        ];
      }),
    ])
  )
    .filter((y) => y - hy >= pb.minY - EPS && y + hy <= pb.maxY + EPS)
    .sort((a, b) => Math.abs(a - placement.position.y) - Math.abs(b - placement.position.y));

  let bestPos: { x: number; y: number; z: number } | null = null;
  let bestDist = Infinity;

  const tryPos = (pos: { x: number; y: number; z: number }) => {
    const d = Math.hypot(
      pos.x - placement.position.x,
      pos.y - placement.position.y,
      pos.z - placement.position.z
    );
    if (d < bestDist && isSpotValid(pos)) {
      bestDist = d;
      bestPos = pos;
    }
  };

  // Phase 1: exact pocket/taper boundary and obstacle-face coordinates (with clearance offset)
  for (const y of candidateYs) {
    const eff = (pocket.topTaperCm ?? 0) > 0 ? getPocketTaperedBoundsAtY(pocket, y + hy) : pb;
    const minX = external ? eff.minX : Math.max(eff.minX, interior.minX - 0.15);
    const maxX = external ? eff.maxX : Math.min(eff.maxX, interior.maxX + 0.15);
    const minZ = external ? eff.minZ : Math.max(eff.minZ, interior.minZ - 0.15);
    const maxZ = external ? eff.maxZ : Math.min(eff.maxZ, interior.maxZ + 0.15);

    const xSet = new Set<number>([
      round2(base.x),
      roundUp2(minX + hx),
      roundDown2(maxX - hx),
    ]);
    const zSet = new Set<number>([
      round2(base.z),
      roundUp2(minZ + hz),
      roundDown2(maxZ - hz),
    ]);

    for (const other of others) {
      const oBox = getBoxFromPlacement(other);
      const overlapsY = y - hy < oBox.maxY + clearance + EPS && y + hy > oBox.minY - clearance - EPS;
      if (!overlapsY) continue;
      xSet.add(clearance > 0 ? roundDown2(oBox.minX - hx - clearance) : round2(oBox.minX - hx));
      xSet.add(clearance > 0 ? roundUp2(oBox.maxX + hx + clearance) : round2(oBox.maxX + hx));
      xSet.add(round2(other.position.x));
      zSet.add(clearance > 0 ? roundDown2(oBox.minZ - hz - clearance) : round2(oBox.minZ - hz));
      zSet.add(clearance > 0 ? roundUp2(oBox.maxZ + hz + clearance) : round2(oBox.maxZ + hz));
      zSet.add(round2(other.position.z));
    }

    const xs = Array.from(xSet).filter((x) => x >= minX + hx - EPS && x <= maxX - hx + EPS);
    const zs = Array.from(zSet).filter((z) => z >= minZ + hz - EPS && z <= maxZ - hz + EPS);

    for (const x of xs) {
      for (const z of zs) {
        tryPos({ x, y, z });
      }
    }
  }

  // Phase 2: fallback 1.5 cm grid scan (helps around curved cylinders/capsules)
  if (!bestPos) {
    const step = 1.5;
    for (const y of candidateYs) {
      for (let x = pb.minX + hx; x <= pb.maxX - hx + 0.01; x += step) {
        for (let z = pb.minZ + hz; z <= pb.maxZ - hz + 0.01; z += step) {
          tryPos({ x: round2(x), y, z: round2(z) });
        }
      }
    }
  }

  if (!bestPos) {
    return {
      placement,
      valid: false,
      reason:
        clearance > 0
          ? `No valid spot found inside ${pocket.name} with ${clearance} cm clearance.`
          : `No valid non-overlapping spot found inside ${pocket.name}.`,
    };
  }
  return {
    placement: { ...placement, position: bestPos },
    valid: true,
  };
}

