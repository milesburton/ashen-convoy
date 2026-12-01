import { decideOrders } from './core/autopilot.ts';
import {
  type Battle,
  civiliansAlive,
  type Command,
  command,
  createBattle,
  distance,
  isAlive,
  onField,
  type Unit,
  type Vec,
} from './core/battle.ts';
import {
  CIVILIANS_NEEDED,
  FLEET_FUEL,
  FLEET_MUNITIONS,
  SPECS,
  SPOOL_SECONDS,
  TICK,
} from './core/rules.ts';
import { step } from './core/step.ts';
import { playEvents, unlockAudio } from './audio.ts';
import {
  createView,
  createWorld,
  groundAt,
  handleEvents,
  placeCamera,
  rememberPositions,
  render,
  resize,
  screenAt,
  unitsPerPixel,
} from './render/scene.ts';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const canvas = $<HTMLCanvasElement>('game');
const view = createView(canvas);
const world = createWorld(view);
placeCamera(view);

type Mode = 'title' | 'playing' | 'over';
let mode: Mode = 'title';
let battle: Battle = createBattle(2027);
let paused = false;
let accumulator = 0;
let selected = new Set<number>();
const pending: Command[] = [];

// Effects only: a cosmetic generator, separate from the battle's seeded one.
let fxSeed = 12345;
const fxRandom = () => {
  fxSeed = (fxSeed * 1664525 + 1013904223) >>> 0;
  return fxSeed / 4294967296;
};

// --- HUD ----------------------------------------------------------------------------------------

const log = (text: string, tone: 'info' | 'bad' | 'good' = 'info') => {
  const li = document.createElement('li');
  li.textContent = text;
  if (tone !== 'info') li.style.color = tone === 'bad' ? 'var(--bad)' : 'var(--ok)';
  const list = $('log');
  list.append(li);
  while (list.children.length > 6) list.firstElementChild?.remove();
  setTimeout(() => (li.style.opacity = '0'), 6000);
  setTimeout(() => li.remove(), 7200);
};

const pct = (n: number) => `${Math.max(0, Math.min(100, n * 100)).toFixed(1)}%`;

const updateHud = () => {
  $('spool-bar').style.width = pct(battle.spool / SPOOL_SECONDS);
  const left = Math.max(0, SPOOL_SECONDS - battle.spool);
  $('spool-text').textContent =
    `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}`;
  const civ = civiliansAlive(battle);
  const civText = $('civ-text');
  civText.textContent = `${civ}/5 (need ${CIVILIANS_NEEDED})`;
  civText.style.color = civ <= CIVILIANS_NEEDED ? 'var(--bad)' : '';
  $('fuel-bar').style.width = pct(battle.fuel / FLEET_FUEL);
  $('mun-bar').style.width = pct(battle.munitions / FLEET_MUNITIONS);
  $('reserve-text').textContent = String(battle.reserves);
  $('wave-text').textContent = String(battle.wave);
  updateSelectionPanel();
};

const meter = (cls: string, share: number) =>
  `<div class="meter ${cls}"><i style="width:${pct(share)}"></i></div>`;

let lastPanel = '';
const updateSelectionPanel = () => {
  const units = battle.units.filter((u) => selected.has(u.id));
  const panel = $('selection');
  panel.hidden = units.length === 0 || mode !== 'playing';
  if (panel.hidden) return;
  const shown = units.slice(0, 14);
  const html =
    shown
      .map((u) => {
        const spec = SPECS[u.kind];
        const status =
          u.order.type === 'docked' ? ' (hangar)' : u.order.type === 'return' ? ' (returning)' : '';
        return `<div class="unit"><span class="name">${u.name} · ${spec.label}${status}</span><span class="meters">${meter(
          'hull',
          u.hull / spec.hull,
        )}${spec.ammo ? meter('ammo', u.ammo / spec.ammo) : ''}${spec.fuel ? meter('fuel', u.fuel / spec.fuel) : ''}</span></div>`;
      })
      .join('') +
    (units.length > shown.length ? `<div>and ${units.length - shown.length} more</div>` : '');
  if (html !== lastPanel) {
    $('sel-list').innerHTML = html;
    lastPanel = html;
  }
  const hasCarrier = units.some((u) => u.kind === 'carrier');
  $('launch-btn').hidden = !hasCarrier;
  $('recall-btn').hidden = !units.some((u) => u.kind === 'carrier' || u.kind === 'fighter');
};

// --- Commands -----------------------------------------------------------------------------------

const issue = (c: Command) => {
  if (mode === 'playing') pending.push(c);
};

const carrierId = () => battle.units.find((u) => u.kind === 'carrier')?.id;

const launch = () => {
  const id = carrierId();
  if (id !== undefined) {
    issue({ type: 'launch', ids: [id] });
    log('Ardent: launching fighters.');
  }
};

const recall = () => {
  const ids = [...selected];
  const id = carrierId();
  issue({ type: 'recall', ids: ids.length > 0 ? ids : id !== undefined ? [id] : [] });
  log('All fighters: return to the Ardent.');
};

const stop = () => issue({ type: 'stop', ids: [...selected] });

const selectWhere = (pred: (u: Unit) => boolean) => {
  selected = new Set(
    battle.units.filter((u) => u.side === 'fleet' && isAlive(u) && pred(u)).map((u) => u.id),
  );
};

// --- Picking ------------------------------------------------------------------------------------

const pickAt = (px: number, py: number, side: 'fleet' | 'hollow'): Unit | null => {
  const at = groundAt(view, px, py);
  if (!at) return null;
  const slack = 16 * unitsPerPixel(view);
  let best: Unit | null = null;
  let bestD = Infinity;
  for (const u of battle.units) {
    if (u.side !== side || !onField(u)) continue;
    const d = distance(u.pos, at) - SPECS[u.kind].radius * 1.2 - slack;
    if (d < 0 && d < bestD) {
      bestD = d;
      best = u;
    }
  }
  return best;
};

const orderAt = (px: number, py: number) => {
  if (selected.size === 0) return;
  const enemy = pickAt(px, py, 'hollow');
  if (enemy) {
    issue({ type: 'attack', ids: [...selected], target: enemy.id });
    return;
  }
  const to = groundAt(view, px, py);
  if (to) {
    issue({ type: 'move', ids: [...selected], to });
    markMove(to);
  }
};

const markMove = (to: Vec) => {
  const s = screenAt(view, to);
  const dot = document.createElement('div');
  Object.assign(dot.style, {
    position: 'fixed',
    left: `${s.x - 10}px`,
    top: `${s.y - 10}px`,
    width: '20px',
    height: '20px',
    border: '2px solid var(--ok)',
    borderRadius: '50%',
    pointerEvents: 'none',
    transition: 'transform 0.5s, opacity 0.5s',
  });
  document.body.append(dot);
  requestAnimationFrame(() => {
    dot.style.transform = 'scale(0.2)';
    dot.style.opacity = '0';
  });
  setTimeout(() => dot.remove(), 600);
};

// --- Pointer input ------------------------------------------------------------------------------

const boxEl = $('box');
let dragStart: { x: number; y: number } | null = null;
let panStart: { x: number; y: number; tx: number; tz: number } | null = null;
let mouse = { x: -1, y: -1, inside: false };
const touches = new Map<number, { x: number; y: number }>();
let pinch: {
  dist: number;
  zoom: number;
  mid: { x: number; y: number };
  tx: number;
  tz: number;
} | null = null;

const panBy = (dxPx: number, dyPx: number, from = { x: view.target.x, z: view.target.z }) => {
  // Screen drag -> movement across the iso plane.
  const upp = unitsPerPixel(view);
  const right = { x: Math.SQRT1_2, z: -Math.SQRT1_2 };
  const down = { x: Math.SQRT1_2 * 1.3, z: Math.SQRT1_2 * 1.3 };
  view.target.x = from.x - (dxPx * right.x + dyPx * down.x) * upp;
  view.target.z = from.z - (dxPx * right.z + dyPx * down.z) * upp;
  placeCamera(view);
};

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

canvas.addEventListener('pointerdown', (e) => {
  unlockAudio();
  canvas.setPointerCapture(e.pointerId);
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) {
      const [a, b] = [...touches.values()];
      pinch = {
        dist: Math.hypot(a.x - b.x, a.y - b.y),
        zoom: view.zoom,
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        tx: view.target.x,
        tz: view.target.z,
      };
      dragStart = null;
    } else dragStart = { x: e.clientX, y: e.clientY };
    return;
  }
  if (e.button === 1) {
    panStart = { x: e.clientX, y: e.clientY, tx: view.target.x, tz: view.target.z };
    e.preventDefault();
  } else if (e.button === 0) dragStart = { x: e.clientX, y: e.clientY };
  else if (e.button === 2) orderAt(e.clientX, e.clientY);
});

canvas.addEventListener('pointermove', (e) => {
  mouse = { x: e.clientX, y: e.clientY, inside: true };
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && touches.size === 2) {
      const [a, b] = [...touches.values()];
      view.zoom = Math.max(
        450,
        Math.min(2600, (pinch.zoom * pinch.dist) / Math.max(20, Math.hypot(a.x - b.x, a.y - b.y))),
      );
      panBy((a.x + b.x) / 2 - pinch.mid.x, (a.y + b.y) / 2 - pinch.mid.y, {
        x: pinch.tx,
        z: pinch.tz,
      });
    }
    return;
  }
  if (panStart) {
    panBy(e.clientX - panStart.x, e.clientY - panStart.y, { x: panStart.tx, z: panStart.tz });
    return;
  }
  if (dragStart && Math.hypot(e.clientX - dragStart.x, e.clientY - dragStart.y) > 6) {
    Object.assign(boxEl.style, {
      display: 'block',
      left: `${Math.min(dragStart.x, e.clientX)}px`,
      top: `${Math.min(dragStart.y, e.clientY)}px`,
      width: `${Math.abs(e.clientX - dragStart.x)}px`,
      height: `${Math.abs(e.clientY - dragStart.y)}px`,
    });
  }
});

canvas.addEventListener('pointerleave', () => (mouse.inside = false));

canvas.addEventListener('pointerup', (e) => {
  if (e.pointerType === 'touch') {
    touches.delete(e.pointerId);
    if (pinch) {
      if (touches.size === 0) pinch = null;
      return;
    }
  }
  if (panStart && e.button === 1) {
    panStart = null;
    return;
  }
  if (!dragStart) return;
  const start = dragStart;
  dragStart = null;
  boxEl.style.display = 'none';
  if (mode !== 'playing') return;
  const add = e.shiftKey;
  if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6) {
    const [x0, x1] = [Math.min(start.x, e.clientX), Math.max(start.x, e.clientX)];
    const [y0, y1] = [Math.min(start.y, e.clientY), Math.max(start.y, e.clientY)];
    const inBox = battle.units.filter((u) => {
      if (u.side !== 'fleet' || !onField(u)) return false;
      const s = screenAt(view, u.pos);
      return s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1;
    });
    // Prefer warships over civilians when a box catches both.
    const combat = inBox.filter((u) => u.kind !== 'civilian');
    const chosen = combat.length > 0 ? combat : inBox;
    selected = new Set([...(add ? selected : []), ...chosen.map((u) => u.id)]);
    return;
  }
  const own = pickAt(e.clientX, e.clientY, 'fleet');
  if (own) {
    if (add && selected.has(own.id)) selected.delete(own.id);
    else selected = new Set([...(add ? selected : []), own.id]);
  } else if (e.pointerType === 'touch' && selected.size > 0) orderAt(e.clientX, e.clientY);
  else if (!add) selected = new Set();
});

canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    view.zoom = Math.max(450, Math.min(2600, view.zoom * (e.deltaY > 0 ? 1.12 : 1 / 1.12)));
    placeCamera(view);
  },
  { passive: false },
);

// --- Keyboard -----------------------------------------------------------------------------------

const held = new Set<string>();
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  held.add(e.key.toLowerCase());
  if (mode !== 'playing') return;
  switch (e.key.toLowerCase()) {
    case ' ':
      togglePause();
      e.preventDefault();
      break;
    case 'l':
      launch();
      break;
    case 'r':
      recall();
      break;
    case 's':
      if (!e.repeat) stop();
      break;
    case 'f':
      selectWhere((u) => u.kind === 'fighter' && onField(u));
      break;
    case 'e':
      selectWhere((u) => u.kind === 'frigate' || u.kind === 'destroyer');
      break;
    case 'c':
      selectWhere((u) => u.kind === 'carrier');
      break;
    case 'escape':
      selected = new Set();
      break;
    case '?':
      $('help-btn').click();
      break;
  }
});
window.addEventListener('keyup', (e) => held.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => held.clear());
window.addEventListener('resize', () => resize(view));

const keyPan = (dt: number) => {
  const speed = (900 * dt) / unitsPerPixel(view);
  let dx = 0;
  let dy = 0;
  // S is "stop", so the keyboard pans with WASD only while nothing is selected; arrows always pan.
  const wasd = selected.size === 0;
  if (held.has('arrowleft') || (wasd && held.has('a'))) dx += speed;
  if (held.has('arrowright') || (wasd && held.has('d'))) dx -= speed;
  if (held.has('arrowup') || (wasd && held.has('w'))) dy += speed;
  if (held.has('arrowdown') || (wasd && held.has('s'))) dy -= speed;
  if (mouse.inside && !dragStart && !panStart && matchMedia('(pointer: fine)').matches) {
    const edge = 14;
    if (mouse.x < edge) dx += speed;
    if (mouse.x > window.innerWidth - edge) dx -= speed;
    if (mouse.y < edge) dy += speed;
    if (mouse.y > window.innerHeight - edge) dy -= speed;
  }
  if (dx || dy) panBy(dx, dy);
};

// --- Buttons and screens --------------------------------------------------------------------------

const togglePause = () => {
  paused = !paused;
  $('pause-btn').textContent = paused ? 'Resume' : 'Pause';
};

$('pause-btn').addEventListener('click', togglePause);
$('launch-btn').addEventListener('click', launch);
$('recall-btn').addEventListener('click', recall);
$('stop-btn').addEventListener('click', stop);
$('help-btn').addEventListener('click', () => {
  paused = true;
  $('pause-btn').textContent = 'Resume';
  const t = $('title');
  t.hidden = false;
  $('start-btn').textContent = 'Back to the battle';
  t.querySelector('details')?.setAttribute('open', '');
});

const startBattle = () => {
  unlockAudio();
  if (mode === 'playing') {
    // Returning from the help screen.
    $('title').hidden = true;
    paused = false;
    $('pause-btn').textContent = 'Pause';
    return;
  }
  battle = createBattle(Date.now() & 0x7fffffff);
  selected = new Set();
  pending.length = 0;
  paused = false;
  mode = 'playing';
  $('title').hidden = true;
  $('end').hidden = true;
  $('hud').hidden = false;
  view.target.set(-600, 0, 0);
  view.zoom = 1300;
  placeCamera(view);
  log('Jump drives spooling. Hold the line.');
  log('Select the Ardent (C) and launch fighters (L).');
};

$('start-btn').addEventListener('click', startBattle);
$('again-btn').addEventListener('click', () => {
  mode = 'over';
  startBattle();
});

const showEnd = () => {
  mode = 'over';
  endingSince = null;
  selected = new Set();
  $('hud').hidden = true;
  $('selection').hidden = true;
  $('end').hidden = false;
  $('end-title').textContent = battle.outcome === 'won' ? 'The convoy jumps' : 'The line breaks';
  $('end-reason').textContent = battle.reason;
  $('end-stats').textContent =
    `Hollow destroyed: ${battle.stats.kills} · Fighters lost: ${battle.stats.fightersLost} · Civilian ships lost: ${battle.stats.civiliansLost} · Time: ${Math.floor(battle.time)} s`;
};

// --- Main loop ----------------------------------------------------------------------------------

let last = performance.now();
let endingSince: number | null = null;
let demoAngle = 0;
const frame = (now: number) => {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (mode === 'title') {
    // The title screen plays a demo battle under the menu.
    demoAngle += dt * 0.05;
    view.target.set(-350 + Math.cos(demoAngle) * 300, 0, Math.sin(demoAngle) * 200);
    placeCamera(view);
    if (battle.outcome !== 'playing') battle = createBattle(2027);
  } else keyPan(dt);

  if (!paused && (mode !== 'over' || battle.outcome !== 'playing')) accumulator += dt;
  let steps = 0;
  while (accumulator >= TICK && steps < 8) {
    accumulator -= TICK;
    steps += 1;
    rememberPositions(world, battle);
    if (mode === 'title') for (const c of decideOrders(battle)) battle = command(battle, c);
    while (pending.length > 0) battle = command(battle, pending.shift()!);
    battle = step(battle);
    handleEvents(world, battle.events, fxRandom);
    if (mode === 'playing') {
      playEvents(battle.events);
      for (const e of battle.events) {
        if (e.type === 'message') log(e.text, /destroyed|lost|fuel/.test(e.text) ? 'bad' : 'info');
        if (e.type === 'wave')
          log(e.spire ? `Wave ${e.wave}: a spire is with them.` : `Wave ${e.wave} inbound.`, 'bad');
      }
    }
    for (const id of selected) if (!battle.units.some((u) => u.id === id)) selected.delete(id);
  }
  if (steps === 8) accumulator = 0;
  // Let the last explosions (or the jump flash) play before the ending screen.
  if (mode === 'playing' && battle.outcome !== 'playing') {
    endingSince ??= now;
    if (now - endingSince > (battle.outcome === 'won' ? 1500 : 2500)) showEnd();
  }
  render(world, battle, accumulator / TICK, dt, selected);
  if (mode === 'playing') updateHud();
  requestAnimationFrame(frame);
};
requestAnimationFrame(frame);

// A hook for automated browser checks; not used by the game itself.
(window as unknown as { ashen: unknown }).ashen = {
  battle: () => battle,
  mode: () => mode,
  selected: () => [...selected],
  // Fast-forward the battle (with the autopilot giving orders), for screenshots of a busy fight.
  advance: (seconds: number) => {
    const end = battle.time + seconds;
    while (battle.outcome === 'playing' && battle.time < end) {
      for (const c of decideOrders(battle)) battle = command(battle, c);
      rememberPositions(world, battle);
      battle = step(battle);
    }
  },
};
