import type {
  BagSpec,
  BoundaryViolation,
  CollisionPair,
  CollisionReport,
  FragileViolation,
  GearItem,
  HazardWarning,
  LockedConflict,
  PlacedItem,
  PocketSpec,
  StabilityWarning,
  ValidationStatus,
  WeightLimitViolation,
} from '../../types/packing';
import {
  EPS,
  FRAGILE_STACK_MAX_WEIGHT_G,
  boxGapDistance,
  boxesOverlap,
  expandItemInstances,
  getBagInteriorBounds,
  getBoxFromPlacement,
  getEffectiveSize,
  getOverlapExtents,
  getOverflowAxes,
  getPocketBounds,
  getPocketTaperedBoundsAtY,
  isRestingOn,
  placementsActuallyOverlap,
  round2,
  sizesMatch,
} from './geometry';
import { computeRotatedExtents } from './orientations';
import { isExternalPocket, validatePocketGeometry } from './pocketValidation';

const MIN_SUPPORT_RATIO = 0.45;
const LIQUID_HAZARD_DISTANCE_CM = 1.5;

/**
 * Authoritative global validation across the entire bag:
 * - Broad-phase sweep-and-prune X-sorted pairwise item collision checks (shape-aware & cross-pocket)
 * - Item-to-pocket bounds containment
 * - Item-to-bag-interior-envelope containment (for non-external pockets)
 * - Pocket geometry validation (pocket envelope + pocket-to-pocket overlap)
 * - Hard fragile stacking constraint check
 * - Support stability ratio check for stacked items (<45% bottom support = warning)
 * - Liquid-near-electronics/camera separation warning (same pocket within 1.5 cm)
 * - Bag maximum structural weight (invalid) and preferred carry weight (warning)
 */
export function detectCollisions(
  placements: PlacedItem[],
  bag: BagSpec,
  itemsById: Map<string, GearItem>
): CollisionReport {
  const pairs: CollisionPair[] = [];
  const boundaries: BoundaryViolation[] = [];
  const fragileViolations: FragileViolation[] = [];
  const stabilityWarnings: StabilityWarning[] = [];
  const hazardWarnings: HazardWarning[] = [];

  const collidingIds = new Set<string>();
  const boundaryIds = new Set<string>();
  const fragileViolationIds = new Set<string>();
  const unstableIds = new Set<string>();

  const pocketById = new Map<string, PocketSpec>(bag.pockets.map((p) => [p.id, p]));
  const bagInterior = getBagInteriorBounds(bag);
  const { issues: pocketIssues, invalidPocketIds } = validatePocketGeometry(bag);

  const entries = placements.map((p) => ({
    placement: p,
    box: getBoxFromPlacement(p),
    item: itemsById.get(p.itemId),
    name: itemsById.get(p.itemId)?.name ?? p.itemId,
  }));
  entries.sort((a, b) => a.box.minX - b.box.minX);

  // Track bottom support area for each elevated item in its pocket
  const supportAreaById = new Map<string, number>();

  for (let i = 0; i < entries.length; i++) {
    const a = entries[i];
    for (let j = i + 1; j < entries.length; j++) {
      const b = entries[j];

      // Broad-phase prune with extra margin for liquid hazard distance check
      if (b.box.minX > a.box.maxX + LIQUID_HAZARD_DISTANCE_CM) break;

      const overlaps = placementsActuallyOverlap(
        a.box,
        b.box,
        a.item?.shape,
        b.item?.shape,
        a.placement.rotationDeg,
        b.placement.rotationDeg,
        EPS
      );

      if (overlaps) {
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
        continue;
      }

      if (a.placement.pocketId !== b.placement.pocketId) continue;

      // Support tracking & hard fragile stacking check
      const checkStack = (lower: typeof a, upper: typeof b) => {
        const sup = isRestingOn(upper.box, lower.box, 0.35);
        if (!sup.resting) return;
        supportAreaById.set(
          upper.placement.instanceId,
          (supportAreaById.get(upper.placement.instanceId) ?? 0) + sup.contactArea
        );
        if (
          lower.item?.fragile &&
          upper.item &&
          !upper.item.fragile &&
          upper.item.weightG >= FRAGILE_STACK_MAX_WEIGHT_G
        ) {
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
      checkStack(a, b);
      checkStack(b, a);

      // Liquid-near-electronics/camera separation warning
      const isLiquid = (it?: GearItem) => it?.category === 'liquids';
      const isSensitive = (it?: GearItem) =>
        it?.category === 'electronics' || it?.category === 'camera';
      const liquidPair =
        isLiquid(a.item) && isSensitive(b.item)
          ? { liquid: a, sensitive: b }
          : isLiquid(b.item) && isSensitive(a.item)
          ? { liquid: b, sensitive: a }
          : null;
      if (liquidPair) {
        const dist = boxGapDistance(liquidPair.liquid.box, liquidPair.sensitive.box);
        if (dist <= LIQUID_HAZARD_DISTANCE_CM) {
          const pocketName = pocketById.get(a.placement.pocketId)?.name ?? 'Pocket';
          hazardWarnings.push({
            id: `haz::${liquidPair.liquid.placement.instanceId}::${liquidPair.sensitive.placement.instanceId}`,
            liquidInstanceId: liquidPair.liquid.placement.instanceId,
            liquidItemName: liquidPair.liquid.name,
            sensitiveInstanceId: liquidPair.sensitive.placement.instanceId,
            sensitiveItemName: liquidPair.sensitive.name,
            pocketName,
            distanceCm: dist,
          });
        }
      }
    }
  }

  // Boundary checks & support stability ratio check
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
    } else if ((pocket.topTaperCm ?? 0) > 0) {
      const taperBounds = getPocketTaperedBoundsAtY(pocket, e.box.maxY);
      const tOv = getOverflowAxes(e.box, taperBounds, EPS);
      if (tOv.axes.length > 0) {
        boundaries.push({
          instanceId: e.placement.instanceId,
          itemName: e.name,
          pocketId: pocket.id,
          pocketName: `${pocket.name} opening`,
          scope: 'pocket_taper',
          axes: tOv.axes,
          maxOverflowCm: tOv.maxOverflowCm,
        });
        boundaryIds.add(e.placement.instanceId);
      }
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

    // Elevated items inside a pocket should have at least 45% bottom support
    const elevated = e.box.minY - pb.minY > 0.35;
    if (elevated) {
      const footArea = Math.max(0.1, e.placement.size.x * e.placement.size.z);
      const supported = supportAreaById.get(e.placement.instanceId) ?? 0;
      const ratio = Math.min(1, supported / footArea);
      if (ratio < MIN_SUPPORT_RATIO) {
        stabilityWarnings.push({
          id: `stab::${e.placement.instanceId}`,
          instanceId: e.placement.instanceId,
          itemName: e.name,
          pocketName: pocket.name,
          supportRatioPct: Math.round(ratio * 100),
        });
        unstableIds.add(e.placement.instanceId);
      }
    }
  }

  // Weight limit validation (empty bag mass + placed cargo)
  const cargoWeightG = Math.round(
    entries.reduce((sum, e) => sum + (e.item?.weightG ?? 0), 0)
  );
  const totalWeightG = Math.round(Math.max(0, bag.emptyWeightG) + cargoWeightG);
  let weightLimitViolation: WeightLimitViolation | null = null;

  if (Number.isFinite(bag.maxWeightG) && bag.maxWeightG > 0 && totalWeightG > bag.maxWeightG) {
    const overByG = Math.round(totalWeightG - bag.maxWeightG);
    weightLimitViolation = {
      kind: 'max_weight',
      severity: 'invalid',
      totalWeightG,
      cargoWeightG,
      limitG: bag.maxWeightG,
      overByG,
      message: `Total load (${(totalWeightG / 1000).toFixed(2)} kg) exceeds bag max rating (${(bag.maxWeightG / 1000).toFixed(2)} kg) by ${(overByG / 1000).toFixed(2)} kg.`,
    };
  } else if (
    typeof bag.preferredMaxWeightG === 'number' &&
    Number.isFinite(bag.preferredMaxWeightG) &&
    bag.preferredMaxWeightG > 0 &&
    totalWeightG > bag.preferredMaxWeightG
  ) {
    const overByG = Math.round(totalWeightG - bag.preferredMaxWeightG);
    weightLimitViolation = {
      kind: 'preferred_weight',
      severity: 'warning',
      totalWeightG,
      cargoWeightG,
      limitG: bag.preferredMaxWeightG,
      overByG,
      message: `Total load (${(totalWeightG / 1000).toFixed(2)} kg) exceeds preferred carry target (${(bag.preferredMaxWeightG / 1000).toFixed(2)} kg) by ${(overByG / 1000).toFixed(2)} kg.`,
    };
  }

  const totalIssues =
    pairs.length +
    boundaries.length +
    fragileViolations.length +
    pocketIssues.length +
    stabilityWarnings.length +
    hazardWarnings.length +
    (weightLimitViolation ? 1 : 0);

  let status: ValidationStatus = 'valid';
  if (
    pairs.length > 0 ||
    boundaries.length > 0 ||
    weightLimitViolation?.severity === 'invalid'
  ) {
    status = 'invalid';
  } else if (
    fragileViolations.length > 0 ||
    pocketIssues.length > 0 ||
    stabilityWarnings.length > 0 ||
    hazardWarnings.length > 0 ||
    weightLimitViolation?.severity === 'warning'
  ) {
    status = 'warning';
  }

  return {
    pairs,
    boundaries,
    pocketIssues,
    fragileViolations,
    stabilityWarnings,
    hazardWarnings,
    weightLimitViolation,
    collidingIds,
    boundaryIds,
    fragileViolationIds,
    unstableIds,
    invalidPocketIds,
    status,
    totalIssues,
  };
}

/**
 * Validates existing locked placements before they enter the solver obstacle map.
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
  // Authoritative manifest lookup: instanceId -> { item, copyIndex }
  const instanceMap = new Map(
    expandItemInstances(items).map((inst) => [inst.instanceId, inst])
  );
  const pocketById = new Map(bag.pockets.map((p) => [p.id, p]));
  const bagInterior = getBagInteriorBounds(bag);
  const seenInstanceIds = new Set<string>();

  const validLocked: PlacedItem[] = [];
  const conflicts: LockedConflict[] = [];
  const acceptedBoxes: Array<{ placement: PlacedItem; box: ReturnType<typeof getBoxFromPlacement> }> = [];

  for (const raw of existingPlacements) {
    if (!raw.locked) continue;

    if (seenInstanceIds.has(raw.instanceId)) {
      conflicts.push({
        instanceId: raw.instanceId,
        itemName: itemsById.get(raw.itemId)?.name ?? raw.instanceId,
        reason: 'duplicate_instance',
        message: `Duplicate locked entry for ${raw.instanceId} was ignored.`,
      });
      continue;
    }

    const expectedInst = instanceMap.get(raw.instanceId);
    if (!expectedInst) {
      conflicts.push({
        instanceId: raw.instanceId,
        itemName: itemsById.get(raw.itemId)?.name ?? raw.itemId,
        reason: 'missing_item',
        message: 'Locked item no longer exists in the gear list.',
      });
      continue;
    }

    if (
      raw.itemId !== expectedInst.item.id ||
      raw.copyIndex !== expectedInst.copyIndex
    ) {
      conflicts.push({
        instanceId: raw.instanceId,
        itemName: expectedInst.item.name,
        reason: 'identity_mismatch',
        message: `Locked placement ${raw.instanceId} referenced mismatched item metadata (${raw.itemId} copy ${raw.copyIndex}); lock was released.`,
      });
      continue;
    }

    seenInstanceIds.add(raw.instanceId);
    const item = expectedInst.item;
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
