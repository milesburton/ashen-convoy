import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Battle, BattleEvent, Unit, Vec } from '../core/battle.ts';
import { FIELD, SPECS } from '../core/rules.ts';
import { modelFor } from './ships.ts';

// The three.js side: an isometric orthographic camera over the battle plane, the NASA star map
// and the Moon below, PBR hulls with CC0 textures, and short-lived combat effects. It only reads
// the battle; it never changes it.

const base = import.meta.env.BASE_URL;

export interface View {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.OrthographicCamera;
  target: THREE.Vector3; // the point on the battle plane the camera looks at
  zoom: number; // world units visible vertically
}

const ISO = new THREE.Vector3(1, 1.15, 1).normalize();

export const createView = (canvas: HTMLCanvasElement): View => {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x020306);
  // Metal hulls need something to reflect, or they render black.
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -20000, 30000);
  scene.add(camera); // the star backdrop rides on the camera
  const view: View = { renderer, scene, camera, target: new THREE.Vector3(-350, 0, 0), zoom: 1300 };
  resize(view);
  return view;
};

export const resize = (v: View): void => {
  const w = v.renderer.domElement.clientWidth || window.innerWidth;
  const h = v.renderer.domElement.clientHeight || window.innerHeight;
  v.renderer.setSize(w, h, false);
  const aspect = w / h;
  v.camera.left = (-v.zoom * aspect) / 2;
  v.camera.right = (v.zoom * aspect) / 2;
  v.camera.top = v.zoom / 2;
  v.camera.bottom = -v.zoom / 2;
  v.camera.updateProjectionMatrix();
};

export const placeCamera = (v: View): void => {
  v.target.x = Math.max(-FIELD.halfWidth, Math.min(FIELD.halfWidth, v.target.x));
  v.target.z = Math.max(-FIELD.halfHeight, Math.min(FIELD.halfHeight, v.target.z));
  v.camera.position.copy(v.target).addScaledVector(ISO, 4000);
  v.camera.lookAt(v.target);
  resize(v);
};

// Screen pixel -> point on the battle plane.
export const groundAt = (v: View, px: number, py: number): Vec | null => {
  const rect = v.renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(
    ((px - rect.left) / rect.width) * 2 - 1,
    -((py - rect.top) / rect.height) * 2 + 1,
  );
  const ray = new THREE.Raycaster();
  ray.setFromCamera(ndc, v.camera);
  const hit = new THREE.Vector3();
  return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit)
    ? { x: hit.x, y: hit.z }
    : null;
};

// Battle point -> screen pixel.
export const screenAt = (v: View, p: Vec): { x: number; y: number } => {
  const rect = v.renderer.domElement.getBoundingClientRect();
  const s = new THREE.Vector3(p.x, 0, p.y).project(v.camera);
  return {
    x: rect.left + ((s.x + 1) / 2) * rect.width,
    y: rect.top + ((1 - s.y) / 2) * rect.height,
  };
};

// World units per screen pixel, for pick tolerances.
export const unitsPerPixel = (v: View): number =>
  v.zoom / (v.renderer.domElement.clientHeight || window.innerHeight);

// --- Materials -------------------------------------------------------------------------------

const loader = new THREE.TextureLoader();
const tex = (path: string, srgb = false, repeat = 1): THREE.Texture => {
  const t = loader.load(`${base}${path}`);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
};

const pbr = (name: string, tint: number, repeat: number): THREE.MeshStandardMaterial => {
  const arm = tex(`textures/${name}_arm.jpg`, false, repeat);
  return new THREE.MeshStandardMaterial({
    map: tex(`textures/${name}_diff.jpg`, true, repeat),
    normalMap: tex(`textures/${name}_nor.jpg`, false, repeat),
    aoMap: arm,
    roughnessMap: arm,
    metalnessMap: arm,
    color: tint,
    metalness: 1,
    roughness: 1,
  });
};

// --- Backdrop ---------------------------------------------------------------------------------

// World units covered by one copy of the star map, and how much it lags the camera (parallax).
const STAR_TILE = 7000;
const STAR_PARALLAX = 0.35;

const addBackdrop = (
  scene: THREE.Scene,
  camera: THREE.OrthographicCamera,
): { stars: THREE.Mesh; moon: THREE.Mesh } => {
  const starTex = tex('space/stars.jpg', true);
  // A plane pinned far behind the camera, filling the view; panning slides the texture.
  const stars = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: starTex, color: 0xb8c0d0, depthWrite: false, fog: false }),
  );
  stars.position.z = -25000;
  stars.renderOrder = -2;
  camera.add(stars);
  // The Moon, also pinned behind the battle: a lit limb in the lower left, drifting slightly as
  // the camera pans. Its size is kept constant on screen whatever the zoom.
  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(1, 128, 96),
    new THREE.MeshStandardMaterial({
      map: tex('space/moon.jpg', true),
      color: 0x8c8c90,
      roughness: 1,
      metalness: 0,
      envMapIntensity: 0,
    }),
  );
  moon.renderOrder = -1;
  moon.rotation.set(0.2, 2.2, 0.1);
  camera.add(moon);
  void scene;
  return { stars, moon };
};

const fitBackdrop = (w: World): void => {
  const { camera, target } = w.view;
  const moon = w.backdrop.moon;
  const r = (camera.top - camera.bottom) * 0.62;
  moon.scale.setScalar(r);
  moon.position.set(
    camera.left * 0.95 - (target.x - target.z) * 0.04,
    camera.bottom * 1.25 + (target.x + target.z) * 0.02,
    -20000,
  );
  const width = camera.right - camera.left;
  const height = camera.top - camera.bottom;
  const stars = w.backdrop.stars;
  stars.scale.set(width, height, 1);
  const map = (stars.material as THREE.MeshBasicMaterial).map!;
  map.repeat.set(width / STAR_TILE, height / (STAR_TILE / 2));
  map.offset.set(
    ((target.x - target.z) * STAR_PARALLAX) / STAR_TILE + 0.3,
    (-(target.x + target.z) * STAR_PARALLAX) / STAR_TILE + 0.25,
  );
};

// --- Effects ----------------------------------------------------------------------------------

const glowTexture = (() => {
  let t: THREE.Texture | null = null;
  return () => {
    if (t) return t;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.25, 'rgba(255,255,255,0.6)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    t = new THREE.CanvasTexture(c);
    return t;
  };
})();

const sprite = (color: number, size: number, opacity = 1): THREE.Sprite => {
  const s = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTexture(),
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  s.scale.setScalar(size);
  return s;
};

interface Fx {
  object: THREE.Object3D;
  age: number;
  life: number;
  update: (fx: Fx, t: number) => void; // t: 0..1 through its life
}

// --- Units ------------------------------------------------------------------------------------

interface UnitView {
  group: THREE.Group;
  engines: THREE.Sprite[];
  ring: THREE.Mesh;
  prev: Vec;
  heading: number;
}

export interface World {
  view: View;
  units: Map<number, UnitView>;
  fx: Fx[];
  materials: Record<'fleet' | 'liner' | 'civilian' | 'hollow', THREE.MeshStandardMaterial>;
  glow: Record<'fleet' | 'civilian' | 'hollow', THREE.MeshBasicMaterial>;
  tracers: THREE.LineSegments;
  tracerData: { from: Vec; to: Vec; color: THREE.Color; age: number; life: number }[];
  backdrop: { stars: THREE.Mesh; moon: THREE.Mesh };
  time: number;
}

const MAX_TRACERS = 600;

export const createWorld = (view: View): World => {
  const { scene } = view;
  scene.add(new THREE.AmbientLight(0x6a7488, 0.55));
  const sun = new THREE.DirectionalLight(0xfff2e0, 3.4);
  sun.position.set(-1200, 3000, 2600);
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0x6688ff, 0.6);
  rim.position.set(2000, 800, -2000);
  scene.add(rim);
  const backdrop = addBackdrop(scene, view.camera);

  const tracerGeo = new THREE.BufferGeometry();
  tracerGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array(MAX_TRACERS * 6), 3),
  );
  tracerGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAX_TRACERS * 6), 3));
  const tracers = new THREE.LineSegments(
    tracerGeo,
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
    }),
  );
  tracers.frustumCulled = false;
  scene.add(tracers);

  return {
    view,
    units: new Map(),
    fx: [],
    materials: {
      fleet: pbr('fleet', 0xd8dce2, 2),
      liner: pbr('fleet', 0xf6f6f2, 2),
      civilian: pbr('civilian', 0xf4efe6, 2),
      hollow: pbr('hollow', 0x8a7a8a, 2),
    },
    glow: {
      fleet: new THREE.MeshBasicMaterial({ color: 0xffd9a0 }),
      civilian: new THREE.MeshBasicMaterial({ color: 0x9fe8b0 }),
      hollow: new THREE.MeshBasicMaterial({ color: 0xa070ff }),
    },
    tracers,
    tracerData: [],
    backdrop,
    time: 0,
  };
};

const paletteFor = (u: Unit): 'fleet' | 'civilian' | 'hollow' =>
  u.side === 'hollow' ? 'hollow' : u.kind === 'civilian' ? 'civilian' : 'fleet';

const engineColour = (u: Unit): number => (u.side === 'hollow' ? 0x9a6bff : 0x7fb4ff);

const buildUnit = (w: World, u: Unit): UnitView => {
  const model = modelFor(u.kind, u.id);
  const group = new THREE.Group();
  const pal = paletteFor(u);
  // Craft are drawn larger than life so they read at battle zoom; gameplay sizes are unchanged.
  const look = new THREE.Group();
  look.scale.setScalar(SPECS[u.kind].craft ? 2.4 : 1.15);
  group.add(look);
  // Freighters and tankers are rust-streaked; liners, the hospital and agri-ships kept their paint.
  const paint = pal === 'civilian' && u.id % 5 !== 0 && u.id % 5 !== 2 ? 'liner' : pal;
  const hull = new THREE.Mesh(model.hull, w.materials[paint]);
  look.add(hull);
  if (model.glow) look.add(new THREE.Mesh(model.glow, w.glow[pal]));
  const size = SPECS[u.kind].radius;
  const engines = model.engines.map((p) => {
    const s = sprite(engineColour(u), Math.max(6, size * 0.35));
    s.position.copy(p);
    look.add(s);
    return s;
  });
  if (u.kind === 'spire') {
    const halo = sprite(0x8a5cff, 260, 0.35);
    halo.position.y = 40;
    group.add(halo);
  }
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(size * 1.25, size * 1.25 + Math.max(2, size * 0.08), 48).rotateX(
      -Math.PI / 2,
    ),
    new THREE.MeshBasicMaterial({
      color: 0x6dff9a,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
    }),
  );
  ring.position.y = -size * 0.3;
  ring.visible = false;
  group.add(ring);
  w.view.scene.add(group);
  return { group, engines, ring, prev: { ...u.pos }, heading: u.heading };
};

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const lerpAngle = (a: number, b: number, t: number): number => {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

// Call once per simulation step, before the battle advances, so views remember where units were.
export const rememberPositions = (w: World, b: Battle): void => {
  for (const u of b.units) {
    const v = w.units.get(u.id);
    if (v) {
      v.prev = { ...u.pos };
      v.heading = u.heading;
    }
  }
};

const addFx = (w: World, object: THREE.Object3D, life: number, update: Fx['update']): void => {
  w.view.scene.add(object);
  w.fx.push({ object, age: 0, life, update });
};

const tracerColour: Record<string, number> = {
  gun: 0xfff0b0,
  flak: 0xffa040,
  cannon: 0xffffff,
  missile: 0xff7050,
};

export const handleEvents = (w: World, events: BattleEvent[], random: () => number): void => {
  for (const e of events) {
    if (e.type === 'shot') {
      if (e.weapon === 'flak') {
        // Flak bursts around the target rather than drawing a line.
        const at = { x: e.to.x + (random() - 0.5) * 40, y: e.to.y + (random() - 0.5) * 40 };
        const s = sprite(0xffa040, 10);
        s.position.set(at.x, 5 + random() * 10, at.y);
        addFx(w, s, 0.35, (fx, t) => {
          (fx.object as THREE.Sprite).scale.setScalar(10 + t * 24);
          ((fx.object as THREE.Sprite).material as THREE.SpriteMaterial).opacity = 1 - t;
        });
        continue;
      }
      if (e.weapon === 'missile') {
        const s = sprite(0xff8060, 14);
        addFx(w, s, 0.9, (fx, t) => {
          fx.object.position.set(
            lerp(e.from.x, e.to.x, t),
            6 + Math.sin(t * Math.PI) * 30,
            lerp(e.from.y, e.to.y, t),
          );
        });
      }
      if (w.tracerData.length < MAX_TRACERS)
        w.tracerData.push({
          from: e.from,
          to: e.hit
            ? e.to
            : { x: e.to.x + (random() - 0.5) * 50, y: e.to.y + (random() - 0.5) * 50 },
          color: new THREE.Color(tracerColour[e.weapon]),
          age: 0,
          life: e.weapon === 'cannon' ? 0.25 : 0.1,
        });
      if (e.weapon === 'cannon') {
        const flash = sprite(0xffe0b0, 30);
        flash.position.set(e.from.x, 10, e.from.y);
        addFx(w, flash, 0.15, (fx, t) => {
          ((fx.object as THREE.Sprite).material as THREE.SpriteMaterial).opacity = 1 - t;
        });
      }
    } else if (e.type === 'destroyed') {
      const big = !SPECS[e.kind].craft;
      const size = SPECS[e.kind].radius * (big ? 5 : 6);
      const boom = sprite(big ? 0xffb060 : 0xffd080, size * 0.3);
      boom.position.set(e.pos.x, 10, e.pos.y);
      addFx(w, boom, big ? 1.6 : 0.6, (fx, t) => {
        const s = fx.object as THREE.Sprite;
        s.scale.setScalar(size * (0.3 + t));
        (s.material as THREE.SpriteMaterial).opacity = 1 - t * t;
      });
      if (big) {
        const light = new THREE.PointLight(0xffa050, 6, size * 6, 1.5);
        light.position.set(e.pos.x, 60, e.pos.y);
        addFx(w, light, 1.2, (fx, t) => {
          (fx.object as THREE.PointLight).intensity = 6 * (1 - t);
        });
        for (let i = 0; i < 10; i++) {
          const spark = sprite(0xffc080, 8 + random() * 10);
          const dir = random() * Math.PI * 2;
          const speed = 40 + random() * 120;
          spark.position.set(e.pos.x, 10, e.pos.y);
          addFx(w, spark, 1 + random(), (fx, t) => {
            fx.object.position.set(
              e.pos.x + Math.cos(dir) * speed * t * 2,
              10 + t * 30,
              e.pos.y + Math.sin(dir) * speed * t * 2,
            );
            ((fx.object as THREE.Sprite).material as THREE.SpriteMaterial).opacity = 1 - t;
          });
        }
      }
    } else if (e.type === 'jumped') {
      const flash = sprite(0xbfd8ff, 400);
      flash.position.set(-900, 20, 0);
      addFx(w, flash, 1.5, (fx, t) => {
        const s = fx.object as THREE.Sprite;
        s.scale.setScalar(400 + t * 2400);
        (s.material as THREE.SpriteMaterial).opacity = 1 - t;
      });
    }
  }
};

// Draw the battle, interpolating positions between the last two steps (alpha 0..1).
export const render = (
  w: World,
  b: Battle,
  alpha: number,
  dt: number,
  selected: ReadonlySet<number>,
): void => {
  w.time += dt;
  const seen = new Set<number>();
  for (const u of b.units) {
    seen.add(u.id);
    let v = w.units.get(u.id);
    if (!v) {
      v = buildUnit(w, u);
      w.units.set(u.id, v);
    }
    const visible = u.order.type !== 'docked' && b.outcome !== 'won';
    v.group.visible = visible;
    if (!visible) continue;
    const x = lerp(v.prev.x, u.pos.x, alpha);
    const z = lerp(v.prev.y, u.pos.y, alpha);
    const craft = SPECS[u.kind].craft;
    const bob = craft ? 0 : Math.sin(w.time * 0.6 + u.id) * 1.5;
    v.group.position.set(x, (craft ? 18 : 0) + bob, z);
    v.group.rotation.y = -lerpAngle(v.heading, u.heading, alpha);
    const speed = Math.hypot(u.vel.x, u.vel.y) / SPECS[u.kind].maxSpeed;
    for (const e of v.engines) {
      const m = e.material as THREE.SpriteMaterial;
      m.opacity = 0.35 + 0.65 * Math.min(1, speed) * (0.85 + 0.15 * Math.sin(w.time * 40 + u.id));
    }
    v.ring.visible = selected.has(u.id);
    if (v.ring.visible) {
      const share = u.hull / SPECS[u.kind].hull;
      (v.ring.material as THREE.MeshBasicMaterial).color.setHex(
        share > 0.6 ? 0x6dff9a : share > 0.3 ? 0xffd25a : 0xff5a4a,
      );
    }
  }
  for (const [id, v] of w.units)
    if (!seen.has(id)) {
      w.view.scene.remove(v.group);
      w.units.delete(id);
    }

  // Tracers.
  const pos = w.tracers.geometry.getAttribute('position') as THREE.BufferAttribute;
  const col = w.tracers.geometry.getAttribute('color') as THREE.BufferAttribute;
  w.tracerData = w.tracerData.filter((t) => (t.age += dt) < t.life);
  w.tracerData.forEach((t, i) => {
    const fade = 1 - t.age / t.life;
    pos.setXYZ(i * 2, t.from.x, 14, t.from.y);
    pos.setXYZ(i * 2 + 1, t.to.x, 14, t.to.y);
    col.setXYZ(i * 2, t.color.r * fade * 0.3, t.color.g * fade * 0.3, t.color.b * fade * 0.3);
    col.setXYZ(i * 2 + 1, t.color.r * fade, t.color.g * fade, t.color.b * fade);
  });
  w.tracers.geometry.setDrawRange(0, w.tracerData.length * 2);
  pos.needsUpdate = true;
  col.needsUpdate = true;

  // Effects.
  w.fx = w.fx.filter((fx) => {
    fx.age += dt;
    const t = fx.age / fx.life;
    if (t >= 1) {
      w.view.scene.remove(fx.object);
      return false;
    }
    fx.update(fx, t);
    return true;
  });

  fitBackdrop(w);
  w.backdrop.moon.rotation.y += dt * 0.003;
  w.view.renderer.render(w.view.scene, w.view.camera);
};
