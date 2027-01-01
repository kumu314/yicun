"""Build the original, editable Yicun v2 artwork and its browser exports."""

import json
import math
import os
from pathlib import Path

import bpy
from mathutils import Matrix


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public" / "assets" / "v2"
OUTPUT.mkdir(parents=True, exist_ok=True)
COURTYARD = json.loads(os.environ["YICUN_YARD"])
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 60
scene.frame_end = 60


def collection(name):
    group = bpy.data.collections.new(name)
    scene.collection.children.link(group)
    return group


def pigment(name, value, roughness=0.86, metallic=0):
    def linear(i):
        x = int(value[i:i + 2], 16) / 255
        return x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4
    rgba = (*[linear(i) for i in (0, 2, 4)], 1)
    material = bpy.data.materials.new(name)
    material.diffuse_color = rgba
    material.use_nodes = True
    shader = material.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = rgba
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Metallic"].default_value = metallic
    return material


coat = pigment("dyed-indigo", "3e615e")
fold = pigment("dark-indigo", "284542")
ink = pigment("lamp-black", "282f2b")
wicker = pigment("split-bamboo", "a18a5e")
cloth = pigment("unbleached-linen", "c8b08a")
cinnabar = pigment("cinnabar-lacquer", "a14732")
steel = pigment("forged-steel", "c3d4d1", 0.36, 0.35)
edge = pigment("polished-edge", "e4e6d4", 0.4, 0.45)
wood = pigment("weathered-timber", "6b5141")
tile = pigment("green-grey-tiles", "46524f")
stone = pigment("wet-limestone", "898a73")
sand = pigment("courtyard-earth", "c9bd9d")
outside = pigment("mountain-path", "a2a691")


def mesh(name, vertices, faces, art, finish, parent=None):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces)
    data.update()
    data.materials.append(finish)
    obj = bpy.data.objects.new(name, data)
    art.objects.link(obj)
    if parent:
        obj.parent = parent
    return obj


def empty(name, art):
    obj = bpy.data.objects.new(name, None)
    art.objects.link(obj)
    return obj


def box(name, center, size, art, finish, parent=None):
    x, y, z = center
    a, b, c = [k * 0.5 for k in size]
    vertices = [(x + i * a, y + j * b, z + k * c) for k in (-1, 1)
                for i, j in [(-1, -1), (1, -1), (1, 1), (-1, 1)]]
    return mesh(name, vertices, [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4),
                (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], art, finish, parent)


body_art = collection("行者 · 人形与动作")
armature = bpy.data.armatures.new("Traveller skeleton")
rig = bpy.data.objects.new("traveller_rig", armature)
body_art.objects.link(rig)
bpy.context.view_layer.objects.active = rig
rig.select_set(True)
rig.show_in_front = True
bpy.ops.object.mode_set(mode="EDIT")


def bone(name, head, tail, parent=None):
    joint = armature.edit_bones.new(name)
    joint.head = head
    joint.tail = tail
    if parent:
        joint.parent = armature.edit_bones[parent]


bone("root", (0, 0, 0), (0, 0, 0.15))
bone("hips", (0, 0, 0.68), (0, 0, 0.91), "root")
bone("spine", (0, 0, 0.91), (0, 0, 1.23), "hips")
bone("head", (0, 0, 1.28), (0, 0, 1.6), "spine")
for side, sign in [("L", -1), ("R", 1)]:
    x = sign * 0.13
    shoulder, elbow, wrist = (sign * 0.23, 0, 1.19), (sign * 0.31, -0.04, 1.04), (sign * 0.29, -0.22, 1.03)
    bone("thigh." + side, (x, 0, 0.72), (x, 0, 0.39), "hips")
    bone("shin." + side, (x, 0, 0.39), (x, -0.02, 0.12), "thigh." + side)
    bone("upper." + side, shoulder, elbow, "spine")
    bone("fore." + side, elbow, wrist, "upper." + side)
    bone("hand." + side, wrist, (wrist[0], -0.31, wrist[2]), "fore." + side)
bpy.ops.object.mode_set(mode="OBJECT")


def skin(obj, joint):
    obj.parent = rig
    group = obj.vertex_groups.new(name=joint)
    group.add(list(range(len(obj.data.vertices))), 1, "REPLACE")
    obj.modifiers.new("Skeleton", "ARMATURE").object = rig
    return obj


from runpy import run_path

# #71 人物几何源入口：默认 art/traveller_model.py；YICUN_TRAVELLER_MODEL 指向其他 .py 时
# 整体替换人物几何（build_traveller 签名不变：body_art, rig, mesh, skin, pigment,
# coat, fold, ink, cloth, cinnabar）。指向 .glb 的直通替换由 build-art.mjs 在导出后处理，
# 不进 Blender 构建。骨骼、挂点、8 组动作由本文件主体创建，替换源只提供几何。
model_override = os.environ.get("YICUN_TRAVELLER_MODEL", "")
if model_override.endswith(".py"):
    model_path = Path(model_override)
    build_traveller = run_path(str(model_path if model_path.is_absolute() else ROOT / model_path))["build_traveller"]
else:
    build_traveller = run_path(str(ROOT / "art" / "traveller_model.py"))["build_traveller"]
build_traveller(body_art, rig, mesh, skin, pigment, coat, fold, ink, cloth, cinnabar)

for side, sign in [("L", -1), ("R", 1)]:
    socket = empty("weapon_socket_" + side.lower(), body_art)
    socket.parent = rig
    socket.parent_type = "BONE"
    socket.parent_bone = "hand." + side
    bpy.context.view_layer.update()
    socket.matrix_world = Matrix.Translation((sign*.29, -.255, 1.037))


upper = ("spine", "head", "upper.R", "fore.R", "upper.L", "fore.L")
lower = ("thigh.L", "thigh.R", "shin.L", "shin.R")
rig.animation_data_create()
clips = []


refine_acting = run_path(str(ROOT / "art" / "traveller_motion.py"))["refine_blender"]


def animate(name, joints, poses):
    action = bpy.data.actions.new(name)
    action.use_fake_user = True
    rig.animation_data.action = action
    for frame, pose in poses:
        for name in joints:
            joint = rig.pose.bones[name]
            joint.rotation_mode = "XYZ"
            joint.rotation_euler = pose.get(name, (0, 0, 0))
            joint.keyframe_insert(data_path="rotation_euler", frame=frame, group=name)
    refine_acting(action.name, poses[0][0], poses[-1][0], rig, scene)
    clips.append(action)


animate("idle", upper, [(1, {}), (31, {"spine": (.035, 0, 0), "head": (-.035, 0, 0)}), (61, {})])
walk_a = {"thigh.L": (.55, 0, 0), "thigh.R": (-.4, 0, 0), "shin.R": (.46, 0, 0)}
walk_b = {"thigh.R": (.55, 0, 0), "thigh.L": (-.4, 0, 0), "shin.L": (.46, 0, 0)}
animate("step", lower, [(1, {}), (9, walk_a), (17, {}), (25, walk_b), (33, {})])
draw = {"upper.R": (-.49, .02, -.33), "fore.R": (.2, .18, -.08), "spine": (-.12, 0, .11)}
lunge = {"upper.R": (.72, -.1, .45), "fore.R": (-.54, 0, 0), "spine": (.17, 0, -.08)}
animate("spear_thrust", upper, [(1, {}), (8, draw), (12, lunge), (16, lunge), (39, {})])
cut = {"upper.R": (.42, -.17, .65), "fore.R": (.41, 0, -.3), "spine": (.06, .2, -.13)}
animate("sword_cut", upper, [(1, {}), (5, draw), (8, cut), (11, cut), (26, {})])
animate("sword_parry", upper, [(1, {}), (4, {"upper.R": (.45, 0, -.55), "fore.R": (.6, .22, 0)}), (7, cut), (15, {})])
animate("whip_cast", upper, [(1, {}), (8, draw), (11, cut), (15, lunge), (39, {})])
bow_draw = {"upper.L": (.48, .11, -.5), "fore.L": (-.53, 0, 0),
            "upper.R": (.32, .38, -.44), "fore.R": (.92, -.15, .26)}
animate("bow_draw", upper, [(1, {}), (13, bow_draw), (19, lunge), (44, {})])
animate("hit", upper, [(1, {}), (3, {"spine": (-.26, 0, -.15), "head": (-.18, 0, 0)}), (15, {})])
rig.animation_data.action = None
for clip in clips:
    track = rig.animation_data.nla_tracks.new()
    track.strips.new(clip.name, 1, clip)
    track.name = clip.name


arms_art = collection("兵器 · 握把原点")
sword = empty("sword", arms_art)
box("sword_grip", (0, -.03, 0), (.058, .24, .058), arms_art, ink, sword)
box("sword_guard", (0, -.135, 0), (.235, .038, .074), arms_art, cinnabar, sword)
blade_points = [(-.071, -.15), (.071, -.15), (.054, -.92), (0, -1.066), (-.054, -.92)]
vertices = [(x, y, z) for z in (-.014, .014) for x, y in blade_points]
mesh("sword_forged_blade", vertices, [(0, 1, 2, 3, 4), (9, 8, 7, 6, 5)] +
     [(i, i+5, (i+1)%5+5, (i+1)%5) for i in range(5)], arms_art, steel, sword)
mesh("sword_ridge", [(0,-.16,.018),(.014,-.21,.016),(0,-1.051,.016),(-.014,-.21,.016)],
     [(0,1,2,3)], arms_art, edge, sword)
spear = empty("spear", arms_art)
box("spear_shaft", (0,-1.06,0), (.035, 2.86, .035), arms_art, wood, spear)
box("spear_tassel", (0,-2.43,-.067), (.09, .10, .158), arms_art, cinnabar, spear)
mesh("spear_leaf", [(-.079,-2.49,0), (0,-2.82,0), (.079,-2.49,0),
                     (0,-2.51,.032), (0,-2.51,-.032)],
     [(0,1,3),(1,2,3),(2,0,3),(1,0,4),(2,1,4),(0,2,4)], arms_art, edge, spear)


def tube(name, rings, art, finish, parent=None):
    # Square-section tube through axis-aligned rings, same corner order as box().
    # rings: list of ((cx, cy, cz), half) travelling along the section normal.
    vertices = []
    for (cx, cy, cz), a in rings:
        vertices.extend([(cx - a, cy, cz - a), (cx + a, cy, cz - a),
                         (cx + a, cy, cz + a), (cx - a, cy, cz + a)])
    faces = [(3, 2, 1, 0)] if len(rings) > 1 else []
    for line in range(len(rings) - 1):
        base = line * 4
        faces.extend([(base + 0, base + 1, base + 5, base + 4),
                      (base + 1, base + 2, base + 6, base + 5),
                      (base + 2, base + 3, base + 7, base + 6),
                      (base + 3, base + 0, base + 4, base + 7)])
    end = (len(rings) - 1) * 4
    faces.append(tuple(range(end, end + 4)))
    return mesh(name, vertices, faces, art, finish, parent)


# 软鞭：木柄 + 灯黑皮绳（收势微弯的单根弧管）+ 钢梢。握把原点，鞭身沿 -Y。
whip = empty("whip", arms_art)
box("whip_grip", (0,-.11,0), (.036,.26,.036), arms_art, wood, whip)
box("whip_pommel", (0,.03,0), (.046,.028,.046), arms_art, cinnabar, whip)
box("whip_ferrule", (0,-.254,0), (.05,.024,.05), arms_art, cinnabar, whip)
whip_rings = []
for step in range(13):
    u = 1 - step / 12          # 沿 +Y 行进（梢→柄），端盖绕向与 box() 一致
    y = -.28 - 1.32 * u
    cx, cz = .2 * u * u, .045 * math.sin(u * math.pi)
    whip_rings.append(((cx, y, cz), .015 - .0085 * u))
tube("whip_rope", whip_rings, arms_art, ink, whip)
tip_x, tip_y, tip_z = whip_rings[0][0]
mesh("whip_tip", [(tip_x-.0065, tip_y, tip_z-.0065), (tip_x+.0065, tip_y, tip_z-.0065),
                  (tip_x+.0065, tip_y, tip_z+.0065), (tip_x-.0065, tip_y, tip_z+.0065),
                  (tip_x, tip_y-.13, tip_z)],
     [(0,1,4),(1,2,4),(2,3,4),(3,0,4)], arms_art, edge, whip)

# 弓：竹胎弧形弓臂（弓腹朝 -Y 射向）+ 弦 + 握把缠绳。握把原点，弓臂沿 Blender Z（导出后竖直）。
bow = empty("bow", arms_art)
bow_rings = []
for step in range(13):
    u = step / 12
    z = -.72 + 1.44 * u
    cy = .10 - .17 * (1 - (z / .72) ** 2)
    bow_rings.append(((0, cy, z), .011 + .011 * (1 - abs(z) / .72)))
tube("bow_stave", bow_rings, arms_art, wicker, bow)
box("bow_string", (0,.098,0), (.006,.014,1.38), arms_art, cloth, bow)
box("bow_grip_wrap", (0,-.052,0), (.052,.14,.054), arms_art, ink, bow)
for sign in (-1, 1):
    box("bow_nock", (0,.104, sign*.706), (.03,.046,.048), arms_art, ink, bow)


yard_art = collection("山道驿站 · 米制场景")


def yard_box(name, x, y, z, w, h, d, finish):
    return box(name, (x, -z, y), (w, d, h), yard_art, finish)


size = COURTYARD["yard"]
yard_box("mountain-road", 0,-.32,0,120,.45,110,outside)
yard_box("courtyard", 0,-.085,0,size["maxX"]-size["minX"],.17,size["maxZ"]-size["minZ"],sand)
for obstacle in COURTYARD["obstacles"]:
    (x, z, w, h, d) = [obstacle[k] for k in ("x","z","width","height","depth")]
    yard_box(obstacle["id"], x,h*.5,z,w,h,d,wood if h > 2 else stone)
    if h > 2:
        for y in (.19, 2.49):
            yard_box("column_band", x,y,z,w+.055,.10,d+.055,ink)
    else:
        for step in range(7):
            yard_box("wall_coping", x,h,z-d/2+(step+.5)*d/7,w+.12,.065,d/7-.011,tile)

yard_box("portico-beam", 0,2.91,3.9,5.65,.28,.66,wood)
yard_box("roof-ridge", 0,3.53,3.9,6.26,.17,.20,ink)
for side in (-1, 1):
    for row in range(5):
        z = 3.9 + side * (.13 + row * .195)
        y = 3.48 - row * .081
        yard_box("tiled_eave", 0,y,z,5.96+row*.075,.105,.22,tile)
    for row in range(11):
        yard_box("path_marker", side*2.86,.008,-5+row*.92,.145,.018,.54,stone)
    x = side * 1.59
    yard_box("lantern_cord", x,2.58,3.54,.025,.47,.025,wood)
    yard_box("lantern", x,2.26,3.54,.258,.37,.248,cinnabar)
    for y in (2.07,2.43):
        yard_box("lantern_cap", x,y,3.54,.288,.044,.275,ink)

mountains = [pigment("ground-ink", "566d64"), pigment("dilute-ink", "6c8277"), pigment("mist-ink", "90a094")]
for ring, finish in enumerate(mountains):
    count = 10 + 2 * ring
    radius = 20 + 8 * ring
    for i in range(count):
        yaw = i * math.tau / count + ring*.18
        r = radius + 3 * math.sin(i*2.2+ring)
        cx, cz = math.sin(yaw)*r, math.cos(yaw)*r
        w = 6.5 + (i%4)*1.51
        h = 5.8 + (i*7%11)*.51 + ring*1.1
        profile = [(-1, 0), (-.66, .3), (-.39, .61), (-.15, .56),
                   (.1, .98), (.31, .79), (.54, .46), (.73, .35), (1, 0)]
        vertices = [(cx+math.cos(yaw)*w*u, -(cz-math.sin(yaw)*w*u)+(.6*level), level*h-.45)
                    for u, level in profile]
        vertices.extend([(cx,-cz-4,-.51), (cx,-cz+3,-.51)])
        faces = [(j,j+1,len(profile)) for j in range(len(profile)-1)]
        faces.extend((j+1,j,len(profile)+1) for j in range(len(profile)-1))
        mesh(f"ink_ridge_{ring}_{i}", vertices, faces, yard_art, finish)


def export(objects, path, with_animation=False):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    settings = {
        "filepath": str(OUTPUT / path), "export_format": "GLB", "use_selection": True,
        "export_animations": with_animation, "export_animation_mode": "NLA_TRACKS",
        "export_apply": False, "export_yup": True,
    }
    keys = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    bpy.ops.export_scene.gltf(**{key: value for key, value in settings.items() if key in keys})


def batch(name, objects, art, with_skin=False):
    vertices, faces, bindings, smoothing = [], [], {}, []
    for obj in objects:
        offset = len(vertices)
        vertices.extend(tuple(obj.matrix_world @ vertex.co) for vertex in obj.data.vertices)
        faces.extend(tuple(offset + value for value in face.vertices) for face in obj.data.polygons)
        if with_skin:
            smoothing.extend(face.use_smooth for face in obj.data.polygons)
            for vertex in obj.data.vertices:
                for influence in vertex.groups:
                    joint = obj.vertex_groups[influence.group].name
                    if influence.weight > 0:
                        bindings.setdefault((joint, influence.weight), []).append(offset + vertex.index)
    merged = mesh(name, vertices, faces, art, objects[0].data.materials[0])
    if with_skin:
        merged.parent = rig
        merged.modifiers.new("Skeleton", "ARMATURE").object = rig
        for (joint, weight), indices in bindings.items():
            group = merged.vertex_groups.get(joint) or merged.vertex_groups.new(name=joint)
            group.add(indices, weight, "REPLACE")
        for poly, smooth in zip(merged.data.polygons, smoothing):
            poly.use_smooth = smooth
    return merged


bpy.context.view_layer.update()
runtime = collection("导出批次")
body_batches = {}
for obj in body_art.objects:
    if obj.type == "MESH":
        body_batches.setdefault(obj.data.materials[0].name, []).append(obj)
character = [obj for obj in body_art.objects if obj.type != "MESH"]
character += [batch(name, objects, runtime, True) for name, objects in body_batches.items()]
export(character, "traveller.glb", True)
character_scene = bpy.data.scenes.new("Traveller")
character_scene.collection.children.link(body_art)
character_scene.render.fps = scene.render.fps
character_scene.frame_end = scene.frame_end
# libraries.write alone stores data, not an active UI scene: opening such a
# file in Blender silently creates an unrelated empty scene. Save a clean
# character project in a second headless process before resuming the yard build.
import subprocess
import tempfile
with tempfile.TemporaryDirectory(prefix="yicun-character-") as tmp:
    lib = Path(tmp) / "character-library.blend"
    bpy.data.libraries.write(str(lib), {character_scene}, compress=True)
    subprocess.run([bpy.app.binary_path, "--background", "--threads", "1",
                    "--factory-startup", "--python-exit-code", "1", "--python",
                    str(ROOT / "art" / "save_traveller_scene.py"), "--", str(lib),
                    str(ROOT / "art" / "traveller.blend")], check=True)
bpy.data.scenes.remove(character_scene)
if os.environ.get("YICUN_CHARACTER_ONLY") == "1":
    raise SystemExit(0)
export(arms_art.objects, "arms.glb")
# Artist-authored, dependency-free GLB paint pass; does not touch other assets.
from runpy import run_path
run_path(str(ROOT / "art" / "ink_props.py"))["decorate_file"](OUTPUT / "arms.glb", OUTPUT / "arms.glb")

references = {obstacle["id"] for obstacle in COURTYARD["obstacles"]}
references.update(["courtyard", "portico-beam", "roof-ridge"])
station = []
station_batches = {}
for obj in yard_art.objects:
    if obj.name in references:
        station.append(obj)
        continue
    group_name = obj.name.split(".")[0]
    if group_name.startswith("ink_ridge_"):
        group_name = obj.data.materials[0].name
    station_batches.setdefault(group_name, []).append(obj)
station += [batch(name + "-batch", objects, runtime) for name, objects in station_batches.items()]
export(station, "station.glb")
# Independent, metre-space station render master; character-only builds exit above.
run_path(str(ROOT / "art" / "station_architecture.py"))["build"](OUTPUT / "station.glb", COURTYARD)
for obj in list(runtime.objects):
    bpy.data.objects.remove(obj, do_unlink=True)
bpy.data.collections.remove(runtime)

sword.location.x, spear.location.x, whip.location.x, bow.location.x = 2.5, 3.2, 3.9, 4.6
scene.frame_set(1)
bpy.ops.object.select_all(action="DESELECT")
rig.select_set(True)
bpy.context.view_layer.objects.active = rig
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT / "art" / "yicun-v2.blend"), compress=True)
