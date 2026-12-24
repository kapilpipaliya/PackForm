import test from 'node:test';
import assert from 'node:assert/strict';
import { BAG_PRESETS, DEFAULT_GEAR_ITEMS } from '../../../data/presets.ts';
import {
  AIRLINE_POLICIES,
  evaluateAirlineCompliance,
  getAllAirlinePolicies,
} from '../../../data/airlines.ts';
import { TRIP_TEMPLATES } from '../../../data/tripTemplates.ts';
import { getTripEssentialWarnings } from '../../tripEssentials.ts';
import { decodeSharePlanHash, encodeSharePlanUrl } from '../../sharePlan.ts';
import type { BagSpec, GearItem, PlacedItem } from '../../../types/packing.ts';
import {
  alignPlacementInPocket,
  buildPackingCsv,
  buildPackingMarkdown,
  compactPocketPlacements,
  compareStrategies,
  computeDropPreview,
  computeMagneticSnap,
  computeMetrics,
  computePackingSuggestions,
  computeRotatedExtents,
  detectCollisions,
  dropItemToSurfaceDetailed,
  findNearestValidPlacement,
  getEffectiveSize,
  getEmptyBagCenterOfMass,
  nudgePlacement,
  placeUnpackedItemInPocket,
  placementsActuallyOverlap,
  rotatePlacement90,
  run3DBinPacking,
  swapPlacementsPositions,
  validateLockedPlacements,
  validatePocketGeometry,
} from '../../binPacking.ts';
import {
  formatItemWeight,
  formatLengthTriplet,
  formatTotalWeight,
  formatVolume,
  fromDisplayLength,
  fromDisplaySmallWeight,
  toDisplayLength,
  toDisplaySmallWeight,
} from '../../units.ts';
import {
  applyDragMove,
  commitHistorySnapshot,
  finishDragTransaction,
  type DragHistoryState,
} from '../../dragSession.ts';
import {
  createConcurrencyGuard,
  createRateLimiter,
  resolveTrustedClientIp,
} from '../../serverGuards.ts';
import { parseWorkspaceSnapshot } from '../../workspaceStorage.ts';

function makeBag(overrides: Partial<BagSpec> = {}): BagSpec {
  return {
    id: 'test-bag',
    name: 'Test Bag',
    style: 'backpack',
    width: 32,
    height: 42,
    depth: 22,
    wallThicknessCm: 0.5,
    emptyWeightG: 1000,
    maxWeightG: 10000,
    shellColor: '#334155',
    accentColor: '#EA580C',
    pockets: [
      {
        id: 'main',
        name: 'Main',
        type: 'main',
        width: 30,
        height: 40,
        depth: 18,
        offsetX: 0,
        offsetY: 1,
        offsetZ: 0,
        color: '#3B82F6',
        accessPriority: 4,
      },
    ],
    ...overrides,
  };
}

function makeItem(overrides: Partial<GearItem> = {}): GearItem {
  return {
    id: 'item-a',
    name: 'Item A',
    category: 'gear',
    shape: 'box',
    width: 10,
    height: 10,
    depth: 10,
    weightG: 500,
    color: '#2563EB',
    allowRotation: true,
    keepUpright: false,
    fragile: false,
    compressible: false,
    compressionRatio: 0,
    preferredPocketId: 'auto',
    quantity: 1,
    ...overrides,
  };
}

test('exact fit inside pocket is accepted with zero violations', () => {
  const bag = makeBag();
  const item = makeItem({ id: 'exact', width: 30, height: 40, depth: 18 });
  const placement: PlacedItem = {
    instanceId: 'exact',
    itemId: 'exact',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: 0, y: 21, z: 0 },
    baseSize: { x: 30, y: 40, z: 18 },
    size: { x: 30, y: 40, z: 18 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: false,
    compressed: false,
  };
  const report = detectCollisions([placement], bag, new Map([[item.id, item]]));
  assert.equal(report.status, 'valid');
  assert.equal(report.totalIssues, 0);
});

test('item exceeding pocket by 0.1 cm is flagged', () => {
  const bag = makeBag();
  const item = makeItem({ id: 'over', width: 30.2, height: 10, depth: 10 });
  const placement: PlacedItem = {
    instanceId: 'over',
    itemId: 'over',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: 0, y: 6, z: 0 },
    baseSize: { x: 30.2, y: 10, z: 10 },
    size: { x: 30.2, y: 10, z: 10 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: false,
    compressed: false,
  };
  const report = detectCollisions([placement], bag, new Map([[item.id, item]]));
  assert.equal(report.status, 'invalid');
  assert.ok(report.boundaries.some((b) => b.scope === 'pocket'));
});

test('two items touching at a face produce no collision', () => {
  const bag = makeBag();
  const a = makeItem({ id: 'a', width: 10, height: 10, depth: 10 });
  const b = makeItem({ id: 'b', width: 10, height: 10, depth: 10 });
  const pA: PlacedItem = {
    instanceId: 'a',
    itemId: 'a',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: -5, y: 6, z: 0 },
    size: { x: 10, y: 10, z: 10 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: false,
    compressed: false,
  };
  const pB: PlacedItem = {
    ...pA,
    instanceId: 'b',
    itemId: 'b',
    position: { x: 5, y: 6, z: 0 },
  };
  const report = detectCollisions([pA, pB], bag, new Map([[a.id, a], [b.id, b]]));
  assert.equal(report.pairs.length, 0);
  assert.equal(report.status, 'valid');
});

test('two items overlapping by 0.1 cm produce a collision', () => {
  const bag = makeBag();
  const a = makeItem({ id: 'a', width: 10, height: 10, depth: 10 });
  const b = makeItem({ id: 'b', width: 10, height: 10, depth: 10 });
  const pA: PlacedItem = {
    instanceId: 'a',
    itemId: 'a',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: -5, y: 6, z: 0 },
    size: { x: 10, y: 10, z: 10 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: false,
    compressed: false,
  };
  const pB: PlacedItem = {
    ...pA,
    instanceId: 'b',
    itemId: 'b',
    position: { x: 4.9, y: 6, z: 0 },
  };
  const report = detectCollisions([pA, pB], bag, new Map([[a.id, a], [b.id, b]]));
  assert.equal(report.pairs.length, 1);
  assert.equal(report.status, 'invalid');
});

test('overlapping pockets are reported AND solver prevents cross-pocket collisions', () => {
  const bag = makeBag({
    width: 40,
    depth: 22,
    pockets: [
      {
        id: 'p1',
        name: 'Pocket 1',
        type: 'main',
        width: 22,
        height: 20,
        depth: 14,
        offsetX: -4,
        offsetY: 1,
        offsetZ: 0,
        color: '#3B82F6',
        accessPriority: 4,
      },
      {
        id: 'p2',
        name: 'Pocket 2',
        type: 'front',
        width: 22,
        height: 20,
        depth: 14,
        offsetX: 4,
        offsetY: 1,
        offsetZ: 0,
        color: '#EA580C',
        accessPriority: 2,
      },
    ],
  });
  const pIssues = validatePocketGeometry(bag);
  assert.ok(pIssues.issues.some((i) => i.kind === 'pocket_overlap'));

  const items = [
    makeItem({ id: 'i1', width: 18, height: 14, depth: 12, preferredPocketId: 'p1' }),
    makeItem({ id: 'i2', width: 18, height: 14, depth: 12, preferredPocketId: 'p2' }),
  ];
  const resDefault = run3DBinPacking(bag, items, { strategy: 'volume', applyCompression: false });
  assert.deepEqual(resDefault.excludedPocketIds.sort(), ['p1', 'p2']);
  assert.equal(resDefault.placements.length, 0);
  assert.ok(resDefault.pocketIssues.length >= 1);

  const resAllowed = run3DBinPacking(bag, items, {
    strategy: 'volume',
    applyCompression: false,
    allowInvalidPockets: true,
  });
  assert.equal(resAllowed.collisions.pairs.length, 0);
  assert.equal(resAllowed.collisions.boundaries.length, 0);
  assert.ok(resAllowed.pocketIssues.length >= 1);
});

test('pocket extending outside bag interior is flagged', () => {
  const bag = makeBag({
    width: 30,
    pockets: [
      {
        id: 'main',
        name: 'Overflowing Main',
        type: 'main',
        width: 28,
        height: 30,
        depth: 12,
        offsetX: 5, // right edge = 19 > interior maxX 14.5
        offsetY: 1,
        offsetZ: 0,
        color: '#3B82F6',
        accessPriority: 4,
      },
    ],
  });
  const check = validatePocketGeometry(bag);
  assert.ok(check.issues.some((i) => i.kind === 'envelope_overflow' && i.pocketId === 'main'));
});

test('locked item whose dimensions changed is rejected as a conflict instead of trusted', () => {
  const bag = makeBag();
  const resizedItem = makeItem({ id: 'cube', name: 'Cube', width: 20, height: 10, depth: 10 });
  const staleLocked: PlacedItem = {
    instanceId: 'cube',
    itemId: 'cube',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: 0, y: 6, z: 0 },
    baseSize: { x: 10, y: 10, z: 10 },
    size: { x: 10, y: 10, z: 10 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: true,
    compressed: false,
  };
  const { validLocked, conflicts } = validateLockedPlacements([staleLocked], bag, [resizedItem], false);
  assert.equal(validLocked.length, 0);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].reason, 'dimension_mismatch');
});

test('gravity drop does NOT rest on an item from a different pocket', () => {
  const bag = makeBag({
    pockets: [
      {
        id: 'p1',
        name: 'Lower',
        type: 'main',
        width: 20,
        height: 30,
        depth: 12,
        offsetX: 0,
        offsetY: 1,
        offsetZ: 0,
        color: '#3B82F6',
        accessPriority: 4,
      },
      {
        id: 'p2',
        name: 'Upper',
        type: 'front',
        width: 20,
        height: 30,
        depth: 12,
        offsetX: 0,
        offsetY: 1,
        offsetZ: 0,
        color: '#EA580C',
        accessPriority: 2,
      },
    ],
  });
  const lowerOtherPocket: PlacedItem = {
    instanceId: 'other',
    itemId: 'other',
    copyIndex: 1,
    pocketId: 'p1',
    position: { x: 0, y: 6, z: 0 },
    size: { x: 10, y: 10, z: 10 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: false,
    compressed: false,
  };
  const upperItem: PlacedItem = {
    instanceId: 'dropper',
    itemId: 'dropper',
    copyIndex: 1,
    pocketId: 'p2',
    position: { x: 0, y: 20, z: 0 },
    size: { x: 10, y: 8, z: 10 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 2,
    locked: false,
    compressed: false,
  };
  const dropped = dropItemToSurfaceDetailed(upperItem, [lowerOtherPocket, upperItem], bag);
  // Because p1 item is a separate pocket, drop detects global collision with p1 and rejects!
  assert.equal(dropped.valid, false);
});

test('rotating a cylinder bottle updates its true base-preserving AABB extents', () => {
  const bottle: PlacedItem = {
    instanceId: 'bottle',
    itemId: 'bottle',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: 0, y: 13, z: 0 },
    baseSize: { x: 7.4, y: 24, z: 7.4 },
    size: { x: 7.4, y: 24, z: 7.4 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: false,
    compressed: false,
  };
  const tipped = rotatePlacement90(bottle, 'x');
  assert.deepEqual(tipped.baseSize, { x: 7.4, y: 24, z: 7.4 });
  assert.deepEqual(tipped.size, computeRotatedExtents(bottle.baseSize!, { x: 90, y: 0, z: 0 }));
  assert.equal(tipped.size.y, 7.4);
  assert.equal(tipped.size.z, 24);
});

test('fragile items are never compressed and cannot have heavy items stacked on them', () => {
  const fragileItem = makeItem({
    id: 'frag',
    name: 'Camera',
    width: 16,
    height: 12,
    depth: 12,
    weightG: 600,
    fragile: true,
    compressible: true,
    compressionRatio: 0.3,
  });
  assert.deepEqual(getEffectiveSize(fragileItem, true), { x: 16, y: 12, z: 12 });

  const bag = makeBag({
    pockets: [
      {
        id: 'main',
        name: 'Tall Narrow',
        type: 'main',
        width: 18,
        height: 40,
        depth: 14,
        offsetX: 0,
        offsetY: 1,
        offsetZ: 0,
        color: '#3B82F6',
        accessPriority: 4,
      },
    ],
  });
  const heavyItem = makeItem({
    id: 'heavy',
    name: 'Heavy Brick',
    width: 16,
    height: 12,
    depth: 12,
    weightG: 1500,
    fragile: false,
  });
  const res = run3DBinPacking(bag, [fragileItem, heavyItem], {
    strategy: 'volume',
    applyCompression: true,
  });
  assert.equal(res.collisions.fragileViolations.length, 0);
});

test('metrics derive unpacked instances even when omitted from saved state', () => {
  const bag = makeBag();
  const items = [
    makeItem({ id: 'a', width: 10, height: 10, depth: 10 }),
    makeItem({ id: 'b', width: 10, height: 10, depth: 10 }),
  ];
  const onlyA: PlacedItem = {
    instanceId: 'a',
    itemId: 'a',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: 0, y: 6, z: 0 },
    size: { x: 10, y: 10, z: 10 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: false,
    compressed: false,
  };
  const metrics = computeMetrics(bag, items, [onlyA]);
  assert.deepEqual(metrics.unpackedInstanceIds, ['b']);
  assert.equal(metrics.packedItemsCount, 1);
  assert.equal(metrics.totalItemsCount, 2);
});

test('all preset bags and strategies pass pocket geometry and produce zero collisions', () => {
  for (const bag of BAG_PRESETS) {
    const pVal = validatePocketGeometry(bag);
    assert.equal(
      pVal.issues.length,
      0,
      `Preset ${bag.id} had pocket issues: ${pVal.issues.map((i) => i.message).join('; ')}`
    );
    for (const strategy of ['volume', 'weight', 'access'] as const) {
      const res = run3DBinPacking(bag, DEFAULT_GEAR_ITEMS, { strategy, applyCompression: true });
      assert.equal(res.collisions.pairs.length, 0, `${bag.id}/${strategy} had item collisions`);
      assert.equal(
        res.collisions.boundaries.length,
        0,
        `${bag.id}/${strategy} had boundary violations`
      );
      assert.equal(
        res.collisions.fragileViolations.length,
        0,
        `${bag.id}/${strategy} had fragile stacking violations`
      );
      assert.equal(res.validationStatus, 'valid');
    }
  }
});

test('randomized property test: solver never emits overlapping or out-of-bounds items', () => {
  let seed = 42;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  const bag = BAG_PRESETS[0];

  for (let trial = 0; trial < 25; trial++) {
    const count = 4 + Math.floor(rand() * 8);
    const items: GearItem[] = Array.from({ length: count }, (_, idx) =>
      makeItem({
        id: `r_${trial}_${idx}`,
        name: `Rand ${idx}`,
        width: 5 + Math.round(rand() * 18),
        height: 4 + Math.round(rand() * 16),
        depth: 3 + Math.round(rand() * 10),
        weightG: 100 + Math.round(rand() * 1200),
        fragile: rand() < 0.25,
        compressible: rand() < 0.3,
        compressionRatio: 0.2,
        keepUpright: rand() < 0.2,
      })
    );
    const res = run3DBinPacking(bag, items, {
      strategy: (['volume', 'weight', 'access'] as const)[trial % 3],
      applyCompression: trial % 2 === 0,
    });
    assert.equal(res.collisions.pairs.length, 0);
    assert.equal(res.collisions.boundaries.length, 0);
    assert.equal(res.collisions.fragileViolations.length, 0);
  }
});

test('overhanging stacked item below 45% support triggers a stability warning', () => {
  const bag = makeBag();
  const base = makeItem({ id: 'base', name: 'Base', width: 10, height: 10, depth: 10 });
  const top = makeItem({ id: 'top', name: 'Overhang', width: 16, height: 6, depth: 10 });
  const pBase: PlacedItem = {
    instanceId: 'base',
    itemId: 'base',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: -5, y: 6, z: 0 },
    size: { x: 10, y: 10, z: 10 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: false,
    compressed: false,
  };
  const pTop: PlacedItem = {
    instanceId: 'top',
    itemId: 'top',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: 3, y: 14, z: 0 }, // overlaps base x=[-5..0] -> 5 cm out of 16 cm width (~31%)
    size: { x: 16, y: 6, z: 10 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 2,
    locked: false,
    compressed: false,
  };
  const report = detectCollisions([pBase, pTop], bag, new Map([[base.id, base], [top.id, top]]));
  assert.equal(report.status, 'warning');
  assert.equal(report.stabilityWarnings.length, 1);
  assert.ok(report.unstableIds.has('top'));
  assert.ok(report.stabilityWarnings[0].supportRatioPct < 45);
});

test('liquid within 1.5 cm of electronics in same pocket warns, separate pocket does not', () => {
  const bag = makeBag({
    pockets: [
      {
        id: 'main',
        name: 'Main',
        type: 'main',
        width: 28,
        height: 36,
        depth: 16,
        offsetX: 0,
        offsetY: 1,
        offsetZ: 0,
        color: '#3B82F6',
        accessPriority: 4,
      },
      {
        id: 'side',
        name: 'Side',
        type: 'side',
        external: true,
        width: 9,
        height: 22,
        depth: 9,
        offsetX: 20,
        offsetY: 1,
        offsetZ: 0,
        color: '#10B981',
        accessPriority: 1,
      },
    ],
  });
  const bottle = makeItem({
    id: 'liq',
    name: 'Bottle',
    category: 'liquids',
    shape: 'cylinder',
    width: 8,
    height: 20,
    depth: 8,
  });
  const camera = makeItem({
    id: 'cam',
    name: 'Camera',
    category: 'camera',
    width: 10,
    height: 10,
    depth: 10,
  });
  const map = new Map([[bottle.id, bottle], [camera.id, camera]]);

  const pLiqSame: PlacedItem = {
    instanceId: 'liq',
    itemId: 'liq',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: -5, y: 11, z: 0 },
    size: { x: 8, y: 20, z: 8 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: false,
    compressed: false,
  };
  const pCamSame: PlacedItem = {
    instanceId: 'cam',
    itemId: 'cam',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: 5, y: 6, z: 0 }, // gap = 1.0 cm <= 1.5 cm
    size: { x: 10, y: 10, z: 10 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 2,
    locked: false,
    compressed: false,
  };
  const warnReport = detectCollisions([pLiqSame, pCamSame], bag, map);
  assert.equal(warnReport.hazardWarnings.length, 1);
  assert.equal(warnReport.status, 'warning');

  const pLiqSide: PlacedItem = {
    ...pLiqSame,
    pocketId: 'side',
    position: { x: 20, y: 11, z: 0 },
  };
  const cleanReport = detectCollisions([pLiqSide, pCamSame], bag, map);
  assert.equal(cleanReport.hazardWarnings.length, 0);
  assert.equal(cleanReport.status, 'valid');
});

test('upright cylinder diagonal corner overlap is refined accurately', () => {
  // Two r=5 cylinders placed diagonally with center distance = sqrt(8^2 + 8^2) = 11.31 > 10
  // Their AABBs overlap by 2x2 cm in the corner, yet physically they clear by 1.31 cm.
  const boxA = { minX: -5, maxX: 5, minY: 0, maxY: 20, minZ: -5, maxZ: 5 };
  const boxB = { minX: 3, maxX: 13, minY: 0, maxY: 20, minZ: 3, maxZ: 13 };
  assert.equal(
    placementsActuallyOverlap(boxA, boxB, 'cylinder', 'cylinder', { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }),
    false
  );
  // Placed with center distance = 8 < 10 -> true overlap
  const boxC = { minX: 3, maxX: 13, minY: 0, maxY: 20, minZ: -5, maxZ: 5 };
  assert.equal(
    placementsActuallyOverlap(boxA, boxC, 'cylinder', 'cylinder', { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }),
    true
  );
});

test('compareStrategies returns all three modes with valid results on preset bag', () => {
  const entries = compareStrategies(BAG_PRESETS[0], DEFAULT_GEAR_ITEMS, {
    applyCompression: true,
    existingPlacements: [],
  });
  assert.equal(entries.length, 3);
  assert.deepEqual(
    entries.map((e) => e.strategy),
    ['volume', 'weight', 'access']
  );
  for (const e of entries) {
    assert.equal(e.validationStatus, 'valid');
    assert.equal(e.packedCount, e.totalCount);
  }
});

test('buildPackingMarkdown and buildPackingCsv export complete packing instructions', () => {
  const bag = BAG_PRESETS[0];
  const items = [
    makeItem({ id: 'doc', name: 'Passport, ID', fragile: true, width: 10, height: 14, depth: 1 }),
    makeItem({ id: 'huge', name: 'Unpackable Tent', width: 80, height: 40, depth: 40 }),
  ];
  const res = run3DBinPacking(bag, items, { strategy: 'volume', applyCompression: false });
  const md = buildPackingMarkdown(bag, items, res.placements, res.metrics, res.unpackedInstanceIds);
  assert.ok(md.includes(`# Packing Plan — ${bag.name}`));
  assert.ok(md.includes('Passport, ID'));
  assert.ok(md.includes('Fragile'));
  assert.ok(md.includes('Unpackable Tent'));

  const csv = buildPackingCsv(bag, items, res.placements);
  assert.ok(csv.startsWith('Step,Item,Category,Pocket,'));
  assert.ok(csv.includes('"Passport, ID"'));
});

test('locked placement with mismatched itemId or copyIndex is rejected as identity_mismatch', () => {
  const bag = makeBag();
  const laptop = makeItem({ id: 'laptop', name: 'Laptop', width: 28, height: 2, depth: 18, weightG: 1600 });
  const camera = makeItem({ id: 'camera', name: 'Camera', width: 10, height: 10, depth: 10, weightG: 500 });
  const spoofedItemId: PlacedItem = {
    instanceId: 'laptop',
    itemId: 'camera',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: 0, y: 6, z: 0 },
    baseSize: { x: 10, y: 10, z: 10 },
    size: { x: 10, y: 10, z: 10 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: true,
    compressed: false,
  };
  const mismatchedCopy = {
    ...spoofedItemId,
    itemId: 'laptop',
    copyIndex: 2,
    baseSize: { x: 28, y: 2, z: 18 },
    size: { x: 28, y: 2, z: 18 },
  };
  const res1 = validateLockedPlacements([spoofedItemId], bag, [laptop, camera], false);
  assert.equal(res1.validLocked.length, 0);
  assert.equal(res1.conflicts.length, 1);
  assert.equal(res1.conflicts[0].reason, 'identity_mismatch');

  const res2 = validateLockedPlacements([mismatchedCopy], bag, [laptop, camera], false);
  assert.equal(res2.validLocked.length, 0);
  assert.equal(res2.conflicts.length, 1);
  assert.equal(res2.conflicts[0].reason, 'identity_mismatch');
});

test('duplicate locked placements with identical instanceId are rejected even if non-overlapping', () => {
  const bag = makeBag();
  const cube = makeItem({ id: 'cube', name: 'Cube', width: 8, height: 8, depth: 8 });
  const first: PlacedItem = {
    instanceId: 'cube',
    itemId: 'cube',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: -8, y: 5, z: 0 },
    baseSize: { x: 8, y: 8, z: 8 },
    size: { x: 8, y: 8, z: 8 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: true,
    compressed: false,
  };
  const duplicate: PlacedItem = {
    ...first,
    position: { x: 8, y: 5, z: 0 },
    packOrder: 2,
  };
  const res = validateLockedPlacements([first, duplicate], bag, [cube], false);
  assert.equal(res.validLocked.length, 1);
  assert.equal(res.conflicts.length, 1);
  assert.equal(res.conflicts[0].reason, 'duplicate_instance');
});

test('bag maxWeightG marks invalid and preferredMaxWeightG marks warning', () => {
  const bag = makeBag({ emptyWeightG: 1000, maxWeightG: 3000, preferredMaxWeightG: 2200 });
  const light = makeItem({ id: 'light', width: 8, height: 8, depth: 8, weightG: 1000 });
  const mid = makeItem({ id: 'mid', width: 8, height: 8, depth: 8, weightG: 1500 });
  const heavy = makeItem({ id: 'heavy', width: 8, height: 8, depth: 8, weightG: 2500 });
  const p = (id: string, x: number): PlacedItem => ({
    instanceId: id,
    itemId: id,
    copyIndex: 1,
    pocketId: 'main',
    position: { x, y: 5, z: 0 },
    size: { x: 8, y: 8, z: 8 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: false,
    compressed: false,
  });
  const map = new Map([
    [light.id, light],
    [mid.id, mid],
    [heavy.id, heavy],
  ]);

  const ok = detectCollisions([p('light', 0)], bag, map);
  assert.equal(ok.weightLimitViolation, null);
  assert.equal(ok.status, 'valid');

  const warn = detectCollisions([p('mid', 0)], bag, map);
  assert.equal(warn.status, 'warning');
  assert.equal(warn.weightLimitViolation?.kind, 'preferred_weight');
  assert.equal(warn.weightLimitViolation?.severity, 'warning');
  assert.equal(warn.weightLimitViolation?.overByG, 300);

  const fail = detectCollisions([p('heavy', 0)], bag, map);
  assert.equal(fail.status, 'invalid');
  assert.equal(fail.weightLimitViolation?.kind, 'max_weight');
  assert.equal(fail.weightLimitViolation?.severity, 'invalid');
  assert.equal(fail.weightLimitViolation?.overByG, 500);
});

test('relocation refinement uses shared support scoring and avoids unstable overhangs', () => {
  const bag = makeBag({
    width: 32,
    height: 42,
    depth: 22,
    pockets: [
      {
        id: 'main',
        name: 'Main',
        type: 'main',
        width: 30,
        height: 24,
        depth: 12,
        offsetX: 0,
        offsetY: 1,
        offsetZ: 0,
        color: '#3B82F6',
        accessPriority: 4,
      },
    ],
  });
  const items = [
    makeItem({ id: 'base', width: 10, height: 10, depth: 10, weightG: 800, allowRotation: false }),
    makeItem({ id: 'wide', width: 18, height: 8, depth: 10, weightG: 600, allowRotation: false }),
    makeItem({ id: 'cap', width: 10, height: 10, depth: 10, weightG: 400, allowRotation: false }),
  ];
  const res = run3DBinPacking(bag, items, { strategy: 'volume', applyCompression: false });
  assert.equal(res.placements.length, 3);
  assert.equal(res.collisions.stabilityWarnings.length, 0);
  assert.equal(res.validationStatus, 'valid');
});

test('overflowing pockets are excluded from automatic packing by default', () => {
  const bag = makeBag({
    width: 30,
    depth: 20,
    pockets: [
      {
        id: 'good',
        name: 'Good Pocket',
        type: 'main',
        width: 12,
        height: 20,
        depth: 14,
        offsetX: -8, // [-14, -2]: valid and disjoint from bad pocket
        offsetY: 1,
        offsetZ: 0,
        color: '#3B82F6',
        accessPriority: 3,
      },
      {
        id: 'bad',
        name: 'Overflow Pocket',
        type: 'front',
        width: 20,
        height: 20,
        depth: 12,
        offsetX: 10, // [0, 20]: exceeds bag interior maxX = 14.5, does not overlap good
        offsetY: 1,
        offsetZ: 0,
        color: '#EA580C',
        accessPriority: 5,
      },
    ],
  });
  const item = makeItem({ id: 'gear', width: 10, height: 10, depth: 10 });
  const res = run3DBinPacking(bag, [item], { strategy: 'access', applyCompression: false });
  assert.ok(res.excludedPocketIds.includes('bad'));
  assert.equal(res.placements.length, 1);
  assert.equal(res.placements[0].pocketId, 'good');
});

test('drag session preserves final move synchronously and keeps pre-drag undo snapshot', () => {
  const initial: PlacedItem[] = [
    {
      instanceId: 'a',
      itemId: 'a',
      copyIndex: 1,
      pocketId: 'main',
      position: { x: 0, y: 5, z: 0 },
      size: { x: 8, y: 8, z: 8 },
      rotationDeg: { x: 0, y: 0, z: 0 },
      packOrder: 1,
      locked: false,
      compressed: false,
    },
  ];
  let state: DragHistoryState = {
    current: initial,
    history: [initial],
    historyIndex: 0,
    dragStartSnapshot: null,
  };
  state = applyDragMove(state, 'a', { x: 3, y: 5, z: 0 }, 'main');
  state = applyDragMove(state, 'a', { x: 7, y: 5, z: -2 }, 'main');
  const finished = finishDragTransaction(state);
  assert.equal(finished.committed, true);
  assert.deepEqual(finished.state.current[0].position, { x: 7, y: 5, z: -2 });
  assert.equal(finished.state.history.length, 2);
  assert.equal(finished.state.historyIndex, 1);
  assert.deepEqual(finished.state.history[0][0].position, { x: 0, y: 5, z: 0 });

  const afterOtherCommit = commitHistorySnapshot(finished.state, [
    { ...finished.state.current[0], locked: true },
  ]);
  assert.equal(afterOtherCommit.history.length, 3);
  assert.equal(afterOtherCommit.current[0].locked, true);
});

test('concurrency guard holds timed-out slot until underlying promise settles', async () => {
  const guard = createConcurrencyGuard(1);
  const release = guard.tryAcquire();
  assert.ok(release);
  assert.equal(guard.getInFlight(), 1);

  let resolveWork!: () => void;
  const underlyingWork = new Promise<void>((resolve) => {
    resolveWork = resolve;
  });
  underlyingWork.finally(() => release());

  // Simulate caller timing out before underlyingWork resolves
  await assert.rejects(
    Promise.race([
      underlyingWork,
      new Promise<void>((_, reject) => setTimeout(() => reject(new Error('timeout')), 10)),
    ]),
    /timeout/
  );

  // Slot MUST remain occupied while underlyingWork is still running
  assert.equal(guard.getInFlight(), 1);
  assert.equal(guard.tryAcquire(), null);

  resolveWork();
  await underlyingWork;
  await Promise.resolve();

  // Released cleanly once settled; calling release again is a no-op
  release();
  assert.equal(guard.getInFlight(), 0);
  const reacquired = guard.tryAcquire();
  assert.ok(reacquired);
  reacquired();
});

test('resolveTrustedClientIp respects bounded proxy hops and ignores spoofed headers', () => {
  assert.equal(
    resolveTrustedClientIp({
      remoteAddress: '10.0.0.1',
      xForwardedFor: '1.2.3.4, 198.51.100.22',
      trustProxyHops: 1,
    }),
    '198.51.100.22'
  );
  assert.equal(
    resolveTrustedClientIp({
      remoteAddress: '10.0.0.1',
      xForwardedFor: '9.9.9.9, 203.0.113.5, 198.51.100.22',
      trustProxyHops: 2,
    }),
    '203.0.113.5'
  );
  assert.equal(
    resolveTrustedClientIp({
      remoteAddress: '10.0.0.1',
      xForwardedFor: '1.2.3.4, 198.51.100.22',
      trustProxyHops: 0,
    }),
    '10.0.0.1'
  );
});

test('custom emptyBagCog shifts modeled empty-bag and global center of mass', () => {
  const defaultBag = makeBag({ width: 30, height: 50, depth: 20, emptyWeightG: 2000 });
  assert.deepEqual(getEmptyBagCenterOfMass(defaultBag), { x: 0, y: 24, z: -3.6 });

  const customBag = makeBag({
    width: 30,
    height: 50,
    depth: 20,
    emptyWeightG: 2000,
    emptyBagCog: { x: 0.4, y: 0.3, z: -0.6 },
  });
  assert.deepEqual(getEmptyBagCenterOfMass(customBag), { x: 6, y: 15, z: -6 });
  const m = computeMetrics(customBag, [], []);
  assert.deepEqual(m.cogCm, { x: 6, y: 15, z: -6 });
});

test('randomized rotated mixed-shape items pack without overlaps or boundary violations', () => {
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  const shapes = ['box', 'cylinder', 'capsule', 'flat'] as const;
  const bag = BAG_PRESETS[0];

  for (let trial = 0; trial < 15; trial++) {
    const items: GearItem[] = Array.from({ length: 8 }, (_, idx) => {
      const shape = shapes[(trial + idx) % shapes.length];
      return makeItem({
        id: `rot_${trial}_${idx}`,
        shape,
        width: 5 + Math.round(rand() * 14),
        height: shape === 'flat' ? 2 + Math.round(rand() * 3) : 6 + Math.round(rand() * 14),
        depth: 4 + Math.round(rand() * 10),
        allowRotation: true,
        keepUpright: false,
        fragile: rand() < 0.2,
      });
    });
    const res = run3DBinPacking(bag, items, { strategy: 'volume', applyCompression: true });
    assert.equal(res.collisions.pairs.length, 0);
    assert.equal(res.collisions.boundaries.length, 0);
    assert.equal(res.collisions.fragileViolations.length, 0);
  }
});

test('multi-quantity cargo and extreme loads enforce maxWeightG and preferredMaxWeightG', () => {
  const bag = makeBag({
    emptyWeightG: 1000,
    maxWeightG: 10000,
    preferredMaxWeightG: 6000,
    width: 40,
    height: 40,
    depth: 30,
    pockets: [
      {
        id: 'main',
        name: 'Main',
        type: 'main',
        width: 36,
        height: 36,
        depth: 26,
        offsetX: 0,
        offsetY: 1,
        offsetZ: 0,
        color: '#3B82F6',
        accessPriority: 4,
      },
    ],
  });
  const heavyBlocks = makeItem({
    id: 'plate',
    width: 8,
    height: 8,
    depth: 8,
    weightG: 3000,
    quantity: 4, // 12 kg cargo + 1 kg bag = 13 kg > 10 kg max
  });
  const res = run3DBinPacking(bag, [heavyBlocks], { strategy: 'weight', applyCompression: false });
  assert.equal(res.placements.length, 4);
  assert.equal(res.validationStatus, 'invalid');
  assert.equal(res.collisions.weightLimitViolation?.kind, 'max_weight');
  assert.equal(res.collisions.weightLimitViolation?.overByG, 3000);
});

test('proxy IP parsing handles direct access, multiple proxies, and malformed headers', () => {
  assert.equal(
    resolveTrustedClientIp({ remoteAddress: '127.0.0.1', xForwardedFor: undefined, trustProxyHops: 1 }),
    '127.0.0.1'
  );
  assert.equal(
    resolveTrustedClientIp({
      remoteAddress: '10.0.0.1',
      xForwardedFor: ' , not-an-ip , 203.0.113.9',
      trustProxyHops: 2,
    }),
    '10.0.0.1'
  );
  assert.equal(
    resolveTrustedClientIp({
      remoteAddress: '10.0.0.1',
      xForwardedFor: ['1.1.1.1', '198.51.100.7, 198.51.100.8'],
      trustProxyHops: 2,
    }),
    '198.51.100.7'
  );
});

test('rate limiter bounds high-cardinality IP keys and resets on fresh instance', () => {
  const limiter = createRateLimiter({ windowMs: 60_000, maxRequests: 2, maxBuckets: 20 });
  const t0 = 1_000_000;
  for (let i = 0; i < 100; i++) {
    assert.equal(limiter.allow(`203.0.113.${i}`, t0), true);
  }
  assert.ok(limiter.getBucketCount() <= 20);

  // Per-IP cap enforced for a recently seen IP
  assert.equal(limiter.allow('203.0.113.99', t0 + 100), true);
  assert.equal(limiter.allow('203.0.113.99', t0 + 200), false);

  // Fresh instance simulates process restart (in-memory state cleared)
  const restarted = createRateLimiter({ windowMs: 60_000, maxRequests: 2, maxBuckets: 20 });
  assert.equal(restarted.allow('203.0.113.99', t0 + 200), true);
});

test('repeated timeouts keep guard full and rejected model promises release slots', async () => {
  const guard = createConcurrencyGuard(2);
  const rel1 = guard.tryAcquire();
  const rel2 = guard.tryAcquire();
  assert.ok(rel1 && rel2);
  assert.equal(guard.tryAcquire(), null);

  let rejectFirst!: (err: Error) => void;
  let resolveSecond!: () => void;
  const p1 = new Promise<void>((_, rej) => {
    rejectFirst = rej;
  });
  const p2 = new Promise<void>((res) => {
    resolveSecond = res;
  });
  p1.catch(() => {}).finally(rel1);
  p2.finally(rel2);

  // Simulate both callers timing out
  await assert.rejects(
    Promise.race([p1, new Promise<void>((_, rej) => setTimeout(() => rej(new Error('timeout')), 5))]),
    /timeout/
  );
  await assert.rejects(
    Promise.race([p2, new Promise<void>((_, rej) => setTimeout(() => rej(new Error('timeout')), 5))]),
    /timeout/
  );
  assert.equal(guard.getInFlight(), 2);
  assert.equal(guard.tryAcquire(), null);

  // One rejects, one resolves -> both slots cleanly released
  rejectFirst(new Error('upstream failed'));
  resolveSecond();
  await Promise.allSettled([p1, p2]);
  await Promise.resolve();
  assert.equal(guard.getInFlight(), 0);
});

test('parseWorkspaceSnapshot rejects corrupt or outdated localStorage payloads safely', () => {
  assert.equal(parseWorkspaceSnapshot(null), null);
  assert.equal(parseWorkspaceSnapshot('{not valid json'), null);
  assert.equal(parseWorkspaceSnapshot(JSON.stringify({ version: 0, bag: {} })), null);
  assert.equal(
    parseWorkspaceSnapshot(
      JSON.stringify({
        bag: { ...makeBag(), pockets: [{ id: 'bad' }] },
        items: [],
      })
    ),
    null
  );
  const validRaw = JSON.stringify({
    bag: makeBag(),
    items: [makeItem({ id: 'a' }), makeItem({ id: 'b' })],
    placements: [
      {
        instanceId: 'a',
        itemId: 'a',
        copyIndex: 1,
        pocketId: 'main',
        position: { x: 0, y: 6, z: 0 },
        size: { x: 10, y: 10, z: 10 },
        rotationDeg: { x: 0, y: 0, z: 0 },
        packOrder: 1,
        locked: false,
        compressed: false,
      },
    ],
    strategy: 'weight',
    applyCompression: false,
    snapshots: [],
  });
  const parsed = parseWorkspaceSnapshot(validRaw);
  assert.ok(parsed);
  assert.equal(parsed.strategy, 'weight');
  assert.deepEqual(parsed.unpackedInstanceIds, ['b']);
});

test('performance smoke test: 50, 100, and 250 item instances run cleanly without overlaps', () => {
  const bag = makeBag({
    width: 60,
    height: 60,
    depth: 50,
    maxWeightG: 50000,
    pockets: [
      {
        id: 'main',
        name: 'Cargo Bay',
        type: 'main',
        width: 56,
        height: 56,
        depth: 46,
        offsetX: 0,
        offsetY: 1,
        offsetZ: 0,
        color: '#3B82F6',
        accessPriority: 4,
      },
    ],
  });

  for (const count of [50, 100, 250]) {
    // Expand across multiple GearItem entries (each quantity <= 10)
    const items: GearItem[] = Array.from({ length: Math.ceil(count / 10) }, (_, idx) =>
      makeItem({
        id: `perf_${count}_${idx}`,
        width: 6,
        height: 5,
        depth: 5,
        weightG: 100,
        quantity: Math.min(10, count - idx * 10),
      })
    );
    const start = performance.now();
    const res = run3DBinPacking(bag, items, { strategy: 'volume', applyCompression: false });
    const elapsedMs = performance.now() - start;

    assert.equal(res.collisions.pairs.length, 0, `${count} instances produced overlaps`);
    assert.equal(res.collisions.boundaries.length, 0, `${count} instances overflowed bounds`);
    assert.equal(res.metrics.totalItemsCount, count);
    assert.ok(elapsedMs < 15_000, `${count} instances took too long: ${elapsedMs.toFixed(1)} ms`);
  }
});

test('tapered pocket opening flags wide upper items and solver avoids tapered mouth overflow', () => {
  const bag = makeBag({
    pockets: [
      {
        id: 'main',
        name: 'Tapered Main',
        type: 'main',
        width: 24,
        height: 30,
        depth: 16,
        topTaperCm: 8, // top opening narrows to 16 x 8 cm
        offsetX: 0,
        offsetY: 1,
        offsetZ: 0,
        color: '#3B82F6',
        accessPriority: 4,
      },
    ],
  });
  const wideTop = makeItem({ id: 'wide', width: 22, height: 28, depth: 12, allowRotation: false });
  const badPlacement: PlacedItem = {
    instanceId: 'wide',
    itemId: 'wide',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: 0, y: 15, z: 0 }, // maxY=29 near top opening where pocket is ~16.5 cm wide
    size: { x: 22, y: 28, z: 12 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: false,
    compressed: false,
  };
  const report = detectCollisions([badPlacement], bag, new Map([[wideTop.id, wideTop]]));
  assert.equal(report.status, 'invalid');
  assert.ok(report.boundaries.some((b) => b.scope === 'pocket_taper'));

  const solved = run3DBinPacking(bag, [wideTop], { strategy: 'volume', applyCompression: false });
  assert.equal(solved.placements.length, 0);
});

test('upright cylinder/capsule vs box corner overlap is refined accurately', () => {
  // Upright cylinder centered at (0,0) with r=5, box corner at (4,4) -> dist = sqrt(32) = 5.66 > 5
  const cyl = { minX: -5, maxX: 5, minY: 0, maxY: 20, minZ: -5, maxZ: 5 };
  const boxClear = { minX: 4, maxX: 12, minY: 0, maxY: 12, minZ: 4, maxZ: 12 };
  assert.equal(
    placementsActuallyOverlap(cyl, boxClear, 'cylinder', 'box', { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }),
    false
  );
  assert.equal(
    placementsActuallyOverlap(cyl, boxClear, 'capsule', 'box', { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }),
    false
  );
  // Box penetrating side at x=3 -> dist = 3 < 5
  const boxHit = { minX: 3, maxX: 12, minY: 0, maxY: 12, minZ: -2, maxZ: 2 };
  assert.equal(
    placementsActuallyOverlap(cyl, boxHit, 'cylinder', 'box', { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }),
    true
  );
});

test('clearanceBufferCm enforces spacing gap between packed items', () => {
  const bag = makeBag({ clearanceBufferCm: 0.8 });
  const items = [
    makeItem({ id: 'c1', width: 10, height: 10, depth: 10 }),
    makeItem({ id: 'c2', width: 10, height: 10, depth: 10 }),
  ];
  const res = run3DBinPacking(bag, items, { strategy: 'volume', applyCompression: false });
  assert.equal(res.placements.length, 2);
  const [a, b] = res.placements;
  const dx = Math.max(0, Math.abs(a.position.x - b.position.x) - (a.size.x + b.size.x) / 2);
  const dy = Math.max(0, Math.abs(a.position.y - b.position.y) - (a.size.y + b.size.y) / 2);
  const dz = Math.max(0, Math.abs(a.position.z - b.position.z) - (a.size.z + b.size.z) / 2);
  const gap = Math.hypot(dx, dy, dz);
  assert.ok(gap >= 0.75, `Expected >= 0.75 cm clearance gap, got ${gap}`);
});

test('findNearestValidPlacement resolves a colliding item to a valid non-overlapping spot', () => {
  const bag = makeBag();
  const a = makeItem({ id: 'a', width: 10, height: 10, depth: 10 });
  const b = makeItem({ id: 'b', width: 10, height: 10, depth: 10 });
  const pA: PlacedItem = {
    instanceId: 'a',
    itemId: 'a',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: -8, y: 6, z: 0 },
    size: { x: 10, y: 10, z: 10 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: true,
    compressed: false,
  };
  const pBColliding: PlacedItem = {
    ...pA,
    instanceId: 'b',
    itemId: 'b',
    position: { x: -6, y: 6, z: 0 },
    locked: false,
  };
  const map = new Map([[a.id, a], [b.id, b]]);
  const fixed = findNearestValidPlacement(pBColliding, [pA, pBColliding], bag, map);
  assert.equal(fixed.valid, true);
  const after = detectCollisions([pA, fixed.placement], bag, map);
  assert.equal(after.pairs.length, 0);
  assert.equal(after.boundaries.length, 0);
});

test('evaluateAirlineCompliance accounts for soft-bag bulgeAllowanceCm and weight limits', () => {
  const bag = makeBag({ width: 35, height: 54, depth: 22, bulgeAllowanceCm: 3 }); // effective 54x35x25
  const iata = AIRLINE_POLICIES.find((p) => p.id === 'iata-carry')!;
  const resBulged = evaluateAirlineCompliance(bag, 6500, iata);
  assert.equal(resBulged.dimsPass, false); // 25 > 23

  const slimBag = makeBag({ width: 35, height: 54, depth: 20, bulgeAllowanceCm: 2 }); // effective 54x35x22
  const resPass = evaluateAirlineCompliance(slimBag, 6500, iata);
  assert.equal(resPass.pass, true);

  const lufthansa = AIRLINE_POLICIES.find((p) => p.id === 'lufthansa-carry')!; // 8 kg max
  const resHeavy = evaluateAirlineCompliance(slimBag, 9200, lufthansa);
  assert.equal(resHeavy.dimsPass, true);
  assert.equal(resHeavy.weightPass, false);
  assert.equal(resHeavy.weightOverG, 1200);
});

test('all reusable trip templates pack cleanly onto the carry-on preset without errors', () => {
  const bag = BAG_PRESETS[0];
  for (const tpl of TRIP_TEMPLATES) {
    const res = run3DBinPacking(bag, tpl.items, { strategy: 'volume', applyCompression: true });
    assert.equal(res.collisions.pairs.length, 0, `${tpl.id} had overlaps`);
    assert.equal(res.collisions.boundaries.length, 0, `${tpl.id} overflowed bounds`);
    assert.equal(res.collisions.fragileViolations.length, 0, `${tpl.id} broke fragile rule`);
  }
});

test('gravity drop rejects items that overflow a pocket approximate tapered opening', () => {
  const bag = makeBag({
    pockets: [
      {
        id: 'main',
        name: 'Tapered Top',
        type: 'main',
        width: 24,
        height: 30,
        depth: 16,
        topTaperCm: 8, // narrows to 16 x 8 at top
        offsetX: 0,
        offsetY: 1,
        offsetZ: 0,
        color: '#3B82F6',
        accessPriority: 4,
      },
    ],
  });
  const tallWide = makeItem({ id: 'tw', width: 22, height: 28, depth: 10 });
  const floating: PlacedItem = {
    instanceId: 'tw',
    itemId: 'tw',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: 0, y: 16, z: 0 },
    size: { x: 22, y: 28, z: 10 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: false,
    compressed: false,
  };
  const dropped = dropItemToSurfaceDetailed(floating, [floating], bag, new Map([[tallWide.id, tallWide]]));
  assert.equal(dropped.valid, false);
  assert.match(dropped.reason ?? '', /tapered opening/i);
});

test('gravity drop uses shape-aware collision for upright cylinder near box corner', () => {
  const bag = makeBag();
  const boxItem = makeItem({ id: 'box', name: 'Box', shape: 'box', width: 10, height: 12, depth: 10 });
  const cylItem = makeItem({
    id: 'cyl',
    name: 'Bottle',
    shape: 'cylinder',
    width: 8,
    height: 18,
    depth: 8,
  });
  const pBox: PlacedItem = {
    instanceId: 'box',
    itemId: 'box',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: -5, y: 7, z: -4 }, // occupies x=[-10..0], z=[-9..1]
    size: { x: 10, y: 12, z: 10 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: true,
    compressed: false,
  };
  // Cylinder (r=4) centered at (3.5, 4.5): x in [-0.5..7.5], z in [0.5..8.5] inside pocket [-15..15] x [-9..9].
  // AABBs overlap on [-0.5..0] x [0.5..1], yet center-to-corner distance is hypot(3.5, 3.5) = 4.95 > 4!
  const pCyl: PlacedItem = {
    instanceId: 'cyl',
    itemId: 'cyl',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: 3.5, y: 25, z: 4.5 },
    size: { x: 8, y: 18, z: 8 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 2,
    locked: false,
    compressed: false,
  };
  const map = new Map([
    [boxItem.id, boxItem],
    [cylItem.id, cylItem],
  ]);
  const dropped = dropItemToSurfaceDetailed(pCyl, [pBox, pCyl], bag, map);
  assert.equal(dropped.valid, true);
  assert.equal(dropped.placement.position.y, 10); // clears box corner and settles on pocket floor (minY=1 + halfY=9)
});

test('findNearestValidPlacement enforces configured clearanceBufferCm', () => {
  const bag = makeBag({ clearanceBufferCm: 0.8 });
  const a = makeItem({ id: 'a', width: 10, height: 10, depth: 10 });
  const b = makeItem({ id: 'b', width: 10, height: 10, depth: 10 });
  const pA: PlacedItem = {
    instanceId: 'a',
    itemId: 'a',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: -8, y: 6, z: 0 },
    size: { x: 10, y: 10, z: 10 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: true,
    compressed: false,
  };
  const pBTooClose: PlacedItem = {
    ...pA,
    instanceId: 'b',
    itemId: 'b',
    position: { x: 2.2, y: 6, z: 0 }, // gap is 0.2 cm < required 0.8 cm
    locked: false,
  };
  const map = new Map([
    [a.id, a],
    [b.id, b],
  ]);
  const fixed = findNearestValidPlacement(pBTooClose, [pA, pBTooClose], bag, map);
  assert.equal(fixed.valid, true);
  const dx = Math.max(0, Math.abs(pA.position.x - fixed.placement.position.x) - 10);
  const dy = Math.max(0, Math.abs(pA.position.y - fixed.placement.position.y) - 10);
  const dz = Math.max(0, Math.abs(pA.position.z - fixed.placement.position.z) - 10);
  const gap = Math.hypot(dx, dy, dz);
  assert.ok(gap >= 0.79, `Expected >= 0.8 cm clearance gap, got ${gap}`);
});

test('findNearestValidPlacement locates narrow exact-face slot missed by a 1.5 cm grid', () => {
  // Pocket width 20.6 cm (x in [-10.3, 10.3]), box A width 10.1 cm flush left [-10.3, -0.2],
  // box B width 10.1 cm fits ONLY in [0.1, 10.2] (center x ~5.15..5.25), narrower than 1.5 cm step tolerance.
  const bag = makeBag({
    width: 24,
    height: 14,
    depth: 14,
    pockets: [
      {
        id: 'main',
        name: 'Tight Slot',
        type: 'main',
        width: 20.4,
        height: 10.4,
        depth: 10.4,
        offsetX: 0,
        offsetY: 1,
        offsetZ: 0,
        color: '#3B82F6',
        accessPriority: 4,
      },
    ],
  });
  const a = makeItem({ id: 'a', width: 10.1, height: 10.1, depth: 10.1 });
  const b = makeItem({ id: 'b', width: 10.1, height: 10.1, depth: 10.1 });
  const pA: PlacedItem = {
    instanceId: 'a',
    itemId: 'a',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: -5.15, y: 6.2, z: 0 }, // [-10.2, -0.1]
    size: { x: 10.1, y: 10.1, z: 10.1 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: true,
    compressed: false,
  };
  const pBOverlapping: PlacedItem = {
    ...pA,
    instanceId: 'b',
    itemId: 'b',
    position: { x: 0, y: 6.2, z: 0 },
    locked: false,
  };
  const map = new Map([
    [a.id, a],
    [b.id, b],
  ]);
  // Verify exact face slot succeeds: only ~0.3 cm horizontal slack in X!
  const fixed = findNearestValidPlacement(pBOverlapping, [pA, pBOverlapping], bag, map);
  assert.equal(fixed.valid, true);
  const after = detectCollisions([pA, fixed.placement], bag, map);
  assert.equal(after.pairs.length, 0);
  assert.equal(after.boundaries.length, 0);
});

test('unit conversions preserve canonical cm/g values across round-trips', () => {
  const cm = 30.48; // 12 in exact
  assert.equal(toDisplayLength(cm, 'imperial', 2), 12);
  assert.equal(fromDisplayLength(12, 'imperial'), 30.48);
  assert.equal(toDisplayLength(25.4, 'metric', 1), 25.4);
  assert.equal(fromDisplayLength(25.4, 'metric'), 25.4);

  const g = 454; // ~16.0 oz / ~1.00 lb
  assert.equal(toDisplaySmallWeight(g, 'imperial', 1), 16);
  assert.equal(fromDisplaySmallWeight(16, 'imperial'), 454);

  assert.equal(formatLengthTriplet(25.4, 50.8, 20.32, 'imperial'), '10×20×8 in');
  assert.equal(formatItemWeight(200, 'metric'), '200 g');
  assert.equal(formatItemWeight(1000, 'imperial'), '2.2 lb');
  assert.equal(formatTotalWeight(4536, 'imperial', 2), '10.00 lb');
  assert.equal(formatVolume(10, 'metric'), '10.0 L');
  assert.equal(formatVolume(10, 'imperial'), '610 in³');
});

test('computePackingSuggestions suggests removing heaviest item to clear overweight limit', () => {
  const bag = makeBag({ emptyWeightG: 1000, maxWeightG: 3000 });
  const light = makeItem({ id: 'light', name: 'Socks', width: 8, height: 6, depth: 6, weightG: 300 });
  const heavy = makeItem({ id: 'heavy', name: 'Laptop', width: 10, height: 10, depth: 4, weightG: 2200 });
  const items = [light, heavy];
  const res = run3DBinPacking(bag, items, { strategy: 'volume', applyCompression: false });
  assert.equal(res.collisions.weightLimitViolation?.kind, 'max_weight');
  const suggestions = computePackingSuggestions(
    bag,
    items,
    res.placements,
    res.collisions,
    res.unpackedInstanceIds,
    { strategy: 'volume', applyCompression: false }
  );
  const removeHeavy = suggestions.find((s) => s.kind === 'remove_heavy_item');
  assert.ok(removeHeavy);
  assert.equal(removeHeavy.itemId, 'heavy');
  assert.equal(removeHeavy.severity, 'critical');
});

test('computePackingSuggestions recommends enabling compression when it fits unpacked gear', () => {
  const bag = makeBag({
    pockets: [
      {
        id: 'main',
        name: 'Tight Main',
        type: 'main',
        width: 20,
        height: 20,
        depth: 10,
        offsetX: 0,
        offsetY: 1,
        offsetZ: 0,
        color: '#3B82F6',
        accessPriority: 4,
      },
    ],
  });
  // Without compression: 11 cm deep doesn't fit in 10 cm pocket. With 25% compression: ~8.25 cm fits!
  const jacket = makeItem({
    id: 'jacket',
    name: 'Puffer Jacket',
    category: 'apparel',
    width: 18,
    height: 18,
    depth: 11,
    compressible: true,
    compressionRatio: 0.25,
    allowRotation: false,
    keepUpright: true,
  });
  const res = run3DBinPacking(bag, [jacket], { strategy: 'volume', applyCompression: false });
  assert.equal(res.unpackedInstanceIds.length, 1);
  const suggestions = computePackingSuggestions(
    bag,
    [jacket],
    res.placements,
    res.collisions,
    res.unpackedInstanceIds,
    { strategy: 'volume', applyCompression: false }
  );
  assert.ok(suggestions.some((s) => s.kind === 'enable_compression'));
});

test('computePackingSuggestions recommends allowing rotation on blocked unrotated item', () => {
  const bag = makeBag({
    pockets: [
      {
        id: 'main',
        name: 'Wide Shallow',
        type: 'main',
        width: 25,
        height: 12,
        depth: 12,
        offsetX: 0,
        offsetY: 1,
        offsetZ: 0,
        color: '#3B82F6',
        accessPriority: 4,
      },
    ],
  });
  const box = makeItem({
    id: 'tallbox',
    name: 'Organizer Box',
    width: 10,
    height: 22,
    depth: 10,
    allowRotation: false,
    keepUpright: false,
  });
  const res = run3DBinPacking(bag, [box], { strategy: 'volume', applyCompression: false });
  assert.equal(res.unpackedInstanceIds.length, 1);
  const suggestions = computePackingSuggestions(
    bag,
    [box],
    res.placements,
    res.collisions,
    res.unpackedInstanceIds,
    { strategy: 'volume', applyCompression: false }
  );
  const rot = suggestions.find((s) => s.kind === 'enable_rotation');
  assert.ok(rot);
  assert.equal(rot.itemId, 'tallbox');
});

test('worn-on-person items are excluded from packing, unpacked list, volume, and bag weight limits', () => {
  const bag = makeBag({
    emptyWeightG: 1000,
    maxWeightG: 3000,
  });
  const packed = makeItem({
    id: 'packed-cube',
    name: 'Packing Cube',
    width: 18,
    height: 8,
    depth: 12,
    weightG: 1200,
  });
  const worn = makeItem({
    id: 'worn-boots',
    name: 'Hiking Boots',
    category: 'footwear',
    width: 24,
    height: 15,
    depth: 20,
    weightG: 2500,
    wornOnPerson: true,
  });
  const res = run3DBinPacking(bag, [packed, worn], { strategy: 'volume', applyCompression: false });
  assert.equal(res.placements.length, 1);
  assert.equal(res.placements[0].itemId, 'packed-cube');
  assert.equal(res.unpackedInstanceIds.length, 0);
  assert.equal(res.metrics.cargoWeightG, 1200);
  assert.equal(res.metrics.totalWeightG, 2200);
  assert.equal(res.collisions.weightLimitViolation, null);
});

test('getTripEssentialWarnings flags missing gear scaled by trip duration', () => {
  const dayWarnings = getTripEssentialWarnings([], 'day');
  assert.ok(dayWarnings.some((w) => w.id === 'missing-hydration'));
  assert.ok(dayWarnings.some((w) => w.id === 'missing-charger'));
  assert.ok(!dayWarnings.some((w) => w.id === 'missing-documents'));

  const weekWarnings = getTripEssentialWarnings([], 'week');
  assert.ok(weekWarnings.some((w) => w.id === 'missing-documents'));
  assert.ok(weekWarnings.some((w) => w.id === 'missing-toiletries'));
  assert.ok(weekWarnings.some((w) => w.id === 'light-apparel-week'));
  assert.ok(weekWarnings.some((w) => w.id === 'missing-footwear'));
});

test('parseWorkspaceSnapshot round-trips multi-bag backups, tripDuration, and checklist IDs', () => {
  const bag1 = BAG_PRESETS[0];
  const bag2 = BAG_PRESETS[1];
  const it1 = makeItem({ id: 'i1', name: 'Cube', bagId: 'bag-1' });
  const it2 = makeItem({ id: 'i2', name: 'Laptop', width: 22, height: 30, depth: 2, bagId: 'bag-2' });
  const p1 = run3DBinPacking(bag1, [it1], { strategy: 'volume', applyCompression: true });
  const p2 = run3DBinPacking(bag2, [it2], { strategy: 'access', applyCompression: false });

  const raw = JSON.stringify({
    bag: bag1,
    items: [it1, it2],
    placements: p1.placements,
    strategy: 'volume',
    applyCompression: true,
    snapshots: [],
    tripDuration: 'week',
    activeBagIndex: 1,
    packedChecklistIds: ['i1'],
    secondaryBag: {
      bag: bag2,
      placements: p2.placements,
      unpackedInstanceIds: p2.unpackedInstanceIds,
      strategy: 'access',
      applyCompression: false,
      snapshots: [],
    },
  });

  const parsed = parseWorkspaceSnapshot(raw);
  assert.ok(parsed);
  assert.equal(parsed.tripDuration, 'week');
  assert.equal(parsed.activeBagIndex, 1);
  assert.deepEqual(parsed.packedChecklistIds, ['i1']);
  assert.equal(parsed.secondaryBag?.bag.name, bag2.name);
  assert.equal(parsed.secondaryBag?.placements.length, 1);
});

test('encodeSharePlanUrl and decodeSharePlanHash round-trip cleanly and strip photos', async () => {
  const bag = { ...BAG_PRESETS[1], photoUrl: 'data:image/png;base64,HUGE_BLOB' };
  const item = makeItem({ id: 'share-it', name: 'Charger', photoUrl: 'data:image/png;base64,BLOB2' });
  const packed = run3DBinPacking(bag, [item], { strategy: 'volume', applyCompression: false });

  const encoded = await encodeSharePlanUrl({
    v: 1,
    savedAt: new Date().toISOString(),
    tripDuration: 'weekend',
    strategy: 'volume',
    applyCompression: false,
    bag,
    items: [item],
    placements: packed.placements,
    unpackedInstanceIds: packed.unpackedInstanceIds,
    packedChecklistIds: ['share-it'],
  });
  assert.ok(encoded.hash.startsWith('#plan='));
  const decoded = await decodeSharePlanHash(encoded.hash);
  assert.ok(decoded);
  assert.equal(decoded.bag.name, bag.name);
  assert.equal(decoded.bag.photoUrl, undefined);
  assert.equal(decoded.items[0].photoUrl, undefined);
  assert.equal(decoded.tripDuration, 'weekend');
  assert.deepEqual(decoded.packedChecklistIds, ['share-it']);
});

test('custom airline policies prepend and evaluate dimensions and weight accurately', () => {
  const custom = {
    id: 'custom-test',
    carrier: 'Budget Air',
    allowanceType: 'personal_item' as const,
    maxDimsCm: [42, 30, 18] as [number, number, number],
    maxWeightG: 5000,
    isCustom: true,
  };
  const all = getAllAirlinePolicies([custom]);
  assert.equal(all[0].id, 'custom-test');
  const bag = makeBag({ width: 30, height: 42, depth: 18 });
  const passRes = evaluateAirlineCompliance(bag, 4800, custom);
  assert.equal(passRes.pass, true);
  const failRes = evaluateAirlineCompliance(bag, 5500, custom);
  assert.equal(failRes.pass, false);
  assert.equal(failRes.weightOverG, 500);
});

test('preserveExisting keeps existing unlocked items in exact place when new item fits open space', () => {
  const bag = makeBag({ width: 32, height: 42, depth: 20 });
  const a = makeItem({ id: 'a', name: 'Cube A', width: 10, height: 10, depth: 10 });
  const b = makeItem({ id: 'b', name: 'Cube B', width: 10, height: 10, depth: 10 });

  // Place item A manually on the RIGHT side (not where greedy normally puts it at minX)
  const manualA: PlacedItem = {
    instanceId: 'a',
    itemId: 'a',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: 9, y: 6, z: 2 },
    baseSize: { x: 10, y: 10, z: 10 },
    size: { x: 10, y: 10, z: 10 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: false,
    compressed: false,
  };

  const res = run3DBinPacking(bag, [a, b], {
    strategy: 'volume',
    applyCompression: false,
    existingPlacements: [manualA],
    preserveExisting: true,
  });

  assert.equal(res.placements.length, 2);
  assert.equal(res.collisions.pairs.length, 0);
  assert.equal(res.collisions.boundaries.length, 0);
  assert.equal(res.keptExistingCount, 1);
  assert.equal(res.movedExistingCount, 0);

  const placedA = res.placements.find((p) => p.instanceId === 'a')!;
  assert.equal(placedA.position.x, manualA.position.x);
  assert.equal(placedA.position.y, manualA.position.y);
  assert.equal(placedA.position.z, manualA.position.z);
  assert.equal(placedA.locked, false);
});

test('preserveExisting moves only the minimum unlocked item(s) when a new item requires freeing space', () => {
  const bag = makeBag({
    width: 34,
    height: 14,
    depth: 14,
    pockets: [
      {
        id: 'main',
        name: 'Single Row Bay',
        type: 'main',
        width: 30,
        height: 10,
        depth: 10,
        offsetX: 0,
        offsetY: 1,
        offsetZ: 0,
        color: '#3B82F6',
        accessPriority: 4,
      },
    ],
  });

  // Row is 30 cm wide: A sits on far left [-15..-5], B sits slightly centered [-2..8]
  // Leaving gaps of 3 cm and 7 cm -> a new 10 cm item C CANNOT fit without moving B!
  // Minimal move should keep A at [-15..-5] and shift ONLY B.
  const a = makeItem({ id: 'a', width: 10, height: 10, depth: 10, allowRotation: false });
  const b = makeItem({ id: 'b', width: 10, height: 10, depth: 10, allowRotation: false });
  const c = makeItem({ id: 'c', width: 10, height: 10, depth: 10, allowRotation: false });

  const existing: PlacedItem[] = [
    {
      instanceId: 'a',
      itemId: 'a',
      copyIndex: 1,
      pocketId: 'main',
      position: { x: -10, y: 6, z: 0 },
      baseSize: { x: 10, y: 10, z: 10 },
      size: { x: 10, y: 10, z: 10 },
      rotationDeg: { x: 0, y: 0, z: 0 },
      packOrder: 1,
      locked: false,
      compressed: false,
    },
    {
      instanceId: 'b',
      itemId: 'b',
      copyIndex: 1,
      pocketId: 'main',
      position: { x: 3, y: 6, z: 0 },
      baseSize: { x: 10, y: 10, z: 10 },
      size: { x: 10, y: 10, z: 10 },
      rotationDeg: { x: 0, y: 0, z: 0 },
      packOrder: 2,
      locked: false,
      compressed: false,
    },
  ];

  const res = run3DBinPacking(bag, [a, b, c], {
    strategy: 'volume',
    applyCompression: false,
    existingPlacements: existing,
    preserveExisting: true,
  });

  assert.equal(res.placements.length, 3);
  assert.equal(res.collisions.pairs.length, 0);
  assert.equal(res.collisions.boundaries.length, 0);
  assert.equal(res.keptExistingCount, 1);
  assert.equal(res.movedExistingCount, 1);

  const placedA = res.placements.find((p) => p.instanceId === 'a')!;
  assert.equal(placedA.position.x, -10);
});

test('computeMagneticSnap snaps flush to walls and neighbor item edges and bypasses when requested', () => {
  const bag = makeBag({ width: 34, height: 42, depth: 20 });
  const pocket = bag.pockets[0]; // default width 30 (-15..15), depth 16 (-8..8), minY=1
  const a = makeItem({ id: 'a', name: 'Cube A', width: 8, height: 8, depth: 8 });
  const b = makeItem({ id: 'b', name: 'Cube B', width: 8, height: 8, depth: 8 });
  const plA: PlacedItem = {
    instanceId: 'a',
    itemId: 'a',
    copyIndex: 1,
    pocketId: pocket.id,
    position: { x: -11, y: 5, z: 0 }, // left face flush with -15, right face at -7
    baseSize: { x: 8, y: 8, z: 8 },
    size: { x: 8, y: 8, z: 8 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: false,
    compressed: false,
  };
  const itemsById = new Map([
    ['a', a],
    ['b', b],
  ]);

  // Drag B close to A's right face (-7 + 4 = -3 center)
  const snapNearItem = computeMagneticSnap({
    x: -2.2,
    y: 5,
    z: 0.4,
    size: { x: 8, y: 8, z: 8 },
    instanceId: 'b',
    pocket,
    allPlacements: [plA],
    itemsById,
    snapThreshold: 1.25,
    bypass: false,
  });
  assert.equal(snapNearItem.snappedX, true);
  assert.equal(snapNearItem.x, -3);
  assert.ok(snapNearItem.snapLabel?.includes('Cube A'));

  // Bypass disables magnetic snap
  const bypassed = computeMagneticSnap({
    x: -2.2,
    y: 5,
    z: 0.4,
    size: { x: 8, y: 8, z: 8 },
    instanceId: 'b',
    pocket,
    allPlacements: [plA],
    itemsById,
    bypass: true,
  });
  assert.equal(bypassed.snappedX, false);
  assert.equal(bypassed.x, -2.2);
});

test('computeDropPreview accurately detects stacking support and invalid overflow', () => {
  const bag = makeBag({ width: 34, height: 42, depth: 20 });
  const pocket = bag.pockets[0];
  const a = makeItem({ id: 'a', name: 'Base Cube', width: 10, height: 8, depth: 10 });
  const b = makeItem({ id: 'b', name: 'Top Cube', width: 8, height: 6, depth: 8 });
  const plA: PlacedItem = {
    instanceId: 'a',
    itemId: 'a',
    copyIndex: 1,
    pocketId: pocket.id,
    position: { x: 0, y: 5, z: 0 }, // top at y = 9
    size: { x: 10, y: 8, z: 10 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: false,
    compressed: false,
  };
  const plB: PlacedItem = {
    instanceId: 'b',
    itemId: 'b',
    copyIndex: 1,
    pocketId: pocket.id,
    position: { x: 0, y: 20, z: 0 },
    size: { x: 8, y: 6, z: 8 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 2,
    locked: false,
    compressed: false,
  };
  const itemsById = new Map([
    ['a', a],
    ['b', b],
  ]);

  const validStack = computeDropPreview(plB, [plA, plB], bag, itemsById);
  assert.equal(validStack.valid, true);
  assert.equal(validStack.supportName, 'Base Cube');
  assert.equal(validStack.landingPos.y, 12); // 9 + 6/2

  const outOfBounds = computeDropPreview(
    { ...plB, position: { x: 40, y: 20, z: 0 } },
    [plA, plB],
    bag,
    itemsById
  );
  assert.equal(outOfBounds.valid, false);
});

test('alignPlacementInPocket, nudgePlacement, compactPocketPlacements, swap, and placeUnpackedItemInPocket work cleanly', () => {
  const bag = makeBag({
    width: 34,
    height: 34,
    depth: 20,
    pockets: [
      {
        id: 'main',
        name: 'Main',
        type: 'main',
        width: 30,
        height: 30,
        depth: 16,
        offsetX: 0,
        offsetY: 1,
        offsetZ: 0,
        color: '#3B82F6',
        accessPriority: 4,
      },
    ],
  });
  const a = makeItem({ id: 'a', name: 'A', width: 8, height: 8, depth: 8 });
  const b = makeItem({ id: 'b', name: 'B', width: 8, height: 8, depth: 8 });
  const c = makeItem({ id: 'c', name: 'C', width: 8, height: 8, depth: 8 });
  const itemsById = new Map([
    ['a', a],
    ['b', b],
    ['c', c],
  ]);

  const plA: PlacedItem = {
    instanceId: 'a',
    itemId: 'a',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: 2, y: 12, z: 2 },
    size: { x: 8, y: 8, z: 8 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 1,
    locked: false,
    compressed: false,
  };
  const plB: PlacedItem = {
    instanceId: 'b',
    itemId: 'b',
    copyIndex: 1,
    pocketId: 'main',
    position: { x: 10, y: 5, z: 0 },
    size: { x: 8, y: 8, z: 8 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    packOrder: 2,
    locked: false,
    compressed: false,
  };

  // Align left & settle to floor
  const aligned = alignPlacementInPocket(plA, 'left', [plA, plB], bag, itemsById);
  assert.equal(aligned.valid, true);
  assert.equal(aligned.placement.position.x, -11); // -15 + 4
  assert.equal(aligned.placement.position.y, 5); // 1 + 4

  // Nudge clamps cleanly inside bounds
  const nudged = nudgePlacement(aligned.placement, { x: -50 }, bag);
  assert.equal(nudged.position.x, -11);

  // Swap positions
  const swapped = swapPlacementsPositions('a', 'b', [aligned.placement, plB], bag, itemsById);
  assert.equal(swapped.valid, true);
  assert.equal(swapped.placements.find((p) => p.instanceId === 'a')!.position.x, 10);
  assert.equal(swapped.placements.find((p) => p.instanceId === 'b')!.position.x, -11);

  // Compact pocket pulls unlocked items snug to back-left corner (B is closer to back wall so takes z=-4, A tucks right against it at z=4)
  const compacted = compactPocketPlacements('main', [aligned.placement, plB], bag, itemsById);
  assert.ok(compacted.movedCount >= 1);
  assert.equal(compacted.placements.find((p) => p.instanceId === 'b')!.position.x, -11);
  assert.equal(compacted.placements.find((p) => p.instanceId === 'b')!.position.z, -4); // -8 + 4
  assert.equal(compacted.placements.find((p) => p.instanceId === 'a')!.position.x, -11);
  assert.equal(compacted.placements.find((p) => p.instanceId === 'a')!.position.z, 4); // flush against B

  // Place unpacked item C directly into main pocket
  const placedC = placeUnpackedItemInPocket({
    item: c,
    pocketId: 'main',
    allPlacements: compacted.placements,
    bag,
    itemsById,
    applyCompression: false,
  });
  assert.equal(placedC.valid, true);
  assert.equal(placedC.placedInstanceId, 'c');
  assert.equal(placedC.placements.length, 3);
  const col = detectCollisions(placedC.placements, bag, itemsById);
  assert.equal(col.pairs.length, 0);
  assert.equal(col.boundaries.length, 0);
});
