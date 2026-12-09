"""Render front (looking +Y, from -Y) and side (from +X) orthographic views of a mesh with a 10cm grid,
so joint positions can be read off in metres.  Mesh must already be centred, feet at z=0 (prep_for_mixamo output).
usage: ortho_views.py in.(fbx|glb) out_prefix
writes out_prefix_front.png, out_prefix_side.png and out_prefix_meta.json (pixel->metre mapping)
"""
import sys, json, bpy, mathutils
src, pre = sys.argv[1], sys.argv[2]
bpy.ops.wm.read_factory_settings(use_empty=True)
(bpy.ops.import_scene.fbx if src.endswith('.fbx') else bpy.ops.import_scene.gltf)(filepath=src)
ob = next(o for o in bpy.data.objects if o.type == 'MESH')
bb = [ob.matrix_world @ mathutils.Vector(c) for c in ob.bound_box]
H = max(v.z for v in bb)
sc = bpy.context.scene
RES = 1000
size = H * 1.1  # ortho height covers 1.1 * H
sc.render.resolution_x = sc.render.resolution_y = RES
sc.render.engine = 'BLENDER_WORKBENCH'
sc.display.shading.light = 'STUDIO'; sc.display.shading.color_type = 'TEXTURE'
sc.render.film_transparent = False
sc.world = bpy.data.worlds.new('w'); sc.world.color = (0.55, 0.55, 0.55)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
cam.data.type = 'ORTHO'; cam.data.ortho_scale = size
cz = size / 2 - H * 0.05  # bottom of frame at z = -0.05H
meta = {'H': H, 'size': size, 'res': RES, 'cz': cz}
# grid lines every 10 cm as thin cubes in front of the mesh
mat = bpy.data.materials.new('g'); mat.diffuse_color = (1, 0.2, 0.2, 1)
def line(p, s):
    bpy.ops.mesh.primitive_cube_add(size=1, location=p); c = bpy.context.object; c.scale = s; c.data.materials.append(mat); return c
grid = []
for i in range(int(H * 10) + 2):
    grid.append(line((0, -2, i * 0.1), (4, 0.001, 0.002)))   # horizontal lines (front view)
    grid.append(line((2, 0, i * 0.1), (0.001, 4, 0.002)))    # horizontal lines (side view)
for k in range(-10, 11):
    grid.append(line((k * 0.1, -2, H / 2), (0.002, 0.001, 4)))  # vertical, front
    grid.append(line((2, k * 0.1, H / 2), (0.001, 0.002, 4)))   # vertical, side
for name, loc, rot in [('front', (0, -10, cz), (1.5708, 0, 0)), ('side', (10, 0, cz), (1.5708, 0, 1.5708))]:
    cam.location = loc; cam.rotation_euler = rot
    sc.render.filepath = f'{pre}_{name}.png'
    bpy.ops.render.render(write_still=True)
# mapping: front image px (u,v) -> world x = (u - RES/2) * size/RES ; z = cz + (RES/2 - v) * size/RES
#          side  image px (u,v) -> world y = (u - RES/2) * size/RES ; z same
json.dump(meta, open(f'{pre}_meta.json', 'w'))
print(meta)
