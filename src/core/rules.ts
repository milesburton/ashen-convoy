// Every tuning number lives here. test/balance in battle.test.ts guards the difficulty: the
// autopilot must win the standard battle and a fleet that does nothing must lose it.

export const TICK = 1 / 30;

// The battlefield is a plane centred on 0,0. x runs left to right, y runs top to bottom of the
// screen (the renderer maps y to three.js z).
export const FIELD = { halfWidth: 1600, halfHeight: 1050 };

// The convoy's jump drive needs this long to spool. Survive it with enough civilians and the
// convoy jumps away: that is the win.
export const SPOOL_SECONDS = 300;
export const CIVILIANS_NEEDED = 3;

// Shared stores aboard the carrier. Fighters refuel and rearm from them; escorts near the carrier
// are resupplied from the munitions store.
export const FLEET_FUEL = 2600;
export const FLEET_MUNITIONS = 800;
export const REFUEL_PER_SECOND = 12;
export const REARM_PER_SECOND = 80;
export const RESUPPLY_RANGE = 320;
export const RESUPPLY_PER_SECOND = 0.08; // fraction of a magazine per second

export const HANGAR_CAPACITY = 12;
export const RESERVE_FIGHTERS = 6; // spare craft and pilots: one replaces a loss every REPLACE_SECONDS
export const REPLACE_SECONDS = 30;
export const LAUNCH_INTERVAL = 0.6; // seconds between catapult launches
export const DOCK_DISTANCE = 18; // beyond the carrier's radius
export const FUEL_RESERVE_SECONDS = 6;
export const RETURN_AT_HULL = 0.3; // fighters head home below this share of their hull
export const HANGAR_REPAIR_PER_SECOND = 12;
export const SHIP_STANDOFF = 0.92; // ships attack from this share of their main gun's range
export const ESCORT_LEASH = 520; // idle fighters engage threats this close to the carrier
export const SEPARATION = 1.4; // capital ships keep this many radii apart

export type WeaponKind = 'flak' | 'cannon' | 'gun' | 'missile';
export type Targets = 'craft' | 'ship' | 'any';

export interface Weapon {
  kind: WeaponKind;
  range: number;
  damage: number;
  cooldown: number;
  targets: Targets;
  accuracy: number; // chance to hit a ship-sized target
  vsCraft: number; // chance to hit a small craft
  ammo: number; // magazine rounds per shot
}

export type Kind =
  'carrier' | 'frigate' | 'destroyer' | 'fighter' | 'civilian' | 'raider' | 'lancer' | 'spire';

export interface Spec {
  label: string;
  craft: boolean; // small craft (fighters, raiders, lancers) as opposed to ships
  maxSpeed: number;
  accel: number;
  radius: number;
  hull: number;
  ammo: number;
  fuel: number; // seconds of flight, craft from the carrier only (0 = unlimited)
  ammoCost: number; // munitions store per round when resupplied
  weapons: Weapon[];
}

const flak = (range: number, damage: number, cooldown: number): Weapon => ({
  kind: 'flak',
  range,
  damage,
  cooldown,
  targets: 'craft',
  accuracy: 0,
  vsCraft: 0.5,
  ammo: 1,
});

export const SPECS: Record<Kind, Spec> = {
  carrier: {
    label: 'Carrier',
    craft: false,
    maxSpeed: 14,
    accel: 4,
    radius: 62,
    hull: 4200,
    ammo: 500,
    fuel: 0,
    ammoCost: 0.04,
    weapons: [flak(270, 13, 0.3)],
  },
  frigate: {
    label: 'Picket frigate',
    craft: false,
    maxSpeed: 34,
    accel: 12,
    radius: 26,
    hull: 950,
    ammo: 700,
    fuel: 0,
    ammoCost: 0.04,
    weapons: [flak(320, 15, 0.26)],
  },
  destroyer: {
    label: 'Destroyer',
    craft: false,
    maxSpeed: 24,
    accel: 8,
    radius: 36,
    hull: 1700,
    ammo: 90,
    fuel: 0,
    ammoCost: 1.2,
    weapons: [
      {
        kind: 'cannon',
        range: 640,
        damage: 120,
        cooldown: 2.2,
        targets: 'ship',
        accuracy: 0.85,
        vsCraft: 0,
        ammo: 1,
      },
      flak(200, 9, 0.45),
    ],
  },
  fighter: {
    label: 'Swift fighter',
    craft: true,
    maxSpeed: 200,
    accel: 300,
    radius: 6,
    hull: 90,
    ammo: 300,
    fuel: 75,
    ammoCost: 0.06,
    weapons: [
      {
        kind: 'gun',
        range: 130,
        damage: 7,
        cooldown: 0.12,
        targets: 'any',
        accuracy: 0.9,
        vsCraft: 0.45,
        ammo: 3,
      },
    ],
  },
  civilian: {
    label: 'Civilian ship',
    craft: false,
    maxSpeed: 9,
    accel: 3,
    radius: 32,
    hull: 800,
    ammo: 0,
    fuel: 0,
    ammoCost: 0,
    weapons: [],
  },
  raider: {
    label: 'Hollow raider',
    craft: true,
    maxSpeed: 175,
    accel: 260,
    radius: 6,
    hull: 48,
    ammo: 600,
    fuel: 0,
    ammoCost: 0,
    weapons: [
      {
        kind: 'gun',
        range: 115,
        damage: 6,
        cooldown: 0.14,
        targets: 'any',
        accuracy: 0.85,
        vsCraft: 0.3,
        ammo: 1,
      },
    ],
  },
  lancer: {
    label: 'Hollow lancer',
    craft: true,
    maxSpeed: 85,
    accel: 90,
    radius: 11,
    hull: 280,
    ammo: 4,
    fuel: 0,
    ammoCost: 0,
    weapons: [
      {
        kind: 'missile',
        range: 400,
        damage: 140,
        cooldown: 5,
        targets: 'ship',
        accuracy: 0.8,
        vsCraft: 0,
        ammo: 1,
      },
    ],
  },
  spire: {
    label: 'Hollow spire',
    craft: false,
    maxSpeed: 11,
    accel: 3,
    radius: 72,
    hull: 4000,
    ammo: 10_000,
    fuel: 0,
    ammoCost: 0,
    weapons: [
      {
        kind: 'cannon',
        range: 560,
        damage: 85,
        cooldown: 3,
        targets: 'ship',
        accuracy: 0.8,
        vsCraft: 0,
        ammo: 1,
      },
      flak(260, 10, 0.4),
    ],
  },
};

// Enemy waves: the first arrives early, then one every WAVE_INTERVAL seconds. The spire, the
// Hollow's capital ship, comes with wave SPIRE_WAVE and launches raiders while it lives.
export const FIRST_WAVE_AT = 18;
export const WAVE_INTERVAL = 42;
export const SPIRE_WAVE = 4;
export const SPIRE_LAUNCH_INTERVAL = 28;
export const SPIRE_LAUNCH_COUNT = 3;

export const waveSize = (n: number): { raiders: number; lancers: number } => ({
  raiders: 3 + n + Math.floor(n / 2),
  lancers: Math.floor((n + 1) / 2),
});
