# Talma Freestyle

A 3D newschool freeskiing game for desktop browsers, built with Three.js, TypeScript and Vite.
The first map is **Talma Glacier**: a glacier valley with a full slopestyle line.

## Play

```bash
npm install
npm run dev      # open the printed localhost URL
npm run build    # production build into dist/
```

### Controls

| Key | Action |
| --- | --- |
| A / D | Carve left / right |
| W | Tuck (more speed) |
| S | Brake / skid |
| Shift | Skate push on flats |
| Space | Jump / pop (time it at the lip), hop off rails |
| ← / → | Spin in the air, balance on rails |
| ↓ / ↑ | Backflip / frontflip |
| U I O / J K L / M , . | Grabs: Japan, Nose, Mute / Indy, Safety, Truckdriver / Critical, Tail, Blunt (top row = front of skis, bottom row = tails) |
| R | Restart run |
| H | Show / hide controls |
| Esc | Main menu |

Land with your skis pointing forward or backward (switch) and level. Tricks chained
within ~1.5 s of landing build a combo multiplier. Crashing or bailing a rail loses the combo.

## Parkour mode: Old Town Rooftops

A small rooftop route at sunset. Every edge is open, so a missed jump or a careless step means
slipping off the roof (you respawn at the last checkpoint).

| Key | Action |
| --- | --- |
| W A S D | Run (relative to the camera) |
| Mouse / arrow keys | Look (click the game to lock the mouse) |
| Shift | Sprint |
| Space | Jump, wall jump, climb up from a ledge |
| C | Slide; hold when landing from high up to roll; drop from a ledge |
| F | Flip (in the air, right after takeoff) |
| Q | Back to last checkpoint |
| R | Restart run |

Moves: speed/kong vaults (run at low obstacles), slides, wall runs (jump alongside a wall),
wall climbs (jump into a wall), ledge grabs and climb-ups, wall jumps, rolls, flips, gap jumps and
precision landings. Chaining moves without stopping builds a flow multiplier. Tokens are hidden along the route.

Map layout is data in `src/environments/rooftops/RooftopMap.ts` (every solid is a box).

## The ski course

Start gate → rail garden (flat box, flat rail, wide box, long rail, angled box) →
kicker line (small and medium) → step-down → lower rails (down rail, rainbow box, side rail) →
**Big Air** → finish. Natural side hits sit along the edges.

Layout is plain data in `src/environments/talma/course.ts`, so jumps and rails are easy to move or add.

## Architecture

```
src/
  core/                 Engine (renderer + fixed 120 Hz loop), Input (action bindings),
                        GameMode interface, GameModeManager
  shared/               Systems reused by every mode
    movement/           MovementController interface
    camera/             ChaseCamera (follows any MovementController)
    scoring/            ComboScorer (mode-agnostic combos and multipliers)
    ui/                 Hud (score, live trick, combo, meter, menus, results)
    audio/              Procedural wind / carve / grind / landing sounds
    effects/            Snowfall and particle bursts
    render/             Atmosphere (sky, sun, shadows, fog, environment light)
    world/              Environment interface, noise helpers
  environments/talma/   Talma Glacier terrain, park features and decorations
  environments/rooftops/ Old Town Rooftops map (box solids, facades, skyline)
  modes/parkour/        ParkourMode, ParkourController (box-collision freerunning),
                        RunnerModel (procedural run cycle), ParkourWorld contract
  shared/animation/     Springs and two-bone IK shared by both characters
  modes/skiing/         SkiingMode, SkiingController (physics), SkiTrickSystem
                        (trick names and points), SkierModel, SkiTerrain contract
```

Key rules that keep Parkour Mode easy to add later:

- **Skiing physics live only in `SkiingController`.** It implements the shared
  `MovementController` interface; the camera and HUD only see that interface.
- **Each mode is a `GameMode`** registered with the `GameModeManager`. A future
  `modes/parkour/` folder adds `ParkourMode`, `ParkourController` and its own trick rules,
  and registers itself in `main.ts` (the menu already lists Parkour as "coming later").
- **Input is action-based.** Modes supply their own bindings, so controls can be
  rebound or swapped per mode.
- **Scoring is generic.** `ComboScorer` knows nothing about skiing; each mode decides
  what a trick is and how many points it is worth.
- **Environments are pluggable.** Any world implementing `SkiTerrain` can be skied;
  a parkour city would implement its own contract on top of `Environment`.

## Tuning

Physics constants are in `SKI_TUNING` (`src/modes/skiing/SkiingController.ts`). Jump sizes
were tuned so that typical approach speeds (50–70 km/h) land in the sweet spot of each landing.
