"""Rebuild the performance from a packed actor.blend on either supported host."""
import argparse
import hashlib
import json
import sys
from pathlib import Path
import bpy
sys.path.insert(0,str(Path(__file__).resolve().parent))
from performance import Skeleton, act
from set import DESK, stage

p = argparse.ArgumentParser()
p.add_argument("--out",type=Path,required=True)
p.add_argument("--seed",type=int,default=2811)
a = p.parse_args(sys.argv[sys.argv.index("--")+1:])
scene = bpy.context.scene
scene.frame_start,scene.frame_end = 0,329
scene.render.fps, scene.render.fps_base = 30,1
scene.render.resolution_x,scene.render.resolution_y = 1920,1080
scene.render.resolution_percentage = 100
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.use_denoising = False
scene.cycles.samples, scene.cycles.seed = 16,a.seed
scene.cycles.use_animated_seed = False
scene.cycles.max_bounces = 5
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGB"
scene.view_settings.view_transform = "AgX"
rig = bpy.data.objects["Participant.Rig"]
if len(rig.data.bones)!=163:
    raise RuntimeError("Expected the default core rig")
rig.location.z += .510 - (rig.matrix_world @ rig.data.bones["upperleg01.R"].head_local).z
bpy.context.view_layer.update()
phone,sheet = stage(scene)
sk = Skeleton(rig)
# Native linear quaternion channels between individually solved frames; no IK history on seek.
bpy.context.preferences.edit.keyframe_new_interpolation_type = "LINEAR"
for frame in range(330):
    act(sk,frame,phone,sheet,DESK)
scene.frame_set(0)
bpy.ops.wm.save_as_mainfile(filepath=str(a.out/"performance.blend"))
source = Path(__file__).resolve().parent
sources = {p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in
    [source/name for name in ("actor.py","build.py","set.py","performance.py")]+[source.parent/"assets.json"]}
(a.out/"build.json").write_text(json.dumps(dict(blender=bpy.app.version_string, seed=a.seed,
    sourceSha256=sources,
    bones=len(rig.data.bones), keyedBones=sorted(sk.last), actorFrames=[0,330], opening=[0,180],
    closing=[180,330], actorIdentity="generic adult participant", shotCameras=[m.name for m in scene.timeline_markers],
    renderer=scene.render.engine, device=scene.cycles.device, denoising=scene.cycles.use_denoising),indent=2))
