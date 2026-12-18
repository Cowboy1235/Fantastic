import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export interface BladeSkin {
  id: string;
  name: string;
  level: number;
  body: string;
  edge: string;
  hilt: string;
  grip: string;
  trailRgb: string;
  isFlameBlade?: boolean;
}

export interface FighterPose2D {
  cx: number;
  hy: number;
  lean: number;
  fl: number;
  fr: number;
  liftL?: number;
  liftR?: number;
  mode?: string;
  h: [number, number];
  swordAng: number;
  bladeLen?: number;
  step?: number;
  trail?: boolean;
  arrow?: string;
  marker?: boolean;
  twoHand?: boolean;
  fig8Target?: [number, number];
  latZ?: number;
  yaw?: number;
}

export interface RenderFramePayload {
  mode: 'video' | 'duel';
  playerPose: FighterPose2D;
  ghostPose?: FighterPose2D | null;
  showGhost: boolean;
  blade: BladeSkin;
  arrow?: string;
  marker?: boolean;
  fig8?: boolean;
  videoId?: string;
  duelZoneGlow?: 'high' | 'side' | 'low' | null;
  duelFlash?: 'good' | 'perfect' | 'bad' | null;
  bindHold?: boolean;
  flameLit?: boolean;
  trailActive?: boolean;
  resetTrail?: boolean;
  clearPrints?: boolean;
  addPrint?: boolean;
  dt: number;
}

export type CameraPreset = 'side' | 'top' | 'threequarter' | 'shoulder';

interface LimbMesh {
  cyl: THREE.Mesh;
  jointA: THREE.Mesh;
  jointB: THREE.Mesh;
}

interface Fighter3D {
  root: THREE.Group;
  head: THREE.Mesh;
  visor: THREE.Mesh;
  neck: THREE.Mesh;
  torso: THREE.Mesh;
  pelvis: THREE.Mesh;
  armLUpper: LimbMesh;
  armLLower: LimbMesh;
  armRUpper: LimbMesh;
  armRLower: LimbMesh;
  legLUpper: LimbMesh;
  legLLower: LimbMesh;
  legRUpper: LimbMesh;
  legRLower: LimbMesh;
  bootL: THREE.Mesh;
  bootR: THREE.Mesh;
  swordGroup: THREE.Group;
  bladeMesh: THREE.Mesh;
  bladeEdge: THREE.Mesh;
  flameInnerMesh?: THREE.Mesh;
  flameOuterMesh?: THREE.Mesh;
  crossguard: THREE.Mesh;
  pommel: THREE.Mesh;
  grip: THREE.Mesh;
  handL: THREE.Mesh;
  handR: THREE.Mesh;
  contactShadow: THREE.Mesh;
  bladeMat: THREE.MeshStandardMaterial;
  edgeMat: THREE.MeshStandardMaterial;
  hiltMat: THREE.MeshStandardMaterial;
  gripMat: THREE.MeshStandardMaterial;
  bodyMat: THREE.MeshStandardMaterial;
  accentMat: THREE.MeshStandardMaterial;
  handPosWorld: THREE.Vector3;
  tipPosWorld: THREE.Vector3;
}

interface Spark {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  scale: number;
}

interface SnowPrint {
  mesh: THREE.Mesh;
  life: number;
}

const WORLD_SCALE = 0.0155;
const GROUND_Y_2D = 306;
const CENTER_X_2D = 420;
const TRAIL_MAX = 22;
const SPARK_MAX = 48;
const FLAME_MAX = 34;

const PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  side: { pos: [0.05, 1.62, 6.7], target: [0.05, 1.28, 0] },
  top: { pos: [0.05, 8.7, 0.72], target: [0.05, 0.45, 0] },
  threequarter: { pos: [2.6, 2.35, 6.2], target: [0.05, 1.32, 0] },
  shoulder: { pos: [-3.55, 2.35, 2.15], target: [0.95, 1.4, 0] },
};

function solveIK2D(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  len1: number,
  len2: number,
  bendDir: number
): { x: number; y: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const maxD = len1 + len2 - 0.05;
  const minD = Math.abs(len1 - len2) + 0.05;
  const dist = Math.max(minD, Math.min(maxD, Math.hypot(dx, dy) || 0.01));
  const base = Math.atan2(dy, dx);
  const cosA = (len1 * len1 + dist * dist - len2 * len2) / (2 * len1 * dist);
  const ang = Math.acos(Math.max(-1, Math.min(1, cosA)));
  const finalAng = base + bendDir * ang;
  return { x: ax + Math.cos(finalAng) * len1, y: ay + Math.sin(finalAng) * len1 };
}

function makeSnowTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#d7e3f0';
    ctx.fillRect(0, 0, size, size);

    // Soft wind-blown drifts
    for (let i = 0; i < 42; i++) {
      const x = (i * 137) % size;
      const y = (i * 97) % size;
      const rw = 80 + (i % 5) * 38;
      const rh = 18 + (i % 3) * 14;
      const g = ctx.createRadialGradient(x, y, 2, x, y, rw);
      g.addColorStop(0, i % 2 === 0 ? 'rgba(246, 250, 255, 0.35)' : 'rgba(166, 186, 210, 0.22)');
      g.addColorStop(1, 'rgba(215, 227, 240, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(x, y, rw, rh, -0.08, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp granular sparkle noise
    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 2400; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const bright = rand() > 0.45;
      ctx.fillStyle = bright
        ? `rgba(255, 255, 255, ${(0.28 + rand() * 0.42).toFixed(2)})`
        : `rgba(148, 170, 196, ${(0.12 + rand() * 0.16).toFixed(2)})`;
      const s = 1 + rand() * 1.8;
      ctx.fillRect(x, y, s, s);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSkyTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 512;
  const ctx = c.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0.0, '#09101c');
    grad.addColorStop(0.32, '#142236');
    grad.addColorStop(0.56, '#273c57');
    grad.addColorStop(0.76, '#50647a');
    grad.addColorStop(0.89, '#b5c2d1');
    grad.addColorStop(1.0, '#cbd6e3');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 32, 512);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeBladeGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  // Cross-section extruded along length, then scaled to tapered profile manually via custom vertices
  const verts = new Float32Array([
    // Blade along +X from x=0 (guard) to x=1.0 (tip)
    // Front face (+Z)
    0.0, 0.044, 0.0,    0.86, 0.025, 0.0,   0.0, 0.0, 0.015,
    0.0, 0.0, 0.015,    0.86, 0.025, 0.0,   0.86, 0.0, 0.009,
    0.0, 0.0, 0.015,    0.86, 0.0, 0.009,   0.0, -0.044, 0.0,
    0.0, -0.044, 0.0,   0.86, 0.0, 0.009,   0.86, -0.025, 0.0,
    // Tip (+Z)
    0.86, 0.025, 0.0,   1.0, 0.0, 0.0,      0.86, 0.0, 0.009,
    0.86, 0.0, 0.009,   1.0, 0.0, 0.0,      0.86, -0.025, 0.0,
    // Back face (-Z)
    0.86, 0.025, 0.0,   0.0, 0.044, 0.0,    0.0, 0.0, -0.015,
    0.86, 0.025, 0.0,   0.0, 0.0, -0.015,   0.86, 0.0, -0.009,
    0.86, 0.0, -0.009,  0.0, 0.0, -0.015,   0.0, -0.044, 0.0,
    0.86, 0.0, -0.009,  0.0, -0.044, 0.0,   0.86, -0.025, 0.0,
    // Tip (-Z)
    1.0, 0.0, 0.0,      0.86, 0.025, 0.0,   0.86, 0.0, -0.009,
    1.0, 0.0, 0.0,      0.86, 0.0, -0.009,  0.86, -0.025, 0.0,
  ]);
  void shape;
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geom.computeVertexNormals();
  return geom;
}

class SnowArena3D {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private controls: OrbitControls | null = null;
  private container: HTMLElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private isSoftwareGl = false;
  private webglLost = false;
  private fallbackEl: HTMLElement | null = null;

  private player!: Fighter3D;
  private ghost!: Fighter3D;

  private snowPoints!: THREE.Points;
  private snowPos!: Float32Array;
  private snowSpeed!: Float32Array;

  private trailRibbon!: THREE.Mesh;
  private trailHistory: { base: THREE.Vector3; tip: THREE.Vector3 }[] = [];
  private trailMat!: THREE.MeshBasicMaterial;

  private sparksGroup!: THREE.Group;
  private sparkMeshes: THREE.Mesh[] = [];
  private sparks: Spark[] = [];

  private flamesGroup!: THREE.Group;
  private flameMeshes: THREE.Mesh[] = [];
  private flameEmbers: Spark[] = [];
  private flameSpawnAcc = 0;
  private flameLight!: THREE.PointLight;
  private isFlameActive = false;

  private arrowGroup!: THREE.Group;
  private lungeMarkerGroup!: THREE.Group;
  private fig8Line!: THREE.LineLoop;
  private duelTargetRing!: THREE.Mesh;
  private printsGroup!: THREE.Group;
  private prints: SnowPrint[] = [];
  private flashLight!: THREE.PointLight;

  private presetTargetPos = new THREE.Vector3(...PRESETS.side.pos);
  private presetTargetLook = new THREE.Vector3(...PRESETS.side.target);
  private isTransitioning = false;
  private currentPreset: CameraPreset = 'side';

  private currentBladeId = '';
  private flashIntensity = 0;

  // Reusable temp math objects (zero GC in loop)
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private tmpMid = new THREE.Vector3();
  private tmpDir = new THREE.Vector3();
  private tmpUp = new THREE.Vector3(0, 1, 0);
  private tmpQuat = new THREE.Quaternion();
  private tmpTip = new THREE.Vector3();
  private tmpBase = new THREE.Vector3();

  private initIfNeeded(): boolean {
    if (this.renderer && this.scene && this.camera) return true;

    try {
      // Detect software WebGL renderer before creating main renderer
      const probe = document.createElement('canvas');
      const probeGl = probe.getContext('webgl2') || probe.getContext('webgl');
      if (!probeGl) return false;
      const dbg = probeGl.getExtension('WEBGL_debug_renderer_info');
      const gpuStr = dbg ? String(probeGl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
      this.isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpuStr);
      const loseExt = probeGl.getExtension('WEBGL_lose_context');
      if (loseExt) loseExt.loseContext();

      const renderer = new THREE.WebGLRenderer({
        antialias: !this.isSoftwareGl,
        powerPreference: 'high-performance',
        alpha: false,
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.1;
      renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
      renderer.shadowMap.enabled = !this.isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.touchAction = 'none';
      renderer.domElement.setAttribute('aria-label', '3D snowy stickman sword training arena');

      renderer.domElement.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        this.webglLost = true;
      });
      renderer.domElement.addEventListener('webglcontextrestored', () => {
        this.webglLost = false;
      });

      this.renderer = renderer;

      const scene = new THREE.Scene();
      scene.background = makeSkyTexture();
      scene.fog = new THREE.FogExp2(0x9cb1c9, 0.022);
      this.scene = scene;

      // PMREM environment for crisp metallic blade reflections
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
      scene.environment = envRT.texture;
      pmrem.dispose();

      const camera = new THREE.PerspectiveCamera(42, 2, 0.1, 140);
      camera.position.set(...PRESETS.side.pos);
      this.camera = camera;

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.set(...PRESETS.side.target);
      controls.enableDamping = !this.isSoftwareGl;
      controls.dampingFactor = 0.08;
      controls.minDistance = 2.6;
      controls.maxDistance = 12.5;
      controls.maxPolarAngle = Math.PI * 0.485;
      controls.minPolarAngle = 0.18;
      controls.enablePan = false;
      controls.addEventListener('start', () => {
        this.isTransitioning = false;
      });
      controls.update();
      this.controls = controls;

      this.buildLights(scene, renderer);
      this.buildSnowWorld(scene);
      this.buildMarkersAndFX(scene);

      this.player = this.createFighter(false);
      this.ghost = this.createFighter(true);
      this.ghost.root.visible = false;
      scene.add(this.player.root);
      scene.add(this.ghost.root);

      return true;
    } catch {
      return false;
    }
  }

  private buildLights(scene: THREE.Scene, renderer: THREE.WebGLRenderer): void {
    const hemi = new THREE.HemisphereLight(0xcce2ff, 0x62738c, 1.05);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffecd0, 2.35);
    key.position.set(5.5, 9.5, 5.2);
    key.castShadow = !this.isSoftwareGl;
    if (key.castShadow) {
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.camera.left = -5.5;
      key.shadow.camera.right = 5.5;
      key.shadow.camera.top = 5.5;
      key.shadow.camera.bottom = -5.5;
      key.shadow.camera.near = 1.0;
      key.shadow.camera.far = 24;
      key.shadow.bias = -0.0005;
      key.shadow.normalBias = 0.02;
    }
    scene.add(key);

    const rim = new THREE.DirectionalLight(0x8ec5ff, 1.15);
    rim.position.set(-5.0, 4.5, -5.5);
    scene.add(rim);

    const flash = new THREE.PointLight(0xffb55a, 0, 8, 2);
    flash.position.set(0.2, 1.8, 0.5);
    scene.add(flash);
    this.flashLight = flash;

    const flameGlow = new THREE.PointLight(0x38bdf8, 0, 6.5, 2);
    flameGlow.position.set(0.0, 1.5, 0.3);
    scene.add(flameGlow);
    this.flameLight = flameGlow;

    void renderer;
  }

  private buildSnowWorld(scene: THREE.Scene): void {
    const snowTex = makeSnowTexture();
    snowTex.anisotropy = Math.min(8, this.renderer?.capabilities.getMaxAnisotropy() || 1);

    // Wide open flat snowy ground blending smoothly into horizon fog
    const groundMat = new THREE.MeshStandardMaterial({
      map: snowTex,
      color: 0xe8eff7,
      roughness: 0.88,
      metalness: 0.02,
    });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(140, 140), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = 0;
    ground.receiveShadow = true;
    scene.add(ground);

    // Subtle forged training circle ring inlaid lightly in snow
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x7e97b3,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.65, 2.71, 64), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.005;
    scene.add(ring);

    const crossMat = new THREE.MeshBasicMaterial({
      color: 0x7e97b3,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    });
    const lineGeo = new THREE.PlaneGeometry(4.8, 0.03);
    const lineMesh = new THREE.Mesh(lineGeo, crossMat);
    lineMesh.rotation.x = -Math.PI / 2;
    lineMesh.position.y = 0.004;
    scene.add(lineMesh);

    // Distant snowy mountain ridges perimeter
    const ridgeMat = new THREE.MeshStandardMaterial({
      color: 0xbacae0,
      roughness: 0.96,
      metalness: 0.0,
      flatShading: true,
    });
    const peaks = [
      [-28, 34, 10, 8], [-16, 36, 12, 10.5], [-4, 38, 11, 7.5],
      [9, 36, 13, 11], [23, 35, 11, 8.8], [34, 24, 10, 7.2],
      [-34, 20, 11, 7.6], [-32, -26, 13, 9.8], [-16, -34, 14, 12],
      [2, -36, 12, 9.2], [18, -33, 14, 11.4], [32, -22, 12, 8.4],
    ];
    peaks.forEach(([x, z, r, h]) => {
      const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7), ridgeMat);
      m.position.set(x, h * 0.42 - 0.6, z);
      m.rotation.y = (x + z) * 0.13;
      scene.add(m);
    });

    // Instanced evergreen pine grove far around the perimeter (leaves arena wide open)
    const treeCount = 46;
    const trunkGeo = new THREE.CylinderGeometry(0.11, 0.18, 1.1, 6);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3a2c24, roughness: 0.95 });
    const foliageGeo = new THREE.ConeGeometry(1.05, 2.7, 7);
    const foliageMat = new THREE.MeshStandardMaterial({ color: 0x26423d, roughness: 0.9, flatShading: true });
    const snowCapGeo = new THREE.ConeGeometry(0.76, 1.25, 7);
    const snowCapMat = new THREE.MeshStandardMaterial({ color: 0xe6effa, roughness: 0.85, flatShading: true });

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
    const foliages = new THREE.InstancedMesh(foliageGeo, foliageMat, treeCount);
    const caps = new THREE.InstancedMesh(snowCapGeo, snowCapMat, treeCount);

    const dummy = new THREE.Object3D();
    for (let i = 0; i < treeCount; i++) {
      const ang = (i / treeCount) * Math.PI * 2 + (i % 3) * 0.08;
      // Keep the front camera arc slightly wider/clearer
      const frontClear = Math.sin(ang) > 0.35 ? 5.5 : 0;
      const dist = 14.5 + (i % 5) * 3.1 + frontClear;
      const s = 0.8 + ((i * 37) % 10) * 0.085;
      const x = Math.cos(ang) * dist;
      const z = Math.sin(ang) * dist;

      dummy.position.set(x, 0.55 * s, z);
      dummy.scale.set(s, s, s);
      dummy.rotation.set(0, ang * 1.7, 0);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);

      dummy.position.set(x, 2.15 * s, z);
      dummy.updateMatrix();
      foliages.setMatrixAt(i, dummy.matrix);

      dummy.position.set(x, 3.05 * s, z);
      dummy.updateMatrix();
      caps.setMatrixAt(i, dummy.matrix);
    }
    scene.add(trunks, foliages, caps);

    // Falling 3D snowflakes
    const flakeCount = 280;
    this.snowPos = new Float32Array(flakeCount * 3);
    this.snowSpeed = new Float32Array(flakeCount);
    for (let i = 0; i < flakeCount; i++) {
      this.snowPos[i * 3] = (Math.random() - 0.5) * 26;
      this.snowPos[i * 3 + 1] = Math.random() * 11;
      this.snowPos[i * 3 + 2] = (Math.random() - 0.5) * 22;
      this.snowSpeed[i] = 0.55 + Math.random() * 0.75;
    }
    const flakeGeo = new THREE.BufferGeometry();
    flakeGeo.setAttribute('position', new THREE.BufferAttribute(this.snowPos, 3));
    const flakeMat = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 0.085,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.snowPoints = new THREE.Points(flakeGeo, flakeMat);
    scene.add(this.snowPoints);
  }

  private buildMarkersAndFX(scene: THREE.Scene): void {
    // Dynamic blade swing trail ribbon
    const maxTris = (TRAIL_MAX - 1) * 2;
    const trailPos = new Float32Array(maxTris * 3 * 3);
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
    this.trailMat = new THREE.MeshBasicMaterial({
      color: 0xffa542,
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.trailRibbon = new THREE.Mesh(trailGeo, this.trailMat);
    this.trailRibbon.frustumCulled = false;
    scene.add(this.trailRibbon);

    // Clash spark bursts
    this.sparksGroup = new THREE.Group();
    const sparkGeo = new THREE.OctahedronGeometry(0.055, 0);
    for (let i = 0; i < SPARK_MAX; i++) {
      const m = new THREE.MeshBasicMaterial({
        color: i % 3 === 0 ? 0xfff3c4 : 0xff9b3e,
        transparent: true,
        opacity: 0,
      });
      const mesh = new THREE.Mesh(sparkGeo, m);
      mesh.visible = false;
      this.sparksGroup.add(mesh);
      this.sparkMeshes.push(mesh);
      this.sparks.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.4,
        scale: 1,
      });
    }
    scene.add(this.sparksGroup);

    // Brisingr rising blue flame embers pool
    this.flamesGroup = new THREE.Group();
    const emberGeo = new THREE.OctahedronGeometry(0.044, 0);
    for (let i = 0; i < FLAME_MAX; i++) {
      const col = i % 3 === 0 ? 0xe0f7ff : (i % 2 === 0 ? 0x38bdf8 : 0x1570ef);
      const fm = new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(emberGeo, fm);
      mesh.visible = false;
      this.flamesGroup.add(mesh);
      this.flameMeshes.push(mesh);
      this.flameEmbers.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.55,
        scale: 1,
      });
    }
    scene.add(this.flamesGroup);

    // Boot print decals
    this.printsGroup = new THREE.Group();
    scene.add(this.printsGroup);

    // Ground footwork arrow marker
    this.arrowGroup = new THREE.Group();
    const arrowMat = new THREE.MeshBasicMaterial({
      color: 0xc46a35,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    const shaft = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.14), arrowMat);
    shaft.rotation.x = -Math.PI / 2;
    const headShape = new THREE.Shape();
    headShape.moveTo(0.26, 0);
    headShape.lineTo(-0.14, 0.24);
    headShape.lineTo(-0.14, -0.24);
    headShape.closePath();
    const head = new THREE.Mesh(new THREE.ShapeGeometry(headShape), arrowMat);
    head.rotation.x = -Math.PI / 2;
    head.position.set(0.66, 0.002, 0);
    this.arrowGroup.add(shaft, head);
    this.arrowGroup.position.y = 0.02;
    this.arrowGroup.visible = false;
    scene.add(this.arrowGroup);

    // Lunge target marker ("STOP 2" SHORT")
    this.lungeMarkerGroup = new THREE.Group();
    const postMat = new THREE.MeshStandardMaterial({ color: 0xe7a93b, emissive: 0x5c3408, roughness: 0.4 });
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, 2.35, 8), postMat);
    post.position.set(2.35, 1.18, 0);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.028, 10, 24), postMat);
    ring.position.set(2.35, 2.35, 0);
    ring.rotation.y = Math.PI / 2;
    const baseDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.06, 16), postMat);
    baseDisc.position.set(2.35, 0.03, 0);
    this.lungeMarkerGroup.add(post, ring, baseDisc);
    this.lungeMarkerGroup.visible = false;
    scene.add(this.lungeMarkerGroup);

    // Figure-8 glowing infinity guide loop
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      const sx = (350 + 112 + Math.sin(a) * 76 - CENTER_X_2D) * WORLD_SCALE;
      const sy = (GROUND_Y_2D - (148 - 36 + Math.sin(a * 2) * 38)) * WORLD_SCALE;
      pts.push(new THREE.Vector3(sx, sy, 0.14));
    }
    const f8Geo = new THREE.BufferGeometry().setFromPoints(pts);
    const f8Mat = new THREE.LineBasicMaterial({ color: 0xe7a93b, transparent: true, opacity: 0.55 });
    this.fig8Line = new THREE.LineLoop(f8Geo, f8Mat);
    this.fig8Line.visible = false;
    scene.add(this.fig8Line);

    // Shadow Duel incoming zone telegraph ring
    const dMat = new THREE.MeshBasicMaterial({
      color: 0x60c6ff,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.duelTargetRing = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.48, 32), dMat);
    this.duelTargetRing.position.set(0.15, 2.0, 0.35);
    scene.add(this.duelTargetRing);
  }

  private createLimb(radiusTop: number, radiusBot: number, mat: THREE.Material, jointMat: THREE.Material): LimbMesh {
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(radiusTop, radiusBot, 1, 10), mat);
    cyl.castShadow = !this.isSoftwareGl;
    const jointA = new THREE.Mesh(new THREE.SphereGeometry(radiusTop * 1.15, 10, 10), jointMat);
    const jointB = new THREE.Mesh(new THREE.SphereGeometry(radiusBot * 1.15, 10, 10), jointMat);
    return { cyl, jointA, jointB };
  }

  private createFighter(isGhost: boolean): Fighter3D {
    const root = new THREE.Group();

    const bodyMat = new THREE.MeshStandardMaterial({
      color: isGhost ? 0x5ab7ff : 0x191817,
      emissive: isGhost ? 0x1c69b5 : 0x000000,
      emissiveIntensity: isGhost ? 0.55 : 0,
      roughness: isGhost ? 0.35 : 0.48,
      metalness: isGhost ? 0.15 : 0.25,
      transparent: isGhost,
      opacity: isGhost ? 0.58 : 1.0,
      depthWrite: !isGhost,
    });

    const accentMat = new THREE.MeshStandardMaterial({
      color: isGhost ? 0x9ad7ff : 0xc46a35,
      emissive: isGhost ? 0x2c83d6 : 0x2a1204,
      emissiveIntensity: isGhost ? 0.6 : 0.15,
      roughness: 0.42,
      metalness: 0.45,
      transparent: isGhost,
      opacity: isGhost ? 0.68 : 1.0,
      depthWrite: !isGhost,
    });

    const bladeMat = new THREE.MeshStandardMaterial({
      color: isGhost ? 0x99dcff : 0xe7a93b,
      emissive: isGhost ? 0x3f9aff : 0x1a0e02,
      emissiveIntensity: isGhost ? 0.55 : 0.1,
      metalness: isGhost ? 0.45 : 0.9,
      roughness: isGhost ? 0.28 : 0.22,
      transparent: isGhost,
      opacity: isGhost ? 0.72 : 1.0,
      depthWrite: !isGhost,
    });

    const edgeMat = new THREE.MeshStandardMaterial({
      color: isGhost ? 0xe6f6ff : 0xffe0a3,
      emissive: isGhost ? 0x74c6ff : 0x3d2406,
      emissiveIntensity: isGhost ? 0.7 : 0.2,
      metalness: 0.85,
      roughness: 0.15,
      transparent: isGhost,
      opacity: isGhost ? 0.8 : 1.0,
      depthWrite: !isGhost,
    });

    const hiltMat = new THREE.MeshStandardMaterial({
      color: isGhost ? 0x3b8ed6 : 0xc46a35,
      metalness: 0.82,
      roughness: 0.28,
      transparent: isGhost,
      opacity: isGhost ? 0.7 : 1.0,
    });

    const gripMat = new THREE.MeshStandardMaterial({
      color: isGhost ? 0x1e4a7a : 0x6b3213,
      roughness: 0.85,
      metalness: 0.05,
      transparent: isGhost,
      opacity: isGhost ? 0.7 : 1.0,
    });

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.215, 20, 16), bodyMat);
    head.castShadow = !this.isSoftwareGl && !isGhost;

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.055, 0.16), accentMat);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.068, 0.18, 10), bodyMat);
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.095, 1, 12), bodyMat);
    torso.castShadow = !this.isSoftwareGl && !isGhost;
    const pelvis = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), bodyMat);

    const armLUpper = this.createLimb(0.052, 0.046, bodyMat, bodyMat);
    const armLLower = this.createLimb(0.046, 0.04, bodyMat, bodyMat);
    const armRUpper = this.createLimb(0.054, 0.048, bodyMat, accentMat);
    const armRLower = this.createLimb(0.048, 0.042, bodyMat, accentMat);

    const legLUpper = this.createLimb(0.066, 0.056, bodyMat, bodyMat);
    const legLLower = this.createLimb(0.056, 0.048, bodyMat, bodyMat);
    const legRUpper = this.createLimb(0.068, 0.058, bodyMat, bodyMat);
    const legRLower = this.createLimb(0.058, 0.05, bodyMat, accentMat);

    const bootGeo = new THREE.BoxGeometry(0.26, 0.09, 0.13);
    const bootL = new THREE.Mesh(bootGeo, bodyMat);
    const bootR = new THREE.Mesh(bootGeo, isGhost ? bodyMat : accentMat);
    bootL.castShadow = !this.isSoftwareGl && !isGhost;
    bootR.castShadow = !this.isSoftwareGl && !isGhost;

    const handGeo = new THREE.SphereGeometry(0.058, 10, 10);
    const handL = new THREE.Mesh(handGeo, bodyMat);
    const handR = new THREE.Mesh(handGeo, accentMat);

    // Multi-part 3D longsword
    const swordGroup = new THREE.Group();
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.34, 10), gripMat);
    grip.rotation.z = Math.PI / 2;
    grip.position.set(-0.17, 0, 0);

    const pommel = new THREE.Mesh(new THREE.OctahedronGeometry(0.048, 1), hiltMat);
    pommel.position.set(-0.36, 0, 0);

    const crossguard = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.36, 0.055), hiltMat);
    crossguard.position.set(0.0, 0, 0);

    const bladeMesh = new THREE.Mesh(makeBladeGeometry(), bladeMat);
    bladeMesh.position.set(0.02, 0, 0);
    bladeMesh.castShadow = !this.isSoftwareGl && !isGhost;

    const bladeEdge = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.012, 0.036), edgeMat);
    bladeEdge.position.set(0.44, 0, 0);

    let flameInnerMesh: THREE.Mesh | undefined;
    let flameOuterMesh: THREE.Mesh | undefined;
    if (!isGhost) {
      const auraGeo = makeBladeGeometry();
      const innerMat = new THREE.MeshBasicMaterial({
        color: 0x7be3ff,
        transparent: true,
        opacity: 0.52,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const outerMat = new THREE.MeshBasicMaterial({
        color: 0x1d8cf8,
        transparent: true,
        opacity: 0.3,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      flameInnerMesh = new THREE.Mesh(auraGeo, innerMat);
      flameInnerMesh.position.set(0.01, 0, 0);
      flameInnerMesh.visible = false;

      flameOuterMesh = new THREE.Mesh(auraGeo, outerMat);
      flameOuterMesh.position.set(0.0, 0, 0);
      flameOuterMesh.visible = false;

      swordGroup.add(flameInnerMesh, flameOuterMesh);
    }

    swordGroup.add(grip, pommel, crossguard, bladeMesh, bladeEdge);

    // Soft grounded contact shadow blob
    const shadowMat = new THREE.MeshBasicMaterial({
      color: isGhost ? 0x195796 : 0x223042,
      transparent: true,
      opacity: isGhost ? 0.16 : 0.25,
      depthWrite: false,
    });
    const contactShadow = new THREE.Mesh(new THREE.CircleGeometry(0.68, 24), shadowMat);
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = 0.01;

    const allParts = [
      head, visor, neck, torso, pelvis,
      armLUpper.cyl, armLUpper.jointA, armLUpper.jointB,
      armLLower.cyl, armLLower.jointA, armLLower.jointB,
      armRUpper.cyl, armRUpper.jointA, armRUpper.jointB,
      armRLower.cyl, armRLower.jointA, armRLower.jointB,
      legLUpper.cyl, legLUpper.jointA, legLUpper.jointB,
      legLLower.cyl, legLLower.jointA, legLLower.jointB,
      legRUpper.cyl, legRUpper.jointA, legRUpper.jointB,
      legRLower.cyl, legRLower.jointA, legRLower.jointB,
      bootL, bootR, handL, handR, swordGroup, contactShadow,
    ];
    allParts.forEach((p) => root.add(p));

    return {
      root, head, visor, neck, torso, pelvis,
      armLUpper, armLLower, armRUpper, armRLower,
      legLUpper, legLLower, legRUpper, legRLower,
      bootL, bootR, swordGroup, bladeMesh, bladeEdge, flameInnerMesh, flameOuterMesh, crossguard, pommel, grip,
      handL, handR, contactShadow,
      bladeMat, edgeMat, hiltMat, gripMat, bodyMat, accentMat,
      handPosWorld: new THREE.Vector3(),
      tipPosWorld: new THREE.Vector3(),
    };
  }

  private placeLimb(limb: LimbMesh, ax: number, ay: number, az: number, bx: number, by: number, bz: number): void {
    this.tmpA.set(ax, ay, az);
    this.tmpB.set(bx, by, bz);
    const len = Math.max(0.01, this.tmpA.distanceTo(this.tmpB));
    this.tmpMid.addVectors(this.tmpA, this.tmpB).multiplyScalar(0.5);
    this.tmpDir.subVectors(this.tmpB, this.tmpA).normalize();
    this.tmpQuat.setFromUnitVectors(this.tmpUp, this.tmpDir);

    limb.cyl.position.copy(this.tmpMid);
    limb.cyl.quaternion.copy(this.tmpQuat);
    limb.cyl.scale.set(1, len, 1);
    limb.jointA.position.copy(this.tmpA);
    limb.jointB.position.copy(this.tmpB);
  }

  private bindSparkCooldown = 0;

  private applyPose(f: Fighter3D, pose: FighterPose2D, facing: number, dt: number): void {
    const isFront = pose.mode === 'front';
    const worldX = (px: number) => (px - CENTER_X_2D) * WORLD_SCALE;
    const worldY = (py: number) => Math.max(0.03, (GROUND_Y_2D - py) * WORLD_SCALE);

    f.root.position.z = THREE.MathUtils.damp(f.root.position.z, pose.latZ ?? 0, 14, dt);
    f.root.rotation.y = THREE.MathUtils.damp(f.root.rotation.y, pose.yaw ?? 0, 14, dt);

    const headPx = pose.cx;
    const headPy = pose.hy;
    const neckPx = headPx - pose.lean * 0.6;
    const neckPy = headPy + 18;
    const hipPx = headPx - pose.lean * 1.45;
    const hipPy = headPy + 72;

    const footLPx = pose.cx + (pose.fl || -34);
    const footLPy = GROUND_Y_2D - 4 - (pose.liftL || 0);
    const footRPx = pose.cx + (pose.fr || 38);
    const footRPy = GROUND_Y_2D - 4 - (pose.liftR || 0);

    const hipSpread = isFront ? 14 : 6;
    const shoulderSpread = isFront ? 18 : 8;

    const kneeL = solveIK2D(hipPx - hipSpread * 0.5, hipPy, footLPx, footLPy, 44, 44, isFront ? -1 : -facing);
    const kneeR = solveIK2D(hipPx + hipSpread * 0.5, hipPy, footRPx, footRPy, 44, 44, isFront ? 1 : facing);

    const handPx = headPx + pose.h[0];
    const handPy = neckPy + 22 + pose.h[1];

    const zFront = isFront ? 0.14 : 0.19;
    const zBack = isFront ? -0.14 : -0.19;
    const zWeapon = isFront ? 0.24 : facing > 0 ? 0.12 : -0.12;

    const shLX = worldX(neckPx - (isFront ? shoulderSpread : 0));
    const shRX = worldX(neckPx + (isFront ? shoulderSpread : 0));
    const shY = worldY(neckPy + 6);

    const elR = solveIK2D(neckPx, neckPy + 6, handPx, handPy, 35, 34, isFront ? 1 : facing);
    const handX = worldX(handPx);
    const handY = worldY(handPy);

    // Head + facing visor
    f.head.position.set(worldX(headPx), worldY(headPy), 0);
    f.visor.position.set(worldX(headPx) + (isFront ? 0 : facing * 0.175), worldY(headPy) + 0.01, isFront ? 0.17 : 0);
    f.visor.rotation.y = isFront ? Math.PI / 2 : 0;

    // Spine
    f.neck.position.set(worldX((headPx + neckPx) * 0.5), worldY((headPy + neckPy) * 0.5), 0);
    this.tmpA.set(worldX(neckPx), shY, 0);
    this.tmpB.set(worldX(hipPx), worldY(hipPy), 0);
    const torsoLen = Math.max(0.2, this.tmpA.distanceTo(this.tmpB));
    f.torso.position.addVectors(this.tmpA, this.tmpB).multiplyScalar(0.5);
    this.tmpDir.subVectors(this.tmpA, this.tmpB).normalize();
    f.torso.quaternion.setFromUnitVectors(this.tmpUp, this.tmpDir);
    f.torso.scale.set(1, torsoLen, 1);
    f.pelvis.position.copy(this.tmpB);

    // Legs with distinct depth separation so feet never clip
    const hipZ_L = isFront ? -0.12 : zBack * 0.65;
    const hipZ_R = isFront ? 0.12 : zFront * 0.65;
    const footZ_L = isFront ? -0.12 : zBack * 0.85;
    const footZ_R = isFront ? 0.12 : zFront * 0.85;

    this.placeLimb(f.legLUpper, worldX(hipPx - hipSpread * 0.4), worldY(hipPy), hipZ_L, worldX(kneeL.x), worldY(kneeL.y), footZ_L);
    this.placeLimb(f.legLLower, worldX(kneeL.x), worldY(kneeL.y), footZ_L, worldX(footLPx), worldY(footLPy), footZ_L);
    this.placeLimb(f.legRUpper, worldX(hipPx + hipSpread * 0.4), worldY(hipPy), hipZ_R, worldX(kneeR.x), worldY(kneeR.y), footZ_R);
    this.placeLimb(f.legRLower, worldX(kneeR.x), worldY(kneeR.y), footZ_R, worldX(footRPx), worldY(footRPy), footZ_R);

    f.bootL.position.set(worldX(footLPx) + (isFront ? 0 : facing * 0.08), worldY(footLPy) + 0.015, footZ_L);
    f.bootR.position.set(worldX(footRPx) + (isFront ? 0 : facing * 0.08), worldY(footRPy) + 0.015, footZ_R);
    f.bootL.rotation.y = isFront ? Math.PI / 2 : 0;
    f.bootR.rotation.y = isFront ? Math.PI / 2 : 0;

    // Sword arm (Right)
    this.placeLimb(f.armRUpper, shRX, shY, isFront ? 0.06 : zFront * 0.72, worldX(elR.x), worldY(elR.y), zWeapon * 0.9);
    this.placeLimb(f.armRLower, worldX(elR.x), worldY(elR.y), zWeapon * 0.9, handX, handY, zWeapon);
    f.handR.position.set(handX, handY, zWeapon);

    // Off hand (Left): either grips pommel for two-handed longsword or counterbalances
    if (pose.twoHand !== false) {
      const pomX = handX - Math.cos(pose.swordAng) * 0.24;
      const pomY = handY + Math.sin(pose.swordAng) * 0.24;
      const pomZ = zWeapon - (isFront ? 0.02 : 0.06);
      const px2d = CENTER_X_2D + pomX / WORLD_SCALE;
      const py2d = GROUND_Y_2D - pomY / WORLD_SCALE;
      const elL = solveIK2D(neckPx, neckPy + 6, px2d, py2d, 34, 34, -facing);
      this.placeLimb(f.armLUpper, shLX, shY, isFront ? -0.06 : zBack * 0.72, worldX(elL.x), worldY(elL.y), zBack * 0.5);
      this.placeLimb(f.armLLower, worldX(elL.x), worldY(elL.y), zBack * 0.5, pomX, pomY, pomZ);
      f.handL.position.set(pomX, pomY, pomZ);
    } else {
      const offHandPx = neckPx - facing * 26;
      const offHandPy = neckPy + 34;
      const elL = solveIK2D(neckPx, neckPy + 6, offHandPx, offHandPy, 26, 26, -facing);
      this.placeLimb(f.armLUpper, shLX, shY, isFront ? -0.08 : zBack * 0.72, worldX(elL.x), worldY(elL.y), zBack * 0.72);
      this.placeLimb(f.armLLower, worldX(elL.x), worldY(elL.y), zBack * 0.72, worldX(offHandPx), worldY(offHandPy), zBack * 0.8);
      f.handL.position.set(worldX(offHandPx), worldY(offHandPy), zBack * 0.8);
    }

    // Longsword placement & scale
    const bladeMeters = ((pose.bladeLen || 112) / 100) * 1.48;
    f.swordGroup.position.set(handX, handY, zWeapon);
    f.swordGroup.rotation.set(0, isFront ? -0.35 : 0, -pose.swordAng);
    f.bladeMesh.scale.set(bladeMeters, 1, 1);
    f.bladeEdge.scale.set(bladeMeters, 1, 1);
    f.bladeEdge.position.set(bladeMeters * 0.44, 0, 0);
    if (f.flameInnerMesh && f.flameOuterMesh) {
      const pulse = 1 + Math.sin(performance.now() * 0.019) * 0.14;
      f.flameInnerMesh.scale.set(bladeMeters * 1.03, 1.48 * pulse, 2.0 * pulse);
      f.flameOuterMesh.scale.set(bladeMeters * 1.07, 2.15 * pulse, 2.9 * pulse);
    }

    // Record exact world blade endpoints for clash spark intersection
    const rootZ = f.root.position.z;
    f.handPosWorld.set(handX, handY, zWeapon + rootZ);
    f.tipPosWorld.set(
      handX + Math.cos(pose.swordAng) * bladeMeters,
      handY - Math.sin(pose.swordAng) * bladeMeters,
      zWeapon + rootZ
    );

    f.contactShadow.position.set(worldX(pose.cx), 0.012, 0);
  }

  private updateBladeSkin(blade: BladeSkin, flameLit: boolean): void {
    const wantFlame = Boolean((blade.isFlameBlade || blade.id === 'brisingr') && flameLit);
    if (this.currentBladeId === blade.id && this.isFlameActive === wantFlame) return;
    this.currentBladeId = blade.id;
    this.isFlameActive = wantFlame;
    this.player.bladeMat.color.set(blade.body);
    this.player.edgeMat.color.set(blade.edge);
    this.player.hiltMat.color.set(blade.hilt);
    this.player.gripMat.color.set(blade.grip);

    if (wantFlame) {
      this.player.bladeMat.emissive.setHex(0x0c63c4);
      this.player.bladeMat.emissiveIntensity = 0.72;
      this.player.edgeMat.emissive.setHex(0x52d6ff);
      this.player.edgeMat.emissiveIntensity = 1.05;
    } else {
      this.player.bladeMat.emissive.setHex(0x1a0e02);
      this.player.bladeMat.emissiveIntensity = 0.1;
      this.player.edgeMat.emissive.setHex(0x3d2406);
      this.player.edgeMat.emissiveIntensity = 0.2;
    }

    if (this.player.flameInnerMesh) this.player.flameInnerMesh.visible = wantFlame;
    if (this.player.flameOuterMesh) this.player.flameOuterMesh.visible = wantFlame;

    const rgb = blade.trailRgb.split(',').map((s) => Number(s.trim()) / 255);
    if (rgb.length === 3 && rgb.every((n) => Number.isFinite(n))) {
      this.trailMat.color.setRGB(rgb[0], rgb[1], rgb[2]);
    }
  }

  private updateTrailRibbon(active: boolean, reset: boolean): void {
    if (reset) this.trailHistory.length = 0;
    if (active) {
      this.tmpBase.copy(this.player.handPosWorld);
      this.tmpTip.copy(this.player.tipPosWorld);
      this.trailHistory.push({
        base: this.tmpBase.clone().lerp(this.tmpTip, 0.25),
        tip: this.tmpTip.clone(),
      });
      if (this.trailHistory.length > TRAIL_MAX) this.trailHistory.shift();
    } else if (this.trailHistory.length > 0) {
      this.trailHistory.shift();
    }

    const attr = this.trailRibbon.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    arr.fill(0);

    let ptr = 0;
    for (let i = 0; i < this.trailHistory.length - 1; i++) {
      const p0 = this.trailHistory[i];
      const p1 = this.trailHistory[i + 1];
      arr[ptr++] = p0.base.x; arr[ptr++] = p0.base.y; arr[ptr++] = p0.base.z;
      arr[ptr++] = p0.tip.x;  arr[ptr++] = p0.tip.y;  arr[ptr++] = p0.tip.z;
      arr[ptr++] = p1.tip.x;  arr[ptr++] = p1.tip.y;  arr[ptr++] = p1.tip.z;

      arr[ptr++] = p0.base.x; arr[ptr++] = p0.base.y; arr[ptr++] = p0.base.z;
      arr[ptr++] = p1.tip.x;  arr[ptr++] = p1.tip.y;  arr[ptr++] = p1.tip.z;
      arr[ptr++] = p1.base.x; arr[ptr++] = p1.base.y; arr[ptr++] = p1.base.z;
    }
    attr.needsUpdate = true;
    this.trailRibbon.visible = this.trailHistory.length > 1;
  }

  public spawnSparksAtMidpoint(intensity = 1): void {
    if (!this.scene) return;
    // Exact closest point between player blade segment and ghost blade segment in XY
    const p1 = this.player.handPosWorld;
    const p2 = this.player.tipPosWorld;
    const g1 = this.ghost.handPosWorld;
    const g2 = this.ghost.tipPosWorld;

    const s1x = p2.x - p1.x;
    const s1y = p2.y - p1.y;
    const s2x = g2.x - g1.x;
    const s2y = g2.y - g1.y;
    const denom = -s2x * s1y + s1x * s2y;
    let cx = (p2.x + g2.x) * 0.5;
    let cy = (p2.y + g2.y) * 0.5;
    if (Math.abs(denom) > 1e-4) {
      const s = (-s1y * (p1.x - g1.x) + s1x * (p1.y - g1.y)) / denom;
      const t = (s2x * (p1.y - g1.y) - s2y * (p1.x - g1.x)) / denom;
      if (s >= 0 && s <= 1 && t >= 0 && t <= 1) {
        cx = p1.x + t * s1x;
        cy = p1.y + t * s1y;
      }
    }

    const cz = (p1.z + p2.z + g1.z + g2.z) * 0.25;
    this.flashLight.position.set(cx, cy, cz + 0.45);
    this.flashLight.color.setHex(this.isFlameActive ? 0x38bdf8 : 0xffb55a);
    this.flashIntensity = 4.2 * intensity;

    let spawned = 0;
    const target = Math.min(28, Math.round(18 * intensity));
    for (let i = 0; i < this.sparks.length && spawned < target; i++) {
      const sp = this.sparks[i];
      if (sp.active) continue;
      sp.active = true;
      sp.pos.set(cx, cy, cz + (Math.random() - 0.5) * 0.16);
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.4 + Math.random() * 3.8 * intensity;
      sp.vel.set(Math.cos(ang) * spd, Math.sin(ang) * spd + 1.1, (Math.random() - 0.5) * 2.1);
      sp.maxLife = 0.25 + Math.random() * 0.32;
      sp.life = sp.maxLife;
      sp.scale = 0.65 + Math.random() * 0.9;
      const sm = this.sparkMeshes[i].material as THREE.MeshBasicMaterial;
      sm.color.setHex(this.isFlameActive ? (i % 2 === 0 ? 0xe0f7ff : 0x22b8ff) : (i % 3 === 0 ? 0xfff3c4 : 0xff9b3e));
      spawned++;
    }
  }

  public triggerFlameBurst(intensity = 1.2): void {
    if (!this.scene) return;
    const h = this.player.handPosWorld;
    const tip = this.player.tipPosWorld;
    const mx = (h.x + tip.x) * 0.5;
    const my = (h.y + tip.y) * 0.5;
    const mz = (h.z + tip.z) * 0.5;

    this.flashLight.position.set(mx, my, mz + 0.35);
    this.flashLight.color.setHex(0x38bdf8);
    this.flashIntensity = 5.4 * intensity;

    let spawned = 0;
    const count = Math.min(26, Math.round(18 * intensity));
    for (let i = 0; i < this.flameEmbers.length && spawned < count; i++) {
      const em = this.flameEmbers[i];
      if (em.active) continue;
      const u = Math.random();
      em.active = true;
      em.pos.set(
        h.x + (tip.x - h.x) * u,
        h.y + (tip.y - h.y) * u,
        h.z + (tip.z - h.z) * u
      );
      em.vel.set(
        (Math.random() - 0.5) * 2.6 * intensity,
        1.4 + Math.random() * 2.5 * intensity,
        (Math.random() - 0.5) * 2.4 * intensity
      );
      em.maxLife = 0.35 + Math.random() * 0.4;
      em.life = em.maxLife;
      em.scale = 0.9 + Math.random() * 1.1;
      spawned++;
    }
  }

  private addBootPrints(): void {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x738ca8,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    const pz = this.player.root.position.z;
    [this.player.bootL.position, this.player.bootR.position].forEach((bp) => {
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.14, 12), mat.clone());
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(bp.x, 0.008, bp.z + pz);
      disc.scale.set(1.3, 0.85, 1);
      this.printsGroup.add(disc);
      this.prints.push({ mesh: disc, life: 1.0 });
    });
    while (this.prints.length > 20) {
      const old = this.prints.shift();
      if (old) {
        this.printsGroup.remove(old.mesh);
        old.mesh.geometry.dispose();
        (old.mesh.material as THREE.Material).dispose();
      }
    }
  }

  private clearAllPrints(): void {
    while (this.prints.length > 0) {
      const old = this.prints.pop();
      if (old) {
        this.printsGroup.remove(old.mesh);
        old.mesh.geometry.dispose();
        (old.mesh.material as THREE.Material).dispose();
      }
    }
  }

  public mountInto(el: HTMLElement | null): boolean {
    if (!el) return false;
    if (!this.initIfNeeded() || !this.renderer) {
      if (!this.fallbackEl || this.fallbackEl.parentElement !== el) {
        el.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100%;color:#b8b0a8;font-size:0.9rem;padding:20px;text-align:center;">3D WebGL is unavailable in this browser. Switch to Stickman Diagrams or use the Duel buttons below.</div>';
        this.fallbackEl = el.firstElementChild as HTMLElement;
      }
      return false;
    }

    if (this.container === el && this.renderer.domElement.parentElement === el) {
      this.handleResize();
      return true;
    }

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    this.container = el;
    el.innerHTML = '';
    el.appendChild(this.renderer.domElement);
    this.handleResize();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(el);
    return true;
  }

  public handleResize(): void {
    if (!this.container || !this.renderer || !this.camera) return;
    const w = Math.max(120, Math.round(this.container.clientWidth));
    const h = Math.max(120, Math.round(this.container.clientHeight));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  public setCameraPreset(preset: CameraPreset): void {
    const cfg = PRESETS[preset];
    if (!cfg) return;
    this.currentPreset = preset;
    this.presetTargetPos.set(...cfg.pos);
    this.presetTargetLook.set(...cfg.target);
    this.isTransitioning = true;
  }

  public getCameraPreset(): CameraPreset {
    return this.currentPreset;
  }

  public renderFrame(payload: RenderFramePayload): void {
    if (!this.renderer || !this.scene || !this.camera || !this.controls || this.webglLost) return;
    const dt = Math.min(0.05, Math.max(0.001, payload.dt || 0.016));

    // Smooth camera preset transition
    if (this.isTransitioning) {
      const k = 1 - Math.exp(-7 * dt);
      this.camera.position.lerp(this.presetTargetPos, k);
      this.controls.target.lerp(this.presetTargetLook, k);
      if (this.camera.position.distanceTo(this.presetTargetPos) < 0.02) {
        this.camera.position.copy(this.presetTargetPos);
        this.controls.target.copy(this.presetTargetLook);
        this.isTransitioning = false;
      }
    }
    this.controls.update();

    this.updateBladeSkin(payload.blade, payload.flameLit !== false);
    this.applyPose(this.player, payload.playerPose, 1, dt);

    if (payload.showGhost && payload.ghostPose) {
      this.ghost.root.visible = true;
      this.applyPose(this.ghost, payload.ghostPose, -1, dt);
    } else {
      this.ghost.root.visible = false;
    }

    if (payload.bindHold) {
      this.bindSparkCooldown -= dt;
      if (this.bindSparkCooldown <= 0) {
        this.bindSparkCooldown = 0.16;
        this.spawnSparksAtMidpoint(0.55);
      }
    } else {
      this.bindSparkCooldown = 0;
    }

    // Footwork arrow marker
    if (payload.arrow) {
      this.arrowGroup.visible = true;
      const rotMap: Record<string, number> = { fwd: 0, back: Math.PI, left: Math.PI / 2, right: -Math.PI / 2 };
      this.arrowGroup.rotation.y = rotMap[payload.arrow] ?? 0;
      const px = (payload.playerPose.cx - CENTER_X_2D) * WORLD_SCALE;
      this.arrowGroup.position.set(px, 0.02, 0.52);
    } else {
      this.arrowGroup.visible = false;
    }

    this.lungeMarkerGroup.visible = Boolean(payload.marker);
    this.fig8Line.visible = Boolean(payload.fig8);

    // Shadow Duel telegraph ring
    const ringMat = this.duelTargetRing.material as THREE.MeshBasicMaterial;
    if (payload.mode === 'duel' && payload.duelZoneGlow) {
      const yMap = { high: 2.38, side: 1.56, low: 0.78 };
      const colMap = { high: 0xffd06a, side: 0x6ac7ff, low: 0xff835a };
      this.duelTargetRing.position.set(-0.2, yMap[payload.duelZoneGlow], 0.34);
      ringMat.color.setHex(colMap[payload.duelZoneGlow]);
      ringMat.opacity = 0.75;
      const s = 1 + Math.sin(performance.now() * 0.014) * 0.08;
      this.duelTargetRing.scale.set(s, s, 1);
    } else {
      ringMat.opacity = 0;
    }

    // Brisingr dynamic blade blue PointLight + rising flame embers
    if (this.isFlameActive) {
      const h = this.player.handPosWorld;
      const t = this.player.tipPosWorld;
      const flicker = 2.0 + Math.sin(performance.now() * 0.024) * 0.45 + Math.cos(performance.now() * 0.039) * 0.25;
      this.flameLight.position.set((h.x + t.x) * 0.5, (h.y + t.y) * 0.5 + 0.08, (h.z + t.z) * 0.5 + 0.2);
      this.flameLight.intensity = flicker;

      this.flameSpawnAcc += dt * (payload.trailActive ? 54 : 28);
      while (this.flameSpawnAcc >= 1) {
        this.flameSpawnAcc -= 1;
        for (let i = 0; i < this.flameEmbers.length; i++) {
          const em = this.flameEmbers[i];
          if (em.active) continue;
          const u = 0.1 + Math.random() * 0.9;
          em.active = true;
          em.pos.set(
            h.x + (t.x - h.x) * u + (Math.random() - 0.5) * 0.06,
            h.y + (t.y - h.y) * u + (Math.random() - 0.5) * 0.06,
            h.z + (t.z - h.z) * u + (Math.random() - 0.5) * 0.06
          );
          em.vel.set((Math.random() - 0.5) * 0.36, 0.85 + Math.random() * 1.15, (Math.random() - 0.5) * 0.36);
          em.maxLife = 0.28 + Math.random() * 0.32;
          em.life = em.maxLife;
          em.scale = 0.6 + Math.random() * 0.8;
          break;
        }
      }
    } else {
      this.flameLight.intensity = 0;
      this.flameSpawnAcc = 0;
    }

    for (let i = 0; i < this.flameEmbers.length; i++) {
      const em = this.flameEmbers[i];
      const mesh = this.flameMeshes[i];
      if (!em.active) {
        mesh.visible = false;
        continue;
      }
      em.life -= dt;
      if (em.life <= 0) {
        em.active = false;
        mesh.visible = false;
        continue;
      }
      em.vel.x += (Math.random() - 0.5) * 1.4 * dt;
      em.pos.addScaledVector(em.vel, dt);
      const a = Math.max(0, em.life / em.maxLife);
      mesh.visible = true;
      mesh.position.copy(em.pos);
      mesh.scale.setScalar(em.scale * (0.25 + a * 0.85));
      (mesh.material as THREE.MeshBasicMaterial).opacity = a * 0.88;
    }

    // Brief clash flash light decay
    if (this.flashIntensity > 0.01) {
      this.flashIntensity *= Math.exp(-8 * dt);
      this.flashLight.intensity = this.flashIntensity;
    } else {
      this.flashLight.intensity = 0;
    }

    // Brief rim feedback glow on duel outcome
    if (payload.duelFlash === 'perfect') {
      this.flashLight.color.setHex(this.isFlameActive ? 0x52d6ff : 0xffe07d);
      if (this.flashIntensity < 2.2) this.flashIntensity = 2.8;
    } else if (payload.duelFlash === 'bad') {
      this.flashLight.color.setHex(0xff5247);
      if (this.flashIntensity < 2.2) this.flashIntensity = 2.8;
    } else {
      this.flashLight.color.setHex(this.isFlameActive ? 0x38bdf8 : 0xffb55a);
    }

    this.updateTrailRibbon(Boolean(payload.trailActive), Boolean(payload.resetTrail));

    if (payload.clearPrints) this.clearAllPrints();
    if (payload.addPrint) this.addBootPrints();
    for (let i = this.prints.length - 1; i >= 0; i--) {
      const p = this.prints[i];
      p.life -= dt * 0.14;
      if (p.life <= 0) {
        this.printsGroup.remove(p.mesh);
        p.mesh.geometry.dispose();
        (p.mesh.material as THREE.Material).dispose();
        this.prints.splice(i, 1);
      } else {
        (p.mesh.material as THREE.MeshBasicMaterial).opacity = 0.45 * p.life;
      }
    }

    // Snowfall drift
    const snowAttr = this.snowPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < this.snowSpeed.length; i++) {
      let x = this.snowPos[i * 3] - dt * 0.35;
      let y = this.snowPos[i * 3 + 1] - this.snowSpeed[i] * dt;
      if (y < 0.02) {
        y = 10.5;
        x = (Math.random() - 0.5) * 26;
      }
      if (x < -13) x += 26;
      this.snowPos[i * 3] = x;
      this.snowPos[i * 3 + 1] = y;
    }
    snowAttr.needsUpdate = true;

    // Sparks physics
    for (let i = 0; i < this.sparks.length; i++) {
      const sp = this.sparks[i];
      const mesh = this.sparkMeshes[i];
      if (!sp.active) {
        mesh.visible = false;
        continue;
      }
      sp.life -= dt;
      if (sp.life <= 0) {
        sp.active = false;
        mesh.visible = false;
        continue;
      }
      sp.vel.y -= 9.2 * dt;
      sp.pos.addScaledVector(sp.vel, dt);
      if (sp.pos.y < 0.03) {
        sp.pos.y = 0.03;
        sp.vel.y *= -0.35;
      }
      const a = Math.max(0, sp.life / sp.maxLife);
      mesh.visible = true;
      mesh.position.copy(sp.pos);
      mesh.scale.setScalar(sp.scale * (0.45 + a * 0.75));
      (mesh.material as THREE.MeshBasicMaterial).opacity = a;
    }

    this.renderer.render(this.scene, this.camera);
  }
}

declare global {
  interface Window {
    SSTSnow3D?: SnowArena3D;
  }
}

window.SSTSnow3D = new SnowArena3D();
