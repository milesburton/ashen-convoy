import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Kind } from '../core/rules.ts';

// Original ship designs, built from simple solids. The fleet borrows from real naval and
// aerospace hardware (carrier decks, destroyer turrets, delta-wing jets); the Hollow are angular
// and spiked. Models face +x (the simulation's heading 0) and sit on y = 0.

type Part = THREE.BufferGeometry;

const box = (l: number, h: number, w: number, x = 0, y = 0, z = 0): Part =>
  new THREE.BoxGeometry(l, h, w).translate(x, y, z);

// A cylinder lying along x.
const tube = (r1: number, r2: number, l: number, x = 0, y = 0, z = 0, seg = 12): Part =>
  new THREE.CylinderGeometry(r2, r1, l, seg).rotateZ(-Math.PI / 2).translate(x, y, z);

const cone = (r: number, l: number, x = 0, y = 0, z = 0, seg = 8): Part =>
  new THREE.ConeGeometry(r, l, seg).rotateZ(-Math.PI / 2).translate(x, y, z);

const merge = (parts: Part[]): Part => {
  // mergeGeometries needs the same attributes everywhere; boxes/cylinders/cones all have uv+normal.
  const g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  g.computeVertexNormals();
  return g;
};

export interface ShipModel {
  hull: Part; // textured hull
  glow: Part | null; // emissive details (windows, the Hollow's light)
  engines: THREE.Vector3[]; // where engine glow sprites go
  scale: number;
}

const carrier = (): ShipModel => ({
  hull: merge([
    box(150, 14, 30, 0, 0, 0), // armoured spine
    box(110, 7, 20, -5, 1, 30), // starboard flight deck pod
    box(110, 7, 20, -5, 1, -30),
    box(30, 5, 14, 15, 0, 20), // pod struts
    box(30, 5, 14, 15, 0, -20),
    box(30, 5, 14, -35, 0, 20),
    box(30, 5, 14, -35, 0, -20),
    box(24, 20, 12, -20, 15, 0), // bridge tower
    box(10, 6, 16, -20, 27, 0),
    tube(9, 7, 22, -84, 0, 8), // four main engines
    tube(9, 7, 22, -84, 0, -8),
    tube(7, 6, 18, -80, 10, 0),
    tube(7, 6, 18, -80, -9, 0),
    box(26, 10, 20, 82, -1, 0), // prow
    box(4, 18, 2, -24, 34, 0), // mast
  ]),
  glow: merge([
    box(96, 1.5, 1.2, -5, 2, 40.5),
    box(96, 1.5, 1.2, -5, 2, -40.5),
    box(10, 2, 17, -20, 27, 0),
  ]),
  engines: [
    new THREE.Vector3(-96, 0, 8),
    new THREE.Vector3(-96, 0, -8),
    new THREE.Vector3(-90, 10, 0),
    new THREE.Vector3(-90, -9, 0),
  ],
  scale: 1,
});

const destroyer = (): ShipModel => ({
  hull: merge([
    box(84, 9, 15, 0, 0, 0),
    cone(7.5, 20, 52, 0, 0, 4),
    box(18, 9, 10, -6, 8, 0), // bridge
    tube(4.5, 4.5, 8, 22, 8, 0, 10), // main turret
    tube(1.2, 1.2, 26, 38, 8, 0, 6), // barrel
    tube(4, 4, 7, -24, 7, 0, 10), // aft flak mount
    tube(6, 5, 14, -48, 0, 4.5),
    tube(6, 5, 14, -48, 0, -4.5),
  ]),
  glow: box(10, 1.2, 10.5, -6, 10, 0),
  engines: [new THREE.Vector3(-56, 0, 4.5), new THREE.Vector3(-56, 0, -4.5)],
  scale: 1,
});

const frigate = (): ShipModel => ({
  hull: merge([
    box(52, 10, 16, 0, 0, 0),
    cone(8, 14, 33, 0, 0, 4),
    box(14, 8, 10, -4, 8, 0),
    tube(3.5, 3.5, 5, 12, 7, 5, 8), // flak turrets
    tube(3.5, 3.5, 5, 12, 7, -5, 8),
    tube(3.5, 3.5, 5, -16, 6, 0, 8),
    tube(6, 5, 12, -31, 0, 0),
  ]),
  glow: box(6, 1, 10.5, -4, 10, 0),
  engines: [new THREE.Vector3(-38, 0, 0)],
  scale: 1,
});

const civilians: Array<() => ShipModel> = [
  // Freighter: a spine of container stacks.
  () => ({
    hull: merge([
      box(70, 6, 8, 0, 0, 0),
      ...[-20, -6, 8, 22].flatMap((x) => [box(12, 12, 22, x, 6, 0)]),
      box(12, 12, 14, 38, 3, 0),
      tube(5, 4, 10, -40, 0, 0),
    ]),
    glow: box(1, 2, 12, 44.5, 6, 0),
    engines: [new THREE.Vector3(-46, 0, 0)],
    scale: 1,
  }),
  // Liner: a long rounded hull with rows of lit windows.
  () => ({
    hull: merge([
      tube(13, 13, 74, 0, 0, 0, 16),
      cone(13, 16, 45, 0, 0, 16),
      tube(8, 7, 10, -42, 0, 0),
    ]),
    glow: merge([box(60, 1.2, 26.4, 0, 3, 0), box(60, 1.2, 26.4, 0, -3, 0)]),
    engines: [new THREE.Vector3(-48, 0, 0)],
    scale: 1,
  }),
  // Tanker: spherical tanks on a truss.
  () => ({
    hull: merge([
      box(80, 4, 4, 0, 0, 0),
      ...[-24, -6, 12].map((x) => new THREE.SphereGeometry(11, 14, 10).translate(x, 0, 0)),
      box(14, 10, 12, 34, 0, 0),
      tube(5, 4, 8, -42, 0, 0),
    ]),
    glow: box(1, 2, 8, 41.5, 2, 0),
    engines: [new THREE.Vector3(-47, 0, 0)],
    scale: 1,
  }),
  // Hospital ship: a broad white block with a green stripe.
  () => ({
    hull: merge([box(66, 16, 26, 0, 0, 0), box(18, 8, 18, -10, 12, 0), tube(6, 5, 10, -38, 0, 0)]),
    glow: box(66.4, 3, 26.4, 0, 2, 0),
    engines: [new THREE.Vector3(-44, 0, 0)],
    scale: 1,
  }),
  // Agri-ship: a habitat ring round a central hull, glass domes lit from within.
  () => ({
    hull: merge([
      tube(6, 6, 76, 0, 0, 0),
      new THREE.TorusGeometry(26, 4, 8, 24).rotateY(Math.PI / 2).translate(4, 0, 0),
      tube(6, 5, 10, -40, 0, 0),
    ]),
    glow: merge([
      new THREE.SphereGeometry(8, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2).translate(16, 5, 0),
      new THREE.SphereGeometry(8, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2).translate(-14, 5, 0),
    ]),
    engines: [new THREE.Vector3(-46, 0, 0)],
    scale: 1,
  }),
];

const fighter = (): ShipModel => ({
  hull: merge([
    tube(1.6, 1, 13, 0, 0, 0, 8),
    cone(1.6, 5, 9, 0, 0, 8),
    box(7, 0.6, 14, -2, 0, 0), // wings
    box(4, 3, 0.6, -5, 2, 0), // tail fin
  ]),
  glow: box(3, 1, 1.6, 2, 1.4, 0),
  engines: [new THREE.Vector3(-7.5, 0, 0)],
  scale: 1,
});

const raider = (): ShipModel => ({
  hull: merge([
    new THREE.TetrahedronGeometry(8).scale(1.6, 0.5, 1).rotateY(Math.PI / 4),
    cone(2, 12, 4, 0, 5, 4),
    cone(2, 12, 4, 0, -5, 4),
  ]),
  glow: new THREE.OctahedronGeometry(2).translate(5, 1.5, 0),
  engines: [new THREE.Vector3(-8, 0, 0)],
  scale: 1,
});

const lancer = (): ShipModel => ({
  hull: merge([
    cone(4, 32, 6, 0, 0, 6),
    box(16, 3, 18, -6, 0, 0),
    tube(2, 2, 12, -4, 0, 9, 6), // missile rails
    tube(2, 2, 12, -4, 0, -9, 6),
  ]),
  glow: new THREE.OctahedronGeometry(2.5).translate(12, 2, 0),
  engines: [new THREE.Vector3(-14, 0, 0)],
  scale: 1,
});

const spire = (): ShipModel => ({
  hull: merge([
    new THREE.CylinderGeometry(10, 30, 46, 6).translate(0, 4, 0),
    new THREE.ConeGeometry(12, 70, 6).translate(0, 60, 0),
    ...[0, 1, 2, 3, 4, 5].map((i) => {
      const a = (i / 6) * Math.PI * 2;
      return new THREE.ConeGeometry(7, 64, 5)
        .rotateZ(Math.PI / 2)
        .rotateY(a)
        .translate(Math.cos(a) * 46, -2, -Math.sin(a) * 46);
    }),
  ]),
  glow: merge(
    [0, 1, 2, 3, 4, 5].map((i) => {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      return new THREE.OctahedronGeometry(4).translate(Math.cos(a) * 24, 12, -Math.sin(a) * 24);
    }),
  ),
  engines: [],
  scale: 1,
});

export const modelFor = (kind: Kind, variant: number): ShipModel => {
  switch (kind) {
    case 'carrier':
      return carrier();
    case 'destroyer':
      return destroyer();
    case 'frigate':
      return frigate();
    case 'civilian':
      return civilians[variant % civilians.length]();
    case 'fighter':
      return fighter();
    case 'raider':
      return raider();
    case 'lancer':
      return lancer();
    case 'spire':
      return spire();
  }
};
