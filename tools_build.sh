#!/bin/sh
# Rebuild docs/js/game.js from the parts in build/ (renderer base, world, game).
set -e
cd "$(dirname "$0")"
python3 - <<'PY'
hdr = """// BUOY/LINE – Waterski Slalom · 3D renderer + game. Built on the RAMP/LINE engine.
// Generated from build/render_base.js + build/world.js + build/game.js by tools/build.sh
import * as THREE from '../lib/three.module.js';
import { Sky } from '../lib/Sky.js';
import { RULES, CRASHES, DIFFICULTY, SlalomSim, makeAutopilot, mainLevel, customLevel, buoySide, clamp, lerp, D2R } from './sim.js';
"""
out = hdr + open('build/render_base.js').read() + '\n' + open('build/world.js').read() + '\n' + open('build/game.js').read()
open('docs/js/game.js', 'w').write(out)
PY
node --check docs/js/game.js
echo built
