import bpy, numpy as np, sys
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=sys.argv[1])
ob=next(o for o in bpy.data.objects if o.type=='MESH')
V=np.array([ob.matrix_world@v.co for v in ob.data.vertices])
for z in [0.05,0.1,0.2,0.3,0.45,0.55,0.65,0.8,0.95,1.05]:
    s=V[np.abs(V[:,2]-z)<0.015]
    # histogram x for points with y<0.12 (exclude cape behind)
    s2=s[s[:,1]<0.10]
    xs=np.round(s2[:,0],2); ys=np.round(s2[:,1],2)
    # crude 2-cluster by x gap
    order=np.sort(s2[:,0]); gaps=np.diff(order); 
    gi=np.argmax(gaps) if len(gaps) else 0
    print(f"z={z}: n={len(s2)} x[{order.min():.2f},{order.max():.2f}] biggest gap at x={order[gi]:.2f}->{order[gi+1]:.2f}")
    for lo,hi in [(order.min(),order[gi]),(order[gi+1],order.max())]:
        m=s2[(s2[:,0]>=lo)&(s2[:,0]<=hi)]
        print(f"   cluster x {lo:.2f}..{hi:.2f}: center x={m[:,0].mean():.3f} y={m[:,1].mean():.3f} y[{m[:,1].min():.2f},{m[:,1].max():.2f}] n={len(m)}")
