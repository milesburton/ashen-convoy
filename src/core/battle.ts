import {
  CIVILIANS_NEEDED,
  FIELD,
  FIRST_WAVE_AT,
  FLEET_FUEL,
  FLEET_MUNITIONS,
  HANGAR_CAPACITY,
  RESERVE_FIGHTERS,
  type Kind,
  SPECS,
  type WeaponKind,
} from './rules.ts';

export interface Vec {
  x: number;
  y: number;
}

export type Side = 'fleet' | 'hollow';

export type Order =
  | { type: 'idle' }
  | { type: 'move'; to: Vec }
  | { type: 'attack'; target: number }
  | { type: 'return' } // a fighter heading home to its carrier
  | { type: 'docked' }; // a fighter in the hangar

export interface Unit {
  id: number;
  kind: Kind;
  side: Side;
  name: string;
  pos: Vec;
  vel: Vec;
  heading: number;
  hull: number;
  ammo: number;
  fuel: number;
  order: Order;
  cooldowns: number[];
  home: number | null; // a fighter's carrier
  launchTimer: number; // carriers: seconds until the next catapult launch; spires: next raider launch
  launching: boolean; // carriers: launch every docked fighter that is ready
}

export type BattleEvent =
  | {
      type: 'shot';
      weapon: WeaponKind;
      from: Vec;
      to: Vec;
      hit: boolean;
      targetId: number;
    }
  | { type: 'destroyed'; id: number; kind: Kind; side: Side; pos: Vec; name: string }
  | { type: 'launched'; id: number }
  | { type: 'docked'; id: number }
  | { type: 'wave'; wave: number; spire: boolean }
  | { type: 'jumped' }
  | { type: 'message'; text: string };

export type Outcome = 'playing' | 'won' | 'lost';

export interface Battle {
  tick: number;
  time: number;
  rng: number;
  nextId: number;
  units: Unit[];
  fuel: number;
  munitions: number;
  reserves: number; // spare fighters left to replace losses
  replaceIn: number; // seconds until the next replacement is ready
  spool: number;
  wave: number;
  nextWaveAt: number;
  outcome: Outcome;
  reason: string;
  events: BattleEvent[]; // what happened during the most recent step, for the renderer
  stats: { civiliansLost: number; fightersLost: number; kills: number };
}

export const distance = (a: Vec, b: Vec): number => Math.hypot(a.x - b.x, a.y - b.y);

export const isAlive = (u: Unit): boolean => u.hull > 0;

export const onField = (u: Unit): boolean => u.order.type !== 'docked';

export const newUnit = (
  id: number,
  kind: Kind,
  side: Side,
  name: string,
  pos: Vec,
  heading = 0,
): Unit => {
  const spec = SPECS[kind];
  return {
    id,
    kind,
    side,
    name,
    pos: { ...pos },
    vel: { x: 0, y: 0 },
    heading,
    hull: spec.hull,
    ammo: spec.ammo,
    fuel: spec.fuel,
    order: { type: 'idle' },
    cooldowns: spec.weapons.map(() => 0),
    home: null,
    launchTimer: 0,
    launching: false,
  };
};

const CIVILIAN_NAMES = [
  'Halden Freight',
  'Meridian Liner',
  'Corrie Tanker',
  'Saint Ives Hospital',
  'Larkspur Agri-ship',
];

// The standard battle: the fleet holds the left of the field around its convoy; the Hollow come
// from the right.
export const createBattle = (seed = 2027): Battle => {
  let id = 1;
  const units: Unit[] = [];
  const add = (kind: Kind, side: Side, name: string, pos: Vec, heading = 0) => {
    const u = newUnit(id++, kind, side, name, pos, heading);
    units.push(u);
    return u;
  };
  CIVILIAN_NAMES.forEach((name, i) =>
    add('civilian', 'fleet', name, {
      x: -1050 + (i % 2) * 120,
      y: -340 + i * 170,
    }),
  );
  const carrier = add('carrier', 'fleet', 'Ardent', { x: -700, y: 0 });
  add('destroyer', 'fleet', 'Vigil', { x: -460, y: -60 });
  add('frigate', 'fleet', 'Kestrel', { x: -560, y: -300 });
  add('frigate', 'fleet', 'Merlin', { x: -560, y: 300 });
  for (let i = 0; i < HANGAR_CAPACITY; i++) {
    const f = add('fighter', 'fleet', `Swift ${i + 1}`, { ...carrier.pos });
    f.order = { type: 'docked' };
    f.home = carrier.id;
  }
  return {
    tick: 0,
    time: 0,
    rng: seed,
    nextId: id,
    units,
    fuel: FLEET_FUEL,
    munitions: FLEET_MUNITIONS,
    reserves: RESERVE_FIGHTERS,
    replaceIn: 0,
    spool: 0,
    wave: 0,
    nextWaveAt: FIRST_WAVE_AT,
    outcome: 'playing',
    reason: '',
    events: [{ type: 'message', text: 'Jump drives spooling. Hold the line.' }],
    stats: { civiliansLost: 0, fightersLost: 0, kills: 0 },
  };
};

export const civiliansAlive = (b: Battle): number =>
  b.units.filter((u) => u.kind === 'civilian' && isAlive(u)).length;

export const civiliansNeeded = (): number => CIVILIANS_NEEDED;

export const clampToField = (p: Vec): Vec => ({
  x: Math.max(-FIELD.halfWidth, Math.min(FIELD.halfWidth, p.x)),
  y: Math.max(-FIELD.halfHeight, Math.min(FIELD.halfHeight, p.y)),
});

// --- Player commands -------------------------------------------------------------------------

export type Command =
  | { type: 'move'; ids: number[]; to: Vec }
  | { type: 'attack'; ids: number[]; target: number }
  | { type: 'stop'; ids: number[] }
  | { type: 'launch'; ids: number[] } // carriers launch every ready fighter
  | { type: 'recall'; ids: number[] }; // fighters (or a carrier's whole wing) come home

// Spread a group's destinations so the ships do not all aim for one point.
const formationOffset = (index: number, count: number, spacing: number): Vec => {
  if (count <= 1) return { x: 0, y: 0 };
  const cols = Math.ceil(Math.sqrt(count));
  const row = Math.floor(index / cols);
  const col = index % cols;
  const rows = Math.ceil(count / cols);
  return { x: (col - (cols - 1) / 2) * spacing, y: (row - (rows - 1) / 2) * spacing };
};

const commandable = (b: Battle, ids: number[]): Set<number> =>
  new Set(
    b.units.filter((u) => ids.includes(u.id) && u.side === 'fleet' && isAlive(u)).map((u) => u.id),
  );

export const command = (b: Battle, c: Command): Battle => {
  if (b.outcome !== 'playing') return b;
  const ids = commandable(b, c.ids);
  const movers = b.units.filter((u) => ids.has(u.id) && onField(u));
  const spacing = Math.max(...movers.map((u) => SPECS[u.kind].radius * 3), 30);
  const target = c.type === 'attack' ? b.units.find((u) => u.id === c.target) : undefined;
  const units = b.units.map((u): Unit => {
    if (c.type === 'recall') {
      const wing = ids.has(u.id) || (u.home !== null && ids.has(u.home));
      return wing && u.kind === 'fighter' && onField(u) && isAlive(u)
        ? { ...u, order: { type: 'return' } }
        : u;
    }
    if (!ids.has(u.id)) return u;
    if (c.type === 'launch') return u.kind === 'carrier' ? { ...u, launching: true } : u;
    if (!onField(u) || (u.kind === 'civilian' && c.type === 'attack')) return u;
    switch (c.type) {
      case 'move': {
        const off = formationOffset(movers.indexOf(u), movers.length, spacing);
        return {
          ...u,
          order: { type: 'move', to: clampToField({ x: c.to.x + off.x, y: c.to.y + off.y }) },
        };
      }
      case 'attack':
        return target && target.side !== u.side && isAlive(target)
          ? { ...u, order: { type: 'attack', target: target.id } }
          : u;
      case 'stop':
        return {
          ...u,
          order: { type: 'idle' },
          launching: u.kind === 'carrier' ? false : u.launching,
        };
    }
  });
  return { ...b, units };
};
