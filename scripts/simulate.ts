// Headless balance check: plays the standard battle with the autopilot and with a passive fleet.
import { createBattle, command, civiliansAlive } from '../src/core/battle.ts';
import { step } from '../src/core/step.ts';
import { decideOrders } from '../src/core/autopilot.ts';

const play = (seed: number, pilot: boolean) => {
  let b = createBattle(seed);
  while (b.outcome === 'playing' && b.time < 400) {
    if (pilot) for (const c of decideOrders(b)) b = command(b, c);
    b = step(b);
  }
  const carrier = b.units.find((u) => u.kind === 'carrier');
  return `${pilot ? 'pilot ' : 'idle  '} seed=${seed} ${b.outcome} t=${b.time.toFixed(0)} wave=${b.wave} civ=${civiliansAlive(b)} carrierHull=${carrier?.hull.toFixed(0)} fuel=${b.fuel.toFixed(0)} mun=${b.munitions.toFixed(0)} ${JSON.stringify(b.stats)} | ${b.reason}`;
};
const seeds = process.argv.slice(2).map(Number);
for (const s of seeds.length ? seeds : [2027, 1, 2, 3, 4, 5]) {
  console.log(play(s, true));
  console.log(play(s, false));
}
