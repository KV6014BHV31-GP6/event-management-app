"""Build and pack the single MPFB performer from the verified core pack."""
import argparse
import hashlib
import importlib
import json
from pathlib import Path
import sys
import addon_utils
import bpy

p = argparse.ArgumentParser()
for flag in ["out", "assets", "runtime"]:
    p.add_argument("--" + flag, type=Path, required=True)
a = p.parse_args(sys.argv[sys.argv.index("--")+1:])
ledger = json.loads(Path(__file__).resolve().parents[1].joinpath("assets.json").read_text())
pins = {ledger["metadata"]:ledger["metadataSha256"], **ledger["fileSha256"]}
for relative, expected in pins.items():
    if hashlib.sha256((a.assets/relative).read_bytes()).hexdigest()!=expected:
        raise RuntimeError("Asset pin differs: "+relative)
root = (a.out/"user").resolve()
for resource in [bpy.utils.resource_path("USER"), *(bpy.utils.user_resource(k) for k in ["CONFIG","SCRIPTS","DATAFILES","EXTENSIONS"])]:
    if not Path(resource).resolve().is_relative_to(root):
        raise RuntimeError("Blender resource outside attempt: " + resource)
bpy.context.preferences.extensions.repos.new(name="NU actor", module="nu_actor",
    custom_directory=str(a.runtime/"extension-repository"))
pkg = "bl_ext.nu_actor.mpfb"
addon = addon_utils.enable(pkg, default_set=True, persistent=False)
if addon is None or tuple(addon.VERSION) != (2, 0, 18):
    raise RuntimeError("Expected MPFB 2.0.18")
addon.set_preference("mpfb_second_root", str(a.assets))
human_service = importlib.import_module(pkg+".services.humanservice").HumanService
targets = importlib.import_module(pkg+".services.targetservice").TargetService
macro = targets.get_default_macro_info_dict()
macro.update(gender=0., age=.5, race={"asian":1., "caucasian":0., "african":0.})
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete(use_global=False)
actor = human_service.create_human(macro_detail_dict=macro)
actor.name = "Participant"
human_service.set_character_skin(str(a.assets/ledger["skin"]), actor, skin_type="MAKESKIN")
rig = human_service.add_builtin_rig(actor, "default")
rig.name = "Participant.Rig"
for kind, relative in ledger["wear"].items():
    human_service.add_mhclo_asset(str(a.assets/relative), actor, asset_type=kind,
                                  subdiv_levels=0, material_type="MAKESKIN")
bpy.context.view_layer.update()
pictures = [i for i in bpy.data.images if i.source=="FILE" and i.filepath]
image_paths = sorted(Path(bpy.path.abspath(i.filepath)).resolve().relative_to(a.assets).as_posix() for i in pictures)
if any(path not in pins for path in image_paths):
    raise RuntimeError("Unpinned texture: "+str(image_paths))
missing = [i.filepath for i in pictures if not Path(bpy.path.abspath(i.filepath)).is_file()]
if missing:
    raise RuntimeError(str(missing))
bpy.ops.file.pack_all()
if any(not i.packed_file for i in pictures):
    raise RuntimeError("Unpacked image")
def vec(v):
    return [round(x, 6) for x in v]
bones = {b.name: {"head":vec(rig.matrix_world @ b.head_local), "tail":vec(rig.matrix_world @ b.tail_local)}
         for b in rig.data.bones}
(a.out/"actor.json").write_text(json.dumps(dict(bones=bones, macro=macro, images=image_paths,
    blender=bpy.app.version_string, scale=list(rig.scale), world=[list(row) for row in rig.matrix_world]), indent=2))
bpy.ops.wm.save_as_mainfile(filepath=str(a.out/"actor.blend"))
