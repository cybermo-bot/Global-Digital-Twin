# Sentinel asset search log

Status: in progress (written incrementally; the source of truth for adopted assets is `assets/manifest.json`, rendered to `ASSETS.md` by `assets/tools/gen_assets_md.py`).

Search date: 2026-11-21. Tools: GitHub REST API (unauthenticated), Sketchfab public search API (no login, no downloads), Smithsonian 3D API (3d-api.si.edu), RCSB PDB search and data APIs, Poly Haven API, web search.

## env.hdri

- Searched: Poly Haven API (`/assets?t=hdris`, 998 HDRIs), filtered to pure-sky and studio categories, viewed thumbnails.
- Adopted: `qwantani_afternoon_puresky` (clear afternoon), `qwantani_sunset_puresky` (warm sunset), `studio_small_03` (dark studio for the body scene). All CC0, 2k and 4k .hdr, md5 verified against the Poly Haven API.
- Rejected: other pure skies (kloofendal, pizzo pernice, belfast sunset, citrus orchard) because the Qwantani pair shares a horizon and can be cross-faded; `studio_small_09` (white cyclorama, too bright).

## creature.human

- Searched: Microsoft Rocketbox (github.com/microsoft/Microsoft-Rocketbox, MIT, commit 0943055db6ec570bcef9f2c8b41c9e5467c808f9). The repo is about 4 GB, so only the needed files were fetched by raw URL at the pinned commit. Viewed all 45 adult/child preview renders.
- Picked 8 avatars that are plausible for rural and peri-urban northern Tunisia, no uniforms: Female_Adult_06 (headscarf, long tunic), Female_Adult_14 (cardigan, jeans), Female_Child_02 (teen girl, headscarf, tunic), Male_Adult_03 (older man, grey hair), Male_Adult_15 (white jebba-like robe and cap), Male_Adult_20 (young man, hoodie), Wood_Male_01 (farm worker, cap, denim shirt), Male_Child_01 (boy).
- Not picked: all Professions avatars except Wood_Male_01 (uniforms: police, military, medical, fire, pilot, business suits); Male_Adult_19 and 21 (Gulf thobe and keffiyeh, not Tunisian dress); Female_Adult_10 and 16 (abaya with niqab, burqa: not typical in Tunisia); party outfits.
- Animations: Rocketbox ships 417 animations as 3ds Max biped FBX. Fetched m/f idle_neutral_01, idle_breathe_01, walk_neutral_01, walk_slow_01 (the `motextr_xy` set is motion-extracted, so walks are in place).

## creature.horse, creature.bird (first pass)

- Rocketbox also ships rigged animals (MIT): Horse_Brown_01, Horse_LightBrown_01, Bird_Sparrow_01 (plus chickens, ducks, geese, donkey, camel, goats, sheep, cows, dogs). These are rigged but have no animation clips and are low in polygons (horse 3,272 triangles, sparrow 1,242 triangles) with 2k (horse) and 1k (sparrow) colour, bump and specular maps. Being evaluated with renders.
- Smithsonian 3D (CC0) has no sparrow, songbird, corvid, horse or mosquito. The only whole bird is "Cher Ami" (a taxidermied homing pigeon, NMAH), CC0, 150k triangles, 4k textures.
- Sketchfab (CC BY, login needed to download, so listed as human tasks): see the humanTodo list in the manifest.

## anatomy.cns, anatomy.body (first pass)

- Z-Anatomy (CC BY-SA 4.0, derived from BodyParts3D): the Unity project repo LluisV/Z-Anatomy (commit 6c7f9016bd5899ac8edafd31b9900c151df42ed6) contains per-system FBX exports. Fetched NervousSystem100.fbx, CardioVascular41.fbx, SkeletalSystem100.fbx, Regions of human body100.fbx, References100.fbx and the licence files.
- BodyParts3D 4.0 (DBCLS, CC BY-SA 2.1 JP) is the upstream source (isa/partof OBJ zips, 136 MB and 62 MB). Kept as a fallback.

## micro.virion (first pass)

- RCSB search "West Nile virus" plus electron microscopy: 13 entries. Best whole-virion atomic model: **7KVA**, "Structure of West Nile virus (Kunjin)", 3.1 A cryo-EM, complete icosahedral assembly (180 E + 180 M), map EMD-23044. Paper: Hardy JM et al. (2021) "A unified route for flavivirus structures uncovers essential pocket factors conserved across pathogenic viruses", Nat Commun 12:3266.
- Other entries: 3J0B (10.3 A, C-alpha only), 3IYW (13.7 A with Fab), 2OF6 and 3IXX (immature virus), 7KV9 (Binjari/Kunjin chimera), 9N3B (Kunjin with Fab WNV-86, 3.8 A). NIH 3D entries 3DPX-003185 (from 3J0B) and 3DPX-016130 (from EMD-5296) are coarse map isosurfaces, so a mesh will be generated from 7KVA instead.

## creature.mosquito (first pass)

- Smithsonian 3D: none. GitHub repository search ("mosquito 3d model", glb, gltf, fbx, blender, culex): nothing usable (only a CC BY Anopheles larva).
- NIH 3D: only mosquito-related proteins. Mendeley dataset 10.17632/29j8hgkkxk (UMass, CC BY 4.0): printable mouthpart teaching models, not suitable.
- Sketchfab (CC BY, login needed): candidates recorded as human tasks.
