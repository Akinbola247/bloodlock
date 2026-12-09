"""Decimate a rigged, animated GLB and shrink its textures, keeping skin + all animations.
usage: python3 optimize.py in.glb out.glb [target_tris] [tex_px]
"""
import sys, bpy

src, dst = sys.argv[1], sys.argv[2]
target = int(sys.argv[3]) if len(sys.argv) > 3 else 20000
tex_px = int(sys.argv[4]) if len(sys.argv) > 4 else 1024

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)

for ob in [o for o in bpy.data.objects if o.type == 'MESH']:
    tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    ratio = min(1.0, target / max(tris, 1))
    if ratio < 1.0:
        bpy.context.view_layer.objects.active = ob
        m = ob.modifiers.new('dec', 'DECIMATE')
        m.decimate_type = 'COLLAPSE'
        m.ratio = ratio
        m.use_collapse_triangulate = True
        # decimate must run before the armature modifier
        while ob.modifiers[0].name != 'dec':
            bpy.ops.object.modifier_move_up(modifier='dec')
        bpy.ops.object.modifier_apply(modifier='dec')
    new = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    print(f'{ob.name}: {tris} -> {new} tris')

for img in bpy.data.images:
    if img.size[0] > tex_px:
        h = int(img.size[1] * tex_px / img.size[0])
        img.scale(tex_px, h)
        img.pack()
    print('img', img.name, tuple(img.size))

print('actions', [a.name for a in bpy.data.actions])
bpy.ops.export_scene.gltf(
    filepath=dst, export_format='GLB',
    export_animations=True, export_animation_mode='ACTIONS',
    export_skins=True, export_image_format='AUTO',
    export_apply=False,
)
