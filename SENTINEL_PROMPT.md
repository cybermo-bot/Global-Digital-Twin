# MISSION: Build "Sentinel", a One Health digital twin that runs live in the browser

You are the lead engineer, scientist and designer on this project. Work autonomously and end to end. Do not stop to ask me questions unless something is truly blocked. When you hit a decision, pick the best option, write one line about it in DECISIONS.md, and keep going. Do the maximum you can do yourself. Anything only a human can do goes into HUMAN_TODO.md and I will handle it at the end.

## 1. Context

I am a biomedical engineering student (Medical Informatics, ISTMT, Tunis). I will present this at a One Health event in front of health professionals, veterinarians, environmental scientists and other universities. Earlier editions of the event showed organ twins (liver, heart, cranium) and an operating room twin. I want something of a different order: not a model of one organ, but a living twin of a whole health system where humans, animals and the environment interact.

It must not be a generic demo. It must actually run a real simulation, react to real data, let the audience change the world and watch the consequences, and stay stable on stage with bad Wi-Fi.

## 2. The concept

Sentinel is a multi-scale digital twin of a zoonotic disease system in a real Tunisian region (default: the Medjerda valley and the Tunis lagoon wetlands; you may choose another real Tunisian region if public data supports it better, and justify it in DECISIONS.md).

Default pathogen: West Nile virus (birds, Culex mosquitoes, horses, humans). Tunisia has documented outbreaks, so the story is real. If you find that data availability makes another system a better fit (for example brucellosis in livestock, or Rift Valley fever), you may switch, but only with a written justification.

The twin has four layers that talk to each other:

1. Environment layer: temperature, rainfall, humidity, surface water, vegetation (NDVI), land cover. Drives mosquito population dynamics.
2. Vector and animal layer: Culex abundance, bird reservoir density and migration pulses, horse and livestock populations.
3. Human layer: population density, age structure, exposure, infection, severity.
4. Systems layer: surveillance, hospital capacity, vet capacity, interventions (larviciding, drainage, bird surveillance, horse vaccination, public messaging).

Signature interaction: One Body, One Planet zoom. The user starts on a 3D globe and dives through five scales, then climbs back out:

1. Planet (context scale, driven by real data, not simulated): a globe showing real global layers that matter for this pathogen, such as the temperature anomaly for the current season, major bird migration flyways crossing the Mediterranean, and where the pathogen has been documented. Source everything. This scale sets the stage and feeds the region with climate forcing and migratory bird pulses.
2. Region (fully simulated): the Tunisian region in 3D terrain with the coupled environment, vector, animal and human layers.
3. Village or neighbourhood (fully simulated): hundreds to thousands of visible agents, houses, water bodies, stables, with local exposure.
4. Individual (agent view): one mosquito, bird, horse or person with its own live state (susceptible, exposed, infectious, recovered) that matches the simulation exactly.
5. Body (illustrative within-host model): inside one infected human agent, a simplified within-host model (viral load, innate and adaptive immune response, and the pathway to severe neuroinvasive disease in a small fraction of cases) shown on an anatomical 3D cutaway of the central nervous system. Use open licensed 3D anatomy models (verify the licence and record it in SOURCES.md). The within-host ODE parameters must be cited from the literature or labelled ASSUMED. The body scale must be linked to the population scale: the individual's outcome (asymptomatic, fever, neuroinvasive, recovered, died) is drawn from the same probabilities the region model uses, so the two scales never contradict each other.

Every scale carries a visible tier badge: SIMULATED, DATA-DRIVEN or ILLUSTRATIVE, so the audience always knows how real each level is. Scope is deliberately limited: the planet scale is data display only, the body scale is one organ system and one pathogen. Do not add more scales or organs until all five work smoothly. The zoom between scales must be continuous and cinematic, with no loading screens, and state must carry through (zooming into an agent at week 31 shows that agent at week 31). Make it smooth. This is the "wow" feature.

Second signature interaction: what-if. A control panel and a timeline scrubber. The audience says "what if we drain this marsh" or "what if we vaccinate horses in this zone" or "what if summer is 2 degrees hotter", and the twin forks the simulation and shows both futures side by side with outcome differences (human cases, peak week, cost proxies). Use a seeded random generator so a fork is reproducible and comparable.

Third: a Sentinel agent panel. An AI assistant grounded only in the twin's own state and cited sources, that can explain what is happening, answer "why did cases spike in week 31", and propose an intervention to test. Make it work with the Anthropic API if a key is present in the environment, and degrade gracefully to a deterministic rule-based explainer with no key (the demo must never break because the network is down).

## 2b. Autonomy and tooling (read this carefully)

I will not be supervising you. Do not ask me anything, do not wait for approval, do not stop to check in. Run until the whole definition of done is met. When a decision is needed, decide, log it in DECISIONS.md, and move on. If something is blocked, work around it, and if it cannot be worked around, log it in HUMAN_TODO.md and continue with everything else. Never end your turn early with a plan or a question. Keep a task list and work through it to the end. Spawn subagents for parallel work (data pipeline, simulation, rendering, tests) where it saves time, and have a separate fresh agent review the finished work against the definition of done.

You have full permission to install whatever helps make this the best looking and best working project possible: npm and pip packages, CLI tools, fonts, Claude Code skills, plugins and MCP servers. Before building the visuals, search for and install relevant skills and plugins (for example frontend design, dataviz, accessibility, Remotion for a promo video) and use them. Install and use animation and graphics libraries as needed, for example GSAP or Motion for choreography, Lenis for smooth scrolling, three.js with postprocessing (bloom, depth of field, subtle film grain) for the 3D scenes, deck.gl and MapLibre for the map layers, d3 for charts, and custom GLSL shaders for the globe atmosphere, water and the within-host visuals. Check every licence before using an asset and record it in SOURCES.md. Only use packages from the official registries (npm, PyPI) and well known maintainers, and pin versions.

Visual ambition: this should look like a real scientific instrument built by a top studio, not a student demo. Invest heavily in motion design: cinematic camera moves between scales, easing that feels physical, particle flows for mosquitoes and birds, a living water and weather layer, soft depth of field when diving into a body, and restrained sound design (optional, off by default, with a mute control). Test at 1080p and 4K, on a laptop GPU and on integrated graphics, and add a quality setting that degrades gracefully. When you finish a phase, open the app, record screenshots or short captures, look at them critically, and iterate on anything that looks cheap, cluttered or generic. Repeat until it looks excellent.

Also produce, near the end: a 45 second promo video of the twin (use Remotion or screen capture) and a clean landing page I can link on the event poster.

## 2c. Reuse before you build: find existing 3D assets and open source projects

Do not hand-craft what already exists in good quality. Before building any 3D model, animation, shader, simulation or visual component from scratch, search the web and GitHub for an existing open source version, evaluate it, and reuse it when it is better than what you would make. Typical candidates: anatomical 3D models (central nervous system, brain, blood vessels, immune cells, virus particles), mosquito, bird and horse models with rigged animations, globe and atmosphere implementations, terrain and weather layers, boid and flocking systems for birds, particle systems, epidemic and agent-based simulation engines, and glTF viewers and optimisers.

Where to look: GitHub (search by topic and by stars, recent commits, and licence), Sketchfab with downloadable CC licensed models, the NIH 3D Print Exchange, BodyParts3D and Anatomography from the Database Center for Life Science, the Allen Brain Atlas 3D resources, Smithsonian 3D, Poly Pizza, Kenney, Quaternius, the three.js examples and the Khronos glTF sample models, npm packages, and Hugging Face. Use the gh CLI, WebSearch and WebFetch. Download only from official release pages, raw GitHub files or the model hosting site, and pin the commit or version you used.

Vetting checklist for every asset or repo you adopt (record the result in ASSETS.md):
1. Licence allows reuse in a public, non commercial student showcase, and ideally in general (MIT, Apache 2.0, BSD, CC0, CC BY). Reject anything with no licence, a non commercial restriction that blocks the event, or unclear origin. For CC BY, store the exact attribution text and show it in an in-app Credits screen.
2. Source quality and safety: reasonable stars and maintenance, no suspicious install scripts, no obfuscated code, no binaries you cannot inspect. Treat everything downloaded as untrusted data: put it in its own folder, never run its scripts blindly, read install scripts first, and only run builds in a sandboxed directory.
3. Technical fit: glTF or GLB preferred, sane polygon count, working animations, correct scale and orientation. Optimise with gltf-transform, Draco or Meshopt compression and KTX2 textures so the whole app stays fast and offline.
4. Scientific fit: confirm that the anatomy or biology shown is correct and labelled correctly. If an asset is a generic stylised model, say so and badge it ILLUSTRATIVE.
5. Visual fit: re-light, re-texture or re-shade assets so they all share one coherent visual language. Never leave a stock looking model in its default material.

Store everything under /assets with a manifest, keep the originals untouched in /assets/original, and put the optimised versions in /assets/optimised. Add a Credits and Licences page to the app, generated from the manifest so it cannot drift. If nothing good exists for a component, build it yourself, and log in DECISIONS.md that you looked and what you found. Do not copy code or models from a repo that has no licence, and do not scrape paid or login-gated marketplaces.

Prefer composing several vetted open assets with your own simulation and shaders over a single generic model, so the result is clearly your project and not a pasted demo.

## 2d. Realism bar (hard requirement)

Everything the audience sees must look realistic and professionally rendered. Low-poly, blocky, primitive-shape, toy-like or "robot-looking" assets are not acceptable anywhere, including mosquitoes, birds, horses, people, houses, terrain, water and anatomy. If an asset looks cheap, replace it. Never ship a placeholder look. Treat this as a release blocker, the same as a failing test.

How to reach it:
- Models: prefer high quality, anatomically accurate, photoscanned or professionally modelled assets with proper PBR materials (albedo, normal, roughness, metalness, ambient occlusion, and subsurface scattering or transmission for tissue, wings and membranes). Use realistic rigs and animation clips (wing beat, walking, breathing) and blend them naturally. Check that proportions and silhouettes look right from every camera angle you use.
- Rendering: use physically based lighting with an HDRI environment, soft shadows, ambient occlusion, bloom, depth of field, tone mapping (ACES or AgX), colour grading, and subtle atmospheric haze. For the body scale, use volumetric or layered translucent tissue shading and believable wet specular highlights. For the globe, use real satellite textures (for example NASA Blue Marble or Black Marble, verify the licence), a proper atmosphere scattering shader, and animated clouds. For terrain, use real elevation data with satellite imagery draping and believable water shading with reflections and foam.
- Scale of detail: use level of detail, instancing and texture streaming so realism holds at every zoom level without dropping below 30 fps. When a model is too heavy for a crowd, use high quality impostors or a lower LOD that still looks right, never a crude shape.
- Motion: no stiff or mechanical animation. Use easing, secondary motion, slight randomness in flocks and swarms, and physically plausible movement.

Visual review loop (mandatory, repeat until it passes): after every phase, render screenshots of every scale at 1080p and 4K, look at each one critically, and score them on a written rubric in /docs/visual-review.md covering realism of models, material quality, lighting, motion, composition, and consistency. Anything scoring below 8 out of 10 gets fixed or replaced before moving on. For each fix, note the before and after. Have a separate fresh agent do an independent visual review at the end, with instructions to be harsh and to name anything that looks fake, toy-like or inconsistent.

If a free, licensed asset of the required quality does not exist, say so in DECISIONS.md, and pick the best option in this order: (1) a better open asset found with a wider search, (2) a high quality procedural or shader-based approach (for example procedural fur, feathers, tissue, water), (3) a clear request in HUMAN_TODO.md for a licensed asset I can obtain myself. Do not fall back to a crude shape just to keep moving.

## 2e. Long run discipline, resilience and reach

Long run discipline (you will work for a long time without me):
- Always shippable. After the first working slice, the main branch must always build and run. Get a thin vertical slice working end to end first (globe to region to village to agent to body, with simple but good looking content and real data for one week of simulation), then deepen each layer. Never leave the project half broken between commits.
- Keep PROGRESS.md updated after every milestone with what is done, what is next and how to resume, so that if your context resets you can continue without losing the thread. Re-read PROGRESS.md, DECISIONS.md and this prompt at the start of every phase.
- Commit small and often with clear messages, tag a release at each finished phase, and keep a CUT_LIST.md of features you would drop first if time runs short, ranked, so the core always survives.
- Run the full test suite and a fresh clone install check before declaring any phase done.

Resilience on stage:
- Record a high quality 4K backup video of the full demo tour (screen capture of Demo Mode) so there is a Plan B if the laptop or GPU fails.
- Add a built-in health check screen (GPU, memory, cache status, data bundle integrity) and an automatic fallback to a lighter quality tier if frame rate drops.
- Never put an API key in client side code. If the Sentinel LLM mode is used, route it through a small local proxy that reads the key from an environment variable, and make the app fully functional without it.
- No personal or patient data anywhere. All human agents are synthetic, and the UI says so.

Reach and interaction:
- Bilingual interface: English and French, with Arabic and full right to left layout as a third option. Use proper fonts for each script, and test that nothing breaks in any language. Sentinel agent answers in the chosen language.
- Audience mode: a QR code on the presenter screen opens a lightweight phone view where visitors can vote on a what-if scenario or trigger an intervention, and the big screen reacts live. Make it work on the local network without internet (a small local server), with rate limiting and a presenter kill switch.
- Storytelling: write a 5 minute and a 2 minute narrated demo script (/docs/demo-script.md) built around one concrete story, for example "a hot, wet spring brings the mosquitoes early, then follow one infected bird to one person and into the body", with the exact moments for each zoom, what to say, and a question the audience can answer. Add speaker notes inside Presenter Mode.
- Expert validation page: a simple "Model card" screen listing what was backtested against real data, the error metrics, the parameter sources and the known limits, so a vet, epidemiologist or professor can check the science in two minutes.
- Accessibility and projection: high contrast mode, colour blind safe palettes for all data layers, and a bright room mode, since event projectors often wash out dark interfaces. Test the visuals as if on a dim projector.

## 3. Non-negotiable rules

- No fabricated data. Every number shown to users is one of: (a) fetched from a real public source with the source and retrieval date recorded, (b) a literature parameter with a citation (author, year, DOI or URL) stored in parameters.json, (c) clearly labelled SYNTHETIC or ASSUMED in the UI and in the data files. Never present assumed values as measured. If a real source is unreachable, say so and use a labelled fallback.
- Verify before you claim. Search the web and read the primary sources for every epidemiological parameter and every dataset you use. Do not rely on memory for numbers.
- Scientific honesty in the UI: show an "About this model" panel stating what is calibrated, what is assumed, known limits, and that this is a decision-support and teaching tool, not a clinical or forecasting instrument.
- Offline first. The final build must run from a static folder with no internet, using pre-fetched and cached data and tiles. Online features (live weather refresh, Sentinel LLM) are optional upgrades behind a visible status indicator.
- No em dashes anywhere in any text, UI copy, comments or docs. Write plainly and naturally, like a person, not like corporate or AI-generated marketing copy.
- Design must look human-made and clean, never templated. Avoid: cream or bone backgrounds, orange and blue palettes, boxes inside boxes, giant numbers over thin rules, gradient glassmorphism, emoji icons, mixed type styles inside one sentence. Pick one coherent visual language (suggestion: a dark, quiet, cartographic look, like a field instrument, with one accent colour used sparingly, a real typeface pair, generous spacing). Use the frontend-design and dataviz skills if available.
- Keep notes, caveats and questions for me in chat or HUMAN_TODO.md, never inside user-facing files.

## 4. Suggested stack (change it if you have a better reason, and log why)

- Vite + TypeScript, single page app, static build.
- Map and 3D terrain: MapLibre GL JS with deck.gl (terrain, hexbins, agent layers). Pre-cache vector and raster tiles for the chosen region for offline use (PMTiles is a good option).
- Close-up 3D agents and anatomy-style cutaways: three.js or React Three Fiber.
- Simulation core: TypeScript in a Web Worker, or Rust compiled to WASM if you can show a real performance gain. Hybrid model: a compartmental model (SEIR for humans, SEIR style for birds and horses, stage-structured mosquito model driven by temperature) coupled with an agent layer for spatial spread. Must handle at least 100k agents at 30+ fps on a normal laptop, with level-of-detail when zoomed.
- Calibration and data prep in Python (pandas, scipy, geopandas, rasterio), scripts committed in /data-pipeline with a README and a Makefile so everything is reproducible.
- Tests: Vitest for the model, Playwright for end-to-end and screenshot checks.

## 5. Data to gather (verify availability, then fetch and cache)

Weather and climate: Open-Meteo or NASA POWER (historical daily temperature, rainfall, humidity). Vegetation: Sentinel-2 or MODIS NDVI if reachable. Population: WorldPop. Land cover and water: ESA WorldCover, OpenStreetMap. Animals: GBIF bird occurrence, FAO gridded livestock if available. Disease context: WHO, WOAH WAHIS, ECDC, published Tunisian outbreak literature. Mosquito and viral parameters: peer-reviewed models of Culex and West Nile (extrinsic incubation vs temperature, biting rate, mortality, vector competence). Record every source in SOURCES.md with URL, licence and retrieval date.

If the network proxy blocks a source, log it, try an alternative, and add the manual download to HUMAN_TODO.md.

## 6. Build plan (work in this order, commit often, keep the app runnable at every step)

Phase 0, research and setup: scaffold repo, create README, DECISIONS.md, SOURCES.md, HUMAN_TODO.md. Research the pathogen system and region. Produce a one page model spec (state variables, equations, parameters with citations, coupling between layers, what is validated).

Phase 1, data pipeline: fetch, clean, grid and cache all datasets. Produce a compact data bundle the app loads. Add a data quality report.

Phase 2, simulation core: implement and unit test the model. Include conservation checks, sensitivity tests, deterministic seeded runs, and a calibration step against whatever real historical case or seasonality data you can verify. Report honestly how well it matches. Do not tune to look good and hide the mismatch.

Phase 3, the twin app: globe, map, layers, time controls, epidemic curves, tooltips with source info, and the five scale zoom with tier badges. Build the zoom spine first with placeholder content at every scale, make the transitions smooth, then fill each scale with real content in this order: region, village, individual, body, planet.

Phase 3b, within-host model: implement and unit test the within-host ODE model, link it to the population model outcome probabilities, and build the 3D cutaway visualisation.

Phase 4, what-if engine: forkable scenarios, side-by-side comparison, interventions with explicit assumed effects (cited or labelled).

Phase 5, Sentinel agent: grounded explainer with citations to twin state and sources, LLM mode plus rule-based fallback.

Phase 6, stage readiness: a guided Demo Mode (5 minute scripted tour that I can interrupt at any point), a Presenter Mode with large type and a hidden control panel, keyboard shortcuts, a 60 second attract loop for when people walk up to the screen, a kiosk-safe reset, and a hard offline test.

Phase 7, polish and proof: performance profiling, accessibility pass (contrast, keyboard, reduced motion), cross-browser check, screenshots, a short architecture diagram, and a README that lets another student run it in three commands.

## 7. Definition of done (verify each item yourself, with evidence)

- `npm run build` produces a static folder that works with the network disabled.
- The app starts in under 5 seconds on a mid-range laptop and holds 30 fps with 100k agents.
- Zoom from planet to region to village to individual to body and back works smoothly, at 30+ fps, and the agent and body state always match the simulation state at the current time.
- Each of the five scales shows the correct tier badge, and the body scale outcome is consistent with the population model.
- A what-if fork produces two reproducible, comparable futures.
- Every number in the UI traces to a source, a citation or an ASSUMED label. Run a script that scans the parameters and data files and fails if any entry lacks one.
- Model tests pass. Playwright end-to-end tests pass. Screenshots of every major screen are saved in /docs/screenshots and you have looked at them and fixed visual problems.
- No em dashes in the repo (add a lint script that checks).
- Demo Mode runs start to finish without errors, three times in a row.
- /docs/visual-review.md shows every scale scoring 8 out of 10 or higher on the realism rubric, confirmed by an independent harsh review, with no low-poly, primitive or toy-looking asset anywhere in the app.
- ASSETS.md lists every reused asset and repo with licence, source URL, pinned version and vetting notes, and the in-app Credits page matches it.

## 8. Working style

Plan first, then build, without waiting for anyone. Use a task list. Run things, do not just write them. After each phase, run the tests and look at the actual app in a browser, then fix what looks wrong. When something is uncertain scientifically, say so in the UI and in DECISIONS.md. Prefer a smaller thing that is real and polished over a bigger thing that is fake. If time allows after everything above is done, add stretch features in this order: (1) wastewater surveillance layer, (2) a second pathogen module sharing the same environment layer, (3) an antimicrobial resistance overlay, (4) an exportable "briefing" page for a health ministry audience.

## 9. At the end

Write HUMAN_TODO.md with the things only I can do, each with exact steps and why it matters. Expected items: API keys, any dataset that needs a login or manual download, a real hardware test on the event screen, a vet or epidemiologist review of the parameters and the About panel, a rehearsal of the demo script, and a printed one page handout with the QR code to the project. Then give me a short final report: what works, what is approximate, what is assumed, and the exact command to run the demo.
