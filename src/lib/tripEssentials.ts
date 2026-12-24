import type { GearItem, TripDuration } from '../types/packing.ts';

export interface TripEssentialWarning {
  id: string;
  label: string;
  detail: string;
  severity: 'warning' | 'info';
  suggestedItem?: Omit<GearItem, 'id'>;
}

export const TRIP_DURATION_OPTIONS: Array<{ id: TripDuration; label: string; daysHint: string }> = [
  { id: 'day', label: 'Day', daysHint: '1 day' },
  { id: 'weekend', label: 'Weekend', daysHint: '2–3 nights' },
  { id: 'week', label: 'Week', daysHint: '5–7 nights' },
  { id: 'extended', label: 'Extended', daysHint: '10+ nights' },
];

const CHARGER_RE = /charg|cable|power|adapter|battery|usb/i;
const TOILETRY_RE = /dopp|toil|wash|tooth|hygiene|meds|kit/i;
const DOCUMENT_RE = /passport|id\b|wallet|visa|ticket|document|board/i;
const HYDRATION_RE = /bottle|flask|tumbler|water|hydro/i;
const JACKET_RE = /jacket|shell|coat|hoodie|layer|sweater|fleece/i;

export function getTripEssentialWarnings(
  items: GearItem[],
  duration: TripDuration
): TripEssentialWarning[] {
  const warnings: TripEssentialWarning[] = [];

  const totalByCategory = (cat: GearItem['category']) =>
    items.filter((it) => it.category === cat).reduce((sum, it) => sum + Math.max(1, it.quantity), 0);

  const hasMatch = (re: RegExp, cat?: GearItem['category']) =>
    items.some((it) => (cat ? it.category === cat : true) && (re.test(it.name) || re.test(it.notes ?? '')));

  const hasCharger = hasMatch(CHARGER_RE) || (duration === 'day' && totalByCategory('electronics') > 0);
  const hasDocs = totalByCategory('documents') > 0 || hasMatch(DOCUMENT_RE);
  const hasToiletries = totalByCategory('toiletries') > 0 || hasMatch(TOILETRY_RE);
  const hasHydration = hasMatch(HYDRATION_RE) || totalByCategory('liquids') > 0;
  const apparelCount = totalByCategory('apparel');
  const footwearCount = totalByCategory('footwear');
  const hasOuterLayer = hasMatch(JACKET_RE, 'apparel');

  if (!hasHydration) {
    warnings.push({
      id: 'missing-hydration',
      label: 'No water bottle',
      detail: 'Add a reusable bottle or flask for transit hydration.',
      severity: 'info',
      suggestedItem: {
        name: '750 ml Water Bottle',
        category: 'liquids',
        shape: 'cylinder',
        width: 7.4,
        height: 24,
        depth: 7.4,
        weightG: 420,
        color: '#0F766E',
        allowRotation: false,
        keepUpright: true,
        fragile: false,
        compressible: false,
        compressionRatio: 0,
        preferredPocketId: 'auto',
        quantity: 1,
        measurementSource: 'preset',
      },
    });
  }

  if (!hasCharger) {
    warnings.push({
      id: 'missing-charger',
      label: 'No charger or power kit',
      detail:
        duration === 'day'
          ? 'Bring a compact cable or power bank for a full day out.'
          : 'Pack a phone/laptop charger and travel adapter.',
      severity: duration === 'day' ? 'info' : 'warning',
      suggestedItem: {
        name: 'USB-C Charger Pouch',
        category: 'electronics',
        shape: 'box',
        width: 15,
        height: 9,
        depth: 5,
        weightG: 310,
        color: '#334155',
        allowRotation: true,
        keepUpright: false,
        fragile: false,
        compressible: false,
        compressionRatio: 0,
        preferredPocketId: 'auto',
        quantity: 1,
        measurementSource: 'preset',
      },
    });
  }

  if (duration !== 'day' && !hasDocs) {
    warnings.push({
      id: 'missing-documents',
      label: 'No travel documents',
      detail: 'Verify passport, ID, cards, or itinerary folder are included.',
      severity: 'warning',
      suggestedItem: {
        name: 'Passport & Wallet',
        category: 'documents',
        shape: 'flat',
        width: 12,
        height: 15,
        depth: 2,
        weightG: 160,
        color: '#92400E',
        allowRotation: true,
        keepUpright: false,
        fragile: false,
        compressible: false,
        compressionRatio: 0,
        preferredPocketId: 'auto',
        quantity: 1,
        measurementSource: 'preset',
      },
    });
  }

  if (duration !== 'day' && !hasToiletries) {
    warnings.push({
      id: 'missing-toiletries',
      label: 'No toiletries kit',
      detail: 'Add toothbrush, meds, and travel-sized wash essentials.',
      severity: 'warning',
      suggestedItem: {
        name: 'Compact Dopp Kit',
        category: 'toiletries',
        shape: 'box',
        width: 19,
        height: 10,
        depth: 8,
        weightG: 480,
        color: '#0284C7',
        allowRotation: true,
        keepUpright: false,
        fragile: false,
        compressible: true,
        compressionRatio: 0.12,
        preferredPocketId: 'auto',
        quantity: 1,
        measurementSource: 'preset',
      },
    });
  }

  if (duration === 'weekend' && apparelCount < 1) {
    warnings.push({
      id: 'light-apparel-weekend',
      label: 'No spare clothing listed',
      detail: 'A 2–3 night trip usually needs at least 1 packing cube or outfit.',
      severity: 'warning',
    });
  } else if (duration === 'week' && apparelCount < 2) {
    warnings.push({
      id: 'light-apparel-week',
      label: 'Light apparel for 1 week',
      detail: `Only ${apparelCount} clothing item(s) listed — add a second cube or plan laundry.`,
      severity: 'warning',
    });
  } else if (duration === 'extended' && apparelCount < 3) {
    warnings.push({
      id: 'light-apparel-extended',
      label: 'Light apparel for extended trip',
      detail: `Only ${apparelCount} clothing item(s) listed for 10+ nights.`,
      severity: 'warning',
    });
  }

  if ((duration === 'week' || duration === 'extended') && footwearCount < 1) {
    warnings.push({
      id: 'missing-footwear',
      label: 'No spare footwear',
      detail: 'Consider packing a lighter pair of shoes or sandals if not wearing them daily.',
      severity: 'info',
    });
  }

  if ((duration === 'week' || duration === 'extended') && !hasOuterLayer) {
    warnings.push({
      id: 'missing-layer',
      label: 'No weather layer',
      detail: 'A packable shell or warm layer helps handle unexpected forecasts.',
      severity: 'info',
    });
  }

  return warnings;
}
