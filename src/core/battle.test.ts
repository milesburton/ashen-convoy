import { describe, expect, it } from 'vitest';
import { decideOrders } from './autopilot.ts';
import {
  type Battle,
  civiliansAlive,
  clampToField,
  command,
  createBattle,
  distance,
  newUnit,
  type Unit,
} from './battle.ts';
import { nextRandom, rngFrom } from './rng.ts';
import {
  CIVILIANS_NEEDED,
  FIELD,
  FIRST_WAVE_AT,
  HANGAR_CAPACITY,
  REPLACE_SECONDS,
  SPECS,
  SPOOL_SECONDS,
  TICK,
  waveSize,
} from './rules.ts';
import { step } from './step.ts';

const run = (b: Battle, seconds: number, pilot = false): Battle => {
  let out = b;
  const end = out.time + seconds;
  while (out.outcome === 'playing' && out.time < end - 1e-9) {
    if (pilot) for (const c of decideOrders(out)) out = command(out, c);
    out = step(out);
  }
  return out;
};

const byName = (b: Battle, name: string): Unit => {
  const u = b.units.find((x) => x.name === name);
  if (!u) throw new Error(`no ${name}`);
  return u;
};

// A quiet battle: no waves for a long while, so mechanics can be tested on their own.
const quiet = (seed = 1): Battle => ({ ...createBattle(seed), nextWaveAt: 1e9 });

const withUnits = (b: Battle, units: Unit[]): Battle => ({ ...b, units });

describe('rng', () => {
  it('is deterministic and in [0, 1)', () => {
    const [a, s1] = nextRandom(42);
    const [b] = nextRandom(42);
    expect(a).toBe(b);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThan(1);
    const r = rngFrom(42);
    expect(r.next()).toBe(a);
    expect(r.state()).toBe(s1);
  });
});

describe('the standard battle', () => {
  it('starts with the convoy, the escorts and a full hangar', () => {
    const b = createBattle();
    const count = (k: string) => b.units.filter((u) => u.kind === k).length;
    expect(count('civilian')).toBe(5);
    expect(count('carrier')).toBe(1);
    expect(count('destroyer')).toBe(1);
    expect(count('frigate')).toBe(2);
    expect(b.units.filter((u) => u.kind === 'fighter' && u.order.type === 'docked')).toHaveLength(
      HANGAR_CAPACITY,
    );
    expect(b.units.every((u) => u.side === 'fleet')).toBe(true);
  });

  it('replays exactly from the same seed and commands', () => {
    const a = run(createBattle(7), 90, true);
    const b = run(createBattle(7), 90, true);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const c = run(createBattle(8), 90, true);
    expect(JSON.stringify(c)).not.toBe(JSON.stringify(a));
  });

  it('never changes the battle it is given', () => {
    const b = createBattle();
    const before = JSON.stringify(b);
    step(command(b, { type: 'launch', ids: [byName(b, 'Ardent').id] }));
    expect(JSON.stringify(b)).toBe(before);
  });

  it('is won by a competent commander', () => {
    const end = run(createBattle(2027), SPOOL_SECONDS + 5, true);
    expect(end.outcome).toBe('won');
    expect(civiliansAlive(end)).toBeGreaterThanOrEqual(CIVILIANS_NEEDED);
    expect(end.events.some((e) => e.type === 'jumped')).toBe(true);
    expect(end.stats.kills).toBeGreaterThan(40);
  });

  it('is lost by a fleet that does nothing', () => {
    const end = run(createBattle(2027), SPOOL_SECONDS + 5);
    expect(end.outcome).toBe('lost');
    expect(end.time).toBeLessThan(SPOOL_SECONDS);
  });

  it('sends waves that grow, and the spire with the fourth', () => {
    const b = run(createBattle(3), FIRST_WAVE_AT + 1);
    expect(b.wave).toBe(1);
    const hollow = b.units.filter((u) => u.side === 'hollow');
    expect(hollow.filter((u) => u.kind === 'raider')).toHaveLength(waveSize(1).raiders);
    expect(waveSize(5).raiders).toBeGreaterThan(waveSize(1).raiders);
    let s = createBattle(3);
    let sawSpire = false;
    while (s.wave < 4 && s.outcome === 'playing') {
      for (const c of decideOrders(s)) s = command(s, c);
      s = step(s);
      sawSpire ||= s.events.some((e) => e.type === 'wave' && e.spire);
    }
    expect(sawSpire).toBe(true);
    expect(s.units.some((u) => u.kind === 'spire')).toBe(true);
  });

  it('does nothing once it is over', () => {
    const over = { ...createBattle(), outcome: 'won' as const };
    expect(step(over).time).toBe(over.time);
    expect(command(over, { type: 'stop', ids: [1] })).toBe(over);
  });
});

describe('orders', () => {
  it('moves a group to spread-out points near the target and stops there', () => {
    const b = quiet();
    const ids = ['Kestrel', 'Merlin'].map((n) => byName(b, n).id);
    const moved = command(b, { type: 'move', ids, to: { x: 0, y: 0 } });
    const [k, m] = ids.map((id) => moved.units.find((u) => u.id === id)!);
    expect(k.order.type).toBe('move');
    if (k.order.type === 'move' && m.order.type === 'move')
      expect(distance(k.order.to, m.order.to)).toBeGreaterThan(30);
    const later = run(moved, 60);
    for (const id of ids) {
      const u = later.units.find((x) => x.id === id)!;
      expect(distance(u.pos, { x: 0, y: 0 })).toBeLessThan(120);
      expect(u.order.type).toBe('idle');
    }
  });

  it('keeps destinations on the field', () => {
    expect(clampToField({ x: 99999, y: -99999 })).toEqual({
      x: FIELD.halfWidth,
      y: -FIELD.halfHeight,
    });
  });

  it('ignores orders for enemy or unknown ships and attacks only enemies', () => {
    const b = quiet();
    const raider = newUnit(999, 'raider', 'hollow', 'Raider', { x: 0, y: 0 });
    const withRaider = withUnits(b, [...b.units, raider]);
    const vigil = byName(b, 'Vigil');
    const kestrel = byName(b, 'Kestrel');
    const friendly = command(withRaider, { type: 'attack', ids: [vigil.id], target: kestrel.id });
    expect(byName(friendly, 'Vigil').order.type).toBe('idle');
    const hostile = command(withRaider, { type: 'attack', ids: [vigil.id, 999], target: 999 });
    expect(byName(hostile, 'Vigil').order).toEqual({ type: 'attack', target: 999 });
    expect(hostile.units.find((u) => u.id === 999)!.order.type).toBe('idle');
    const civ = byName(b, 'Halden Freight');
    const civAttack = command(withRaider, { type: 'attack', ids: [civ.id], target: 999 });
    expect(byName(civAttack, 'Halden Freight').order.type).toBe('idle');
  });

  it('stop clears orders and stands the carrier down', () => {
    const b = quiet();
    const ardent = byName(b, 'Ardent');
    const launching = command(b, { type: 'launch', ids: [ardent.id] });
    expect(byName(launching, 'Ardent').launching).toBe(true);
    const stopped = command(launching, { type: 'stop', ids: [ardent.id] });
    expect(byName(stopped, 'Ardent').launching).toBe(false);
  });
});

describe('the carrier', () => {
  it('launches its fighters one at a time and recalls them to dock', () => {
    const b = quiet();
    const ardent = byName(b, 'Ardent');
    const launched = run(command(b, { type: 'launch', ids: [ardent.id] }), 3);
    const flying = launched.units.filter((u) => u.kind === 'fighter' && u.order.type !== 'docked');
    expect(flying.length).toBeGreaterThanOrEqual(4);
    expect(flying.length).toBeLessThan(HANGAR_CAPACITY);
    const all = run(launched, 10);
    expect(all.units.filter((u) => u.kind === 'fighter' && u.order.type === 'docked')).toHaveLength(
      0,
    );
    const recalled = command(command(all, { type: 'stop', ids: [ardent.id] }), {
      type: 'recall',
      ids: [ardent.id],
    });
    const home = run(recalled, 20);
    expect(
      home.units.filter((u) => u.kind === 'fighter' && u.order.type === 'docked'),
    ).toHaveLength(HANGAR_CAPACITY);
  });

  it('sends fighters home when fuel runs low, then refuels them from the fleet store', () => {
    const b = quiet();
    const ardent = byName(b, 'Ardent');
    const out = run(command(b, { type: 'launch', ids: [ardent.id] }), 15);
    const stopped = command(out, { type: 'stop', ids: [ardent.id] });
    const low = withUnits(
      stopped,
      stopped.units.map((u) => (u.kind === 'fighter' ? { ...u, fuel: 5 } : u)),
    );
    const after = run(low, 1);
    expect(
      after.units
        .filter((u) => u.kind === 'fighter')
        .every((u) => u.order.type === 'return' || u.order.type === 'docked'),
    ).toBe(true);
    const refuelled = run(after, 25);
    const docked = refuelled.units.filter((u) => u.kind === 'fighter' && u.order.type === 'docked');
    expect(docked.length).toBe(HANGAR_CAPACITY);
    expect(refuelled.fuel).toBeLessThan(out.fuel);
    expect(Math.max(...docked.map((u) => u.fuel))).toBeGreaterThan(5);
  });

  it('loses a fighter that runs dry with no carrier to return to', () => {
    const b = quiet();
    const fighter = { ...newUnit(500, 'fighter', 'fleet', 'Stray', { x: 0, y: 0 }), fuel: 0.5 };
    const end = run(withUnits(b, [...b.units, fighter]), 1);
    expect(end.units.some((u) => u.id === 500)).toBe(false);
    expect(end.stats.fightersLost).toBe(1);
  });

  it('rearms escorts in reach from the munitions store', () => {
    const b = quiet();
    const units = b.units.map((u) =>
      u.name === 'Vigil' ? { ...u, ammo: 10, pos: { x: -600, y: 0 } } : u,
    );
    const after = run(withUnits(b, units), 5);
    expect(byName(after, 'Vigil').ammo).toBeGreaterThan(10);
    expect(after.munitions).toBeLessThan(b.munitions);
  });

  it('replaces lost fighters from the reserve', () => {
    const b = quiet();
    const fewer = withUnits(
      b,
      b.units.filter((u) => !(u.kind === 'fighter' && u.name === 'Swift 1')),
    );
    const after = run(fewer, REPLACE_SECONDS + 1);
    expect(after.units.filter((u) => u.kind === 'fighter')).toHaveLength(HANGAR_CAPACITY);
    expect(after.reserves).toBe(b.reserves - 1);
  });
});

describe('combat', () => {
  it('escorts fire on raiders in range and destroy them', () => {
    const b = quiet();
    const raiders = [0, 1, 2].map((i) =>
      newUnit(900 + i, 'raider', 'hollow', 'Raider', { x: -560, y: -300 + i * 10 }),
    );
    const after = run(withUnits(b, [...b.units, ...raiders]), 20);
    expect(after.units.filter((u) => u.side === 'hollow')).toHaveLength(0);
    expect(after.stats.kills).toBe(3);
  });

  it('a spent lancer leaves the field', () => {
    const b = quiet();
    const lancer = {
      ...newUnit(800, 'lancer', 'hollow', 'Lancer', { x: FIELD.halfWidth - 20, y: 0 }),
      ammo: 0,
    };
    const after = run(withUnits(b, [...b.units, lancer]), 10);
    expect(after.units.some((u) => u.id === 800)).toBe(false);
    expect(after.stats.kills).toBe(0);
  });

  it('the spire launches raiders', () => {
    const b = quiet();
    const spire = {
      ...newUnit(700, 'spire', 'hollow', 'Spire', { x: 1200, y: 0 }),
      launchTimer: 0.1,
    };
    const after = run(withUnits(b, [...b.units, spire]), 1);
    expect(after.units.filter((u) => u.kind === 'raider').length).toBe(3);
  });
});

describe('the outcome', () => {
  it('is lost with the carrier', () => {
    const b = quiet();
    const units = b.units.map((u) => (u.kind === 'carrier' ? { ...u, hull: 0 } : u));
    const end = step(withUnits(b, units));
    expect(end.outcome).toBe('lost');
    expect(end.reason).toMatch(/Ardent/);
    expect(end.units.some((u) => u.kind === 'fighter')).toBe(false);
  });

  it('is lost when too few civilian ships are left', () => {
    const b = quiet();
    let killed = 0;
    const units = b.units.map((u) =>
      u.kind === 'civilian' && killed++ < 3 ? { ...u, hull: 0 } : u,
    );
    const end = step(withUnits(b, units));
    expect(end.outcome).toBe('lost');
    expect(end.stats.civiliansLost).toBe(3);
  });

  it('is won when the drives finish spooling', () => {
    const end = step({ ...quiet(), spool: SPOOL_SECONDS - TICK / 2 });
    expect(end.outcome).toBe('won');
  });
});

describe('rules', () => {
  it('lets the destroyer outrange the spire', () => {
    expect(SPECS.destroyer.weapons[0].range).toBeGreaterThan(SPECS.spire.weapons[0].range);
  });
});
