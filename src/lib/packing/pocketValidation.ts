import type { BagSpec, PocketIssue, PocketSpec } from '../../types/packing';
import {
  EPS,
  boxesOverlap,
  getBagInteriorBounds,
  getOverlapExtents,
  getOverflowAxes,
  getPocketBounds,
  round2,
} from './geometry';

export function isExternalPocket(pocket: PocketSpec): boolean {
  if (typeof pocket.external === 'boolean') return pocket.external;
  return pocket.type === 'side';
}

/**
 * Validates every pocket against the bag's usable interior envelope (excluding
 * legitimately external side sleeves) and detects all pairwise pocket intersections.
 */
export function validatePocketGeometry(bag: BagSpec): {
  issues: PocketIssue[];
  invalidPocketIds: Set<string>;
  overlappingPocketPairs: Set<string>;
} {
  const issues: PocketIssue[] = [];
  const invalidPocketIds = new Set<string>();
  const overlappingPocketPairs = new Set<string>();
  const interior = getBagInteriorBounds(bag);
  const boundsList = bag.pockets.map((p) => ({ pocket: p, bounds: getPocketBounds(p) }));

  // 1. Validate non-external pockets stay within the bag's usable interior envelope
  for (const { pocket, bounds } of boundsList) {
    if (isExternalPocket(pocket)) continue;
    const { axes, maxOverflowCm } = getOverflowAxes(bounds, interior, EPS + 0.15);
    if (axes.length > 0) {
      issues.push({
        id: `env::${pocket.id}`,
        kind: 'envelope_overflow',
        pocketId: pocket.id,
        pocketName: pocket.name,
        axes,
        maxOverflowCm,
        message: `${pocket.name} extends ${maxOverflowCm} cm outside the bag interior (${axes.join(', ')}).`,
      });
      invalidPocketIds.add(pocket.id);
    }
  }

  // 2. Detect pairwise pocket-to-pocket intersections
  for (let i = 0; i < boundsList.length; i++) {
    for (let j = i + 1; j < boundsList.length; j++) {
      const a = boundsList[i];
      const b = boundsList[j];
      if (!boxesOverlap(a.bounds, b.bounds, EPS)) continue;
      const ov = getOverlapExtents(a.bounds, b.bounds);
      if (ov.ox > EPS && ov.oy > EPS && ov.oz > EPS) {
        const pairKey = `${a.pocket.id}::${b.pocket.id}`;
        overlappingPocketPairs.add(pairKey);
        invalidPocketIds.add(a.pocket.id);
        invalidPocketIds.add(b.pocket.id);
        issues.push({
          id: `ov::${pairKey}`,
          kind: 'pocket_overlap',
          pocketId: a.pocket.id,
          pocketName: a.pocket.name,
          otherPocketId: b.pocket.id,
          otherPocketName: b.pocket.name,
          maxOverflowCm: round2(Math.min(ov.ox, ov.oy, ov.oz)),
          message: `${a.pocket.name} overlaps ${b.pocket.name} by ${round2(ov.ox)}×${round2(ov.oy)}×${round2(ov.oz)} cm.`,
        });
      }
    }
  }

  return { issues, invalidPocketIds, overlappingPocketPairs };
}
