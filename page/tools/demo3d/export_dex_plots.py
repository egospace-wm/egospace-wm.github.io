"""Legacy dex-scene plots for the simulation demo (same data and drawing rules as the project video's dex scene):
per-hand contact-force colour maps (heat_<side>.mp4, cropped like scenes_more.dex_data) and per-finger contact-force shares
(plots.json: 5-frame smoothing, NaN = no contact; hands with contact in < 5 % of the frames are dropped).
Videos are encoded so that their time matches the EgoSpace video (81 frames at 16 fps): sim frame i <-> i / (n - 1) of the clip.
For examples without an exported 3D rollout, `--sim-frames` also encodes the legacy SPIDER render as sim.mp4.
Usage: python3 export_dex_plots.py <name> <out_dir> [--sim-frames] [--video <egospace.mp4>]
       name = o2 | 002140 | ... (key in EgoSpace/page/tools/video/scenes_more.DEX)"""
import glob, json, os, subprocess, sys
import numpy as np
from PIL import Image

VIDEO_TOOLS = os.environ.get('VIDEO_TOOLS', '/DATA2/jc/EgoSpace/page/tools/video')
name, out = sys.argv[1], os.path.abspath(sys.argv[2])
sys.path.insert(0, VIDEO_TOOLS); os.chdir(VIDEO_TOOLS)
from scenes_more import DEX, finger_shares
os.makedirs(out, exist_ok=True)
d = next(x for x in DEX if x['name'] == name)
z = np.load(d['forces']); n = len(z['states'])
sides = [s for s in 'LR' if len(np.unique(z['contact_frame'][z['contact_side'] == s])) >= 0.05 * n]
sh = finger_shares(d['forces'])
CLIP_DUR = 81 / 16
fps = (n - 1) / (80 / 16)                    # sim frame i shown at clip time i / (n - 1) * 80 / 16


def encode(frames, path, size):
    tmp = f'{out}/_tmp'; os.makedirs(tmp, exist_ok=True)
    for i, im in enumerate(frames):
        im.resize((size, size), Image.LANCZOS).save(f'{tmp}/{i:04d}.png')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-framerate', f'{fps:.6f}', '-i', f'{tmp}/%04d.png', '-c:v', 'libx264', '-crf', '21',
                    '-g', '8', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path], check=True)
    subprocess.run(['rm', '-rf', tmp])


for s in sides:                                        # crop box = union of the hand's alpha boxes (square), as in dex_data
    fs = sorted(glob.glob(f"{d['heat']}/{s}_*.png"))
    box = None
    for f in fs[::10]:
        bb = Image.open(f).getchannel('A').getbbox()
        if bb: box = bb if box is None else (min(box[0], bb[0]), min(box[1], bb[1]), max(box[2], bb[2]), max(box[3], bb[3]))
    cx, cy, h = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2, max(box[2] - box[0], box[3] - box[1]) * 1.08 / 2
    crop = (int(cx - h), int(cy - h), int(cx + h), int(cy + h))

    def card(f):
        im = Image.open(f).crop(crop); c = Image.new('RGB', im.size, (255, 255, 255)); c.paste(im, mask=im.getchannel('A')); return c
    encode([card(f) for f in fs[:n]], f'{out}/heat_{s}.mp4', 256)

if '--sim-frames' in sys.argv:
    encode([Image.open(f).convert('RGB') for f in sorted(glob.glob(f"{d['sim']}/*.png"))[:n]], f'{out}/sim.mp4', 720)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', f'{out}/sim.mp4', '-frames:v', '1', '-q:v', '4', f'{out}/sim_poster.jpg'], check=True)
if '--video' in sys.argv:
    v = sys.argv[sys.argv.index('--video') + 1]
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', v, '-vf', 'scale=480:-2', '-r', '16', '-c:v', 'libx264', '-crf', '20', '-g', '4',
                    '-pix_fmt', 'yuv420p', '-an', '-movflags', '+faststart', f'{out}/egospace.mp4'], check=True)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', f'{out}/egospace.mp4', '-frames:v', '1', '-q:v', '4', f'{out}/poster.jpg'], check=True)
json.dump(dict(n=n, sides=sides, prompt=d.get('prompt'),
               share={s: [None if np.isnan(r).any() else [round(float(x), 3) for x in r] for r in sh[s][:n]] for s in sides}),
          open(f'{out}/plots.json', 'w'), separators=(',', ':'))
print(name, 'frames', n, 'sides', sides, 'fps', round(fps, 3))
