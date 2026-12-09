import sys, bpy, mathutils
src, out = sys.argv[1], sys.argv[2]
bpy.ops.wm.read_factory_settings(use_empty=True)
(bpy.ops.import_scene.fbx if src.endswith('.fbx') else bpy.ops.import_scene.gltf)(filepath=src)
sc = bpy.context.scene
ob = next(o for o in bpy.data.objects if o.type == 'MESH')
h = max((ob.matrix_world @ mathutils.Vector(c)).z for c in ob.bound_box)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
cam.location = (0.6*h, -2.0*h, 0.6*h)
cam.rotation_euler = (mathutils.Vector((0, 0, h*0.5)) - cam.location).to_track_quat('-Z', 'Y').to_euler(); cam.data.lens = 40
for loc, e in [((2, -3, 4), 900), ((-3, -1, 2), 300), ((0, 3, 3), 500)]:
    l = bpy.data.objects.new('l', bpy.data.lights.new('l', 'AREA')); l.data.energy = e; l.data.size = 3
    l.location = loc; l.rotation_euler = (mathutils.Vector((0, 0, 1)) - l.location).to_track_quat('-Z', 'Y').to_euler(); sc.collection.objects.link(l)
sc.world = bpy.data.worlds.new('w'); sc.world.use_nodes = True
sc.world.node_tree.nodes['Background'].inputs[0].default_value = (0.03, 0.025, 0.03, 1)
sc.render.engine = 'CYCLES'; sc.cycles.samples = 24
sc.render.resolution_x, sc.render.resolution_y = 600, 800; sc.render.filepath = out
bpy.ops.render.render(write_still=True)
