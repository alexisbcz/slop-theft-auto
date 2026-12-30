"""Moves a character with an Unreal skeleton into the mannequin's rest pose, with the mannequin's 52 bones.

Run by bake_character.ts inside Blender without a window:
  Blender --background --factory-startup --python-exit-code 1 --python fit_character.py -- MODEL.fbx people.motion OUT_FOLDER
Writes geometry.bin (vertices of 48 bytes, then indices) and geometry.json, which lists the pieces.
"""
import json
import os
import re
import struct
import sys

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

MODEL, MOTION, OUT = sys.argv[sys.argv.index("--") + 1:][:3]

# Share of the triangles to keep. The rest is detail that the normal maps show as well.
KEEP = {"Bulletproof": 0.36, "Drops_1": 0.4, "Quantum_Arms": 0.6, "Holster_Hard": 0.6, "Pistol_Leg": 0.7}
# The mouth never opens, and the clear shell over each eye would need blending: the eye itself is made glossy instead.
LEFT_OUT = ("Teeth", "M_Sclera")
# What lies under what. Triangles that the cover hides completely are removed, or skin shows through cloth in motion.
UNDER = {"Head": ["Shirt_RolledUp"], "Quantum_Arms": ["Shirt_RolledUp"], "Jeans_Tactic": ["Shirt_RolledUp"]}
# The same, for looks that wear a vest: these pieces get a second list of triangles.
UNDER_VEST = {"Shirt_RolledUp": ["Bulletproof"]}

# ---- The mannequin

FINGERS = ["index", "middle", "pinky", "ring", "thumb"]
SPINE = ["hips", "spine1", "spine2", "spine3", "neck", "head"]
NAMES = list(SPINE)
for s in "lr":
    NAMES += [f"clavicle_{s}", f"upperarm_{s}", f"lowerarm_{s}", f"hand_{s}"]
    NAMES += [f"{f}_0{k}_{s}" for f in FINGERS for k in (1, 2, 3)]
for s in "lr":
    NAMES += [f"thigh_{s}", f"calf_{s}", f"foot_{s}", f"ball_{s}"]
BONE = {n: i for i, n in enumerate(NAMES)}


def turn(q):
    x, y, z, w = q
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def mannequin():
    """Place and direction of every bone at rest, from the matrices in people.motion that undo the rest pose."""
    data = open(MOTION, "rb").read()
    magic, bones = struct.unpack_from("<2I", data, 0)
    assert magic == 0x33544F4D and bones == len(NAMES) == 52, "people.motion has another format"
    places, ways = {}, {}
    for i, name in enumerate(NAMES):
        undo = struct.unpack_from("<7f", data, 32 + i * 44 + 16)
        r = turn(undo[:4]).T
        places[name] = -r @ np.array(undo[4:])
        ways[name] = r @ np.array([0.0, 1.0, 0.0])
    return places, ways


# ---- The character

def ours(v):
    """Blender's axes, z up and facing -y, to the engine's, y up and facing +z."""
    v = np.asarray(v, dtype=np.float64)
    return np.stack([v[..., 0], v[..., 2], -v[..., 1]], axis=-1)


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def arc(a, b):
    """The shortest turn from one direction to another."""
    a, b = unit(a), unit(b)
    c, d = np.cross(a, b), float(a @ b)
    k = np.array([[0, -c[2], c[1]], [c[2], 0, -c[0]], [-c[1], c[0], 0]])
    return np.eye(3) + k + k @ k / (1 + d)


def frame(ahead, side):
    """Axes as columns: along, across, and square to both."""
    x = unit(ahead)
    y = unit(side - x * (side @ x))
    return np.stack([x, y, np.cross(x, y)], axis=1)


def placed(linear, start, goal):
    """The map that turns and stretches by `linear` and takes `start` to `goal`."""
    m = np.eye(4)
    m[:3, :3] = linear
    m[:3, 3] = goal - linear @ start
    return m


def stretch(way, along, around):
    return around * np.eye(3) + (along - around) * np.outer(way, way)


def fitting(at, axes):
    """For each of our bones, how the character's skin moves from its own rest pose to the mannequin's."""
    goal, way = mannequin()
    maps = {}
    hip = (at["thigh_l"] + at["thigh_r"]) / 2
    hip_goal = (goal["thigh_l"] + goal["thigh_r"]) / 2
    # Both people are equally tall, so the trunk only moves.
    trunk = placed(np.eye(3), hip, hip_goal)
    for n in SPINE:
        maps[n] = trunk
    report = {}
    for s in "lr":
        upper, elbow, wrist = (at[f"{n}_{s}"] for n in ("upperarm", "lowerarm", "hand"))
        shoulder_goal, elbow_goal, wrist_goal = (goal[f"{n}_{s}"] for n in ("upperarm", "lowerarm", "hand"))
        maps[f"clavicle_{s}"] = placed(np.eye(3), upper, shoulder_goal)
        r_upper = arc(elbow - upper, elbow_goal - shoulder_goal)

        # The hand is a little larger here. The knuckles meet the mannequin's exactly, because grips are measured there.
        four = [f for f in FINGERS if f != "thumb"]
        knuckles = np.mean([at[f"{f}_01_{s}"] for f in four], axis=0)
        knuckles_goal = np.mean([goal[f"{f}_01_{s}"] for f in four], axis=0)
        own = frame(knuckles - wrist, at[f"index_01_{s}"] - at[f"pinky_01_{s}"])
        want = frame(knuckles_goal - wrist_goal, goal[f"index_01_{s}"] - goal[f"pinky_01_{s}"])
        r_hand = want @ own.T
        size = 1.12
        maps[f"hand_{s}"] = placed(size * r_hand, knuckles, knuckles_goal)
        crease = (maps[f"hand_{s}"] @ np.append(wrist, 1))[:3]
        report[f"wrist_{s}"] = float(np.linalg.norm(crease - wrist_goal))

        def limb(name, start, end, start_goal, end_goal, r, around=1.0):
            along = np.linalg.norm(end_goal - start_goal) / np.linalg.norm(end - start)
            maps[name] = placed(stretch(unit(end_goal - start_goal), along, around) @ r, start, start_goal)
            report[f"stretch {name}"] = round(float(along), 3)

        limb(f"upperarm_{s}", upper, elbow, shoulder_goal, elbow_goal, r_upper)
        fore = crease - elbow_goal
        r_fore = arc(r_upper @ (wrist - elbow), fore) @ r_upper
        limb(f"lowerarm_{s}", elbow, wrist, elbow_goal, crease, r_fore)
        # From elbow to wrist the skin turns with the hand little by little.
        axis = unit(fore)
        rest = r_hand @ r_fore.T
        half = np.array([rest[2, 1] - rest[1, 2], rest[0, 2] - rest[2, 0], rest[1, 0] - rest[0, 1]]) @ axis
        angle = np.arctan2(half, np.trace(rest) - 1)
        report[f"twist {s}"] = round(float(np.degrees(angle)), 1)
        for k, share in ((2, 1 / 3), (1, 2 / 3)):
            sin, cos = np.sin(angle * share), np.cos(angle * share)
            cross = np.array([[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]])
            r = np.eye(3) + sin * cross + (1 - cos) * cross @ cross
            m = np.eye(4)
            m[:3, :3] = r
            m[:3, 3] = elbow_goal - r @ elbow_goal
            maps[f"lowerarm_twist_0{k}_{s}"] = m @ maps[f"lowerarm_{s}"]

        for f in FINGERS:
            r = r_hand
            for k in (1, 2, 3):
                name, after = f"{f}_0{k}_{s}", f"{f}_0{k + 1}_{s}"
                if k < 3:
                    r = arc(r @ (at[after] - at[name]), goal[after] - goal[name]) @ r
                    limb(name, at[name], at[after], goal[name], goal[after], r, size)
                else:
                    r = arc(r @ axes[name], way[name]) @ r
                    maps[name] = placed(size * r, at[name], goal[name])

        thigh, knee, ankle, ball = (at[f"{n}_{s}"] for n in ("thigh", "calf", "foot", "ball"))
        thigh_goal, knee_goal, ankle_goal, ball_goal = (goal[f"{n}_{s}"] for n in ("thigh", "calf", "foot", "ball"))
        # Soles stay on the floor: the ankle keeps the height the boot gives it, and feet only turn about the upright.
        ankle_goal = np.array([ankle_goal[0], ankle[1], ankle_goal[2]])
        limb(f"thigh_{s}", thigh, knee, thigh_goal, knee_goal, arc(knee - thigh, knee_goal - thigh_goal))
        limb(f"calf_{s}", knee, ankle, knee_goal, ankle_goal, arc(ankle - knee, ankle_goal - knee_goal))
        level = np.array([1.0, 0.0, 1.0])
        r_foot = arc((ball - ankle) * level, (ball_goal - ankle_goal) * level)
        maps[f"foot_{s}"] = maps[f"ball_{s}"] = placed(r_foot, ankle, ankle_goal)
        report[f"toe joint {s}"] = float(np.linalg.norm(((maps[f"ball_{s}"] @ np.append(ball, 1))[:3] - ball_goal) * level))
    return maps, report


# Unreal's spine has more joints. Each bone goes to the mannequin's bones that cover the same height.
SPLIT = {
    "root": {"hips": 1}, "pelvis": {"hips": 1}, "center_of_mass": {"hips": 1},
    "spine_01": {"hips": 0.8, "spine1": 0.2}, "spine_02": {"spine1": 1},
    "spine_03": {"spine1": 0.45, "spine2": 0.55}, "spine_04": {"spine2": 0.5, "spine3": 0.5}, "spine_05": {"spine3": 1},
    "neck_01": {"neck": 1}, "neck_02": {"neck": 0.5, "head": 0.5}, "head": {"head": 1},
}


def folded(name, parents):
    """The bones of `maps` that a source bone follows, with shares."""
    if name in SPLIT:
        return SPLIT[name]
    if name in BONE or re.match(r"lowerarm_twist_0[12]_[lr]$", name):
        return {name: 1}
    side = name[-1]
    # `half` helpers sit in a joint and turn half as far.
    joint = re.match(r"(index|middle|ring|pinky|thumb)_0([123])_half_[lr]$", name)
    if joint:
        finger, k = joint[1], int(joint[2])
        before = f"{finger}_0{k - 1}_{side}" if k > 1 else f"hand_{side}"
        return {before: 0.5, f"{finger}_0{k}_{side}": 0.5}
    up = parents.get(name)
    if up and up != "root":
        return folded(up, parents)
    for start, bone in (("clavicle", "clavicle"), ("upperarm", "upperarm"), ("lowerarm", "lowerarm"), ("wrist", "hand"),
                        ("thigh", "thigh"), ("calf", "calf"), ("ankle", "foot"), ("bigtoe", "ball")):
        if name.startswith(start):
            return {f"{bone}_{side}": 1}
    raise SystemExit(f"no bone for {name}")


def final(name):
    """The twist helpers have their own way into the rest pose, but afterwards they are the forearm."""
    return BONE[re.sub(r"_twist_0[12]", "", name)]


def thinned(o, share):
    """Fewer triangles, with the normals of the full surface."""
    full = o.copy()
    full.data = o.data.copy()
    bpy.context.collection.objects.link(full)
    m = o.modifiers.new("fewer", "DECIMATE")
    m.ratio = share
    m.use_collapse_triangulate = True
    n = o.modifiers.new("normals", "DATA_TRANSFER")
    n.object = full
    n.use_loop_data = True
    n.data_types_loops = {"CUSTOM_NORMAL"}
    n.loop_mapping = "POLYINTERP_LNORPROJ"
    graph = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(o.evaluated_get(graph), preserve_all_data_layers=True, depsgraph=graph)
    o.modifiers.clear()
    o.data = mesh
    bpy.data.objects.remove(full)


def hidden(points, normals, triangles, covers, reach=0.05):
    """Triangles with a cover above every corner, two rows in from the edge of what is covered."""
    trees = [BVHTree.FromPolygons([Vector(p) for p in c["at"]], c["tri"].tolist()) for c in covers]
    under = np.zeros(len(points), bool)
    for i, (p, n) in enumerate(zip(points, normals)):
        p, n = Vector(p), Vector(n)
        under[i] = any(t.ray_cast(p - n * 0.004, n, reach)[0] is not None for t in trees)
    for _ in range(2):
        edge = np.zeros(len(points), bool)
        edge[triangles[~under[triangles].all(axis=1)].ravel()] = True
        under &= ~edge
    return under[triangles].all(axis=1)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.wm.fbx_import(filepath=MODEL)
    rig = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    parents = {o.name: o.parent.name for o in bpy.data.objects if o.type == "EMPTY" and o.parent}
    parents |= {b.name: b.parent.name for b in rig.data.bones if b.parent}
    at = {b.name: ours(rig.matrix_world @ b.head_local) for b in rig.data.bones}
    # Which of its own axes a finger bone points along, seen from its middle bone.
    axes = {}
    world = rig.matrix_world.to_3x3()
    for s in "lr":
        for f in FINGERS:
            a, b, c = (rig.data.bones[f"{f}_0{k}_{s}"] for k in (1, 2, 3))
            line = unit(at[c.name] - at[b.name])
            own = [unit(ours(world @ b.matrix_local.to_3x3().col[k])) for k in range(3)]
            k = int(np.argmax([abs(x @ line) for x in own]))
            axes[c.name] = unit(ours(world @ c.matrix_local.to_3x3().col[k])) * np.sign(own[k] @ line)
    maps, report = fitting(at, axes)
    for k, v in report.items():
        print("fit", k, v)

    pieces = []
    for o in sorted((o for o in bpy.data.objects if o.type == "MESH"), key=lambda o: o.name):
        if o.name.startswith(LEFT_OUT):
            continue
        before = sum(len(p.vertices) - 2 for p in o.data.polygons)
        o.modifiers.clear()
        if o.name in KEEP:
            thinned(o, KEEP[o.name])
        pieces += read(o, maps, parents, before)

    whole = {}
    for p in pieces:
        whole.setdefault(p["object"], []).append(p)
    covers = lambda names: [c for n in names for c in whole.get(n, [])]
    for p in pieces:
        out = hidden(p["at"], p["normal"], p["tri"], covers(UNDER.get(p["object"], []))) if p["object"] in UNDER else None
        if out is not None:
            print(f"{p['object']}: {out.sum()} of {len(out)} triangles are never seen")
            p["tri"] = p["tri"][~out]
        if p["object"] in UNDER_VEST:
            out = hidden(p["at"], p["normal"], p["tri"], covers(UNDER_VEST[p["object"]]), 0.12)
            print(f"{p['object']}: {out.sum()} of {len(out)} triangles are under the vest")
            p["vest"] = p["tri"][~out]
    write(pieces)


def read(o, maps, parents, before):
    mesh = o.data
    if any(len(p.vertices) > 4 for p in mesh.polygons):
        import bmesh
        b = bmesh.new()
        b.from_mesh(mesh)
        bmesh.ops.triangulate(b, faces=[f for f in b.faces if len(f.verts) > 4])
        b.to_mesh(mesh)
        b.free()
    uv = mesh.uv_layers[0]
    mesh.calc_tangents(uvmap=uv.name)
    mesh.calc_loop_triangles()
    loops = len(mesh.loops)
    vertex, texture, normal, tangent, side = (np.empty(loops * n, t) for n, t in ((1, np.int32), (2, np.float32), (3, np.float32), (3, np.float32), (1, np.float32)))
    mesh.loops.foreach_get("vertex_index", vertex)
    uv.data.foreach_get("uv", texture)
    mesh.loops.foreach_get("normal", normal)
    mesh.loops.foreach_get("tangent", tangent)
    mesh.loops.foreach_get("bitangent_sign", side)
    texture, normal, tangent = texture.reshape(-1, 2), normal.reshape(-1, 3), tangent.reshape(-1, 3)
    tris = np.array([t.loops[:] for t in mesh.loop_triangles])
    slots = np.array([mesh.polygons[t.polygon_index].material_index for t in mesh.loop_triangles])

    # Into the world, then into the mannequin's rest pose, each point with its own mix of maps.
    place = np.array(o.matrix_world)
    points = np.array([v.co[:] for v in mesh.vertices]) @ place[:3, :3].T + place[:3, 3]
    points = ours(points)
    flat = np.linalg.inv(place[:3, :3]).T
    mirrored = np.linalg.det(place[:3, :3]) < 0
    normal, tangent = unit(ours(normal @ flat.T)), unit(ours(tangent @ place[:3, :3].T))
    names = [g.name for g in o.vertex_groups]
    mix = np.zeros((len(points), 4, 4))
    weights = np.zeros((len(points), 52))
    total = np.zeros(len(points))
    known = {n: folded(n, parents) for n in names if n in parents or n in SPLIT}
    for i, v in enumerate(mesh.vertices):
        for g in v.groups:
            if g.weight <= 0 or names[g.group] not in known:
                continue
            for bone, share in known[names[g.group]].items():
                w = g.weight * share
                mix[i] += w * maps[bone]
                weights[i, final(bone)] += w
                total[i] += w
    if (total < 1e-3).any():
        raise SystemExit(f"{o.name}: {(total < 1e-3).sum()} points follow no bone")
    mix /= total[:, None, None]
    weights /= total[:, None]
    points = np.einsum("nij,nj->ni", mix[:, :3, :3], points) + mix[:, :3, 3]
    cofactor = np.linalg.inv(mix[:, :3, :3]).transpose(0, 2, 1)
    normal = unit(np.einsum("nij,nj->ni", cofactor[vertex], normal))
    tangent = np.einsum("nij,nj->ni", mix[vertex, :3, :3], tangent)
    tangent = tangent - normal * np.sum(tangent * normal, axis=1, keepdims=True)
    # Where the texture is squeezed into a point there is no direction, and any will do.
    none = np.linalg.norm(tangent, axis=1) < 1e-4
    tangent[none] = np.cross(normal[none], np.eye(3)[np.argmin(np.abs(normal[none]), axis=1)])
    tangent = unit(tangent)

    # Four bones for each point, in 255ths that add up exactly.
    best = np.argsort(-weights, axis=1, kind="stable")[:, :4]
    kept = np.take_along_axis(weights, best, axis=1)
    lost = 1 - kept.sum(axis=1)
    kept /= kept.sum(axis=1, keepdims=True)
    parts = np.floor(kept * 255).astype(int)
    for i in range(len(parts)):
        rest = kept[i] * 255 - parts[i]
        for k in np.argsort(-rest, kind="stable")[:255 - parts[i].sum()]:
            parts[i, k] += 1
    best[parts == 0] = 0

    out = []
    for slot in np.unique(slots):
        material = mesh.materials[slot].name.split(".")[0]
        if material in LEFT_OUT:
            continue
        corners = tris[slots == slot]
        used = corners.ravel()
        key = np.concatenate([vertex[used, None], np.round(texture[used] * 32768), np.round(normal[used] * 200), side[used, None]], axis=1).astype(np.int64)
        _, first, back = np.unique(key, axis=0, return_index=True, return_inverse=True)
        back = back.ravel()
        # Corners that share a vertex share the mean of their tangents.
        along = np.zeros((len(first), 3))
        np.add.at(along, back, tangent[used])
        loop = used[first]
        along = np.where(np.linalg.norm(along, axis=1, keepdims=True) < 1e-6, tangent[loop], along)
        v = vertex[loop]
        tri = back.reshape(-1, 3)
        if mirrored:
            tri = tri[:, ::-1]
        out.append({
            "object": o.name, "material": material, "at": points[v], "normal": normal[loop], "tangent": unit(along),
            "side": np.where(side[loop] < 0, -1, 1) * (-1 if mirrored else 1), "uv": texture[loop], "bones": best[v], "weights": parts[v],
            "tri": tri,
        })
        print(f"piece {o.name}/{material}: {before} triangles, now {len(tri)}, {len(v)} vertices, height {points[v][:, 1].min():.3f} to {points[v][:, 1].max():.3f}, most weight lost {lost[v].max():.3f}, uv {texture[loop].min(axis=0).round(2)} to {texture[loop].max(axis=0).round(2)}")
    return out


def write(pieces):
    row = np.dtype([("at", "<f4", 3), ("bones", "u1", 4), ("normal", "<f4", 3), ("weights", "u1", 4), ("tangent", "i1", 4), ("uv", "<f4", 2), ("none", "<u4")])
    assert row.itemsize == 48
    rows, lists, table = [], [], []
    first_vertex = first_index = 0
    for p in pieces:
        r = np.zeros(len(p["at"]), row)
        for k in ("at", "bones", "normal", "weights"):
            r[k] = p[k]
        r["tangent"][:, :3] = np.round(p["tangent"] * 127)
        r["tangent"][:, 3] = p["side"] * 127
        # Pictures start at the top.
        r["uv"] = np.stack([p["uv"][:, 0], 1 - p["uv"][:, 1]], axis=1)
        ranges = {}
        for kind in ("tri", "vest"):
            if kind in p:
                ranges[kind] = [first_index, p[kind].size]
                lists.append(p[kind].ravel() + first_vertex)
                first_index += p[kind].size
        table.append({"object": p["object"], "material": p["material"], "first": first_vertex, "count": len(r), "all": ranges["tri"], "vest": ranges.get("vest")})
        rows.append(r)
        first_vertex += len(r)
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, "geometry.bin"), "wb") as f:
        f.write(np.concatenate(rows).tobytes())
        f.write(np.concatenate(lists).astype("<u4").tobytes())
    with open(os.path.join(OUT, "geometry.json"), "w") as f:
        json.dump({"vertices": first_vertex, "indices": first_index, "pieces": table}, f, indent=1)
    print(f"geometry: {first_vertex} vertices, {first_index // 3} triangles in lists")


main()
