import {
  type Battle,
  type Command,
  distance,
  isAlive,
  onField,
  type Unit,
  type Vec,
} from './battle.ts';

// A plain, competent commander: keep fighters on patrol, put the destroyer on the biggest threat
// to the convoy, and park the frigates' flak between the convoy and the enemy. Used by the title
// demo and by the tests as proof that the standard battle can be won.

const centroid = (units: Unit[]): Vec => {
  const n = Math.max(units.length, 1);
  return {
    x: units.reduce((s, u) => s + u.pos.x, 0) / n,
    y: units.reduce((s, u) => s + u.pos.y, 0) / n,
  };
};

export const decideOrders = (b: Battle): Command[] => {
  if (b.tick % 60 !== 0) return [];
  const fleet = b.units.filter((u) => u.side === 'fleet' && isAlive(u));
  const hollow = b.units.filter((u) => u.side === 'hollow' && onField(u));
  const carrier = fleet.find((u) => u.kind === 'carrier');
  const convoy = centroid(fleet.filter((u) => u.kind === 'civilian'));
  const commands: Command[] = [];
  if (carrier && !carrier.launching) commands.push({ type: 'launch', ids: [carrier.id] });

  const destroyer = fleet.find((u) => u.kind === 'destroyer');
  if (destroyer) {
    const prey =
      hollow
        .filter((u) => u.kind === 'lancer' && distance(u.pos, convoy) < 1100)
        .sort((a, c) => distance(a.pos, convoy) - distance(c.pos, convoy))[0] ??
      hollow.find((u) => u.kind === 'spire');
    if (prey) commands.push({ type: 'attack', ids: [destroyer.id], target: prey.id });
    else if (carrier)
      commands.push({
        type: 'move',
        ids: [destroyer.id],
        to: { x: carrier.pos.x + 200, y: carrier.pos.y },
      });
  }

  // Lancers carry the missiles that kill ships: half the airborne wing hunts the nearest one.
  const lancer = hollow
    .filter((u) => u.kind === 'lancer' && u.ammo > 0)
    .sort((a, c) => distance(a.pos, convoy) - distance(c.pos, convoy))[0];
  if (lancer) {
    const strike = fleet
      .filter((u) => u.kind === 'fighter' && onField(u) && u.order.type === 'idle')
      .filter((_, i) => i % 2 === 0)
      .map((u) => u.id);
    if (strike.length > 0) commands.push({ type: 'attack', ids: strike, target: lancer.id });
  }

  const threat = hollow.length > 0 ? centroid(hollow) : { x: convoy.x + 600, y: convoy.y };
  const toward = { x: threat.x - convoy.x, y: threat.y - convoy.y };
  const l = Math.hypot(toward.x, toward.y) || 1;
  const screen = { x: convoy.x + (toward.x / l) * 220, y: convoy.y + (toward.y / l) * 220 };
  const frigates = fleet.filter((u) => u.kind === 'frigate').map((u) => u.id);
  if (frigates.length > 0) commands.push({ type: 'move', ids: frigates, to: screen });
  return commands;
};
