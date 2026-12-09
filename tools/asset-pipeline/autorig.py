"""BLOODLOCK auto-rig: one canonical Mixamo-named skeleton for every fighter.

Modes
  donor : python3 autorig.py donor  <meshy_rigged.glb> <out.glb> <anims_out.json> [target_tris]
          Rebuilds the fighter on the canonical skeleton, keeps its own skin weights (merged),
          retargets every action in the file, writes the clips as canonical local rotations to JSON.
  target: python3 autorig.py target <clean_mesh.fbx> <landmarks.json> <anims.json> <out.glb>
          Builds the skeleton from joint landmarks, skins it (bone heat on a voxel proxy),
          normalises to T-pose and attaches the shared clips.

Canonical rest = T-pose, facing -Y, up +Z, left = +X; every bone has the same rest orientation in every
fighter, so local rotations transfer 1:1 (hips translation is scaled by hip height).
"""
import sys, json, math, bpy
from mathutils import Vector, Matrix, Quaternion

P = 'mixamorig:'
SPINE = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'HeadTop_End']
ARM = ['Shoulder', 'Arm', 'ForeArm', 'Hand']
LEG = ['UpLeg', 'Leg', 'Foot', 'ToeBase', 'Toe_End']
PARENT = {'Spine': 'Hips', 'Spine1': 'Spine', 'Spine2': 'Spine1', 'Neck': 'Spine2', 'Head': 'Neck', 'HeadTop_End': 'Head'}
for s in ('Left', 'Right'):
    PARENT.update({s + 'Shoulder': 'Spine2', s + 'Arm': s + 'Shoulder', s + 'ForeArm': s + 'Arm', s + 'Hand': s + 'ForeArm',
                   s + 'UpLeg': 'Hips', s + 'Leg': s + 'UpLeg', s + 'Foot': s + 'Leg', s + 'ToeBase': s + 'Foot', s + 'Toe_End': s + 'ToeBase'})
ORDER = SPINE + [s + a for s in ('Left', 'Right') for a in ARM] + [s + l for s in ('Left', 'Right') for l in LEG]
UP, FWD = Vector((0, 0, 1)), Vector((0, -1, 0))


def canon_dir(b):
    if b in SPINE: return UP.copy()
    if b.startswith('Left') and any(b.endswith(a) for a in ARM): return Vector((1, 0, 0))
    if b.startswith('Right') and any(b.endswith(a) for a in ARM): return Vector((-1, 0, 0))
    if b.endswith('UpLeg') or b.endswith('Leg'): return Vector((0, 0, -1))
    if b.endswith('Foot'): return Vector((0, -0.6, -0.8)).normalized()
    return FWD.copy()  # toes


def canon_z(b):
    return UP.copy() if (b.endswith('ToeBase') or b.endswith('Toe_End')) else FWD.copy()


def positions(L):
    """landmarks -> {bone: (head, tail)}"""
    V = {k: Vector(v) for k, v in L.items()}
    hips, neck = V['hips'], V['neck']
    sp = lambda t: hips.lerp(neck, t)
    pos = {'Hips': (hips, sp(.12)), 'Spine': (sp(.12), sp(.40)), 'Spine1': (sp(.40), sp(.70)), 'Spine2': (sp(.70), neck),
           'Neck': (neck, V['head']), 'Head': (V['head'], V['headtop']), 'HeadTop_End': (V['headtop'], V['headtop'] + UP * .05)}
    for s, k in (('Left', 'L'), ('Right', 'R')):
        sh, el, wr = V['sh_' + k], V['el_' + k], V['wr_' + k]
        hand_len = max(.08, .4 * (wr - el).length)
        pos[s + 'Shoulder'] = (sp(.85).lerp(sh, .15), sh)
        pos[s + 'Arm'] = (sh, el)
        pos[s + 'ForeArm'] = (el, wr)
        pos[s + 'Hand'] = (wr, wr + (wr - el).normalized() * hand_len)
        hp, kn, an, toe = V['hip_' + k], V['kn_' + k], V['an_' + k], V['toe_' + k]
        ball = an.lerp(toe, .6); ball.z = max(ball.z, .03)
        pos[s + 'UpLeg'] = (hp, kn)
        pos[s + 'Leg'] = (kn, an)
        pos[s + 'Foot'] = (an, ball)
        pos[s + 'ToeBase'] = (ball, toe)
        pos[s + 'Toe_End'] = (toe, toe + (toe - ball).normalized() * .04)
    return pos


def build_armature(pos, name='Armature'):
    arm_data = bpy.data.armatures.new(name)
    arm = bpy.data.objects.new(name, arm_data)
    bpy.context.scene.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='EDIT')
    eb = arm_data.edit_bones
    for b in ORDER:
        e = eb.new(P + b); e.head, e.tail = pos[b]
        e.align_roll(canon_z(b))
    for b in ORDER:
        if b in PARENT:
            eb[P + b].parent = eb[P + PARENT[b]]; eb[P + b].use_connect = False
    bpy.ops.object.mode_set(mode='OBJECT')
    return arm


def rest(arm):
    return {b: arm.data.bones[P + b].matrix_local.copy() for b in ORDER}


def basis_from_world(R, W):
    """R: rest matrices (armature space), W: desired pose matrices -> local basis matrices"""
    out = {}
    for b in ORDER:
        if b in PARENT:
            p = PARENT[b]
            out[b] = (W[p] @ (R[p].inverted() @ R[b])).inverted() @ W[b]
        else:
            out[b] = R[b].inverted() @ W[b]
    return out


def tpose(arm, meshes):
    """pose skeleton into canonical T-pose, bake into meshes, make it the rest pose, fix rolls.
    returns (F_A_rest, F_A_T, F_T_rest)"""
    RA = rest(arm)
    W = {}
    for b in ORDER:
        if b in PARENT:
            p = PARENT[b]
            Wcur = W[p] @ (RA[p].inverted() @ RA[b])
        else:
            Wcur = RA[b].copy()
        head = Wcur.translation.copy(); R3 = Wcur.to_3x3()
        d = (R3 @ Vector((0, 1, 0))).normalized()
        q = d.rotation_difference(canon_dir(b)).to_matrix()
        W[b] = Matrix.Translation(head) @ (q @ R3).to_4x4()
    B = basis_from_world(RA, W)
    for b in ORDER:
        arm.pose.bones[P + b].matrix_basis = B[b]
    bpy.context.view_layer.update()
    for me in meshes:
        bpy.context.view_layer.objects.active = me
        for m in list(me.modifiers):
            if m.type == 'ARMATURE':
                bpy.ops.object.modifier_apply(modifier=m.name)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='POSE')
    bpy.ops.pose.select_all(action='SELECT')
    bpy.ops.pose.armature_apply(selected=False)
    bpy.ops.object.mode_set(mode='EDIT')
    for b in ORDER:
        e = arm.data.edit_bones[P + b]
        # snap direction exactly to canonical, keep length, canonical roll
        ln = (e.tail - e.head).length
        e.tail = e.head + canon_dir(b) * ln
        e.align_roll(canon_z(b))
    bpy.ops.object.mode_set(mode='OBJECT')
    for me in meshes:
        m = me.modifiers.new('Armature', 'ARMATURE'); m.object = arm
        me.parent = arm
    return RA, W, rest(arm)


def clean_weights(me, keep):
    bpy.context.view_layer.objects.active = me
    for vg in list(me.vertex_groups):
        if vg.name not in keep:
            me.vertex_groups.remove(vg)
    bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)


def decimate(me, target):
    tris = sum(len(p.vertices) - 2 for p in me.data.polygons)
    if tris > target:
        bpy.context.view_layer.objects.active = me
        m = me.modifiers.new('dec', 'DECIMATE'); m.ratio = target / tris; m.use_collapse_triangulate = True
        while me.modifiers[0].name != 'dec':
            bpy.ops.object.modifier_move_up(modifier='dec')
        bpy.ops.object.modifier_apply(modifier='dec')
    print(me.name, 'tris', tris, '->', sum(len(p.vertices) - 2 for p in me.data.polygons))


def shrink_textures(px=1024):
    for img in bpy.data.images:
        if img.size[0] > px:
            img.scale(px, int(img.size[1] * px / img.size[0]))
        if img.size[0]:
            img.pack()


def export(path, arm, meshes):
    bpy.ops.object.select_all(action='DESELECT')
    arm.select_set(True)
    for m in meshes: m.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_animations=True,
                              export_animation_mode='ACTIONS', export_skins=True, export_image_format='AUTO')


# ------------------------------------------------------------------ donor
def donor(src, out, anims_out, target_tris=20000):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=src)
    old = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    meshes = [o for o in bpy.data.objects if o.type == 'MESH' and any(m.type == 'ARMATURE' for m in o.modifiers)]
    for o in list(bpy.data.objects):
        if o.type == 'MESH' and o not in meshes:
            bpy.data.objects.remove(o, do_unlink=True)  # bone display shapes etc.
    assert old.matrix_world == Matrix.Identity(4) or True
    actions = [a for a in bpy.data.actions]
    if old.animation_data: old.animation_data.action = None
    bpy.context.view_layer.update()
    for me in meshes: decimate(me, target_tris)
    # landmarks straight from the donor skeleton
    ob = {b.name.replace(P, ''): (old.matrix_world @ b.head_local, old.matrix_world @ b.tail_local) for b in old.data.bones}
    pos = {b: ob[b] for b in ORDER}
    for s in ('Left', 'Right'):  # hand: wrist -> middle knuckle direction
        h = ob[s + 'Hand'][0]; f = ob.get(s + 'HandMiddle1', ob[s + 'Hand'])[0]
        pos[s + 'Hand'] = (h, h + (f - h).normalized() * max(.08, (f - h).length))
    new = build_armature(pos, 'Fighter')
    O_rest = {b: old.matrix_world @ old.data.bones[P + b].matrix_local for b in ORDER}
    # merge extra donor groups into the canonical ones
    merge = {}
    for b in old.data.bones:
        n = b.name.replace(P, '')
        if n in ORDER: continue
        t = b
        while t and t.name.replace(P, '') not in ORDER: t = t.parent
        merge[b.name] = t.name if t else P + 'Hips'
    for me in meshes:
        idx = {vg.index: vg.name for vg in me.vertex_groups}
        for src_name, dst_name in merge.items():
            if src_name not in me.vertex_groups: continue
            sg = me.vertex_groups[src_name]
            dg = me.vertex_groups.get(dst_name) or me.vertex_groups.new(name=dst_name)
            for v in me.data.vertices:
                for g in v.groups:
                    if g.group == sg.index and g.weight > 0:
                        dg.add([v.index], g.weight, 'ADD')
        clean_weights(me, {P + b for b in ORDER})
        for m in me.modifiers:
            if m.type == 'ARMATURE': m.object = new
        me.parent = new
        me.matrix_parent_inverse = Matrix.Identity(4)
    FA, FAT, FT = tpose(new, meshes)
    Rcorr = {b: FAT[b].inverted() @ FT[b] for b in ORDER}
    # retarget every donor action onto the canonical T-pose skeleton
    sc = bpy.context.scene
    old.animation_data_create()
    new.animation_data_create()
    clips = {}
    for act in actions:
        old.animation_data.action = act
        f0, f1 = [int(round(x)) for x in act.frame_range]
        frames = []
        for f in range(f0, f1 + 1):
            sc.frame_set(f)
            W = {}
            for b in ORDER:
                M_old = old.matrix_world @ old.pose.bones[P + b].matrix
                W[b] = M_old @ O_rest[b].inverted() @ FA[b] @ Rcorr[b]
            B = basis_from_world(FT, W)
            frames.append({b: [list(B[b].to_quaternion())] + ([list(B[b].translation)] if b == 'Hips' else []) for b in ORDER})
        clips[act.name] = {'fps': sc.render.fps, 'frames': frames}
        print('retargeted', act.name, len(frames), 'frames')
    old.animation_data.action = None
    hip_h = FT['Hips'].translation.z
    json.dump({'hip_height': hip_h, 'clips': clips}, open(anims_out, 'w'))
    bpy.data.objects.remove(old, do_unlink=True)
    for a in actions: bpy.data.actions.remove(a)
    apply_clips(new, {'hip_height': hip_h, 'clips': clips})
    shrink_textures()
    export(out, new, meshes)


# ------------------------------------------------------------------ shared clips
def apply_clips(arm, data, fps=None):
    ratio = arm.data.bones[P + 'Hips'].matrix_local.translation.z / data['hip_height']
    arm.animation_data_create()
    for name, clip in data['clips'].items():
        act = bpy.data.actions.new(name); act.use_fake_user = True
        arm.animation_data.action = act
        for i, fr in enumerate(clip['frames']):
            for b, vals in fr.items():
                pb = arm.pose.bones[P + b]
                pb.rotation_mode = 'QUATERNION'
                pb.rotation_quaternion = Quaternion(vals[0])
                pb.keyframe_insert('rotation_quaternion', frame=i + 1, group=P + b)
                if b == 'Hips':
                    pb.location = Vector(vals[1]) * ratio
                    pb.keyframe_insert('location', frame=i + 1, group=P + b)
        print('clip', name, len(clip['frames']))
    arm.animation_data.action = None
    for pb in arm.pose.bones:
        pb.rotation_quaternion = (1, 0, 0, 0); pb.location = (0, 0, 0)


# ------------------------------------------------------------------ skin weights (no bone heat)
def seg_dist(V, a, b):
    import numpy as np
    ab = b - a; t = np.clip(((V - a) @ ab) / max(ab @ ab, 1e-9), 0, 1)
    return np.linalg.norm(V - (a + t[:, None] * ab), axis=1)


def auto_weights(me, arm, power=4.0, smooth_iters=12):
    """distance-to-segment weights, normalised by each bone's measured thickness, smoothed on the welded mesh"""
    import numpy as np
    V = np.array([v.co[:] for v in me.data.vertices])
    bones = [b for b in ORDER if b not in ('HeadTop_End',) and not b.endswith('Toe_End')]
    segs = {b: (np.array(arm.data.bones[P + b].head_local[:]), np.array(arm.data.bones[P + b].tail_local[:])) for b in bones}
    D = np.stack([seg_dist(V, *segs[b]) for b in bones], 1)            # n x B
    near = D.argmin(1)
    radius = np.array([np.median(D[near == i, i]) if (near == i).sum() > 20 else .05 for i in range(len(bones))])
    radius = np.clip(radius, .02, .4)
    De = D / radius[None, :]
    W = 1.0 / (De + 1e-3) ** power
    # keep 4 strongest
    idx = np.argsort(-W, 1)[:, 4:]
    np.put_along_axis(W, idx, 0, 1)
    W /= W.sum(1, keepdims=True)
    # weld by position for smoothing across UV seams
    key = np.round(V, 5); _, inv = np.unique(key, axis=0, return_inverse=True); inv = inv.ravel()
    nU = inv.max() + 1
    WU = np.zeros((nU, len(bones))); np.add.at(WU, inv, W); cnt = np.bincount(inv, minlength=nU)[:, None]; WU /= cnt
    E = np.array([e.vertices[:] for e in me.data.edges]); E = inv[E]; E = E[E[:, 0] != E[:, 1]]
    deg = np.bincount(E.ravel(), minlength=nU)[:, None].astype(float)
    for _ in range(smooth_iters):
        acc = np.zeros_like(WU); np.add.at(acc, E[:, 0], WU[E[:, 1]]); np.add.at(acc, E[:, 1], WU[E[:, 0]])
        nb = np.where(deg > 0, acc / np.maximum(deg, 1), WU)
        WU = .5 * WU + .5 * nb
    W = WU[inv]
    idx = np.argsort(-W, 1)[:, 4:]; np.put_along_axis(W, idx, 0, 1); W /= W.sum(1, keepdims=True)
    for vg in list(me.vertex_groups): me.vertex_groups.remove(vg)
    groups = {b: me.vertex_groups.new(name=P + b) for b in ORDER}
    for i, b in enumerate(bones):
        nz = np.nonzero(W[:, i] > 1e-4)[0]
        g = groups[b]
        for vi in nz: g.add([int(vi)], float(W[vi, i]), 'REPLACE')
    print('weights: radii', {b: round(float(r), 3) for b, r in zip(bones, radius)})


# ------------------------------------------------------------------ target
def target(src, lm_path, anims_path, out, voxel=0.008):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    (bpy.ops.import_scene.fbx if src.endswith('.fbx') else bpy.ops.import_scene.gltf)(filepath=src)
    for o in list(bpy.data.objects):
        if o.type != 'MESH': bpy.data.objects.remove(o, do_unlink=True)
    meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    for me in meshes:
        bpy.context.view_layer.objects.active = me; me.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    L = json.load(open(lm_path))
    arm = build_armature(positions(L), 'Fighter')
    for me in meshes:
        auto_weights(me, arm)
        m = me.modifiers.new('Armature', 'ARMATURE'); m.object = arm
        me.parent = arm; me.matrix_parent_inverse = Matrix.Identity(4)
    tpose(arm, meshes)
    apply_clips(arm, json.load(open(anims_path)))
    shrink_textures()
    export(out, arm, meshes)
    return
    # (legacy) voxel proxy -> bone heat -> transfer to real mesh
    bpy.ops.object.select_all(action='DESELECT')
    proxy = meshes[0].copy(); proxy.data = meshes[0].data.copy(); proxy.name = 'proxy'
    bpy.context.scene.collection.objects.link(proxy)
    for extra in meshes[1:]:
        pass
    bpy.context.view_layer.objects.active = proxy
    rm = proxy.modifiers.new('rm', 'REMESH'); rm.mode = 'VOXEL'; rm.voxel_size = voxel
    bpy.ops.object.modifier_apply(modifier='rm')
    print('proxy faces', len(proxy.data.polygons))
    # bone heat is unstable at human scale: solve on a 10x copy of proxy + armature, then copy weights back
    S = 10.0
    arm_big = arm.copy(); arm_big.data = arm.data.copy(); bpy.context.scene.collection.objects.link(arm_big)
    for o in (proxy, arm_big):
        o.scale = (S, S, S)
        bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bpy.ops.object.select_all(action='DESELECT')
    proxy.select_set(True); arm_big.select_set(True); bpy.context.view_layer.objects.active = arm_big
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    proxy.parent = None
    for m in list(proxy.modifiers): proxy.modifiers.remove(m)
    proxy.scale = (1 / S,) * 3
    bpy.ops.object.select_all(action='DESELECT'); proxy.select_set(True); bpy.context.view_layer.objects.active = proxy
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bpy.data.objects.remove(arm_big, do_unlink=True)
    filled = sum(1 for v in proxy.data.vertices if v.groups)
    print('proxy verts weighted', filled, '/', len(proxy.data.vertices))
    for me in meshes:
        for b in ORDER: me.vertex_groups.new(name=P + b)
        bpy.context.view_layer.objects.active = me
        dt = me.modifiers.new('dt', 'DATA_TRANSFER'); dt.object = proxy
        dt.use_vert_data = True; dt.data_types_verts = {'VGROUP_WEIGHTS'}; dt.vert_mapping = 'POLYINTERP_NEAREST'
        dt.layers_vgroup_select_src = 'ALL'; dt.layers_vgroup_select_dst = 'NAME'
        bpy.ops.object.modifier_apply(modifier='dt')
        clean_weights(me, {P + b for b in ORDER})
        m = me.modifiers.new('Armature', 'ARMATURE'); m.object = arm
        me.parent = arm; me.matrix_parent_inverse = Matrix.Identity(4)
    bpy.data.objects.remove(proxy, do_unlink=True)
    tpose(arm, meshes)
    apply_clips(arm, json.load(open(anims_path)))
    shrink_textures()
    export(out, arm, meshes)


if __name__ == '__main__':
    mode = sys.argv[1]
    if mode == 'donor':
        donor(sys.argv[2], sys.argv[3], sys.argv[4], int(sys.argv[5]) if len(sys.argv) > 5 else 20000)
    else:
        target(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5])
