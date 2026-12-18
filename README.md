# BUOY/LINE – Waterski Slalom

A 3D waterski **slalom** game by Poti Lake Club, built on the RAMP/LINE (waterski jump) engine:
same skier, boat, water, rope, spray, ragdoll falls and camera system – now on a slalom course.

**Play in the browser:** https://ratimelia-blip.github.io/Slalom-Game-3D/
**Android:** every push to `main` builds `BuoyLine.apk` – download it from **Releases**.

## Rules (unchanged from the 2D Waterski Slalom game)
- Pass between the two **entry-gate** buoys, go round all **6 red buoys on the outside**, come back through the **exit gate**.
- Course: IWWF geometry – buoys 11.5 m from the centre line, 41 m apart, gates 27 m before buoy 1 / after buoy 6 (259 m).
- Passes 1–4 at 58 km/h on 18.25 → 14.25 → 12 → 10.75 m rope, then **Superhuman**: +10 km/h a pass, and at **108 km/h: Endless** (no exit gate).
- Miss a gate or buoy (or fall) and the run is over – one **continue** per run (rewarded ad in the store version).
- Score: 100 × pass number per buoy, 200 × pass number per clean pass. 1 coin per buoy (main game) for cosmetic equipment.
- **Custom game** (own speed and rope) and **Practice** (any pass, retry, or watch the autopilot) are never ranked.

## Controls
- Hold **← / →** (A/D), drag on the screen, or (setting) hold the left/right half of the screen to swing out.
- **↑ / ↓** (drag up/down) keeps your fore/aft balance – needed on *Pro*.
- **C** or 🎥 changes the camera: Chase, Skier POV, Boat, Side, Drone, Judges tower, End course.

## Code
- `docs/js/sim.js` – physics and rules, no graphics (runs in Node for tests).
- `docs/js/game.js` – 3D world, cameras, HUD, menus.
- `docs/lib/` – three.js 0.160 (bundled, so the APK works offline).
- `app/` – Android wrapper (WebView + WebViewAssetLoader). The workflow copies `docs/` into the app.
- `npm test` – rule checks and "every pass can be skied clean" tests.
