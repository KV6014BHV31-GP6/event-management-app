"""Practical desk set. Dimensions in metres, front of actor is negative Y."""
import math
import bpy
from mathutils import Vector

DESK = .716
PHONE = (.069, .146, .0084)
PAGE = (.178, .223, .0006)

def finish(name, color, rough=.55, metal=0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*color, 1)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    for key, value in [("Base Color", (*color, 1)), ("Roughness",rough), ("Metallic",metal)]:
        bsdf.inputs[key].default_value = value
    return m

def wood():
    m = finish("Oiled ash", (.40,.22,.13))
    tree = m.node_tree
    tex = tree.nodes.new("ShaderNodeTexCoord")
    scale = tree.nodes.new("ShaderNodeVectorMath")
    scale.operation = "MULTIPLY"
    scale.inputs[1].default_value = (2,95,70)
    noise = tree.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 1.4
    noise.inputs["Detail"].default_value = 3
    noise.inputs["Distortion"].default_value = .36
    ramp = tree.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (.21,.104,.058,1)
    ramp.color_ramp.elements[1].color = (.52,.332,.200,1)
    for source, dest in [(tex.outputs["Object"],scale.inputs[0]),(scale.outputs[0],noise.inputs["Vector"]),
        (noise.outputs["Fac"],ramp.inputs[0]),(ramp.outputs[0],tree.nodes["Principled BSDF"].inputs["Base Color"])]:
        tree.links.new(source,dest)
    return m

def box(name, size, pos, material, radius=0, parent=None):
    bpy.ops.mesh.primitive_cube_add(size=1)
    ob = bpy.context.object
    ob.name = name
    ob.dimensions = size
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    ob.parent = parent
    ob.location = pos
    ob.data.materials.append(material)
    if radius:
        bevel = ob.modifiers.new("Soft edge", "BEVEL")
        bevel.width = radius
        bevel.segments = 4
        ob.modifiers.new("Face normals","WEIGHTED_NORMAL")
    return ob

def empty(name):
    ob = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(ob)
    ob.empty_display_size = .025
    return ob

def lettering(parent, label, size, pos, mat):
    data = bpy.data.curves.new(label,"FONT")
    data.body, data.size = label, size
    data.align_x = "LEFT"
    ob = bpy.data.objects.new(label,data)
    bpy.context.collection.objects.link(ob)
    ob.parent, ob.location = parent, pos
    ob.data.materials.append(mat)

def look(ob, point):
    ob.rotation_euler = (Vector(point)-ob.location).to_track_quat("-Z","Y").to_euler()

def camera(name, pos, target, lens):
    bpy.ops.object.camera_add(location=pos)
    ob = bpy.context.object
    ob.name, ob.data.lens = name, lens
    look(ob,target)
    return ob

def softbox(name, pos, target, color, energy, size):
    bpy.ops.object.light_add(type="AREA",location=pos)
    ob = bpy.context.object
    ob.name = name
    ob.data.energy, ob.data.color, ob.data.size = energy, color, size
    ob.data.shape = "DISK"
    look(ob,target)

def stage(scene):
    ash = wood()
    teal = finish("Patina",(.055,.125,.126))
    felt = finish("Graphite felt",(.056,.063,.059),.92)
    card = finish("Cotton stock",(.88,.83,.71),.84)
    ink = finish("Printed ink",(.048,.068,.07))
    case = finish("Petrol enamel",(.037,.119,.150),.35,.47)
    glass = finish("Optical glass",(.010,.018,.026),.14,.38)
    box("Tabletop",(1.64,.76,.032),(0,-.548,DESK-.016),ash,.008)
    box("Upholstered seat",(.43,.40,.064),(0,.025,.423),teal,.032)
    box("Upholstered back",(.421,.055,.312),(0,.165,.64),teal,.027)
    box("Plaster",(6,.08,3),(0,1.50,1.4),finish("Morning wall",(.34,.408,.37)))
    box("Studio floor",(6,6,.04),(0,0,-.030),finish("Stone",(.202,.215,.193)))
    for i in range(15):
        box("Oak screen",(.026,.032,2.8),(-1.43+i*.072,1.439,1.39),ash,.004)
    box("Reading mat",(.75,.41,.003),(0,-.435,DESK+.0015),felt,.0014)
    deck = DESK+.003
    box("Phone rest",(.051,.114,.018),(-.112,-.321,deck+.009),felt,.006)
    box("Folio covers",(.163,.201,.010),(.130,-.350,deck+.005),teal,.002)
    box("Folio leaves",(.158,.196,.005),(.130,-.350,deck+.0125),card,.0006)
    phone = empty("Phone")
    # Camera sees the enamel back. The display turns toward the participant.
    box("Handset",PHONE,(0,0,0),case,.0038,phone)
    box("Display glass",(.065,.140,.0008),(0,0,-.0042),glass,.00038,phone)
    box("Camera surround",(.020,.035,.0025),(-.020,.048,.0053),case,.0011,phone)
    for y in [.041,.056]:
        bpy.ops.mesh.primitive_cylinder_add(vertices=32,radius=.0056,depth=.0018)
        lens = bpy.context.object
        lens.name, lens.parent, lens.location = "Lens", phone, (-.020,y,.0071)
        lens.data.materials.append(glass)
    sheet = empty("Sheet")
    box("Sample sheet",PAGE,(0,0,0),card,.00023,sheet)
    lettering(sheet,"SAMPLE",.008,(-.072,.074,.00036),ink)
    lettering(sheet,"Supporting document",.007,(-.072,.054,.00036),ink)
    for i,length in enumerate([.126,.113,.119,.076,.094]):
        box("Printed rule",(length,.00055,.00005),(-.071+length/2,.030-i*.013,.00034),ink,parent=sheet)
    main = camera("Participant / medium",(.21,-1.96,1.35),(0,-.16,.954),54)
    insert = camera("Hands / insert",(.21,-1.08,1.25),(0,-.305,.785),45)
    scene.camera = main
    for frame, cam, name in [(0,main,"Look"),(32,insert,"Grip"),(94,main,"Read"),(232,insert,"Set down"),(307,main,"Settle")]:
        scene.timeline_markers.new(name,frame=frame).camera = cam
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (.67,.75,.85,1)
    bg.inputs["Strength"].default_value = .16
    softbox("Window",(-1.25,-.87,2.06),(0,-.04,1.0),(1,.86,.73),76,.96)
    softbox("Bounce",(.95,-.5,1.45),(0,0,1),(.76,.85,1),19,1.08)
    softbox("Hair light",(.55,.65,1.96),(0,.05,1),(1,.81,.63),66,.78)
    return phone, sheet
