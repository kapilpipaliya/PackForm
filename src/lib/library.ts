import type { BagSpec, GearItem, MeasurementLibrary } from '../types/packing';

const LIBRARY_KEY = 'packform_library_v1';

export function loadLibrary(): MeasurementLibrary {
  try {
    const raw = localStorage.getItem(LIBRARY_KEY);
    if (!raw) return { bags: [], items: [] };
    const parsed = JSON.parse(raw) as Partial<MeasurementLibrary>;
    return {
      bags: Array.isArray(parsed.bags) ? parsed.bags : [],
      items: Array.isArray(parsed.items) ? parsed.items : [],
    };
  } catch {
    return { bags: [], items: [] };
  }
}

export function saveLibrary(library: MeasurementLibrary): void {
  try {
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(library));
  } catch {
    // Ignore storage quota overflow
  }
}

export function upsertLibraryBag(library: MeasurementLibrary, bag: BagSpec): MeasurementLibrary {
  const entry: BagSpec = {
    ...bag,
    id: bag.id.startsWith('lib-bag-') ? bag.id : `lib-bag-${Date.now()}`,
  };
  const bags = [entry, ...library.bags.filter((b) => b.name !== bag.name)];
  return { ...library, bags: bags.slice(0, 20) };
}

export function upsertLibraryItem(library: MeasurementLibrary, item: GearItem): MeasurementLibrary {
  const entry: GearItem = {
    ...item,
    id: item.id.startsWith('lib-item-') ? item.id : `lib-item-${Date.now()}`,
    quantity: 1,
  };
  const items = [entry, ...library.items.filter((it) => it.name !== item.name)];
  return { ...library, items: items.slice(0, 60) };
}
