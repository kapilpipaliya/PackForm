import type { BagSpec, GearItem, PlacedItem, PocketSpec, Vec3 } from '../../types/packing';

/** 0.8 mm geometric tolerance to eliminate floating-point false positives on touching faces */
export const EPS = 0.08;

/** Heavy threshold above which a non-fragile item must never stack onto a fragile item */
export const FRAGILE_STACK_MAX_WEIGHT_G = 350;

export interface AABB {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface ItemInstance {
  instanceId: string;
  item: GearItem;
  copyIndex: number;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Returns the usable interior envelope of the bag shell, accounting for wall/padding thickness.
 * External side pockets (marked `external: true` or type `'side'`) are validated separately.
 */
export function getBagInteriorBounds(bag: BagSpec): AABB {
  const wall = Math.max(0, Math.min(3, bag.wallThicknessCm ?? 0.5));
  const halfW = Math.max(1, bag.width / 2 - wall);
  const halfD = Math.max(1, bag.depth / 2 - wall);
  return {
    minX: round2(-halfW),
    maxX: round2(halfW),
    minY: round2(wall),
    maxY: round2(Math.max(wall + 1, bag.height - wall)),
    minZ: round2(-halfD),
    maxZ: round2(halfD),
  };
}

export function getPocketBounds(pocket: PocketSpec): AABB {
  const halfW = pocket.width / 2;
  const halfD = pocket.depth / 2;
  return {
    minX: round2(pocket.offsetX - halfW),
    maxX: round2(pocket.offsetX + halfW),
    minY: round2(pocket.offsetY),
    maxY: round2(pocket.offsetY + pocket.height),
    minZ: round2(pocket.offsetZ - halfD),
    maxZ: round2(pocket.offsetZ + halfD),
  };
}

/**
 * Computes effective pocket bounds at height `sampleY` when `pocket.topTaperCm > 0`.
 * Linearly narrows usable width and depth toward the pocket opening (top).
 */
export function getPocketTaperedBoundsAtY(pocket: PocketSpec, sampleY: number): AABB {
  const base = getPocketBounds(pocket);
  const taper = Math.max(0, Math.min(pocket.width - 2, pocket.depth - 2, pocket.topTaperCm ?? 0));
  if (taper <= 0) return base;
  const ratio = Math.max(0, Math.min(1, (sampleY - base.minY) / Math.max(0.1, pocket.height)));
  const inset = (taper * ratio) / 2;
  return {
    minX: round2(base.minX + inset),
    maxX: round2(base.maxX - inset),
    minY: base.minY,
    maxY: base.maxY,
    minZ: round2(base.minZ + inset),
    maxZ: round2(base.maxZ - inset),
  };
}

/**
 * Outer bag dimensions including optional soft-bag bulge allowance on depth
 * (used for carry-on / personal-item sizer checks).
 */
export function getBagEffectiveOuterDimensions(bag: BagSpec): Vec3 {
  const bulge = Math.max(0, bag.bulgeAllowanceCm ?? 0);
  return {
    x: round2(bag.width),
    y: round2(bag.height),
    z: round2(bag.depth + bulge),
  };
}

export function getBoxFromPlacement(p: PlacedItem): AABB {
  return {
    minX: p.position.x - p.size.x / 2,
    maxX: p.position.x + p.size.x / 2,
    minY: p.position.y - p.size.y / 2,
    maxY: p.position.y + p.size.y / 2,
    minZ: p.position.z - p.size.z / 2,
    maxZ: p.position.z + p.size.z / 2,
  };
}

export function boxesOverlap(a: AABB, b: AABB, tol = EPS): boolean {
  return (
    a.minX < b.maxX - tol &&
    a.maxX > b.minX + tol &&
    a.minY < b.maxY - tol &&
    a.maxY > b.minY + tol &&
    a.minZ < b.maxZ - tol &&
    a.maxZ > b.minZ + tol
  );
}

export function getOverlapExtents(
  a: AABB,
  b: AABB
): { ox: number; oy: number; oz: number; volume: number } {
  const ox = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
  const oy = Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
  const oz = Math.max(0, Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ));
  return { ox, oy, oz, volume: ox * oy * oz };
}

export function getOverflowAxes(
  inner: AABB,
  outer: AABB,
  tol = EPS
): { axes: ('left' | 'right' | 'bottom' | 'top' | 'back' | 'front')[]; maxOverflowCm: number } {
  const axes: ('left' | 'right' | 'bottom' | 'top' | 'back' | 'front')[] = [];
  let maxOverflow = 0;

  const check = (delta: number, axis: 'left' | 'right' | 'bottom' | 'top' | 'back' | 'front') => {
    if (delta > tol) {
      axes.push(axis);
      if (delta > maxOverflow) maxOverflow = delta;
    }
  };

  check(outer.minX - inner.minX, 'left');
  check(inner.maxX - outer.maxX, 'right');
  check(outer.minY - inner.minY, 'bottom');
  check(inner.maxY - outer.maxY, 'top');
  check(outer.minZ - inner.minZ, 'back');
  check(inner.maxZ - outer.maxZ, 'front');

  return { axes, maxOverflowCm: round2(maxOverflow) };
}

export function fitsInBounds(box: AABB, outer: AABB, tol = EPS): boolean {
  return (
    box.minX >= outer.minX - tol &&
    box.maxX <= outer.maxX + tol &&
    box.minY >= outer.minY - tol &&
    box.maxY <= outer.maxY + tol &&
    box.minZ >= outer.minZ - tol &&
    box.maxZ <= outer.maxZ + tol
  );
}

export function expandItemInstances(items: GearItem[]): ItemInstance[] {
  const instances: ItemInstance[] = [];
  for (const item of items) {
    if (item.wornOnPerson) continue;
    const qty = Math.max(1, Math.min(12, Math.floor(item.quantity || 1)));
    for (let i = 0; i < qty; i++) {
      instances.push({
        instanceId: qty === 1 ? item.id : `${item.id}__${i + 1}`,
        item,
        copyIndex: i + 1,
      });
    }
  }
  return instances;
}

/**
 * Effective unrotated bounding box after optional compression.
 * Hard constraint: fragile items are NEVER compressed regardless of toggle or ratio.
 */
export function getEffectiveSize(item: GearItem, applyCompression: boolean): Vec3 {
  if (!applyCompression || item.fragile || !item.compressible || item.compressionRatio <= 0) {
    return { x: round2(item.width), y: round2(item.height), z: round2(item.depth) };
  }
  const safeRatio = Math.max(0, Math.min(0.35, item.compressionRatio));
  const factor = Math.max(0.65, 1 - safeRatio);
  return {
    x: round2(item.width * (1 - safeRatio * 0.3)),
    y: round2(item.height * (1 - safeRatio * 0.3)),
    z: round2(item.depth * factor),
  };
}

/**
 * Returns true if box `upper` is directly resting on top of box `lower` with meaningful overlap.
 */
export function isRestingOn(
  upper: AABB,
  lower: AABB,
  verticalGapTol = 0.35
): {
  resting: boolean;
  contactArea: number;
} {
  const gap = Math.abs(upper.minY - lower.maxY);
  if (gap > verticalGapTol) return { resting: false, contactArea: 0 };
  const ox = Math.min(upper.maxX, lower.maxX) - Math.max(upper.minX, lower.minX);
  const oz = Math.min(upper.maxZ, lower.maxZ) - Math.max(upper.minZ, lower.minZ);
  if (ox <= EPS || oz <= EPS) return { resting: false, contactArea: 0 };
  return { resting: true, contactArea: ox * oz };
}

export function sizesMatch(a: Vec3, b: Vec3, tol = 0.25): boolean {
  return (
    Math.abs(a.x - b.x) <= tol &&
    Math.abs(a.y - b.y) <= tol &&
    Math.abs(a.z - b.z) <= tol
  );
}

/**
 * Shortest Euclidean surface-to-surface gap distance between two AABBs (0 if touching/overlapping).
 */
export function boxGapDistance(a: AABB, b: AABB): number {
  const dx = Math.max(0, a.minX - b.maxX, b.minX - a.maxX);
  const dy = Math.max(0, a.minY - b.maxY, b.minY - a.maxY);
  const dz = Math.max(0, a.minZ - b.maxZ, b.minZ - a.maxZ);
  return round2(Math.hypot(dx, dy, dz));
}

/**
 * Refined shape-aware overlap check. First runs exact AABB overlap (with optional
 * negative tolerance for solver clearance buffer); then refines horizontal cross-sections
 * for upright cylinders/capsules against each other or against rectangular boxes.
 */
export function placementsActuallyOverlap(
  boxA: AABB,
  boxB: AABB,
  shapeA?: string,
  shapeB?: string,
  rotA?: Vec3,
  rotB?: Vec3,
  tol = EPS
): boolean {
  if (!boxesOverlap(boxA, boxB, tol)) return false;

  const isUpright = (r?: Vec3) =>
    !r || (Math.abs(r.x % 180) < 1 && Math.abs(r.z % 180) < 1);
  const isRound = (s?: string) => s === 'cylinder' || s === 'capsule';

  const aRound = isRound(shapeA) && isUpright(rotA);
  const bRound = isRound(shapeB) && isUpright(rotB);

  // Upright cylinder/capsule vs upright cylinder/capsule (Minkowski ellipse distance)
  if (aRound && bRound) {
    const cAx = (boxA.minX + boxA.maxX) / 2;
    const cAz = (boxA.minZ + boxA.maxZ) / 2;
    const cBx = (boxB.minX + boxB.maxX) / 2;
    const cBz = (boxB.minZ + boxB.maxZ) / 2;
    const rAx = (boxA.maxX - boxA.minX) / 2;
    const rAz = (boxA.maxZ - boxA.minZ) / 2;
    const rBx = (boxB.maxX - boxB.minX) / 2;
    const rBz = (boxB.maxZ - boxB.minZ) / 2;
    const dx = cAx - cBx;
    const dz = cAz - cBz;
    const sumRx = Math.max(0.01, rAx + rBx - tol);
    const sumRz = Math.max(0.01, rAz + rBz - tol);
    return (dx * dx) / (sumRx * sumRx) + (dz * dz) / (sumRz * sumRz) < 1;
  }

  // Upright cylinder/capsule vs box/flat (closest point on AABB to normalized ellipse)
  if (aRound !== bRound) {
    const roundBox = aRound ? boxA : boxB;
    const rectBox = aRound ? boxB : boxA;
    const cx = (roundBox.minX + roundBox.maxX) / 2;
    const cz = (roundBox.minZ + roundBox.maxZ) / 2;
    const rx = Math.max(0.01, (roundBox.maxX - roundBox.minX) / 2 - tol);
    const rz = Math.max(0.01, (roundBox.maxZ - roundBox.minZ) / 2 - tol);
    const closestX = Math.max(rectBox.minX, Math.min(cx, rectBox.maxX));
    const closestZ = Math.max(rectBox.minZ, Math.min(cz, rectBox.maxZ));
    const nx = (cx - closestX) / rx;
    const nz = (cz - closestZ) / rz;
    return nx * nx + nz * nz < 1;
  }

  return true;
}

