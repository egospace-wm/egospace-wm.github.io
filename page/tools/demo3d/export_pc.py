"""Export point-cloud + hand + head-camera sequences for the page's interactive 3D demos (assets/demo3d/<name>/).

Reuses the project-video scene setup (EgoSpace/page/tools/video: scene3d.Scene for the geometry-aligned clip,
cf3d.CF3D for the counterfactual units), so the demos show exactly the cropped / rescaled clouds of the video.
All coordinates are in the initial camera frame (x right, y down, z forward, metres); `up` is the table normal.

Per demo:  meta.json  +  points.bin (float32 xyz, uint8 rgb, uint8 flag: 1 = target object)
                     +  hands.bin  (int16 [n_frames, 778, 3] per present hand, value * 1e-4 m + origin)
Usage: python3 export_pc.py <out_root>          (host python with numpy + Pillow)
"""
import json, os, sys
import numpy as np

VIDEO_TOOLS = os.environ.get('VIDEO_TOOLS', '/DATA2/jc/EgoSpace/page/tools/video')
OUT = os.path.abspath(sys.argv[1])
sys.path.insert(0, VIDEO_TOOLS); os.chdir(VIDEO_TOOLS)
MAX_PTS = 200000
Q = 1e-4


def write(name, P, C, flag, hands, cam_c, cam_R, meta):
    d = f'{OUT}/{name}'; os.makedirs(d, exist_ok=True)
    rng = np.random.default_rng(0)
    if len(P) > MAX_PTS:
        keep = np.zeros(len(P), bool); keep[flag == 1] = True
        rest = np.flatnonzero(~keep); keep[rng.choice(rest, MAX_PTS - keep.sum(), replace=False)] = True
        P, C, flag = P[keep], C[keep], flag[keep]
    origin = P.mean(0)
    with open(f'{d}/points.bin', 'wb') as fh:
        fh.write(P.astype('<f4').tobytes()); fh.write(np.clip(C * 255, 0, 255).astype(np.uint8).tobytes())
        fh.write(flag.astype(np.uint8).tobytes())
    hl = []
    with open(f'{d}/hands.bin', 'wb') as fh:
        for side, V, ok, F in hands:
            Vq = np.where(np.isfinite(V), V, origin) - origin
            fh.write(np.clip(np.round(Vq / Q), -32767, 32767).astype('<i2').tobytes())
            hl.append(dict(side=side, ok=ok.astype(int).tolist(), faces=np.asarray(F).astype(int).ravel().tolist()))
    meta.update(n_points=int(len(P)), hands=hl, hand_origin=origin.round(6).tolist(), hand_q=Q,
                cam_c=cam_c.round(5).tolist(), cam_R=cam_R.round(5).reshape(len(cam_R), 9).tolist())
    json.dump(meta, open(f'{d}/meta.json', 'w'), separators=(',', ':'))
    print(name, 'points', len(P), 'hands', [h['side'] for h in hl], 'bytes', sum(os.path.getsize(f'{d}/{f}') for f in os.listdir(d)))


def geometry():
    from scene3d import Scene
    sc = Scene()
    # background (everything the crop removed) is shown only in head-camera view: flag 2
    bg = ~sc.keep
    rng = np.random.default_rng(1); bi = np.flatnonzero(bg); bi = bi[rng.random(len(bi)) < 0.45]
    P = np.concatenate([sc.P, sc.P_all[bi]]); C = np.concatenate([sc.C, sc.C_all[bi] / 255.0])
    flag = np.r_[np.zeros(len(sc.P), np.uint8), np.full(len(bi), 2, np.uint8)]
    hands = [(s, V, ok, sc.d[f'{s}_faces']) for s, (V, ok, _) in sc.hands.items()]
    meta = dict(kind='geometry', clip='HOT3D clip-003120, frames 0-80', fps=16, n=81, half=1408 / 2 / 608.4293212890625,
                up=sc.up.tolist(), fwd=sc.fwd.tolist(), side=sc.side.tolist(), center=(sc.ctr + sc.up * 0.08).tolist())
    write('geometry', P, C, flag, hands, sc.cam_c, sc.cam_R, meta)


def counterfactual(name, cond, npz, back_cut):
    from cf3d import CF3D
    sc = CF3D(cond, f'data/cf3d/{npz}', back_cut=back_cut)
    z = np.load(f'data/cf3d/{npz}')
    hands = [(s, V, ok, z[f'{s}_faces']) for (act, s), (V, ok, _) in sc.hands.items() if act == cond]
    paths = {s: sc.hands[(cond, s)][0].mean(1) for s in sc.sides}
    near = [[*a.round(4).tolist(), *b.round(4).tolist()] if a is not None else None for a, b in
            [(x if x is not None else (None, None)) for x in sc.near]]
    meta = dict(kind='counterfactual', cond=cond, unit=sc.spec['unit'], fps=16, n=81, half=float(sc.half),
                up=sc.up.tolist(), fwd=sc.fwd.tolist(), side=sc.sidev.tolist(), center=sc.view_c.tolist(), obj_center=sc.obj_c.tolist(),
                active=sc.sides, paths={s: np.where(np.isfinite(p), p, 0).round(5).tolist() for s, p in paths.items()},
                dist=[None if not np.isfinite(x) else round(float(x), 4) for x in sc.dist], near=near, t_touch=sc.t_touch,
                spec={k: sc.spec[k] for k in ('withdraw', 'reroute', 'active_hands')},
                obj_top=(sc.P[sc.is_obj][np.argmax(sc.P[sc.is_obj] @ sc.up)] + 0.05 * sc.up).round(5).tolist(),   # label anchor (as cf3d.render)
                t_first_stop=getattr(sc, 't_first_stop', None), marker_t=int(sc.marker[0]))
    write(name, sc.P, sc.C, sc.is_obj.astype(np.uint8), hands, sc.cam_c, sc.cam_R, meta)


if __name__ == '__main__':
    geometry()
    counterfactual('cf_withdraw', 'withdraw', 'egospace_cf3d_withdraw_001995.npz', None)
    counterfactual('cf_reroute', 'reroute', 'egospace_cf3d_reroute.npz', 0.04)
