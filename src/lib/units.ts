export type UnitSystem = 'metric' | 'imperial';

export const UNITS_STORAGE_KEY = 'packform_units_v1';

export const CM_PER_IN = 2.54;
export const G_PER_OZ = 28.349523125;
export const G_PER_LB = 453.59237;
export const CU_IN_PER_LITER = 61.0237440947;

export function roundTo(n: number, decimals: number): number {
  const f = Math.pow(10, decimals);
  return Math.round(n * f) / f;
}

export function loadUnitSystem(): UnitSystem {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(UNITS_STORAGE_KEY) : null;
    if (raw === 'imperial' || raw === 'metric') return raw;
  } catch {
    // Ignore storage errors
  }
  return 'metric';
}

export function saveUnitSystem(unit: UnitSystem): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(UNITS_STORAGE_KEY, unit);
    }
  } catch {
    // Ignore storage errors
  }
}

export function lenUnit(unit: UnitSystem): string {
  return unit === 'imperial' ? 'in' : 'cm';
}

export function smallWtUnit(unit: UnitSystem): string {
  return unit === 'imperial' ? 'oz' : 'g';
}

export function largeWtUnit(unit: UnitSystem): string {
  return unit === 'imperial' ? 'lb' : 'kg';
}

export function volUnit(unit: UnitSystem): string {
  return unit === 'imperial' ? 'in³' : 'L';
}

/** Converts canonical cm to display cm or in without mutating stored values */
export function toDisplayLength(cm: number, unit: UnitSystem, decimals = 1): number {
  const val = unit === 'imperial' ? cm / CM_PER_IN : cm;
  return roundTo(val, decimals);
}

/** Converts user-entered display cm or in back to canonical cm (rounded to 0.01 cm) */
export function fromDisplayLength(val: number, unit: UnitSystem): number {
  const cm = unit === 'imperial' ? val * CM_PER_IN : val;
  return roundTo(cm, 2);
}

/** Converts canonical grams to display g or oz */
export function toDisplaySmallWeight(g: number, unit: UnitSystem, decimals?: number): number {
  if (unit === 'imperial') {
    return roundTo(g / G_PER_OZ, decimals ?? 1);
  }
  return roundTo(g, decimals ?? 0);
}

/** Converts user-entered display g or oz back to canonical grams */
export function fromDisplaySmallWeight(val: number, unit: UnitSystem): number {
  const g = unit === 'imperial' ? val * G_PER_OZ : val;
  return Math.round(g);
}

/** Converts canonical grams to display kg or lb */
export function toDisplayLargeWeight(g: number, unit: UnitSystem, decimals = 2): number {
  const val = unit === 'imperial' ? g / G_PER_LB : g / 1000;
  return roundTo(val, decimals);
}

/** Converts user-entered display kg or lb back to canonical grams */
export function fromDisplayLargeWeight(val: number, unit: UnitSystem): number {
  const g = unit === 'imperial' ? val * G_PER_LB : val * 1000;
  return Math.round(g);
}

export function formatLength(cm: number, unit: UnitSystem, decimals = 1): string {
  const v = toDisplayLength(cm, unit, decimals);
  return `${v.toFixed(decimals)} ${lenUnit(unit)}`;
}

export function formatLengthCompact(cm: number, unit: UnitSystem, decimals = 1): string {
  const v = toDisplayLength(cm, unit, decimals);
  const str = decimals > 0 ? v.toFixed(decimals).replace(/\.0$/, '') : String(v);
  return `${str} ${lenUnit(unit)}`;
}

export function formatLengthTriplet(
  xCm: number,
  yCm: number,
  zCm: number,
  unit: UnitSystem
): string {
  const d = unit === 'imperial' ? 1 : 1;
  const fx = toDisplayLength(xCm, unit, d);
  const fy = toDisplayLength(yCm, unit, d);
  const fz = toDisplayLength(zCm, unit, d);
  return `${fx}×${fy}×${fz} ${lenUnit(unit)}`;
}

export function formatItemWeight(g: number, unit: UnitSystem): string {
  if (unit === 'imperial') {
    if (Math.abs(g) >= G_PER_LB) {
      return `${(g / G_PER_LB).toFixed(1)} lb`;
    }
    return `${(g / G_PER_OZ).toFixed(1)} oz`;
  }
  if (Math.abs(g) >= 1000) {
    return `${(g / 1000).toFixed(1)} kg`;
  }
  return `${Math.round(g)} g`;
}

export function formatTotalWeight(g: number, unit: UnitSystem, decimals = 2): string {
  if (unit === 'imperial') {
    return `${(g / G_PER_LB).toFixed(decimals)} lb`;
  }
  return `${(g / 1000).toFixed(decimals)} kg`;
}

export function formatSignedWeight(g: number, unit: UnitSystem, decimals = 2): string {
  const sign = g >= 0 ? '+' : '';
  return `${sign}${formatTotalWeight(g, unit, decimals)}`;
}

export function formatVolume(liters: number, unit: UnitSystem, decimals = 1): string {
  if (unit === 'imperial') {
    return `${Math.round(liters * CU_IN_PER_LITER).toLocaleString()} in³`;
  }
  return `${liters.toFixed(decimals)} L`;
}
