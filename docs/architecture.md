# Sentinel architecture

## Runtime pieces

```
 browser (static build, works offline)
 ├─ main thread
 │   ├─ UI overlay (Preact + signals)          src/ui/
 │   ├─ render engine (three.js + postprocessing) src/render/engine.ts
 │   │    ├─ planet view   (globe, real global layers)          src/scales/planet/
 │   │    ├─ earth-local view (region terrain, village, agents)  src/scales/local/
 │   │    └─ body view     (CNS cutaway, within-host)            src/scales/body/
 │   └─ zoom spine (z = 0..4 drives every camera)                src/render/spine.ts
 ├─ web worker: simulation core (runs and forks seasons)         src/sim/worker.ts
 └─ data bundle (public/data, verified by sha256 at boot)
 local server (optional): audience phone view, LLM proxy         server/
```

## Render contract (every view implements `View` from src/render/engine.ts)

- A view owns one `THREE.Scene` and one `THREE.PerspectiveCamera` with `fov = FOV` from spine.ts.
- `weight(z)` returns its blend weight: use `planetWeight`, `localWeight`, `bodyWeight` from spine.ts.
- `update(f)` positions the camera for `f.z` using `altitude(z)`, `pitchDeg(z)`, `headingDeg(z)` and
  `targetBlend(z)` from spine.ts, sets near and far planes from the altitude (near about altitude / 200,
  far generous), and animates content for `f.time` (seconds, wall clock) and `f.day` (fractional
  simulation day).
- The engine renders each visible view into a half-float HDR target and does tone mapping (AgX), bloom,
  vignette, grain, SMAA and depth of field afterwards. Views must output linear HDR colour and must not
  tone map or convert colour space themselves (materials: `toneMapped` has no effect; just write linear
  colour). Emissive values above 1 bloom.
- `focus()` (optional) returns world-space focus distance and range for depth of field.
- Handoffs: the planet camera at altitude `h` over (lon, lat) must see the same ground as the earth-local
  camera at the same `h` over the same point. Both use `anchors` from spine.ts and the same heading and pitch.

## Zoom spine

| z | scale | camera altitude | tier |
|---|---|---|---|
| 0 | Planet | 21,500 km | Data-driven |
| 1 | Region | 145 km | Simulated |
| 2 | Village | 2.4 km | Simulated |
| 3 | Individual | 4 m | Simulated |
| 4 | Body | 0.55 m (inside the body view) | Illustrative |

Planet fades out between z = 0.80 and 0.93; the body view fades in between z = 3.62 and 3.86.
Region, village and individual share one scene in local metres (x east, y up, z south, origin at the
region centre), so the camera flies continuously from 145 km to 4 m without any cut.

## Simulation

See docs/model-spec.md. The worker holds the world, parameters and weather; the main thread asks it to
run a scenario and receives typed arrays (transferred, not copied). Forks reuse the same seed, and draws
are keyed by (seed, cell, day, channel), so two futures differ only because of the intervention.
