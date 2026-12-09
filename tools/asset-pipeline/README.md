# Fighter asset pipeline (Blender, headless)

Turns a Meshy image-to-3D model into a game-ready, rigged, animated, web-compressed fighter on the
**canonical BLOODLOCK skeleton** (25 Mixamo-named bones, T-pose rest, identical bone orientations for
every fighter — so any clip plays on any fighter by bone name).

Requirements: Python 3.11+ with `pip install bpy` (Blender as a module), `npm i -g @gltf-transform/cli`.

## New fighter, step by step

1. **Generate** in Meshy with **Meshy 6 Lite** (free plan only downloads/rigs 6 Lite) + texture (10 + 10 credits).
   Download the textured GLB. Free-plan output is **CC BY 4.0 — credit Meshy**.
2. **Clean** (drops floating background bits, decimates, centres, feet on floor):
   ```bash
   python3 prep_for_mixamo.py raw/<name>.glb opt/<name>_clean.fbx 25000 1024
   ```
3. **Measure joints**: render orthographic front/side views with a 10 cm grid:
   ```bash
   python3 ortho_views.py opt/<name>_clean.fbx fit/<name>
   ```
   Read joint pixels off `fit/<name>_front.png` and `_side.png`. Mapping is in `fit/<name>_meta.json`:
   `x = (u-500)*size/1000`, `z = cz + (500-v)*size/1000`, side view `y = (u-500)*size/1000`.
   Blender axes: character faces **-Y**, up **+Z**, character's **left = +X**.
   Use `leg_slices.py` to tell which leg/arm is forward (vertex slices by height).
   Write `landmarks/<name>_landmarks.json` (see the three examples: hips, neck, head, headtop,
   sh/el/wr_L/R, hip/kn/an/toe_L/R).
4. **Rig + animate**:
   ```bash
   python3 autorig.py target opt/<name>_clean.fbx landmarks/<name>_landmarks.json data/shared_clips.json rig/<name>.glb
   ```
   Skin weights are computed by distance-to-bone normalised by each bone's measured thickness and
   smoothed over the welded mesh (Blender's bone-heat fails on these AI meshes — capes, blades, hoods).
   The mesh is then posed into the canonical T-pose and that becomes the rest pose.
5. **Check** poses: `python3 render.py rig/<name>.glb out.png Attack 30`
6. **Compress for the web** (meshopt geometry + WebP textures, ~5 MB → <1 MB):
   ```bash
   gltf-transform optimize rig/<name>.glb ../../web/public/models/<name>.glb --compress meshopt --texture-compress webp --texture-size 1024 --simplify false
   ```

## Shared clips
`data/shared_clips.json` holds every clip as **canonical local bone rotations** (+ hips translation),
produced once from Ironhand Adé's Meshy rig:
```bash
python3 autorig.py donor raw/ironhand_ade_meshy_animated.glb rig/ironhand_ade.glb data/shared_clips.json 20000
```
To add more animations (e.g. Quaternius Universal Animation Library, CC0): retarget them onto the
canonical skeleton the same way `donor()` does (world-space frame matching per bone, then re-express as
local rotations against the canonical T-pose rest), append to `shared_clips.json`, re-run `target` for
each fighter.

## Files
| file | what |
|---|---|
| `autorig.py` | donor / target modes — canonical skeleton, weights, T-pose normalisation, clip transfer, GLB export |
| `prep_for_mixamo.py` | clean + decimate + centre a raw Meshy GLB, export FBX |
| `ortho_views.py` | gridded orthographic front/side renders for joint measurement |
| `leg_slices.py` | which limb is forward/back |
| `render.py` / `render_static.py` | Cycles preview renders (animated / static) |
| `optimize.py` | decimate + shrink textures of an already-rigged GLB |
