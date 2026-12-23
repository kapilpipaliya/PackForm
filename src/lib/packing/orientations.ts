import type { PlacedItem, Vec3 } from '../../types/packing';
import { round2 } from './geometry';

function normalizeDeg(deg: number): number {
  const mod = Math.round(deg) % 360;
  return mod < 0 ? mod + 360 : mod;
}

/**
 * Computes exact axis-aligned bounding extents of a base box (bx, by, bz) rotated
 * by orthogonal Euler degrees (rx, ry, rz) applied in extrinsic order: X -> Y -> Z.
 * Shared verbatim with the Babylon.js viewport so visual mesh axes and collision boxes match.
 */
export function computeRotatedExtents(baseSize: Vec3, rotationDeg: Vec3): Vec3 {
  const rx = (normalizeDeg(rotationDeg.x) * Math.PI) / 180;
  const ry = (normalizeDeg(rotationDeg.y) * Math.PI) / 180;
  const rz = (normalizeDeg(rotationDeg.z) * Math.PI) / 180;

  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);

  // R = Rz * Ry * Rx applied to column vectors
  const m00 = cz * cy;
  const m01 = cz * sy * sx - sz * cx;
  const m02 = cz * sy * cx + sz * sx;

  const m10 = sz * cy;
  const m11 = sz * sy * sx + cz * cx;
  const m12 = sz * sy * cx - cz * sx;

  const m20 = -sy;
  const m21 = cy * sx;
  const m22 = cy * cx;

  return {
    x: round2(Math.abs(m00) * baseSize.x + Math.abs(m01) * baseSize.y + Math.abs(m02) * baseSize.z),
    y: round2(Math.abs(m10) * baseSize.x + Math.abs(m11) * baseSize.y + Math.abs(m12) * baseSize.z),
    z: round2(Math.abs(m20) * baseSize.x + Math.abs(m21) * baseSize.y + Math.abs(m22) * baseSize.z),
  };
}

/**
 * Generates deduplicated orthogonal orientations respecting rotation & upright constraints.
 */
export function getOrientations(
  baseSize: Vec3,
  allowRotation: boolean,
  keepUpright: boolean
): Array<{ size: Vec3; rotationDeg: Vec3 }> {
  const base: Vec3 = {
    x: round2(baseSize.x),
    y: round2(baseSize.y),
    z: round2(baseSize.z),
  };

  if (!allowRotation) {
    return [{ size: base, rotationDeg: { x: 0, y: 0, z: 0 } }];
  }

  if (keepUpright) {
    const uprightList: Vec3[] = [{ x: 0, y: 0, z: 0 }];
    if (Math.abs(base.x - base.z) > 0.1) {
      uprightList.push({ x: 0, y: 90, z: 0 });
    }
    return uprightList.map((rotationDeg) => ({
      size: computeRotatedExtents(base, rotationDeg),
      rotationDeg,
    }));
  }

  // Exact 6 unique axis permutations using extrinsic X -> Y -> Z rotations
  const rotationCandidates: Vec3[] = [
    { x: 0, y: 0, z: 0 }, // (x, y, z)
    { x: 0, y: 90, z: 0 }, // (z, y, x)
    { x: 90, y: 0, z: 0 }, // (x, z, y)
    { x: 0, y: 0, z: 90 }, // (y, x, z)
    { x: 90, y: 0, z: 90 }, // (z, x, y)
    { x: 0, y: 90, z: 90 }, // (y, z, x)
  ];

  const seen = new Set<string>();
  const unique: Array<{ size: Vec3; rotationDeg: Vec3 }> = [];
  for (const rotationDeg of rotationCandidates) {
    const size = computeRotatedExtents(base, rotationDeg);
    const key = `${size.x}_${size.y}_${size.z}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push({ size, rotationDeg });
    }
  }
  return unique;
}

/**
 * Rotate a placed item by 90 degrees around world axis 'x', 'y', or 'z',
 * preserving its true unrotated baseSize and deriving exact world AABB extents.
 */
export function rotatePlacement90(placement: PlacedItem, axis: 'x' | 'y' | 'z'): PlacedItem {
  const baseSize: Vec3 = placement.baseSize ?? placement.size;
  const r = placement.rotationDeg;

  // Map incremental world rotation cleanly while keeping baseSize authoritative
  let nextRot: Vec3 = { x: r.x, y: r.y, z: r.z };
  if (axis === 'y') {
    nextRot = { x: r.x, y: normalizeDeg(r.y + 90), z: r.z };
  } else if (axis === 'x') {
    nextRot = { x: normalizeDeg(r.x + 90), y: r.y, z: r.z };
  } else {
    nextRot = { x: r.x, y: r.y, z: normalizeDeg(r.z + 90) };
  }

  const nextSize = computeRotatedExtents(baseSize, nextRot);
  return {
    ...placement,
    baseSize,
    size: nextSize,
    rotationDeg: nextRot,
  };
}
