import type {
  BagSpec,
  GearItem,
  ItemCategory,
  ItemShape,
  PackingResult,
  PackingStrategy,
  PlacedItem,
  PocketSpec,
  StrategyComparisonEntry,
  Vec3,
} from '../../types/packing';
import {
  EPS,
  FRAGILE_STACK_MAX_WEIGHT_G,
  boxGapDistance,
  expandItemInstances,
  fitsInBounds,
  getBagInteriorBounds,
  getBoxFromPlacement,
  getEffectiveSize,
  getPocketBounds,
  isRestingOn,
  placementsActuallyOverlap,
  round2,
  type AABB,
  type ItemInstance,
} from './geometry';
import { getOrientations } from './orientations';
import { isExternalPocket, validatePocketGeometry } from './pocketValidation';
import { detectCollisions, validateLockedPlacements } from './collision';
import { computeMetrics, getEmptyBagCenterOfMass } from './metrics';

const LIQUID_HAZARD_DISTANCE_CM = 1.5;

interface GlobalObstacle {
  box: AABB;
  pocketId: string;
  fragile: boolean;
  weightG: number;
  shape: ItemShape;
  category: ItemCategory;
  rotationDeg: Vec3;
}

interface Candidate {
  pocket: PocketSpec;
  box: AABB;
  position: Vec3;
  baseSize: Vec3;
  size: Vec3;
  rotationDeg: Vec3;
  score: number;
}

/**
 * Constraint-aware multi-pocket 3D Extreme-Point heuristic solver with:
 * - Pre-solve pocket geometry & bag interior envelope validation
 * - Strict locked-placement validation stage (explicit conflicts, zero silent stale reuse)
 * - Global shared spatial occupancy across ALL pockets (prevents cross-pocket overlaps)
 * - Hard fragile stacking constraint (heavy non-fragile items cannot rest on fragile items)
 * - Global Center-of-Gravity objective (bag empty mass + placed cargo + candidate)
 * - Multi-start deterministic orderings returning the strictly best valid result
 */
export function run3DBinPacking(
  bag: BagSpec,
  items: GearItem[],
  options: {
    strategy: PackingStrategy;
    applyCompression: boolean;
    existingPlacements?: PlacedItem[];
  }
): PackingResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const { strategy, applyCompression, existingPlacements = [] } = options;

  const itemsById = new Map(items.map((it) => [it.id, it]));
  const allInstances = expandItemInstances(items);

  // 1. Pre-validate pocket geometry
  const { issues: pocketIssues } = validatePocketGeometry(bag);

  // 2. Validate existing locked placements before inserting any into obstacles
  const { validLocked, conflicts: lockedConflicts } = validateLockedPlacements(
    existingPlacements,
    bag,
    items,
    applyCompression
  );
  const lockedIds = new Set(validLocked.map((p) => p.instanceId));
  const toPackBase = allInstances.filter((inst) => !lockedIds.has(inst.instanceId));

  // 3. Deterministic multi-start heuristic orderings
  const orderings: Array<'strategy' | 'volume_desc' | 'heavy_flat_first' | 'base_area_desc'> = [
    'strategy',
    'volume_desc',
    'heavy_flat_first',
    'base_area_desc',
  ];

  let bestRun: {
    placements: PlacedItem[];
    unpackedInstanceIds: string[];
    collisions: ReturnType<typeof detectCollisions>;
    metrics: ReturnType<typeof computeMetrics>;
    rankScore: number;
  } | null = null;

  for (const ordering of orderings) {
    const attempt = runSingleHeuristicPass(
      bag,
      items,
      itemsById,
      toPackBase,
      validLocked,
      strategy,
      applyCompression,
      ordering
    );

    const collisions = detectCollisions(attempt.placements, bag, itemsById);
    const metrics = computeMetrics(
      bag,
      items,
      attempt.placements,
      attempt.unpackedInstanceIds,
      0,
      collisions.status
    );

    // Strictly prefer more packed items, then zero hard errors, fewer warnings, then strategy metric
    const hardPenalty =
      collisions.pairs.length * 10000 +
      collisions.boundaries.length * 5000 +
      collisions.fragileViolations.length * 2000 +
      collisions.hazardWarnings.length * 250 +
      collisions.stabilityWarnings.length * 150;
    const objectiveBonus =
      strategy === 'weight'
        ? metrics.balanceScorePct * 2 + metrics.utilizationPct * 0.5
        : metrics.utilizationPct * 1.5 + metrics.balanceScorePct * 0.5;
    const rankScore = attempt.placements.length * 1000 - hardPenalty + objectiveBonus;

    if (!bestRun || rankScore > bestRun.rankScore) {
      bestRun = {
        placements: attempt.placements,
        unpackedInstanceIds: attempt.unpackedInstanceIds,
        collisions,
        metrics,
        rankScore,
      };
    }
  }

  const chosen = bestRun!;
  const runtimeMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  const finalMetrics = {
    ...chosen.metrics,
    runtimeMs: round2(runtimeMs),
    validationStatus: chosen.collisions.status,
  };

  return {
    placements: chosen.placements,
    unpackedInstanceIds: chosen.unpackedInstanceIds,
    lockedConflicts,
    pocketIssues,
    metrics: finalMetrics,
    collisions: chosen.collisions,
    validationStatus: chosen.collisions.status,
  };
}

function runSingleHeuristicPass(
  bag: BagSpec,
  _allItems: GearItem[],
  itemsById: Map<string, GearItem>,
  toPackBase: ItemInstance[],
  validLocked: PlacedItem[],
  strategy: PackingStrategy,
  applyCompression: boolean,
  ordering: 'strategy' | 'volume_desc' | 'heavy_flat_first' | 'base_area_desc'
): {
  placements: PlacedItem[];
  unpackedInstanceIds: string[];
} {
  const bagInterior = getBagInteriorBounds(bag);
  const bagCom = getEmptyBagCenterOfMass(bag);
  const bagMass = Math.max(0, bag.emptyWeightG);

  // Track running global center-of-mass numerator for fast O(1) Global CoG scoring
  let globalMass = bagMass;
  let globalWX = bagCom.x * bagMass;
  let globalWY = bagCom.y * bagMass;
  let globalWZ = bagCom.z * bagMass;

  // Shared GLOBAL spatial obstacle registry across ALL pockets
  const globalObstacles: GlobalObstacle[] = [];
  const placements: PlacedItem[] = validLocked.map((p) => ({ ...p }));

  // Per-pocket extreme points initialized from pocket bottom-back-left corner
  const pocketBoundsMap = new Map<string, AABB>();
  const pocketExtremePoints = new Map<string, Vec3[]>();
  for (const pocket of bag.pockets) {
    const b = getPocketBounds(pocket);
    pocketBoundsMap.set(pocket.id, b);
    pocketExtremePoints.set(pocket.id, [{ x: b.minX, y: b.minY, z: b.minZ }]);
  }

  for (const lp of placements) {
    const item = itemsById.get(lp.itemId);
    const w = item?.weightG ?? 0;
    const box = getBoxFromPlacement(lp);
    globalObstacles.push({
      box,
      pocketId: lp.pocketId,
      fragile: Boolean(item?.fragile),
      weightG: w,
      shape: item?.shape ?? 'box',
      category: item?.category ?? 'gear',
      rotationDeg: lp.rotationDeg,
    });
    globalMass += w;
    globalWX += lp.position.x * w;
    globalWY += lp.position.y * w;
    globalWZ += lp.position.z * w;

    const pb = pocketBoundsMap.get(lp.pocketId);
    const epsList = pocketExtremePoints.get(lp.pocketId);
    if (pb && epsList) {
      addExtremePoints(epsList, box, pb);
    }
  }

  // Sort items according to pass ordering
  const toPack = [...toPackBase].sort((a, b) => {
    const sA = getEffectiveSize(a.item, applyCompression);
    const sB = getEffectiveSize(b.item, applyCompression);
    const vA = sA.x * sA.y * sA.z;
    const vB = sB.x * sB.y * sB.z;

    if (ordering === 'volume_desc') {
      if (a.item.fragile !== b.item.fragile) return a.item.fragile ? 1 : -1;
      return vB - vA;
    }

    if (ordering === 'heavy_flat_first') {
      const fA = a.item.shape === 'flat' ? 1 : 0;
      const fB = b.item.shape === 'flat' ? 1 : 0;
      if (fA !== fB) return fB - fA;
      if (a.item.fragile !== b.item.fragile) return a.item.fragile ? 1 : -1;
      return b.item.weightG - a.item.weightG || vB - vA;
    }

    if (ordering === 'base_area_desc') {
      const aDeep = a.item.preferredPocketId === 'main' ? 0 : 1;
      const bDeep = b.item.preferredPocketId === 'main' ? 0 : 1;
      if (aDeep !== bDeep) return aDeep - bDeep;
      if (a.item.fragile !== b.item.fragile) return a.item.fragile ? 1 : -1;
      return sB.x * sB.z - sA.x * sA.z || vB - vA;
    }

    // Strategy-primary ordering
    if (strategy === 'weight') {
      if (a.item.fragile !== b.item.fragile) return a.item.fragile ? 1 : -1;
      const wDiff = b.item.weightG - a.item.weightG;
      if (Math.abs(wDiff) > 50) return wDiff;
      return vB - vA;
    }
    if (strategy === 'access') {
      const aDeep = a.item.preferredPocketId === 'main' ? 0 : 1;
      const bDeep = b.item.preferredPocketId === 'main' ? 0 : 1;
      if (aDeep !== bDeep) return aDeep - bDeep;
      if (a.item.fragile !== b.item.fragile) return a.item.fragile ? 1 : -1;
      return vB - vA;
    }
    // Volume heuristic
    const flatA = a.item.shape === 'flat' ? 1 : 0;
    const flatB = b.item.shape === 'flat' ? 1 : 0;
    if (flatA !== flatB) return flatB - flatA;
    if (a.item.fragile !== b.item.fragile) return a.item.fragile ? 1 : -1;
    return vB - vA;
  });

  const unpackedInstanceIds: string[] = [];

  for (const inst of toPack) {
    const item = inst.item;
    const effBaseSize = getEffectiveSize(item, applyCompression);
    const orientations = getOrientations(effBaseSize, item.allowRotation, item.keepUpright);
    const orderedPockets = getCandidatePockets(bag.pockets, item, strategy);

    const bestHolder: { value: Candidate | null } = { value: null };

    for (let pRank = 0; pRank < orderedPockets.length; pRank++) {
      const pocket = orderedPockets[pRank];
      const pb = pocketBoundsMap.get(pocket.id)!;
      const epsList = pocketExtremePoints.get(pocket.id)!;
      const external = isExternalPocket(pocket);

      for (const orient of orientations) {
        const s = orient.size;
        if (
          s.x > pocket.width + EPS ||
          s.y > pocket.height + EPS ||
          s.z > pocket.depth + EPS
        ) {
          continue;
        }

        for (const ep of epsList) {
          const box: AABB = {
            minX: ep.x,
            maxX: ep.x + s.x,
            minY: ep.y,
            maxY: ep.y + s.y,
            minZ: ep.z,
            maxZ: ep.z + s.z,
          };

          // Containment in pocket AND bag interior envelope (for non-external pockets)
          if (!fitsInBounds(box, pb, EPS)) continue;
          if (!external && !fitsInBounds(box, bagInterior, EPS + 0.15)) continue;

          // GLOBAL shape-aware collision check across ALL pockets + HARD fragile stacking + liquid separation
          let blocked = false;
          let contactArea = 0;
          let bottomSupportArea = 0;
          let hazardPenalty = 0;

          const itemIsLiquid = item.category === 'liquids';
          const itemIsSensitive = item.category === 'electronics' || item.category === 'camera';

          for (let k = 0; k < globalObstacles.length; k++) {
            const obs = globalObstacles[k];
            if (
              placementsActuallyOverlap(
                box,
                obs.box,
                item.shape,
                obs.shape,
                orient.rotationDeg,
                obs.rotationDeg,
                EPS
              )
            ) {
              blocked = true;
              break;
            }

            if (obs.pocketId === pocket.id) {
              // Hard fragile constraint: never stack heavy non-fragile items on fragile items
              const sup = isRestingOn(box, obs.box, 0.35);
              if (sup.resting) {
                if (
                  obs.fragile &&
                  !item.fragile &&
                  item.weightG >= FRAGILE_STACK_MAX_WEIGHT_G
                ) {
                  blocked = true;
                  break;
                }
                contactArea += sup.contactArea;
                bottomSupportArea += sup.contactArea;
              }

              // Soft separation preference: keep liquids away from electronics/camera
              const obsIsLiquid = obs.category === 'liquids';
              const obsIsSensitive = obs.category === 'electronics' || obs.category === 'camera';
              if ((itemIsLiquid && obsIsSensitive) || (itemIsSensitive && obsIsLiquid)) {
                if (boxGapDistance(box, obs.box) <= LIQUID_HAZARD_DISTANCE_CM) {
                  hazardPenalty += 650;
                }
              }

              // Side / back contact bonus for tight packing
              if (
                Math.abs(box.minX - obs.box.maxX) < 0.2 ||
                Math.abs(box.maxX - obs.box.minX) < 0.2
              ) {
                const oy = Math.min(box.maxY, obs.box.maxY) - Math.max(box.minY, obs.box.minY);
                const oz = Math.min(box.maxZ, obs.box.maxZ) - Math.max(box.minZ, obs.box.minZ);
                if (oy > EPS && oz > EPS) contactArea += oy * oz * 0.45;
              }
              if (
                Math.abs(box.minZ - obs.box.maxZ) < 0.2 ||
                Math.abs(box.maxZ - obs.box.minZ) < 0.2
              ) {
                const ox = Math.min(box.maxX, obs.box.maxX) - Math.max(box.minX, obs.box.minX);
                const oy = Math.min(box.maxY, obs.box.maxY) - Math.max(box.minY, obs.box.minY);
                if (ox > EPS && oy > EPS) contactArea += ox * oy * 0.45;
              }
            }
          }

          if (blocked) continue;

          // Score valid candidate (lower is better)
          const centerX = (box.minX + box.maxX) / 2;
          const centerY = (box.minY + box.maxY) / 2;
          const centerZ = (box.minZ + box.maxZ) / 2;
          const relY = (box.minY - pb.minY) / Math.max(1, pocket.height);
          const relZ = (box.minZ - pb.minZ) / Math.max(1, pocket.depth);
          const relX = Math.abs(centerX - pocket.offsetX) / Math.max(1, pocket.width / 2);

          if (Math.abs(box.minY - pb.minY) < 0.2) contactArea += s.x * s.z * 0.9;
          if (Math.abs(box.minZ - pb.minZ) < 0.2) contactArea += s.x * s.y * 0.55;
          if (Math.abs(box.minX - pb.minX) < 0.2 || Math.abs(box.maxX - pb.maxX) < 0.2) {
            contactArea += s.y * s.z * 0.35;
          }

          const isElevated = box.minY - pb.minY > 0.35;
          const footprintArea = Math.max(0.1, s.x * s.z);
          const supportRatio = isElevated ? Math.min(1, bottomSupportArea / footprintArea) : 1;
          const stabilityPenalty = isElevated && supportRatio < 0.45 ? 420 : 0;

          let score = pRank * 1000 + hazardPenalty + stabilityPenalty;

          if (strategy === 'weight') {
            // TRUE GLOBAL CoG objective including empty bag mass + placed items + candidate
            const nextMass = globalMass + item.weightG;
            const nextCogX = (globalWX + centerX * item.weightG) / Math.max(1, nextMass);
            const nextCogY = (globalWY + centerY * item.weightG) / Math.max(1, nextMass);
            const nextCogZ = (globalWZ + centerZ * item.weightG) / Math.max(1, nextMass);

            const normX = Math.abs(nextCogX / Math.max(1, bag.width / 2));
            const normZ = Math.abs(nextCogZ / Math.max(1, bag.depth / 2) + 0.18);
            const normY = Math.max(0, nextCogY / Math.max(1, bag.height) - 0.35);

            score += normX * 260 + normZ * 180 + normY * 290 + relY * 45 - contactArea * 0.06;
            if (item.fragile) score += (1 - relY) * 140;
          } else if (strategy === 'access') {
            const wantFront = item.category === 'documents' || item.category === 'accessories';
            score +=
              relY * (wantFront ? 10 : 120) +
              (wantFront ? (1 - relZ) * 110 : relZ * 50) +
              relX * 25 -
              contactArea * 0.09;
          } else {
            // Volume heuristic: pack tightly lowest, back-to-front with maximum face contact
            score += relY * 140 + relZ * 55 + relX * 22 - contactArea * 0.14;
            if (ordering === 'strategy') {
              score += (s.y / Math.max(1, Math.max(s.x, s.y, s.z))) * 18;
            }
          }

          if (!bestHolder.value || score < bestHolder.value.score) {
            bestHolder.value = {
              pocket,
              box,
              position: { x: round2(centerX), y: round2(centerY), z: round2(centerZ) },
              baseSize: { ...effBaseSize },
              size: { x: round2(s.x), y: round2(s.y), z: round2(s.z) },
              rotationDeg: orient.rotationDeg,
              score,
            };
          }
        }
      }

      if (bestHolder.value && item.preferredPocketId === pocket.id) {
        break;
      }
      if (bestHolder.value && pRank === 0 && bestHolder.value.score < 220) {
        break;
      }
    }

    const best = bestHolder.value;
    if (best) {
      globalObstacles.push({
        box: best.box,
        pocketId: best.pocket.id,
        fragile: item.fragile,
        weightG: item.weightG,
        shape: item.shape,
        category: item.category,
        rotationDeg: best.rotationDeg,
      });
      globalMass += item.weightG;
      globalWX += best.position.x * item.weightG;
      globalWY += best.position.y * item.weightG;
      globalWZ += best.position.z * item.weightG;

      const pb = pocketBoundsMap.get(best.pocket.id)!;
      const epsList = pocketExtremePoints.get(best.pocket.id)!;
      addExtremePoints(epsList, best.box, pb);

      placements.push({
        instanceId: inst.instanceId,
        itemId: item.id,
        copyIndex: inst.copyIndex,
        pocketId: best.pocket.id,
        position: best.position,
        baseSize: best.baseSize,
        size: best.size,
        rotationDeg: best.rotationDeg,
        packOrder: 0,
        locked: false,
        compressed:
          applyCompression && !item.fragile && item.compressible && item.compressionRatio > 0,
      });
    } else {
      unpackedInstanceIds.push(inst.instanceId);
    }
  }

  // Secondary local relocation pass: attempt to fit any remaining unpacked items
  // by exhaustively scanning all pockets and orientations without early-break shortcuts
  const finalUnpacked = refineByRelocation(
    bag,
    toPack,
    unpackedInstanceIds,
    globalObstacles,
    pocketBoundsMap,
    pocketExtremePoints,
    bagInterior,
    applyCompression,
    placements
  );

  // Assign logical deep-to-front packing step sequence
  const pocketMap = new Map(bag.pockets.map((p) => [p.id, p]));
  placements.sort((a, b) => {
    const pA = pocketMap.get(a.pocketId);
    const pB = pocketMap.get(b.pocketId);
    const prioA = pA ? pA.accessPriority : 3;
    const prioB = pB ? pB.accessPriority : 3;
    if (prioA !== prioB) return prioB - prioA;
    const yDiff = a.position.y - a.size.y / 2 - (b.position.y - b.size.y / 2);
    if (Math.abs(yDiff) > 2) return yDiff;
    return a.position.z - b.position.z;
  });
  placements.forEach((p, idx) => {
    p.packOrder = idx + 1;
  });

  return { placements, unpackedInstanceIds: finalUnpacked };
}

/**
 * Exhaustive relocation pass for remaining unpacked instances: scans every pocket
 * and orientation against current global obstacles (with extra fallback floor anchors)
 * to recover tight spaces missed by greedy single-pass early breaks.
 */
function refineByRelocation(
  bag: BagSpec,
  allInstances: ItemInstance[],
  unpackedIds: string[],
  globalObstacles: GlobalObstacle[],
  pocketBoundsMap: Map<string, AABB>,
  pocketExtremePoints: Map<string, Vec3[]>,
  bagInterior: AABB,
  applyCompression: boolean,
  placements: PlacedItem[]
): string[] {
  if (unpackedIds.length === 0) return unpackedIds;

  const instanceMap = new Map(allInstances.map((i) => [i.instanceId, i]));
  const stillUnpacked: string[] = [];

  for (const id of unpackedIds) {
    const inst = instanceMap.get(id);
    if (!inst) {
      stillUnpacked.push(id);
      continue;
    }

    const item = inst.item;
    const effBaseSize = getEffectiveSize(item, applyCompression);
    const orientations = getOrientations(effBaseSize, item.allowRotation, item.keepUpright);
    const bestHolder: { value: Candidate | null } = { value: null };

    for (const pocket of bag.pockets) {
      const pb = pocketBoundsMap.get(pocket.id)!;
      const baseEps = pocketExtremePoints.get(pocket.id)!;
      const external = isExternalPocket(pocket);

      // Include a couple of fallback anchor points along the pocket floor
      const scanPoints: Vec3[] = [
        ...baseEps,
        { x: round2(pb.minX), y: round2(pb.minY), z: round2(pb.minZ) },
        { x: round2(pb.minX + pocket.width * 0.25), y: round2(pb.minY), z: round2(pb.minZ) },
        { x: round2(pb.minX + pocket.width * 0.5), y: round2(pb.minY), z: round2(pb.minZ) },
      ];

      for (const orient of orientations) {
        const s = orient.size;
        if (
          s.x > pocket.width + EPS ||
          s.y > pocket.height + EPS ||
          s.z > pocket.depth + EPS
        ) {
          continue;
        }

        for (const ep of scanPoints) {
          const box: AABB = {
            minX: ep.x,
            maxX: ep.x + s.x,
            minY: ep.y,
            maxY: ep.y + s.y,
            minZ: ep.z,
            maxZ: ep.z + s.z,
          };

          if (!fitsInBounds(box, pb, EPS)) continue;
          if (!external && !fitsInBounds(box, bagInterior, EPS + 0.15)) continue;

          let blocked = false;
          let hazardPenalty = 0;
          const itemIsLiquid = item.category === 'liquids';
          const itemIsSensitive = item.category === 'electronics' || item.category === 'camera';

          for (let k = 0; k < globalObstacles.length; k++) {
            const obs = globalObstacles[k];
            if (
              placementsActuallyOverlap(
                box,
                obs.box,
                item.shape,
                obs.shape,
                orient.rotationDeg,
                obs.rotationDeg,
                EPS
              )
            ) {
              blocked = true;
              break;
            }
            if (obs.pocketId === pocket.id) {
              const sup = isRestingOn(box, obs.box, 0.35);
              if (
                sup.resting &&
                obs.fragile &&
                !item.fragile &&
                item.weightG >= FRAGILE_STACK_MAX_WEIGHT_G
              ) {
                blocked = true;
                break;
              }
              const obsIsLiquid = obs.category === 'liquids';
              const obsIsSensitive = obs.category === 'electronics' || obs.category === 'camera';
              if ((itemIsLiquid && obsIsSensitive) || (itemIsSensitive && obsIsLiquid)) {
                if (boxGapDistance(box, obs.box) <= LIQUID_HAZARD_DISTANCE_CM) {
                  hazardPenalty += 650;
                }
              }
            }
          }

          if (blocked) continue;

          const centerX = (box.minX + box.maxX) / 2;
          const centerY = (box.minY + box.maxY) / 2;
          const centerZ = (box.minZ + box.maxZ) / 2;
          const relY = (box.minY - pb.minY) / Math.max(1, pocket.height);
          const preferredPenalty =
            item.preferredPocketId !== 'auto' && item.preferredPocketId !== pocket.id ? 200 : 0;
          const score = relY * 100 + preferredPenalty + hazardPenalty;

          if (!bestHolder.value || score < bestHolder.value.score) {
            bestHolder.value = {
              pocket,
              box,
              position: { x: round2(centerX), y: round2(centerY), z: round2(centerZ) },
              baseSize: { ...effBaseSize },
              size: { x: round2(s.x), y: round2(s.y), z: round2(s.z) },
              rotationDeg: orient.rotationDeg,
              score,
            };
          }
        }
      }
    }

    const found = bestHolder.value;
    if (found) {
      globalObstacles.push({
        box: found.box,
        pocketId: found.pocket.id,
        fragile: item.fragile,
        weightG: item.weightG,
        shape: item.shape,
        category: item.category,
        rotationDeg: found.rotationDeg,
      });
      const pb = pocketBoundsMap.get(found.pocket.id)!;
      const epsList = pocketExtremePoints.get(found.pocket.id)!;
      addExtremePoints(epsList, found.box, pb);
      placements.push({
        instanceId: inst.instanceId,
        itemId: item.id,
        copyIndex: inst.copyIndex,
        pocketId: found.pocket.id,
        position: found.position,
        baseSize: found.baseSize,
        size: found.size,
        rotationDeg: found.rotationDeg,
        packOrder: 0,
        locked: false,
        compressed:
          applyCompression && !item.fragile && item.compressible && item.compressionRatio > 0,
      });
    } else {
      stillUnpacked.push(id);
    }
  }

  return stillUnpacked;
}

const STRATEGY_LABELS: Record<PackingStrategy, string> = {
  volume: 'Volume Heuristic',
  weight: 'Weight Balanced',
  access: 'Quick Access',
};

/**
 * Runs all three packing strategies deterministically so users can compare
 * packed count, volume utilization, balance score, runtime, and validation status side-by-side.
 */
export function compareStrategies(
  bag: BagSpec,
  items: GearItem[],
  options: { applyCompression: boolean; existingPlacements?: PlacedItem[] }
): StrategyComparisonEntry[] {
  const strategies: PackingStrategy[] = ['volume', 'weight', 'access'];
  return strategies.map((strategy) => {
    const res = run3DBinPacking(bag, items, {
      strategy,
      applyCompression: options.applyCompression,
      existingPlacements: options.existingPlacements,
    });
    return {
      strategy,
      label: STRATEGY_LABELS[strategy],
      packedCount: res.metrics.packedItemsCount,
      totalCount: res.metrics.totalItemsCount,
      utilizationPct: res.metrics.utilizationPct,
      balanceScorePct: res.metrics.balanceScorePct,
      runtimeMs: res.metrics.runtimeMs,
      validationStatus: res.validationStatus,
      issueCount: res.collisions.totalIssues,
    };
  });
}

function getCandidatePockets(
  pockets: PocketSpec[],
  item: GearItem,
  strategy: PackingStrategy
): PocketSpec[] {
  return [...pockets].sort((a, b) => {
    if (item.preferredPocketId !== 'auto') {
      if (a.id === item.preferredPocketId) return -1;
      if (b.id === item.preferredPocketId) return 1;
    }
    return pocketAffinity(b, item, strategy) - pocketAffinity(a, item, strategy);
  });
}

function pocketAffinity(pocket: PocketSpec, item: GearItem, strategy: PackingStrategy): number {
  let score = Math.log10(Math.max(10, pocket.width * pocket.height * pocket.depth)) * 4;
  if (item.shape === 'flat' && (item.category === 'electronics' || item.category === 'documents')) {
    if (pocket.type === 'laptop') score += 50;
    if (pocket.type === 'front') score += 20;
  }
  if (item.shape === 'cylinder' && item.category === 'liquids' && pocket.type === 'side') {
    score += 60;
  }
  if (item.category === 'footwear' && pocket.type === 'shoe') {
    score += 70;
  }
  if (item.category === 'apparel' && pocket.type === 'main') {
    score += 35;
  }
  if (
    (item.category === 'documents' || item.category === 'accessories') &&
    (pocket.type === 'top' || pocket.type === 'front')
  ) {
    score += strategy === 'access' ? 55 : 28;
  }
  if (item.category === 'liquids' && pocket.type === 'laptop') {
    score -= 35;
  }
  if (item.fragile && pocket.type === 'top') {
    score += 18;
  }
  return score;
}

function addExtremePoints(eps: Vec3[], box: AABB, bounds: AABB): void {
  const candidates: Vec3[] = [
    { x: box.maxX, y: box.minY, z: box.minZ },
    { x: box.minX, y: box.maxY, z: box.minZ },
    { x: box.minX, y: box.minY, z: box.maxZ },
    { x: box.maxX, y: box.minY, z: box.maxZ },
    { x: box.minX, y: box.maxY, z: box.maxZ },
    { x: bounds.minX, y: box.maxY, z: bounds.minZ },
    { x: box.minX, y: box.maxY, z: bounds.minZ },
    { x: box.maxX, y: bounds.minY, z: bounds.minZ },
    { x: bounds.minX, y: bounds.minY, z: box.maxZ },
    { x: box.minX, y: bounds.minY, z: box.maxZ },
  ];

  for (const c of candidates) {
    if (
      c.x >= bounds.minX - EPS &&
      c.x < bounds.maxX - 0.5 &&
      c.y >= bounds.minY - EPS &&
      c.y < bounds.maxY - 0.5 &&
      c.z >= bounds.minZ - EPS &&
      c.z < bounds.maxZ - 0.5
    ) {
      const duplicate = eps.some(
        (e) =>
          Math.abs(e.x - c.x) < 0.25 &&
          Math.abs(e.y - c.y) < 0.25 &&
          Math.abs(e.z - c.z) < 0.25
      );
      if (!duplicate) {
        eps.push({ x: round2(c.x), y: round2(c.y), z: round2(c.z) });
      }
    }
  }

  if (eps.length > 140) {
    eps.sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x);
    eps.length = 140;
  }
}

export function findNearestPocketId(position: Vec3, bag: BagSpec): string {
  let bestId = bag.pockets[0]?.id ?? 'main';
  let bestDist = Infinity;

  for (const p of bag.pockets) {
    const b = getPocketBounds(p);
    if (
      position.x >= b.minX &&
      position.x <= b.maxX &&
      position.y >= b.minY &&
      position.y <= b.maxY &&
      position.z >= b.minZ &&
      position.z <= b.maxZ
    ) {
      return p.id;
    }
    const dist = Math.hypot(
      position.x - p.offsetX,
      position.y - (p.offsetY + p.height / 2),
      position.z - p.offsetZ
    );
    if (dist < bestDist) {
      bestDist = dist;
      bestId = p.id;
    }
  }
  return bestId;
}
