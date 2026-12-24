import React, { useEffect, useRef, useState } from 'react';
import {
  ArcRotateCamera,
  Color3,
  Color4,
  DirectionalLight,
  DynamicTexture,
  Engine,
  HemisphericLight,
  LinesMesh,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Plane,
  PointerDragBehavior,
  PointerEventTypes,
  Quaternion,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import { Box, Compass, Layers } from 'lucide-react';
import type {
  BagSpec,
  CollisionReport,
  GearItem,
  PackingMetrics,
  PlacedItem,
  PocketSpec,
  Vec3,
} from '../types/packing';
import {
  boxGapDistance,
  computeDropPreview,
  computeMagneticSnap,
  dropItemToSurfaceDetailed,
  findNearestPocketId,
  findNearestValidPlacement,
  getBagEffectiveOuterDimensions,
  getBoxFromPlacement,
  getPocketBounds,
  getPocketTaperedBoundsAtY,
} from '../lib/binPacking';
import { formatItemWeight, formatLength, type UnitSystem } from '../lib/units';
import {
  buildRealisticItemMesh,
  getOrCreateSurfaceTexture,
  getSurfaceKindForItem,
} from '../lib/proceduralItemMesh';

export type CameraPreset = 'iso' | 'front' | 'top' | 'side';

interface BabylonViewportProps {
  bag: BagSpec;
  items: GearItem[];
  placements: PlacedItem[];
  collisions: CollisionReport;
  metrics: PackingMetrics;
  selectedInstanceId: string | null;
  activePocketId: string | null;
  onSelectInstance: (instanceId: string | null) => void;
  onMovePlacement: (instanceId: string, newPos: Vec3, newPocketId: string) => void;
  onDragEnd: () => void;
  xrayMode: boolean;
  explodeAmount: number; // 0 to 1
  showGrid: boolean;
  showCoG: boolean;
  showBagPhoto: boolean;
  dragAxisMode: 'xz' | 'y';
  snapToGrid: boolean;
  playbackStepLimit: number | null; // null = show all
  cameraPresetRequest: { preset: CameraPreset; seq: number } | null;
  cutawayRatio?: number; // 0 = off, 0.05..0.95 = slice from front toward back
  showLabels?: boolean;
  unitSystem?: UnitSystem;
  dimmedInstanceIds?: Set<string>;
  autoDropOnRelease?: boolean;
  swapSourceInstanceId?: string | null;
  onDropItemFromSidebar?: (itemId: string, pocketId: string, targetPos?: Vec3) => void;
  onDragStatusNotice?: (msg: string | null) => void;
  captureRef?: React.MutableRefObject<(() => string | null) | null>;
}

function hexToColor3(hex: string, fallback = '#64748B'): Color3 {
  try {
    const clean = /^#([0-9a-fA-F]{6})$/.test(hex) ? hex : fallback;
    return Color3.FromHexString(clean);
  } catch {
    return Color3.FromHexString(fallback);
  }
}

function getPocketExplodeOffset(pocket: PocketSpec, bag: BagSpec, amount: number): Vector3 {
  if (amount <= 0.001) return Vector3.Zero();
  const dist = amount * Math.max(bag.width, bag.depth) * 0.65;
  switch (pocket.type) {
    case 'laptop':
      return new Vector3(0, 0, -dist * 0.95);
    case 'front':
      return new Vector3(0, 0, dist * 0.95);
    case 'top':
      return new Vector3(0, dist * 0.55, dist * 0.85);
    case 'side':
      return new Vector3(pocket.offsetX >= 0 ? dist * 0.85 : -dist * 0.85, 0, 0);
    case 'shoe':
      return new Vector3(pocket.offsetX >= 0 ? dist * 0.85 : -dist * 0.85, 0, 0);
    case 'mesh':
      return new Vector3(0, dist * 0.4, dist * 0.6);
    default:
      return Vector3.Zero();
  }
}

function createStudioGridTexture(scene: Scene): DynamicTexture {
  const size = 1024;
  const tex = new DynamicTexture('studioGridTex', size, scene, true);
  tex.hasAlpha = true;
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, size, size);

  // Subtle floor base disc
  const center = size / 2;
  const grad = ctx.createRadialGradient(center, center, 20, center, center, size * 0.49);
  grad.addColorStop(0, 'rgba(255,255,255,0.92)');
  grad.addColorStop(0.7, 'rgba(241,245,249,0.72)');
  grad.addColorStop(1, 'rgba(236,239,244,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Minor grid (every 5 cm on a 200cm floor = 40 cells)
  const cells = 40;
  const step = size / cells;
  for (let i = 0; i <= cells; i++) {
    const pos = i * step;
    const isMajor = i % 2 === 0;
    const isCenter = i === cells / 2;
    ctx.beginPath();
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, size);
    ctx.strokeStyle = isCenter
      ? 'rgba(234, 88, 12, 0.25)'
      : isMajor
      ? 'rgba(100, 116, 139, 0.22)'
      : 'rgba(148, 163, 184, 0.1)';
    ctx.lineWidth = isCenter ? 2 : isMajor ? 1.25 : 0.75;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, pos);
    ctx.lineTo(size, pos);
    ctx.stroke();
  }

  // Soft circular edge mask fade
  ctx.globalCompositeOperation = 'destination-in';
  const mask = ctx.createRadialGradient(center, center, size * 0.18, center, center, size * 0.48);
  mask.addColorStop(0, 'rgba(0,0,0,1)');
  mask.addColorStop(0.72, 'rgba(0,0,0,0.8)');
  mask.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'source-over';

  tex.update();
  return tex;
}

function createWireBoxLines(
  name: string,
  w: number,
  h: number,
  d: number,
  color: Color3,
  scene: Scene,
  alpha = 0.85
): LinesMesh {
  const hw = w / 2;
  const hh = h / 2;
  const hd = d / 2;
  const lines = [
    [new Vector3(-hw, -hh, -hd), new Vector3(hw, -hh, -hd)],
    [new Vector3(hw, -hh, -hd), new Vector3(hw, -hh, hd)],
    [new Vector3(hw, -hh, hd), new Vector3(-hw, -hh, hd)],
    [new Vector3(-hw, -hh, hd), new Vector3(-hw, -hh, -hd)],
    [new Vector3(-hw, hh, -hd), new Vector3(hw, hh, -hd)],
    [new Vector3(hw, hh, -hd), new Vector3(hw, hh, hd)],
    [new Vector3(hw, hh, hd), new Vector3(-hw, hh, hd)],
    [new Vector3(-hw, hh, hd), new Vector3(-hw, hh, -hd)],
    [new Vector3(-hw, -hh, -hd), new Vector3(-hw, hh, -hd)],
    [new Vector3(hw, -hh, -hd), new Vector3(hw, hh, -hd)],
    [new Vector3(hw, -hh, hd), new Vector3(hw, hh, hd)],
    [new Vector3(-hw, -hh, hd), new Vector3(-hw, hh, hd)],
  ];
  const mesh = MeshBuilder.CreateLineSystem(name, { lines }, scene);
  mesh.color = color;
  mesh.alpha = alpha;
  mesh.isPickable = false;
  return mesh;
}

function createDashedWireBoxLines(
  name: string,
  w: number,
  h: number,
  d: number,
  color: Color3,
  scene: Scene,
  alpha = 0.7,
  dashLen = 1.6,
  gapLen = 1.1
): LinesMesh {
  const hw = w / 2;
  const hh = h / 2;
  const hd = d / 2;
  const edges: Array<[Vector3, Vector3]> = [
    [new Vector3(-hw, -hh, -hd), new Vector3(hw, -hh, -hd)],
    [new Vector3(hw, -hh, -hd), new Vector3(hw, -hh, hd)],
    [new Vector3(hw, -hh, hd), new Vector3(-hw, -hh, hd)],
    [new Vector3(-hw, -hh, hd), new Vector3(-hw, -hh, -hd)],
    [new Vector3(-hw, hh, -hd), new Vector3(hw, hh, -hd)],
    [new Vector3(hw, hh, -hd), new Vector3(hw, hh, hd)],
    [new Vector3(hw, hh, hd), new Vector3(-hw, hh, hd)],
    [new Vector3(-hw, hh, hd), new Vector3(-hw, hh, -hd)],
    [new Vector3(-hw, -hh, -hd), new Vector3(-hw, hh, -hd)],
    [new Vector3(hw, -hh, -hd), new Vector3(hw, hh, -hd)],
    [new Vector3(hw, -hh, hd), new Vector3(hw, hh, hd)],
    [new Vector3(-hw, -hh, hd), new Vector3(-hw, hh, hd)],
  ];
  const lines: Vector3[][] = [];
  const step = dashLen + gapLen;
  for (const [a, b] of edges) {
    const dist = Vector3.Distance(a, b);
    const dir = b.subtract(a).normalize();
    for (let t = 0; t < dist; t += step) {
      const end = Math.min(dist, t + dashLen);
      lines.push([a.add(dir.scale(t)), a.add(dir.scale(end))]);
    }
  }
  const mesh = MeshBuilder.CreateLineSystem(name, { lines }, scene);
  mesh.color = color;
  mesh.alpha = alpha;
  mesh.isPickable = false;
  return mesh;
}

function createTaperedPocketWireLines(
  name: string,
  bw: number,
  bd: number,
  tw: number,
  td: number,
  h: number,
  color: Color3,
  scene: Scene,
  alpha = 0.85
): LinesMesh {
  const hbw = bw / 2;
  const hbd = bd / 2;
  const htw = tw / 2;
  const htd = td / 2;
  const hh = h / 2;
  const lines = [
    // Bottom base
    [new Vector3(-hbw, -hh, -hbd), new Vector3(hbw, -hh, -hbd)],
    [new Vector3(hbw, -hh, -hbd), new Vector3(hbw, -hh, hbd)],
    [new Vector3(hbw, -hh, hbd), new Vector3(-hbw, -hh, hbd)],
    [new Vector3(-hbw, -hh, hbd), new Vector3(-hbw, -hh, -hbd)],
    // Top tapered opening
    [new Vector3(-htw, hh, -htd), new Vector3(htw, hh, -htd)],
    [new Vector3(htw, hh, -htd), new Vector3(htw, hh, htd)],
    [new Vector3(htw, hh, htd), new Vector3(-htw, hh, htd)],
    [new Vector3(-htw, hh, htd), new Vector3(-htw, hh, -htd)],
    // Sloped corner walls
    [new Vector3(-hbw, -hh, -hbd), new Vector3(-htw, hh, -htd)],
    [new Vector3(hbw, -hh, -hbd), new Vector3(htw, hh, -htd)],
    [new Vector3(hbw, -hh, hbd), new Vector3(htw, hh, htd)],
    [new Vector3(-hbw, -hh, hbd), new Vector3(-htw, hh, htd)],
  ];
  const mesh = MeshBuilder.CreateLineSystem(name, { lines }, scene);
  mesh.color = color;
  mesh.alpha = alpha;
  mesh.isPickable = false;
  return mesh;
}

function createTaperedPocketShellMesh(
  name: string,
  bw: number,
  bd: number,
  tw: number,
  td: number,
  h: number,
  scene: Scene
): Mesh {
  const hbw = bw / 2;
  const hbd = bd / 2;
  const htw = tw / 2;
  const htd = td / 2;
  const hh = h / 2;
  const positions = [
    // Bottom (0..3)
    -hbw, -hh, -hbd,
    hbw, -hh, -hbd,
    hbw, -hh, hbd,
    -hbw, -hh, hbd,
    // Top (4..7)
    -htw, hh, -htd,
    htw, hh, -htd,
    htw, hh, htd,
    -htw, hh, htd,
  ];
  const indices = [
    0, 1, 2, 0, 2, 3, // bottom
    4, 6, 5, 4, 7, 6, // top
    0, 5, 1, 0, 4, 5, // back
    2, 7, 3, 2, 6, 7, // front
    0, 3, 7, 0, 7, 4, // left
    1, 5, 6, 1, 6, 2, // right
  ];
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.applyToMesh(mesh);
  return mesh;
}

export const BabylonViewport: React.FC<BabylonViewportProps> = ({
  bag,
  items,
  placements,
  collisions,
  metrics,
  selectedInstanceId,
  activePocketId,
  onSelectInstance,
  onMovePlacement,
  onDragEnd,
  xrayMode,
  explodeAmount,
  showGrid,
  showCoG,
  showBagPhoto,
  dragAxisMode,
  snapToGrid,
  playbackStepLimit,
  cameraPresetRequest,
  cutawayRatio = 0,
  showLabels = false,
  unitSystem = 'metric',
  dimmedInstanceIds,
  autoDropOnRelease = true,
  swapSourceInstanceId = null,
  onDropItemFromSidebar,
  onDragStatusNotice,
  captureRef,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragHudRef = useRef<HTMLDivElement | null>(null);
  const labelNodesRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const labelStateRef = useRef({
    showLabels,
    placements,
    items,
    bag,
    explodeAmount,
    playbackStepLimit,
    unitSystem,
  });
  labelStateRef.current = {
    showLabels,
    placements,
    items,
    bag,
    explodeAmount,
    playbackStepLimit,
    unitSystem,
  };
  const [webglError, setWebglError] = useState<string | null>(null);
  const [shiftHeld, setShiftHeld] = useState(false);
  const [isSidebarDragOver, setIsSidebarDragOver] = useState(false);

  const sceneRef = useRef<Scene | null>(null);
  const cameraRef = useRef<ArcRotateCamera | null>(null);
  const shadowGenRef = useRef<ShadowGenerator | null>(null);
  const gridMeshRef = useRef<Mesh | null>(null);
  const bagRootRef = useRef<TransformNode | null>(null);
  const itemsRootRef = useRef<TransformNode | null>(null);
  const overlayRootRef = useRef<TransformNode | null>(null);
  const dragGuidesRootRef = useRef<TransformNode | null>(null);
  const cogRootRef = useRef<TransformNode | null>(null);

  // Camera target lerp state
  const camTargetAnimRef = useRef<{
    alpha: number;
    beta: number;
    radius: number;
    target: Vector3;
  } | null>(null);

  // Keep latest callbacks/flags inside refs for drag handlers
  const callbacksRef = useRef({
    bag,
    items,
    placements,
    onSelectInstance,
    onMovePlacement,
    onDragEnd,
    onDragStatusNotice,
    snapToGrid,
    autoDropOnRelease,
    explodeAmount,
    unitSystem,
  });
  callbacksRef.current = {
    bag,
    items,
    placements,
    onSelectInstance,
    onMovePlacement,
    onDragEnd,
    onDragStatusNotice,
    snapToGrid,
    autoDropOnRelease,
    explodeAmount,
    unitSystem,
  };

  const dragBehaviorsRef = useRef<Map<string, PointerDragBehavior>>(new Map());
  const itemMeshMapRef = useRef<Map<string, Mesh>>(new Map());
  const draggingInstanceRef = useRef<string | null>(null);
  const dragStartStateRef = useRef<{
    instanceId: string;
    pos: Vec3;
    pocketId: string;
    locked: boolean;
  } | null>(null);
  const dragCanceledRef = useRef(false);
  const altHeldRef = useRef(false);
  const photoTexCacheRef = useRef<Map<string, Texture>>(new Map());
  const procTexCacheRef = useRef<Map<string, DynamicTexture>>(new Map());
  const dragRafRef = useRef<number | null>(null);
  const pendingDragRef = useRef<{ instanceId: string; pos: Vec3; pocketId: string } | null>(null);

  // Track Shift (vertical lift), Alt (free unsnapped drag), and Escape (cancel active drag)
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftHeld(true);
      if (e.key === 'Alt') altHeldRef.current = true;
      if (e.key === 'Escape' && draggingInstanceRef.current && dragStartStateRef.current) {
        const start = dragStartStateRef.current;
        dragCanceledRef.current = true;
        if (dragRafRef.current !== null) {
          cancelAnimationFrame(dragRafRef.current);
          dragRafRef.current = null;
        }
        pendingDragRef.current = null;
        const m = itemMeshMapRef.current.get(start.instanceId);
        const curBag = callbacksRef.current.bag;
        const pk = curBag.pockets.find((p) => p.id === start.pocketId);
        const exp = pk ? getPocketExplodeOffset(pk, curBag, callbacksRef.current.explodeAmount) : Vector3.Zero();
        if (m) {
          m.position.set(start.pos.x + exp.x, start.pos.y + exp.y, start.pos.z + exp.z);
        }
        if (dragGuidesRootRef.current) {
          dragGuidesRootRef.current.getChildren().forEach((c) => c.dispose(false, true));
        }
        if (dragHudRef.current) {
          dragHudRef.current.style.opacity = '0';
        }
        callbacksRef.current.onMovePlacement(start.instanceId, start.pos, start.pocketId);
        callbacksRef.current.onDragStatusNotice?.('Drag canceled — restored previous spot.');
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftHeld(false);
      if (e.key === 'Alt') altHeldRef.current = false;
    };
    const onBlur = () => {
      setShiftHeld(false);
      altHeldRef.current = false;
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Initialize Babylon.js engine and scene once
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let engine: Engine;
    try {
      engine = new Engine(canvas, true, {
        preserveDrawingBuffer: true,
        stencil: true,
        antialias: true,
      });
    } catch {
      setWebglError('WebGL is not available in this browser environment.');
      return;
    }

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('WebGL context was lost. Restoring graphics…');
    };
    const onContextRestored = () => {
      setWebglError(null);
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new Scene(engine);
    scene.clearColor = new Color4(0.925, 0.937, 0.957, 1); // #ECEFF4 crisp light studio
    sceneRef.current = scene;

    // ArcRotateCamera framed nicely on a ~52cm tall bag resting on Y=0
    const camera = new ArcRotateCamera(
      'studioCamera',
      -Math.PI / 3.2,
      Math.PI / 2.65,
      98,
      new Vector3(0, 24, 0),
      scene
    );
    camera.lowerRadiusLimit = 28;
    camera.upperRadiusLimit = 230;
    camera.lowerBetaLimit = 0.08;
    camera.upperBetaLimit = Math.PI / 2 - 0.03;
    camera.wheelDeltaPercentage = 0.015;
    camera.panningSensibility = 45;
    camera.attachControl(canvas, true);
    cameraRef.current = camera;

    // Three-point studio lighting
    const hemiLight = new HemisphericLight('fillLight', new Vector3(0, 1, 0), scene);
    hemiLight.intensity = 0.95;
    hemiLight.diffuse = new Color3(0.95, 0.97, 1.0);
    hemiLight.groundColor = new Color3(0.76, 0.79, 0.84);

    const keyLight = new DirectionalLight('keyLight', new Vector3(-0.55, -0.9, -0.6), scene);
    keyLight.position = new Vector3(65, 110, 75);
    keyLight.intensity = 1.2;
    keyLight.diffuse = new Color3(1.0, 0.97, 0.93);

    const rimLight = new DirectionalLight('rimLight', new Vector3(0.6, -0.4, 0.8), scene);
    rimLight.position = new Vector3(-70, 55, -80);
    rimLight.intensity = 0.55;
    rimLight.diffuse = new Color3(0.86, 0.92, 1.0);

    const shadowGen = new ShadowGenerator(1024, keyLight);
    shadowGen.useBlurExponentialShadowMap = true;
    shadowGen.blurKernel = 18;
    shadowGen.darkness = 0.3;
    shadowGenRef.current = shadowGen;

    // Studio shadow receiver plane
    const groundShadow = MeshBuilder.CreateDisc('groundShadow', { radius: 95, tessellation: 48 }, scene);
    groundShadow.rotation.x = Math.PI / 2;
    groundShadow.position.y = -0.15;
    groundShadow.receiveShadows = true;
    groundShadow.isPickable = false;
    const shadowMat = new StandardMaterial('groundShadowMat', scene);
    shadowMat.diffuseColor = new Color3(0.92, 0.935, 0.955);
    shadowMat.specularColor = Color3.Black();
    shadowMat.alpha = 0.7;
    groundShadow.material = shadowMat;

    // Studio metric grid plane (200cm x 200cm)
    const gridPlane = MeshBuilder.CreateGround('studioGrid', { width: 200, height: 200 }, scene);
    gridPlane.position.y = -0.05;
    gridPlane.receiveShadows = true;
    gridPlane.isPickable = false;
    const gridMat = new StandardMaterial('studioGridMat', scene);
    gridMat.diffuseTexture = createStudioGridTexture(scene);
    gridMat.diffuseTexture.hasAlpha = true;
    gridMat.useAlphaFromDiffuseTexture = true;
    gridMat.specularColor = Color3.Black();
    gridMat.emissiveColor = new Color3(0.25, 0.25, 0.28);
    gridPlane.material = gridMat;
    gridMeshRef.current = gridPlane;

    // Hierarchy roots
    bagRootRef.current = new TransformNode('bagRoot', scene);
    itemsRootRef.current = new TransformNode('itemsRoot', scene);
    overlayRootRef.current = new TransformNode('overlayRoot', scene);
    dragGuidesRootRef.current = new TransformNode('dragGuidesRoot', scene);
    cogRootRef.current = new TransformNode('cogRoot', scene);

    // Click empty background to deselect
    scene.onPointerObservable.add((pointerInfo) => {
      if (pointerInfo.type === PointerEventTypes.POINTERTAP) {
        const pick = pointerInfo.pickInfo;
        if (!pick?.hit || !pick.pickedMesh?.metadata?.instanceId) {
          callbacksRef.current.onSelectInstance(null);
        }
      }
      // Cancel smooth camera animation when user manually drags/zooms
      if (
        pointerInfo.type === PointerEventTypes.POINTERDOWN ||
        pointerInfo.type === PointerEventTypes.POINTERWHEEL
      ) {
        camTargetAnimRef.current = null;
      }
    });

    // Smooth camera preset lerping
    scene.onBeforeRenderObservable.add(() => {
      const anim = camTargetAnimRef.current;
      if (anim) {
        const k = 0.14;
        camera.alpha += (anim.alpha - camera.alpha) * k;
        camera.beta += (anim.beta - camera.beta) * k;
        camera.radius += (anim.radius - camera.radius) * k;
        camera.target = Vector3.Lerp(camera.target, anim.target, k);
        if (
          Math.abs(anim.alpha - camera.alpha) < 0.005 &&
          Math.abs(anim.beta - camera.beta) < 0.005 &&
          Math.abs(anim.radius - camera.radius) < 0.1
        ) {
          camera.alpha = anim.alpha;
          camera.beta = anim.beta;
          camera.radius = anim.radius;
          camera.target.copyFrom(anim.target);
          camTargetAnimRef.current = null;
        }
      }
    });

    scene.onAfterRenderObservable.add(() => {
      const ls = labelStateRef.current;
      if (!ls.showLabels || labelNodesRef.current.size === 0) return;
      const rw = engine.getRenderWidth();
      const rh = engine.getRenderHeight();
      const dpr = engine.getHardwareScalingLevel();
      const transform = scene.getTransformMatrix();
      const viewport = camera.viewport.toGlobal(rw, rh);
      const pocketMap = new Map(ls.bag.pockets.map((p) => [p.id, p]));

      for (const pl of ls.placements) {
        const node = labelNodesRef.current.get(pl.instanceId);
        if (!node) continue;
        if (ls.playbackStepLimit !== null && pl.packOrder > ls.playbackStepLimit) {
          node.style.opacity = '0';
          continue;
        }
        const mesh = itemMeshMapRef.current.get(pl.instanceId);
        const pocket = pocketMap.get(pl.pocketId);
        const exp = pocket ? getPocketExplodeOffset(pocket, ls.bag, ls.explodeAmount) : Vector3.Zero();
        const worldPos = mesh
          ? mesh.position.add(new Vector3(0, pl.size.y / 2 + 1.2, 0))
          : new Vector3(
              pl.position.x + exp.x,
              pl.position.y + exp.y + pl.size.y / 2 + 1.2,
              pl.position.z + exp.z
            );
        const projected = Vector3.Project(worldPos, Matrix.Identity(), transform, viewport);
        if (projected.z < 0 || projected.z > 1) {
          node.style.opacity = '0';
          continue;
        }
        const px = projected.x * dpr;
        const py = projected.y * dpr;
        node.style.opacity = '1';
        node.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -100%)`;
      }
    });

    if (captureRef) {
      captureRef.current = () => {
        try {
          scene.render();
          const ls = labelStateRef.current;
          if (!ls.showLabels || ls.placements.length === 0) {
            return canvas.toDataURL('image/png');
          }

          const off = document.createElement('canvas');
          off.width = canvas.width;
          off.height = canvas.height;
          const ctx = off.getContext('2d');
          if (!ctx) return canvas.toDataURL('image/png');

          ctx.drawImage(canvas, 0, 0, off.width, off.height);

          const rw = engine.getRenderWidth();
          const rh = engine.getRenderHeight();
          const transform = scene.getTransformMatrix();
          const viewport = camera.viewport.toGlobal(rw, rh);
          const scale = off.width / Math.max(1, canvas.clientWidth || off.width);
          const pocketMap = new Map(ls.bag.pockets.map((p) => [p.id, p]));
          const itemMap = new Map(ls.items.map((it) => [it.id, it]));

          const fontSize = Math.round(10 * scale);
          const padX = Math.round(6 * scale);
          const padY = Math.round(3 * scale);
          const gap = Math.round(4 * scale);
          const radius = Math.round(4 * scale);
          const nameFont = `500 ${fontSize}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
          const wtFont = `400 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;

          ctx.textBaseline = 'middle';

          for (const pl of ls.placements) {
            if (ls.playbackStepLimit !== null && pl.packOrder > ls.playbackStepLimit) continue;
            const item = itemMap.get(pl.itemId);
            if (!item) continue;

            const mesh = itemMeshMapRef.current.get(pl.instanceId);
            const pocket = pocketMap.get(pl.pocketId);
            const exp = pocket
              ? getPocketExplodeOffset(pocket, ls.bag, ls.explodeAmount)
              : Vector3.Zero();
            const worldPos = mesh
              ? mesh.position.add(new Vector3(0, pl.size.y / 2 + 1.2, 0))
              : new Vector3(
                  pl.position.x + exp.x,
                  pl.position.y + exp.y + pl.size.y / 2 + 1.2,
                  pl.position.z + exp.z
                );
            const projected = Vector3.Project(worldPos, Matrix.Identity(), transform, viewport);
            if (
              projected.z < 0 ||
              projected.z > 1 ||
              projected.x < 0 ||
              projected.x > off.width ||
              projected.y < 0 ||
              projected.y > off.height
            ) {
              continue;
            }

            const wtText = formatItemWeight(item.weightG, ls.unitSystem);

            ctx.font = nameFont;
            const nameW = ctx.measureText(item.name).width;
            ctx.font = wtFont;
            const wtW = ctx.measureText(wtText).width;

            const boxW = nameW + gap + wtW + padX * 2;
            const boxH = fontSize + padY * 2;
            const bx = Math.max(2, Math.min(off.width - boxW - 2, projected.x - boxW / 2));
            const by = Math.max(2, Math.min(off.height - boxH - 2, projected.y - boxH));

            ctx.save();
            ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.85)';
            ctx.lineWidth = Math.max(1, scale * 0.8);
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') {
              ctx.roundRect(bx, by, boxW, boxH, radius);
            } else {
              ctx.rect(bx, by, boxW, boxH);
            }
            ctx.fill();
            ctx.stroke();

            const ty = by + boxH / 2;
            ctx.font = nameFont;
            ctx.fillStyle = '#0F172A';
            ctx.fillText(item.name, bx + padX, ty);
            ctx.font = wtFont;
            ctx.fillStyle = '#64748B';
            ctx.fillText(wtText, bx + padX + nameW + gap, ty);
            ctx.restore();
          }

          return off.toDataURL('image/png');
        } catch {
          return null;
        }
      };
    }

    engine.runRenderLoop(() => {
      scene.render();
    });

    const resizeObserver = new ResizeObserver(() => {
      engine.resize();
    });
    resizeObserver.observe(canvas);

    return () => {
      if (captureRef) captureRef.current = null;
      resizeObserver.disconnect();
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      photoTexCacheRef.current.forEach((t) => t.dispose());
      photoTexCacheRef.current.clear();
      procTexCacheRef.current.forEach((t) => t.dispose());
      procTexCacheRef.current.clear();
      scene.dispose();
      engine.dispose();
    };
  }, []);

  // Z-depth cutaway clipping plane (slices front-to-back to inspect interior layers)
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (!cutawayRatio || cutawayRatio <= 0.01) {
      scene.clipPlane = null;
      return;
    }
    const maxZ = bag.depth / 2 + 6;
    const minZ = -bag.depth / 2 + 2;
    const zCut = maxZ - Math.min(0.95, cutawayRatio) * (maxZ - minZ);
    scene.clipPlane = new Plane(0, 0, 1, -zCut);
  }, [cutawayRatio, bag.depth]);

  // Toggle grid visibility
  useEffect(() => {
    if (gridMeshRef.current) {
      gridMeshRef.current.setEnabled(showGrid);
    }
  }, [showGrid]);

  // Camera preset transitions
  useEffect(() => {
    if (!cameraPresetRequest || !cameraRef.current) return;
    const centerY = Math.max(16, bag.height * 0.48);
    const baseDist = Math.max(bag.width, bag.height, bag.depth) * 1.9 + explodeAmount * 36;
    const target = new Vector3(0, centerY, 0);

    switch (cameraPresetRequest.preset) {
      case 'front':
        camTargetAnimRef.current = { alpha: Math.PI / 2, beta: Math.PI / 2 - 0.06, radius: baseDist * 0.95, target };
        break;
      case 'top':
        camTargetAnimRef.current = { alpha: Math.PI / 2, beta: 0.12, radius: baseDist * 1.05, target };
        break;
      case 'side':
        camTargetAnimRef.current = { alpha: 0, beta: Math.PI / 2 - 0.08, radius: baseDist * 0.95, target };
        break;
      case 'iso':
      default:
        camTargetAnimRef.current = { alpha: -Math.PI / 3.2, beta: Math.PI / 2.65, radius: baseDist, target };
        break;
    }
  }, [cameraPresetRequest, bag.height, bag.width, bag.depth, explodeAmount]);

  // Rebuild bag outer shell & pocket compartments whenever bag/xray/explode/active/photo changes
  useEffect(() => {
    const scene = sceneRef.current;
    const bagRoot = bagRootRef.current;
    if (!scene || !bagRoot) return;

    bagRoot.getChildren().forEach((c) => c.dispose(false, true));

    // Subtle outer shell frame representing the bag silhouette
    const shell = MeshBuilder.CreateBox(
      'bagOuterShell',
      { width: bag.width, height: bag.height, depth: bag.depth },
      scene
    );
    shell.position = new Vector3(0, bag.height / 2, 0);
    shell.isPickable = false;
    shell.parent = bagRoot;

    const shellMat = new PBRMaterial('bagShellMat', scene);
    shellMat.albedoColor = hexToColor3(bag.shellColor, '#374151');
    shellMat.roughness = 0.85;
    shellMat.metallic = 0.05;
    shellMat.alpha = xrayMode ? 0.05 : 0.14;
    shellMat.backFaceCulling = false;
    shell.material = shellMat;

    const shellWire = createWireBoxLines(
      'bagOuterWire',
      bag.width,
      bag.height,
      bag.depth,
      hexToColor3(bag.shellColor, '#334155'),
      scene,
      xrayMode ? 0.25 : 0.45
    );
    shellWire.position = new Vector3(0, bag.height / 2, 0);
    shellWire.parent = bagRoot;

    // Optional soft-bag bulge envelope wireframe (depth expands outward on +Z front face)
    const bulge = Math.max(0, bag.bulgeAllowanceCm ?? 0);
    if (bulge > 0.05) {
      const effOuter = getBagEffectiveOuterDimensions(bag);
      const bulgeWire = createDashedWireBoxLines(
        'bagBulgeWire',
        effOuter.x,
        effOuter.y,
        effOuter.z,
        new Color3(0.85, 0.47, 0.02),
        scene,
        xrayMode ? 0.45 : 0.72,
        1.5,
        1.0
      );
      bulgeWire.position = new Vector3(0, bag.height / 2, bulge / 2);
      bulgeWire.parent = bagRoot;
    }

    // Optional uploaded bag photo decal on the front face
    if (bag.photoUrl && showBagPhoto) {
      let tex = photoTexCacheRef.current.get(bag.photoUrl);
      if (!tex) {
        tex = new Texture(bag.photoUrl, scene);
        photoTexCacheRef.current.set(bag.photoUrl, tex);
      }
      const photoPlane = MeshBuilder.CreatePlane(
        'bagPhotoFront',
        { width: bag.width * 0.94, height: bag.height * 0.94 },
        scene
      );
      photoPlane.position = new Vector3(0, bag.height / 2, bag.depth / 2 + 0.15);
      photoPlane.isPickable = false;
      photoPlane.parent = bagRoot;
      const pMat = new StandardMaterial('bagPhotoMat', scene);
      pMat.diffuseTexture = tex;
      pMat.specularColor = Color3.Black();
      pMat.alpha = xrayMode ? 0.18 : 0.32;
      pMat.backFaceCulling = false;
      photoPlane.material = pMat;
    }

    // Carry handle silhouette at top (or shoulder strap indicator on back)
    const handleBar = MeshBuilder.CreateTorus(
      'bagHandle',
      { diameter: Math.min(14, bag.width * 0.42), thickness: 1.1, tessellation: 24 },
      scene
    );
    handleBar.position = new Vector3(0, bag.height + 0.4, -bag.depth * 0.12);
    handleBar.scaling = new Vector3(1, 0.55, 0.5);
    handleBar.isPickable = false;
    handleBar.parent = bagRoot;
    const handleMat = new PBRMaterial('bagHandleMat', scene);
    handleMat.albedoColor = hexToColor3(bag.accentColor || '#EA580C');
    handleMat.roughness = 0.6;
    handleMat.alpha = xrayMode ? 0.35 : 0.8;
    handleBar.material = handleMat;

    // Back panel subtle accent plate so user always knows orientation (back = -Z, front = +Z)
    const backPanel = MeshBuilder.CreateBox(
      'bagBackPanel',
      { width: bag.width * 0.92, height: bag.height * 0.9, depth: 0.45 },
      scene
    );
    backPanel.position = new Vector3(0, bag.height * 0.5, -bag.depth / 2 - 0.25);
    backPanel.isPickable = false;
    backPanel.parent = bagRoot;
    const bpMat = new PBRMaterial('backPanelMat', scene);
    bpMat.albedoColor = new Color3(0.24, 0.27, 0.33);
    bpMat.roughness = 0.92;
    bpMat.alpha = xrayMode ? 0.08 : 0.26;
    backPanel.material = bpMat;

    // Build each pocket cavity
    for (const pocket of bag.pockets) {
      const exp = getPocketExplodeOffset(pocket, bag, explodeAmount);
      const isFocused = activePocketId === pocket.id;
      const hasItemViolation = collisions.boundaries.some((b) => b.pocketId === pocket.id);
      const hasPocketIssue = collisions.invalidPocketIds.has(pocket.id);
      const hasViolation = hasItemViolation || hasPocketIssue;
      const baseColor = hasItemViolation
        ? new Color3(0.86, 0.15, 0.15)
        : hasPocketIssue
        ? new Color3(0.92, 0.42, 0.05)
        : hexToColor3(pocket.color, '#3B82F6');

      const pCenter = new Vector3(
        pocket.offsetX + exp.x,
        pocket.offsetY + pocket.height / 2 + exp.y,
        pocket.offsetZ + exp.z
      );

      const taper = Math.max(0, Math.min(pocket.width - 2, pocket.depth - 2, pocket.topTaperCm ?? 0));
      const topBounds =
        taper > 0.05 ? getPocketTaperedBoundsAtY(pocket, pocket.offsetY + pocket.height) : null;
      const topW = topBounds ? topBounds.maxX - topBounds.minX : pocket.width;
      const topD = topBounds ? topBounds.maxZ - topBounds.minZ : pocket.depth;

      const cavity =
        taper > 0.05
          ? createTaperedPocketShellMesh(
              `pocket_${pocket.id}`,
              pocket.width,
              pocket.depth,
              topW,
              topD,
              pocket.height,
              scene
            )
          : MeshBuilder.CreateBox(
              `pocket_${pocket.id}`,
              { width: pocket.width, height: pocket.height, depth: pocket.depth },
              scene
            );
      cavity.position = pCenter;
      cavity.isPickable = false;
      cavity.parent = bagRoot;

      const cMat = new StandardMaterial(`pocketMat_${pocket.id}`, scene);
      cMat.diffuseColor = baseColor;
      cMat.emissiveColor = baseColor.scale(isFocused ? 0.3 : 0.08);
      cMat.specularColor = Color3.Black();
      cMat.alpha = hasViolation ? 0.14 : isFocused ? 0.16 : xrayMode ? 0.05 : 0.08;
      cMat.backFaceCulling = false;
      cavity.material = cMat;

      const wire =
        taper > 0.05
          ? createTaperedPocketWireLines(
              `pocketWire_${pocket.id}`,
              pocket.width,
              pocket.depth,
              topW,
              topD,
              pocket.height,
              baseColor,
              scene,
              hasViolation ? 0.95 : isFocused ? 0.92 : 0.68
            )
          : createWireBoxLines(
              `pocketWire_${pocket.id}`,
              pocket.width,
              pocket.height,
              pocket.depth,
              baseColor,
              scene,
              hasViolation ? 0.95 : isFocused ? 0.9 : 0.55
            );
      wire.position = pCenter;
      wire.parent = bagRoot;

      // Subtle floor tint plate inside pocket so resting items read grounded
      const floorPlate = MeshBuilder.CreateBox(
        `pocketFloor_${pocket.id}`,
        { width: pocket.width, height: 0.12, depth: pocket.depth },
        scene
      );
      floorPlate.position = new Vector3(
        pocket.offsetX + exp.x,
        pocket.offsetY + exp.y + 0.06,
        pocket.offsetZ + exp.z
      );
      floorPlate.isPickable = false;
      floorPlate.parent = bagRoot;
      const fMat = new StandardMaterial(`pocketFloorMat_${pocket.id}`, scene);
      fMat.diffuseColor = baseColor;
      fMat.alpha = isFocused ? 0.25 : 0.12;
      fMat.specularColor = Color3.Black();
      floorPlate.material = fMat;
    }
  }, [
    bag,
    xrayMode,
    explodeAmount,
    activePocketId,
    showBagPhoto,
    collisions.boundaries,
    collisions.invalidPocketIds,
  ]);

  // Rebuild or update item meshes
  useEffect(() => {
    const scene = sceneRef.current;
    const itemsRoot = itemsRootRef.current;
    const shadowGen = shadowGenRef.current;
    if (!scene || !itemsRoot) return;

    const itemById = new Map(items.map((it) => [it.id, it]));
    const pocketById = new Map(bag.pockets.map((p) => [p.id, p]));
    const activeDragId = draggingInstanceRef.current;

    // Track current valid instanceIds
    const visiblePlacements = placements.filter((pl) =>
      playbackStepLimit === null ? true : pl.packOrder <= playbackStepLimit
    );
    const visibleIds = new Set(visiblePlacements.map((p) => p.instanceId));

    const detachSharedTextures = (target: Mesh) => {
      const m = target.material;
      if (m instanceof PBRMaterial) {
        m.albedoTexture = null;
      } else if (m instanceof StandardMaterial) {
        m.diffuseTexture = null;
      }
      target.getChildMeshes(true).forEach((child) => {
        const cm = child.material;
        if (cm instanceof PBRMaterial) cm.albedoTexture = null;
        else if (cm instanceof StandardMaterial) cm.diffuseTexture = null;
      });
    };

    // Remove meshes no longer visible
    for (const [instId, mesh] of itemMeshMapRef.current.entries()) {
      if (!visibleIds.has(instId)) {
        const bh = dragBehaviorsRef.current.get(instId);
        if (bh) {
          mesh.removeBehavior(bh);
          dragBehaviorsRef.current.delete(instId);
        }
        detachSharedTextures(mesh);
        mesh.dispose(false, true);
        itemMeshMapRef.current.delete(instId);
      }
    }

    // Evict unused textures from cache to keep GPU memory clean
    const activePhotoUrls = new Set<string>();
    if (bag.photoUrl) activePhotoUrls.add(bag.photoUrl);
    for (const it of items) {
      if (it.photoUrl) activePhotoUrls.add(it.photoUrl);
    }
    for (const [url, tex] of photoTexCacheRef.current.entries()) {
      if (!activePhotoUrls.has(url)) {
        tex.dispose();
        photoTexCacheRef.current.delete(url);
      }
    }

    const useVerticalDrag = dragAxisMode === 'y' || shiftHeld;

    for (const pl of visiblePlacements) {
      const item = itemById.get(pl.itemId);
      if (!item) continue;
      const pocket = pocketById.get(pl.pocketId);
      const exp = pocket ? getPocketExplodeOffset(pocket, bag, explodeAmount) : Vector3.Zero();

      const isSelected = selectedInstanceId === pl.instanceId;
      const isColliding = collisions.collidingIds.has(pl.instanceId);
      const isOutOfBounds = collisions.boundaryIds.has(pl.instanceId);
      const isFragileWarn = collisions.fragileViolationIds.has(pl.instanceId);

      // Build mesh in its TRUE unrotated baseSize so rotations physically re-orient bottles/capsules
      const base = pl.baseSize ?? pl.size;
      const existing = itemMeshMapRef.current.get(pl.instanceId);
      const sizeKey = `${item.shape}_${item.category}_${item.name}_${base.x}_${base.y}_${base.z}_${item.photoUrl ?? ''}`;

      let mesh: Mesh;
      if (existing && existing.metadata?.sizeKey === sizeKey) {
        mesh = existing;
      } else {
        if (existing) {
          const oldBh = dragBehaviorsRef.current.get(pl.instanceId);
          if (oldBh) {
            existing.removeBehavior(oldBh);
            dragBehaviorsRef.current.delete(pl.instanceId);
          }
          detachSharedTextures(existing);
          existing.dispose(false, true);
        }

        mesh = buildRealisticItemMesh(item, pl.instanceId, base, scene, procTexCacheRef.current);

        mesh.parent = itemsRoot;
        mesh.metadata = {
          ...(mesh.metadata ?? {}),
          instanceId: pl.instanceId,
          itemId: pl.itemId,
          sizeKey,
        };

        if (shadowGen) {
          shadowGen.addShadowCaster(mesh, true);
        }

        const dragBehavior = new PointerDragBehavior({
          dragPlaneNormal: useVerticalDrag ? new Vector3(0, 0, 1) : new Vector3(0, 1, 0),
        });
        dragBehavior.useObjectOrientationForDragging = false;
        dragBehavior.updateDragPlane = true;
        dragBehavior.moveAttached = true;

        dragBehavior.onDragStartObservable.add(() => {
          const curPl = callbacksRef.current.placements.find((p) => p.instanceId === pl.instanceId);
          dragCanceledRef.current = false;
          draggingInstanceRef.current = pl.instanceId;
          if (curPl) {
            dragStartStateRef.current = {
              instanceId: pl.instanceId,
              pos: { ...curPl.position },
              pocketId: curPl.pocketId,
              locked: curPl.locked,
            };
          } else {
            dragStartStateRef.current = null;
          }
          callbacksRef.current.onSelectInstance(pl.instanceId);
          cameraRef.current?.detachControl();
          if (curPl?.locked) {
            callbacksRef.current.onDragStatusNotice?.('Item is locked — press L or unlock to move.');
            if (dragHudRef.current) {
              dragHudRef.current.style.opacity = '1';
              dragHudRef.current.textContent = 'Locked item — press L or unlock to move';
            }
          }
        });

        dragBehavior.onDragObservable.add(() => {
          const curBag = callbacksRef.current.bag;
          const expAmt = callbacksRef.current.explodeAmount;
          const startState = dragStartStateRef.current;

          // Keep locked items pinned where they are
          if (startState?.locked || dragCanceledRef.current) {
            if (startState) {
              const lkPk = curBag.pockets.find((p) => p.id === startState.pocketId);
              const lkExp = lkPk ? getPocketExplodeOffset(lkPk, curBag, expAmt) : Vector3.Zero();
              mesh.position.set(
                startState.pos.x + lkExp.x,
                startState.pos.y + lkExp.y,
                startState.pos.z + lkExp.z
              );
            }
            return;
          }

          const curPlacements = callbacksRef.current.placements;
          const curPl = curPlacements.find((p) => p.instanceId === pl.instanceId);
          if (!curPl) return;
          const curItemsMap = new Map(callbacksRef.current.items.map((it) => [it.id, it]));
          const snap = callbacksRef.current.snapToGrid;
          const meshPos = mesh.position;

          const curPocket = curBag.pockets.find((p) => p.id === mesh.metadata?.pocketId);
          const curExp = curPocket ? getPocketExplodeOffset(curPocket, curBag, expAmt) : Vector3.Zero();
          const rawBx = meshPos.x - curExp.x;
          let by = meshPos.y - curExp.y;
          const rawBz = meshPos.z - curExp.z;

          const halfY = (mesh.metadata?.halfY as number) || 1;
          if (by < halfY) by = halfY;
          if (snap) {
            by = Math.round(by * 2) / 2;
          }

          const newPocketId =
            expAmt > 0.05
              ? (mesh.metadata?.pocketId as string) || curBag.pockets[0]?.id || 'main'
              : findNearestPocketId({ x: rawBx, y: by, z: rawBz }, curBag);

          const activePocket = curBag.pockets.find((p) => p.id === newPocketId);
          let bx = rawBx;
          let bz = rawBz;
          let snapLabel: string | null = null;
          let guideX: number | null = null;
          let guideZ: number | null = null;

          if (activePocket) {
            const mag = computeMagneticSnap({
              x: rawBx,
              y: by,
              z: rawBz,
              size: curPl.size,
              instanceId: pl.instanceId,
              pocket: activePocket,
              allPlacements: curPlacements,
              itemsById: curItemsMap,
              gridStep: snap ? 0.5 : 0,
              snapThreshold: 1.25,
              bypass: altHeldRef.current,
            });
            bx = mag.x;
            bz = mag.z;
            snapLabel = mag.snapLabel;
            guideX = mag.guideX;
            guideZ = mag.guideZ;

            // Snap mesh visually to exact magnetic target so mesh, guides, and cage match 1:1
            const activeExp = getPocketExplodeOffset(activePocket, curBag, expAmt);
            mesh.position.set(bx + activeExp.x, by + activeExp.y, bz + activeExp.z);
          }

          // Imperative real-time landing ghost + magnetic snap planes + guides (zero React re-renders)
          const gRoot = dragGuidesRootRef.current;
          if (gRoot && activePocket) {
            gRoot.getChildren().forEach((c) => c.dispose(false, true));
            const gExp = getPocketExplodeOffset(activePocket, curBag, expAmt);
            const pb = getPocketBounds(activePocket);
            const preview = computeDropPreview(
              { ...curPl, pocketId: newPocketId, position: { x: bx, y: by, z: bz } },
              curPlacements,
              curBag,
              curItemsMap
            );

            const curY = by + gExp.y;
            const curX = bx + gExp.x;
            const curZ = bz + gExp.z;
            const landY = preview.landingPos.y + gExp.y;

            // 1. Live translucent landing ghost box on exact floor/stack surface
            const ghost = MeshBuilder.CreateBox(
              'dragLandingGhost',
              {
                width: curPl.size.x,
                height: Math.max(0.4, curPl.size.y),
                depth: curPl.size.z,
              },
              scene
            );
            ghost.position.set(curX, landY, curZ);
            const ghostMat = new StandardMaterial('dragLandingGhostMat', scene);
            const gCol = preview.valid
              ? new Color3(0.06, 0.72, 0.5)
              : new Color3(0.92, 0.22, 0.22);
            ghostMat.diffuseColor = gCol;
            ghostMat.emissiveColor = gCol;
            ghostMat.alpha = Math.abs(curY - landY) > 0.35 || !preview.valid ? 0.26 : 0.14;
            ghost.material = ghostMat;
            ghost.isPickable = false;
            ghost.parent = gRoot;

            const ghostEdges = createWireBoxLines(
              'dragLandingEdges',
              curPl.size.x,
              Math.max(0.4, curPl.size.y),
              curPl.size.z,
              preview.valid ? new Color3(0.02, 0.55, 0.38) : new Color3(0.86, 0.12, 0.12),
              scene,
              0.9
            );
            ghostEdges.position.set(curX, landY, curZ);
            ghostEdges.parent = gRoot;

            // 2. Vertical plumb line down to landing surface
            if (curY - landY > 0.3) {
              const plumb = MeshBuilder.CreateLines(
                'dragPlumb',
                {
                  points: [
                    new Vector3(curX, curY - halfY, curZ),
                    new Vector3(curX, landY - halfY, curZ),
                  ],
                },
                scene
              );
              plumb.color = preview.valid
                ? new Color3(0.06, 0.72, 0.5)
                : new Color3(0.92, 0.22, 0.22);
              plumb.alpha = 0.9;
              plumb.isPickable = false;
              plumb.parent = gRoot;
            }

            // 3. Highlighted magnetic snap alignment lines along exact snapped edge
            if (guideX !== null) {
              const gxLine = MeshBuilder.CreateLines(
                'dragSnapLineX',
                {
                  points: [
                    new Vector3(guideX + gExp.x, pb.minY + gExp.y + 0.15, pb.minZ + gExp.z),
                    new Vector3(guideX + gExp.x, pb.minY + gExp.y + 0.15, pb.maxZ + gExp.z),
                    new Vector3(guideX + gExp.x, pb.maxY + gExp.y, pb.maxZ + gExp.z),
                    new Vector3(guideX + gExp.x, pb.maxY + gExp.y, pb.minZ + gExp.z),
                    new Vector3(guideX + gExp.x, pb.minY + gExp.y + 0.15, pb.minZ + gExp.z),
                  ],
                },
                scene
              );
              gxLine.color = new Color3(0.92, 0.35, 0.05);
              gxLine.alpha = 0.95;
              gxLine.isPickable = false;
              gxLine.parent = gRoot;
            }
            if (guideZ !== null) {
              const gzLine = MeshBuilder.CreateLines(
                'dragSnapLineZ',
                {
                  points: [
                    new Vector3(pb.minX + gExp.x, pb.minY + gExp.y + 0.15, guideZ + gExp.z),
                    new Vector3(pb.maxX + gExp.x, pb.minY + gExp.y + 0.15, guideZ + gExp.z),
                    new Vector3(pb.maxX + gExp.x, pb.maxY + gExp.y, guideZ + gExp.z),
                    new Vector3(pb.minX + gExp.x, pb.maxY + gExp.y, guideZ + gExp.z),
                    new Vector3(pb.minX + gExp.x, pb.minY + gExp.y + 0.15, guideZ + gExp.z),
                  ],
                },
                scene
              );
              gzLine.color = new Color3(0.92, 0.35, 0.05);
              gzLine.alpha = 0.95;
              gzLine.isPickable = false;
              gzLine.parent = gRoot;
            }

            if (dragHudRef.current) {
              const u = callbacksRef.current.unitSystem;
              const clearY = Math.max(0, preview.landingPos.y - halfY - pb.minY);
              const parts: string[] = [activePocket.name];
              if (preview.supportName) {
                parts.push(`On ${preview.supportName}`);
              } else {
                parts.push(`H ${formatLength(clearY, u)}`);
              }
              if (snapLabel) parts.push(`Snap: ${snapLabel}`);
              if (!preview.valid && preview.reason) {
                parts.push(preview.reason);
              }
              parts.push('Shift: Lift · Alt: Free · Esc: Cancel');
              dragHudRef.current.style.opacity = '1';
              dragHudRef.current.textContent = parts.join(' · ');
              dragHudRef.current.style.backgroundColor = preview.valid
                ? 'rgba(15, 23, 42, 0.92)'
                : 'rgba(153, 27, 27, 0.94)';
            }
          }

          // rAF-throttle parent state/collision recomputation while keeping mesh GPU drag instant
          pendingDragRef.current = {
            instanceId: pl.instanceId,
            pos: {
              x: Math.round(bx * 100) / 100,
              y: Math.round(by * 100) / 100,
              z: Math.round(bz * 100) / 100,
            },
            pocketId: newPocketId,
          };
          if (dragRafRef.current === null) {
            dragRafRef.current = requestAnimationFrame(() => {
              dragRafRef.current = null;
              const p = pendingDragRef.current;
              pendingDragRef.current = null;
              if (p) {
                callbacksRef.current.onMovePlacement(p.instanceId, p.pos, p.pocketId);
              }
            });
          }
        });

        dragBehavior.onDragEndObservable.add(() => {
          if (dragRafRef.current !== null) {
            cancelAnimationFrame(dragRafRef.current);
            dragRafRef.current = null;
          }
          if (dragGuidesRootRef.current) {
            dragGuidesRootRef.current.getChildren().forEach((c) => c.dispose(false, true));
          }
          if (dragHudRef.current) {
            dragHudRef.current.style.opacity = '0';
            dragHudRef.current.style.backgroundColor = 'rgba(15, 23, 42, 0.92)';
          }

          const startState = dragStartStateRef.current;
          dragStartStateRef.current = null;
          const wasCanceled = dragCanceledRef.current;
          dragCanceledRef.current = false;

          const pending = pendingDragRef.current;
          pendingDragRef.current = null;

          if (!wasCanceled && !startState?.locked) {
            const curBag = callbacksRef.current.bag;
            const curPlacements = callbacksRef.current.placements;
            const curPl = curPlacements.find((p) => p.instanceId === pl.instanceId);
            const targetPos = pending?.pos ?? curPl?.position;
            const targetPocketId = pending?.pocketId ?? curPl?.pocketId;

            if (
              callbacksRef.current.autoDropOnRelease &&
              curPl &&
              targetPos &&
              targetPocketId
            ) {
              const curItemsMap = new Map(callbacksRef.current.items.map((it) => [it.id, it]));
              const seed = { ...curPl, position: targetPos, pocketId: targetPocketId };
              const dropped = dropItemToSurfaceDetailed(seed, curPlacements, curBag, curItemsMap);
              if (dropped.valid) {
                callbacksRef.current.onMovePlacement(
                  pl.instanceId,
                  dropped.placement.position,
                  dropped.placement.pocketId
                );
                callbacksRef.current.onDragStatusNotice?.(null);
              } else {
                const resolved = findNearestValidPlacement(seed, curPlacements, curBag, curItemsMap);
                if (resolved.valid) {
                  callbacksRef.current.onMovePlacement(
                    pl.instanceId,
                    resolved.placement.position,
                    resolved.placement.pocketId
                  );
                  callbacksRef.current.onDragStatusNotice?.('Snapped to nearest open spot.');
                } else {
                  if (pending) {
                    callbacksRef.current.onMovePlacement(
                      pending.instanceId,
                      pending.pos,
                      pending.pocketId
                    );
                  }
                  callbacksRef.current.onDragStatusNotice?.(
                    resolved.reason ?? 'Item overlaps or sits outside pocket bounds.'
                  );
                }
              }
            } else if (pending) {
              callbacksRef.current.onMovePlacement(
                pending.instanceId,
                pending.pos,
                pending.pocketId
              );
            }
          }

          draggingInstanceRef.current = null;
          const canvas = scene.getEngine().getRenderingCanvas();
          if (canvas && cameraRef.current) {
            cameraRef.current.attachControl(canvas, true);
          }
          callbacksRef.current.onDragEnd();
        });

        mesh.addBehavior(dragBehavior);
        dragBehaviorsRef.current.set(pl.instanceId, dragBehavior);
        itemMeshMapRef.current.set(pl.instanceId, mesh);
      }

      // Apply exact extrinsic X -> Y -> Z rotation quaternion matching src/lib/packing/orientations.ts
      const rx = (pl.rotationDeg.x * Math.PI) / 180;
      const ry = (pl.rotationDeg.y * Math.PI) / 180;
      const rz = (pl.rotationDeg.z * Math.PI) / 180;
      const qX = Quaternion.RotationAxis(new Vector3(1, 0, 0), rx);
      const qY = Quaternion.RotationAxis(new Vector3(0, 1, 0), ry);
      const qZ = Quaternion.RotationAxis(new Vector3(0, 0, 1), rz);
      mesh.rotationQuaternion = qZ.multiply(qY).multiply(qX);

      // Sync latest drag metadata
      mesh.metadata.pocketId = pl.pocketId;
      mesh.metadata.halfX = pl.size.x / 2;
      mesh.metadata.halfY = pl.size.y / 2;
      mesh.metadata.halfZ = pl.size.z / 2;

      const bh = dragBehaviorsRef.current.get(pl.instanceId);
      if (bh && activeDragId !== pl.instanceId) {
        if (useVerticalDrag) {
          const camDir = cameraRef.current?.getForwardRay().direction ?? new Vector3(0, 0, 1);
          const normal = new Vector3(camDir.x, 0, camDir.z);
          if (normal.lengthSquared() < 0.001) normal.set(0, 0, 1);
          normal.normalize();
          bh.options = { dragPlaneNormal: normal };
        } else {
          bh.options = { dragPlaneNormal: new Vector3(0, 1, 0) };
        }
      }

      if (activeDragId !== pl.instanceId) {
        mesh.position.set(pl.position.x + exp.x, pl.position.y + exp.y, pl.position.z + exp.z);
      }

      void isFragileWarn;

      // Apply calibrated PBR material (with optional uploaded item photo!)
      let mat = mesh.material as PBRMaterial | null;
      if (!mat) {
        mat = new PBRMaterial(`itemMat_${pl.instanceId}`, scene);
        mesh.material = mat;
      }

      const baseColor = hexToColor3(item.color, '#475569');
      mat.albedoColor = baseColor;
      mat.roughness =
        item.category === 'electronics' || item.category === 'liquids'
          ? 0.34
          : item.category === 'camera'
          ? 0.48
          : 0.78;
      mat.metallic = item.category === 'electronics' ? 0.32 : item.shape === 'cylinder' ? 0.25 : 0.02;

      if (item.photoUrl) {
        let tex = photoTexCacheRef.current.get(item.photoUrl);
        if (!tex) {
          tex = new Texture(item.photoUrl, scene);
          photoTexCacheRef.current.set(item.photoUrl, tex);
        }
        mat.albedoTexture = tex;
        mat.albedoColor = Color3.White();
      } else {
        const surfKind = getSurfaceKindForItem(item);
        mat.albedoTexture = getOrCreateSurfaceTexture(scene, procTexCacheRef.current, surfKind);
      }

      const isDimmed = Boolean(dimmedInstanceIds?.has(pl.instanceId)) && !isSelected;
      const isShoeEnvelope = Boolean(mesh.metadata?.isShoeEnvelope);

      if (isShoeEnvelope) {
        // Keep the sneaker pick-box nearly invisible so the sculpted pair of shoes shows cleanly
        mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
        if (isColliding || isOutOfBounds) {
          mat.emissiveColor = new Color3(0.75, 0.08, 0.08);
          mat.alpha = 0.28;
        } else if (isSelected) {
          mat.emissiveColor = new Color3(0.28, 0.11, 0.02);
          mat.alpha = 0.14;
        } else {
          mat.emissiveColor = Color3.Black();
          mat.alpha = 0.0;
        }
      } else if (isColliding || isOutOfBounds) {
        mat.emissiveColor = new Color3(0.75, 0.08, 0.08);
        mat.alpha = isDimmed ? 0.35 : 0.88;
      } else if (isSelected) {
        mat.emissiveColor = new Color3(0.28, 0.11, 0.02);
        mat.alpha = 0.98;
      } else if (isDimmed) {
        mat.emissiveColor = Color3.Black();
        mat.alpha = 0.22;
      } else {
        mat.emissiveColor = Color3.Black();
        mat.alpha = 0.96;
      }

      // Apply matching dimming / highlight state to sculpted child decor meshes
      // while removing any non-decor legacy child wireframes
      mesh.getChildMeshes(true).forEach((child) => {
        if (!child.metadata?.isDecor) {
          child.dispose();
          return;
        }
        const cm = child.material;
        if (cm instanceof PBRMaterial || cm instanceof StandardMaterial) {
          cm.alpha = isDimmed ? 0.22 : 1;
          if (cm instanceof PBRMaterial) {
            if (isShoeEnvelope && (isColliding || isOutOfBounds)) {
              cm.emissiveColor = new Color3(0.55, 0.06, 0.06);
            } else if (isShoeEnvelope && isSelected) {
              cm.emissiveColor = new Color3(0.22, 0.09, 0.02);
            } else {
              cm.emissiveColor = Color3.Black();
            }
          }
        }
      });
    }
  }, [
    bag,
    items,
    placements,
    collisions,
    selectedInstanceId,
    explodeAmount,
    dragAxisMode,
    shiftHeld,
    playbackStepLimit,
    dimmedInstanceIds,
  ]);

  // Rebuild world-space axis-aligned selection/collision/lock wireframe cages + collision links
  useEffect(() => {
    const scene = sceneRef.current;
    const overlayRoot = overlayRootRef.current;
    if (!scene || !overlayRoot) return;
    overlayRoot.getChildren().forEach((c) => c.dispose(false, true));

    const placementMap = new Map(placements.map((p) => [p.instanceId, p]));
    const pocketMap = new Map(bag.pockets.map((p) => [p.id, p]));

    for (const pl of placements) {
      if (playbackStepLimit !== null && pl.packOrder > playbackStepLimit) continue;
      const isColliding = collisions.collidingIds.has(pl.instanceId);
      const isOutOfBounds = collisions.boundaryIds.has(pl.instanceId);
      const isFragileWarn = collisions.fragileViolationIds.has(pl.instanceId);
      const isUnstable = collisions.unstableIds.has(pl.instanceId);
      const isSelected = selectedInstanceId === pl.instanceId;
      const isSwapSource = swapSourceInstanceId === pl.instanceId;
      if (
        !isColliding &&
        !isOutOfBounds &&
        !isFragileWarn &&
        !isUnstable &&
        !isSelected &&
        !isSwapSource &&
        !pl.locked
      ) {
        continue;
      }

      const pocket = pocketMap.get(pl.pocketId);
      const exp = pocket ? getPocketExplodeOffset(pocket, bag, explodeAmount) : Vector3.Zero();
      const wireColor = isSwapSource
        ? new Color3(0.05, 0.58, 0.53)
        : isColliding
        ? new Color3(0.92, 0.12, 0.12)
        : isOutOfBounds || isFragileWarn
        ? new Color3(0.95, 0.38, 0.05)
        : isUnstable
        ? new Color3(0.95, 0.58, 0.05)
        : isSelected
        ? new Color3(0.92, 0.35, 0.05)
        : new Color3(0.2, 0.25, 0.33);

      const wBox = createWireBoxLines(
        `wire_${pl.instanceId}`,
        pl.size.x + 0.45,
        pl.size.y + 0.45,
        pl.size.z + 0.45,
        wireColor,
        scene,
        isSelected || isColliding || isSwapSource ? 0.98 : 0.65
      );
      wBox.position.set(pl.position.x + exp.x, pl.position.y + exp.y, pl.position.z + exp.z);
      wBox.parent = overlayRoot;
    }

    for (const pair of collisions.pairs) {
      const a = placementMap.get(pair.aId);
      const b = placementMap.get(pair.bId);
      if (!a || !b) continue;
      if (
        playbackStepLimit !== null &&
        (a.packOrder > playbackStepLimit || b.packOrder > playbackStepLimit)
      ) {
        continue;
      }
      const ea = pocketMap.get(a.pocketId)
        ? getPocketExplodeOffset(pocketMap.get(a.pocketId)!, bag, explodeAmount)
        : Vector3.Zero();
      const eb = pocketMap.get(b.pocketId)
        ? getPocketExplodeOffset(pocketMap.get(b.pocketId)!, bag, explodeAmount)
        : Vector3.Zero();

      const pA = new Vector3(a.position.x + ea.x, a.position.y + ea.y, a.position.z + ea.z);
      const pB = new Vector3(b.position.x + eb.x, b.position.y + eb.y, b.position.z + eb.z);
      const link = MeshBuilder.CreateLines(`colLink_${pair.id}`, { points: [pA, pB] }, scene);
      link.color = new Color3(0.92, 0.1, 0.1);
      link.isPickable = false;
      link.parent = overlayRoot;
    }

    // Liquid <-> electronics hazard proximity dashed lines
    for (const hw of collisions.hazardWarnings) {
      const a = placementMap.get(hw.liquidInstanceId);
      const b = placementMap.get(hw.sensitiveInstanceId);
      if (!a || !b) continue;
      if (
        playbackStepLimit !== null &&
        (a.packOrder > playbackStepLimit || b.packOrder > playbackStepLimit)
      ) {
        continue;
      }
      const ea = pocketMap.get(a.pocketId)
        ? getPocketExplodeOffset(pocketMap.get(a.pocketId)!, bag, explodeAmount)
        : Vector3.Zero();
      const eb = pocketMap.get(b.pocketId)
        ? getPocketExplodeOffset(pocketMap.get(b.pocketId)!, bag, explodeAmount)
        : Vector3.Zero();
      const pA = new Vector3(a.position.x + ea.x, a.position.y + ea.y, a.position.z + ea.z);
      const pB = new Vector3(b.position.x + eb.x, b.position.y + eb.y, b.position.z + eb.z);
      const hLine = MeshBuilder.CreateDashedLines(
        `hazardLink_${hw.id}`,
        { points: [pA, pB], dashSize: 0.9, gapSize: 0.55 },
        scene
      );
      hLine.color = new Color3(0.95, 0.55, 0.05);
      hLine.isPickable = false;
      hLine.parent = overlayRoot;

      const dotMat = new StandardMaterial(`hazardDotMat_${hw.id}`, scene);
      dotMat.diffuseColor = new Color3(0.95, 0.55, 0.05);
      dotMat.emissiveColor = new Color3(0.85, 0.4, 0.02);
      const dMid = MeshBuilder.CreateSphere(`hazardMid_${hw.id}`, { diameter: 0.9, segments: 10 }, scene);
      dMid.position = Vector3.Lerp(pA, pB, 0.5);
      dMid.material = dotMat;
      dMid.isPickable = false;
      dMid.parent = overlayRoot;
    }

    // Selected item clearance buffer halo & nearest-neighbor spacing line
    if (selectedInstanceId) {
      const sel = placementMap.get(selectedInstanceId);
      if (sel && (playbackStepLimit === null || sel.packOrder <= playbackStepLimit)) {
        const sExp = pocketMap.get(sel.pocketId)
          ? getPocketExplodeOffset(pocketMap.get(sel.pocketId)!, bag, explodeAmount)
          : Vector3.Zero();
        const clearance = Math.max(0, Math.min(2, bag.clearanceBufferCm ?? 0));
        if (clearance > 0.05) {
          const cWire = createDashedWireBoxLines(
            `selClear_${sel.instanceId}`,
            sel.size.x + clearance * 2,
            sel.size.y + clearance * 2,
            sel.size.z + clearance * 2,
            new Color3(0.06, 0.46, 0.43),
            scene,
            0.55,
            0.8,
            0.6
          );
          cWire.position.set(sel.position.x + sExp.x, sel.position.y + sExp.y, sel.position.z + sExp.z);
          cWire.parent = overlayRoot;
        }

        const selBox = getBoxFromPlacement(sel);
        let nearest: PlacedItem | null = null;
        let nearestGap = Infinity;
        for (const other of placements) {
          if (other.instanceId === sel.instanceId) continue;
          if (playbackStepLimit !== null && other.packOrder > playbackStepLimit) continue;
          const g = boxGapDistance(selBox, getBoxFromPlacement(other));
          if (g < nearestGap) {
            nearestGap = g;
            nearest = other;
          }
        }
        if (nearest && nearestGap > 0.05 && nearestGap <= 8) {
          const oExp = pocketMap.get(nearest.pocketId)
            ? getPocketExplodeOffset(pocketMap.get(nearest.pocketId)!, bag, explodeAmount)
            : Vector3.Zero();
          const nBox = getBoxFromPlacement(nearest);
          const sCenter = new Vector3(sel.position.x, sel.position.y, sel.position.z);
          const nCenter = new Vector3(nearest.position.x, nearest.position.y, nearest.position.z);
          const pFrom = new Vector3(
            Math.max(selBox.minX, Math.min(nCenter.x, selBox.maxX)) + sExp.x,
            Math.max(selBox.minY, Math.min(nCenter.y, selBox.maxY)) + sExp.y,
            Math.max(selBox.minZ, Math.min(nCenter.z, selBox.maxZ)) + sExp.z
          );
          const pTo = new Vector3(
            Math.max(nBox.minX, Math.min(sCenter.x, nBox.maxX)) + oExp.x,
            Math.max(nBox.minY, Math.min(sCenter.y, nBox.maxY)) + oExp.y,
            Math.max(nBox.minZ, Math.min(sCenter.z, nBox.maxZ)) + oExp.z
          );
          const gapLine = MeshBuilder.CreateDashedLines(
            `spacingLine_${sel.instanceId}`,
            { points: [pFrom, pTo], dashSize: 0.45, gapSize: 0.35 },
            scene
          );
          gapLine.color =
            clearance > 0 && nearestGap < clearance - 0.05
              ? new Color3(0.85, 0.47, 0.02)
              : new Color3(0.28, 0.34, 0.42);
          gapLine.isPickable = false;
          gapLine.parent = overlayRoot;
        }
      }
    }
  }, [collisions, placements, bag, explodeAmount, playbackStepLimit, selectedInstanceId, swapSourceInstanceId]);

  // Center of Gravity plumb marker
  useEffect(() => {
    const scene = sceneRef.current;
    const cogRoot = cogRootRef.current;
    if (!scene || !cogRoot) return;
    cogRoot.getChildren().forEach((c) => c.dispose(false, true));
    if (!showCoG || placements.length === 0) return;

    const { x, y, z } = metrics.cogCm;
    const sphere = MeshBuilder.CreateSphere('cogSphere', { diameter: 3.2, segments: 18 }, scene);
    sphere.position = new Vector3(x, y, z);
    sphere.isPickable = false;
    sphere.parent = cogRoot;
    const sMat = new StandardMaterial('cogSphereMat', scene);
    sMat.diffuseColor = new Color3(0.92, 0.35, 0.05);
    sMat.emissiveColor = new Color3(0.75, 0.25, 0.02);
    sMat.disableDepthWrite = false;
    sphere.material = sMat;

    const plumb = MeshBuilder.CreateLines(
      'cogPlumb',
      { points: [new Vector3(x, y, z), new Vector3(x, 0.15, z)] },
      scene
    );
    plumb.color = new Color3(0.92, 0.35, 0.05);
    plumb.isPickable = false;
    plumb.parent = cogRoot;

    const ring = MeshBuilder.CreateTorus(
      'cogRing',
      { diameter: 6, thickness: 0.45, tessellation: 28 },
      scene
    );
    ring.position = new Vector3(x, 0.2, z);
    ring.isPickable = false;
    ring.parent = cogRoot;
    ring.material = sMat;
  }, [showCoG, metrics.cogCm, placements.length]);

  if (webglError) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-[#ECEFF4] p-8 text-center">
        <div className="max-w-md bg-white border border-slate-200 rounded-xl p-6 shadow-sm">
          <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center mx-auto mb-3">
            <Box className="w-5 h-5" />
          </div>
          <h3 className="text-base font-semibold text-slate-900 mb-1">3D Viewport Unavailable</h3>
          <p className="text-sm text-slate-600 mb-4">{webglError}</p>
          <div className="text-xs text-slate-500 flex items-center justify-center gap-3">
            <span className="inline-flex items-center gap-1">
              <Layers className="w-3.5 h-3.5" /> {placements.length} items packed
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1">
              <Compass className="w-3.5 h-3.5" /> {metrics.utilizationPct}% utilized
            </span>
          </div>
        </div>
      </div>
    );
  }

  const itemById = new Map(items.map((it) => [it.id, it]));

  const handleViewportDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!onDropItemFromSidebar) return;
    if (e.dataTransfer.types.includes('application/x-packform-item')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (!isSidebarDragOver) setIsSidebarDragOver(true);
    }
  };

  const handleViewportDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsSidebarDragOver(false);
  };

  const handleViewportDrop = (e: React.DragEvent<HTMLDivElement>) => {
    setIsSidebarDragOver(false);
    if (!onDropItemFromSidebar) return;
    const itemId = e.dataTransfer.getData('application/x-packform-item');
    if (!itemId) return;
    e.preventDefault();

    const scene = sceneRef.current;
    const canvas = canvasRef.current;
    let targetPocketId = bag.pockets[0]?.id ?? 'main';
    let targetPos: Vec3 | undefined;

    if (scene && canvas) {
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const pick = scene.pick(px, py, (m) => m.isPickable && m.name.startsWith('item_'));
      if (pick?.hit && pick.pickedPoint) {
        const pt = pick.pickedPoint;
        targetPocketId = findNearestPocketId({ x: pt.x, y: pt.y, z: pt.z }, bag);
        targetPos = { x: pt.x, y: pt.y + 4, z: pt.z };
      } else {
        const ray = scene.createPickingRay(px, py, Matrix.Identity(), cameraRef.current ?? null);
        // Intersect horizontal plane at roughly 25% of bag height for intuitive pocket targeting
        const planeY = bag.height * 0.25;
        if (Math.abs(ray.direction.y) > 0.01) {
          const t = (planeY - ray.origin.y) / ray.direction.y;
          if (t > 0) {
            const hit = ray.origin.add(ray.direction.scale(t));
            targetPocketId = findNearestPocketId({ x: hit.x, y: hit.y, z: hit.z }, bag);
            targetPos = { x: hit.x, y: hit.y, z: hit.z };
          }
        }
      }
    }
    onDropItemFromSidebar(itemId, targetPocketId, targetPos);
  };

  return (
    <div
      className="relative w-full h-full overflow-hidden"
      onDragOver={handleViewportDragOver}
      onDragLeave={handleViewportDragLeave}
      onDrop={handleViewportDrop}
    >
      <canvas
        ref={canvasRef}
        className="w-full h-full block outline-none touch-none"
        aria-label="Interactive 3D bag packing viewport rendered with Babylon.js"
      />
      {isSidebarDragOver && (
        <div className="pointer-events-none absolute inset-3 rounded-xl border-2 border-dashed border-[#EA580C] bg-[#EA580C]/8 flex items-center justify-center z-20">
          <div className="rounded-lg bg-white/95 border border-[#EA580C]/40 px-4 py-2 text-xs font-semibold text-[#C2410C] shadow-md">
            Drop item onto bag to pack it here
          </div>
        </div>
      )}
      <div
        ref={dragHudRef}
        style={{ opacity: 0 }}
        className="pointer-events-none absolute top-14 left-1/2 -translate-x-1/2 rounded-md bg-slate-900/92 text-white px-3 py-1.5 font-mono tabular-nums text-[11px] shadow-md transition-opacity whitespace-nowrap z-20"
      />
      {showLabels && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {placements.map((pl) => {
            const it = itemById.get(pl.itemId);
            if (!it) return null;
            return (
              <div
                key={pl.instanceId}
                ref={(el) => {
                  if (el) labelNodesRef.current.set(pl.instanceId, el);
                  else labelNodesRef.current.delete(pl.instanceId);
                }}
                style={{ opacity: 0 }}
                className="absolute left-0 top-0 rounded bg-white/90 border border-slate-300/80 px-1.5 py-0.5 shadow-sm text-[10px] leading-tight text-slate-900 whitespace-nowrap"
              >
                <span className="font-medium">{it.name}</span>
                <span className="font-mono tabular-nums text-slate-500 ml-1">
                  {formatItemWeight(it.weightG, unitSystem)}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

