export type ItemShape = 'box' | 'cylinder' | 'capsule' | 'flat';

export type ItemCategory =
  | 'apparel'
  | 'electronics'
  | 'toiletries'
  | 'footwear'
  | 'accessories'
  | 'liquids'
  | 'documents'
  | 'camera'
  | 'gear';

export type PocketType =
  | 'main'
  | 'laptop'
  | 'front'
  | 'side'
  | 'top'
  | 'mesh'
  | 'shoe';

export type PackingStrategy = 'volume' | 'weight' | 'access';

export interface Vec3 {
  x: number; // cm — left (-) to right (+)
  y: number; // cm — bottom (0) to top (+)
  z: number; // cm — back (-) to front (+)
}

export interface PocketSpec {
  id: string;
  name: string;
  type: PocketType;
  /** Interior width (X), height (Y), depth (Z) in cm */
  width: number;
  height: number;
  depth: number;
  /** Center offset relative to bag interior origin (0,0,0) = bag bottom-center */
  offsetX: number;
  offsetY: number; // bottom of pocket from bag bottom (cm)
  offsetZ: number;
  color: string;
  accessPriority: number; // 1 = quick outer access, 5 = deep main cavity
  photoUrl?: string;
  description?: string;
}

export interface BagSpec {
  id: string;
  name: string;
  brand?: string;
  style: 'backpack' | 'carryon' | 'duffel' | 'sling';
  /** Outer shell dimensions in cm */
  width: number;
  height: number;
  depth: number;
  emptyWeightG: number;
  maxWeightG: number;
  shellColor: string;
  accentColor: string;
  photoUrl?: string;
  material?: string;
  pockets: PocketSpec[];
}

export interface GearItem {
  id: string;
  name: string;
  category: ItemCategory;
  shape: ItemShape;
  /** Uncompressed bounding box in cm (X=width, Y=height, Z=depth) */
  width: number;
  height: number;
  depth: number;
  weightG: number;
  color: string;
  allowRotation: boolean;
  keepUpright: boolean;
  fragile: boolean;
  compressible: boolean;
  /** 0 to 0.35 (35% max compression when packing toggle is enabled) */
  compressionRatio: number;
  preferredPocketId: string | 'auto';
  quantity: number;
  photoUrl?: string;
  notes?: string;
}

export interface PlacedItem {
  /** Unique instance id: `${itemId}` or `${itemId}__${index}` */
  instanceId: string;
  itemId: string;
  copyIndex: number;
  pocketId: string;
  /** Bottom-center? No: center X, center Y, center Z in bag-world cm coordinates (floor = Y=0) */
  position: Vec3;
  /** Current effective oriented extents in cm after rotation & compression */
  size: Vec3;
  /** Euler rotation in 90-degree increments (degrees: 0, 90, 180, 270) */
  rotationDeg: Vec3;
  /** Step index assigned by packing algorithm (1-based) */
  packOrder: number;
  locked: boolean;
  compressed: boolean;
}

export interface CollisionPair {
  id: string;
  aId: string;
  bId: string;
  aName: string;
  bName: string;
  overlapX: number;
  overlapY: number;
  overlapZ: number;
  overlapVolumeCm3: number;
}

export interface BoundaryViolation {
  instanceId: string;
  itemName: string;
  pocketId: string;
  pocketName: string;
  axes: ('left' | 'right' | 'bottom' | 'top' | 'back' | 'front')[];
  maxOverflowCm: number;
}

export interface CollisionReport {
  pairs: CollisionPair[];
  boundaries: BoundaryViolation[];
  collidingIds: Set<string>;
  boundaryIds: Set<string>;
  totalIssues: number;
}

export interface PocketMetric {
  pocketId: string;
  name: string;
  color: string;
  capacityLiters: number;
  usedLiters: number;
  utilizationPct: number;
  itemCount: number;
  weightG: number;
}

export interface PackingMetrics {
  totalCapacityLiters: number;
  packedVolumeLiters: number;
  utilizationPct: number;
  totalItemsCount: number;
  packedItemsCount: number;
  unpackedInstanceIds: string[];
  cargoWeightG: number;
  totalWeightG: number;
  /** Center of Gravity in bag-relative normalized coordinates (-1..1 for X/Z, 0..1 for Y) */
  cogNormalized: Vec3;
  cogCm: Vec3;
  balanceScorePct: number;
  runtimeMs: number;
  pocketMetrics: PocketMetric[];
}

export interface PackingResult {
  placements: PlacedItem[];
  unpackedInstanceIds: string[];
  metrics: PackingMetrics;
  collisions: CollisionReport;
}

export interface PackingSnapshot {
  id: string;
  label: string;
  savedAt: string;
  bagId: string;
  strategy: PackingStrategy;
  placements: PlacedItem[];
  utilizationPct: number;
  weightG: number;
}

export interface AnalyzedBagResponse {
  name: string;
  style: BagSpec['style'];
  width: number;
  height: number;
  depth: number;
  emptyWeightG: number;
  maxWeightG: number;
  shellColor: string;
  material: string;
  pockets: Array<{
    name: string;
    type: PocketType;
    width: number;
    height: number;
    depth: number;
    offsetX: number;
    offsetY: number;
    offsetZ: number;
    color: string;
    accessPriority: number;
    description?: string;
  }>;
}

export interface AnalyzedPocketResponse {
  name: string;
  type: PocketType;
  width: number;
  height: number;
  depth: number;
  color: string;
  accessPriority: number;
  description?: string;
}

export interface AnalyzedItemResponse {
  name: string;
  category: ItemCategory;
  shape: ItemShape;
  width: number;
  height: number;
  depth: number;
  weightG: number;
  color: string;
  allowRotation: boolean;
  keepUpright: boolean;
  fragile: boolean;
  compressible: boolean;
  compressionRatio: number;
  notes?: string;
}
