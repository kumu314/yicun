"""Rebuild the traveller GLB without Blender by replacing only its skinned meshes.

The main-branch traveller.glb supplies the skeleton, sockets and eight animation
clips. art/traveller_model.py supplies the replacement figure. This script keeps
those animated nodes byte-for-byte in the glTF JSON and appends geometry buffers,
so the output remains loadable by the game's Babylon artwork integration.
"""
from __future__ import annotations

import argparse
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
    blob.extend(data.tobytes())
    document["bufferViews"].append(view)
    entry = {
        "bufferView": len(document["bufferViews"]) - 1,
        "componentType": component,
        "type": kind,
        "count": len(data),
    }
    if kind == "VEC3":
        entry.update(min=data.min(axis=0).tolist(), max=data.max(axis=0).tolist())
    document["accessors"].append(entry)
    return len(document["accessors"]) - 1


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", type=Path, required=True,
                        help="main traveller.glb with skeleton, sockets and clips")
    parser.add_argument("--script", type=Path, required=True,
                        help="art/traveller_model.py")
    parser.add_argument("--output", type=Path, required=True,
                        help="traveller.glb to write")
    args = parser.parse_args()

    document, blob = parse_glb(args.base.read_bytes())
    joints = [document["nodes"][i]["name"] for i in document["skins"][0]["joints"]]
    materials = {m["name"]: m for m in document["materials"]}
    parts = collect_figure(args.script, materials)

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
            smooth = all(bool(poly.use_smooth) for poly in part.data.polygons)
            if smooth:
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
            else:
                # Flat parts (ribbons, straps, boot soles) keep their hard edges.
                # Split by face normal, but dedupe by (vertex, normal) so a flat quad
                # still shares its four corners between the two triangles.
                cache = {}
                for triangle, normal in zip(triangles, face_normals):
                    length = np.linalg.norm(normal)
                    unit = normal / length if length > 1e-15 else np.array([0.0, 0.0, 1.0])
                    for vertex_index in triangle:
                        key = (int(vertex_index), tuple(np.round(unit, 6)))
                        new_index = cache.get(key)
                        if new_index is None:
                            new_index = len(positions)
                            cache[key] = new_index
                            positions.append(vertices[vertex_index].tolist())
                            normals.append(unit.tolist())
                            values = part.vertex_groups.weights[vertex_index]
                            influences = [(joints.index(name), w) for name, w in values.items() if w > 0]
                            influences.extend([(0, 0)] * (4 - len(influences)))
                            bones.append([i for i, _ in influences])
                            weights.append([w for _, w in influences])
                        indices.append(new_index)

        attributes = {
            "POSITION": accessor(document, blob, positions, "<f4", 5126, "VEC3", 34962),
            "NORMAL": accessor(document, blob, normals, "<f4", 5126, "VEC3", 34962),
            "JOINTS_0": accessor(document, blob, bones, "<u2", 5123, "VEC4", 34962),
            "WEIGHTS_0": accessor(document, blob, weights, "<f4", 5126, "VEC4", 34962),
        }
        primitive = {
            "attributes": attributes,
            "indices": accessor(document, blob, indices, "<u2", 5123, "SCALAR", 34963),
            "material": material_index,
        }
        document["meshes"].append({"name": finish, "primitives": [primitive]})
        root["children"].append(len(document["nodes"]))
        document["nodes"].append({"name": finish, "mesh": material_index, "skin": 0})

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
