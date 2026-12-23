import type {
  BagSpec,
  BoundaryViolation,
  CollisionPair,
  CollisionReport,
  FragileViolation,
  GearItem,
  LockedConflict,
  PlacedItem,
  PocketSpec,
  ValidationStatus,
} from '../../types/packing';
import {
  EPS,
  FRAGILE_STACK_MAX_WEIGHT_G,
  boxesOverlap,
  expandItemInstances,
  getBagInteriorBounds,
  getBoxFromPlacement,
  getEffectiveSize,
  getOverlapExtents,
  getOverflowAxes,
  getPocketBounds,
  isRestingOn,
  round2,
  sizesMatch,
} from './geometry';
import { computeRotatedExtents } from './orientations';
import { isExternalPocket, validatePocketGeometry } from './pocketValidation';

/**
 * Authoritative global validation across the entire bag:
 * - Broad-phase sweep-and-prune X-sorted pairwise item collision checks (including cross-pocket)
 * - Item-to-pocket bounds containment
 * - Item-to-bag-interior-envelope containment (for non-external pockets)
 * - Pocket geometry validation (pocket envelope + pocket-to-pocket overlap)
 * - Hard fragile stacking constraint check
 */
export function detectCollisions(
  placements: PlacedItem[],
  bag: BagSpec,
  itemsById: Map<string, GearItem>
): CollisionReport {
  const pairs: CollisionPair[] = [];
  const boundaries: BoundaryViolation[] = [];
  const fragileViolations: FragileViolation[] = [];
  const collidingIds = new Set<string>();
  const boundaryIds = new Set<string>();
  const fragileViolationIds = new Set<string>();

  const pocketById = new Map<string, PocketSpec>(bag.pockets.map((p) => [p.id, p]));
  const bagInterior = getBagInteriorBounds(bag);
  const { issues: pocketIssues, invalidPocketIds } = validatePocketGeometry(bag);

  // Build indexed boxes for sweep-and-prune broad phase along X axis
  const entries = placements.map((p) => ({
    placement: p,
    box: getBoxFromPlacement(p),
    item: itemsById.get(p.itemId),
    name: itemsById.get(p.itemId)?.name ?? p.itemId,
  }));
  entries.sort((a, b) => a.box.minX - b.box.minX);

  // 1. Pairwise global collision & fragile stacking check (cross-pocket aware)
  for (let i = 0; i < entries.length; i++) {
    const a = entries[i];
    for (let j = i + 1; j < entries.length; j++) {
      const b = entries[j];
      // Broad-phase prune: sorted by minX, so no later box can intersect a on X
      if (b.box.minX >= a.box.maxX - EPS) break;

      if (boxesOverlap(a.box, b.box, EPS)) {
        const ov = getOverlapExtents(a.box, b.box);
        if (ov.ox > EPS && ov.oy > EPS && ov.oz > EPS) {
          pairs.push({
            id: `${a.placement.instanceId}::${b.placement.instanceId}`,
            aId: a.placement.instanceId,
            bId: b.placement.instanceId,
            aName: a.name,
            bName: b.name,
            aPocketId: a.placement.pocketId,
            bPocketId: b.placement.pocketId,
            crossPocket: a.placement.pocketId !== b.placement.pocketId,
            overlapX: round2(ov.ox),
            overlapY: round2(ov.oy),
            overlapZ: round2(ov.oz),
            overlapVolumeCm3: round2(ov.volume),
          });
          collidingIds.add(a.placement.instanceId);
          collidingIds.add(b.placement.instanceId);
        }
      } else {
        // Hard fragile stacking check (only inside same pocket or physically adjacent)
        if (a.placement.pocketId === b.placement.pocketId) {
          const checkFragileStack = (lower: typeof a, upper: typeof b) => {
            if (!lower.item?.fragile || !upper.item || upper.item.fragile) return;
            if (upper.item.weightG < FRAGILE_STACK_MAX_WEIGHT_G) return;
            const sup = isRestingOn(upper.box, lower.box, 0.35);
            if (sup.resting) {
              fragileViolations.push({
                id: `frag::${lower.placement.instanceId}::${upper.placement.instanceId}`,
                fragileInstanceId: lower.placement.instanceId,
                fragileItemName: lower.name,
                heavyInstanceId: upper.placement.instanceId,
                heavyItemName: upper.name,
                heavyWeightG: upper.item.weightG,
              });
              fragileViolationIds.add(lower.placement.instanceId);
              fragileViolationIds.add(upper.placement.instanceId);
            }
          };
          checkFragileStack(a, b);
          checkFragileStack(b, a);
        }
      }
    }
  }

  // 2. Pocket bounds & bag interior envelope containment checks
  for (const e of entries) {
    const pocket = pocketById.get(e.placement.pocketId);
    if (!pocket) {
      boundaries.push({
        instanceId: e.placement.instanceId,
        itemName: e.name,
        pocketId: e.placement.pocketId,
        pocketName: 'Missing pocket',
        scope: 'pocket',
        axes: ['left', 'right', 'bottom', 'top', 'back', 'front'],
        maxOverflowCm: 0,
      });
      boundaryIds.add(e.placement.instanceId);
      continue;
    }

    const pb = getPocketBounds(pocket);
    const pOv = getOverflowAxes(e.box, pb, EPS);
    if (pOv.axes.length > 0) {
      boundaries.push({
        instanceId: e.placement.instanceId,
        itemName: e.name,
        pocketId: pocket.id,
        pocketName: pocket.name,
        scope: 'pocket',
        axes: pOv.axes,
        maxOverflowCm: pOv.maxOverflowCm,
      });
      boundaryIds.add(e.placement.instanceId);
    }

    if (!isExternalPocket(pocket)) {
      const bOv = getOverflowAxes(e.box, bagInterior, EPS + 0.15);
      if (bOv.axes.length > 0) {
        boundaries.push({
          instanceId: e.placement.instanceId,
          itemName: e.name,
          pocketId: pocket.id,
          pocketName: bag.name,
          scope: 'bag_envelope',
          axes: bOv.axes,
          maxOverflowCm: bOv.maxOverflowCm,
        });
        boundaryIds.add(e.placement.instanceId);
      }
    }
  }

  const hardIssues = pairs.length + boundaries.length + fragileViolations.length;
  const totalIssues = hardIssues + pocketIssues.length;

  let status: ValidationStatus = 'valid';
  if (pairs.length > 0 || boundaries.length > 0) {
    status = 'invalid';
  } else if (fragileViolations.length > 0 || pocketIssues.length > 0) {
    status = 'warning';
  }

  return {
    pairs,
    boundaries,
    pocketIssues,
    fragileViolations,
    collidingIds,
    boundaryIds,
    fragileViolationIds,
    invalidPocketIds,
    status,
    totalIssues,
  };
}

/**
 * Validates existing locked placements before they enter the solver obstacle map.
 * Rejects stale dimensions, missing pockets, out-of-bounds items, and colliding locks
 * explicitly instead of silently preserving corrupted state.
 */
export function validateLockedPlacements(
  existingPlacements: PlacedItem[],
  bag: BagSpec,
  items: GearItem[],
  applyCompression: boolean
): {
  validLocked: PlacedItem[];
  conflicts: LockedConflict[];
} {
  const itemsById = new Map(items.map((it) => [it.id, it]));
  const validInstanceIds = new Set(expandItemInstances(items).map((inst) => inst.instanceId));
  const pocketById = new Map(bag.pockets.map((p) => [p.id, p]));
  const bagInterior = getBagInteriorBounds(bag);

  const validLocked: PlacedItem[] = [];
  const conflicts: LockedConflict[] = [];
  const acceptedBoxes: Array<{ placement: PlacedItem; box: ReturnType<typeof getBoxFromPlacement> }> = [];

  for (const raw of existingPlacements) {
    if (!raw.locked) continue;

    if (!validInstanceIds.has(raw.instanceId)) {
      conflicts.push({
        instanceId: raw.instanceId,
        itemName: itemsById.get(raw.itemId)?.name ?? raw.itemId,
        reason: 'missing_item',
        message: 'Locked item no longer exists in the gear list.',
      });
      continue;
    }

    const item = itemsById.get(raw.itemId)!;
    const pocket = pocketById.get(raw.pocketId);
    if (!pocket) {
      conflicts.push({
        instanceId: raw.instanceId,
        itemName: item.name,
        reason: 'missing_pocket',
        message: `Locked pocket for ${item.name} no longer exists.`,
      });
      continue;
    }

    // Verify stored placement dimensions still match current item specification
    const expectedBase = getEffectiveSize(item, applyCompression);
    const expectedSize = computeRotatedExtents(expectedBase, raw.rotationDeg);
    const uncompressedBase = getEffectiveSize(item, false);
    const uncompressedSize = computeRotatedExtents(uncompressedBase, raw.rotationDeg);

    const dimsStillValid =
      sizesMatch(raw.size, expectedSize, 0.35) || sizesMatch(raw.size, uncompressedSize, 0.35);

    if (!dimsStillValid) {
      conflicts.push({
        instanceId: raw.instanceId,
        itemName: item.name,
        reason: 'dimension_mismatch',
        message: `${item.name} dimensions changed while locked; lock was released so it can be re-packed safely.`,
      });
      continue;
    }

    const normalized: PlacedItem = {
      ...raw,
      baseSize: expectedBase,
      size: expectedSize,
      compressed: applyCompression && !item.fragile && item.compressible && item.compressionRatio > 0,
    };

    const box = getBoxFromPlacement(normalized);
    const pb = getPocketBounds(pocket);
    const pOv = getOverflowAxes(box, pb, EPS);
    if (pOv.axes.length > 0) {
      conflicts.push({
        instanceId: raw.instanceId,
        itemName: item.name,
        reason: 'out_of_pocket',
        message: `Locked ${item.name} extends ${pOv.maxOverflowCm} cm outside ${pocket.name}.`,
      });
      continue;
    }

    if (!isExternalPocket(pocket)) {
      const bOv = getOverflowAxes(box, bagInterior, EPS + 0.15);
      if (bOv.axes.length > 0) {
        conflicts.push({
          instanceId: raw.instanceId,
          itemName: item.name,
          reason: 'out_of_bag',
          message: `Locked ${item.name} protrudes ${bOv.maxOverflowCm} cm outside the bag interior.`,
        });
        continue;
      }
    }

    // Check against already accepted valid locked items (global across all pockets)
    const collidesWith = acceptedBoxes.find((other) => boxesOverlap(box, other.box, EPS));
    if (collidesWith) {
      const otherName = itemsById.get(collidesWith.placement.itemId)?.name ?? 'another locked item';
      conflicts.push({
        instanceId: raw.instanceId,
        itemName: item.name,
        reason: 'collision',
        message: `Locked ${item.name} overlaps locked ${otherName}.`,
      });
      continue;
    }

    acceptedBoxes.push({ placement: normalized, box });
    validLocked.push(normalized);
  }

  return { validLocked, conflicts };
}
