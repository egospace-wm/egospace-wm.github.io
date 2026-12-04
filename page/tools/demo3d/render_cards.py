"""Input-condition cards of the geometry demo (= project-video scene 3 cards): head motion, hand motion, initial frame.
Renders one stacked 320x960 frame per clip frame (0-80) with scene3.card_head / card_hands + the first RGB frame.
Usage: python3 render_cards.py <frames_out>   then ffmpeg at 16 fps (see README)."""
import os, sys
from multiprocessing import Pool
VIDEO_TOOLS = os.environ.get('VIDEO_TOOLS', '/DATA2/jc/EgoSpace/page/tools/video')
OUT = os.path.abspath(sys.argv[1]); sys.path.insert(0, VIDEO_TOOLS); os.chdir(VIDEO_TOOLS)
import scene3
from PIL import Image
S, G = 320, 12                                   # card size, white gap between cards


def one(i):
    col = Image.new('RGB', (S, 3 * S + 2 * G), (255, 255, 255))
    for k, im in enumerate([scene3.card_head(float(i)), scene3.card_hands(float(i)), scene3.FRAME0]):
        col.paste(im.resize((S, S), Image.LANCZOS), (0, k * (S + G)))
    col.save(f'{OUT}/{i:03d}.png')


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    with Pool(16) as p: p.map(one, range(81))
