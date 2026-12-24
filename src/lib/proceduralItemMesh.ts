import {
  Color3,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  StandardMaterial,
  Vector2,
  Vector3,
} from '@babylonjs/core';
import type { GearItem, Vec3 } from '../types/packing';

function hexToColor3(hex: string, fallback = '#64748B'): Color3 {
  try {
    const clean = /^#([0-9a-fA-F]{6})$/.test(hex) ? hex : fallback;
    return Color3.FromHexString(clean);
  } catch {
    return Color3.FromHexString(fallback);
  }
}

function darken(c: Color3, factor: number): Color3 {
  return new Color3(c.r * factor, c.g * factor, c.b * factor);
}

function lighten(c: Color3, amount: number): Color3 {
  return new Color3(
    Math.min(1, c.r + amount),
    Math.min(1, c.g + amount),
    Math.min(1, c.b + amount)
  );
}

function makeAccentMat(
  scene: Scene,
  name: string,
  color: Color3,
  roughness = 0.68,
  metallic = 0.05
): PBRMaterial {
  const mat = new PBRMaterial(name, scene);
  mat.albedoColor = color;
  mat.roughness = roughness;
  mat.metallic = metallic;
  return mat;
}

/**
 * Creates subtle procedural fabric/grain texture on a DynamicTexture
 * so 3D items look tactile (ripstop weave, ballistic nylon, knit, brushed metal, leather).
 */
export function getOrCreateSurfaceTexture(
  scene: Scene,
  cache: Map<string, DynamicTexture>,
  kind: 'ripstop' | 'mesh' | 'brushed' | 'leather' | 'linen'
): DynamicTexture {
  const key = `proc_${kind}`;
  const existing = cache.get(key);
  if (existing) return existing;

  const size = 128;
  const tex = new DynamicTexture(key, { width: size, height: size }, scene, true);
  const ctx = tex.getContext();

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, size, size);

  if (kind === 'ripstop') {
    ctx.strokeStyle = 'rgba(0,0,0,0.08)';
    ctx.lineWidth = 1;
    for (let i = 0; i < size; i += 8) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(size, i);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    for (let i = 2; i < size; i += 8) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
    }
  } else if (kind === 'mesh') {
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    for (let y = 0; y < size; y += 8) {
      for (let x = (y % 16 === 0 ? 0 : 4); x < size; x += 8) {
        ctx.beginPath();
        ctx.arc(x, y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (kind === 'brushed') {
    for (let y = 0; y < size; y += 2) {
      const a = 0.02 + ((y * 37) % 10) * 0.005;
      ctx.fillStyle = y % 4 === 0 ? `rgba(0,0,0,${a})` : `rgba(255,255,255,${a})`;
      ctx.fillRect(0, y, size, 1);
    }
  } else if (kind === 'leather') {
    for (let i = 0; i < 420; i++) {
      const x = (i * 53) % size;
      const y = (i * 97) % size;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.05)';
      ctx.beginPath();
      ctx.arc(x, y, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    ctx.strokeStyle = 'rgba(0,0,0,0.06)';
    for (let i = 0; i < size; i += 4) {
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(size, i);
      ctx.stroke();
    }
    for (let i = 0; i < size; i += 6) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
    }
  }

  tex.update(false);
  tex.uScale = 2;
  tex.vScale = 2;
  cache.set(key, tex);
  return tex;
}

export function getSurfaceKindForItem(
  item: GearItem
): 'ripstop' | 'mesh' | 'brushed' | 'leather' | 'linen' {
  const name = item.name.toLowerCase();
  if (item.category === 'electronics' && item.shape === 'flat') return 'brushed';
  if (item.category === 'documents') return /wallet|passport/.test(name) ? 'leather' : 'linen';
  if (item.category === 'accessories' && /sunglass|case/.test(name)) return 'leather';
  if (item.category === 'liquids') return 'brushed';
  return 'ripstop';
}

function tagDecor(mesh: Mesh, parent: Mesh): void {
  mesh.parent = parent;
  mesh.isPickable = false;
  mesh.metadata = { isDecor: true };
}

/**
 * Builds a realistic sculpted base mesh + child silhouette details strictly inside
 * the unrotated `base.x × base.y × base.z` bounding volume so AABBs, drag picking,
 * and quaternion rotations remain 100% mathematically accurate.
 */
export function buildRealisticItemMesh(
  item: GearItem,
  instanceId: string,
  base: Vec3,
  scene: Scene,
  texCache: Map<string, DynamicTexture>
): Mesh {
  const name = item.name.toLowerCase();
  const baseCol = hexToColor3(item.color, '#475569');
  const isBottle =
    item.shape === 'cylinder' &&
    (item.category === 'liquids' || /bottle|flask|tumbler|water|hydro/.test(name));
  const isLens =
    item.shape === 'cylinder' && (item.category === 'camera' || /lens|prime/.test(name));
  const isSneakers = item.category === 'footwear' || /sneaker|shoe|runner|boot/.test(name);
  const isPackingCube =
    item.category === 'apparel' && item.shape === 'box' && /cube|clothes|apparel|underwear|sock/.test(name);
  const isDoppOrPouch =
    (item.category === 'toiletries' || /dopp|pouch|organizer|charger|cable|camera/.test(name)) &&
    !isLens;
  const isLaptop = /laptop|ultrabook|macbook/.test(name);
  const isTablet = /tablet|ipad|folio/.test(name);
  const isNotebook = /notebook|journal|sketchbook|book/.test(name);
  const isWallet = /passport|wallet/.test(name);
  const isSunglasses = /sunglass|eyeglass|glasses/.test(name);
  const isRolledJacket = item.category === 'apparel' && item.shape === 'capsule';

  let root: Mesh;

  // 1. REAL BOTTLE / FLASK (Lathed neck + brushed collar + loop cap)
  if (isBottle) {
    const r = Math.max(1.2, Math.min(base.x, base.z) / 2);
    const h = Math.max(6, base.y);
    const halfH = h / 2;
    const neckR = r * 0.62;
    const capR = r * 0.66;
    const profile: Vector3[] = [
      new Vector3(0, -halfH, 0),
      new Vector3(r * 0.88, -halfH, 0),
      new Vector3(r, -halfH + Math.min(1.1, h * 0.06), 0),
      new Vector3(r, halfH - h * 0.24, 0),
      new Vector3(r * 0.96, halfH - h * 0.19, 0),
      new Vector3(neckR, halfH - h * 0.13, 0),
      new Vector3(neckR * 0.96, halfH - h * 0.11, 0),
      new Vector3(0, halfH - h * 0.11, 0),
    ];
    root = MeshBuilder.CreateLathe(
      `item_${instanceId}`,
      { shape: profile, tessellation: 28, sideOrientation: Mesh.DOUBLESIDE },
      scene
    );
    if (Math.abs(base.x - base.z) > 0.2) {
      root.scaling.x = base.x / Math.max(0.1, r * 2);
      root.scaling.z = base.z / Math.max(0.1, r * 2);
    }

    // Stainless steel rim collar
    const collar = MeshBuilder.CreateCylinder(
      `decor_collar_${instanceId}`,
      { diameter: neckR * 2.02, height: h * 0.055, tessellation: 24 },
      scene
    );
    collar.position.y = halfH - h * 0.1;
    collar.material = makeAccentMat(scene, `matCollar_${instanceId}`, new Color3(0.76, 0.79, 0.82), 0.22, 0.92);
    tagDecor(collar, root);

    // Matte black screw cap + top carry loop
    const cap = MeshBuilder.CreateCylinder(
      `decor_cap_${instanceId}`,
      { diameter: capR * 2, height: h * 0.068, tessellation: 24 },
      scene
    );
    cap.position.y = halfH - h * 0.055;
    cap.material = makeAccentMat(scene, `matCap_${instanceId}`, new Color3(0.11, 0.12, 0.14), 0.55, 0.08);
    tagDecor(cap, root);

    const loop = MeshBuilder.CreateTorus(
      `decor_loop_${instanceId}`,
      { diameter: capR * 1.15, thickness: Math.max(0.28, r * 0.14), tessellation: 20 },
      scene
    );
    loop.position.y = halfH - h * 0.025;
    loop.rotation.x = Math.PI / 2;
    loop.scaling.z = 0.75;
    loop.material = cap.material;
    tagDecor(loop, root);

    // Subtle silicone bumper base ring
    const bumper = MeshBuilder.CreateCylinder(
      `decor_bumper_${instanceId}`,
      { diameter: r * 2.005, height: Math.min(1.0, h * 0.06), tessellation: 28 },
      scene
    );
    bumper.position.y = -halfH + Math.min(0.5, h * 0.03);
    bumper.material = makeAccentMat(scene, `matBump_${instanceId}`, darken(baseCol, 0.75), 0.8, 0.05);
    tagDecor(bumper, root);
    return root;
  }

  // 2. CAMERA LENS CASE (cylindrical padded pouch with zipper band & lid seam)
  if (isLens) {
    const diam = Math.min(base.x, base.z);
    root = MeshBuilder.CreateCylinder(
      `item_${instanceId}`,
      { diameter: diam, height: base.y, tessellation: 28 },
      scene
    );
    const zipBand = MeshBuilder.CreateTorus(
      `decor_lzip_${instanceId}`,
      { diameter: diam * 0.99, thickness: Math.max(0.22, diam * 0.04), tessellation: 28 },
      scene
    );
    zipBand.position.y = base.y * 0.34;
    zipBand.material = makeAccentMat(scene, `matLZip_${instanceId}`, new Color3(0.08, 0.09, 0.1), 0.6, 0.35);
    tagDecor(zipBand, root);
    return root;
  }

  // 3. GENERIC CYLINDER
  if (item.shape === 'cylinder') {
    const diam = Math.min(base.x, base.z);
    root = MeshBuilder.CreateCylinder(
      `item_${instanceId}`,
      { diameter: diam, height: base.y, tessellation: 26 },
      scene
    );
    if (Math.abs(base.x - base.z) > 0.2) {
      root.scaling.x = base.x / Math.max(0.1, diam);
      root.scaling.z = base.z / Math.max(0.1, diam);
    }
    return root;
  }

  // 4. CAPSULE ITEMS (Rolled jacket, Dopp kit, Sunglasses hard case)
  if (item.shape === 'capsule') {
    const maxAxis = Math.max(base.x, base.y, base.z);
    const isXLong = base.x >= base.y && base.x >= base.z;
    const isZLong = !isXLong && base.z >= base.y;
    const r = isXLong
      ? Math.min(base.y, base.z) / 2
      : isZLong
      ? Math.min(base.x, base.y) / 2
      : Math.min(base.x, base.z) / 2;

    if (isDoppOrPouch) {
      // Structured rounded pouch body fits box better while staying visually soft
      root = MeshBuilder.CreateBox(
        `item_${instanceId}`,
        { width: base.x * 0.97, height: base.y * 0.96, depth: base.z * 0.97 },
        scene
      );
      // Waterproof top zipper strip
      const zip = MeshBuilder.CreateBox(
        `decor_dzip_${instanceId}`,
        { width: base.x * 0.92, height: Math.max(0.28, base.y * 0.08), depth: Math.max(0.5, base.z * 0.14) },
        scene
      );
      zip.position.y = base.y * 0.47;
      zip.material = makeAccentMat(scene, `matDZip_${instanceId}`, new Color3(0.12, 0.13, 0.15), 0.48, 0.25);
      tagDecor(zip, root);

      // Front pocket zip seam
      const fZip = MeshBuilder.CreateBox(
        `decor_dfzip_${instanceId}`,
        { width: base.x * 0.86, height: Math.max(0.22, base.y * 0.06), depth: 0.24 },
        scene
      );
      fZip.position.set(0, base.y * 0.16, base.z * 0.485);
      fZip.material = zip.material;
      tagDecor(fZip, root);

      // Side grab loop
      const handle = MeshBuilder.CreateBox(
        `decor_dhand_${instanceId}`,
        { width: 0.36, height: base.y * 0.28, depth: base.z * 0.44 },
        scene
      );
      handle.position.set(base.x * 0.485, 0, 0);
      handle.material = makeAccentMat(scene, `matDH_${instanceId}`, new Color3(0.15, 0.16, 0.18), 0.82, 0.05);
      tagDecor(handle, root);
      return root;
    }

    root = MeshBuilder.CreateCapsule(
      `item_${instanceId}`,
      {
        radius: Math.max(0.6, r),
        height: Math.max(r * 2 + 0.2, maxAxis),
        tessellation: 20,
        subdivisions: 4,
      },
      scene
    );
    if (isXLong) {
      root.rotation.z = Math.PI / 2;
      root.bakeCurrentTransformIntoVertices();
    } else if (isZLong) {
      root.rotation.x = Math.PI / 2;
      root.bakeCurrentTransformIntoVertices();
    }

    if (isRolledJacket) {
      // Cinch elastic band around center of rolled jacket
      const strap = MeshBuilder.CreateTorus(
        `decor_strap_${instanceId}`,
        { diameter: r * 1.98, thickness: Math.max(0.28, r * 0.1), tessellation: 24 },
        scene
      );
      if (isXLong) strap.rotation.z = Math.PI / 2;
      else if (isZLong) strap.rotation.x = Math.PI / 2;
      strap.material = makeAccentMat(scene, `matStrap_${instanceId}`, darken(baseCol, 0.55), 0.72, 0.02);
      tagDecor(strap, root);

      // Secondary fold seam ring
      const seam2 = MeshBuilder.CreateTorus(
        `decor_seam_${instanceId}`,
        { diameter: r * 1.96, thickness: Math.max(0.18, r * 0.055), tessellation: 24 },
        scene
      );
      if (isXLong) {
        seam2.rotation.z = Math.PI / 2;
        seam2.position.x = maxAxis * 0.18;
      } else if (isZLong) {
        seam2.rotation.x = Math.PI / 2;
        seam2.position.z = maxAxis * 0.18;
      } else {
        seam2.position.y = maxAxis * 0.18;
      }
      seam2.material = makeAccentMat(scene, `matSeam_${instanceId}`, darken(baseCol, 0.72), 0.85, 0);
      tagDecor(seam2, root);
    } else if (isSunglasses) {
      // Clamshell horizontal hinge seam
      const seam = MeshBuilder.CreateBox(
        `decor_sseam_${instanceId}`,
        { width: base.x * 0.94, height: 0.16, depth: base.z * 0.98 },
        scene
      );
      seam.material = makeAccentMat(scene, `matSS_${instanceId}`, new Color3(0.03, 0.03, 0.04), 0.35, 0.2);
      tagDecor(seam, root);
    }

    return root;
  }

  // 5. SNEAKERS / PAIR OF SHOES (Two sculpted shoes with white cushioned midsole + dark collar!)
  if (isSneakers) {
    // Invisible bounding anchor kept transparent for exact pick/shadow envelope
    root = MeshBuilder.CreateBox(
      `item_${instanceId}`,
      { width: base.x, height: base.y, depth: base.z },
      scene
    );
    const shoeLen = base.x * 0.94;
    const shoeW = base.z * 0.44;
    const shoeH = base.y * 0.84;
    const soleH = Math.max(1.2, base.y * 0.24);
    const whiteSoleMat = makeAccentMat(scene, `matSole_${instanceId}`, new Color3(0.93, 0.94, 0.95), 0.65, 0.02);
    const upperMat = makeAccentMat(scene, `matUpper_${instanceId}`, baseCol, 0.82, 0.02);
    const collarMat = makeAccentMat(scene, `matCollar_${instanceId}`, darken(baseCol, 0.48), 0.88, 0);

    for (const side of [-1, 1]) {
      const zOff = side * (base.z * 0.245);
      const sole = MeshBuilder.CreateBox(
        `decor_sole_${instanceId}_${side}`,
        { width: shoeLen, height: soleH, depth: shoeW },
        scene
      );
      sole.position.set(0, -base.y / 2 + soleH / 2 + 0.1, zOff);
      sole.material = whiteSoleMat;
      tagDecor(sole, root);

      const upper = MeshBuilder.CreateBox(
        `decor_upper_${instanceId}_${side}`,
        { width: shoeLen * 0.88, height: shoeH - soleH, depth: shoeW * 0.9 },
        scene
      );
      upper.position.set(-shoeLen * 0.03, -base.y / 2 + soleH + (shoeH - soleH) / 2, zOff);
      upper.material = upperMat;
      tagDecor(upper, root);

      // Rounded toe dome
      const toe = MeshBuilder.CreateCylinder(
        `decor_toe_${instanceId}_${side}`,
        { diameter: shoeW * 0.88, height: (shoeH - soleH) * 0.68, tessellation: 18 },
        scene
      );
      toe.position.set(shoeLen * 0.3, -base.y / 2 + soleH + (shoeH - soleH) * 0.34, zOff);
      toe.scaling.x = 1.25;
      toe.material = upperMat;
      tagDecor(toe, root);

      // Dark ankle opening
      const collar = MeshBuilder.CreateCylinder(
        `decor_scol_${instanceId}_${side}`,
        { diameter: shoeW * 0.62, height: 0.4, tessellation: 14 },
        scene
      );
      collar.position.set(-shoeLen * 0.24, -base.y / 2 + shoeH - 0.15, zOff);
      collar.material = collarMat;
      tagDecor(collar, root);

      // Laces highlight strip
      const lace = MeshBuilder.CreateBox(
        `decor_lace_${instanceId}_${side}`,
        { width: shoeLen * 0.28, height: 0.25, depth: shoeW * 0.56 },
        scene
      );
      lace.position.set(shoeLen * 0.06, -base.y / 2 + shoeH - 0.1, zOff);
      lace.material = lighten(baseCol, 0.25) ? makeAccentMat(scene, `matLace_${instanceId}_${side}`, lighten(baseCol, 0.22), 0.78, 0) : whiteSoleMat;
      tagDecor(lace, root);
    }
    // Tag root metadata so material updater keeps root itself subtly ghosted for sneakers
    root.metadata = { isShoeEnvelope: true };
    return root;
  }

  // 6. DEFAULT BOX / FLAT ITEMS
  root = MeshBuilder.CreateBox(
    `item_${instanceId}`,
    { width: base.x, height: base.y, depth: base.z },
    scene
  );

  // Packing Cube: dark mesh ventilation lid window + dual perimeter zipper + side grab tab
  if (isPackingCube) {
    const meshTex = getOrCreateSurfaceTexture(scene, texCache, 'mesh');
    const meshMat = new StandardMaterial(`matMeshLid_${instanceId}`, scene);
    meshMat.diffuseTexture = meshTex;
    meshMat.diffuseColor = darken(baseCol, 0.78);
    meshMat.specularColor = new Color3(0.08, 0.08, 0.08);
    const lid = MeshBuilder.CreateBox(
      `decor_lid_${instanceId}`,
      { width: base.x * 0.72, height: 0.22, depth: base.z * 0.64 },
      scene
    );
    lid.position.y = base.y * 0.5 - 0.02;
    lid.material = meshMat;
    tagDecor(lid, root);

    // Front face zipper line
    const zipMat = makeAccentMat(scene, `matCZip_${instanceId}`, new Color3(0.11, 0.13, 0.16), 0.55, 0.2);
    const zipBar = MeshBuilder.CreateBox(
      `decor_zip_${instanceId}`,
      { width: base.x * 0.99, height: 0.34, depth: base.z * 0.995 },
      scene
    );
    zipBar.position.y = base.y * 0.32;
    zipBar.material = zipMat;
    // Slight inset so top mesh stays clear; scale Y very thin
    tagDecor(zipBar, root);

    // Front webbing handle
    const tab = MeshBuilder.CreateBox(
      `decor_tab_${instanceId}`,
      { width: Math.min(8, base.x * 0.34), height: Math.max(1.2, base.y * 0.2), depth: 0.24 },
      scene
    );
    tab.position.set(0, -base.y * 0.06, base.z * 0.5 - 0.02);
    tab.material = makeAccentMat(scene, `matTab_${instanceId}`, darken(baseCol, 0.68), 0.85, 0);
    tagDecor(tab, root);
    return root;
  }

  // Camera case / Tech pouch (box): top handle + zipper seam
  if (isDoppOrPouch) {
    const zipMat = makeAccentMat(scene, `matPZip_${instanceId}`, new Color3(0.1, 0.11, 0.13), 0.48, 0.28);
    const seam = MeshBuilder.CreateBox(
      `decor_pzip_${instanceId}`,
      { width: base.x * 0.995, height: Math.max(0.26, base.y * 0.045), depth: base.z * 0.995 },
      scene
    );
    seam.position.y = base.y * 0.28;
    seam.material = zipMat;
    tagDecor(seam, root);

    if (item.category === 'camera') {
      const handle = MeshBuilder.CreateBox(
        `decor_chand_${instanceId}`,
        { width: base.x * 0.48, height: Math.max(0.55, base.y * 0.08), depth: Math.min(2.4, base.z * 0.22) },
        scene
      );
      handle.position.y = base.y * 0.49;
      handle.material = zipMat;
      tagDecor(handle, root);
    }
    return root;
  }

  // Laptop: sleek hinge spine + brushed edge trim
  if (isLaptop) {
    const hinge = MeshBuilder.CreateBox(
      `decor_hinge_${instanceId}`,
      { width: base.x * 0.82, height: 0.35, depth: base.z * 0.92 },
      scene
    );
    hinge.position.y = -base.y * 0.5 + 0.2;
    hinge.material = makeAccentMat(scene, `matHinge_${instanceId}`, new Color3(0.12, 0.13, 0.15), 0.4, 0.5);
    tagDecor(hinge, root);

    const seam = MeshBuilder.CreateBox(
      `decor_lseam_${instanceId}`,
      { width: base.x * 0.99, height: base.y * 0.99, depth: 0.16 },
      scene
    );
    seam.material = makeAccentMat(scene, `matLSeam_${instanceId}`, new Color3(0.15, 0.16, 0.19), 0.35, 0.6);
    tagDecor(seam, root);
    return root;
  }

  // Tablet in folio: slim magnetic clasp tab
  if (isTablet) {
    const clasp = MeshBuilder.CreateBox(
      `decor_clasp_${instanceId}`,
      { width: 2.2, height: 4.0, depth: base.z * 1.01 },
      scene
    );
    clasp.position.set(base.x * 0.45, 0, 0);
    clasp.material = makeAccentMat(scene, `matClasp_${instanceId}`, darken(baseCol, 0.72), 0.82, 0.05);
    tagDecor(clasp, root);
    return root;
  }

  // A5 Notebook: warm cream paper block edge + vertical dark elastic band
  if (isNotebook) {
    const pages = MeshBuilder.CreateBox(
      `decor_pages_${instanceId}`,
      { width: base.x * 0.94, height: base.y * 0.96, depth: base.z * 0.72 },
      scene
    );
    pages.position.x = 0.25;
    pages.material = makeAccentMat(scene, `matPages_${instanceId}`, new Color3(0.95, 0.92, 0.84), 0.9, 0);
    tagDecor(pages, root);

    const band = MeshBuilder.CreateBox(
      `decor_band_${instanceId}`,
      { width: 0.9, height: base.y * 1.005, depth: base.z * 1.01 },
      scene
    );
    band.position.x = base.x * 0.26;
    band.material = makeAccentMat(scene, `matBand_${instanceId}`, new Color3(0.15, 0.16, 0.18), 0.78, 0);
    tagDecor(band, root);
    return root;
  }

  // Leather passport wallet: stitched edge trim
  if (isWallet) {
    const fold = MeshBuilder.CreateBox(
      `decor_fold_${instanceId}`,
      { width: 0.35, height: base.y * 0.99, depth: base.z * 1.005 },
      scene
    );
    fold.position.x = -base.x * 0.49;
    fold.material = makeAccentMat(scene, `matFold_${instanceId}`, darken(baseCol, 0.72), 0.65, 0.05);
    tagDecor(fold, root);
    return root;
  }

  return root;
}

/** Ensures Babylon Texture imports stay cleanly typed for caller convenience */
export type { Vector2 };
