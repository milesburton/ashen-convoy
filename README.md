# Ashen Convoy

An isometric real-time strategy game in the browser. In lunar orbit, five civilian ships wait
for their jump drives to spool. You command the battered carrier **Ardent** and her escorts, and
you have to hold off waves of the Hollow for five minutes.

**Play:** https://milesburton.com/ashen-convoy/

This is original work. The setting, ships, names and art are its own: it is a gritty military
fleet battle in a familiar genre, not a copy of any film, series or game.

## How to win

- The jump drives need **5 minutes** to spool.
- Keep the **Ardent** alive and at least **3 of the 5** civilian ships intact until then.
- The Hollow arrive in waves from the right, later from the top and bottom too. The fourth wave
  brings a **spire**, a capital ship that launches raiders while it lives.

## Your fleet

| Ship                       | Role                                                                                                                                                                   |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ardent (carrier)           | Launches and recovers 12 Swift fighters. Holds the fleet's fuel and munitions stores, and resupplies escorts within reach.                                             |
| Vigil (destroyer)          | Heavy cannon. Outranges the spire's main guns, so keep her at the edge of its reach.                                                                                   |
| Kestrel, Merlin (frigates) | Flak screens: deadly to small craft, useless against ships.                                                                                                            |
| Swift fighters             | Fast and well armed, but they burn fuel and ammunition and must land to refill. Damaged fighters head home to repair. Six spares replace losses, one every 30 seconds. |

The fuel and munitions stores are finite. Fighters that stay out too long, or escorts that fire
at everything, run the fleet dry.

## Controls

| Input                                  | Action                                                              |
| -------------------------------------- | ------------------------------------------------------------------- |
| Left click / drag                      | Select (Shift adds)                                                 |
| Right click                            | Move, or attack an enemy under the cursor                           |
| L / R / S                              | Launch fighters / recall fighters / stop                            |
| C / E / F                              | Select the carrier / the escorts / airborne fighters                |
| WASD, arrows, screen edge, middle drag | Pan (WASD only while nothing is selected)                           |
| Wheel                                  | Zoom                                                                |
| Space                                  | Pause                                                               |
| Touch                                  | Tap to select, tap the field to order, two fingers to pan and pinch |

## Art and licences

| Asset                       | Source                                                                                       | Licence               |
| --------------------------- | -------------------------------------------------------------------------------------------- | --------------------- |
| Star map                    | NASA Scientific Visualization Studio, [Deep Star Maps 2020](https://svs.gsfc.nasa.gov/4851/) | Public domain (NASA)  |
| Moon                        | NASA SVS, [CGI Moon Kit](https://svs.gsfc.nasa.gov/4720/) (LRO colour map)                   | Public domain (NASA)  |
| Hull textures               | [Poly Haven](https://polyhaven.com/): Metal Plate, Rusty Painted Metal, Rust Coarse 01       | CC0                   |
| Ship models, effects, sound | Made in code for this game                                                                   | MIT (this repository) |

NASA does not endorse this game. The textures were resized and re-encoded for the web; the fleet
plating was desaturated.

## Development

```bash
npm install
npm run dev          # local server
npm test             # unit tests for the simulation
npm run test:e2e     # browser tests (builds, serves, plays)
npm run simulate     # headless balance check: autopilot vs a fleet that does nothing
npm run build
```

### How it fits together

- `src/core/` is the game: a pure, deterministic simulation stepped 30 times a second. Every
  random choice goes through a seeded generator, so a seed and a list of commands replay a battle
  exactly. All tuning numbers live in `src/core/rules.ts`.
- `src/core/autopilot.ts` is a plain, competent commander. It plays the title-screen demo, and
  the tests use it to prove the standard battle can be won; a fleet that does nothing must lose.
- `src/render/` draws the battle with three.js: an isometric orthographic camera, PBR hulls,
  tracers, flak, explosions, and the star map and Moon pinned behind the battle.
- `src/main.ts` handles input, the HUD and the fixed-step loop.

CI runs formatting, lint, types, Markdown lint, unit tests with coverage, the build, the browser
tests and a secret scan, then deploys `main` to GitHub Pages.
