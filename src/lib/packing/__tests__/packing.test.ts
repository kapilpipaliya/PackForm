import test from 'node:test';
import assert from 'node:assert/strict';
import { BAG_PRESETS, DEFAULT_GEAR_ITEMS } from '../../../data/presets.ts';
import type { BagSpec, GearItem, PlacedItem } from '../../../types/packing.ts';
import {
  buildPackingCsv,
  buildPackingMarkdown,
  compareStrategies,
  computeMetrics,
  computeRotatedExtents,
  detectCollisions,
  dropItemToSurfaceDetailed,
  getEffectiveSize,
  placementsActuallyOverlap,
  rotatePlacement90,
  run3DBinPacking,
  validateLockedPlacements,
  validatePocketGeometry,
} from '../../binPacking.ts';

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
  const res = run3DBinPacking(bag, items, { strategy: 'volume', applyCompression: false });
  assert.equal(res.collisions.pairs.length, 0);
  assert.equal(res.collisions.boundaries.length, 0);
  assert.ok(res.pocketIssues.length >= 1);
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

