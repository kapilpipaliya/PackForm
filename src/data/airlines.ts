import type { BagSpec } from '../types/packing';
import { getBagEffectiveOuterDimensions } from '../lib/packing/geometry';

export interface AirlinePolicy {
  id: string;
  carrier: string;
  allowanceType: 'carry_on' | 'personal_item';
  /** Sorted max outer dimensions in cm (largest -> smallest) */
  maxDimsCm: [number, number, number];
  /** Optional weight limit in grams (null = no published fixed limit) */
  maxWeightG: number | null;
  isCustom?: boolean;
}

export interface AirlineComplianceResult {
  policy: AirlinePolicy;
  bagDimsSortedCm: [number, number, number];
  dimsPass: boolean;
  dimDeltasCm: [number, number, number];
  weightPass: boolean;
  weightOverG: number;
  pass: boolean;
}

const CUSTOM_AIRLINES_KEY = 'packform_custom_airlines_v1';

export function loadCustomAirlinePolicies(): AirlinePolicy[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_AIRLINES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object')
      .filter(
        (p) =>
          typeof p.id === 'string' &&
          p.id.length > 0 &&
          typeof p.carrier === 'string' &&
          p.carrier.trim().length > 0 &&
          (p.allowanceType === 'carry_on' || p.allowanceType === 'personal_item') &&
          Array.isArray(p.maxDimsCm) &&
          p.maxDimsCm.length === 3 &&
          p.maxDimsCm.every((d) => typeof d === 'number' && Number.isFinite(d) && d > 0) &&
          (p.maxWeightG === null ||
            (typeof p.maxWeightG === 'number' &&
              Number.isFinite(p.maxWeightG) &&
              p.maxWeightG > 0))
      )
      .map((p) => ({
        id: p.id as string,
        carrier: (p.carrier as string).trim(),
        allowanceType: p.allowanceType as 'carry_on' | 'personal_item',
        maxDimsCm: [
          Number((p.maxDimsCm as number[])[0]),
          Number((p.maxDimsCm as number[])[1]),
          Number((p.maxDimsCm as number[])[2]),
        ] as [number, number, number],
        maxWeightG: p.maxWeightG === null ? null : Math.round(p.maxWeightG as number),
        isCustom: true,
      }));
  } catch {
    return [];
  }
}

export function saveCustomAirlinePolicies(policies: AirlinePolicy[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      CUSTOM_AIRLINES_KEY,
      JSON.stringify(policies.map((p) => ({ ...p, isCustom: true })))
    );
  } catch {
    // ignore storage quota errors
  }
}

export function getAllAirlinePolicies(customPolicies: AirlinePolicy[] = []): AirlinePolicy[] {
  return [...customPolicies, ...AIRLINE_POLICIES];
}

export const AIRLINE_POLICIES: AirlinePolicy[] = [
  {
    id: 'iata-carry',
    carrier: 'IATA / Delta / United / AA',
    allowanceType: 'carry_on',
    maxDimsCm: [56, 36, 23],
    maxWeightG: null,
  },
  {
    id: 'lufthansa-carry',
    carrier: 'Lufthansa / Swiss / Austrian',
    allowanceType: 'carry_on',
    maxDimsCm: [55, 40, 23],
    maxWeightG: 8000,
  },
  {
    id: 'emirates-carry',
    carrier: 'Emirates / Qatar',
    allowanceType: 'carry_on',
    maxDimsCm: [55, 38, 22],
    maxWeightG: 7000,
  },
  {
    id: 'ba-carry',
    carrier: 'British Airways',
    allowanceType: 'carry_on',
    maxDimsCm: [56, 45, 25],
    maxWeightG: 23000,
  },
  {
    id: 'ryanair-personal',
    carrier: 'Ryanair (under-seat)',
    allowanceType: 'personal_item',
    maxDimsCm: [40, 25, 20],
    maxWeightG: 10000,
  },
  {
    id: 'easyjet-personal',
    carrier: 'easyJet (under-seat)',
    allowanceType: 'personal_item',
    maxDimsCm: [45, 36, 20],
    maxWeightG: 15000,
  },
  {
    id: 'spirit-personal',
    carrier: 'Spirit / Frontier (personal)',
    allowanceType: 'personal_item',
    maxDimsCm: [45, 35, 20],
    maxWeightG: null,
  },
  {
    id: 'airasia-carry',
    carrier: 'AirAsia / Scoot',
    allowanceType: 'carry_on',
    maxDimsCm: [56, 36, 23],
    maxWeightG: 7000,
  },
];

export function evaluateAirlineCompliance(
  bag: BagSpec,
  totalWeightG: number,
  policy: AirlinePolicy
): AirlineComplianceResult {
  const eff = getBagEffectiveOuterDimensions(bag);
  const bagSorted = [eff.x, eff.y, eff.z].sort((a, b) => b - a) as [number, number, number];
  const policySorted = [...policy.maxDimsCm].sort((a, b) => b - a) as [number, number, number];

  const deltas: [number, number, number] = [
    Math.round((bagSorted[0] - policySorted[0]) * 10) / 10,
    Math.round((bagSorted[1] - policySorted[1]) * 10) / 10,
    Math.round((bagSorted[2] - policySorted[2]) * 10) / 10,
  ];
  const dimsPass = deltas.every((d) => d <= 0.05);

  const weightOverG =
    policy.maxWeightG !== null ? Math.max(0, Math.round(totalWeightG - policy.maxWeightG)) : 0;
  const weightPass = policy.maxWeightG === null || weightOverG === 0;

  return {
    policy,
    bagDimsSortedCm: bagSorted,
    dimsPass,
    dimDeltasCm: deltas,
    weightPass,
    weightOverG,
    pass: dimsPass && weightPass,
  };
}
