"""Render any inclusive frame range or comma-separated selection, recording wall time."""
import argparse
import json
import sys
import time
from pathlib import Path
import bpy

p = argparse.ArgumentParser()
p.add_argument("--out",type=Path,required=True)
p.add_argument("--frames",required=True,help="Example: 0-179 or 32,61,107")
p.add_argument("--percent",type=int,default=25)
p.add_argument("--samples",type=int,default=8)
a = p.parse_args(sys.argv[sys.argv.index("--")+1:])
frames = []
for item in a.frames.split(","):
    ends = list(map(int,item.split("-")))
    if len(ends)>2 or ends[0]>ends[-1]:
        p.error("Invalid range")
    frames.extend(range(ends[0],ends[-1]+1))
if len(set(frames))!=len(frames) or min(frames)<0 or max(frames)>329:
    p.error("Use distinct frames within 0..329")
if not 1<=a.percent<=100 or a.samples<1:
    p.error("Invalid quality settings")
scene = bpy.context.scene
scene.render.resolution_percentage,scene.cycles.samples = a.percent,a.samples
stats = dict(blender=bpy.app.version_string,device=scene.cycles.device,seed=scene.cycles.seed,
    threads=scene.render.threads, samples=a.samples,percent=a.percent,seconds={})
for frame in frames:
    scene.frame_set(frame)
    scene.render.filepath = str(a.out/f"{frame:04d}.png")
    start = time.monotonic()
    bpy.ops.render.render(write_still=True)
    stats["seconds"][frame] = time.monotonic()-start
    (a.out/"timings.json").write_text(json.dumps(stats,indent=2))
