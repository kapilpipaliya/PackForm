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

export type TripDuration = 'day' | 'weekend' | 'week' | 'extended';

export type MeasurementSource = 'preset' | 'ai_estimate' | 'user_confirmed';

export type ValidationStatus = 'valid' | 'warning' | 'invalid';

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
  /** External side/front pockets may legitimately protrude slightly beyond main shell */
  external?: boolean;
  /** Optional narrowing of the pocket opening toward its top (cm removed from width and depth at top) */
  topTaperCm?: number;
  photoUrl?: string;
  description?: string;
  measurementSource?: MeasurementSource;
  measurementConfidence?: number; // 0..1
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
  /** Shell/padding wall thickness subtracted on each side for interior envelope checks */
  wallThicknessCm?: number;
  /** Soft-bag front/side bulge allowance added to effective outer depth for carry-on checks (cm) */
  bulgeAllowanceCm?: number;
  /** Minimum auto-pack clearance gap between adjacent items in cm (0 = tight, 0.3 = standard, 0.8 = relaxed) */
  clearanceBufferCm?: number;
  emptyWeightG: number;
  /** Manufacturer-rated structural maximum load (empty bag + cargo) in grams */
  maxWeightG: number;
  /** Optional user-defined preferred carry weight target in grams (warning threshold) */
  preferredMaxWeightG?: number;
  /**
   * Optional normalized empty-bag center of mass override:
   * x in [-1, 1] (left to right), y in [0, 1] (bottom to top), z in [-1, 1] (back to front).
   * When omitted, modeled defaults (x: 0, y: 0.48, z: -0.36) are used.
   */
  emptyBagCog?: Vec3;
  shellColor: string;
  accentColor: string;
  photoUrl?: string;
  material?: string;
  measurementSource?: MeasurementSource;
  measurementConfidence?: number;
  pockets: PocketSpec[];
}

export interface GearItem {
  id: string;
  name: string;
  category: ItemCategory;
  shape: ItemShape;
  /** Uncompressed base bounding box in cm (X=width, Y=height, Z=depth) at rotation (0,0,0) */
  width: number;
  height: number;
  depth: number;
  weightG: number;
  color: string;
  allowRotation: boolean;
  keepUpright: boolean;
  fragile: boolean;
  compressible: boolean;
  /** 0 to 0.35 (35% max compression when packing toggle is enabled; always 0 for fragile) */
  compressionRatio: number;
  preferredPocketId: string | 'auto';
  quantity: number;
  /** Optional bag slot assignment for multi-bag trips ('bag-1' | 'bag-2') */
  bagId?: string;
  /** Worn on person (excluded from bag volume and carried bag weight limits) */
  wornOnPerson?: boolean;
  photoUrl?: string;
  notes?: string;
  measurementSource?: MeasurementSource;
  measurementConfidence?: number;
}

export interface PlacedItem {
  /** Unique instance id: `${itemId}` or `${itemId}__${index}` */
  instanceId: string;
  itemId: string;
  copyIndex: number;
  pocketId: string;
  /** Center X, center Y, center Z in bag-world cm coordinates (floor = Y=0) */
  position: Vec3;
  /** Unrotated effective base extents in cm (after compression, before rotationDeg) */
  baseSize?: Vec3;
  /** Current world-space axis-aligned extents in cm after rotation & compression */
  size: Vec3;
  /** Euler rotation in 90-degree increments (degrees: 0, 90, 180, 270) applied as X then Y then Z */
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
  aPocketId: string;
  bPocketId: string;
  crossPocket: boolean;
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
  scope: 'pocket' | 'bag_envelope' | 'pocket_taper';
  axes: ('left' | 'right' | 'bottom' | 'top' | 'back' | 'front')[];
  maxOverflowCm: number;
}

export interface PocketIssue {
  id: string;
  kind: 'envelope_overflow' | 'pocket_overlap';
  pocketId: string;
  pocketName: string;
  otherPocketId?: string;
  otherPocketName?: string;
  axes?: ('left' | 'right' | 'bottom' | 'top' | 'back' | 'front')[];
  maxOverflowCm: number;
  message: string;
}

export interface FragileViolation {
  id: string;
  fragileInstanceId: string;
  fragileItemName: string;
  heavyInstanceId: string;
  heavyItemName: string;
  heavyWeightG: number;
}

export interface LockedConflict {
  instanceId: string;
  itemName: string;
  reason:
    | 'missing_item'
    | 'identity_mismatch'
    | 'duplicate_instance'
    | 'missing_pocket'
    | 'dimension_mismatch'
    | 'out_of_pocket'
    | 'out_of_bag'
    | 'collision';
  message: string;
}

export interface StabilityWarning {
  id: string;
  instanceId: string;
  itemName: string;
  pocketName: string;
  supportRatioPct: number;
}

export interface HazardWarning {
  id: string;
  liquidInstanceId: string;
  liquidItemName: string;
  sensitiveInstanceId: string;
  sensitiveItemName: string;
  pocketName: string;
  distanceCm: number;
}

export interface WeightLimitViolation {
  kind: 'max_weight' | 'preferred_weight';
  severity: 'invalid' | 'warning';
  totalWeightG: number;
  cargoWeightG: number;
  limitG: number;
  overByG: number;
  message: string;
}

export interface CollisionReport {
  pairs: CollisionPair[];
  boundaries: BoundaryViolation[];
  pocketIssues: PocketIssue[];
  fragileViolations: FragileViolation[];
  stabilityWarnings: StabilityWarning[];
  hazardWarnings: HazardWarning[];
  weightLimitViolation: WeightLimitViolation | null;
  collidingIds: Set<string>;
  boundaryIds: Set<string>;
  fragileViolationIds: Set<string>;
  unstableIds: Set<string>;
  invalidPocketIds: Set<string>;
  status: ValidationStatus;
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
  /** Global Center of Gravity (bag empty mass + cargo) normalized (-1..1 for X/Z, 0..1 for Y) */
  cogNormalized: Vec3;
  cogCm: Vec3;
  cargoOnlyCogCm: Vec3;
  balanceScorePct: number;
  runtimeMs: number;
  validationStatus: ValidationStatus;
  pocketMetrics: PocketMetric[];
}

export interface PackingResult {
  placements: PlacedItem[];
  unpackedInstanceIds: string[];
  lockedConflicts: LockedConflict[];
  pocketIssues: PocketIssue[];
  excludedPocketIds: string[];
  metrics: PackingMetrics;
  collisions: CollisionReport;
  validationStatus: ValidationStatus;
  /** Number of previously placed unlocked items kept in their exact spot when preserveExisting is enabled */
  keptExistingCount?: number;
  /** Number of previously placed unlocked items moved or evicted to fit new/changed gear */
  movedExistingCount?: number;
}

export interface StrategyComparisonEntry {
  strategy: PackingStrategy;
  label: string;
  packedCount: number;
  totalCount: number;
  utilizationPct: number;
  balanceScorePct: number;
  runtimeMs: number;
  validationStatus: ValidationStatus;
  issueCount: number;
}

export interface PackingSnapshot {
  id: string;
  label: string;
  savedAt: string;
  bagId: string;
  bagName?: string;
  strategy: PackingStrategy;
  placements: PlacedItem[];
  utilizationPct: number;
  balanceScorePct?: number;
  packedCount?: number;
  weightG: number;
  validationStatus?: ValidationStatus;
}

export interface MeasurementLibrary {
  bags: BagSpec[];
  items: GearItem[];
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
  confidence: number;
  source: 'ai_estimate';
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
    confidence?: number;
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
  confidence: number;
  source: 'ai_estimate';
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
  confidence: number;
  source: 'ai_estimate';
}
