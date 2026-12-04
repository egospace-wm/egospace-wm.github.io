"""Export a SPIDER MJWP rollout for the page's interactive simulation viewer (assets/demo3d/sim/).

Writes meta.json (geoms, colours, frame times, contacts) and two binaries:
  mesh.bin  : per visual geom, float32 vertices (geom-local frame) then uint32 faces (decimated hand links)
  pose.bin  : float32 [n_frames, n_geoms, 7] = world position + quaternion (w, x, y, z), every STRIDE-th control state
The reference object trajectory (trajectory_kinematic.npz, what the hands must reproduce) is exported as ref poses.
Usage (any python with mujoco + fast_simplification):  python -I export_sim.py <task_dir> <out_dir> [stride]
"""
import json, os, re, sys
import numpy as np
import mujoco
import fast_simplification

task, out = os.path.abspath(sys.argv[1]), sys.argv[2]
STRIDE = int(sys.argv[3]) if len(sys.argv) > 3 else 2
os.makedirs(out, exist_ok=True)
xml = open(os.path.join(task, 'scene.xml')).read()
xml = xml.replace('meshdir="../../../assets/"', f'meshdir="{os.path.abspath(os.path.join(task, "../../../assets"))}/"')
os.chdir(task)
m = mujoco.MjModel.from_xml_string(xml)
d = mujoco.MjData(m)
name = lambda g: mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_GEOM, g) or ''
bname = lambda b: mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_BODY, b) or ''

# visual geoms: hand links (right = blue, left = orange, as in the page's sim videos) and the object
BLUE, ORANGE, OBJ = (0.18, 0.47, 0.90), (0.95, 0.55, 0.15), (0.93, 0.93, 0.95)
geoms, verts, faces = [], [], []
voff = foff = 0
for g in range(m.ngeom):
    n = name(g)
    if m.geom_type[g] != mujoco.mjtGeom.mjGEOM_MESH or not n.endswith('_visual'): continue
    if n.startswith('left_object'): continue
    mid = m.geom_dataid[g]
    v = m.mesh_vert[m.mesh_vertadr[mid]: m.mesh_vertadr[mid] + m.mesh_vertnum[mid]].astype(np.float32)
    f = m.mesh_face[m.mesh_faceadr[mid]: m.mesh_faceadr[mid] + m.mesh_facenum[mid]].astype(np.int64)
    is_obj = 'object' in n
    target = 0.75                                         # fraction of faces removed (hand links only)
    if len(f) > 3000 and not is_obj:
        v, f = fast_simplification.simplify(v, f.astype(np.int32), target_reduction=target)
        v = v.astype(np.float32); f = f.astype(np.int64)
    side = 'object' if is_obj else ('right' if n.startswith('right_') else 'left')
    shade = 0.85 + 0.15 * (g % 3) / 2
    col = OBJ if is_obj else tuple(c * shade for c in (BLUE if side == 'right' else ORANGE))
    geoms.append(dict(id=g, name=n, side=side, color=[round(c, 3) for c in col],
                      v=[voff, len(v)], f=[foff, len(f)]))
    verts.append(v); faces.append(f.astype(np.uint32)); voff += len(v); foff += len(f)
V = np.concatenate(verts); F = np.concatenate(faces)
with open(f'{out}/mesh.bin', 'wb') as fh:
    fh.write(V.astype('<f4').tobytes()); fh.write(F.astype('<u4').tobytes())

traj = np.load(os.path.join(task, '0', 'trajectory_mjwp.npz'))
Q = traj['qpos'].reshape(-1, m.nq); Vq = traj['qvel'].reshape(-1, m.nv); U = traj['ctrl'].reshape(-1, m.nu)
T = traj['time'].reshape(-1)
ks = list(range(0, len(Q), STRIDE))
OBJ_B = mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, 'right_object')
pose = np.zeros((len(ks), len(geoms), 7), np.float32)
contacts = []                                          # [frame, x, y, z, normal force (N), side 0=R 1=L]
fbuf = np.zeros(6)
for i, k in enumerate(ks):
    d.qpos[:] = Q[k]; d.qvel[:] = Vq[k]; d.ctrl[:] = U[k]
    mujoco.mj_forward(m, d)
    for j, gd in enumerate(geoms):
        q = np.zeros(4); mujoco.mju_mat2Quat(q, d.geom_xmat[gd['id']])
        pose[i, j, :3] = d.geom_xpos[gd['id']]; pose[i, j, 3:] = q
    for c in range(d.ncon):
        con = d.contact[c]
        b1, b2 = m.geom_bodyid[con.geom1], m.geom_bodyid[con.geom2]
        if OBJ_B not in (b1, b2): continue
        other = bname(b2 if b1 == OBJ_B else b1)
        if not other.startswith(('right_hand', 'left_hand', 'right_', 'left_')) or 'object' in other: continue
        mujoco.mj_contactForce(m, d, c, fbuf)
        contacts.append([i, *[round(float(x), 4) for x in con.pos], round(float(abs(fbuf[0])), 3), 0 if other.startswith('right') else 1])
with open(f'{out}/pose.bin', 'wb') as fh:
    fh.write(pose.astype('<f4').tobytes())

# reference object trajectory (kinematic retarget of the reconstructed rollout)
kin = np.load(os.path.join(task, '0', 'trajectory_kinematic.npz'))
jid = mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_JOINT, 'right_object_joint'); qa = m.jnt_qposadr[jid]
ref = kin['qpos'][:, qa:qa + 7]
freq = float(kin['frequency'])
obj_geom = next(j for j, gd in enumerate(geoms) if gd['side'] == 'object')
info = json.load(open(os.path.join(task, 'task_info.json')))
meta = dict(task=os.path.basename(task), object=info.get('object_name'), n=len(ks), times=[round(float(T[k]), 4) for k in ks],
            geoms=[{k: gd[k] for k in ('name', 'side', 'color', 'v', 'f')} for gd in geoms], obj_geom=obj_geom, obj_local=dict(pos=m.geom_pos[geoms[obj_geom]['id']].round(6).tolist(), quat=m.geom_quat[geoms[obj_geom]['id']].round(6).tolist()),
            n_vert=int(len(V)), n_face=int(len(F)),
            ref=dict(times=[round(i / freq, 4) for i in range(len(ref))], pos=ref[:, :3].round(5).tolist(), quat=ref[:, 3:].round(6).tolist()),
            contacts=contacts)
json.dump(meta, open(f'{out}/meta.json', 'w'), separators=(',', ':'))
print('geoms', len(geoms), 'verts', len(V), 'faces', len(F), 'frames', len(ks), 'contacts', len(contacts))
