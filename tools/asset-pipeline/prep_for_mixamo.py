"""Prepare an unrigged Meshy GLB for Mixamo's auto-rigger.
- keeps only the main body (drops floating background bits)
- decimates to target tris, shrinks textures
- centres on origin with feet on the floor, faces -Y (Mixamo front)
- exports FBX with embedded textures
usage: python3 prep_for_mixamo.py in.glb out.fbx [target_tris] [tex_px] [min_keep_ratio]
"""
import sys, bpy, bmesh
from mathutils import Vector

src, dst = sys.argv[1], sys.argv[2]
target = int(sys.argv[3]) if len(sys.argv) > 3 else 25000
tex_px = int(sys.argv[4]) if len(sys.argv) > 4 else 1024
keep_ratio = float(sys.argv[5]) if len(sys.argv) > 5 else 0.02  # keep islands >= 2% of verts near the body

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
for o in bpy.data.objects:
    if o.type != 'MESH':
        bpy.data.objects.remove(o, do_unlink=True)
bpy.ops.object.select_all(action='DESELECT')
for o in meshes:
    o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
if len(meshes) > 1:
    bpy.ops.object.join()
ob = bpy.context.view_layer.objects.active
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

# --- drop disconnected islands far from the main body ---
bm = bmesh.new(); bm.from_mesh(ob.data)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)  # weld UV-seam splits (UVs live on loops, so they survive)
bm.verts.ensure_lookup_table(); bm.verts.index_update()
seen, islands = set(), []
for v in bm.verts:
    if v.index in seen: continue
    stack, isl = [v], []
    seen.add(v.index)
    while stack:
        c = stack.pop(); isl.append(c)
        for e in c.link_edges:
            n = e.other_vert(c)
            if n.index not in seen:
                seen.add(n.index); stack.append(n)
    islands.append(isl)
islands.sort(key=len, reverse=True)
main = islands[0]
mn = Vector((min(v.co.x for v in main), min(v.co.y for v in main), min(v.co.z for v in main)))
mx = Vector((max(v.co.x for v in main), max(v.co.y for v in main), max(v.co.z for v in main)))
pad = (mx - mn) * 0.05
drop = []
for isl in islands[1:]:
    c = sum((v.co for v in isl), Vector()) / len(isl)
    inside = all(mn[i] - pad[i] <= c[i] <= mx[i] + pad[i] for i in range(3))
    if not inside or len(isl) < keep_ratio * len(main) * 0.01:
        drop.extend(isl)
print(f'islands={len(islands)} main={len(main)} dropping_verts={len(drop)}')
bmesh.ops.delete(bm, geom=list(set(drop)), context='VERTS')
bm.to_mesh(ob.data); bm.free()

# --- decimate ---
tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
if tris > target:
    m = ob.modifiers.new('dec', 'DECIMATE'); m.ratio = target / tris; m.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier='dec')
print('tris', tris, '->', sum(len(p.vertices) - 2 for p in ob.data.polygons))

# --- centre, feet on floor ---
bb = [ob.matrix_world @ Vector(c) for c in ob.bound_box]
minz = min(v.z for v in bb)
cx = sum(v.x for v in bb) / 8; cy = sum(v.y for v in bb) / 8
ob.location -= Vector((cx, cy, minz))
bpy.ops.object.transform_apply(location=True)
dims = ob.dimensions
print('height m', round(dims.z, 3), 'width', round(dims.x, 3))

for img in bpy.data.images:
    if img.size[0] > tex_px:
        img.scale(tex_px, int(img.size[1] * tex_px / img.size[0]))
    img.pack()

bpy.ops.export_scene.fbx(filepath=dst, use_selection=False, path_mode='COPY', embed_textures=True,
                         axis_forward='-Z', axis_up='Y', apply_scale_options='FBX_SCALE_ALL')
print('wrote', dst)
