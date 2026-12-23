import type {
  BagSpec,
  BoundaryViolation,
  CollisionPair,
  CollisionReport,
  GearItem,
  PackingMetrics,
  PackingResult,
  PackingStrategy,
  PlacedItem,
  PocketMetric,
  PocketSpec,
  Vec3,
} from '../types/packing';

const EPS = 0.08; // 0.8 mm tolerance to avoid floating-point false collisions

export interface ItemInstance {
  instanceId: string;
  item: GearItem;
  copyIndex: number;
}

export interface PocketBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export function getPocketBounds(pocket: PocketSpec): PocketBounds {
  const halfW = pocket.width / 2;
  const halfD = pocket.depth / 2;
  return {
    minX: pocket.offsetX - halfW,
    maxX: pocket.offsetX + halfW,
    minY: pocket.offsetY,
    maxY: pocket.offsetY + pocket.height,
    minZ: pocket.offsetZ - halfD,
    maxZ: pocket.offsetZ + halfD,
  };
}

export function expandItemInstances(items: GearItem[]): ItemInstance[] {
  const instances: ItemInstance[] = [];
  for (const item of items) {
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

export function getEffectiveSize(item: GearItem, applyCompression: boolean): Vec3 {
  if (!applyCompression || !item.compressible || item.compressionRatio <= 0) {
    return { x: item.width, y: item.height, z: item.depth };
  }
  const factor = Math.max(0.65, 1 - item.compressionRatio);
  // Compress predominantly along the softest/smallest packing axis and gently on secondary
  return {
    x: round2(item.width * (1 - item.compressionRatio * 0.3)),
    y: round2(item.height * (1 - item.compressionRatio * 0.3)),
    z: round2(item.depth * factor),
  };
}

export function getOrientations(
  size: Vec3,
  allowRotation: boolean,
  keepUpright: boolean
): Array<{ size: Vec3; rotationDeg: Vec3 }> {
  const candidates: Array<{ size: Vec3; rotationDeg: Vec3 }> = [
    { size: { x: size.x, y: size.y, z: size.z }, rotationDeg: { x: 0, y: 0, z: 0 } },
  ];

  if (keepUpright) {
    if (allowRotation && Math.abs(size.x - size.z) > 0.1) {
      candidates.push({
        size: { x: size.z, y: size.y, z: size.x },
        rotationDeg: { x: 0, y: 90, z: 0 },
      });
    }
    return candidates;
  }

  if (!allowRotation) {
    return candidates;
  }

  const all: Array<{ size: Vec3; rotationDeg: Vec3 }> = [
    { size: { x: size.x, y: size.y, z: size.z }, rotationDeg: { x: 0, y: 0, z: 0 } },
    { size: { x: size.z, y: size.y, z: size.x }, rotationDeg: { x: 0, y: 90, z: 0 } },
    { size: { x: size.x, y: size.z, z: size.y }, rotationDeg: { x: 90, y: 0, z: 0 } },
    { size: { x: size.y, y: size.z, z: size.x }, rotationDeg: { x: 90, y: 90, z: 0 } },
    { size: { x: size.y, y: size.x, z: size.z }, rotationDeg: { x: 0, y: 0, z: 90 } },
    { size: { x: size.z, y: size.x, z: size.y }, rotationDeg: { x: 0, y: 90, z: 90 } },
  ];

  // Deduplicate identical bounding box sizes
  const seen = new Set<string>();
  const unique: Array<{ size: Vec3; rotationDeg: Vec3 }> = [];
  for (const o of all) {
    const key = `${round2(o.size.x)}_${round2(o.size.y)}_${round2(o.size.z)}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(o);
    }
  }
  return unique;
}

function getBoxFromPlacement(p: PlacedItem): PocketBounds {
  return {
    minX: p.position.x - p.size.x / 2,
    maxX: p.position.x + p.size.x / 2,
    minY: p.position.y - p.size.y / 2,
    maxY: p.position.y + p.size.y / 2,
    minZ: p.position.z - p.size.z / 2,
    maxZ: p.position.z + p.size.z / 2,
  };
}

function boxesOverlap(a: PocketBounds, b: PocketBounds, tol = EPS): boolean {
  return (
    a.minX < b.maxX - tol &&
    a.maxX > b.minX + tol &&
    a.minY < b.maxY - tol &&
    a.maxY > b.minY + tol &&
    a.minZ < b.maxZ - tol &&
    a.maxZ > b.minZ + tol
  );
}

function fitsInBounds(box: PocketBounds, outer: PocketBounds, tol = EPS): boolean {
  return (
    box.minX >= outer.minX - tol &&
    box.maxX <= outer.maxX + tol &&
    box.minY >= outer.minY - tol &&
    box.maxY <= outer.maxY + tol &&
    box.minZ >= outer.minZ - tol &&
    box.maxZ <= outer.maxZ + tol
  );
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function detectCollisions(
  placements: PlacedItem[],
  bag: BagSpec,
  itemsById: Map<string, GearItem>
): CollisionReport {
  const pairs: CollisionPair[] = [];
  const boundaries: BoundaryViolation[] = [];
  const collidingIds = new Set<string>();
  const boundaryIds = new Set<string>();
  const pocketById = new Map<string, PocketSpec>(bag.pockets.map((p) => [p.id, p]));

  const boxes = placements.map((p) => getBoxFromPlacement(p));

  for (let i = 0; i < placements.length; i++) {
    const pA = placements[i];
    const bA = boxes[i];
    const nameA = itemsById.get(pA.itemId)?.name ?? pA.itemId;

    // Pairwise item-to-item AABB checks
    for (let j = i + 1; j < placements.length; j++) {
      const pB = placements[j];
      const bB = boxes[j];
      if (!boxesOverlap(bA, bB, EPS)) continue;

      const ox = Math.min(bA.maxX, bB.maxX) - Math.max(bA.minX, bB.minX);
      const oy = Math.min(bA.maxY, bB.maxY) - Math.max(bA.minY, bB.minY);
      const oz = Math.min(bA.maxZ, bB.maxZ) - Math.max(bA.minZ, bB.minZ);
      if (ox > EPS && oy > EPS && oz > EPS) {
        const nameB = itemsById.get(pB.itemId)?.name ?? pB.itemId;
        pairs.push({
          id: `${pA.instanceId}::${pB.instanceId}`,
          aId: pA.instanceId,
          bId: pB.instanceId,
          aName: nameA,
          bName: nameB,
          overlapX: round2(ox),
          overlapY: round2(oy),
          overlapZ: round2(oz),
          overlapVolumeCm3: round2(ox * oy * oz),
        });
        collidingIds.add(pA.instanceId);
        collidingIds.add(pB.instanceId);
      }
    }

    // Pocket boundary containment check
    const pocket = pocketById.get(pA.pocketId) ?? bag.pockets[0];
    if (pocket) {
      const pb = getPocketBounds(pocket);
      const axes: BoundaryViolation['axes'] = [];
      let maxOverflow = 0;
      const check = (delta: number, axis: BoundaryViolation['axes'][number]) => {
        if (delta > EPS) {
          axes.push(axis);
          if (delta > maxOverflow) maxOverflow = delta;
        }
      };
      check(pb.minX - bA.minX, 'left');
      check(bA.maxX - pb.maxX, 'right');
      check(pb.minY - bA.minY, 'bottom');
      check(bA.maxY - pb.maxY, 'top');
      check(pb.minZ - bA.minZ, 'back');
      check(bA.maxZ - pb.maxZ, 'front');

      if (axes.length > 0) {
        boundaries.push({
          instanceId: pA.instanceId,
          itemName: nameA,
          pocketId: pocket.id,
          pocketName: pocket.name,
          axes,
          maxOverflowCm: round2(maxOverflow),
        });
        boundaryIds.add(pA.instanceId);
      }
    }
  }

  return {
    pairs,
    boundaries,
    collidingIds,
    boundaryIds,
    totalIssues: pairs.length + boundaries.length,
  };
}

export function computeMetrics(
  bag: BagSpec,
  items: GearItem[],
  placements: PlacedItem[],
  unpackedInstanceIds: string[],
  runtimeMs = 0
): PackingMetrics {
  const itemsById = new Map(items.map((it) => [it.id, it]));
  const totalInstances = expandItemInstances(items).length;

  let totalCapacityCm3 = 0;
  for (const p of bag.pockets) {
    totalCapacityCm3 += p.width * p.height * p.depth;
  }

  let packedVolumeCm3 = 0;
  let cargoWeightG = 0;
  let weightedX = 0;
  let weightedY = 0;
  let weightedZ = 0;

  const perPocket = new Map<string, { vol: number; weight: number; count: number }>();
  for (const pocket of bag.pockets) {
    perPocket.set(pocket.id, { vol: 0, weight: 0, count: 0 });
  }

  for (const pl of placements) {
    const item = itemsById.get(pl.itemId);
    const w = item ? item.weightG : 0;
    const shapeFactor =
      item?.shape === 'cylinder' ? 0.785 : item?.shape === 'capsule' ? 0.74 : 1.0;
    const vol = pl.size.x * pl.size.y * pl.size.z * shapeFactor;

    packedVolumeCm3 += vol;
    cargoWeightG += w;
    weightedX += pl.position.x * w;
    weightedY += pl.position.y * w;
    weightedZ += pl.position.z * w;

    const bucket = perPocket.get(pl.pocketId);
    if (bucket) {
      bucket.vol += vol;
      bucket.weight += w;
      bucket.count += 1;
    }
  }

  const cogCm: Vec3 =
    cargoWeightG > 0
      ? {
          x: round2(weightedX / cargoWeightG),
          y: round2(weightedY / cargoWeightG),
          z: round2(weightedZ / cargoWeightG),
        }
      : { x: 0, y: round2(bag.height / 2), z: 0 };

  const cogNormalized: Vec3 = {
    x: round2(Math.max(-1, Math.min(1, cogCm.x / Math.max(1, bag.width / 2)))),
    y: round2(Math.max(0, Math.min(1, cogCm.y / Math.max(1, bag.height)))),
    z: round2(Math.max(-1, Math.min(1, cogCm.z / Math.max(1, bag.depth / 2)))),
  };

  // Ideal CoG is X=0, Z slightly toward back panel (-0.2), Y lower half (0.36)
  const dx = Math.abs(cogNormalized.x);
  const dz = Math.abs(cogNormalized.z + 0.15);
  const dy = Math.max(0, cogNormalized.y - 0.42);
  const balanceScorePct = Math.round(
    Math.max(0, Math.min(100, 100 - (dx * 48 + dz * 26 + dy * 38)))
  );

  const pocketMetrics: PocketMetric[] = bag.pockets.map((p) => {
    const capCm3 = Math.max(1, p.width * p.height * p.depth);
    const stat = perPocket.get(p.id) ?? { vol: 0, weight: 0, count: 0 };
    return {
      pocketId: p.id,
      name: p.name,
      color: p.color,
      capacityLiters: round2(capCm3 / 1000),
      usedLiters: round2(stat.vol / 1000),
      utilizationPct: Math.min(100, Math.round((stat.vol / capCm3) * 100)),
      itemCount: stat.count,
      weightG: Math.round(stat.weight),
    };
  });

  const utilizationPct =
    totalCapacityCm3 > 0
      ? Math.min(100, Math.round((packedVolumeCm3 / totalCapacityCm3) * 100))
      : 0;

  return {
    totalCapacityLiters: round2(totalCapacityCm3 / 1000),
    packedVolumeLiters: round2(packedVolumeCm3 / 1000),
    utilizationPct,
    totalItemsCount: totalInstances,
    packedItemsCount: placements.length,
    unpackedInstanceIds,
    cargoWeightG: Math.round(cargoWeightG),
    totalWeightG: Math.round(bag.emptyWeightG + cargoWeightG),
    cogNormalized,
    cogCm,
    balanceScorePct,
    runtimeMs: round2(runtimeMs),
    pocketMetrics,
  };
}

/**
 * Multi-pocket 3D Extreme-Point Best-Fit Decreasing (EP-BFD) bin packing algorithm.
 * Supports locked placements, fragile top-layer protection, compression factors,
 * rotation constraints, and 3 scoring heuristics (volume / weight / access).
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
  const validInstanceIds = new Set(allInstances.map((inst) => inst.instanceId));

  // Preserve locked items that still exist
  const placements: PlacedItem[] = existingPlacements
    .filter((p) => p.locked && validInstanceIds.has(p.instanceId))
    .map((p) => ({ ...p }));
  const lockedIds = new Set(placements.map((p) => p.instanceId));

  // Prepare per-pocket obstacle boxes and extreme points
  const pocketBoundsMap = new Map<string, PocketBounds>();
  const pocketObstacles = new Map<string, PocketBounds[]>();
  const pocketFragileFlags = new Map<string, boolean[]>();
  const pocketExtremePoints = new Map<string, Vec3[]>();

  for (const pocket of bag.pockets) {
    const b = getPocketBounds(pocket);
    pocketBoundsMap.set(pocket.id, b);
    pocketObstacles.set(pocket.id, []);
    pocketFragileFlags.set(pocket.id, []);
    pocketExtremePoints.set(pocket.id, [{ x: b.minX, y: b.minY, z: b.minZ }]);
  }

  // Register locked items as obstacles
  for (const lp of placements) {
    const obsList = pocketObstacles.get(lp.pocketId);
    const fragList = pocketFragileFlags.get(lp.pocketId);
    const epsList = pocketExtremePoints.get(lp.pocketId);
    const pb = pocketBoundsMap.get(lp.pocketId);
    if (obsList && fragList && epsList && pb) {
      const box = getBoxFromPlacement(lp);
      obsList.push(box);
      fragList.push(Boolean(itemsById.get(lp.itemId)?.fragile));
      addExtremePoints(epsList, box, pb);
    }
  }

  // Sort unpacked instances according to strategy
  const toPack = allInstances.filter((inst) => !lockedIds.has(inst.instanceId));
  toPack.sort((a, b) => {
    const sizeA = getEffectiveSize(a.item, applyCompression);
    const sizeB = getEffectiveSize(b.item, applyCompression);
    const volA = sizeA.x * sizeA.y * sizeA.z;
    const volB = sizeB.x * sizeB.y * sizeB.z;

    if (strategy === 'weight') {
      // Heavy & non-fragile first so they settle low and close to back panel
      if (a.item.fragile !== b.item.fragile) return a.item.fragile ? 1 : -1;
      const wDiff = b.item.weightG - a.item.weightG;
      if (Math.abs(wDiff) > 50) return wDiff;
      return volB - volA;
    }

    if (strategy === 'access') {
      // Deep pinned items first, quick-access items scored to upper/front slots
      const aDeep = a.item.preferredPocketId === 'main' ? 0 : 1;
      const bDeep = b.item.preferredPocketId === 'main' ? 0 : 1;
      if (aDeep !== bDeep) return aDeep - bDeep;
      if (a.item.fragile !== b.item.fragile) return a.item.fragile ? 1 : -1;
      return volB - volA;
    }

    // Default 'volume': Largest volume first, with fragile items placed slightly later
    const flatA = a.item.shape === 'flat' ? 1 : 0;
    const flatB = b.item.shape === 'flat' ? 1 : 0;
    if (flatA !== flatB) return flatB - flatA; // pack flat items neatly against wall/laptop pocket first
    if (a.item.fragile !== b.item.fragile) return a.item.fragile ? 1 : -1;
    return volB - volA;
  });

  const unpackedInstanceIds: string[] = [];

  for (const inst of toPack) {
    const item = inst.item;
    const effSize = getEffectiveSize(item, applyCompression);
    const orientations = getOrientations(effSize, item.allowRotation, item.keepUpright);

    // Order candidate pockets: preferred pocket first, then best-matching pockets by strategy
    const orderedPockets = getCandidatePockets(bag.pockets, item, strategy);

    const bestHolder: {
      value: {
        pocket: PocketSpec;
        box: PocketBounds;
        position: Vec3;
        size: Vec3;
        rotationDeg: Vec3;
        score: number;
      } | null;
    } = { value: null };

    for (let pRank = 0; pRank < orderedPockets.length; pRank++) {
      const pocket = orderedPockets[pRank];
      // Strict preference: if user explicitly pinned a pocket, try it first; only fall back if impossible
      const pb = pocketBoundsMap.get(pocket.id)!;
      const obsList = pocketObstacles.get(pocket.id)!;
      const fragList = pocketFragileFlags.get(pocket.id)!;
      const epsList = pocketExtremePoints.get(pocket.id)!;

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
          const box: PocketBounds = {
            minX: ep.x,
            maxX: ep.x + s.x,
            minY: ep.y,
            maxY: ep.y + s.y,
            minZ: ep.z,
            maxZ: ep.z + s.z,
          };

          if (!fitsInBounds(box, pb, EPS)) continue;

          // Check obstacle collisions & fragile stacking safety
          let collides = false;
          let stacksOnFragile = false;
          let contactArea = 0;

          for (let k = 0; k < obsList.length; k++) {
            const obs = obsList[k];
            if (boxesOverlap(box, obs, EPS)) {
              collides = true;
              break;
            }
            // Check bottom face support
            if (Math.abs(box.minY - obs.maxY) < 0.25) {
              const ox = Math.min(box.maxX, obs.maxX) - Math.max(box.minX, obs.minX);
              const oz = Math.min(box.maxZ, obs.maxZ) - Math.max(box.minZ, obs.minZ);
              if (ox > EPS && oz > EPS) {
                contactArea += ox * oz;
                if (fragList[k] && !item.fragile && item.weightG >= 350) {
                  stacksOnFragile = true;
                }
              }
            }
            // Side / back contact bonus for tight packing
            if (Math.abs(box.minX - obs.maxX) < 0.2 || Math.abs(box.maxX - obs.minX) < 0.2) {
              const oy = Math.min(box.maxY, obs.maxY) - Math.max(box.minY, obs.minY);
              const oz = Math.min(box.maxZ, obs.maxZ) - Math.max(box.minZ, obs.minZ);
              if (oy > EPS && oz > EPS) contactArea += oy * oz * 0.45;
            }
            if (Math.abs(box.minZ - obs.maxZ) < 0.2 || Math.abs(box.maxZ - obs.minZ) < 0.2) {
              const ox = Math.min(box.maxX, obs.maxX) - Math.max(box.minX, obs.minX);
              const oy = Math.min(box.maxY, obs.maxY) - Math.max(box.minY, obs.minY);
              if (ox > EPS && oy > EPS) contactArea += ox * oy * 0.45;
            }
          }

          if (collides) continue;

          // Score candidate (lower is better!)
          const centerX = (box.minX + box.maxX) / 2;
          const centerY = (box.minY + box.maxY) / 2;
          const centerZ = (box.minZ + box.maxZ) / 2;
          const relY = (box.minY - pb.minY) / Math.max(1, pocket.height);
          const relZ = (box.minZ - pb.minZ) / Math.max(1, pocket.depth);
          const relX = Math.abs(centerX - pocket.offsetX) / Math.max(1, pocket.width / 2);

          // Floor & wall contact bonus
          if (Math.abs(box.minY - pb.minY) < 0.2) contactArea += s.x * s.z * 0.9;
          if (Math.abs(box.minZ - pb.minZ) < 0.2) contactArea += s.x * s.y * 0.55;
          if (Math.abs(box.minX - pb.minX) < 0.2 || Math.abs(box.maxX - pb.maxX) < 0.2) {
            contactArea += s.y * s.z * 0.35;
          }

          let score = pRank * 1000;
          if (stacksOnFragile) score += 280;

          if (strategy === 'weight') {
            const weightFactor = 0.5 + item.weightG / 1000;
            score +=
              relY * 220 * weightFactor +
              relZ * 75 * weightFactor +
              relX * 42 * weightFactor -
              contactArea * 0.08;
            if (item.fragile) score += (1 - relY) * 140;
          } else if (strategy === 'access') {
            const wantFront = item.category === 'documents' || item.category === 'accessories';
            score +=
              relY * (wantFront ? 10 : 120) +
              (wantFront ? (1 - relZ) * 110 : relZ * 50) +
              relX * 25 -
              contactArea * 0.09;
          } else {
            // Volume optimal: pack lowest, back-to-front, tightly contacting existing faces
            score += relY * 140 + relZ * 55 + relX * 22 - contactArea * 0.14;
            // Slightly prefer flat low-profile orientations
            score += (s.y / Math.max(1, Math.max(s.x, s.y, s.z))) * 18;
          }

          if (!bestHolder.value || score < bestHolder.value.score) {
            bestHolder.value = {
              pocket,
              box,
              position: { x: round2(centerX), y: round2(centerY), z: round2(centerZ) },
              size: { x: round2(s.x), y: round2(s.y), z: round2(s.z) },
              rotationDeg: orient.rotationDeg,
              score,
            };
          }
        }
      }

      // If user explicitly pinned a pocket and it fits inside that pocket, commit immediately!
      if (bestHolder.value && item.preferredPocketId === pocket.id) {
        break;
      }
      // Also prefer staying in the first valid pocket if already very good score
      if (bestHolder.value && pRank === 0 && bestHolder.value.score < 220) {
        break;
      }
    }

    const best = bestHolder.value;
    if (best) {
      const obsList = pocketObstacles.get(best.pocket.id)!;
      const fragList = pocketFragileFlags.get(best.pocket.id)!;
      const epsList = pocketExtremePoints.get(best.pocket.id)!;
      const pb = pocketBoundsMap.get(best.pocket.id)!;

      obsList.push(best.box);
      fragList.push(item.fragile);
      addExtremePoints(epsList, best.box, pb);

      placements.push({
        instanceId: inst.instanceId,
        itemId: item.id,
        copyIndex: inst.copyIndex,
        pocketId: best.pocket.id,
        position: best.position,
        size: best.size,
        rotationDeg: best.rotationDeg,
        packOrder: 0, // assigned below
        locked: false,
        compressed: applyCompression && item.compressible && item.compressionRatio > 0,
      });
    } else {
      unpackedInstanceIds.push(inst.instanceId);
    }
  }

  // Sort packOrder so user can follow a realistic step-by-step packing sequence
  // (deep pockets & bottom/back first -> front/top pockets last)
  const pocketMap = new Map(bag.pockets.map((p) => [p.id, p]));
  const orderedForSequence = [...placements].sort((a, b) => {
    const pA = pocketMap.get(a.pocketId);
    const pB = pocketMap.get(b.pocketId);
    const prioA = pA ? pA.accessPriority : 3;
    const prioB = pB ? pB.accessPriority : 3;
    if (prioA !== prioB) return prioB - prioA; // deep pockets first
    const yDiff = (a.position.y - a.size.y / 2) - (b.position.y - b.size.y / 2);
    if (Math.abs(yDiff) > 2) return yDiff;
    return a.position.z - b.position.z;
  });
  orderedForSequence.forEach((p, idx) => {
    p.packOrder = idx + 1;
  });

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const collisions = detectCollisions(placements, bag, itemsById);
  const metrics = computeMetrics(bag, items, placements, unpackedInstanceIds, t1 - t0);

  return {
    placements: orderedForSequence,
    unpackedInstanceIds,
    metrics,
    collisions,
  };
}

function getCandidatePockets(
  pockets: PocketSpec[],
  item: GearItem,
  strategy: PackingStrategy
): PocketSpec[] {
  const sorted = [...pockets].sort((a, b) => {
    // Explicit user preference always comes first
    if (item.preferredPocketId !== 'auto') {
      if (a.id === item.preferredPocketId) return -1;
      if (b.id === item.preferredPocketId) return 1;
    }

    // Category-aware natural pocket affinity
    const scoreA = pocketAffinity(a, item, strategy);
    const scoreB = pocketAffinity(b, item, strategy);
    return scoreB - scoreA;
  });
  return sorted;
}

function pocketAffinity(pocket: PocketSpec, item: GearItem, strategy: PackingStrategy): number {
  let score = 0;
  const vol = pocket.width * pocket.height * pocket.depth;
  score += Math.log10(Math.max(10, vol)) * 4;

  if (item.shape === 'flat' && (item.category === 'electronics' || item.category === 'documents')) {
    if (pocket.type === 'laptop') score += 50;
    if (pocket.type === 'front') score += 20;
  }
  if (item.shape === 'cylinder' && item.category === 'liquids') {
    if (pocket.type === 'side') score += 60;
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
  if (item.fragile && pocket.type === 'top') {
    score += 18;
  }
  return score;
}

function addExtremePoints(eps: Vec3[], box: PocketBounds, bounds: PocketBounds): void {
  const candidates: Vec3[] = [
    // Direct corner neighbors
    { x: box.maxX, y: box.minY, z: box.minZ },
    { x: box.minX, y: box.maxY, z: box.minZ },
    { x: box.minX, y: box.minY, z: box.maxZ },
    { x: box.maxX, y: box.minY, z: box.maxZ },
    { x: box.minX, y: box.maxY, z: box.maxZ },
    // Back/floor/left wall projections for shelf-like dense stacking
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

  // Keep array bounded for fast interactive re-packs
  if (eps.length > 140) {
    eps.sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x);
    eps.length = 140;
  }
}

/**
 * Drops a placed item straight down onto the highest supporting surface in its pocket
 * (either another item's top face or the pocket floor).
 */
export function dropItemToSurface(
  placement: PlacedItem,
  allPlacements: PlacedItem[],
  bag: BagSpec
): PlacedItem {
  const pocket = bag.pockets.find((p) => p.id === placement.pocketId) ?? bag.pockets[0];
  const floorY = pocket ? pocket.offsetY : 0;
  const halfX = placement.size.x / 2;
  const halfY = placement.size.y / 2;
  const halfZ = placement.size.z / 2;

  let targetBottomY = floorY;

  for (const other of allPlacements) {
    if (other.instanceId === placement.instanceId) continue;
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

  return {
    ...placement,
    position: {
      ...placement.position,
      y: round2(targetBottomY + halfY),
    },
  };
}

/**
 * Finds the nearest pocket containing (x, y, z) — used when dragging an item between pockets.
 */
export function findNearestPocketId(position: Vec3, bag: BagSpec): string {
  let bestId = bag.pockets[0]?.id ?? 'main';
  let bestDist = Infinity;

  for (const p of bag.pockets) {
    const b = getPocketBounds(p);
    // If strictly inside pocket bounds, return immediately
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
    const cx = p.offsetX;
    const cy = p.offsetY + p.height / 2;
    const cz = p.offsetZ;
    const dist = Math.hypot(position.x - cx, position.y - cy, position.z - cz);
    if (dist < bestDist) {
      bestDist = dist;
      bestId = p.id;
    }
  }
  return bestId;
}

/**
 * Rotate a placement by 90 degrees around the specified axis ('x', 'y', or 'z').
 */
export function rotatePlacement90(placement: PlacedItem, axis: 'x' | 'y' | 'z'): PlacedItem {
  const s = placement.size;
  const r = placement.rotationDeg;
  let newSize: Vec3 = { ...s };
  const newRot: Vec3 = { ...r };

  if (axis === 'y') {
    newSize = { x: s.z, y: s.y, z: s.x };
    newRot.y = (r.y + 90) % 360;
  } else if (axis === 'x') {
    newSize = { x: s.x, y: s.z, z: s.y };
    newRot.x = (r.x + 90) % 360;
  } else {
    newSize = { x: s.y, y: s.x, z: s.z };
    newRot.z = (r.z + 90) % 360;
  }

  return {
    ...placement,
    size: newSize,
    rotationDeg: newRot,
  };
}
