import {
  type Battle,
  type BattleEvent,
  civiliansAlive,
  clampToField,
  distance,
  isAlive,
  newUnit,
  onField,
  type Unit,
  type Vec,
} from './battle.ts';
import { rngFrom } from './rng.ts';
import {
  CIVILIANS_NEEDED,
  DOCK_DISTANCE,
  ESCORT_LEASH,
  FIELD,
  FUEL_RESERVE_SECONDS,
  HANGAR_REPAIR_PER_SECOND,
  RETURN_AT_HULL,
  SHIP_STANDOFF,
  HANGAR_CAPACITY,
  LAUNCH_INTERVAL,
  REPLACE_SECONDS,
  REARM_PER_SECOND,
  REFUEL_PER_SECOND,
  RESUPPLY_PER_SECOND,
  RESUPPLY_RANGE,
  SEPARATION,
  SPECS,
  SPIRE_LAUNCH_COUNT,
  SPIRE_LAUNCH_INTERVAL,
  SPIRE_WAVE,
  SPOOL_SECONDS,
  TICK,
  type Weapon,
  WAVE_INTERVAL,
  waveSize,
} from './rules.ts';

// One fixed step of the battle. Pure from the outside: the input battle is never changed and the
// same battle always steps to the same result. Inside, it works on fresh copies of the units.

type Ctx = {
  units: Unit[];
  byId: Map<number, Unit>;
  events: BattleEvent[];
  random: () => number;
  b: Battle;
  nextId: number;
  fuel: number;
  munitions: number;
  reserves: number;
  replaceIn: number;
};

const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
const len = (v: Vec): number => Math.hypot(v.x, v.y);
const scale = (v: Vec, s: number): Vec => ({ x: v.x * s, y: v.y * s });
const norm = (v: Vec): Vec => {
  const l = len(v);
  return l > 1e-9 ? scale(v, 1 / l) : { x: 0, y: 0 };
};

const isCraft = (u: Unit): boolean => SPECS[u.kind].craft;

const enemiesOf = (ctx: Ctx, u: Unit): Unit[] =>
  ctx.units.filter((o) => o.side !== u.side && isAlive(o) && onField(o));

const nearest = (from: Vec, list: Unit[], weight: (u: Unit) => number = () => 1): Unit | null => {
  let best: Unit | null = null;
  let bestScore = Infinity;
  for (const u of list) {
    const s = distance(from, u.pos) * weight(u);
    if (s < bestScore) {
      bestScore = s;
      best = u;
    }
  }
  return best;
};

const canHit = (w: Weapon, target: Unit): boolean =>
  w.targets === 'any' || (w.targets === 'craft') === isCraft(target);

const homeOf = (ctx: Ctx, u: Unit): Unit | null => {
  const h = u.home === null ? undefined : ctx.byId.get(u.home);
  return h && isAlive(h) ? h : null;
};

// --- Movement ----------------------------------------------------------------------------------

// The velocity a unit wants: arrive at a point and stop (ships), or for craft keep flying,
// circling a point once close.
const seek = (u: Unit, to: Vec, standoff: number): Vec => {
  const spec = SPECS[u.kind];
  const d = sub(to, u.pos);
  const dist = len(d);
  if (spec.craft && dist < standoff + 40) {
    // Circle: tangent plus a pull back to the ring, so craft never just hover.
    const dir = norm(d);
    const tangent = { x: -dir.y, y: dir.x };
    const pull = (dist - standoff) / 60;
    return scale(norm({ x: tangent.x + dir.x * pull, y: tangent.y + dir.y * pull }), spec.maxSpeed);
  }
  if (dist <= standoff) return { x: 0, y: 0 };
  const speed = Math.min(spec.maxSpeed, Math.sqrt(2 * spec.accel * (dist - standoff)));
  return scale(norm(d), speed);
};

const moveTowards = (u: Unit, desired: Vec, dt: number): void => {
  const spec = SPECS[u.kind];
  const dv = sub(desired, u.vel);
  const dl = len(dv);
  const maxDv = spec.accel * dt;
  u.vel =
    dl > maxDv ? { x: u.vel.x + (dv.x / dl) * maxDv, y: u.vel.y + (dv.y / dl) * maxDv } : desired;
  u.pos = { x: u.pos.x + u.vel.x * dt, y: u.pos.y + u.vel.y * dt };
  if (len(u.vel) > 1) {
    // Ships come about slowly; craft turn on the spot.
    const want = Math.atan2(u.vel.y, u.vel.x);
    let diff = want - u.heading;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    const turn = spec.craft ? Math.PI * 4 * dt : (Math.PI / 5) * dt;
    u.heading += Math.max(-turn, Math.min(turn, diff));
  }
};

const primaryRange = (u: Unit): number =>
  Math.max(0, ...SPECS[u.kind].weapons.filter((w) => w.kind !== 'flak').map((w) => w.range));

// Fleet fighters with no orders fly combat air patrol: engage what comes near the carrier,
// otherwise circle it.
const fighterIntent = (ctx: Ctx, u: Unit): Vec => {
  const carrier = homeOf(ctx, u);
  const gun = SPECS[u.kind].weapons[0];
  const engage = (t: Unit) => seek(u, t.pos, gun.range * 0.55);
  if (u.order.type === 'attack') {
    const t = ctx.byId.get(u.order.target);
    if (t && isAlive(t)) return engage(t);
    u.order = { type: 'idle' };
  }
  const anchor = u.order.type === 'move' ? u.order.to : (carrier?.pos ?? u.pos);
  const reach = u.order.type === 'move' ? 300 : ESCORT_LEASH;
  const threat = nearest(
    u.pos,
    enemiesOf(ctx, u).filter((e) => distance(e.pos, anchor) < reach),
    (e) => (isCraft(e) ? 1 : 1.6),
  );
  if (threat) return engage(threat);
  return seek(u, anchor, u.order.type === 'move' ? 90 : 150);
};

const shipIntent = (ctx: Ctx, u: Unit): Vec => {
  if (u.order.type === 'move') {
    const v = seek(u, u.order.to, 0);
    if (distance(u.pos, u.order.to) < 4) u.order = { type: 'idle' };
    return v;
  }
  if (u.order.type === 'attack') {
    const t = ctx.byId.get(u.order.target);
    if (t && isAlive(t)) return seek(u, t.pos, primaryRange(u) * SHIP_STANDOFF);
    u.order = { type: 'idle' };
  }
  return seek(u, u.pos, 0);
};

// --- The Hollow ---------------------------------------------------------------------------------

const hollowIntent = (ctx: Ctx, u: Unit): Vec => {
  const foes = enemiesOf(ctx, u);
  const current = u.order.type === 'attack' ? ctx.byId.get(u.order.target) : undefined;
  if (u.kind === 'lancer' && u.ammo <= 0) {
    // Spent: run for the edge and leave.
    u.order = { type: 'move', to: { x: FIELD.halfWidth + 300, y: u.pos.y } };
    return seek(u, u.order.to, 0);
  }
  let target = current && isAlive(current) && onField(current) ? current : null;
  if (!target || ctx.b.tick % 45 === u.id % 45) {
    if (u.kind === 'raider') {
      const fighter = nearest(
        u.pos,
        foes.filter((f) => f.kind === 'fighter' && distance(f.pos, u.pos) < 260),
      );
      target = fighter ?? nearest(u.pos, foes, (f) => (f.kind === 'civilian' ? 0.7 : 1));
    } else if (u.kind === 'lancer') {
      const ships = foes.filter((f) => !isCraft(f));
      target = nearest(u.pos, ships, (f) => (f.kind === 'civilian' ? 0.6 : 1));
    } else {
      target = nearest(
        u.pos,
        foes.filter((f) => !isCraft(f)),
      );
    }
  }
  if (!target) return seek(u, u.pos, 0);
  u.order = { type: 'attack', target: target.id };
  const standoff =
    u.kind === 'raider' ? SPECS.raider.weapons[0].range * 0.55 : primaryRange(u) * 0.85;
  return seek(u, target.pos, standoff);
};

// --- Weapons ------------------------------------------------------------------------------------

const fire = (ctx: Ctx, u: Unit, dt: number): void => {
  const spec = SPECS[u.kind];
  const ordered = u.order.type === 'attack' ? ctx.byId.get(u.order.target) : undefined;
  spec.weapons.forEach((w, i) => {
    u.cooldowns[i] = Math.max(0, u.cooldowns[i] - dt);
    if (u.cooldowns[i] > 0 || u.ammo < w.ammo) return;
    const inRange = (t: Unit) =>
      isAlive(t) &&
      onField(t) &&
      canHit(w, t) &&
      distance(u.pos, t.pos) <= w.range + SPECS[t.kind].radius;
    const target =
      ordered && ordered.side !== u.side && inRange(ordered)
        ? ordered
        : nearest(u.pos, enemiesOf(ctx, u).filter(inRange));
    if (!target) return;
    u.cooldowns[i] = w.cooldown;
    u.ammo -= w.ammo;
    const hit = ctx.random() < (isCraft(target) ? w.vsCraft : w.accuracy);
    if (hit) target.hull -= w.damage;
    ctx.events.push({
      type: 'shot',
      weapon: w.kind,
      from: { ...u.pos },
      to: { ...target.pos },
      hit,
      targetId: target.id,
    });
  });
};

// --- Carrier operations -------------------------------------------------------------------------

const carrierOps = (ctx: Ctx, carrier: Unit, dt: number): void => {
  const wing = ctx.units.filter((f) => f.home === carrier.id && isAlive(f));
  for (const f of wing) {
    if (f.order.type === 'docked') {
      f.pos = { ...carrier.pos };
      f.vel = { ...carrier.vel };
      const spec = SPECS.fighter;
      const fuel = Math.min(spec.fuel - f.fuel, REFUEL_PER_SECOND * dt, ctx.fuel);
      f.fuel += fuel;
      ctx.fuel -= fuel;
      const rounds = Math.min(
        spec.ammo - f.ammo,
        REARM_PER_SECOND * dt,
        ctx.munitions / spec.ammoCost,
      );
      f.ammo += rounds;
      ctx.munitions -= rounds * spec.ammoCost;
      f.hull = Math.min(spec.hull, f.hull + HANGAR_REPAIR_PER_SECOND * dt);
    } else if (
      f.order.type === 'return' &&
      distance(f.pos, carrier.pos) < SPECS.carrier.radius + DOCK_DISTANCE
    ) {
      f.order = { type: 'docked' };
      ctx.events.push({ type: 'docked', id: f.id });
    }
  }
  // Losses are made good from the reserve, one at a time, straight into the hangar.
  if (wing.length < HANGAR_CAPACITY && ctx.reserves > 0) {
    ctx.replaceIn -= dt;
    if (ctx.replaceIn <= 0) {
      const f = newUnit(ctx.nextId++, 'fighter', 'fleet', `Swift ${ctx.nextId - 1}`, carrier.pos);
      f.order = { type: 'docked' };
      f.home = carrier.id;
      f.fuel = 0;
      f.ammo = 0;
      ctx.units.push(f);
      ctx.byId.set(f.id, f);
      ctx.reserves -= 1;
      ctx.replaceIn = REPLACE_SECONDS;
      ctx.events.push({
        type: 'message',
        text: `A replacement fighter is aboard the Ardent (${ctx.reserves} left).`,
      });
    }
  } else ctx.replaceIn = REPLACE_SECONDS;
  carrier.launchTimer = Math.max(0, carrier.launchTimer - dt);
  if (carrier.launching && carrier.launchTimer === 0) {
    const ready = wing.find(
      (f) =>
        f.order.type === 'docked' &&
        f.fuel >= SPECS.fighter.fuel * 0.6 &&
        f.ammo >= SPECS.fighter.ammo * 0.5,
    );
    if (ready) {
      const fwd = { x: Math.cos(carrier.heading), y: Math.sin(carrier.heading) };
      ready.order = { type: 'idle' };
      ready.pos = { x: carrier.pos.x + fwd.x * 70, y: carrier.pos.y + fwd.y * 70 };
      ready.vel = scale(fwd, 120);
      ready.heading = carrier.heading;
      carrier.launchTimer = LAUNCH_INTERVAL;
      ctx.events.push({ type: 'launched', id: ready.id });
    }
  }
  // Escorts in reach of the carrier draw ammunition from its stores.
  for (const s of ctx.units) {
    if (s.side !== 'fleet' || isCraft(s) || !isAlive(s)) continue;
    if (s.id !== carrier.id && distance(s.pos, carrier.pos) > RESUPPLY_RANGE) continue;
    const spec = SPECS[s.kind];
    if (spec.ammoCost === 0) continue;
    const rounds = Math.min(
      spec.ammo - s.ammo,
      spec.ammo * RESUPPLY_PER_SECOND * dt,
      ctx.munitions / spec.ammoCost,
    );
    s.ammo += rounds;
    ctx.munitions -= rounds * spec.ammoCost;
  }
};

const fighterLogistics = (ctx: Ctx, f: Unit, dt: number): void => {
  if (f.order.type === 'docked') return;
  f.fuel -= dt;
  if (f.fuel <= 0) {
    f.hull = 0;
    ctx.events.push({ type: 'message', text: `${f.name} ran out of fuel.` });
    return;
  }
  const carrier = homeOf(ctx, f);
  if (!carrier || f.order.type === 'return') return;
  const homeIn = distance(f.pos, carrier.pos) / SPECS.fighter.maxSpeed + FUEL_RESERVE_SECONDS;
  const hurt = f.hull < SPECS.fighter.hull * RETURN_AT_HULL;
  if (f.fuel < homeIn || f.ammo < SPECS.fighter.weapons[0].ammo || hurt)
    f.order = { type: 'return' };
};

// --- Waves --------------------------------------------------------------------------------------

const spawn = (ctx: Ctx, kind: Unit['kind'], pos: Vec, name: string): Unit => {
  const u = newUnit(ctx.nextId++, kind, 'hollow', name, pos, Math.PI);
  ctx.units.push(u);
  ctx.byId.set(u.id, u);
  return u;
};

const spawnWave = (ctx: Ctx, wave: number): void => {
  const { raiders, lancers } = waveSize(wave);
  const entry = (): Vec => {
    // Later waves also come round the top and bottom of the field.
    const flank = wave >= 3 ? Math.floor(ctx.random() * 3) : 0;
    if (flank === 1) return { x: 200 + ctx.random() * 1000, y: -FIELD.halfHeight - 80 };
    if (flank === 2) return { x: 200 + ctx.random() * 1000, y: FIELD.halfHeight + 80 };
    return { x: FIELD.halfWidth + 80, y: (ctx.random() - 0.5) * FIELD.halfHeight * 1.4 };
  };
  const groupAt = entry();
  for (let i = 0; i < raiders; i++) {
    const at = i % 4 === 0 ? entry() : groupAt;
    spawn(ctx, 'raider', { x: at.x + ctx.random() * 60, y: at.y + ctx.random() * 60 }, 'Raider');
  }
  for (let i = 0; i < lancers; i++)
    spawn(ctx, 'lancer', { x: FIELD.halfWidth + 120, y: (ctx.random() - 0.5) * 1200 }, 'Lancer');
  const spire = wave === SPIRE_WAVE;
  if (spire) {
    const s = spawn(
      ctx,
      'spire',
      { x: FIELD.halfWidth + 160, y: (ctx.random() - 0.5) * 500 },
      'Spire',
    );
    s.launchTimer = SPIRE_LAUNCH_INTERVAL / 2;
  }
  ctx.events.push({ type: 'wave', wave, spire });
};

const spireOps = (ctx: Ctx, s: Unit, dt: number): void => {
  s.launchTimer -= dt;
  if (s.launchTimer > 0) return;
  s.launchTimer = SPIRE_LAUNCH_INTERVAL;
  for (let i = 0; i < SPIRE_LAUNCH_COUNT; i++)
    spawn(ctx, 'raider', { x: s.pos.x - 60, y: s.pos.y + (i - 1) * 40 }, 'Raider');
};

// Capital ships push apart so formations do not stack into one hull.
const separate = (ctx: Ctx): void => {
  const ships = ctx.units.filter((u) => !isCraft(u) && isAlive(u));
  for (let i = 0; i < ships.length; i++)
    for (let j = i + 1; j < ships.length; j++) {
      const a = ships[i];
      const b = ships[j];
      const want = (SPECS[a.kind].radius + SPECS[b.kind].radius) * SEPARATION;
      const d = sub(b.pos, a.pos);
      const dist = len(d);
      if (dist >= want) continue;
      const push = scale(dist > 1e-6 ? scale(d, 1 / dist) : { x: 1, y: 0 }, (want - dist) * 0.05);
      a.pos = sub(a.pos, push);
      b.pos = { x: b.pos.x + push.x, y: b.pos.y + push.y };
    }
};

// --- The step -----------------------------------------------------------------------------------

export const step = (b: Battle, dt = TICK): Battle => {
  if (b.outcome !== 'playing') return { ...b, events: [] };
  const rng = rngFrom(b.rng);
  const units = b.units.map((u) => ({
    ...u,
    pos: { ...u.pos },
    vel: { ...u.vel },
    cooldowns: [...u.cooldowns],
  }));
  const ctx: Ctx = {
    units,
    byId: new Map(units.map((u) => [u.id, u])),
    events: [],
    random: rng.next,
    b,
    nextId: b.nextId,
    fuel: b.fuel,
    munitions: b.munitions,
    reserves: b.reserves,
    replaceIn: b.replaceIn,
  };
  const time = b.time + dt;
  let wave = b.wave;
  let nextWaveAt = b.nextWaveAt;
  if (time >= nextWaveAt) {
    wave += 1;
    nextWaveAt += WAVE_INTERVAL;
    spawnWave(ctx, wave);
  }

  for (const u of [...ctx.units]) {
    if (!isAlive(u) || !onField(u)) continue;
    let desired: Vec;
    if (u.side === 'hollow') desired = hollowIntent(ctx, u);
    else if (u.kind === 'fighter')
      desired =
        u.order.type === 'return'
          ? seek(u, homeOf(ctx, u)?.pos ?? u.pos, 0)
          : fighterIntent(ctx, u);
    else desired = shipIntent(ctx, u);
    moveTowards(u, desired, dt);
    if (u.side === 'fleet') u.pos = clampToField(u.pos);
  }
  separate(ctx);
  for (const u of ctx.units) if (isAlive(u) && onField(u)) fire(ctx, u, dt);
  for (const u of ctx.units) {
    if (!isAlive(u)) continue;
    if (u.kind === 'carrier') carrierOps(ctx, u, dt);
    if (u.kind === 'fighter') fighterLogistics(ctx, u, dt);
    if (u.kind === 'spire') spireOps(ctx, u, dt);
  }

  // Remove the dead (and Hollow craft that have left the field).
  const stats = { ...b.stats };
  const survivors: Unit[] = [];
  for (const u of ctx.units) {
    const fled = u.side === 'hollow' && u.pos.x > FIELD.halfWidth + 250;
    if (isAlive(u) && !fled) {
      survivors.push(u);
      continue;
    }
    if (fled) continue;
    ctx.events.push({
      type: 'destroyed',
      id: u.id,
      kind: u.kind,
      side: u.side,
      pos: u.pos,
      name: u.name,
    });
    if (u.side === 'hollow') stats.kills += 1;
    else if (u.kind === 'civilian') {
      stats.civiliansLost += 1;
      ctx.events.push({ type: 'message', text: `${u.name} has been destroyed.` });
    } else if (u.kind === 'fighter') stats.fightersLost += 1;
  }
  // A docked fighter dies with its carrier.
  const carrierIds = new Set(survivors.filter((u) => u.kind === 'carrier').map((u) => u.id));
  const alive = survivors.filter(
    (u) => u.order.type !== 'docked' || (u.home !== null && carrierIds.has(u.home)),
  );

  const next: Battle = {
    ...b,
    tick: b.tick + 1,
    time,
    rng: rng.state(),
    nextId: ctx.nextId,
    units: alive,
    fuel: ctx.fuel,
    munitions: ctx.munitions,
    reserves: ctx.reserves,
    replaceIn: ctx.replaceIn,
    spool: Math.min(SPOOL_SECONDS, b.spool + dt),
    wave,
    nextWaveAt,
    events: ctx.events,
    stats,
  };
  return decide(next);
};

const decide = (b: Battle): Battle => {
  if (!b.units.some((u) => u.kind === 'carrier'))
    return { ...b, outcome: 'lost', reason: 'The Ardent is lost, and the fleet with her.' };
  if (civiliansAlive(b) < CIVILIANS_NEEDED)
    return { ...b, outcome: 'lost', reason: 'Too many civilian ships are lost to make the jump.' };
  if (b.spool >= SPOOL_SECONDS)
    return {
      ...b,
      outcome: 'won',
      reason: `The convoy jumps clear with ${civiliansAlive(b)} of 5 civilian ships.`,
      events: [...b.events, { type: 'jumped' }],
    };
  return b;
};
