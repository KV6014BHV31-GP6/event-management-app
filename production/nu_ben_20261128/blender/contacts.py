"""Evaluated skin contact and support-plane evidence at named review frames."""
import argparse
import json
import math
import sys
from pathlib import Path
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree
sys.path.insert(0,str(Path(__file__).resolve().parent))
from set import DESK, PHONE, PAGE
from performance import prop_frame

p=argparse.ArgumentParser()
p.add_argument("--out",type=Path,required=True)
p.add_argument("--all",action="store_true",help="Measure all 330 consecutive frames")
a=p.parse_args(sys.argv[sys.argv.index("--")+1:])
review=json.loads(Path(__file__).resolve().parents[1].joinpath("contact-review.json").read_text())
frames=list(range(330)) if a.all else sorted(map(int,review["frames"]))
scene=bpy.context.scene
body=bpy.data.objects["Participant"]
rig=bpy.data.objects["Participant.Rig"]
def signed_box(p,half):
    d=[abs(v)-h for v,h in zip(p,half)]
    return math.sqrt(sum(max(0,v)**2 for v in d))+min(0,max(d))

def mm(value):
    return round(value*1000,3)

def geometry(ob):
    return [ob.matrix_world@v.co for v in ob.data.vertices], [tuple(face.vertices) for face in ob.data.polygons]

rows=[]
obstacles=["Handset","Sample sheet","Tabletop","Reading mat","Phone rest","Folio covers","Folio leaves"]
trim=[o.name for o in bpy.data.objects if o.parent and o.parent.name=="Phone" and o.name!="Handset"]
garment=next(ob for ob in bpy.data.objects if ob.name.endswith(".female_elegantsuit01"))
for f in frames:
    scene.frame_set(f)
    deps=bpy.context.evaluated_depsgraph_get()
    skin=body.evaluated_get(deps)
    rig_eval=rig.evaluated_get(deps)
    world,faces=geometry(skin)
    # Masks remove hidden clothing/body helper faces. Inspect rendered mesh topology.
    groups={g.index:g.name for g in skin.vertex_groups}
    verts={"R":{},"L":{}}
    for v in skin.data.vertices:
        weights=sorted(v.groups,key=lambda g:g.weight,reverse=True)
        for g in weights:
            name=groups[g.group]
            if g.weight>.10 and name.endswith((".R",".L")) and name.startswith(("finger","wrist","metacarpal")):
                verts[name[-1:]][v.index]=name
                break
    row={"frame":f,"camera":scene.camera.name,"hands":{}}
    trees={}
    for name in obstacles+trim:
        v,polys=geometry(bpy.data.objects[name].evaluated_get(deps))
        trees[name]=BVHTree.FromPolygons(v,polys)
    v,polys=geometry(garment.evaluated_get(deps))
    sleeve_tree=BVHTree.FromPolygons(v,polys)
    row["wardrobeIntersections"]={name:len(sleeve_tree.overlap(tree)) for name,tree in trees.items()}
    for side,root,mesh,size in [("R","Phone","Handset",PHONE),("L","Sheet","Sample sheet",PAGE)]:
        hand=verts[side]
        if len(hand)<80:
            raise RuntimeError("Evaluated skin vertex group missing: "+side)
        prop=bpy.data.objects[root].evaluated_get(deps)
        inv=prop.matrix_world.inverted()
        local={i:inv@world[i] for i in hand}
        half=[s*.5 for s in size]
        distances={i:signed_box(v,half) for i,v in local.items()}
        prop_tree=trees[mesh]
        hand_faces=[face for face in faces if all(i in hand for i in face)]
        skin_tree=BVHTree.FromPolygons(world,hand_faces)
        overlap=skin_tree.overlap(prop_tree)
        grip={}
        for digit in range(1,6):
            name=f"finger{digit}-3.{side}"
            pad=[i for i,n in hand.items() if n==name]
            if not pad:
                raise RuntimeError("Tip vertices missing: "+name)
            bone=rig_eval.pose.bones[name]
            chain=[rig_eval.pose.bones[f"finger{digit}-{i}.{side}"] for i in (1,2,3)]
            segments=[(b.tail-b.head).normalized() for b in chain]
            grip[str(digit)]={"minSkinGapMm":mm(min(distances[i] for i in pad)),
                "jointBendDeg":[round(math.degrees(a.angle(b)),1) for a,b in zip(segments,segments[1:])],
                "boneTailLocalMm":[mm(x) for x in inv@(rig_eval.matrix_world@bone.tail)]}
        table=[world[i].z-DESK for i in hand if -.928<=world[i].y<=-.168]
        pos,quat=prop_frame(f,side,DESK)
        row["hands"][side]={"vertices":len(hand),"digits":grip,"minBodyBoxMm":mm(min(distances.values())),
            "minDeskMm":mm(min(table)) if table else None,
            "intersectingSkinFaces":len({s for s,t in overlap}),
            "supportCrossings":{name:len(skin_tree.overlap(trees[name])) for name in obstacles[2:]},
            "otherPropCrossings":{name:len(skin_tree.overlap(trees[name])) for name in
                [("Sample sheet" if side=="R" else "Handset"),*trim]},
            "worldCenterMm":[mm(x) for x in prop.matrix_world.translation],
            "centerVsAuthoredMm":mm((pos-prop.matrix_world.translation).length)}
    rows.append(row)
(a.out/"contacts.json").write_text(json.dumps({"blender":bpy.app.version_string,"rows":rows,
    "method":"Evaluated skin vertices, BVH surface overlap with handset and sheet, oriented box signed distance. Review garment, prop trim and surface normals separately."},indent=2))
summary={"framesMeasured":len(rows),"crossingFrames":[],"hold":{}}
for row in rows:
    if any(row["wardrobeIntersections"].values()) or any(
            h["intersectingSkinFaces"] or any(h["supportCrossings"].values()) or any(h["otherPropCrossings"].values())
            for h in row["hands"].values()):
        summary["crossingFrames"].append(row["frame"])
for side,prop in [("R","phone"),("L","paper")]:
    lo,hi=review["contactWindows"][prop]
    held=[row["hands"][side] for row in rows if lo<=row["frame"]<hi]
    digits={}
    for digit in held[0]["digits"]:
        values=[h["digits"][digit] for h in held]
        ref=Vector(values[0]["boneTailLocalMm"])
        digits[digit]={"skinGapRangeMm":[min(v["minSkinGapMm"] for v in values),max(v["minSkinGapMm"] for v in values)],
            "maxLocalTipDriftMm":round(max((Vector(v["boneTailLocalMm"])-ref).length for v in values),3)}
    summary["hold"][prop]={"sampledHeldFrames":len(held),"digits":digits}
summary["status"]="CROSSINGS_DETECTED" if summary["crossingFrames"] else "NO_TESTED_SURFACE_CROSSINGS"
(a.out/"contact-summary.json").write_text(json.dumps(summary,indent=2))
if summary["crossingFrames"]:
    raise RuntimeError("Contact intersections. Inspect contact-summary.json and contacts.json")
