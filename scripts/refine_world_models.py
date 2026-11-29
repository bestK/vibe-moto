"""
Blender 5.3 Studio-Grade Zelda: Breath of the Wild / Tears of the Kingdom
World, Nature, Resource, Prop, Landmark Arch & Architectural Module Sculpting Pipeline
for Vibe Moto.

Generates 13 handcrafted GLB models in public/models/:
  Nature & Resources (instanced, COLOR_0 BVH AO + painterly gradients):
    1. pine_tree.glb      — Lush BOTW/Ghibli Hyrule Cedar with gnarled flared-root trunk,
                            multi-tiered organic overlapping bough puffs, outward-blended
                            spherical canopy normals & emerald-to-chartreuse AO gradient.
    2. palm_tree.glb      — Curved fibrous segmented Lurelin palm trunk with frond-scar rings,
                            flared root mound, 10 arching feathered V-ribbed fronds & coconuts.
    3. boulder.glb        — Stratified Hyrule mossy granite boulder formation with shoulder
                            rocks, sculpted emerald moss caps, lichen & base scree pebbles.
    4. crystal.glb        — Zelda Luminous Stone / Zonaite ore deposit: faceted basalt matrix
                            with 7 angled beveled hexagonal crystal spires & glowing inner core.
  Props & Landmarks:
    5. crate.glb          — BOTW Hyrule wooden supply crate: recessed beveled plank faces,
                            proud frame rails, diagonal braces, forged iron brackets & rivets.
    6. delivery_box.glb   — Sleek insulated cargo pod (preserves deliv_body/deliv_accent/
                            deliv_trim/deliv_metal materials) with lid seam, handle & clasps.
    7. lap_arch.glb       — Iconic Sheikah/Zonai Grand Hyrule Gate Start-Finish Arch framing
                            the overhead banner cleanly with flared carved towers, glowing
                            Sheikah rune inlays, hanging lanterns & golden crest emblem.
  Architectural Voxel Modules (1x1x1 centered):
    8. arch_block.glb     — Single-mesh beveled Hyrule stone masonry block with recessed
                            ashlar mortar bevels & clean box-projected UVs.
    9. arch_pillar.glb    — Fluted Hyrule temple limestone pillar with sculpted plinth,
                            torus collar, gold band & carved temple capital.
   10. arch_foliage.glb   — Multi-puff flowering Hyrule hedge bush with spherical canopy
                            normals & sculpted cream/gold 5-petal wildflowers.
   11. arch_glass.glb     — Framed bronze mullion glass panel with beveled sill & lintel.
   12. arch_neon.glb      — Carved ancient Sheikah-rune luminous light strip housing.
   13. arch_computer.glb  — Sheikah-Slate-inspired glowing ancient terminal console.

Run:
  /opt/homebrew/bin/blender --background --python scripts/refine_world_models.py
  /opt/homebrew/bin/blender --background --python scripts/refine_world_models.py -- --only pine_tree boulder
"""

import math
import os
import random
import sys
import bmesh
import bpy
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(REPO_ROOT, "public", "models")
os.makedirs(OUT_DIR, exist_ok=True)


# ---------------------------------------------------------------------------
# Color & Noise Helpers
# ---------------------------------------------------------------------------
def srgb_to_linear(c: float) -> float:
    c = max(0.0, min(1.0, c))
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_srgb(hex_int: int):
    return (
        ((hex_int >> 16) & 0xFF) / 255.0,
        ((hex_int >> 8) & 0xFF) / 255.0,
        (hex_int & 0xFF) / 255.0,
    )


def hex_lin(hex_int: int):
    r, g, b = hex_srgb(hex_int)
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b))


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * max(0.0, min(1.0, t))


def lerp_rgb(c0, c1, t: float):
    t = max(0.0, min(1.0, t))
    return (
        c0[0] + (c1[0] - c0[0]) * t,
        c0[1] + (c1[1] - c0[1]) * t,
        c0[2] + (c1[2] - c0[2]) * t,
    )


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    if abs(edge1 - edge0) < 1e-6:
        return 0.0
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def trig_fbm3(x: float, y: float, z: float, seed: float = 0.0) -> float:
    """Smooth deterministic 3D pseudo-fractal noise in [-1, 1] for organic sculpting."""
    v = 0.0
    amp = 0.55
    freq = 1.0
    px, py, pz = x + seed * 3.17, y + seed * 5.71, z + seed * 2.39
    for i in range(3):
        n = (
            math.sin(px * freq * 1.7 + math.cos(py * freq * 1.3 + i))
            * math.cos(py * freq * 1.9 + math.sin(pz * freq * 1.5 - i))
            + math.sin(pz * freq * 2.1 + math.cos(px * freq * 1.4 + i * 2.0))
        ) * 0.5
        v += n * amp
        amp *= 0.48
        freq *= 2.07
    return max(-1.0, min(1.0, v))


# ---------------------------------------------------------------------------
# Core Scene, Transform & Material Utilities
# ---------------------------------------------------------------------------
def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_pbr_mat(
    name: str,
    color_lin,
    metallic: float = 0.0,
    roughness: float = 0.72,
    emission_lin=None,
    emission_strength: float = 0.0,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color_lin, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if emission_lin is not None and emission_strength > 0.0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission_lin, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def scene_bounds(objs):
    mins = Vector((1e9, 1e9, 1e9))
    maxs = Vector((-1e9, -1e9, -1e9))
    for o in objs:
        if o.type != "MESH":
            continue
        for c in o.bound_box:
            w = o.matrix_world @ Vector(c)
            for i in range(3):
                mins[i] = min(mins[i], w[i])
                maxs[i] = max(maxs[i], w[i])
    return mins, maxs


def apply_all_transforms(objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        if o.type == "MESH":
            o.select_set(True)
            bpy.context.view_layer.objects.active = o
    if bpy.context.selected_objects:
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def normalize_meshes(
    meshes,
    target_height=None,
    target_width=None,
    center_xy=True,
    ground_z=True,
    center_z=False,
    z_offset=0.0,
):
    apply_all_transforms(meshes)
    mins, maxs = scene_bounds(meshes)
    sz = maxs - mins
    scale = 1.0
    if target_height is not None and sz.z > 1e-4:
        scale = target_height / sz.z
    elif target_width is not None and sz.x > 1e-4:
        scale = target_width / sz.x

    if abs(scale - 1.0) > 1e-5:
        s_mat = Matrix.Scale(scale, 4)
        for m in meshes:
            m.matrix_world = s_mat @ m.matrix_world
        apply_all_transforms(meshes)
        mins, maxs = scene_bounds(meshes)

    dx = -(mins.x + maxs.x) * 0.5 if center_xy else 0.0
    dy = -(mins.y + maxs.y) * 0.5 if center_xy else 0.0
    dz = -(mins.z + maxs.z) * 0.5 if center_z else (-mins.z if ground_z else 0.0)
    dz += z_offset
    if abs(dx) > 1e-5 or abs(dy) > 1e-5 or abs(dz) > 1e-5:
        t_mat = Matrix.Translation((dx, dy, dz))
        for m in meshes:
            m.matrix_world = t_mat @ m.matrix_world
        apply_all_transforms(meshes)


def set_smooth(obj, smooth=True):
    for p in obj.data.polygons:
        p.use_smooth = smooth


def join_objects(objs, name: str):
    if not objs:
        return None
    if len(objs) == 1:
        objs[0].name = name
        return objs[0]
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    joined = bpy.context.active_object
    joined.name = name
    return joined


def add_beveled_box(
    loc,
    size,
    mat,
    bevel=0.02,
    segs=2,
    rot=(0.0, 0.0, 0.0),
    smooth=True,
    name="Box",
):
    # Always build, scale, bevel, and rotate at origin (0,0,0), THEN translate to loc!
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 0.0))
    o = bpy.context.active_object
    o.name = name
    o.scale = size
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel > 0.0:
        mod = o.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel
        mod.segments = segs
        mod.use_clamp_overlap = True
        bpy.ops.object.modifier_apply(modifier=mod.name)
    if rot != (0.0, 0.0, 0.0):
        o.rotation_euler = rot
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
    o.location = loc
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)
    set_smooth(o, smooth)
    o.data.materials.append(mat)
    return o


def add_cylinder(
    loc,
    radius,
    depth,
    mat,
    verts=14,
    rot=(0.0, 0.0, 0.0),
    scale=(1.0, 1.0, 1.0),
    bevel=0.0,
    smooth=True,
    name="Cyl",
):
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=verts, radius=radius, depth=depth, location=(0.0, 0.0, 0.0)
    )
    o = bpy.context.active_object
    o.name = name
    o.scale = scale
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel > 0.0:
        mod = o.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 1
        mod.use_clamp_overlap = True
        bpy.ops.object.modifier_apply(modifier=mod.name)
    if rot != (0.0, 0.0, 0.0):
        o.rotation_euler = rot
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
    o.location = loc
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)
    set_smooth(o, smooth)
    o.data.materials.append(mat)
    return o


def add_cone(
    loc,
    r1,
    r2,
    depth,
    mat,
    verts=14,
    rot=(0.0, 0.0, 0.0),
    scale=(1.0, 1.0, 1.0),
    smooth=True,
    name="Cone",
):
    bpy.ops.mesh.primitive_cone_add(
        vertices=verts, radius1=r1, radius2=r2, depth=depth, location=(0.0, 0.0, 0.0)
    )
    o = bpy.context.active_object
    o.name = name
    o.scale = scale
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if rot != (0.0, 0.0, 0.0):
        o.rotation_euler = rot
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
    o.location = loc
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)
    set_smooth(o, smooth)
    o.data.materials.append(mat)
    return o


def make_tapered_tube(
    points,
    radii,
    mat,
    ring_verts=10,
    flute_amp=0.0,
    flute_count=5,
    flute_twist=0.0,
    cap_start=True,
    cap_end=True,
    smooth=True,
    name="Tube",
):
    """Builds a smooth organic tapered tube along a 3D spine with optional bark fluting."""
    mesh = bpy.data.meshes.new(name + "_Mesh")
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bm = bmesh.new()

    rings = []
    n_pts = len(points)
    prev_u = None
    for i, p in enumerate(points):
        pt = Vector(p)
        r = radii[i]
        t_frac = i / max(1, n_pts - 1)
        if i == 0:
            tang = (Vector(points[1]) - pt).normalized()
        elif i == n_pts - 1:
            tang = (pt - Vector(points[i - 1])).normalized()
        else:
            tang = (Vector(points[i + 1]) - Vector(points[i - 1])).normalized()
        if tang.length < 1e-5:
            tang = Vector((0, 0, 1))

        if prev_u is None:
            ref = Vector((0, 0, 1)) if abs(tang.z) < 0.9 else Vector((1, 0, 0))
            u = ref.cross(tang).normalized()
        else:
            # Parallel transport to prevent twisting glitches
            u = (prev_u - tang * prev_u.dot(tang))
            if u.length < 1e-5:
                ref = Vector((0, 0, 1)) if abs(tang.z) < 0.9 else Vector((1, 0, 0))
                u = ref.cross(tang)
            u.normalize()
        prev_u = u
        v = tang.cross(u).normalized()

        ring = []
        for k in range(ring_verts):
            ang = (2.0 * math.pi * k) / ring_verts
            rr = r
            if flute_amp > 0.0:
                rr *= 1.0 + flute_amp * math.sin(ang * flute_count + t_frac * flute_twist)
            pos = pt + (u * math.cos(ang) + v * math.sin(ang)) * rr
            ring.append(bm.verts.new(pos))
        rings.append(ring)

    for i in range(n_pts - 1):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(ring_verts):
            kn = (k + 1) % ring_verts
            bm.faces.new([r0[k], r0[kn], r1[kn], r1[k]])

    if cap_start and len(rings[0]) >= 3:
        bm.faces.new(list(reversed(rings[0])))
    if cap_end and len(rings[-1]) >= 3:
        bm.faces.new(rings[-1])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    set_smooth(obj, smooth)
    mesh.materials.append(mat)
    return obj


# ---------------------------------------------------------------------------
# BVH Raytraced Ambient Occlusion + Painterly BOTW Vertex Color Baker
# ---------------------------------------------------------------------------
def build_hemisphere_dirs(n=24):
    dirs = []
    golden = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(n):
        z = (i + 0.5) / n
        r = math.sqrt(max(0.0, 1.0 - z * z))
        theta = golden * i
        dirs.append(Vector((math.cos(theta) * r, math.sin(theta) * r, z)).normalized())
    return dirs


HEMI_DIRS = build_hemisphere_dirs(24)


def build_combined_bvh(meshes):
    bm_all = bmesh.new()
    for o in meshes:
        if o.type != "MESH":
            continue
        bm_tmp = bmesh.new()
        bm_tmp.from_mesh(o.data)
        bmesh.ops.transform(bm_tmp, matrix=o.matrix_world, verts=bm_tmp.verts)
        v_map = {}
        for v in bm_tmp.verts:
            v_map[v.index] = bm_all.verts.new(v.co)
        bm_all.verts.ensure_lookup_table()
        for f in bm_tmp.faces:
            try:
                bm_all.faces.new([v_map[v.index] for v in f.verts])
            except ValueError:
                pass
        bm_tmp.free()

    bmesh.ops.triangulate(bm_all, faces=bm_all.faces)
    bvh = BVHTree.FromBMesh(bm_all)
    bm_all.free()
    return bvh


def extract_slot_colors(mesh, emissive_boost=0.35):
    slot_colors = []
    slot_emissive = []
    for mat in mesh.materials:
        is_em = False
        if mat and mat.use_nodes:
            bsdf = mat.node_tree.nodes.get("Principled BSDF")
            if bsdf:
                bc = bsdf.inputs["Base Color"].default_value
                r, g, b = bc[0], bc[1], bc[2]
                if (
                    "Emission Strength" in bsdf.inputs
                    and bsdf.inputs["Emission Strength"].default_value > 0.01
                ):
                    is_em = True
                    es = bsdf.inputs["Emission Strength"].default_value * emissive_boost
                    ec = bsdf.inputs["Emission Color"].default_value
                    r = min(1.0, r + ec[0] * es)
                    g = min(1.0, g + ec[1] * es)
                    b = min(1.0, b + ec[2] * es)
                slot_colors.append((r, g, b))
                slot_emissive.append(is_em)
                continue
        slot_colors.append((0.88, 0.88, 0.88))
        slot_emissive.append(False)
    if not slot_colors:
        slot_colors.append((0.88, 0.88, 0.88))
        slot_emissive.append(False)
    return slot_colors, slot_emissive


def bake_bvh_ao_and_colors(
    meshes,
    ao_strength=0.44,
    ao_dist=2.0,
    height_grad=0.14,
    ground_plane=True,
    emissive_boost=0.36,
    preserve_materials=False,
    color_fn=None,
    min_ao_clamp=0.38,
):
    """
    Traces 24-ray hemisphere BVH AO across all meshes in the scene and bakes
    (painterly_color * AO * sky_gradient) into COLOR_0 ("Color").

    color_fn (optional): callable(obj, wp, wn, base_rgb, is_emissive, h_t, ao_raw) -> (r, g, b)
    preserve_materials=False -> wires single shared ao_baked_vc material (for instanced assets).
    preserve_materials=True  -> keeps EVERY named material intact (metallic/roughness/emission!)
                                while wiring ShaderNodeVertexColor -> Principled BSDF Base Color
                                so Blender 5.3 exports COLOR_0 cleanly!
    """
    bvh = build_combined_bvh(meshes)
    mins, maxs = scene_bounds(meshes)
    z_min = mins.z
    z_span = max(0.01, maxs.z - mins.z)

    for o in meshes:
        if o.type != "MESH":
            continue
        mesh = o.data
        while mesh.color_attributes:
            mesh.color_attributes.remove(mesh.color_attributes[0])
        col_attr = mesh.color_attributes.new(name="Color", type="BYTE_COLOR", domain="CORNER")
        mesh.color_attributes.active_color = col_attr

        slot_colors, slot_emissive = extract_slot_colors(
            mesh, emissive_boost=0.0 if preserve_materials else emissive_boost
        )

        v_ao_raw = {}
        v_factor = {}
        v_wp = {}
        v_wn = {}
        v_ht = {}
        mw = o.matrix_world
        rot_m = mw.to_3x3()

        for v in mesh.vertices:
            wp = mw @ v.co
            wn = (rot_m @ v.normal).normalized()
            if wn.length < 1e-4:
                wn = Vector((0, 0, 1))

            up = Vector((0, 0, 1)) if abs(wn.z) < 0.9 else Vector((1, 0, 0))
            tx = up.cross(wn).normalized()
            ty = wn.cross(tx).normalized()

            occ = 0.0
            origin = wp + wn * 0.012
            for d in HEMI_DIRS:
                wdir = (tx * d.x + ty * d.y + wn * d.z).normalized()
                hit_loc, _, _, hit_dist = bvh.ray_cast(origin, wdir, ao_dist)
                if hit_loc is not None:
                    occ += 1.0 - (hit_dist / ao_dist) * 0.62
                elif ground_plane and wdir.z < -0.05:
                    t_g = (z_min - origin.z) / wdir.z
                    if 0.0 < t_g < ao_dist:
                        occ += (1.0 - (t_g / ao_dist) * 0.72) * 0.66

            ao_raw = 1.0 - min(1.0, occ / len(HEMI_DIRS))
            ao = 1.0 - (1.0 - ao_raw) * ao_strength
            h_t = max(0.0, min(1.0, (wp.z - z_min) / z_span))
            grad = (1.0 - height_grad) + height_grad * (h_t ** 0.72)
            sky_bias = 0.94 + 0.08 * max(-1.0, min(1.0, wn.z))
            v_ao_raw[v.index] = ao_raw
            v_factor[v.index] = max(min_ao_clamp, min(1.08, ao * grad * sky_bias))
            v_wp[v.index] = wp
            v_wn[v.index] = wn
            v_ht[v.index] = h_t

        for poly in mesh.polygons:
            mi = poly.material_index if poly.material_index < len(slot_colors) else 0
            base_rgb = slot_colors[mi]
            is_em = slot_emissive[mi]
            for li in poly.loop_indices:
                vi = mesh.loops[li].vertex_index
                f = v_factor[vi]
                if is_em:
                    # Emissive surfaces resist dark AO so runes/lanterns glow crisply
                    f = lerp(f, 1.0, 0.72)
                if color_fn is not None:
                    br, bg, bb = color_fn(
                        o, v_wp[vi], v_wn[vi], base_rgb, is_em, v_ht[vi], v_ao_raw[vi]
                    )
                else:
                    br, bg, bb = base_rgb
                col_attr.data[li].color = (
                    max(0.0, min(1.0, br * f)),
                    max(0.0, min(1.0, bg * f)),
                    max(0.0, min(1.0, bb * f)),
                    1.0,
                )

        if preserve_materials:
            # Wire ShaderNodeVertexColor -> Principled BSDF Base Color on each existing material
            # so Blender 5.3 exports COLOR_0 while keeping material names, roughness, metalness & emission!
            for mat in mesh.materials:
                if not mat:
                    continue
                mat.use_nodes = True
                nt = mat.node_tree
                bsdf = nt.nodes.get("Principled BSDF")
                if not bsdf:
                    continue
                if not any(n.type == "VERTEX_COLOR" for n in nt.nodes):
                    vcol = nt.nodes.new("ShaderNodeVertexColor")
                    vcol.layer_name = "Color"
                    nt.links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
        else:
            vc_mat = bpy.data.materials.get("ao_baked_vc")
            if not vc_mat:
                vc_mat = bpy.data.materials.new(name="ao_baked_vc")
                vc_mat.use_nodes = True
                nt = vc_mat.node_tree
                bsdf = nt.nodes.get("Principled BSDF")
                bsdf.inputs["Roughness"].default_value = 0.72
                bsdf.inputs["Metallic"].default_value = 0.04
                vcol = nt.nodes.new("ShaderNodeVertexColor")
                vcol.layer_name = "Color"
                nt.links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
            mesh.materials.clear()
            mesh.materials.append(vc_mat)
            for poly in mesh.polygons:
                poly.material_index = 0


def apply_spherical_canopy_normals(obj, center: Vector, blend: float = 0.74, up_bias: float = 0.24):
    """
    Classic Zelda: BOTW / Studio Ghibli foliage normal transfer!
    Blends each face-corner normal toward the smooth outward vector from the canopy centroid
    so cel-shading forms lush, painterly sunlit/shadow sweeps across the whole crown
    instead of noisy per-triangle shading facets.
    """
    mesh = obj.data
    set_smooth(obj, True)
    mw = obj.matrix_world
    inv_rot = mw.to_3x3().inverted()
    loop_normals = [Vector((0.0, 0.0, 1.0))] * len(mesh.loops)

    for poly in mesh.polygons:
        for li in poly.loop_indices:
            vi = mesh.loops[li].vertex_index
            v = mesh.vertices[vi]
            wp = mw @ v.co
            geo_n = (mw.to_3x3() @ v.normal).normalized()
            if geo_n.length < 1e-4:
                geo_n = Vector((0.0, 0.0, 1.0))

            out_vec = wp - center
            if out_vec.length < 1e-4:
                out_vec = Vector((0.0, 0.0, 1.0))
            else:
                out_vec.normalize()
            # Gentle skyward bias gives sunlit crown tops crisp luminous BOTW highlights
            sph_n = (out_vec + Vector((0.0, 0.0, up_bias))).normalized()
            blended_world = (geo_n * (1.0 - blend) + sph_n * blend).normalized()
            loop_normals[li] = (inv_rot @ blended_world).normalized()

    mesh.normals_split_custom_set(loop_normals)


def export_glb(filename: str, export_texcoords: bool = False, export_colors: bool = True):
    path = os.path.join(OUT_DIR, filename)
    kwargs = dict(
        filepath=path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=export_texcoords,
        export_attributes=export_colors,
        export_materials="EXPORT",
        export_skins=False,
        export_animations=False,
    )
    if export_colors:
        kwargs["export_vertex_color"] = "MATERIAL"
    bpy.ops.export_scene.gltf(**kwargs)

    # Collect stats for verification summary
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    mins, maxs = scene_bounds(meshes)
    tris = sum(max(1, len(p.vertices) - 2) for m in meshes for p in m.data.polygons)
    sz = os.path.getsize(path)
    dims = maxs - mins
    print(
        f"[nature-sculptor] {filename:18s} | {sz:7,d} B | {tris:4d} tris | "
        f"min=({mins.x:+.2f},{mins.y:+.2f},{mins.z:+.2f}) "
        f"max=({maxs.x:+.2f},{maxs.y:+.2f},{maxs.z:+.2f}) "
        f"size=({dims.x:.2f},{dims.y:.2f},{dims.z:.2f})"
    )
    return {"bytes": sz, "tris": tris, "mins": mins, "maxs": maxs}


# ---------------------------------------------------------------------------
# 1. PINE TREE — Lush Ghibli / BOTW Hyrule Cedar with Spherical Canopy Normals
# Target: height 10.80m, XY ~7.6m x 7.4m, grounded Z=0, ~2,200-2,700 tris
# ---------------------------------------------------------------------------
def build_pine_tree():
    clear_scene()
    rng = random.Random(101)

    mat_bark = make_pbr_mat("pine_bark", hex_lin(0x6D452B), roughness=0.88)
    mat_leaf = make_pbr_mat("pine_foliage", hex_lin(0x2F8E49), roughness=0.76)

    trunk_parts = []
    # Main slightly sinuous tapered Hyrule cedar trunk with vertical bark ridges
    spine = [
        (0.00, 0.00, 0.00),
        (0.03, -0.02, 0.85),
        (0.07, -0.04, 2.00),
        (0.04, 0.03, 3.60),
        (-0.04, 0.05, 5.40),
        (-0.02, 0.02, 7.20),
        (0.00, 0.00, 8.90),
    ]
    radii = [0.64, 0.48, 0.39, 0.32, 0.24, 0.16, 0.07]
    trunk = make_tapered_tube(
        spine,
        radii,
        mat_bark,
        ring_verts=10,
        flute_amp=0.11,
        flute_count=5,
        flute_twist=1.2,
        name="Pine_TrunkMain",
    )
    trunk_parts.append(trunk)

    # 5 Sculpted flared buttress roots gripping the hillside at Z=0
    for r_idx in range(5):
        ang = (2.0 * math.pi * r_idx) / 5.0 + rng.uniform(-0.18, 0.18)
        ca, sa = math.cos(ang), math.sin(ang)
        root_len = rng.uniform(1.05, 1.45)
        r_pts = [
            (ca * 0.25, sa * 0.25, 1.05),
            (ca * 0.56, sa * 0.56, 0.48),
            (ca * (root_len * 0.78), sa * (root_len * 0.78), 0.16),
            (ca * root_len, sa * root_len, 0.00),
        ]
        r_rads = [0.24, 0.18, 0.12, 0.05]
        trunk_parts.append(
            make_tapered_tube(r_pts, r_rads, mat_bark, ring_verts=6, name=f"Pine_Root_{r_idx}")
        )

    # 4 Exposed lower timber bough arms peeking cleanly underneath the lowest foliage tier
    for b_idx in range(4):
        ang = (2.0 * math.pi * b_idx) / 4.0 + 0.45
        ca, sa = math.cos(ang), math.sin(ang)
        z0 = 2.65 + (b_idx % 2) * 0.55
        b_pts = [
            (ca * 0.18, sa * 0.18, z0),
            (ca * 1.15, sa * 1.15, z0 - 0.12),
            (ca * 2.05, sa * 2.05, z0 - 0.04),
        ]
        trunk_parts.append(
            make_tapered_tube(b_pts, [0.15, 0.10, 0.05], mat_bark, ring_verts=6, name=f"Pine_Branch_{b_idx}")
        )

    trunk_obj = join_objects(trunk_parts, "Pine_Trunk")

    # Multi-tiered sculptural Ghibli/BOTW Hyrule Cedar sweeping bough clusters!
    # Each bough is sculpted as a wide, feathered, overlapping cedar bough-tuft (NOT round bubbles!)
    foliage_parts = []

    def add_cedar_bough(center_xyz, r_rad, r_tan, rz, yaw, droop=0.38, seed=0.0, subdiv=1):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=subdiv, radius=1.0, location=(0, 0, 0))
        o = bpy.context.active_object
        bm = bmesh.new()
        bm.from_mesh(o.data)
        ca, sa = math.cos(yaw), math.sin(yaw)
        for v in bm.verts:
            p = v.co
            # Local frame: lx = outward radial along bough, ly = tangential width, lz = vertical
            lx = p.x
            ly = p.y
            lz = p.z
            # Fan out wider toward outer half of bough, then taper to a soft sculpted cedar tip!
            fan = 1.0 + 0.28 * max(0.0, lx) - 0.42 * (max(0.0, lx) ** 2.4)
            # Scalloped multi-tuft needle fringe along outer rim
            th = math.atan2(ly, lx)
            fringe = 1.0 + 0.16 * math.cos(th * 6.0 + seed) + 0.10 * trig_fbm3(lx * 2.0, ly * 2.0, lz * 2.0, seed)
            sx = lx * r_rad * fringe
            sy = ly * r_tan * fan * fringe
            # Domed sunlit top, crisply flattened underside + graceful outward-downward cedar bough droop
            sz = lz * rz * (0.52 if lz < 0.0 else 1.05)
            out_t = max(0.0, (lx + 0.35) / 1.35)
            sz -= (out_t ** 1.7) * droop * rz
            # Subtle upward curl at very tip of Japanese/Hyrule cedar boughs!
            if lx > 0.65:
                sz += ((lx - 0.65) ** 2.0) * 0.45 * rz
            # Rotate local bough by yaw into world space
            wx = sx * ca - sy * sa + center_xyz[0]
            wy = sx * sa + sy * ca + center_xyz[1]
            wz = sz + center_xyz[2]
            v.co = Vector((wx, wy, wz))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(o.data)
        bm.free()
        set_smooth(o, True)
        o.data.materials.append(mat_leaf)
        foliage_parts.append(o)

    # 6 lush overlapping Hyrule Cedar bough tiers -> ~2,650 tris total (strictly inside 800-2,800 instanced budget!)
    # (z_center, ring_radius, count, r_radial, r_tang, rz, droop, phase)
    tiers = [
        (3.40, 1.92, 5, 2.15, 1.56, 0.80, 0.56, 0.12),
        (4.65, 1.68, 5, 1.94, 1.44, 0.78, 0.52, 0.72),
        (5.90, 1.38, 5, 1.68, 1.24, 0.74, 0.46, 0.22),
        (7.10, 1.06, 4, 1.44, 1.14, 0.70, 0.40, 0.80),
        (8.25, 0.72, 4, 1.14, 0.90, 0.66, 0.32, 0.35),
        (9.28, 0.38, 3, 0.84, 0.68, 0.62, 0.22, 0.90),
    ]

    puff_seed = 1.0
    for t_idx, (tz, ring_r, count, r_rad, r_tan, rz, droop, phase) in enumerate(tiers):
        # Inner core bridge puff per tier so zero hollow gaps appear from below
        add_cedar_bough(
            (0.0, 0.0, tz + 0.18),
            ring_r * 0.82,
            ring_r * 0.82,
            rz * 0.88,
            yaw=phase,
            droop=0.0,
            seed=puff_seed,
            subdiv=1,
        )
        puff_seed += 1.7
        for k in range(count):
            ang = phase + (2.0 * math.pi * k) / count + rng.uniform(-0.12, 0.12)
            rr = ring_r * rng.uniform(0.92, 1.08)
            z_jit = rng.uniform(-0.14, 0.16)
            cx = math.cos(ang) * rr
            cy = math.sin(ang) * rr
            add_cedar_bough(
                (cx, cy, tz + z_jit),
                r_rad * rng.uniform(0.92, 1.08),
                r_tan * rng.uniform(0.92, 1.08),
                rz * rng.uniform(0.92, 1.08),
                yaw=ang,
                droop=droop,
                seed=puff_seed,
                subdiv=2,
            )
            puff_seed += 2.3

    # Tapered sculpted cedar crown apex tuft
    add_cedar_bough((0.0, 0.0, 10.12), 0.62, 0.58, 0.88, yaw=0.3, droop=0.0, seed=42.0, subdiv=2)
    add_cedar_bough((0.05, -0.04, 10.65), 0.34, 0.32, 0.48, yaw=1.4, droop=0.0, seed=55.0, subdiv=1)

    canopy_obj = join_objects(foliage_parts, "Pine_Canopy")
    meshes = [trunk_obj, canopy_obj]
    normalize_meshes(meshes, target_height=10.80, center_xy=True, ground_z=True)

    # Painterly Zelda BOTW color palette callback:
    # - Bark: rich warm cedar with subtle mossy root base & dark furrow crevices
    # - Canopy: deep blue-teal pine undersides -> vibrant Hyrule emerald mid -> sunlit chartreuse crown tips!
    bark_base = hex_lin(0x73492D)
    bark_moss = hex_lin(0x3F7A3E)
    leaf_deep = hex_lin(0x195E44)     # Cool deep Ghibli pine shadow
    leaf_mid = hex_lin(0x2E9149)      # Vibrant Hyrule emerald
    leaf_sun = hex_lin(0x63C246)      # Luminous sunlit chartreuse-green tips

    def pine_color_fn(obj, wp, wn, base_rgb, is_em, h_t, ao_raw):
        if obj.name == "Pine_Trunk":
            # Mossy collar near ground (Z < 1.2m) + warm sunlit upper bark
            moss_w = smoothstep(1.35, 0.15, wp.z) * smoothstep(-0.1, 0.55, wn.z) * 0.55
            n_var = trig_fbm3(wp.x * 2.2, wp.y * 2.2, wp.z * 1.4, 7.1) * 0.08
            c = lerp_rgb(bark_base, bark_moss, moss_w)
            return (c[0] * (1.0 + n_var), c[1] * (1.0 + n_var), c[2] * (1.0 + n_var))
        else:
            # Radial + vertical + upward-facing sunlit chartreuse bloom
            r_xy = math.hypot(wp.x, wp.y)
            canopy_h = smoothstep(2.4, 10.6, wp.z)
            sun_expose = smoothstep(-0.35, 0.85, wn.z) * 0.55 + canopy_h * 0.35 + smoothstep(1.2, 3.8, r_xy) * 0.18
            sun_expose += trig_fbm3(wp.x * 0.85, wp.y * 0.85, wp.z * 0.85, 3.3) * 0.12
            sun_expose = max(0.0, min(1.0, sun_expose))
            if sun_expose < 0.48:
                c = lerp_rgb(leaf_deep, leaf_mid, sun_expose / 0.48)
            else:
                c = lerp_rgb(leaf_mid, leaf_sun, (sun_expose - 0.48) / 0.52)
            return c

    # Step 1: Bake TRUE 24-ray BVH AO using geometric normals so deep inner pockets darken richly!
    bake_bvh_ao_and_colors(
        meshes,
        ao_strength=0.52,
        ao_dist=3.4,
        height_grad=0.14,
        ground_plane=True,
        preserve_materials=False,
        color_fn=pine_color_fn,
        min_ao_clamp=0.34,
    )

    # Step 2: Apply classic BOTW/Ghibli outward-blended spherical canopy normals!
    apply_spherical_canopy_normals(canopy_obj, center=Vector((0.0, 0.0, 5.4)), blend=0.74, up_bias=0.28)
    return export_glb("pine_tree.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 2. PALM TREE — Lurelin Village Tropical Hyrule Palm
# Target: height 9.40m, XY ~6.0m x 5.6m, grounded Z=0, ~2,000-2,600 tris
# ---------------------------------------------------------------------------
def build_palm_tree():
    clear_scene()
    rng = random.Random(202)

    mat_trunk = make_pbr_mat("palm_trunk", hex_lin(0x966E48), roughness=0.86)
    mat_coco = make_pbr_mat("palm_coconut", hex_lin(0x6D4525), roughness=0.68)
    mat_frond = make_pbr_mat("palm_frond", hex_lin(0x45A840), roughness=0.72)

    # Curved fibrous segmented trunk with articulated frond-scar collar rings!
    n_segs = 14
    trunk_h = 7.75
    lean_x = 0.72
    lean_y = 0.28
    ring_verts = 9

    def trunk_center(t):
        # Graceful tropical S-curve lean
        cx = lean_x * math.sin(t * math.pi * 0.72) + 0.14 * math.sin(t * math.pi * 1.4)
        cy = lean_y * (t ** 1.35)
        cz = t * trunk_h
        return Vector((cx, cy, cz))

    def trunk_radius(t):
        # Broad flared knobby base tapering smoothly to slender crown collar
        base_flare = 0.34 * ((1.0 - min(1.0, t / 0.18)) ** 2.0)
        return 0.33 * (1.0 - 0.50 * (t ** 0.85)) + base_flare

    bm_t = bmesh.new()
    rings = []
    # Each segment has 2 rings: bottom recessed scar notch + top proud flared collar lip!
    for s in range(n_segs):
        t0 = s / n_segs
        t1 = (s + 0.84) / n_segs
        t_list = [(t0, 0.92 if s > 0 else 1.05), (t1, 1.09 if s > 0 else 1.0)]
        for t_val, r_mult in t_list:
            pt = trunk_center(t_val)
            tang = (trunk_center(min(1.0, t_val + 0.02)) - trunk_center(max(0.0, t_val - 0.02))).normalized()
            ref = Vector((1, 0, 0)) if abs(tang.x) < 0.8 else Vector((0, 1, 0))
            u = ref.cross(tang).normalized()
            v = tang.cross(u).normalized()
            r = trunk_radius(t_val) * r_mult
            ring = []
            for k in range(ring_verts):
                ang = (2.0 * math.pi * k) / ring_verts + (s * 0.12)
                flute = 1.0 + (0.10 if t_val < 0.15 else 0.03) * math.cos(ang * 5.0)
                pos = pt + (u * math.cos(ang) + v * math.sin(ang)) * (r * flute)
                ring.append(bm_t.verts.new(pos))
            rings.append(ring)

    # Crown capital bulb
    top_pt = trunk_center(1.0)
    crown_ring = []
    for k in range(ring_verts):
        ang = (2.0 * math.pi * k) / ring_verts
        crown_ring.append(bm_t.verts.new(top_pt + Vector((math.cos(ang) * 0.24, math.sin(ang) * 0.24, 0.14))))
    rings.append(crown_ring)

    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(ring_verts):
            kn = (k + 1) % ring_verts
            bm_t.faces.new([r0[k], r0[kn], r1[kn], r1[k]])
    bm_t.faces.new(list(reversed(rings[0])))
    bm_t.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm_t, faces=bm_t.faces)

    trunk_mesh = bpy.data.meshes.new("Palm_Trunk_Mesh")
    bm_t.to_mesh(trunk_mesh)
    bm_t.free()
    trunk_obj = bpy.data.objects.new("Palm_Trunk", trunk_mesh)
    bpy.context.collection.objects.link(trunk_obj)
    set_smooth(trunk_obj, True)
    trunk_mesh.materials.append(mat_trunk)

    # Flared root mound pebbles/buttresses at base Z=0
    root_parts = [trunk_obj]
    for r_idx in range(5):
        ang = (2.0 * math.pi * r_idx) / 5.0 + 0.3
        ca, sa = math.cos(ang), math.sin(ang)
        pts = [
            (ca * 0.22, sa * 0.22, 0.62),
            (ca * 0.58, sa * 0.58, 0.24),
            (ca * 0.88, sa * 0.88, 0.00),
        ]
        root_parts.append(make_tapered_tube(pts, [0.18, 0.13, 0.06], mat_trunk, ring_verts=6, name=f"Palm_Root_{r_idx}"))
    trunk_obj = join_objects(root_parts, "Palm_Trunk")

    # Plump hanging coconut cluster tucked beneath the palm crown
    coco_parts = []
    for ci in range(5):
        ang = (2.0 * math.pi * ci) / 5.0 + 0.4
        c_pos = top_pt + Vector((math.cos(ang) * 0.30, math.sin(ang) * 0.30, -0.26 - (ci % 2) * 0.12))
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.22, location=c_pos)
        co = bpy.context.active_object
        co.scale = (1.0, 0.92, 1.18)
        co.rotation_euler = (rng.uniform(-0.25, 0.25), rng.uniform(-0.25, 0.25), ang)
        bpy.ops.object.transform_apply(rotation=True, scale=True)
        set_smooth(co, True)
        co.data.materials.append(mat_coco)
        coco_parts.append(co)
    coco_obj = join_objects(coco_parts, "Palm_Coconuts")

    # 10 Gracefully Arching Multi-Segment Sculpted Feathered Palm Fronds
    # Each frond has a raised central V-midrib, serrated leaflet silhouette, and solid underside thickness!
    frond_parts = []

    def build_frond(yaw, length, rise_h, droop_h, max_width, roll=0.0, z_off=0.05):
        bm = bmesh.new()
        n_u = 11  # Spine segments from stem to pointed tip
        dir_xy = Vector((math.cos(yaw), math.sin(yaw), 0.0))
        side_xy = Vector((-math.sin(yaw), math.cos(yaw), 0.0))
        origin = top_pt + Vector((0.0, 0.0, z_off)) + dir_xy * 0.12

        # Cross-section per spine step: 5 verts around closed V-ribbed diamond profile
        # [left_edge, mid_top_ridge, right_edge, mid_bottom_keel] -> solid 3D frond!
        sections = []
        for i in range(n_u):
            t = i / (n_u - 1)
            # Graceful parabolic palm arch: rises near crown, sweeps out, droops elegantly at tip
            dist = length * (t ** 0.95)
            h_arch = rise_h * math.sin(t * math.pi * 0.72) - droop_h * (t ** 2.35)
            spine_pt = origin + dir_xy * dist + Vector((0.0, 0.0, h_arch))

            # Leaf width envelope + subtle feathered leaflet notches along outer edge!
            env = math.sin(min(1.0, (t + 0.04) ** 0.78) * math.pi)
            feather = 1.0 - (0.20 if (i % 2 == 1 and 1 <= i <= n_u - 2) else 0.0)
            w = max_width * env * feather
            # V-fold droop of left/right leaflets away from central midrib
            v_droop = (0.14 + 0.24 * t) * w
            rib_thick = max(0.025, 0.085 * (1.0 - 0.75 * t))

            # Local rolled side axis
            s_vec = (side_xy * math.cos(roll) + Vector((0, 0, 1)) * math.sin(roll)).normalized()
            up_vec = Vector((0, 0, 1))

            if i == n_u - 1:
                # Pointed frond tip vertex
                tip_v = bm.verts.new(spine_pt)
                sections.append([tip_v])
            else:
                v_l = bm.verts.new(spine_pt - s_vec * w - up_vec * v_droop)
                v_t = bm.verts.new(spine_pt + up_vec * rib_thick)
                v_r = bm.verts.new(spine_pt + s_vec * w - up_vec * v_droop)
                v_b = bm.verts.new(spine_pt - up_vec * (rib_thick * 0.75))
                sections.append([v_l, v_t, v_r, v_b])

        for i in range(len(sections) - 1):
            s0 = sections[i]
            s1 = sections[i + 1]
            if len(s1) == 1:
                tip = s1[0]
                for k in range(4):
                    kn = (k + 1) % 4
                    bm.faces.new([s0[k], s0[kn], tip])
            else:
                for k in range(4):
                    kn = (k + 1) % 4
                    bm.faces.new([s0[k], s0[kn], s1[kn], s1[k]])

        # Cap stem base
        bm.faces.new(list(reversed(sections[0])))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

        m = bpy.data.meshes.new("PalmFrond_Mesh")
        bm.to_mesh(m)
        bm.free()
        o = bpy.data.objects.new("PalmFrond", m)
        bpy.context.collection.objects.link(o)
        set_smooth(o, True)
        m.materials.append(mat_frond)
        frond_parts.append(o)

    # Outer whorl: 7 lush, broad, gracefully arching Lurelin coastal fronds
    for k in range(7):
        yaw = (2.0 * math.pi * k) / 7.0 + rng.uniform(-0.11, 0.11)
        build_frond(
            yaw=yaw,
            length=rng.uniform(3.15, 3.65),
            rise_h=rng.uniform(0.85, 1.18),
            droop_h=rng.uniform(1.65, 2.25),
            max_width=rng.uniform(0.72, 0.86),
            roll=rng.uniform(-0.15, 0.15),
            z_off=0.02,
        )

    # Inner upper whorl: 4 sunlit rising crown fronds giving lush layered tropical silhouette
    for k in range(4):
        yaw = (2.0 * math.pi * k) / 4.0 + 0.52 + rng.uniform(-0.14, 0.14)
        build_frond(
            yaw=yaw,
            length=rng.uniform(2.35, 2.75),
            rise_h=rng.uniform(1.55, 1.92),
            droop_h=rng.uniform(0.72, 1.15),
            max_width=rng.uniform(0.58, 0.70),
            roll=rng.uniform(-0.12, 0.12),
            z_off=0.14,
        )

    frond_obj = join_objects(frond_parts, "Palm_Fronds")
    meshes = [trunk_obj, coco_obj, frond_obj]
    normalize_meshes(meshes, target_height=9.40, center_xy=True, ground_z=True)

    # Recompute crown center after normalization
    _, maxs = scene_bounds([trunk_obj])
    crown_center = Vector((trunk_center(1.0).x * 0.4, trunk_center(1.0).y * 0.4, maxs.z - 0.1))

    trunk_light = hex_lin(0xA47B52)
    trunk_scar = hex_lin(0x6D4B2E)
    frond_stem = hex_lin(0x6A9B32)
    frond_mid = hex_lin(0x3CA23E)
    frond_tip = hex_lin(0x7EC944)
    coco_dark = hex_lin(0x633C1F)
    coco_husk = hex_lin(0x886234)

    def palm_color_fn(obj, wp, wn, base_rgb, is_em, h_t, ao_raw):
        if obj.name == "Palm_Trunk":
            # Periodic frond-scar horizontal bark rings!
            band = 0.5 + 0.5 * math.sin(wp.z * 11.2)
            c = lerp_rgb(trunk_scar, trunk_light, 0.35 + 0.65 * band)
            return c
        elif obj.name == "Palm_Coconuts":
            return lerp_rgb(coco_dark, coco_husk, smoothstep(-0.3, 0.7, wn.z))
        else:
            # Tropical sunlit frond gradient from golden-olive rib -> lush emerald -> sunlit chartreuse tip
            dist_crown = math.hypot(wp.x - crown_center.x, wp.y - crown_center.y)
            t_out = smoothstep(0.3, 3.1, dist_crown)
            sun = smoothstep(-0.2, 0.85, wn.z)
            c = lerp_rgb(frond_stem, frond_mid, smoothstep(0.0, 0.42, t_out))
            c = lerp_rgb(c, frond_tip, smoothstep(0.45, 1.0, t_out) * 0.65 + sun * 0.30)
            return c

    bake_bvh_ao_and_colors(
        meshes,
        ao_strength=0.46,
        ao_dist=2.6,
        height_grad=0.12,
        ground_plane=True,
        preserve_materials=False,
        color_fn=palm_color_fn,
        min_ao_clamp=0.38,
    )
    # Gentle upward-blended canopy normals on fronds so sunlit arches shine cleanly
    apply_spherical_canopy_normals(frond_obj, center=Vector((0.0, 0.0, 7.2)), blend=0.45, up_bias=0.35)
    return export_glb("palm_tree.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 3. BOULDER — BOTW Hyrule Mossy Stratified Granite Boulder Formation
# Target: height 3.60m, XY ~3.2m x 3.2m, grounded Z=0, ~1,100-1,500 tris
# ---------------------------------------------------------------------------
def build_boulder():
    clear_scene()
    rng = random.Random(303)

    mat_rock = make_pbr_mat("boulder_granite", hex_lin(0x988E7F), roughness=0.90)
    mat_moss = make_pbr_mat("boulder_moss", hex_lin(0x49A244), roughness=0.80)

    def make_sculpted_rock(center, scale_xyz, rot_euler, subdiv=2, seed=1.0, strata=0.18, flat=True, name="Rock"):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=subdiv, radius=1.0, location=(0, 0, 0))
        o = bpy.context.active_object
        o.name = name
        bm = bmesh.new()
        bm.from_mesh(o.data)

        # Crisp BOTW chiseled granite cliff planes (bold angular rock facets, NOT rounded clay!)
        plane_dirs = [
            Vector((0.84, 0.32, 0.43)).normalized(),
            Vector((-0.80, 0.38, 0.46)).normalized(),
            Vector((0.18, -0.88, 0.44)).normalized(),
            Vector((-0.38, -0.60, -0.70)).normalized(),
            Vector((0.14, 0.16, 0.98)).normalized(),
            Vector((-0.66, -0.54, 0.52)).normalized(),
            Vector((0.70, -0.56, 0.44)).normalized(),
            Vector((0.05, 0.86, 0.50)).normalized(),
        ]
        rot_m = Euler(rot_euler).to_matrix()

        for v in bm.verts:
            p = v.co.copy()
            for idx, pd in enumerate(plane_dirs):
                d_val = p.dot(pd)
                limit = 0.72 + 0.15 * math.sin(seed * 3.1 + idx * 1.9)
                if d_val > limit:
                    p -= pd * (d_val - limit) * 0.86
            # Distinct terraced Hyrule geological strata shelves
            step_z = math.sin(p.z * 8.2 + seed) * strata
            n3 = trig_fbm3(p.x * 2.1, p.y * 2.1, p.z * 2.1, seed) * 0.18
            p.x = (p.x + n3 * 0.75 + step_z * 0.42) * scale_xyz[0]
            p.y = (p.y + n3 * 0.75 - step_z * 0.32) * scale_xyz[1]
            p.z = (p.z + n3 * 0.45) * scale_xyz[2]
            if p.z < -scale_xyz[2] * 0.62:
                p.z = -scale_xyz[2] * 0.62 + (p.z + scale_xyz[2] * 0.62) * 0.20
            v.co = (rot_m @ p) + Vector(center)

        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(o.data)
        bm.free()
        set_smooth(o, not flat)
        o.data.materials.append(mat_rock)
        return o

    rock_parts = [
        # Main towering asymmetric chiseled Hyrule granite cliff formation
        make_sculpted_rock((0.0, 0.0, 1.55), (1.38, 1.24, 1.88), (0.08, -0.10, 0.4), subdiv=3, seed=2.1, flat=True, name="MainBoulder"),
        # Secondary left-front angular shoulder rock
        make_sculpted_rock((-0.92, -0.42, 0.85), (0.86, 0.78, 1.02), (-0.12, 0.18, 1.3), subdiv=2, seed=5.4, flat=True, name="ShoulderRockA"),
        # Secondary right-rear buttress rock
        make_sculpted_rock((0.88, 0.45, 0.72), (0.82, 0.90, 0.86), (0.14, -0.15, 2.5), subdiv=2, seed=8.7, flat=True, name="ShoulderRockB"),
    ]
    # 5 Grounded base pebbles / scree stones hugging Z=0
    pebble_specs = [
        ((-1.25, 0.55, 0.24), (0.42, 0.36, 0.30), 11.2),
        ((0.35, -1.12, 0.22), (0.46, 0.38, 0.28), 14.6),
        ((1.22, -0.45, 0.26), (0.38, 0.44, 0.32), 18.3),
        ((-0.45, 1.15, 0.20), (0.40, 0.34, 0.25), 21.9),
        ((0.95, 1.08, 0.18), (0.32, 0.30, 0.22), 25.1),
    ]
    for idx, (loc, sc, sd) in enumerate(pebble_specs):
        rock_parts.append(
            make_sculpted_rock(loc, sc, (0.1, 0.1, idx * 0.9), subdiv=1, seed=sd, strata=0.06, flat=True, name=f"Pebble_{idx}")
        )

    rock_obj = join_objects(rock_parts, "Boulder_Rock")

    # Sculpted emerald moss blankets CONFORMED directly to the top rock surfaces via BVH projection!
    # Zero hovering lips — looks like genuine lush Hyrule moss draping over granite shelves!
    rock_bvh = build_combined_bvh([rock_obj])
    bm_moss = bmesh.new()
    bm_src = bmesh.new()
    bm_src.from_mesh(rock_obj.data)
    bm_src.faces.ensure_lookup_table()
    bm_src.normal_update()

    # Duplicate upward-facing granite faces (normal.z > 0.52 and above Z > 0.65m) and thicken into lush moss turf!
    top_faces = [
        f for f in bm_src.faces
        if f.normal.z > 0.52 and f.calc_center_median().z > 0.68
    ]
    if top_faces:
        v_copy = {}
        for f in top_faces:
            verts_top = []
            for v in f.verts:
                if v.index not in v_copy:
                    # Slight organic cushion puff thickness along upward normal
                    puff = 0.08 + 0.05 * max(0.0, trig_fbm3(v.co.x * 2.2, v.co.y * 2.2, v.co.z * 2.2, 13.7))
                    v_copy[v.index] = bm_moss.verts.new(v.co + v.normal * puff + Vector((0, 0, 0.03)))
                verts_top.append(v_copy[v.index])
            try:
                bm_moss.faces.new(verts_top)
            except ValueError:
                pass
        # Extrude perimeter edges gently inward/downward into the rock so moss has crisp plush 3D thickness!
        bmesh.ops.recalc_face_normals(bm_moss, faces=bm_moss.faces)
        boundary_edges = [e for e in bm_moss.edges if e.is_boundary]
        if boundary_edges:
            ret = bmesh.ops.extrude_edge_only(bm_moss, edges=boundary_edges)
            ext_verts = [g for g in ret["geom"] if isinstance(g, bmesh.types.BMVert)]
            for v in ext_verts:
                # Tuck extruded moss skirt snugly down into the rock surface
                hit, hit_n, _, _ = rock_bvh.find_nearest(v.co)
                if hit is not None:
                    v.co = hit - hit_n * 0.05
                else:
                    v.co.z -= 0.14
        bmesh.ops.recalc_face_normals(bm_moss, faces=bm_moss.faces)
    bm_src.free()

    moss_mesh = bpy.data.meshes.new("Boulder_Moss_Mesh")
    bm_moss.to_mesh(moss_mesh)
    bm_moss.free()
    moss_obj = bpy.data.objects.new("Boulder_Moss", moss_mesh)
    bpy.context.collection.objects.link(moss_obj)
    set_smooth(moss_obj, True)
    moss_mesh.materials.append(mat_moss)

    meshes = [rock_obj, moss_obj]
    normalize_meshes(meshes, target_height=3.60, center_xy=True, ground_z=True)

    # Painterly granite strata + lichen + emerald moss cap palette
    rock_sun = hex_lin(0xB4A995)     # Warm sunlit Hyrule limestone ridge
    rock_mid = hex_lin(0x8D8476)     # Classic Hyrule granite
    rock_dark = hex_lin(0x615D58)    # Cool slate-taupe fissure shadow
    lichen_tint = hex_lin(0x7EA45A)  # Subtle pale sage lichen on upper rock faces
    moss_deep = hex_lin(0x2F7E3D)
    moss_sun = hex_lin(0x6BC24A)

    def boulder_color_fn(obj, wp, wn, base_rgb, is_em, h_t, ao_raw):
        if obj.name == "Boulder_Moss":
            t = smoothstep(-0.1, 0.9, wn.z) * 0.65 + smoothstep(1.0, 3.5, wp.z) * 0.35
            t += trig_fbm3(wp.x * 1.8, wp.y * 1.8, wp.z * 1.8, 9.2) * 0.12
            return lerp_rgb(moss_deep, moss_sun, t)
        else:
            # Geological strata bands + subtle lichen speckles on upward ledges
            strata_v = 0.5 + 0.5 * math.sin(wp.z * 3.8 + trig_fbm3(wp.x, wp.y, wp.z, 4.4) * 1.6)
            c = lerp_rgb(rock_dark, rock_mid, 0.35 + 0.65 * strata_v)
            c = lerp_rgb(c, rock_sun, smoothstep(0.15, 0.85, wn.z) * 0.55 + h_t * 0.25)
            # Subtle sage lichen / moss stain on top-facing granite shelves
            lichen_m = smoothstep(0.58, 0.90, wn.z) * smoothstep(0.1, 0.5, trig_fbm3(wp.x * 2.6, wp.y * 2.6, wp.z * 2.0, 12.0))
            c = lerp_rgb(c, lichen_tint, lichen_m * 0.42)
            return c

    bake_bvh_ao_and_colors(
        meshes,
        ao_strength=0.52,
        ao_dist=2.4,
        height_grad=0.14,
        ground_plane=True,
        preserve_materials=False,
        color_fn=boulder_color_fn,
        min_ao_clamp=0.36,
    )
    return export_glb("boulder.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 4. CRYSTAL — Zelda Luminous Stone / Zonaite Ore Deposit
# Target: XY ~1.68m x 1.50m, Z [-0.08, +1.78], ~950-1,350 tris
# Note: WorldRenderer multiplies resCrystalInst by instanceColor per ResourceNodeKind,
#       so spires stay bright luminous aqua-white-gold while basalt stays moody charcoal!
# ---------------------------------------------------------------------------
def build_crystal():
    clear_scene()

    mat_basalt = make_pbr_mat("crys_basalt", hex_lin(0x3D4657), roughness=0.88)
    mat_spire = make_pbr_mat(
        "crys_spire",
        hex_lin(0xDDFBF8),
        metallic=0.12,
        roughness=0.18,
        emission_lin=hex_lin(0x78F6EE),
        emission_strength=0.85,
    )

    # Dark faceted volcanic basalt ore matrix base (crisp flat-shaded rock outcrop!)
    basalt_parts = []
    basalt_blobs = [
        ((0.0, 0.0, 0.16), (0.82, 0.74, 0.34), (0.0, 0.0, 0.3), 2, 1.5),
        ((-0.44, 0.26, 0.14), (0.42, 0.38, 0.28), (0.12, -0.18, 1.1), 1, 4.2),
        ((0.46, -0.22, 0.13), (0.40, 0.42, 0.26), (-0.15, 0.14, 2.3), 1, 7.8),
        ((0.10, 0.44, 0.10), (0.36, 0.32, 0.22), (0.1, 0.1, 0.8), 1, 11.4),
    ]
    for idx, (loc, sc, rot, sd, nseed) in enumerate(basalt_blobs):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=sd, radius=1.0, location=(0, 0, 0))
        o = bpy.context.active_object
        bm = bmesh.new()
        bm.from_mesh(o.data)
        rm = Euler(rot).to_matrix()
        for v in bm.verts:
            p = v.co.copy()
            k = 1.0 + 0.18 * trig_fbm3(p.x * 2.5, p.y * 2.5, p.z * 2.5, nseed)
            p.x *= sc[0] * k
            p.y *= sc[1] * k
            p.z *= sc[2] * k
            if p.z < -0.18:
                p.z = -0.18
            v.co = (rm @ p) + Vector(loc)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(o.data)
        bm.free()
        set_smooth(o, False)
        o.data.materials.append(mat_basalt)
        basalt_parts.append(o)

    basalt_obj = join_objects(basalt_parts, "Crystal_Basalt")

    # 7 Sculpted Beveled Hexagonal Crystal Spires with asymmetric quartz-cut faceted tips!
    spire_parts = []

    def make_hex_spire(rad, height, loc, rot, tip_skew=(0.04, -0.03), name="Spire"):
        bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=rad, depth=height * 0.66, location=(0, 0, 0))
        o = bpy.context.active_object
        o.name = name
        bm = bmesh.new()
        bm.from_mesh(o.data)
        shaft_h = height * 0.66
        for v in bm.verts:
            v.co.z += shaft_h * 0.5
            # Slight sculptural flare at mid-crown before pyramidal tip
            if v.co.z < shaft_h * 0.5:
                v.co.x *= 0.82
                v.co.y *= 0.82
            else:
                v.co.x *= 1.08
                v.co.y *= 1.08
                # Natural quartz angled shoulder cut
                v.co.z += (v.co.x * tip_skew[0] + v.co.y * tip_skew[1]) * 1.4
        bm.faces.ensure_lookup_table()
        bm.normal_update()
        tops = [f for f in bm.faces if f.normal.z > 0.65]
        if tops:
            res = bmesh.ops.poke(bm, faces=tops)
            for v in res["verts"]:
                v.co.z = height
                v.co.x += tip_skew[0] * rad
                v.co.y += tip_skew[1] * rad
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(o.data)
        bm.free()

        # Crisp beveled longitudinal edges so cel-shaded specular/rim highlights gleam along every ridge!
        mod = o.modifiers.new("Bevel", "BEVEL")
        mod.width = rad * 0.14
        mod.segments = 1
        mod.use_clamp_overlap = True
        bpy.ops.object.select_all(action="DESELECT")
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.modifier_apply(modifier=mod.name)

        o.location = loc
        o.rotation_euler = rot
        bpy.ops.object.transform_apply(location=True, rotation=True)
        set_smooth(o, False)
        o.data.materials.append(mat_spire)
        spire_parts.append(o)

    spire_specs = [
        # Tall hero central Luminous Stone spire
        (0.24, 1.62, (0.00, 0.00, 0.18), (0.05, -0.06, 0.25), (0.06, -0.04)),
        # 3 Medium flanking spires radiating asymmetrically
        (0.19, 1.24, (-0.28, 0.14, 0.16), (0.20, -0.34, 1.15), (-0.05, 0.04)),
        (0.18, 1.08, (0.28, -0.14, 0.16), (-0.22, 0.36, -0.60), (0.05, 0.05)),
        (0.16, 0.94, (-0.12, -0.30, 0.14), (0.34, 0.18, 2.05), (-0.04, -0.06)),
        # 3 Low crystalline offshoot shards emerging from the basalt matrix
        (0.13, 0.72, (0.14, 0.30, 0.14), (-0.42, -0.16, 0.85), (0.04, -0.03)),
        (0.12, 0.58, (-0.44, -0.10, 0.12), (0.12, -0.58, 0.45), (-0.05, 0.02)),
        (0.11, 0.54, (0.42, 0.18, 0.12), (-0.28, 0.54, 1.70), (0.03, 0.04)),
    ]
    for i, (r, h, loc, rot, sk) in enumerate(spire_specs):
        make_hex_spire(r, h, loc, rot, tip_skew=sk, name=f"Spire_{i}")

    spire_obj = join_objects(spire_parts, "Crystal_Spires")
    meshes = [basalt_obj, spire_obj]
    normalize_meshes(meshes, target_height=1.90, center_xy=True, ground_z=True, z_offset=-0.08)

    basalt_dark = hex_lin(0x323A4A)
    basalt_edge = hex_lin(0x556278)
    crys_core = hex_lin(0x8CF4EC)     # Luminous turquoise-aqua inner base
    crys_mid = hex_lin(0xD8FDFB)      # Bright crystalline ice-cyan
    crys_tip = hex_lin(0xFFFDF0)      # Radiant sunlit white-gold tip

    def crystal_color_fn(obj, wp, wn, base_rgb, is_em, h_t, ao_raw):
        if obj.name == "Crystal_Basalt":
            t = smoothstep(-0.2, 0.85, wn.z) * 0.75 + smoothstep(0.0, 0.45, wp.z) * 0.25
            return lerp_rgb(basalt_dark, basalt_edge, t)
        else:
            # Bright vertical crystalline gradient from glowing turquoise core to radiant white-gold tip!
            ht_c = smoothstep(0.12, 1.72, wp.z)
            if ht_c < 0.48:
                return lerp_rgb(crys_core, crys_mid, ht_c / 0.48)
            return lerp_rgb(crys_mid, crys_tip, (ht_c - 0.48) / 0.52)

    bake_bvh_ao_and_colors(
        meshes,
        ao_strength=0.40,
        ao_dist=1.1,
        height_grad=0.08,
        ground_plane=True,
        emissive_boost=0.22,
        preserve_materials=False,
        color_fn=crystal_color_fn,
        min_ao_clamp=0.42,
    )
    return export_glb("crystal.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 5. CRATE — Detailed BOTW Hyrule Wooden Supply Crate
# Target: centered at (0,0,0), size ~1.24 x 1.24 x 1.12m, ~1,300-1,800 tris
# ---------------------------------------------------------------------------
def build_crate():
    clear_scene()

    mat_plank = make_pbr_mat("crate_plank", hex_lin(0xA46B38), roughness=0.80)
    mat_frame = make_pbr_mat("crate_frame", hex_lin(0x734826), roughness=0.76)
    mat_iron = make_pbr_mat("crate_iron", hex_lin(0x2F3848), metallic=0.55, roughness=0.44)
    mat_rivet = make_pbr_mat("crate_rivet", hex_lin(0x9BA5B6), metallic=0.65, roughness=0.34)
    mat_emblem = make_pbr_mat(
        "crate_gold",
        hex_lin(0xF8BE3D),
        metallic=0.45,
        roughness=0.28,
        emission_lin=hex_lin(0xFFC84D),
        emission_strength=0.90,
    )

    parts_plank = []
    parts_frame = []
    parts_iron = []
    parts_rivet = []
    parts_emblem = []

    w, d, h = 1.24, 1.24, 1.12
    hw, hd, hh = w * 0.5, d * 0.5, h * 0.5

    # Inner dark backing core (prevents seeing through plank gaps)
    parts_frame.append(add_beveled_box((0, 0, 0), (w - 0.14, d - 0.14, h - 0.14), mat_frame, bevel=0.01, segs=1, name="Core"))

    # Recessed individually beveled timber planks on all 4 side faces + top & bottom (3 wide stylized Zelda planks per face)
    n_planks = 3
    plank_span = (h - 0.22) / n_planks
    for i in range(n_planks):
        pz = -hh + 0.11 + (i + 0.5) * plank_span
        for s in (-1.0, 1.0):
            # Front/Back (+/-Y)
            parts_plank.append(
                add_beveled_box(
                    (0.0, s * (hd - 0.065), pz),
                    (w - 0.18, 0.05, plank_span - 0.018),
                    mat_plank,
                    bevel=0.009,
                    segs=1,
                    name=f"PlankY_{i}_{s}",
                )
            )
            # Left/Right (+/-X)
            parts_plank.append(
                add_beveled_box(
                    (s * (hw - 0.065), 0.0, pz),
                    (0.05, d - 0.18, plank_span - 0.018),
                    mat_plank,
                    bevel=0.009,
                    segs=1,
                    name=f"PlankX_{i}_{s}",
                )
            )

    # Top & bottom recessed planks
    top_span = (w - 0.22) / n_planks
    for i in range(n_planks):
        px = -hw + 0.11 + (i + 0.5) * top_span
        for s in (-1.0, 1.0):
            parts_plank.append(
                add_beveled_box(
                    (px, 0.0, s * (hh - 0.065)),
                    (top_span - 0.018, d - 0.18, 0.05),
                    mat_plank,
                    bevel=0.009,
                    segs=1,
                    name=f"PlankZ_{i}_{s}",
                )
            )

    # Proud structural outer frame rails (12 heavy beveled edge timbers!)
    rail = 0.125
    # 4 Vertical corner posts
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            parts_frame.append(
                add_beveled_box(
                    (sx * (hw - rail * 0.5), sy * (hd - rail * 0.5), 0.0),
                    (rail, rail, h),
                    mat_frame,
                    bevel=0.014,
                    segs=1,
                    name="Post",
                )
            )
    # 8 Horizontal top/bottom rails
    for sz in (-1.0, 1.0):
        z_pos = sz * (hh - rail * 0.5)
        for s in (-1.0, 1.0):
            parts_frame.append(
                add_beveled_box(
                    (0.0, s * (hd - rail * 0.5), z_pos),
                    (w - rail * 1.6, rail, rail),
                    mat_frame,
                    bevel=0.014,
                    segs=1,
                    name="RailX",
                )
            )
            parts_frame.append(
                add_beveled_box(
                    (s * (hw - rail * 0.5), 0.0, z_pos),
                    (rail, d - rail * 1.6, rail),
                    mat_frame,
                    bevel=0.014,
                    segs=1,
                    name="RailY",
                )
            )

    # Diagonal cross braces on all 4 side faces
    diag_len = math.hypot(w - 0.24, h - 0.24)
    diag_ang = math.atan2(h - 0.24, w - 0.24)
    for s in (-1.0, 1.0):
        parts_frame.append(
            add_beveled_box(
                (0.0, s * (hd - 0.042), 0.0),
                (diag_len, 0.048, 0.115),
                mat_frame,
                bevel=0.008,
                segs=1,
                rot=(0.0, s * diag_ang, 0.0),
                name="DiagY",
            )
        )
        parts_frame.append(
            add_beveled_box(
                (s * (hw - 0.042), 0.0, 0.0),
                (0.048, diag_len, 0.115),
                mat_frame,
                bevel=0.008,
                segs=1,
                rot=(-s * diag_ang, 0.0, 0.0),
                name="DiagX",
            )
        )

    # 8 Forged iron corner brackets wrapping each corner + bold forged rivets (zero coplanar z-fighting!)
    br_len = 0.24
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            for sz in (-1.0, 1.0):
                cx = sx * (hw + 0.005)
                cy = sy * (hd + 0.005)
                cz = sz * (hh + 0.005)
                # Slightly staggered depths (0.136 / 0.130 / 0.124) so nested L-plates NEVER z-fight!
                parts_iron.append(
                    add_beveled_box(
                        (cx - sx * br_len * 0.5, cy - sy * 0.064, cz - sz * 0.064),
                        (br_len, 0.136, 0.136),
                        mat_iron,
                        bevel=0.0,
                        segs=1,
                        smooth=False,
                        name="BracketX",
                    )
                )
                parts_iron.append(
                    add_beveled_box(
                        (cx - sx * 0.062, cy - sy * br_len * 0.5, cz - sz * 0.062),
                        (0.130, br_len, 0.130),
                        mat_iron,
                        bevel=0.0,
                        segs=1,
                        smooth=False,
                        name="BracketY",
                    )
                )
                parts_iron.append(
                    add_beveled_box(
                        (cx - sx * 0.060, cy - sy * 0.060, cz - sz * br_len * 0.5),
                        (0.124, 0.124, br_len),
                        mat_iron,
                        bevel=0.0,
                        segs=1,
                        smooth=False,
                        name="BracketZ",
                    )
                )
                # Protruding forged rivet studs on outer faces
                for r_off in (
                    (cx - sx * 0.17, cy + sy * 0.010, cz - sz * 0.06),
                    (cx + sx * 0.010, cy - sy * 0.17, cz - sz * 0.06),
                    (cx - sx * 0.06, cy - sy * 0.06, cz + sz * 0.010),
                ):
                    parts_rivet.append(
                        add_beveled_box(r_off, (0.036, 0.036, 0.036), mat_rivet, bevel=0.0, smooth=False, name="Rivet")
                    )

    # Golden Hylian/Sheikah diamond emblem plaques on all 4 side faces + top so highway powerup crates pop!
    for s in (-1.0, 1.0):
        parts_emblem.append(
            add_beveled_box(
                (0.0, s * (hd - 0.012), 0.0),
                (0.24, 0.032, 0.24),
                mat_emblem,
                bevel=0.012,
                segs=1,
                rot=(0.0, math.pi * 0.25, 0.0),
                name="EmblemY",
            )
        )
        parts_emblem.append(
            add_beveled_box(
                (s * (hw - 0.012), 0.0, 0.0),
                (0.032, 0.24, 0.24),
                mat_emblem,
                bevel=0.012,
                segs=1,
                rot=(math.pi * 0.25, 0.0, 0.0),
                name="EmblemX",
            )
        )
    parts_emblem.append(
        add_beveled_box(
            (0.0, 0.0, hh - 0.012),
            (0.26, 0.26, 0.032),
            mat_emblem,
            bevel=0.012,
            segs=1,
            rot=(0.0, 0.0, math.pi * 0.25),
            name="EmblemTop",
        )
    )

    obj_plank = join_objects(parts_plank, "Crate_Planks")
    obj_frame = join_objects(parts_frame, "Crate_Frame")
    obj_iron = join_objects(parts_iron, "Crate_Iron")
    obj_rivet = join_objects(parts_rivet, "Crate_Rivets")
    obj_emblem = join_objects(parts_emblem, "Crate_Emblem")

    meshes = [obj_plank, obj_frame, obj_iron, obj_rivet, obj_emblem]
    normalize_meshes(meshes, target_height=1.12, center_xy=True, ground_z=False, center_z=True)

    # Hand-painted warm cedar plank variation!
    wood_a = hex_lin(0xB3763E)
    wood_b = hex_lin(0x90592C)
    frame_a = hex_lin(0x7B4C27)
    frame_b = hex_lin(0x5E381C)

    def crate_color_fn(obj, wp, wn, base_rgb, is_em, h_t, ao_raw):
        if obj.name == "Crate_Planks":
            # Distinct subtle plank-to-plank & wood-grain warmth
            plank_band = 0.5 + 0.5 * math.sin(wp.z * 16.0 + wp.x * 2.5)
            grain = trig_fbm3(wp.x * 6.0, wp.y * 6.0, wp.z * 14.0, 2.7) * 0.14
            return lerp_rgb(wood_b, wood_a, plank_band + grain)
        elif obj.name == "Crate_Frame":
            g = 0.5 + 0.5 * trig_fbm3(wp.x * 4.0, wp.y * 4.0, wp.z * 4.0, 5.1)
            return lerp_rgb(frame_b, frame_a, g)
        return base_rgb

    bake_bvh_ao_and_colors(
        meshes,
        ao_strength=0.46,
        ao_dist=0.75,
        height_grad=0.10,
        ground_plane=False,
        emissive_boost=0.28,
        preserve_materials=False,
        color_fn=crate_color_fn,
        min_ao_clamp=0.38,
    )
    return export_glb("crate.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 6. DELIVERY BOX — Sleek Insulated Delivery Cargo Pod
# Target: centered (0,0,0), size ~0.56 x 0.55 x 0.52m, ~1,100-1,500 tris
# CRITICAL: Preserves named materials deliv_body, deliv_accent, deliv_trim, deliv_metal
#           for HqAssets.ts cloneHqDeliveryBox() & prepareAoBuildingMaster()!
# ---------------------------------------------------------------------------
def build_delivery_box():
    clear_scene()

    mat_body = make_pbr_mat("deliv_body", hex_lin(0xF6BE26), metallic=0.06, roughness=0.42)
    mat_accent = make_pbr_mat("deliv_accent", hex_lin(0xFAF8F0), metallic=0.05, roughness=0.34)
    mat_trim = make_pbr_mat("deliv_trim", hex_lin(0x28303C), metallic=0.18, roughness=0.52)
    mat_metal = make_pbr_mat("deliv_metal", hex_lin(0xCBD4E0), metallic=0.72, roughness=0.26)

    body_parts = []
    accent_parts = []
    trim_parts = []
    metal_parts = []

    # Main rounded insulated pod body (lower shell + sculpted lid with seam!)
    body_parts.append(add_beveled_box((0.0, 0.0, -0.025), (0.52, 0.50, 0.37), mat_body, bevel=0.065, segs=3, name="PodBody"))
    # Overhanging chamfered top lid
    body_parts.append(add_beveled_box((0.0, 0.0, 0.185), (0.545, 0.525, 0.095), mat_body, bevel=0.032, segs=2, name="PodLid"))

    # Recessed rubber lid gasket seam around perimeter
    trim_parts.append(add_beveled_box((0.0, 0.0, 0.142), (0.552, 0.532, 0.026), mat_trim, bevel=0.008, segs=1, name="LidGasket"))

    # Molded baseplate & 4 rubber bumper feet
    trim_parts.append(add_beveled_box((0.0, 0.0, -0.228), (0.46, 0.45, 0.052), mat_trim, bevel=0.014, segs=1, name="BasePlate"))
    for sx in (-0.215, 0.215):
        for sy in (-0.205, 0.205):
            # Corner bumper pads protecting lower pod corners
            trim_parts.append(
                add_beveled_box((sx, sy, -0.175), (0.11, 0.11, 0.085), mat_trim, bevel=0.022, segs=2, name="CornerPad")
            )

    # Molded side contour ribs on left & right walls
    for sx in (-0.260, 0.260):
        for rz in (-0.07, 0.02):
            body_parts.append(
                add_beveled_box((sx, 0.0, rz), (0.018, 0.34, 0.032), mat_body, bevel=0.007, segs=1, name="SideRib")
            )

    # Reflective accent strips on rear (-Y), front (+Y), and sides
    accent_parts.append(add_beveled_box((0.0, -0.256, 0.03), (0.38, 0.022, 0.075), mat_accent, bevel=0.007, segs=1, name="RearAccent"))
    accent_parts.append(add_beveled_box((0.0, -0.256, -0.065), (0.28, 0.018, 0.032), mat_accent, bevel=0.005, segs=1, name="RearStripe"))
    for sx in (-0.264, 0.264):
        accent_parts.append(
            add_beveled_box((sx, 0.0, 0.085), (0.018, 0.36, 0.034), mat_accent, bevel=0.006, segs=1, name="SideAccent")
        )

    # Ergonomic top arch grip handle (twin mounts + curved crossbar)
    for sx in (-0.115, 0.115):
        trim_parts.append(add_beveled_box((sx, 0.0, 0.236), (0.045, 0.048, 0.028), mat_trim, bevel=0.008, segs=1, name="HandleBase"))
    handle_pts = [
        (-0.115, 0.0, 0.238),
        (-0.105, 0.0, 0.268),
        (0.000, 0.0, 0.276),
        (0.105, 0.0, 0.268),
        (0.115, 0.0, 0.238),
    ]
    metal_parts.append(
        make_tapered_tube(handle_pts, [0.013, 0.015, 0.017, 0.015, 0.013], mat_metal, ring_verts=8, name="TopHandle")
    )

    # Twin front/rear brushed metal latches/clasps straddling the lid seam!
    for sx in (-0.145, 0.145):
        metal_parts.append(add_beveled_box((sx, -0.268, 0.135), (0.046, 0.028, 0.095), mat_metal, bevel=0.007, segs=1, name="ClaspRear"))
        metal_parts.append(add_beveled_box((sx, -0.278, 0.110), (0.036, 0.018, 0.036), mat_trim, bevel=0.004, segs=1, name="ClaspTab"))
        # Front hinge knuckles (+Y)
        metal_parts.append(add_cylinder((sx, 0.262, 0.142), 0.016, 0.068, mat_metal, verts=10, rot=(0, math.pi * 0.5, 0), name="Hinge"))

    obj_body = join_objects(body_parts, "Delivery_Body")
    obj_accent = join_objects(accent_parts, "Delivery_Accent")
    obj_trim = join_objects(trim_parts, "Delivery_Trim")
    obj_metal = join_objects(metal_parts, "Delivery_Metal")
    meshes = [obj_body, obj_accent, obj_trim, obj_metal]

    normalize_meshes(meshes, target_height=0.525, center_xy=True, ground_z=False, center_z=True)

    # Preserve all 4 named materials so cloneHqDeliveryBox() tints deliv_body & deliv_accent cleanly!
    bake_bvh_ao_and_colors(
        meshes,
        ao_strength=0.36,
        ao_dist=0.65,
        height_grad=0.08,
        ground_plane=False,
        preserve_materials=True,
        min_ao_clamp=0.45,
    )
    return export_glb("delivery_box.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 7. LAP ARCH — Iconic BOTW Sheikah / Zonai Grand Hyrule Gate / Start-Finish Arch
# Target: width 19.20m ([-9.60, +9.60]), depth ~3.8m, height 8.40m (Z=0..8.40)
# Clearance: Road banner sits at Z=5.18..7.32, Y=0, X=-9.3..+9.3!
#            Towers stand at X = ±8.55m; upper carved lintel & Zonai crest sit
#            above Z=7.36m -> ZERO banner z-fighting and full highway clearance!
# Budget: ~5,000-7,500 tris, preserved named materials + real emissive glow!
# ---------------------------------------------------------------------------
def build_lap_arch():
    clear_scene()

    mat_stone = make_pbr_mat("arch_stone", hex_lin(0xBEB4A2), roughness=0.84)
    mat_stone_dark = make_pbr_mat("arch_stone_dark", hex_lin(0x525A68), roughness=0.76)
    mat_timber = make_pbr_mat("arch_timber", hex_lin(0x75492B), roughness=0.74)
    mat_gold = make_pbr_mat("arch_gold_metal", hex_lin(0xE8B949), metallic=0.68, roughness=0.28)
    mat_rune = make_pbr_mat(
        "arch_rune_glow",
        hex_lin(0x46F4EA),
        metallic=0.08,
        roughness=0.22,
        emission_lin=hex_lin(0x36F2E8),
        emission_strength=1.45,
    )
    mat_lantern = make_pbr_mat(
        "arch_lantern_glow",
        hex_lin(0xFFDF84),
        metallic=0.0,
        roughness=0.25,
        emission_lin=hex_lin(0xFFC852),
        emission_strength=1.65,
    )

    p_stone, p_dark, p_timber, p_gold, p_rune, p_lantern = [], [], [], [], [], []

    # ---- Twin Flared Monumental Hyrule Towers (X = -8.55 and +8.55) ----
    for side in (-1.0, 1.0):
        tx = side * 8.55

        # 3-Tier Stepped Carved Stone Plinth (Z = 0.0 .. 1.32)
        p_dark.append(add_beveled_box((tx, 0.0, 0.24), (2.10, 3.10, 0.48), mat_stone_dark, bevel=0.06, segs=2, name="Plinth0"))
        p_stone.append(add_beveled_box((tx, 0.0, 0.72), (1.84, 2.66, 0.50), mat_stone, bevel=0.05, segs=2, name="Plinth1"))
        p_dark.append(add_beveled_box((tx, 0.0, 1.14), (1.62, 2.28, 0.36), mat_stone_dark, bevel=0.04, segs=1, name="Plinth2"))

        # Gently Flared Tapered Monolithic Stone Tower Core (Z = 1.28 .. 7.35)
        bm_tw = bmesh.new()
        z_levels = [(1.28, 0.72, 0.96), (3.40, 0.64, 0.84), (5.50, 0.58, 0.76), (7.36, 0.68, 0.88)]
        tw_rings = []
        for zv, hx, hy in z_levels:
            ch = 0.14  # Chamfered octagonal tower shaft profile!
            pts = [
                (tx - hx + ch, -hy, zv), (tx + hx - ch, -hy, zv),
                (tx + hx, -hy + ch, zv), (tx + hx, hy - ch, zv),
                (tx + hx - ch, hy, zv), (tx - hx + ch, hy, zv),
                (tx - hx, hy - ch, zv), (tx - hx, -hy + ch, zv),
            ]
            tw_rings.append([bm_tw.verts.new(pt) for pt in pts])
        for i in range(len(tw_rings) - 1):
            r0, r1 = tw_rings[i], tw_rings[i + 1]
            for k in range(8):
                kn = (k + 1) % 8
                bm_tw.faces.new([r0[k], r0[kn], r1[kn], r1[k]])
        bm_tw.faces.new(list(reversed(tw_rings[0])))
        bm_tw.faces.new(tw_rings[-1])
        bmesh.ops.recalc_face_normals(bm_tw, faces=bm_tw.faces)
        m_tw = bpy.data.meshes.new("TowerShaft_Mesh")
        bm_tw.to_mesh(m_tw)
        bm_tw.free()
        o_tw = bpy.data.objects.new("TowerShaft", m_tw)
        bpy.context.collection.objects.link(o_tw)
        set_smooth(o_tw, False)
        m_tw.materials.append(mat_stone)
        p_stone.append(o_tw)

        # 4 Vertical Sculpted Timber Corner Structural Beams + Horizontal Stone Collar Rings
        for cx in (-0.60, 0.60):
            for cy in (-0.82, 0.82):
                p_timber.append(
                    add_beveled_box((tx + cx, cy, 4.30), (0.24, 0.24, 6.08), mat_timber, bevel=0.03, segs=1, name="TowerBeam")
                )
        for rz in (2.45, 4.85, 7.12):
            p_dark.append(add_beveled_box((tx, 0.0, rz), (1.56, 2.02, 0.24), mat_stone_dark, bevel=0.035, segs=1, name="TowerRing"))
            p_gold.append(add_beveled_box((tx, 0.0, rz + 0.14), (1.50, 1.96, 0.06), mat_gold, bevel=0.015, segs=1, name="GoldBand"))

        # Glowing Turquoise-Gold Sheikah Rune Inlay Panels on Front & Back Tower Faces (+/-Y)
        for fy in (-0.86, 0.86):
            # Recessed dark slate rune housing
            p_dark.append(add_beveled_box((tx, fy, 3.65), (0.58, 0.14, 2.10), mat_stone_dark, bevel=0.02, segs=1, name="RuneFrame"))
            # Glowing turquoise Sheikah vertical rune bar + 3 chevron diamonds
            p_rune.append(add_beveled_box((tx, fy + math.copysign(0.065, fy), 3.65), (0.14, 0.06, 1.82), mat_rune, bevel=0.015, segs=1, name="RuneCore"))
            for dz in (-0.56, 0.0, 0.56):
                p_rune.append(
                    add_beveled_box(
                        (tx, fy + math.copysign(0.075, fy), 3.65 + dz),
                        (0.28, 0.06, 0.28),
                        mat_rune,
                        bevel=0.015,
                        segs=1,
                        rot=(0.0, math.pi * 0.25, 0.0),
                        name="RuneDiamond",
                    )
                )
            # Golden rune frame studs
            for dz in (-0.98, 0.98):
                p_gold.append(
                    add_beveled_box((tx, fy + math.copysign(0.06, fy), 3.65 + dz), (0.48, 0.07, 0.09), mat_gold, bevel=0.015, segs=1, name="RuneGoldCap")
                )

        # Glowing inner-face banner mount clamps at X = tx - side * 0.82 (holding banner cleanly!)
        bx = tx - side * 0.82
        for bz in (5.24, 7.26):
            p_gold.append(add_beveled_box((bx, 0.0, bz), (0.44, 0.34, 0.18), mat_gold, bevel=0.025, segs=1, name="BannerClamp"))

        # Cantilevered Timber Lantern Bracket + Octagonal Hanging Hyrule Shrine Lantern!
        # Placed on the INNER side facing road at Z = 4.35m (well above vehicles, clear of banner!)
        lx = tx - side * 1.18
        p_timber.append(add_beveled_box((tx - side * 0.90, 0.0, 4.78), (0.98, 0.22, 0.20), mat_timber, bevel=0.025, segs=1, name="LanternArm"))
        # Angled timber knee brace supporting the lantern arm
        p_timber.append(
            add_beveled_box(
                (tx - side * 0.82, 0.0, 4.46),
                (0.76, 0.16, 0.16),
                mat_timber,
                bevel=0.02,
                segs=1,
                rot=(0.0, side * 0.72, 0.0),
                name="LanternBrace",
            )
        )
        # Hanging gold chain rod + lantern roof + glowing octagonal amber glass + bottom finial
        p_gold.append(add_cylinder((lx, 0.0, 4.54), 0.04, 0.36, mat_gold, verts=8, name="LanternChain"))
        p_dark.append(add_cone((lx, 0.0, 4.30), 0.36, 0.10, 0.24, mat_stone_dark, verts=8, smooth=False, name="LanternCap"))
        p_lantern.append(add_cylinder((lx, 0.0, 3.96), 0.24, 0.48, mat_lantern, verts=8, smooth=False, name="LanternGlow"))
        p_gold.append(add_cylinder((lx, 0.0, 3.68), 0.28, 0.08, mat_gold, verts=8, smooth=False, name="LanternBase"))
        p_gold.append(add_cone((lx, 0.0, 3.54), 0.12, 0.02, 0.20, mat_gold, verts=8, smooth=False, name="LanternFinial"))

        # Swept Hyrule/Zonai Stepped Pagoda Tower Capital (Z = 7.36 .. 8.32)
        p_timber.append(add_beveled_box((tx, 0.0, 7.56), (2.15, 2.75, 0.36), mat_timber, bevel=0.04, segs=1, name="CapTimber"))
        p_dark.append(add_beveled_box((tx, 0.0, 7.90), (2.42, 3.12, 0.32), mat_stone_dark, bevel=0.05, segs=2, name="CapEave"))
        p_gold.append(add_beveled_box((tx, 0.0, 8.12), (1.76, 2.26, 0.14), mat_gold, bevel=0.03, segs=1, name="CapGold"))
        p_rune.append(add_beveled_box((tx, 0.0, 8.26), (0.64, 0.64, 0.22), mat_rune, bevel=0.03, segs=1, rot=(0, 0, math.pi * 0.25), name="CapBeacon"))

    # ---- Grand Overhead Carved Stone-and-Timber Lintel Crossbeams (Z = 7.36 .. 8.02) ----
    # Positioned cleanly ABOVE the banner (banner top is Z=7.325) so ZERO z-fighting!
    p_timber.append(add_beveled_box((0.0, 0.0, 7.52), (17.20, 1.38, 0.34), mat_timber, bevel=0.04, segs=2, name="LintelMain"))
    p_stone.append(add_beveled_box((0.0, 0.0, 7.82), (18.20, 1.72, 0.28), mat_stone, bevel=0.04, segs=2, name="LintelCrown"))
    p_dark.append(add_beveled_box((0.0, 0.0, 8.02), (19.00, 1.98, 0.18), mat_stone_dark, bevel=0.035, segs=1, name="LintelEave"))

    # Decorative carved timber corbel rafters along the underside of the grand lintel
    for rx in (-6.4, -4.8, -3.2, -1.6, 0.0, 1.6, 3.2, 4.8, 6.4):
        p_timber.append(add_beveled_box((rx, 0.0, 7.38), (0.28, 1.88, 0.18), mat_timber, bevel=0.02, segs=1, name="Rafter"))
        # Glowing Sheikah accent dots along front & back lintel frieze
        for fy in (-0.87, 0.87):
            p_rune.append(add_beveled_box((rx, fy, 7.82), (0.24, 0.06, 0.10), mat_rune, bevel=0.015, segs=1, name="LintelRune"))

    # Twin slender golden accent rails framing front & back of the grand lintel
    for fy in (-0.72, 0.72):
        p_gold.append(add_beveled_box((0.0, fy, 7.52), (15.60, 0.08, 0.10), mat_gold, bevel=0.015, segs=1, name="LintelGoldRail"))

    # ---- Sculpted Center Winged Hylian / Zonai Crest Emblem (X = 0, Z = 7.90 .. 8.40) ----
    # Central octagonal golden crest medallion + glowing turquoise Sheikah Eye/Diamond core!
    p_dark.append(add_beveled_box((0.0, 0.0, 8.18), (2.40, 0.62, 0.44), mat_stone_dark, bevel=0.04, segs=2, name="CrestPlinth"))
    p_gold.append(
        add_beveled_box((0.0, 0.0, 8.20), (0.76, 0.76, 0.42), mat_gold, bevel=0.03, segs=2, rot=(0, 0, math.pi * 0.25), name="CrestCenter")
    )
    for fy in (-0.36, 0.36):
        p_rune.append(
            add_beveled_box((0.0, fy, 8.18), (0.38, 0.10, 0.38), mat_rune, bevel=0.02, segs=1, rot=(0, math.pi * 0.25, 0), name="CrestGem")
        )
    # Sculpted swept golden Hylian wing feathers flanking both sides of the central crest
    for side in (-1.0, 1.0):
        for wi, (wx, wz, wl, wang) in enumerate([
            (1.15, 8.16, 1.35, 0.12),
            (1.95, 8.26, 1.10, 0.20),
            (2.65, 8.32, 0.85, 0.26),
        ]):
            p_gold.append(
                add_beveled_box(
                    (side * wx, 0.0, wz),
                    (wl, 0.30, 0.14),
                    mat_gold,
                    bevel=0.025,
                    segs=1,
                    rot=(0.0, -side * wang, 0.0),
                    name=f"CrestWing_{side}_{wi}",
                )
            )

    obj_stone = join_objects(p_stone, "Arch_Stone")
    obj_dark = join_objects(p_dark, "Arch_StoneDark")
    obj_timber = join_objects(p_timber, "Arch_Timber")
    obj_gold = join_objects(p_gold, "Arch_Gold")
    obj_rune = join_objects(p_rune, "Arch_Runes")
    obj_lantern = join_objects(p_lantern, "Arch_Lanterns")

    meshes = [obj_stone, obj_dark, obj_timber, obj_gold, obj_rune, obj_lantern]

    # Exact width 19.20m & height 8.40m grounded at Z=0!
    apply_all_transforms(meshes)
    mins, maxs = scene_bounds(meshes)
    sx = 19.20 / max(0.1, maxs.x - mins.x)
    sz = 8.40 / max(0.1, maxs.z - mins.z)
    for m in meshes:
        m.scale = (sx, 1.0, sz)
    apply_all_transforms(meshes)
    mins, maxs = scene_bounds(meshes)
    dx = -(mins.x + maxs.x) * 0.5
    dy = -(mins.y + maxs.y) * 0.5
    dz = -mins.z
    for m in meshes:
        m.location = (dx, dy, dz)
    apply_all_transforms(meshes)

    # Subtle carved-stone painterly variation
    stone_warm = hex_lin(0xC9BFA9)
    stone_cool = hex_lin(0xA49B8B)

    def arch_color_fn(obj, wp, wn, base_rgb, is_em, h_t, ao_raw):
        if obj.name == "Arch_Stone":
            v = 0.5 + 0.5 * math.sin(wp.z * 2.6 + trig_fbm3(wp.x * 0.4, wp.y * 0.4, wp.z * 0.6, 8.2))
            return lerp_rgb(stone_cool, stone_warm, v)
        return base_rgb

    bake_bvh_ao_and_colors(
        meshes,
        ao_strength=0.42,
        ao_dist=2.8,
        height_grad=0.10,
        ground_plane=True,
        preserve_materials=True,
        color_fn=arch_color_fn,
        min_ao_clamp=0.42,
    )
    return export_glb("lap_arch.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 8. ARCH BLOCK — Single-Mesh Beveled Hyrule Stone Masonry Block (UVs, no VC)
# Target: SINGLE MESH centered at (0,0,0), exact 1.000 x 1.000 x 1.000, ~450-650 tris
# ---------------------------------------------------------------------------
def build_arch_block():
    clear_scene()
    mat = make_pbr_mat("arch_block_mat", (1.0, 1.0, 1.0), metallic=0.04, roughness=0.72)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 0.0))
    o = bpy.context.active_object
    o.name = "ArchBlock"

    # Subdivide into a 2x2x2 masonry grid, inset slightly on each face for crisp recessed ashlar
    # mortar bevels so stacked walls read as true sculpted Hyrule castle masonry blocks!
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=1, use_grid_fill=True)

    # Inset each subdivided quad face slightly and push the outer mortar channels inward by 0.014m
    orig_faces = bm.faces[:]
    res = bmesh.ops.inset_individual(bm, faces=orig_faces, thickness=0.022, depth=0.012, use_even_offset=True)
    # Keep exact 1.000 outer envelope after inset extrusion
    mins = Vector((1e9, 1e9, 1e9))
    maxs = Vector((-1e9, -1e9, -1e9))
    for v in bm.verts:
        for i in range(3):
            mins[i] = min(mins[i], v.co[i])
            maxs[i] = max(maxs[i], v.co[i])
    sz = maxs - mins
    for v in bm.verts:
        v.co.x /= sz.x
        v.co.y /= sz.y
        v.co.z /= sz.z

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data)
    bm.free()

    # Crisp 2-segment outer bevel for warm Zelda sunlit edge catchlights
    mod = o.modifiers.new("Bevel", "BEVEL")
    mod.width = 0.024
    mod.segments = 1
    mod.angle_limit = math.radians(32.0)
    mod.limit_method = "ANGLE"
    mod.use_clamp_overlap = True
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.modifier_apply(modifier=mod.name)

    set_smooth(o, False)
    o.data.materials.append(mat)

    # Clean planar box-projected UVs in [0, 1] so all VoxelWorld textures tile seamlessly!
    bm = bmesh.new()
    bm.from_mesh(o.data)
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            v = loop.vert.co
            if az >= ax and az >= ay:
                u, w = v.x + 0.5, v.y + 0.5
            elif ax >= ay:
                u, w = v.y + 0.5, v.z + 0.5
            else:
                u, w = v.x + 0.5, v.z + 0.5
            loop[uv_layer].uv = (u, w)
    bm.to_mesh(o.data)
    bm.free()

    normalize_meshes([o], target_height=1.000, center_xy=True, ground_z=False, center_z=True)
    return export_glb("arch_block.glb", export_texcoords=True, export_colors=False)


# ---------------------------------------------------------------------------
# 9. ARCH PILLAR — Fluted Hyrule Temple Limestone Pillar with Base & Capital
# Target: centered (0,0,0), 0.96 x 0.96 x 1.00, ~1,000-1,350 tris
# ---------------------------------------------------------------------------
def build_arch_pillar():
    clear_scene()

    mat_stone = make_pbr_mat("pil_stone", hex_lin(0xC6B9A3), roughness=0.80)
    mat_dark = make_pbr_mat("pil_dark", hex_lin(0x887C6A), roughness=0.84)
    mat_gold = make_pbr_mat("pil_gold", hex_lin(0xE2B246), metallic=0.58, roughness=0.32)

    parts = []

    # 12-Flute carved classical Hyrule temple shaft (Z = -0.34 .. +0.34)
    # Deeper concave fluting + crisp ridge facets so vertical temple grooves pop in cel shading!
    bm_sh = bmesh.new()
    n_verts = 24
    z_rings = [-0.35, -0.28, 0.0, 0.28, 0.35]
    rings = []
    for zi, zv in enumerate(z_rings):
        ent = 1.0 - 0.04 * ((zv + 0.35) / 0.70)
        flute_scale = 0.20 if zi in (0, 4) else 1.0
        ring = []
        for k in range(n_verts):
            ang = (2.0 * math.pi * k) / n_verts
            r = (0.382 if k % 2 == 0 else (0.382 - 0.052 * flute_scale)) * ent
            ring.append(bm_sh.verts.new(Vector((math.cos(ang) * r, math.sin(ang) * r, zv))))
        rings.append(ring)
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(n_verts):
            kn = (k + 1) % n_verts
            bm_sh.faces.new([r0[k], r0[kn], r1[kn], r1[k]])
    bm_sh.faces.new(list(reversed(rings[0])))
    bm_sh.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm_sh, faces=bm_sh.faces)
    m_sh = bpy.data.meshes.new("FlutedShaft_Mesh")
    bm_sh.to_mesh(m_sh)
    bm_sh.free()
    o_sh = bpy.data.objects.new("FlutedShaft", m_sh)
    bpy.context.collection.objects.link(o_sh)
    set_smooth(o_sh, False)
    m_sh.materials.append(mat_stone)
    parts.append(o_sh)

    # Sculpted Base Plinth + Torus Collar (Z = -0.50 .. -0.33)
    parts.append(add_beveled_box((0.0, 0.0, -0.455), (0.96, 0.96, 0.09), mat_dark, bevel=0.02, segs=1, name="BasePlinth"))
    parts.append(add_beveled_box((0.0, 0.0, -0.388), (0.84, 0.84, 0.065), mat_stone, bevel=0.018, segs=1, name="BaseStep"))
    parts.append(add_cylinder((0.0, 0.0, -0.340), 0.415, 0.055, mat_stone, verts=16, bevel=0.012, name="BaseTorus"))

    # Carved Temple Capital: Golden astragal neck ring + flared echinus + beveled abacus (Z = +0.33 .. +0.50)
    parts.append(add_cylinder((0.0, 0.0, 0.335), 0.385, 0.045, mat_gold, verts=16, bevel=0.010, name="CapGoldRing"))
    parts.append(add_cone((0.0, 0.0, 0.392), 0.37, 0.45, 0.085, mat_stone, verts=16, smooth=True, name="CapEchinus"))
    parts.append(add_beveled_box((0.0, 0.0, 0.460), (0.96, 0.96, 0.08), mat_dark, bevel=0.02, segs=1, name="CapAbacus"))
    # Decorative corner volute bosses beneath abacus
    for sx in (-0.36, 0.36):
        for sy in (-0.36, 0.36):
            parts.append(add_beveled_box((sx, sy, 0.412), (0.14, 0.14, 0.065), mat_gold, bevel=0.015, segs=1, name="Volute"))

    normalize_meshes(parts, target_height=1.000, center_xy=True, ground_z=False, center_z=True)
    bake_bvh_ao_and_colors(
        parts,
        ao_strength=0.46,
        ao_dist=0.75,
        height_grad=0.10,
        ground_plane=False,
        preserve_materials=False,
        min_ao_clamp=0.40,
    )
    return export_glb("arch_pillar.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 10. ARCH FOLIAGE — Multi-Puff Flowering Hyrule Hedge Bush
# Target: centered (0,0,0), ~1.12 x 1.12 x 1.02, spherical normals + tiny cream/gold blossoms!
# Budget: ~1,100-1,600 tris
# ---------------------------------------------------------------------------
def build_arch_foliage():
    clear_scene()
    rng = random.Random(1010)

    mat_leaf = make_pbr_mat("bush_leaf", hex_lin(0x3D9E45), roughness=0.76)
    mat_petal = make_pbr_mat("bush_petal", hex_lin(0xFFF6D4), roughness=0.60)
    mat_center = make_pbr_mat("bush_flower_core", hex_lin(0xF6BE2E), roughness=0.52)

    # 9 Overlapping Catmull-Clark subdivided organic bush puffs (plush cloud-like Hyrule shrub!)
    puff_specs = [
        ((0.00, 0.00, 0.04), (0.45, 0.45, 0.41), 1.1),
        ((-0.26, -0.22, -0.09), (0.35, 0.33, 0.31), 2.3),
        ((0.28, -0.20, -0.08), (0.34, 0.35, 0.32), 3.7),
        ((0.24, 0.25, -0.09), (0.35, 0.33, 0.30), 5.1),
        ((-0.25, 0.24, -0.08), (0.33, 0.35, 0.31), 6.4),
        ((-0.18, 0.02, 0.20), (0.31, 0.29, 0.27), 7.8),
        ((0.20, 0.06, 0.19), (0.30, 0.31, 0.26), 9.2),
        ((0.00, -0.22, 0.17), (0.29, 0.28, 0.25), 10.6),
        ((0.02, 0.22, 0.16), (0.29, 0.28, 0.25), 12.1),
    ]
    foliage_parts = []
    for idx, (loc, sc, nseed) in enumerate(puff_specs):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=1.0, location=(0, 0, 0))
        o = bpy.context.active_object
        bm = bmesh.new()
        bm.from_mesh(o.data)
        for v in bm.verts:
            p = v.co
            lobe = 1.0 + 0.11 * trig_fbm3(p.x * 2.2, p.y * 2.2, p.z * 2.2, nseed)
            v.co = Vector((p.x * sc[0] * lobe + loc[0], p.y * sc[1] * lobe + loc[1], p.z * sc[2] * lobe + loc[2]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(o.data)
        bm.free()
        set_smooth(o, True)
        o.data.materials.append(mat_leaf)
        foliage_parts.append(o)

    bush_obj = join_objects(foliage_parts, "Bush_Foliage")

    # 11 Tiny sculpted 5-petal cream/gold Hyrule wildflowers RAYCASTED 100% flush onto bush_obj surface!
    bush_bvh = build_combined_bvh([bush_obj])
    blossom_parts = []
    flower_dirs = [
        (0.22, -0.45, 0.42), (-0.42, -0.28, 0.36), (0.45, 0.18, 0.32),
        (-0.20, 0.44, 0.38), (0.04, 0.05, 0.95), (-0.46, 0.26, 0.22),
        (0.42, -0.34, 0.18), (-0.10, -0.56, 0.12), (0.56, -0.05, 0.10),
        (-0.54, -0.08, 0.12), (0.16, 0.54, 0.14),
    ]
    for fi, fdir in enumerate(flower_dirs):
        ray_dir = Vector(fdir).normalized()
        # Cast inward from outside sphere onto exact bush foliage surface -> ZERO floating blossoms!
        hit_loc, hit_n, _, _ = bush_bvh.ray_cast(ray_dir * 2.0, -ray_dir, 3.0)
        if hit_loc is None:
            continue
        n_out = (hit_n * 0.65 + ray_dir * 0.35).normalized()
        pos = hit_loc + n_out * 0.012
        rot_q = Vector((0, 0, 1)).rotation_difference(n_out)
        rot_m = rot_q.to_matrix()

        # Golden pollen bud center
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.026, location=pos)
        bud = bpy.context.active_object
        set_smooth(bud, True)
        bud.data.materials.append(mat_center)
        blossom_parts.append(bud)

        # 5 Tiny sculpted cream-white petals radiating flush along the foliage surface
        for pk in range(5):
            ang = (2.0 * math.pi * pk) / 5.0 + fi * 0.5
            local_off = Vector((math.cos(ang) * 0.040, math.sin(ang) * 0.040, 0.002))
            p_pos = pos + (rot_m @ local_off)
            bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=1.0, location=(0, 0, 0))
            pet = bpy.context.active_object
            pet.scale = (0.030, 0.021, 0.010)
            pet.rotation_euler = (0.0, 0.0, ang)
            bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
            pet.rotation_mode = "QUATERNION"
            pet.rotation_quaternion = rot_q
            pet.location = p_pos
            bpy.ops.object.transform_apply(location=True, rotation=True, scale=False)
            set_smooth(pet, True)
            pet.data.materials.append(mat_petal)
            blossom_parts.append(pet)

    blossom_obj = join_objects(blossom_parts, "Bush_Blossoms")
    meshes = [bush_obj, blossom_obj]
    normalize_meshes(meshes, target_height=1.02, center_xy=True, ground_z=False, center_z=True)

    leaf_deep = hex_lin(0x1E6C3E)
    leaf_mid = hex_lin(0x3CA044)
    leaf_sun = hex_lin(0x76CC46)

    def bush_color_fn(obj, wp, wn, base_rgb, is_em, h_t, ao_raw):
        if obj.name == "Bush_Foliage":
            t = smoothstep(-0.3, 0.85, wn.z) * 0.55 + h_t * 0.45
            t += trig_fbm3(wp.x * 3.0, wp.y * 3.0, wp.z * 3.0, 6.2) * 0.12
            if t < 0.48:
                return lerp_rgb(leaf_deep, leaf_mid, t / 0.48)
            return lerp_rgb(leaf_mid, leaf_sun, (t - 0.48) / 0.52)
        return base_rgb

    bake_bvh_ao_and_colors(
        meshes,
        ao_strength=0.48,
        ao_dist=0.85,
        height_grad=0.10,
        ground_plane=False,
        preserve_materials=False,
        color_fn=bush_color_fn,
        min_ao_clamp=0.38,
    )
    apply_spherical_canopy_normals(bush_obj, center=Vector((0.0, 0.0, -0.05)), blend=0.68, up_bias=0.25)
    return export_glb("arch_foliage.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 11. ARCH GLASS — Framed Mullion Glass Panel with Beveled Sill & Lintel
# Target: centered (0,0,0), exact 1.000 x 1.000 x 1.000, ~750-1,100 tris
# ---------------------------------------------------------------------------
def build_arch_glass():
    clear_scene()

    mat_frame = make_pbr_mat("glass_bronze", hex_lin(0x364050), metallic=0.52, roughness=0.38)
    mat_sill = make_pbr_mat("glass_sill", hex_lin(0xB4A995), roughness=0.78)
    mat_gold = make_pbr_mat("glass_corner", hex_lin(0xD8AE4C), metallic=0.60, roughness=0.34)
    mat_pane = make_pbr_mat("glass_pane", hex_lin(0x9CE0FA), metallic=0.14, roughness=0.10)

    parts = []
    e = 0.456
    t = 0.082

    # Beveled bronze-iron outer perimeter cage cleanly tucked inside Sill/Lintel (zero corner z-fighting!)
    for a in (-e, e):
        for b in (-e, e):
            parts.append(add_beveled_box((a, b, 0.0), (t, t, 0.875), mat_frame, bevel=0.012, segs=1, name="FrameZ"))
    for s in (-0.436, 0.436):
        parts.append(add_beveled_box((0.0, s, -0.422), (0.86, 0.068, 0.048), mat_frame, bevel=0.010, segs=1, name="FrameBotY"))
        parts.append(add_beveled_box((0.0, s, 0.422), (0.86, 0.068, 0.048), mat_frame, bevel=0.010, segs=1, name="FrameTopY"))
        parts.append(add_beveled_box((s, 0.0, -0.422), (0.068, 0.86, 0.048), mat_frame, bevel=0.010, segs=1, name="FrameBotX"))
        parts.append(add_beveled_box((s, 0.0, 0.422), (0.068, 0.86, 0.048), mat_frame, bevel=0.010, segs=1, name="FrameTopX"))

    # Proud beveled limestone lower windowsill & upper lintel trim
    parts.append(add_beveled_box((0.0, 0.0, -0.466), (1.00, 1.00, 0.068), mat_sill, bevel=0.014, segs=1, name="Sill"))
    parts.append(add_beveled_box((0.0, 0.0, 0.466), (1.00, 1.00, 0.068), mat_sill, bevel=0.014, segs=1, name="Lintel"))

    # Crisp interior cross mullions (+ lattice) on all 4 vertical window faces!
    mt = 0.044
    for s in (-0.456, 0.456):
        parts.append(add_beveled_box((0.0, s, 0.0), (0.86, 0.056, mt), mat_frame, bevel=0.008, segs=1, name="MullionYH"))
        parts.append(add_beveled_box((0.0, s, 0.0), (mt, 0.056, 0.86), mat_frame, bevel=0.008, segs=1, name="MullionYV"))
        parts.append(add_beveled_box((s, 0.0, 0.0), (0.056, 0.86, mt), mat_frame, bevel=0.008, segs=1, name="MullionXH"))
        parts.append(add_beveled_box((s, 0.0, 0.0), (0.056, mt, 0.86), mat_frame, bevel=0.008, segs=1, name="MullionXV"))

    # Small antique gold center diamond bosses at the mullion intersections
    for s in (-0.460, 0.460):
        parts.append(add_beveled_box((0.0, s, 0.0), (0.09, 0.064, 0.09), mat_gold, bevel=0.01, segs=1, rot=(0, math.pi * 0.25, 0), name="BossY"))
        parts.append(add_beveled_box((s, 0.0, 0.0), (0.064, 0.09, 0.09), mat_gold, bevel=0.01, segs=1, rot=(math.pi * 0.25, 0, 0), name="BossX"))

    # Recessed sky-tinted crystalline glass core
    pane = add_beveled_box((0.0, 0.0, 0.0), (0.86, 0.86, 0.86), mat_pane, bevel=0.015, segs=1, name="GlassPane")
    parts.append(pane)

    normalize_meshes(parts, target_height=1.000, center_xy=True, ground_z=False, center_z=True)

    pane_low = hex_lin(0x7AC6EC)
    pane_hi = hex_lin(0xD8F6FF)

    def glass_color_fn(obj, wp, wn, base_rgb, is_em, h_t, ao_raw):
        if obj.name == "GlassPane":
            return lerp_rgb(pane_low, pane_hi, h_t)
        return base_rgb

    bake_bvh_ao_and_colors(
        parts,
        ao_strength=0.34,
        ao_dist=0.70,
        height_grad=0.06,
        ground_plane=False,
        preserve_materials=False,
        color_fn=glass_color_fn,
        min_ao_clamp=0.48,
    )
    return export_glb("arch_glass.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 12. ARCH NEON — Glowing Sheikah-Rune Light Strip Housing
# Target: centered (0,0,0), exact 1.000 x 1.000 x 1.000, ~950-1,300 tris
# ---------------------------------------------------------------------------
def build_arch_neon():
    clear_scene()

    mat_slate = make_pbr_mat("neon_slate", hex_lin(0x2C3546), metallic=0.38, roughness=0.48)
    mat_gold = make_pbr_mat("neon_gold", hex_lin(0xDFB048), metallic=0.66, roughness=0.30)
    mat_glow = make_pbr_mat(
        "neon_glow",
        hex_lin(0xFFEA9C),
        metallic=0.0,
        roughness=0.22,
        emission_lin=hex_lin(0xFFD66B),
        emission_strength=1.60,
    )

    parts = []
    # Radiant beveled Sheikah core glowing cleanly through all 6 faces
    core = add_beveled_box((0.0, 0.0, 0.0), (0.86, 0.86, 0.86), mat_glow, bevel=0.03, segs=2, name="NeonCore")
    parts.append(core)

    # Dark carved ancient Sheikah slate outer frame rails (cleanly inset from gold corner clasps -> zero z-fighting!)
    e = 0.452
    t = 0.088
    for a in (-e, e):
        for b in (-e, e):
            parts.append(add_beveled_box((0.0, a, b), (0.76, t, t), mat_slate, bevel=0.014, segs=1, name="RailX"))
            parts.append(add_beveled_box((a, 0.0, b), (t, 0.76, t), mat_slate, bevel=0.014, segs=1, name="RailY"))
            parts.append(add_beveled_box((a, b, 0.0), (t, t, 0.76), mat_slate, bevel=0.014, segs=1, name="RailZ"))

    # 8 Brushed antique gold corner clasps proud of rails
    for sx in (-0.432, 0.432):
        for sy in (-0.432, 0.432):
            for sz in (-0.432, 0.432):
                parts.append(add_beveled_box((sx, sy, sz), (0.136, 0.136, 0.136), mat_gold, bevel=0.018, segs=1, name="Clasp"))

    # Sculpted Sheikah geometric louver/rune lattice strips framing each glowing light face
    for s in (-0.455, 0.455):
        for off in (-0.18, 0.18):
            parts.append(add_beveled_box((0.0, s, off), (0.78, 0.048, 0.044), mat_slate, bevel=0.008, segs=1, name="LouverY"))
            parts.append(add_beveled_box((s, 0.0, off), (0.048, 0.78, 0.044), mat_slate, bevel=0.008, segs=1, name="LouverX"))
        # Center gold diamond rune aperture
        parts.append(add_beveled_box((0.0, s, 0.0), (0.20, 0.056, 0.20), mat_gold, bevel=0.012, segs=1, rot=(0, math.pi * 0.25, 0), name="RuneY"))
        parts.append(add_beveled_box((s, 0.0, 0.0), (0.056, 0.20, 0.20), mat_gold, bevel=0.012, segs=1, rot=(math.pi * 0.25, 0, 0), name="RuneX"))
        # Top/Bottom rune crossbars
        parts.append(add_beveled_box((0.0, 0.0, s), (0.78, 0.06, 0.048), mat_slate, bevel=0.008, segs=1, name="TopBarA"))
        parts.append(add_beveled_box((0.0, 0.0, s), (0.06, 0.78, 0.048), mat_slate, bevel=0.008, segs=1, name="TopBarB"))

    normalize_meshes(parts, target_height=1.000, center_xy=True, ground_z=False, center_z=True)

    bake_bvh_ao_and_colors(
        parts,
        ao_strength=0.36,
        ao_dist=0.70,
        height_grad=0.06,
        ground_plane=False,
        emissive_boost=0.32,
        preserve_materials=False,
        min_ao_clamp=0.45,
    )
    return export_glb("arch_neon.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 13. ARCH COMPUTER — Detailed Sheikah-Slate-Inspired Glowing Terminal Console
# Target: centered (0,0,0), ~0.68 x 0.44 x 1.00 (Z=-0.50..+0.50), ~1,200-1,700 tris
# ---------------------------------------------------------------------------
def build_arch_computer():
    clear_scene()

    mat_stone = make_pbr_mat("comp_stone", hex_lin(0x364054), metallic=0.22, roughness=0.58)
    mat_slate = make_pbr_mat("comp_slate", hex_lin(0x64748B), metallic=0.28, roughness=0.46)
    mat_gold = make_pbr_mat("comp_gold", hex_lin(0xE8B744), metallic=0.65, roughness=0.30)
    mat_screen = make_pbr_mat(
        "comp_screen",
        hex_lin(0x34D8E0),
        metallic=0.05,
        roughness=0.18,
        emission_lin=hex_lin(0x42F8F0),
        emission_strength=1.55,
    )
    mat_amber = make_pbr_mat(
        "comp_amber",
        hex_lin(0xFFBC42),
        metallic=0.10,
        roughness=0.24,
        emission_lin=hex_lin(0xFFB438),
        emission_strength=1.20,
    )

    parts = []

    # 1. Stepped Ancient Sheikah Pedestal Plinth (Z = -0.50 .. -0.06)
    parts.append(add_beveled_box((0.0, 0.0, -0.455), (0.64, 0.42, 0.09), mat_stone, bevel=0.018, segs=1, name="PedBase"))
    parts.append(add_beveled_box((0.0, 0.02, -0.25), (0.50, 0.30, 0.34), mat_stone, bevel=0.025, segs=2, name="PedBody"))
    # Carved bronze side trim ribs & glowing cyan side rune slots on pedestal
    for sx in (-0.255, 0.255):
        parts.append(add_beveled_box((sx, 0.02, -0.25), (0.045, 0.22, 0.28), mat_gold, bevel=0.010, segs=1, name="PedSideTrim"))
        parts.append(add_beveled_box((sx + math.copysign(0.018, sx), 0.02, -0.25), (0.020, 0.055, 0.18), mat_screen, bevel=0.005, segs=1, name="PedRune"))
    # Front pedestal emblem plate
    parts.append(add_beveled_box((0.0, -0.135, -0.26), (0.30, 0.032, 0.20), mat_slate, bevel=0.008, segs=1, name="FrontPanel"))
    parts.append(add_beveled_box((0.0, -0.152, -0.26), (0.10, 0.022, 0.10), mat_amber, bevel=0.006, segs=1, rot=(0, math.pi * 0.25, 0), name="FrontSigil"))

    # 2. Angled Ergonomic Sheikah Control Desk Deck (Z ≈ -0.08 .. +0.06, projecting forward to -Y)
    parts.append(
        add_beveled_box((0.0, -0.08, -0.035), (0.62, 0.28, 0.085), mat_slate, bevel=0.020, segs=2, rot=(0.24, 0.0, 0.0), name="ControlDeck")
    )
    # Sculpted glowing rune keypad buttons & amber power glyph on the desk
    for kx in (-0.20, -0.10, 0.00, 0.10):
        for ky_i, (ky, kz) in enumerate([(-0.145, -0.002), (-0.085, 0.012)]):
            parts.append(
                add_beveled_box((kx, ky, kz), (0.062, 0.036, 0.024), mat_screen if (ky_i == 0) else mat_gold, bevel=0.005, segs=1, rot=(0.24, 0.0, 0.0), name="KeyBtn")
            )
    # Dedicated Sheikah Slate dock cradle on right side of desk
    parts.append(
        add_beveled_box((0.20, -0.115, 0.014), (0.095, 0.11, 0.028), mat_amber, bevel=0.007, segs=1, rot=(0.24, 0.0, 0.0), name="SlateDock")
    )

    # 3. Tall Beveled Monolith Display Bezel (Z = +0.03 .. +0.47)
    parts.append(add_beveled_box((0.0, 0.06, 0.255), (0.62, 0.16, 0.44), mat_stone, bevel=0.028, segs=2, name="ScreenHousing"))
    # Outer metallic slate & gold temple arch framing the display
    parts.append(add_beveled_box((0.0, 0.05, 0.468), (0.66, 0.20, 0.064), mat_gold, bevel=0.016, segs=1, name="TopCrown"))
    for sx in (-0.315, 0.315):
        parts.append(add_beveled_box((sx, 0.055, 0.255), (0.052, 0.18, 0.40), mat_slate, bevel=0.012, segs=1, name="SideFin"))
        parts.append(add_beveled_box((sx + math.copysign(0.02, sx), 0.055, 0.255), (0.025, 0.06, 0.26), mat_gold, bevel=0.006, segs=1, name="SideGoldFin"))

    # Recessed Glowing Cyan Sheikah-Rune Display Screen (facing -Y!)
    parts.append(add_beveled_box((0.0, -0.016, 0.255), (0.50, 0.032, 0.32), mat_screen, bevel=0.008, segs=1, name="ScreenGlow"))
    # Sculpted Sheikah Eye / Rune Ring relief floating cleanly on the display surface!
    parts.append(add_beveled_box((0.0, -0.032, 0.265), (0.14, 0.014, 0.14), mat_gold, bevel=0.006, segs=1, rot=(0, math.pi * 0.25, 0), name="ScreenEyeRing"))
    parts.append(add_beveled_box((0.0, -0.037, 0.265), (0.065, 0.014, 0.065), mat_amber, bevel=0.005, segs=1, rot=(0, math.pi * 0.25, 0), name="ScreenEyePupil"))
    # Side holographic data bars on display
    for sx in (-0.175, 0.175):
        for dz in (-0.075, 0.0, 0.075):
            parts.append(add_beveled_box((sx, -0.030, 0.265 + dz), (0.085, 0.012, 0.026), mat_gold, bevel=0.004, segs=1, name="ScreenBar"))

    # Decorative Rear Ancient Energy Core & Heatsink Fins (+Y face so 360-degree view looks rich!)
    parts.append(add_beveled_box((0.0, 0.145, 0.255), (0.38, 0.052, 0.30), mat_slate, bevel=0.012, segs=1, name="RearPlate"))
    parts.append(add_beveled_box((0.0, 0.168, 0.255), (0.16, 0.030, 0.16), mat_screen, bevel=0.008, segs=1, rot=(0, math.pi * 0.25, 0), name="RearCore"))

    normalize_meshes(parts, target_height=1.000, center_xy=True, ground_z=False, center_z=True)

    bake_bvh_ao_and_colors(
        parts,
        ao_strength=0.40,
        ao_dist=0.75,
        height_grad=0.08,
        ground_plane=False,
        emissive_boost=0.34,
        preserve_materials=False,
        min_ao_clamp=0.40,
    )
    return export_glb("arch_computer.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# Entrypoint
# ---------------------------------------------------------------------------
BUILDERS = {
    "pine_tree": build_pine_tree,
    "palm_tree": build_palm_tree,
    "boulder": build_boulder,
    "crystal": build_crystal,
    "crate": build_crate,
    "delivery_box": build_delivery_box,
    "lap_arch": build_lap_arch,
    "arch_block": build_arch_block,
    "arch_pillar": build_arch_pillar,
    "arch_foliage": build_arch_foliage,
    "arch_glass": build_arch_glass,
    "arch_neon": build_arch_neon,
    "arch_computer": build_arch_computer,
}


def main():
    argv = sys.argv
    only = None
    if "--" in argv:
        extra = argv[argv.index("--") + 1 :]
        if "--only" in extra:
            idx = extra.index("--only")
            only = set(extra[idx + 1 :])

    targets = [k for k in BUILDERS if only is None or k in only]
    results = {}
    for name in targets:
        results[name] = BUILDERS[name]()

    total_bytes = sum(r["bytes"] for r in results.values())
    total_tris = sum(r["tris"] for r in results.values())
    print(
        f"\n[nature-sculptor] Exported {len(results)} studio Zelda world GLBs | "
        f"Total size: {total_bytes:,} bytes ({total_bytes / 1024:.1f} KB) | "
        f"Total tris: {total_tris:,}"
    )


if __name__ == "__main__":
    main()
