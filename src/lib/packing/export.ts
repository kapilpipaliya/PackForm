import type { BagSpec, GearItem, PackingMetrics, PlacedItem } from '../../types/packing';

export function buildPackingMarkdown(
  bag: BagSpec,
  items: GearItem[],
  placements: PlacedItem[],
  metrics: PackingMetrics,
  unpackedInstanceIds: string[]
): string {
  const itemMap = new Map(items.map((it) => [it.id, it]));
  const pocketMap = new Map(bag.pockets.map((p) => [p.id, p]));
  const ordered = [...placements].sort((a, b) => a.packOrder - b.packOrder);

  const lines: string[] = [
    `# Packing Plan — ${bag.name}`,
    '',
    `- **Outer Dimensions:** ${bag.width} × ${bag.height} × ${bag.depth} cm`,
    `- **Volume Used:** ${metrics.utilizationPct}% (${metrics.packedVolumeLiters.toFixed(1)} / ${metrics.totalCapacityLiters.toFixed(1)} L)`,
    `- **Total Weight:** ${(metrics.totalWeightG / 1000).toFixed(2)} kg (cargo ${(metrics.cargoWeightG / 1000).toFixed(2)} kg + bag ${(bag.emptyWeightG / 1000).toFixed(2)} kg)`,
    `- **Global Balance Score:** ${metrics.balanceScorePct}%`,
    `- **Validation Status:** ${metrics.validationStatus}`,
    '',
    '## Step-by-Step Packing Instructions',
    '',
    '| Step | Item | Pocket | Size (cm) | Weight | Flags |',
    '| ---: | :--- | :--- | :--- | ---: | :--- |',
  ];

  for (const pl of ordered) {
    const it = itemMap.get(pl.itemId);
    if (!it) continue;
    const pocket = pocketMap.get(pl.pocketId)?.name ?? pl.pocketId;
    const flags: string[] = [];
    if (it.fragile) flags.push('Fragile');
    if (it.keepUpright) flags.push('Upright');
    if (pl.compressed) flags.push('Compressed');
    if (pl.locked) flags.push('Locked');
    lines.push(
      `| ${pl.packOrder} | ${it.name} | ${pocket} | ${pl.size.x}×${pl.size.y}×${pl.size.z} | ${it.weightG}g | ${flags.join(', ') || '—'} |`
    );
  }

  if (unpackedInstanceIds.length > 0) {
    lines.push('', '## Items That Did Not Fit', '');
    for (const id of unpackedInstanceIds) {
      const baseId = id.split('__')[0];
      const it = itemMap.get(baseId);
      lines.push(`- ${it ? it.name : id}`);
    }
  }

  return lines.join('\n');
}

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildPackingCsv(
  bag: BagSpec,
  items: GearItem[],
  placements: PlacedItem[]
): string {
  const itemMap = new Map(items.map((it) => [it.id, it]));
  const pocketMap = new Map(bag.pockets.map((p) => [p.id, p]));
  const ordered = [...placements].sort((a, b) => a.packOrder - b.packOrder);

  const header = [
    'Step',
    'Item',
    'Category',
    'Pocket',
    'Width_cm',
    'Height_cm',
    'Depth_cm',
    'Weight_g',
    'Pos_X',
    'Pos_Y',
    'Pos_Z',
    'Rot_X',
    'Rot_Y',
    'Rot_Z',
    'Fragile',
    'Upright',
    'Compressed',
    'Locked',
    'Source',
  ];

  const rows = ordered.map((pl) => {
    const it = itemMap.get(pl.itemId);
    const pocket = pocketMap.get(pl.pocketId)?.name ?? pl.pocketId;
    return [
      pl.packOrder,
      it?.name ?? pl.itemId,
      it?.category ?? '',
      pocket,
      pl.size.x,
      pl.size.y,
      pl.size.z,
      it?.weightG ?? 0,
      pl.position.x,
      pl.position.y,
      pl.position.z,
      pl.rotationDeg.x,
      pl.rotationDeg.y,
      pl.rotationDeg.z,
      it?.fragile ? 'Yes' : 'No',
      it?.keepUpright ? 'Yes' : 'No',
      pl.compressed ? 'Yes' : 'No',
      pl.locked ? 'Yes' : 'No',
      it?.measurementSource ?? 'preset',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [header.join(','), ...rows].join('\n');
}
