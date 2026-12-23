import type {
  BagSpec,
  GearItem,
  PackingMetrics,
  PlacedItem,
  PocketMetric,
  ValidationStatus,
  Vec3,
} from '../../types/packing';
import { expandItemInstances, round2 } from './geometry';

/**
 * Estimates the empty bag's own center of mass in bag-world cm coordinates.
 * Uses user-supplied `bag.emptyBagCog` normalized coordinates when provided;
 * otherwise falls back to modeled defaults (centered X, 48% height, slight rear Z bias).
 */
export function getEmptyBagCenterOfMass(bag: BagSpec): Vec3 {
  const custom = bag.emptyBagCog;
  const nx =
    custom && Number.isFinite(custom.x) ? Math.max(-1, Math.min(1, custom.x)) : 0;
  const ny =
    custom && Number.isFinite(custom.y) ? Math.max(0, Math.min(1, custom.y)) : 0.48;
  const nz =
    custom && Number.isFinite(custom.z) ? Math.max(-1, Math.min(1, custom.z)) : -0.36;
  return {
    x: round2(nx * (bag.width / 2)),
    y: round2(ny * bag.height),
    z: round2(nz * (bag.depth / 2)),
  };
}

/**
 * Computes global Center of Gravity combining BOTH the empty bag's mass distribution
 * and all packed cargo items, plus per-pocket volume/weight metrics and validation status.
 */
export function computeMetrics(
  bag: BagSpec,
  items: GearItem[],
  placements: PlacedItem[],
  unpackedInstanceIds?: string[],
  runtimeMs = 0,
  validationStatus: ValidationStatus = 'valid'
): PackingMetrics {
  const itemsById = new Map(items.map((it) => [it.id, it]));
  const allInstances = expandItemInstances(items);
  const placedIds = new Set(placements.map((p) => p.instanceId));

  // Derive unpacked IDs authoritatively if not explicitly provided
  const resolvedUnpacked =
    unpackedInstanceIds ??
    allInstances.filter((inst) => !placedIds.has(inst.instanceId)).map((inst) => inst.instanceId);

  let totalCapacityCm3 = 0;
  for (const p of bag.pockets) {
    totalCapacityCm3 += p.width * p.height * p.depth;
  }

  let packedVolumeCm3 = 0;
  let cargoWeightG = 0;
  let cargoWX = 0;
  let cargoWY = 0;
  let cargoWZ = 0;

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
    cargoWX += pl.position.x * w;
    cargoWY += pl.position.y * w;
    cargoWZ += pl.position.z * w;

    const bucket = perPocket.get(pl.pocketId);
    if (bucket) {
      bucket.vol += vol;
      bucket.weight += w;
      bucket.count += 1;
    }
  }

  const cargoOnlyCogCm: Vec3 =
    cargoWeightG > 0
      ? {
          x: round2(cargoWX / cargoWeightG),
          y: round2(cargoWY / cargoWeightG),
          z: round2(cargoWZ / cargoWeightG),
        }
      : getEmptyBagCenterOfMass(bag);

  // Global CoG including empty bag's structural mass
  const bagMass = Math.max(0, bag.emptyWeightG);
  const bagCom = getEmptyBagCenterOfMass(bag);
  const totalWeightG = bagMass + cargoWeightG;

  const cogCm: Vec3 =
    totalWeightG > 0
      ? {
          x: round2((bagCom.x * bagMass + cargoWX) / totalWeightG),
          y: round2((bagCom.y * bagMass + cargoWY) / totalWeightG),
          z: round2((bagCom.z * bagMass + cargoWZ) / totalWeightG),
        }
      : bagCom;

  const cogNormalized: Vec3 = {
    x: round2(Math.max(-1, Math.min(1, cogCm.x / Math.max(1, bag.width / 2)))),
    y: round2(Math.max(0, Math.min(1, cogCm.y / Math.max(1, bag.height)))),
    z: round2(Math.max(-1, Math.min(1, cogCm.z / Math.max(1, bag.depth / 2)))),
  };

  // Ideal carry CoG: centered X=0, slightly toward back panel Z=-0.20, lower half Y<=0.42
  const dx = Math.abs(cogNormalized.x);
  const dz = Math.abs(cogNormalized.z + 0.18);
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
    totalItemsCount: allInstances.length,
    packedItemsCount: placements.length,
    unpackedInstanceIds: resolvedUnpacked,
    cargoWeightG: Math.round(cargoWeightG),
    totalWeightG: Math.round(totalWeightG),
    cogNormalized,
    cogCm,
    cargoOnlyCogCm,
    balanceScorePct,
    runtimeMs: round2(runtimeMs),
    validationStatus,
    pocketMetrics,
  };
}
