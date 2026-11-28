"""Render the pinned articulated scene with measured EEVEE and OIDN settings."""
import argparse
import datetime
import hashlib
import json
import sys
import time
from pathlib import Path
import bpy

p=argparse.ArgumentParser()
p.add_argument('--out',type=Path,required=True)
p.add_argument('--frames',required=True)
p.add_argument('--percent',type=int,default=100)
p.add_argument('--samples',type=int,default=32)
a=p.parse_args(sys.argv[sys.argv.index('--')+1:])
frames=[]
for item in a.frames.split(','):
    ends=list(map(int,item.split('-')))
    if len(ends)>2 or ends[0]>ends[-1]:p.error('Invalid frame range')
    frames.extend(range(ends[0],ends[-1]+1))
if not frames or len(set(frames))!=len(frames) or min(frames)<0 or max(frames)>329:
    p.error('Use distinct frames within 0..329')
if not 1<=a.percent<=100 or a.samples<1:p.error('Invalid render settings')
if any((a.out/f'{frame:04d}.png').exists() for frame in frames):
    raise RuntimeError('Preserve existing frames; choose a new attempt')
scene=bpy.context.scene
scene.render.engine='BLENDER_EEVEE'
scene.eevee.taa_render_samples=a.samples
scene.render.resolution_percentage=a.percent
scene.render.use_compositing=True
tree=bpy.data.node_groups.new('NU actor denoise','CompositorNodeTree')
tree.interface.new_socket(name='Image',in_out='OUTPUT',socket_type='NodeSocketColor')
scene.compositing_node_group=tree
scene.view_layers[0].use_pass_normal=True
scene.view_layers[0].use_pass_diffuse_color=True
layers=tree.nodes.new('CompositorNodeRLayers')
denoise=tree.nodes.new('CompositorNodeDenoise')
output=tree.nodes.new('NodeGroupOutput')
tree.links.new(layers.outputs['Image'],denoise.inputs['Image'])
tree.links.new(layers.outputs['Normal'],denoise.inputs['Normal'])
tree.links.new(layers.outputs['Diffuse Color'],denoise.inputs['Albedo'])
tree.links.new(denoise.outputs['Image'],output.inputs['Image'])
receipt=dict(status='RUNNING',blender=bpy.app.version_string,engine=scene.render.engine,
    sourceScriptSha256=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
    sourceScene=bpy.data.filepath,sourceSceneSha256=hashlib.sha256(Path(bpy.data.filepath).read_bytes()).hexdigest(),
    geometryChanged=False,denoising='Compositor OIDN with normal and diffuse-color passes',
    samples=a.samples,percent=a.percent,threads=scene.render.threads,
    requestedFrames=frames,completed=[],started=datetime.datetime.now(datetime.timezone.utc).isoformat())
def record():
    tmp=a.out/'render-receipt.tmp'
    tmp.write_text(json.dumps(receipt,indent=2),encoding='utf8')
    tmp.replace(a.out/'render-receipt.json')
record()
for frame in frames:
    if (a.out/'stop.request').exists():
        receipt['status']='STOPPED_BETWEEN_FRAMES';record();raise SystemExit(130)
    scene.frame_set(frame)
    target=a.out/f'{frame:04d}.png'
    scene.render.filepath=str(target)
    start=time.monotonic()
    bpy.ops.render.render(write_still=True)
    receipt['completed'].append(dict(frame=frame,seconds=time.monotonic()-start,
        sha256=hashlib.sha256(target.read_bytes()).hexdigest()))
    record()
receipt.update(status='EXITED',finished=datetime.datetime.now(datetime.timezone.utc).isoformat())
record()
