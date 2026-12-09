"""Quick turntable-style preview of a GLB at a given action/frame. usage: render.py in.glb out.png [action] [frame]"""
import sys, bpy, mathutils
src, out = sys.argv[1], sys.argv[2]
act = sys.argv[3] if len(sys.argv) > 3 else 'Idle'
frame = int(sys.argv[4]) if len(sys.argv) > 4 else 10
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
arm.animation_data_create()
match=[a for a in bpy.data.actions if a.name==act or a.name.startswith(act+'_') or a.name.startswith(act)]
arm.animation_data.action = match[0] if (act!='REST' and match) else None
if act=='REST':
    [setattr(pb,'rotation_quaternion',(1,0,0,0)) for pb in arm.pose.bones]
sc = bpy.context.scene
sc.frame_set(frame)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
sc.collection.objects.link(cam); sc.camera = cam
cam.location = (0.9, -3.2, 1.1)
cam.rotation_euler = (mathutils.Vector((0, 0, 0.85)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
cam.data.lens = 40
for loc, e in [((2, -3, 4), 900), ((-3, -1, 2), 300), ((0, 3, 3), 500)]:
    l = bpy.data.objects.new('l', bpy.data.lights.new('l', 'AREA')); l.data.energy = e; l.data.size = 3
    l.location = loc; l.rotation_euler = (mathutils.Vector((0, 0, 1)) - l.location).to_track_quat('-Z', 'Y').to_euler()
    sc.collection.objects.link(l)
sc.world = bpy.data.worlds.new('w'); sc.world.use_nodes = True
sc.world.node_tree.nodes['Background'].inputs[0].default_value = (0.03, 0.025, 0.03, 1)
sc.render.engine = 'CYCLES'; sc.cycles.samples = 24; sc.cycles.device = 'CPU'
sc.render.resolution_x, sc.render.resolution_y = 600, 800
sc.render.filepath = out
bpy.ops.render.render(write_still=True)
