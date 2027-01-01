"""Rebuild the traveller GLB without Blender by replacing only its skinned meshes.

The main-branch traveller.glb supplies the skeleton, sockets and eight animation
clips. art/traveller_model.py supplies geometry; art/traveller_motion.py supplies
secondary acting. Joint hierarchy, local bind transforms and frame spans are
untouched. Only referenced accessors are packed; skin weights use normalized bytes.
"""
from __future__ import annotations

import argparse
import runpy
import json
import struct
import sys
import types
from pathlib import Path

import numpy as np


class Vector(np.ndarray):
    def __new__(cls, values):
        return np.asarray(values, dtype=float).view(cls)

    def normalized(self):
        return self / np.linalg.norm(self)

    def cross(self, other):
        return Vector(np.cross(self, other))

    @property
    def z(self):
        return self[2]


mathutils = types.ModuleType("mathutils")
mathutils.Vector = Vector
sys.modules["mathutils"] = mathutils


def pigment_hex(materials, name, value, roughness=.86, metallic=0):
    rgb = [int(value[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    linear = [c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in rgb]
    materials[name] = {
        "name": name,
        "doubleSided": True,
        "pbrMetallicRoughness": {
            "baseColorFactor": linear + [1],
            "metallicFactor": metallic,
            "roughnessFactor": roughness,
        },
    }
    return name


def parse_glb(raw: bytes):
    magic, version, length = struct.unpack_from("<4sII", raw, 0)
    if magic != b"glTF" or version != 2 or length != len(raw):
        raise ValueError("Input is not a valid GLB 2.0 file")
    json_size, json_type = struct.unpack_from("<II", raw, 12)
    if json_type != 0x4E4F534A:
        raise ValueError("GLB JSON chunk is missing")
    document = json.loads(raw[20:20 + json_size])
    binary_start = 20 + json_size
    binary_size, binary_type = struct.unpack_from("<II", raw, binary_start)
    if binary_type != 0x004E4942:
        raise ValueError("GLB binary chunk is missing")
    binary = bytearray(raw[binary_start + 8:binary_start + 8 + binary_size])
    return document, binary


def write_glb(path: Path, document: dict, blob: bytearray):
    blob.extend(b"\0" * ((-len(blob)) % 4))
    encoded = json.dumps(document, separators=(",", ":")).encode("utf-8")
    encoded += b" " * ((-len(encoded)) % 4)
    buffer = struct.pack("<4sIIII", b"glTF", 2, 28 + len(encoded) + len(blob),
                         len(encoded), 0x4E4F534A) + encoded
    buffer += struct.pack("<II", len(blob), 0x004E4942) + blob
    path.write_bytes(buffer)


class Group:
    def __init__(self, name, weights):
        self.name = name
        self.weights = weights

    def add(self, indices, weight, mode):
        for index in indices:
            self.weights[index][self.name] = weight


class Groups(dict):
    def __init__(self, count):
        super().__init__()
        self.weights = [{} for _ in range(count)]

    def new(self, name):
        self[name] = Group(name, self.weights)
        return self[name]


def collect_figure(script: Path, materials: dict):
    build_traveller = {}
    exec(compile(script.read_text(encoding="utf-8"), str(script), "exec"), build_traveller)
    parts = []

    def pigment(name, value, roughness=.86, metallic=0):
        return pigment_hex(materials, name, value, roughness, metallic)

    def mesh(name, vertices, faces, art, finish):
        coords = np.array([(x, z, -y) for x, y, z in vertices], dtype=float)
        item = types.SimpleNamespace(
            name=name, verts=coords, faces=faces, finish=finish,
            vertex_groups=Groups(len(coords)),
            data=types.SimpleNamespace(
                polygons=[types.SimpleNamespace(use_smooth=False) for _ in faces],
                materials=[types.SimpleNamespace(use_backface_culling=False)],
            ),
        )
        parts.append(item)
        return item

    def skin(obj, name):
        obj.vertex_groups.new(name).add(range(len(obj.verts)), 1, "REPLACE")
        return obj

    build_traveller["build_traveller"](
        None, None, mesh, skin, pigment,
        "dyed-indigo", "dark-indigo", "lamp-black", "unbleached-linen",
        "cinnabar-lacquer",
    )
    return parts


def accessor(document, blob, values, fmt, component, kind, target):
    data = np.asarray(values, dtype=fmt)
    blob.extend(b"\0" * ((-len(blob)) % 4))
    view = {
        "buffer": 0,
        "byteOffset": len(blob),
        "byteLength": data.nbytes,
        "target": target,
    }
    if target is None:
        view.pop("target")  # glTF animation accessors must not declare a vertex/index target
    blob.extend(data.tobytes())
    document["bufferViews"].append(view)
    entry = {
        "bufferView": len(document["bufferViews"]) - 1,
        "componentType": component,
        "type": kind,
        "count": len(data),
    }
    if kind == "SCALAR" and target is None:
        entry.update(min=[float(data.min())], max=[float(data.max())])
    if kind == "VEC3":
        entry.update(min=data.min(axis=0).tolist(), max=data.max(axis=0).tolist())
    document["accessors"].append(entry)
    return len(document["accessors"]) - 1


def bake_acting(doc, blob, motion):
    """Blend small body/face echoes onto the base rotations at existing 60fps times."""
    def read(i, n):
        acc = doc["accessors"][i]
        view = doc["bufferViews"][acc["bufferView"]]
        offset = view.get("byteOffset",0) + acc.get("byteOffset",0)
        assert acc["componentType"] == 5126 and not view.get("byteStride")
        return np.frombuffer(blob, dtype="<f4", count=n*acc["count"], offset=offset).copy().reshape(-1,n)
    def multiply(p,q):
        a,b,c,d=p; x,y,z,w=q
        return (d*x+a*w+b*z-c*y,d*y-a*z+b*w+c*x,d*z+a*y-b*x+c*w,d*w-a*x-b*y-c*z)
    def interpolate(times,quats,t):
        j = min(max(1, int(np.searchsorted(times,t))),len(times)-1)
        ratio = np.clip((t-times[j-1])/(times[j]-times[j-1]),0.,1.)
        p,q=quats[j-1],quats[j]
        if np.dot(p,q)<0: q=-q
        # Original non-static tracks are already sampled at EVERY frame;
        # interpolation here only absorbs floating point encoding in timestamps.
        v=(1-ratio)*p+ratio*q
        return v/np.linalg.norm(v)
    for clip in doc["animations"]:
        name=clip["name"]
        channels={doc["nodes"][ch["target"]["node"]]["name"]:ch
                  for ch in clip["channels"] if ch["target"]["path"]=="rotation"}
        template=max(clip["samplers"],key=lambda s:doc["accessors"][s["input"]]["count"])["input"]
        times = read(template,1).flatten()
        for bone in motion["channels"](name):
            channel=channels[bone]
            src=dict(clip["samplers"][channel["sampler"]])
            ti=read(src["input"],1).flatten()
            qs=read(src["output"],4)
            out=[]
            for frame,t in enumerate(times):
                q=multiply(interpolate(ti,qs,t),motion["delta_quat"](name,bone,frame/(len(times)-1)))
                v=np.asarray(q)/np.linalg.norm(q)
                if out and np.dot(v,out[-1])<0: v=-v
                out.append(v)
            src.update(input=template,output=accessor(doc,blob,out,"<f4",5126,"VEC4",None))
            clip["samplers"][channel["sampler"]]=src


def pack_live(doc, blob):
    """Drop obsolete geometry data inherited from the template, never skinned nodes."""
    slots=[]
    for skin in doc["skins"]: slots.append((skin,"inverseBindMatrices"))
    for clip in doc["animations"]:
        for samp in clip["samplers"]: slots.extend(((samp,"input"),(samp,"output")))
    for mesh in doc["meshes"]:
        for primitive in mesh["primitives"]:
            slots.append((primitive,"indices"))
            slots.extend((primitive["attributes"],k) for k in primitive["attributes"])
    used=sorted({item[key] for item,key in slots})
    index={old:new for new,old in enumerate(used)}
    for item,key in slots: item[key]=index[item[key]]
    access=[doc["accessors"][i] for i in used]
    used_views=sorted({a["bufferView"] for a in access})
    views=[]; stream=bytearray()
    for i in used_views:
        v=dict(doc["bufferViews"][i]); offset=v.get("byteOffset",0); n=v["byteLength"]
        stream.extend(b"\0"*((-len(stream))%4)); v["byteOffset"]=len(stream)
        stream.extend(blob[offset:offset+n]); views.append(v)
    remap={old:new for new,old in enumerate(used_views)}
    for a in access: a["bufferView"]=remap[a["bufferView"]]
    doc["bufferViews"]=views; doc["accessors"]=access
    return stream


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", type=Path, required=True,
                        help="main traveller.glb with skeleton, sockets and clips")
    parser.add_argument("--script", type=Path, required=True,
                        help="art/traveller_model.py")
    parser.add_argument("--output", type=Path, required=True,
                        help="traveller.glb to write")
    parser.add_argument("--role", choices=("game","courier","rival"), default="game",
                        help="game stores both costume layers for mountFigure; single roles suit external GLB viewers")
    args = parser.parse_args()

    document, blob = parse_glb(args.base.read_bytes())
    joints = [document["nodes"][i]["name"] for i in document["skins"][0]["joints"]]
    materials = {m["name"]: m for m in document["materials"]}
    parts = collect_figure(args.script, materials)
    if args.role != "game":
        prefix="role-rival-" if args.role=="courier" else "role-courier-"
        parts=[part for part in parts if not part.finish.startswith(prefix)]
    if args.role == "rival":
        # The standalone version uses the game spear-guard tint. Runtime copies
        # can also be gold or blue; preserve all non-robe materials unchanged.
        tint=[int("A34F38"[i:i+2],16)/255 for i in (0,2,4)]
        for name,mat in materials.items():
            if "indigo" in name:
                mat["pbrMetallicRoughness"]["baseColorFactor"]=[
                    (c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4)*
                    (.70 if "dark" in name else 1.) for c in tint]+[1.]


    root_index = next(i for i, node in enumerate(document["nodes"])
                      if node.get("name") == "traveller_rig")
    root = document["nodes"][root_index]
    root["children"] = [i for i in root.get("children", [])
                        if "mesh" not in document["nodes"][i]]
    for node in document["nodes"]:
        if "mesh" in node:
            node.pop("mesh")
            node.pop("skin", None)
            node["name"] = "unused-" + node["name"]

    batches = {}
    for part in parts:
        batches.setdefault(part.finish, []).append(part)
    document["materials"] = [materials[name] for name in batches]
    document["meshes"] = []

    for material_index, (finish, items) in enumerate(batches.items()):
        positions, normals, bones, weights, indices = [], [], [], [], []
        for part in items:
            triangles = np.array([
                (face[0], face[j], face[j + 1])
                for face in part.faces for j in range(1, len(face) - 1)
            ], dtype=np.uint32)
            vertices = part.verts
            face_normals = np.cross(
                vertices[triangles[:, 1]] - vertices[triangles[:, 0]],
                vertices[triangles[:, 2]] - vertices[triangles[:, 0]],
            )
            vertex_normals = np.zeros_like(vertices)
            for corner in range(3):
                np.add.at(vertex_normals, triangles[:, corner], face_normals)
            lengths = np.maximum(1e-15, np.linalg.norm(vertex_normals, axis=1))
            vertex_normals /= lengths[:, None]
            offset = len(positions)
            indices.extend((triangles + offset).flatten().tolist())
            normals.extend(vertex_normals.tolist())
            positions.extend(vertices.tolist())
            for values in part.vertex_groups.weights:
                influences = [(joints.index(name), w) for name, w in values.items() if w > 0]
                influences.extend([(0, 0)] * (4 - len(influences)))
                bones.append([i for i, _ in influences])
                weights.append([w for _, w in influences])
        # glTF normalized bytes preserve exact unit sums and reduce per-vertex
        # skin storage from 24 to 8 bytes. Largest remainder, stable on ties.
        quant = np.asarray(weights)*255.0
        packed = np.floor(quant).astype(int)
        for row in range(len(packed)):
            remainder = 255 - sum(packed[row])
            if not 0 <= remainder <= 4:
                raise ValueError("Skin weights do not sum to 1")
            order = np.argsort(-(quant[row]-packed[row]), kind="stable")
            packed[row, order[:remainder]] += 1
        if max(max(pair) for pair in bones) > 255 or len(positions) >= 65536:
            raise ValueError("Character batch exceeds packed glTF index limits")
        attributes = {
            "POSITION": accessor(document, blob, positions, "<f4", 5126, "VEC3", 34962),
            "NORMAL": accessor(document, blob, normals, "<f4", 5126, "VEC3", 34962),
            "JOINTS_0": accessor(document, blob, bones, "u1", 5121, "VEC4", 34962),
            "WEIGHTS_0": accessor(document, blob, packed, "u1", 5121, "VEC4", 34962),
        }
        document["accessors"][attributes["WEIGHTS_0"]]["normalized"] = True
        primitive = {
            "attributes": attributes,
            "indices": accessor(document, blob, indices, "<u2", 5123, "SCALAR", 34963),
            "material": material_index,
        }
        document["meshes"].append({"name": finish, "primitives": [primitive]})
        root["children"].append(len(document["nodes"]))
        document["nodes"].append({"name": finish, "mesh": material_index, "skin": 0})

    motion = runpy.run_path(str(Path(__file__).resolve().parents[1]/"art"/"traveller_motion.py"))
    bake_acting(document,blob,motion)
    blob = pack_live(document,blob)
    document["buffers"][0]["byteLength"] = len(blob)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    write_glb(args.output, document, blob)
    print(json.dumps({
        "output": str(args.output),
        "bytes": args.output.stat().st_size,
        "parts": len(parts),
        "materials": len(batches),
        "joints": len(joints),
        "sockets": [n["name"] for n in document["nodes"] if "weapon_socket" in n.get("name", "")],
        "animations": [a["name"] for a in document["animations"]],
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
