"""Rebuild public/assets/v2/arms.glb offline (no Blender).

Keeps the four root nodes the game mounts by name: sword / spear / bow / whip.
Coordinates match the existing GLB: weapon runs along +Z, width on X, thickness on Y,
grip origin at (0, 0, 0). Pure procedural geometry + PBR factors, no textures.

Usage: python scripts/build-arms-offline.py [output.glb]
"""
from __future__ import annotations

import json
import math
import struct
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "public" / "assets" / "v2" / "arms.glb"
TAU = math.tau


def linear_hex(value: str):
    rgb = [int(value[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in rgb]


MATERIAL_SPECS = {
    "weathered-timber": ("6b5141", .74, 0.0),
    "dark-wood": ("3a2b22", .78, 0.0),
    "forged-steel": ("b8c8c6", .28, .55),
    "polished-edge": ("e6ead8", .22, .72),
    "dark-iron": ("3f4648", .46, .45),
    "cinnabar-lacquer": ("a14732", .62, 0.0),
    "lamp-black": ("282f2b", .82, 0.0),
    "unbleached-linen": ("c8b08a", .92, 0.0),
    "split-bamboo": ("a18a5e", .72, 0.0),
    "antique-brass": ("b49458", .38, .55),
}


def make_materials():
    out = {}
    for name, (hexv, rough, metal) in MATERIAL_SPECS.items():
        out[name] = {
            "name": name,
            "doubleSided": True,
            "pbrMetallicRoughness": {
                "baseColorFactor": linear_hex(hexv) + [1],
                "metallicFactor": metal,
                "roughnessFactor": rough,
            },
        }
    return out


class Builder:
    def __init__(self):
        self.materials = make_materials()
        self.parts = []  # (root, name, verts, faces, material, smooth)

    def add(self, root, name, verts, faces, material, smooth=True):
        self.parts.append((root, name, np.asarray(verts, dtype=float), faces, material, smooth))

    # ---- primitives -----------------------------------------------------
    def tube(self, root, name, path, radii, material, sides=8, smooth=True, caps=True):
        """Circular/elliptical sweep along a 3D polyline. radii: [(rx, ry), ...] or floats."""
        pts = [np.asarray(p, dtype=float) for p in path]
        rings = []
        prev = None
        for i, p in enumerate(pts):
            tangent = pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]
            length = np.linalg.norm(tangent)
            tangent = tangent / length if length > 1e-9 else np.array([0.0, 0.0, 1.0])
            basis = np.array([0.0, 1.0, 0.0]) if prev is None else prev
            if abs(float(np.dot(tangent, basis))) > .95:
                basis = np.array([1.0, 0.0, 0.0]) if abs(tangent[0]) < .9 else np.array([0.0, 0.0, 1.0])
            normal = basis - tangent * float(np.dot(basis, tangent))
            normal /= np.linalg.norm(normal)
            prev = normal
            binormal = np.cross(tangent, normal)
            r = radii[i] if isinstance(radii, (list, tuple)) else radii
            rx, ry = (r if isinstance(r, (list, tuple)) else (r, r))
            ring = []
            for j in range(sides):
                a = TAU * j / sides
                ring.append(p + normal * (ry * math.cos(a)) + binormal * (rx * math.sin(a)))
            rings.append(ring)
        verts = [tuple(v) for ring in rings for v in ring]
        faces = []
        for row in range(len(rings) - 1):
            for col in range(sides):
                a = row * sides + col
                b = row * sides + (col + 1) % sides
                faces.append((a, b, b + sides, a + sides))
        if caps:
            faces.append(tuple(reversed(range(sides))))
            end = (len(rings) - 1) * sides
            faces.append(tuple(range(end, end + sides)))
        self.add(root, name, verts, faces, material, smooth)

    def loft(self, root, name, sections, material, smooth=True):
        """sections: list of (z, cx, cy, half_width, half_thick, shape) with shape 'diamond'|'oval'|'box'."""
        rings = []
        for z, cx, cy, hw, ht, shape in sections:
            if shape == "diamond":
                ring = [(cx - hw, cy, z), (cx, cy - ht, z), (cx + hw, cy, z), (cx, cy + ht, z)]
            elif shape == "hex":
                ring = [(cx - hw, cy, z), (cx - hw * .55, cy - ht, z), (cx + hw * .55, cy - ht, z),
                        (cx + hw, cy, z), (cx + hw * .55, cy + ht, z), (cx - hw * .55, cy + ht, z)]
            else:
                n = 8
                ring = [(cx + hw * math.sin(TAU * j / n), cy + ht * math.cos(TAU * j / n), z) for j in range(n)]
            rings.append(ring)
        n = len(rings[0])
        verts = [tuple(v) for ring in rings for v in ring]
        faces = []
        for row in range(len(rings) - 1):
            for col in range(n):
                a = row * n + col
                b = row * n + (col + 1) % n
                faces.append((a, b, b + n, a + n))
        faces.append(tuple(reversed(range(n))))
        end = (len(rings) - 1) * n
        faces.append(tuple(range(end, end + n)))
        self.add(root, name, verts, faces, material, smooth)

    def box(self, root, name, center, size, material):
        cx, cy, cz = center
        hx, hy, hz = (s * .5 for s in size)
        verts = [(cx + sx * hx, cy + sy * hy, cz + sz * hz) for sz in (-1, 1) for sy in (-1, 1) for sx in (-1, 1)]
        faces = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
        self.add(root, name, verts, faces, material, False)


def build(b: Builder):
    # ================================================================ sword
    b.tube("sword", "sword_grip", [(0, 0, -.085), (0, 0, -.02), (0, 0, .06), (0, 0, .145)],
           [.026, .029, .027, .031], "dark-wood", 10)
    for i, z in enumerate((-.02, .015, .05, .085, .12)):
        b.tube("sword", f"sword_grip_wrap_{i}", [(0, 0, z - .008), (0, 0, z + .008)],
               [.031, .031], "lamp-black", 10)
    b.tube("sword", "sword_pommel", [(0, 0, -.11), (0, 0, -.095), (0, 0, -.08)],
           [.020, .034, .032], "antique-brass", 10)
    # curved crossguard: two quillons sweeping toward the blade + centre boss
    for sign in (-1, 1):
        path = [(0, 0, .135), (sign * .035, 0, .142), (sign * .075, 0, .138),
                (sign * .108, 0, .126), (sign * .128, 0, .112)]
        radii = [.024, .023, .020, .016, .008]
        b.tube("sword", f"sword_quillon_{sign}", path, radii, "antique-brass", 8)
    b.loft("sword", "sword_guard_boss", [(.108, 0, 0, .036, .030, "oval"), (.124, 0, 0, .050, .038, "oval"),
           (.146, 0, 0, .050, .038, "oval"), (.158, 0, 0, .034, .026, "oval")], "cinnabar-lacquer")
    # blade: hexagonal cross-section, gentle distal taper, clipped point
    blade_sections = [
        (.150, 0, 0, .070, .016, "hex"),
        (.200, 0, 0, .068, .015, "hex"),
        (.420, 0, 0, .061, .013, "hex"),
        (.700, 0, 0, .054, .011, "hex"),
        (.900, 0, 0, .046, .009, "hex"),
        (1.000, 0, 0, .034, .007, "hex"),
        (1.055, 0, 0, .018, .004, "hex"),
        (1.075, 0, 0, .002, .001, "hex"),
    ]
    b.loft("sword", "sword_forged_blade", blade_sections, "forged-steel")
    # polished cutting edges (thin strips hugging the blade's wide sides)
    for sign in (-1, 1):
        edge_sections = [(z, sign * hw, 0, .0045, ht * .72, "hex") for z, _, _, hw, ht, _ in blade_sections]
        b.loft("sword", f"sword_edge_{sign}", edge_sections, "polished-edge")
    # fuller groove: a dark inset strip along the upper blade
    b.loft("sword", "sword_fuller", [(.205, 0, 0, .008, .0175, "hex"), (.320, 0, 0, .010, .0165, "hex"),
           (.640, 0, 0, .008, .0135, "hex"), (.820, 0, 0, .004, .0105, "hex")], "dark-iron")

    # ================================================================ spear
    b.tube("spear", "spear_shaft", [(0, 0, -.37), (0, 0, .20), (0, 0, 1.20), (0, 0, 2.38), (0, 0, 2.50)],
           [.016, .018, .018, .017, .016], "weathered-timber", 10)
    for i, z in enumerate((.42, 1.18, 1.92, 2.34)):
        b.tube("spear", f"spear_band_{i}", [(0, 0, z - .018), (0, 0, z + .018)],
               [.021, .021], "cinnabar-lacquer" if i % 2 == 0 else "antique-brass", 10)
    b.tube("spear", "spear_socket", [(0, 0, 2.42), (0, 0, 2.50), (0, 0, 2.54)],
           [.025, .028, .020], "dark-iron", 10)
    b.loft("spear", "spear_leaf", [
        (2.49, 0, 0, .016, .010, "diamond"),
        (2.55, 0, 0, .052, .020, "diamond"),
        (2.64, 0, 0, .082, .026, "diamond"),
        (2.72, 0, 0, .066, .020, "diamond"),
        (2.79, 0, 0, .038, .012, "diamond"),
        (2.84, 0, 0, .002, .001, "diamond"),
    ], "forged-steel")
    b.loft("spear", "spear_ridge", [
        (2.52, 0, .022, .004, .004, "hex"), (2.64, 0, .028, .006, .004, "hex"),
        (2.76, 0, .018, .004, .003, "hex"), (2.82, 0, .006, .002, .002, "hex"),
    ], "polished-edge")
    # tassel: five tapered cloth strips hanging below the socket
    for i in range(5):
        ang = (i - 2) * .55
        x0 = math.sin(ang) * .030
        y0 = -math.cos(ang) * .040
        path = [(x0 * .5, y0 * .5, 2.43), (x0 * .9, y0 * .9, 2.36),
                (x0 * 1.15, y0 * 1.25, 2.27), (x0 * 1.2, y0 * 1.45, 2.18)]
        b.tube("spear", f"spear_tassel_{i}", path, [.012, .011, .008, .003], "cinnabar-lacquer", 6)

    # ================================================================ bow
    # recurve stave: limbs along Y, belly toward -Z, string on the -Z side.
    stave_path, stave_radii = [], []
    for i in range(17):
        u = -1 + 2 * i / 16
        y = u * .72
        z = -.10 + .17 * (u * u) + .035 * max(0.0, abs(u) - .82) / .18
        stave_path.append((0, y, z))
        stave_radii.append(.012 + .008 * (1 - abs(u)) + (.004 if abs(u) > .9 else 0))
    b.tube("bow", "bow_stave", stave_path, stave_radii, "split-bamboo", 8)
    b.tube("bow", "bow_string", [(0, -.70, -.105), (0, -.35, -.100), (0, 0, -.098),
           (0, .35, -.100), (0, .70, -.105)], [.0035] * 5, "unbleached-linen", 5)
    b.tube("bow", "bow_grip_wrap", [(0, -.095, -.098), (0, -.04, -.101), (0, .04, -.101), (0, .095, -.098)],
           [.025, .028, .028, .025], "lamp-black", 10)
    for i, y in enumerate((-.07, 0, .07)):
        b.tube("bow", f"bow_grip_ring_{i}", [(0, y - .007, -.101), (0, y + .007, -.101)],
               [.030, .030], "cinnabar-lacquer", 10)
    for sign in (-1, 1):
        b.box("bow", f"bow_nock_{sign}", (0, sign * .705, .06), (.030, .052, .040), "dark-iron")
        b.box("bow", f"bow_tip_{sign}", (0, sign * .74, .085), (.018, .040, .022), "antique-brass")

    # ================================================================ whip
    b.tube("whip", "whip_grip", [(0, 0, -.02), (0, 0, .06), (0, 0, .16), (0, 0, .24)],
           [.020, .023, .021, .024], "dark-wood", 10)
    b.tube("whip", "whip_pommel", [(0, 0, -.05), (0, 0, -.035), (0, 0, -.015)],
           [.012, .026, .024], "antique-brass", 10)
    b.tube("whip", "whip_ferrule", [(0, 0, .235), (0, 0, .255), (0, 0, .275)],
           [.026, .030, .022], "cinnabar-lacquer", 10)
    # braided lash: 3D S-curve, 8-sided, tapering to the steel tip
    lash_path, lash_radii = [], []
    for i in range(25):
        t = i / 24
        z = .275 + 1.34 * t
        x = .19 * (t ** 2.1) + .025 * math.sin(t * math.pi * 2.3)
        y = .045 * math.sin(t * math.pi) + .018 * math.sin(t * math.pi * 4.0)
        lash_path.append((x, y, z))
        lash_radii.append(.0145 - .0105 * (t ** .8))
    b.tube("whip", "whip_rope", lash_path, lash_radii, "lamp-black", 8)
    for i in range(6):
        t = .12 + i * .14
        p = lash_path[int(t * 24)]
        p0 = lash_path[max(0, int(t * 24) - 1)]
        p1 = lash_path[min(24, int(t * 24) + 1)]
        d = np.asarray(p1) - np.asarray(p0)
        d = d / np.linalg.norm(d) * .008
        b.tube("whip", f"whip_band_{i}", [tuple(np.asarray(p) - d), tuple(np.asarray(p) + d)],
               [lash_radii[int(t * 24)] + .003] * 2, "cinnabar-lacquer", 8)
    tip = lash_path[-1]
    b.tube("whip", "whip_tip", [(tip[0], tip[1], tip[2]), (tip[0] + .010, tip[1], tip[2] + .07),
           (tip[0] + .016, tip[1], tip[2] + .14)], [.008, .006, .0015], "polished-edge", 6)


def export(b: Builder, out: Path):
    blob = bytearray()
    doc = {
        "asset": {"version": "2.0", "generator": "yicun build-arms-offline.py"},
        "scene": 0,
        "scenes": [{"name": "Scene", "nodes": []}],
        "nodes": [],
        "meshes": [],
        "materials": [],
        "accessors": [],
        "bufferViews": [],
        "buffers": [{"byteLength": 0}],
    }
    mat_names = list(b.materials)
    mat_index = {name: i for i, name in enumerate(mat_names)}
    doc["materials"] = [b.materials[name] for name in mat_names]

    def accessor(values, fmt, component, kind, target, with_bounds=False):
        data = np.asarray(values, dtype=fmt)
        blob.extend(b"\0" * ((-len(blob)) % 4))
        view = {"buffer": 0, "byteOffset": len(blob), "byteLength": data.nbytes, "target": target}
        blob.extend(data.tobytes())
        doc["bufferViews"].append(view)
        entry = {"bufferView": len(doc["bufferViews"]) - 1, "componentType": component, "type": kind, "count": len(data)}
        if with_bounds:
            entry.update(min=data.min(axis=0).tolist(), max=data.max(axis=0).tolist())
        doc["accessors"].append(entry)
        return len(doc["accessors"]) - 1

    roots = {"sword": None, "spear": None, "bow": None, "whip": None}
    for root in roots:
        doc["nodes"].append({"name": root, "children": []})
        roots[root] = len(doc["nodes"]) - 1
        doc["scenes"][0]["nodes"].append(roots[root])

    for root, name, verts, faces, material, smooth in b.parts:
        positions, normals, indices = [], [], []
        if smooth:
            tris = np.array([(f[0], f[j], f[j + 1]) for f in faces for j in range(1, len(f) - 1)], dtype=np.uint32)
            fn = np.cross(verts[tris[:, 1]] - verts[tris[:, 0]], verts[tris[:, 2]] - verts[tris[:, 0]])
            vn = np.zeros_like(verts)
            for corner in range(3):
                np.add.at(vn, tris[:, corner], fn)
            ln = np.maximum(1e-15, np.linalg.norm(vn, axis=1))
            vn /= ln[:, None]
            positions = verts.tolist()
            normals = vn.tolist()
            indices = tris.flatten().tolist()
        else:
            cache = {}
            for f in faces:
                for j in range(1, len(f) - 1):
                    tri = (f[0], f[j], f[j + 1])
                    normal = np.cross(verts[tri[1]] - verts[tri[0]], verts[tri[2]] - verts[tri[0]])
                    ln = np.linalg.norm(normal)
                    unit = normal / ln if ln > 1e-15 else np.array([0.0, 0.0, 1.0])
                    for vi in tri:
                        key = (vi, tuple(np.round(unit, 6)))
                        idx = cache.get(key)
                        if idx is None:
                            idx = len(positions)
                            cache[key] = idx
                            positions.append(verts[vi].tolist())
                            normals.append(unit.tolist())
                        indices.append(idx)
        prim = {
            "attributes": {
                "POSITION": accessor(positions, "<f4", 5126, "VEC3", 34962, True),
                "NORMAL": accessor(normals, "<f4", 5126, "VEC3", 34962),
            },
            "indices": accessor(indices, "<u2", 5123, "SCALAR", 34963),
            "material": mat_index[material],
        }
        doc["meshes"].append({"name": name, "primitives": [prim]})
        doc["nodes"].append({"name": name, "mesh": len(doc["meshes"]) - 1})
        doc["nodes"][roots[root]]["children"].append(len(doc["nodes"]) - 1)

    doc["buffers"][0]["byteLength"] = len(blob)
    blob.extend(b"\0" * ((-len(blob)) % 4))
    encoded = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    encoded += b" " * ((-len(encoded)) % 4)
    data = struct.pack("<4sIIII", b"glTF", 2, 28 + len(encoded) + len(blob), len(encoded), 0x4E4F534A) + encoded
    data += struct.pack("<II", len(blob), 0x004E4942) + blob
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(data)
    print(json.dumps({"output": str(out), "bytes": len(data), "parts": len(b.parts),
                      "roots": list(roots), "materials": len(mat_names)}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    builder = Builder()
    build(builder)
    export(builder, OUT)
