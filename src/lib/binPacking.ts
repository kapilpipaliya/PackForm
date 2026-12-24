// Authoritative modular packing engine barrel export
export {
  EPS,
  FRAGILE_STACK_MAX_WEIGHT_G,
  boxGapDistance,
  boxesOverlap,
  expandItemInstances,
  fitsInBounds,
  getBagEffectiveOuterDimensions,
  getBagInteriorBounds,
  getBoxFromPlacement,
  getEffectiveSize,
  getOverflowAxes,
  getOverlapExtents,
  getPocketBounds,
  getPocketTaperedBoundsAtY,
  isRestingOn,
  placementsActuallyOverlap,
  round2,
  sizesMatch,
  type AABB,
  type ItemInstance,
} from './packing/geometry';

export { computeRotatedExtents, getOrientations, rotatePlacement90 } from './packing/orientations';
export { isExternalPocket, validatePocketGeometry } from './packing/pocketValidation';
export { detectCollisions, validateLockedPlacements } from './packing/collision';
export {
  dropItemToSurface,
  dropItemToSurfaceDetailed,
  findNearestValidPlacement,
  type GravityDropResult,
} from './packing/gravity';
export { computeMetrics, getEmptyBagCenterOfMass } from './packing/metrics';
export { compareStrategies, findNearestPocketId, run3DBinPacking } from './packing/solver';
export { buildPackingCsv, buildPackingMarkdown } from './packing/export';
export {
  computePackingSuggestions,
  type PackingSuggestion,
  type PackingSuggestionKind,
} from './packing/suggestions';
export {
  alignPlacementInPocket,
  compactPocketPlacements,
  computeDropPreview,
  computeMagneticSnap,
  nudgePlacement,
  placeUnpackedItemInPocket,
  swapPlacementsPositions,
  type AlignMode,
  type DropPreviewResult,
  type MagneticSnapResult,
} from './packing/dragAssist';

