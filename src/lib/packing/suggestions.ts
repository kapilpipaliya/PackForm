import type {
  BagSpec,
  CollisionReport,
  GearItem,
  PackingStrategy,
  PlacedItem,
} from '../../types/packing';
import { run3DBinPacking } from './solver';

export type PackingSuggestionKind =
  | 'enable_compression'
  | 'switch_strategy'
  | 'enable_rotation'
  | 'remove_heavy_item'
  | 'mark_compressible';

export interface PackingSuggestion {
  id: string;
  kind: PackingSuggestionKind;
  title: string;
  detail: string;
  severity: 'info' | 'warning' | 'critical';
  /** Machine-readable payload consumed by the UI Apply button */
  strategy?: PackingStrategy;
  itemId?: string;
  weightSavedG?: number;
  itemsGained?: number;
}

export interface SuggestionOptions {
  strategy: PackingStrategy;
  applyCompression: boolean;
  /** Optional unit label formatter so detail messages respect active unit toggle */
  formatWeight?: (grams: number) => string;
}

const defaultFormatWeight = (grams: number) =>
  grams >= 1000 ? `${(grams / 1000).toFixed(2)} kg` : `${Math.round(grams)} g`;

/**
 * Generates deterministic, actionable "what-if" fixes for unpacked items and
 * overweight loads. Never mutates input state; each suggestion verifies its
 * expected impact before surfacing.
 */
export function computePackingSuggestions(
  bag: BagSpec,
  items: GearItem[],
  placements: PlacedItem[],
  collisions: CollisionReport,
  unpackedInstanceIds: string[],
  options: SuggestionOptions
): PackingSuggestion[] {
  const suggestions: PackingSuggestion[] = [];
  const fmtWt = options.formatWeight ?? defaultFormatWeight;
  const itemById = new Map(items.map((it) => [it.id, it]));

  const currentPackedCount = placements.length;
  const unpackedItemIds = new Set<string>();
  for (const instId of unpackedInstanceIds) {
    const baseId = instId.split('__')[0];
    if (itemById.has(baseId)) unpackedItemIds.add(baseId);
  }

  // 1) Overweight bag suggestions (maxWeightG or preferredMaxWeightG)
  const wv = collisions.weightLimitViolation;
  if (wv && placements.length > 0) {
    const packedWeightByItem = new Map<string, { item: GearItem; count: number; totalG: number }>();
    for (const pl of placements) {
      const it = itemById.get(pl.itemId);
      if (!it) continue;
      const entry = packedWeightByItem.get(it.id) ?? { item: it, count: 0, totalG: 0 };
      entry.count += 1;
      entry.totalG += it.weightG;
      packedWeightByItem.set(it.id, entry);
    }

    const candidates = Array.from(packedWeightByItem.values()).sort(
      (a, b) => b.item.weightG - a.item.weightG
    );

    const clearingItem = candidates.find((c) => c.item.weightG >= wv.overByG);
    const topItem = clearingItem ?? candidates[0];
    if (topItem) {
      const clearsLimit = topItem.item.weightG >= wv.overByG;
      const remainingOverG = Math.max(0, wv.overByG - topItem.item.weightG);
      suggestions.push({
        id: `remove-heavy::${topItem.item.id}`,
        kind: 'remove_heavy_item',
        severity: wv.severity === 'invalid' ? 'critical' : 'warning',
        title: `Remove ${topItem.item.name} (-${fmtWt(topItem.item.weightG)})`,
        detail: clearsLimit
          ? `Brings total load within the ${wv.kind === 'max_weight' ? 'max limit' : 'target weight'}.`
          : `Reduces overage from ${fmtWt(wv.overByG)} to ${fmtWt(remainingOverG)}.`,
        itemId: topItem.item.id,
        weightSavedG: topItem.item.weightG,
      });
    }

    // If removing the single heaviest item isn't enough, also suggest the heaviest other item
    if (!clearingItem && candidates.length > 1) {
      const second = candidates[1];
      suggestions.push({
        id: `remove-heavy::${second.item.id}`,
        kind: 'remove_heavy_item',
        severity: wv.severity === 'invalid' ? 'critical' : 'warning',
        title: `Or remove ${second.item.name} (-${fmtWt(second.item.weightG)})`,
        detail: `Cuts another ${fmtWt(second.item.weightG)} toward the ${fmtWt(wv.overByG)} overage.`,
        itemId: second.item.id,
        weightSavedG: second.item.weightG,
      });
    }
  }

  // 2) Unpacked item suggestions
  if (unpackedInstanceIds.length > 0) {
    // 2a) Enabling compression (only if currently off and at least one non-fragile compressible item exists)
    const hasCompressible = items.some((it) => !it.fragile && it.compressible && it.compressionRatio > 0);
    if (!options.applyCompression && hasCompressible) {
      const sim = run3DBinPacking(bag, items, {
        strategy: options.strategy,
        applyCompression: true,
        existingPlacements: [],
      });
      const gained = sim.placements.length - currentPackedCount;
      if (gained > 0) {
        suggestions.push({
          id: 'enable-compression',
          kind: 'enable_compression',
          severity: 'info',
          title: 'Enable soft-gear compression',
          detail: `Fits +${gained} more ${gained === 1 ? 'item' : 'items'} in the current bag.`,
          itemsGained: gained,
        });
      }
    }

    // 2b) Alternative packing strategy that packs strictly more items
    const altStrategies: PackingStrategy[] = (['volume', 'weight', 'access'] as const).filter(
      (s) => s !== options.strategy
    );
    let bestAlt: { strategy: PackingStrategy; gained: number; status: string } | null = null;
    for (const s of altStrategies) {
      const sim = run3DBinPacking(bag, items, {
        strategy: s,
        applyCompression: options.applyCompression,
        existingPlacements: [],
      });
      const gained = sim.placements.length - currentPackedCount;
      if (gained > 0 && (!bestAlt || gained > bestAlt.gained)) {
        bestAlt = { strategy: s, gained, status: sim.validationStatus };
      }
    }
    if (bestAlt) {
      const label =
        bestAlt.strategy === 'volume'
          ? 'Volume Heuristic'
          : bestAlt.strategy === 'weight'
          ? 'Weight Balanced'
          : 'Quick Access';
      suggestions.push({
        id: `switch-strategy::${bestAlt.strategy}`,
        kind: 'switch_strategy',
        severity: 'info',
        title: `Switch to ${label}`,
        detail: `Packs +${bestAlt.gained} more ${bestAlt.gained === 1 ? 'item' : 'items'} (${bestAlt.status}).`,
        strategy: bestAlt.strategy,
        itemsGained: bestAlt.gained,
      });
    }

    // 2c) Allow rotation on an unpacked item with rotation locked off
    for (const itemId of unpackedItemIds) {
      const item = itemById.get(itemId);
      if (!item || item.allowRotation || item.keepUpright) continue;
      const testItems = items.map((it) =>
        it.id === item.id ? { ...it, allowRotation: true } : it
      );
      const sim = run3DBinPacking(bag, testItems, {
        strategy: options.strategy,
        applyCompression: options.applyCompression,
        existingPlacements: [],
      });
      const gained = sim.placements.length - currentPackedCount;
      if (gained > 0) {
        suggestions.push({
          id: `enable-rotation::${item.id}`,
          kind: 'enable_rotation',
          severity: 'info',
          title: `Allow rotation on ${item.name}`,
          detail: `Lets the solver orient it freely (+${gained} packed).`,
          itemId: item.id,
          itemsGained: gained,
        });
        break;
      }
    }

    // 2d) Suggest marking a soft unpacked or large packed apparel item compressible if not yet marked
    const softCandidate = items.find(
      (it) =>
        !it.fragile &&
        !it.compressible &&
        (it.category === 'apparel' || it.category === 'accessories')
    );
    if (softCandidate) {
      const testItems = items.map((it) =>
        it.id === softCandidate.id
          ? { ...it, compressible: true, compressionRatio: 0.25 }
          : it
      );
      const sim = run3DBinPacking(bag, testItems, {
        strategy: options.strategy,
        applyCompression: true,
        existingPlacements: [],
      });
      const gained = sim.placements.length - currentPackedCount;
      if (gained > 0) {
        suggestions.push({
          id: `mark-compressible::${softCandidate.id}`,
          kind: 'mark_compressible',
          severity: 'info',
          title: `Compress ${softCandidate.name}`,
          detail: `Marks it compressible (25%) and enables compression (+${gained} packed).`,
          itemId: softCandidate.id,
          itemsGained: gained,
        });
      }
    }
  }

  return suggestions;
}
