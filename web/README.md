# Parallax Web App

This directory contains Parallax’s React + Vite client:

- **Built-in VCT Aggregates:** Multi-match **MIBR** opponent scouting (`55` matches across `10` maps, `345` sniper rounds) and **Cloud9** self-scouting (`45` matches across `10` maps, `188` sniper rounds) with `All Maps` rollups and 95% Wilson CI confidence badges.
- **Interactive Isometric Sandbox:** Synthetic **Team Vesper** opponent replay (`Pearl` and `Ascent`) and a **2-Match Synthetic Self-Scout Demo** with round-by-round sightlines, wall clipping, counter-utility placement, and post-shot escape paths.
- **Local GRID JSON Import:** Client-side single-match or multi-match series import (`<= 25 MB` per file) with zero backend uploads.

For the full judge quick-start, data and licensing notes, and Python parser instructions, see the [root README](../README.md).

## Run & Verify Locally

```bash
npm install
npm run dev
```

Verification scripts from `web/`:

```bash
npm test
npm run lint
npm run build
npm run check:license
```

Raw GRID event feeds and match fixtures are not bundled; use only data you are authorized to process locally.
