"""
Blender 5.3 Zelda: Breath of the Wild / Studio Ghibli Sculpting Pipeline
for Vibe Moto: 5 Expressive Animals, 4 Stylized Vehicles, and 2 Roadside Landmarks.

Run:
  /opt/homebrew/bin/blender --background --python scripts/refine_fauna_vehicles_landmarks.py
Optional flags (after `--`):
  --only cow,sheep,sedan,gas_station
  --preview-dir /path/to/scratch/previews
"""

import math
import os
import sys
import bmesh
import bpy
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(REPO_ROOT, "public", "models")
os.makedirs(OUT_DIR, exist_ok=True)


# ---------------------------------------------------------------------------
# Color & Scene Utilities
# ---------------------------------------------------------------------------
def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_lin(hex_int):
    r = ((hex_int >> 16) & 0xFF) / 255.0
    g = ((hex_int >> 8) & 0xFF) / 255.0
    b = (hex_int & 0xFF) / 255.0
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b))


def mix_rgb(c0, c1, t):
    t = max(0.0, min(1.0, t))
    return (
        c0[0] + (c1[0] - c0[0]) * t,
        c0[1] + (c1[1] - c0[1]) * t,
        c0[2] + (c1[2] - c0[2]) * t,
    )


def hash3(x, y, z):
    v = math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453
    return v - math.floor(v)


def smooth_noise3(p, freq=1.0):
    px, py, pz = p.x * freq, p.y * freq, p.z * freq
    ix, iy, iz = math.floor(px), math.floor(py), math.floor(pz)
    fx, fy, fz = px - ix, py - iy, pz - iz
    fx = fx * fx * (3.0 - 2.0 * fx)
    fy = fy * fy * (3.0 - 2.0 * fy)
    fz = fz * fz * (3.0 - 2.0 * fz)

    def h(dx, dy, dz):
        return hash3(ix + dx, iy + dy, iz + dz)

    c00 = h(0, 0, 0) * (1 - fx) + h(1, 0, 0) * fx
    c10 = h(0, 1, 0) * (1 - fx) + h(1, 1, 0) * fx
    c01 = h(0, 0, 1) * (1 - fx) + h(1, 0, 1) * fx
    c11 = h(0, 1, 1) * (1 - fx) + h(1, 1, 1) * fx
    c0 = c00 * (1 - fy) + c10 * fy
    c1 = c01 * (1 - fy) + c11 * fy
    return c0 * (1 - fz) + c1 * fz


def make_mat(
    name,
    color_rgb,
    metallic=0.0,
    roughness=0.68,
    emission=None,
    emission_strength=0.0,
):
    mat = bpy.data.materials.new(name=name)
    if not mat.node_tree:
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color_rgb, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if emission is not None and emission_strength > 0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def scene_bounds(objs):
    mins = Vector((1e9, 1e9, 1e9))
    maxs = Vector((-1e9, -1e9, -1e9))
    for o in objs:
        if o.type != "MESH" or not o.data.polygons:
            continue
        mw = o.matrix_world
        for poly in o.data.polygons:
            for vi in poly.vertices:
                w = mw @ o.data.vertices[vi].co
                if w.x < mins.x:
                    mins.x = w.x
                if w.y < mins.y:
                    mins.y = w.y
                if w.z < mins.z:
                    mins.z = w.z
                if w.x > maxs.x:
                    maxs.x = w.x
                if w.y > maxs.y:
                    maxs.y = w.y
                if w.z > maxs.z:
                    maxs.z = w.z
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
    target_width=None,
    target_length=None,
    target_height=None,
    center_xy=True,
    ground_z=True,
):
    apply_all_transforms(meshes)
    mins, maxs = scene_bounds(meshes)
    sz = maxs - mins
    scale = 1.0
    if target_width is not None and sz.x > 1e-4:
        scale = target_width / sz.x
    elif target_length is not None and sz.y > 1e-4:
        scale = target_length / sz.y
    elif target_height is not None and sz.z > 1e-4:
        scale = target_height / sz.z

    if abs(scale - 1.0) > 1e-5:
        s_mat = Matrix.Scale(scale, 4)
        for m in meshes:
            m.matrix_world = s_mat @ m.matrix_world
        apply_all_transforms(meshes)
        mins, maxs = scene_bounds(meshes)

    dx = -(mins.x + maxs.x) * 0.5 if center_xy else 0.0
    dy = -(mins.y + maxs.y) * 0.5 if center_xy else 0.0
    dz = -mins.z if ground_z else 0.0
    if abs(dx) > 1e-5 or abs(dy) > 1e-5 or abs(dz) > 1e-5:
        t_mat = Matrix.Translation((dx, dy, dz))
        for m in meshes:
            m.matrix_world = t_mat @ m.matrix_world
        apply_all_transforms(meshes)


def set_smooth_shading(obj, smooth=True):
    for p in obj.data.polygons:
        p.use_smooth = smooth


def apply_subsurf(obj, levels=1):
    if levels <= 0:
        return
    mod = obj.modifiers.new("Subsurf", "SUBSURF")
    mod.levels = levels
    mod.render_levels = levels
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)
    set_smooth_shading(obj, True)


def build_hemisphere_dirs(n=20):
    dirs = []
    golden = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(n):
        z = (i + 0.5) / n
        r = math.sqrt(max(0.0, 1.0 - z * z))
        theta = golden * i
        dirs.append(Vector((math.cos(theta) * r, math.sin(theta) * r, z)).normalized())
    return dirs


HEMI_DIRS = build_hemisphere_dirs(20)


# ---------------------------------------------------------------------------
# Catmull-Rom Spline & Sculpting Mesh Builder
# ---------------------------------------------------------------------------
def catmull_rom_chain(pts, radii, steps_per_seg=3):
    n = len(pts)
    if n < 2 or steps_per_seg <= 1:
        return [Vector(p) for p in pts], list(radii)
    vpts = [Vector(p) for p in pts]
    out_p = []
    out_r = []
    for i in range(n - 1):
        p0 = vpts[max(0, i - 1)]
        p1 = vpts[i]
        p2 = vpts[i + 1]
        p3 = vpts[min(n - 1, i + 2)]
        r0 = radii[max(0, i - 1)]
        r1 = radii[i]
        r2 = radii[i + 1]
        r3 = radii[min(n - 1, i + 2)]
        cnt = steps_per_seg if i < n - 2 else steps_per_seg + 1
        for s in range(cnt):
            t = s / steps_per_seg
            t2 = t * t
            t3 = t2 * t
            p = 0.5 * (
                (2.0 * p1)
                + (-p0 + p2) * t
                + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
                + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
            )
            r = 0.5 * (
                (2.0 * r1)
                + (-r0 + r2) * t
                + (2.0 * r0 - 5.0 * r1 + 4.0 * r2 - r3) * t2
                + (-r0 + 3.0 * r1 - 3.0 * r2 + r3) * t3
            )
            out_p.append(p)
            out_r.append(max(0.002, r))
    return out_p, out_r


class SculptKit:
    """High-craft organic & hard-surface sculpting kit for Zelda/Ghibli assets."""

    def __init__(self):
        self.objs = []

    def _register(self, obj, mat, tag=None, smooth=True):
        set_smooth_shading(obj, smooth)
        if mat is not None:
            obj.data.materials.clear()
            obj.data.materials.append(mat)
        if tag:
            obj["part_tag"] = tag
        self.objs.append(obj)
        return obj

    def _finish_prim(self, obj, mat, loc=None, scale=None, rot=None, smooth=True, tag=None, subsurf=0):
        if scale is not None:
            obj.scale = scale
        if rot is not None:
            obj.rotation_euler = rot
        if loc is not None:
            obj.location = loc
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        if subsurf > 0:
            apply_subsurf(obj, subsurf)
        return self._register(obj, mat, tag=tag, smooth=smooth)

    def sphere(self, loc, rad_xyz, mat, segs=14, rings=9, rot=(0, 0, 0), tag=None):
        bpy.ops.mesh.primitive_uv_sphere_add(
            segments=segs, ring_count=rings, radius=1.0, location=(0, 0, 0)
        )
        return self._finish_prim(
            bpy.context.active_object, mat, loc=loc, scale=rad_xyz, rot=rot, smooth=True, tag=tag
        )

    def ico(self, loc, rad_xyz, mat, subdiv=2, rot=(0, 0, 0), tag=None):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=subdiv, radius=1.0, location=(0, 0, 0))
        return self._finish_prim(
            bpy.context.active_object, mat, loc=loc, scale=rad_xyz, rot=rot, smooth=True, tag=tag
        )

    def box(self, loc, size, mat, bevel=0.02, segs=1, rot=(0, 0, 0), smooth=True, tag=None, subsurf=0):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0))
        o = bpy.context.active_object
        o.scale = size
        bpy.ops.object.select_all(action="DESELECT")
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        if bevel > 0:
            mod = o.modifiers.new("Bevel", "BEVEL")
            mod.width = bevel
            mod.segments = segs
            mod.limit_method = "NONE"
            bpy.ops.object.modifier_apply(modifier=mod.name)
        return self._finish_prim(o, mat, loc=loc, rot=rot, smooth=smooth, tag=tag, subsurf=subsurf)

    def cyl(
        self,
        loc,
        rad,
        depth,
        mat,
        verts=14,
        rot=(0, 0, 0),
        scale=(1, 1, 1),
        smooth=True,
        bevel=0.0,
        bevel_segs=1,
        tag=None,
    ):
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=verts, radius=rad, depth=depth, location=(0, 0, 0)
        )
        o = bpy.context.active_object
        if bevel > 0:
            mod = o.modifiers.new("Bevel", "BEVEL")
            mod.width = bevel
            mod.segments = bevel_segs
            bpy.ops.object.modifier_apply(modifier=mod.name)
        return self._finish_prim(o, mat, loc=loc, scale=scale, rot=rot, smooth=smooth, tag=tag)

    def cone(
        self,
        loc,
        r1,
        r2,
        depth,
        mat,
        verts=12,
        rot=(0, 0, 0),
        scale=(1, 1, 1),
        smooth=True,
        tag=None,
    ):
        bpy.ops.mesh.primitive_cone_add(
            vertices=verts, radius1=r1, radius2=r2, depth=depth, location=(0, 0, 0)
        )
        return self._finish_prim(
            bpy.context.active_object, mat, loc=loc, scale=scale, rot=rot, smooth=smooth, tag=tag
        )

    def torus(
        self,
        loc,
        major_r,
        minor_r,
        mat,
        maj_s=16,
        min_s=7,
        rot=(0, 0, 0),
        scale=(1, 1, 1),
        tag=None,
    ):
        bpy.ops.mesh.primitive_torus_add(
            major_segments=maj_s,
            minor_segments=min_s,
            major_radius=major_r,
            minor_radius=minor_r,
            location=(0, 0, 0),
        )
        return self._finish_prim(
            bpy.context.active_object, mat, loc=loc, scale=scale, rot=rot, smooth=True, tag=tag
        )

    def tube(
        self,
        points,
        radii,
        mat,
        ring_verts=9,
        smooth_steps=2,
        cap_start=True,
        cap_end=True,
        ellip_y=1.0,
        tag=None,
    ):
        pts, rads = catmull_rom_chain(points, radii, steps_per_seg=smooth_steps)
        mesh = bpy.data.meshes.new("TubeMesh")
        obj = bpy.data.objects.new("Tube", mesh)
        bpy.context.collection.objects.link(obj)
        bm = bmesh.new()

        rings = []
        n_pts = len(pts)
        prev_u = None
        for i, pt in enumerate(pts):
            r = rads[i]
            if i == 0:
                tang = (pts[1] - pt).normalized()
            elif i == n_pts - 1:
                tang = (pt - pts[i - 1]).normalized()
            else:
                tang = (pts[i + 1] - pts[i - 1]).normalized()
            if tang.length < 1e-5:
                tang = Vector((0, 0, 1))
            if prev_u is None:
                ref = Vector((0, 0, 1)) if abs(tang.z) < 0.88 else Vector((1, 0, 0))
                u = ref.cross(tang).normalized()
            else:
                u = prev_u - tang * prev_u.dot(tang)
                if u.length < 1e-5:
                    ref = Vector((0, 0, 1)) if abs(tang.z) < 0.88 else Vector((1, 0, 0))
                    u = ref.cross(tang).normalized()
                else:
                    u.normalize()
            prev_u = u
            v = tang.cross(u).normalized()
            ring = []
            for k in range(ring_verts):
                ang = (2.0 * math.pi * k) / ring_verts
                pos = pt + (u * (math.cos(ang) * r) + v * (math.sin(ang) * r * ellip_y))
                ring.append(bm.verts.new(pos))
            rings.append(ring)

        for i in range(n_pts - 1):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(ring_verts):
                kn = (k + 1) % ring_verts
                bm.faces.new([r0[k], r0[kn], r1[kn], r1[k]])

        if cap_start:
            t0 = (pts[1] - pts[0]).normalized()
            tip0 = bm.verts.new(pts[0] - t0 * (rads[0] * 0.45))
            r0 = rings[0]
            for k in range(ring_verts):
                kn = (k + 1) % ring_verts
                bm.faces.new([r0[kn], r0[k], tip0])
        if cap_end:
            tn = (pts[-1] - pts[-2]).normalized()
            tipn = bm.verts.new(pts[-1] + tn * (rads[-1] * 0.45))
            rn = rings[-1]
            for k in range(ring_verts):
                kn = (k + 1) % ring_verts
                bm.faces.new([rn[k], rn[kn], tipn])

        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()
        return self._register(obj, mat, tag=tag, smooth=True)

    def loft_body_x(self, stations, mat, ring_verts=12, subsurf=1, tag=None):
        """Sculpts a smooth organic Catmull-Clark body along +X (animals)."""
        mesh = bpy.data.meshes.new("LoftBodyX")
        obj = bpy.data.objects.new("LoftBodyX", mesh)
        bpy.context.collection.objects.link(obj)
        bm = bmesh.new()

        rings = []
        for (x, cy, cz, ry, rz) in stations:
            ring = []
            for k in range(ring_verts):
                ang = (2.0 * math.pi * k) / ring_verts
                py = cy + math.cos(ang) * ry
                pz = cz + math.sin(ang) * rz
                ring.append(bm.verts.new((x, py, pz)))
            rings.append(ring)

        for i in range(len(rings) - 1):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(ring_verts):
                kn = (k + 1) % ring_verts
                bm.faces.new([r0[k], r0[kn], r1[kn], r1[k]])

        s0 = stations[0]
        sn = stations[-1]
        c0 = bm.verts.new((s0[0] - max(0.02, s0[3] * 0.35), s0[1], s0[2]))
        cn = bm.verts.new((sn[0] + max(0.02, sn[3] * 0.35), sn[1], sn[2]))
        for k in range(ring_verts):
            kn = (k + 1) % ring_verts
            bm.faces.new([rings[0][kn], rings[0][k], c0])
            bm.faces.new([rings[-1][k], rings[-1][kn], cn])

        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()
        if subsurf > 0:
            apply_subsurf(obj, subsurf)
        return self._register(obj, mat, tag=tag, smooth=True)

    def loft_car_y(self, stations, mat, subsurf=1, tag=None):
        """Sculpts a sleek symmetric Catmull-Clark automotive shell along +Y (vehicles)."""
        mesh = bpy.data.meshes.new("CarShell")
        obj = bpy.data.objects.new("CarShell", mesh)
        bpy.context.collection.objects.link(obj)
        bm = bmesh.new()

        rings = []
        for (y, prof) in stations:
            pts = list(prof)
            for (px, pz) in reversed(prof[1:-1]):
                pts.append((-px, pz))
            ring = [bm.verts.new((px, y, pz)) for (px, pz) in pts]
            rings.append(ring)

        n_ring = len(rings[0])
        for i in range(len(rings) - 1):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(n_ring):
                kn = (k + 1) % n_ring
                bm.faces.new([r0[k], r0[kn], r1[kn], r1[k]])

        def cap_ring(ring, reverse=False):
            half = len(stations[0][1])
            for j in range(half - 1):
                r_a = j
                r_b = j + 1
                l_a = 0 if j == 0 else n_ring - j
                l_b = (half - 1) if (j + 1 == half - 1) else n_ring - (j + 1)
                verts = []
                for idx in (r_a, r_b, l_b, l_a):
                    v = ring[idx]
                    if v not in verts:
                        verts.append(v)
                if len(verts) >= 3:
                    if reverse:
                        verts.reverse()
                    try:
                        bm.faces.new(verts)
                    except ValueError:
                        pass

        cap_ring(rings[0], reverse=True)
        cap_ring(rings[-1], reverse=False)

        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()
        if subsurf > 0:
            apply_subsurf(obj, subsurf)
        return self._register(obj, mat, tag=tag, smooth=True)

    def prism_gable(self, loc, width_x, length_y, wall_h, roof_h, mat, rot_z=0.0, tag=None):
        """Creates a clean gabled roof prism centered in XY, base at loc.z."""
        mesh = bpy.data.meshes.new("Gable")
        obj = bpy.data.objects.new("Gable", mesh)
        bpy.context.collection.objects.link(obj)
        bm = bmesh.new()
        hx, hy = width_x * 0.5, length_y * 0.5
        z0, z1, z2 = 0.0, wall_h, wall_h + roof_h
        f0 = [
            bm.verts.new((-hx, -hy, z0)),
            bm.verts.new((hx, -hy, z0)),
            bm.verts.new((hx, -hy, z1)),
            bm.verts.new((0.0, -hy, z2)),
            bm.verts.new((-hx, -hy, z1)),
        ]
        f1 = [
            bm.verts.new((-hx, hy, z0)),
            bm.verts.new((hx, hy, z0)),
            bm.verts.new((hx, hy, z1)),
            bm.verts.new((0.0, hy, z2)),
            bm.verts.new((-hx, hy, z1)),
        ]
        bm.faces.new(list(reversed(f0)))
        bm.faces.new(f1)
        for i in range(5):
            ni = (i + 1) % 5
            bm.faces.new([f0[i], f0[ni], f1[ni], f1[i]])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()
        return self._finish_prim(obj, mat, loc=loc, rot=(0.0, 0.0, rot_z), smooth=False, tag=tag)


# ---------------------------------------------------------------------------
# Painterly Vertex Color + TRUE BVH-Raytraced Ambient Occlusion Baker
# ---------------------------------------------------------------------------
def bake_bvh_ao_and_paint(
    meshes,
    ao_strength=0.40,
    ao_dist=1.4,
    height_grad=0.14,
    ground_plane=True,
    emissive_boost=0.38,
    paint_fn=None,
    preserve_materials=False,
):
    apply_all_transforms(meshes)
    bm_all = bmesh.new()
    for o in meshes:
        if not o.data.polygons:
            continue
        bm_tmp = bmesh.new()
        bm_tmp.from_mesh(o.data)
        bmesh.ops.transform(bm_tmp, matrix=o.matrix_world, verts=bm_tmp.verts)
        v_map = {v.index: bm_all.verts.new(v.co) for v in bm_tmp.verts}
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

    mins, maxs = scene_bounds(meshes)
    z_min = mins.z
    z_span = max(0.01, maxs.z - mins.z)

    shared_vc_mat = None
    if not preserve_materials:
        shared_vc_mat = bpy.data.materials.new(name="ao_baked_vc")
        if not shared_vc_mat.node_tree:
            shared_vc_mat.use_nodes = True
        nt = shared_vc_mat.node_tree
        bsdf = nt.nodes.get("Principled BSDF")
        bsdf.inputs["Roughness"].default_value = 0.68
        bsdf.inputs["Metallic"].default_value = 0.05
        vcol = nt.nodes.new("ShaderNodeVertexColor")
        vcol.layer_name = "Color"
        nt.links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])

    wired_mats = set()

    for o in meshes:
        mesh = o.data
        if not mesh.polygons:
            continue
        if not mesh.color_attributes:
            mesh.color_attributes.new(name="Color", type="BYTE_COLOR", domain="CORNER")
        col_attr = mesh.color_attributes.active_color

        slot_info = []
        for mat in mesh.materials:
            if mat and mat.node_tree:
                bsdf = mat.node_tree.nodes.get("Principled BSDF")
                if bsdf:
                    bc = bsdf.inputs["Base Color"].default_value
                    r, g, b = bc[0], bc[1], bc[2]
                    is_emissive = False
                    if (
                        "Emission Strength" in bsdf.inputs
                        and bsdf.inputs["Emission Strength"].default_value > 0.01
                    ):
                        is_emissive = True
                        if not preserve_materials:
                            es = bsdf.inputs["Emission Strength"].default_value * emissive_boost
                            ec = bsdf.inputs["Emission Color"].default_value
                            r = min(1.0, r + ec[0] * es)
                            g = min(1.0, g + ec[1] * es)
                            b = min(1.0, b + ec[2] * es)
                    slot_info.append(((r, g, b), is_emissive, mat.name))
                    continue
            slot_info.append(((0.88, 0.88, 0.88), False, ""))
        if not slot_info:
            slot_info.append(((0.88, 0.88, 0.88), False, ""))

        v_ao = {}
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
                        occ += (1.0 - (t_g / ao_dist) * 0.70) * 0.65

            ao = 1.0 - min(1.0, occ / len(HEMI_DIRS)) * ao_strength
            h_t = max(0.0, min(1.0, (wp.z - z_min) / z_span))
            grad = (1.0 - height_grad) + height_grad * (h_t ** 0.68)
            sky_bias = 0.96 + 0.07 * max(-1.0, min(1.0, wn.z))
            v_ao[v.index] = max(0.48, min(1.08, ao * grad * sky_bias))

        for poly in mesh.polygons:
            mi = poly.material_index if poly.material_index < len(slot_info) else 0
            base_rgb, is_emissive, mat_name = slot_info[mi]
            for li in poly.loop_indices:
                vi = mesh.loops[li].vertex_index
                v = mesh.vertices[vi]
                wp = mw @ v.co
                wn = (rot_m @ v.normal).normalized()
                rgb = base_rgb
                if paint_fn is not None:
                    rgb = paint_fn(o, wp, wn, rgb, mat_name)
                f = (0.90 + 0.10 * v_ao[vi]) if is_emissive else v_ao[vi]
                col_attr.data[li].color = (
                    max(0.0, min(1.0, rgb[0] * f)),
                    max(0.0, min(1.0, rgb[1] * f)),
                    max(0.0, min(1.0, rgb[2] * f)),
                    1.0,
                )

        if preserve_materials:
            for mat in mesh.materials:
                if mat and mat.node_tree and mat.name not in wired_mats:
                    nt = mat.node_tree
                    bsdf = nt.nodes.get("Principled BSDF")
                    if bsdf:
                        vcol = nt.nodes.new("ShaderNodeVertexColor")
                        vcol.layer_name = "Color"
                        nt.links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
                    wired_mats.add(mat.name)
        else:
            mesh.materials.clear()
            mesh.materials.append(shared_vc_mat)
            for poly in mesh.polygons:
                poly.material_index = 0


def join_meshes(meshes, name="Asset"):
    valid = [o for o in meshes if o.type == "MESH" and o.data.polygons]
    if not valid:
        return []
    if len(valid) == 1:
        valid[0].name = name
        return valid
    bpy.ops.object.select_all(action="DESELECT")
    for o in valid:
        o.select_set(True)
    bpy.context.view_layer.objects.active = valid[0]
    bpy.ops.object.join()
    joined = bpy.context.active_object
    joined.name = name
    return [joined]


def join_by_material(meshes, prefix="Part"):
    """Joins meshes sharing the same primary material into 1 clean mesh per material (drastically cuts draw calls!)."""
    groups = {}
    for o in meshes:
        if o.type != "MESH" or not o.data.polygons:
            continue
        mname = o.data.materials[0].name if o.data.materials and o.data.materials[0] else "default"
        groups.setdefault(mname, []).append(o)
    out = []
    for mname, grp in groups.items():
        if len(grp) == 1:
            grp[0].name = f"{prefix}_{mname}"
            out.append(grp[0])
        else:
            bpy.ops.object.select_all(action="DESELECT")
            for o in grp:
                o.select_set(True)
            bpy.context.view_layer.objects.active = grp[0]
            bpy.ops.object.join()
            j = bpy.context.active_object
            j.name = f"{prefix}_{mname}"
            out.append(j)
    return out


def export_glb(filename, meshes=None):
    path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=False,
        export_attributes=True,
        export_vertex_color="MATERIAL",
        export_materials="EXPORT",
        export_skins=False,
        export_animations=False,
    )
    sz = os.path.getsize(path)
    objs = meshes if meshes is not None else [o for o in bpy.data.objects if o.type == "MESH"]
    mins, maxs = scene_bounds(objs)
    dims = maxs - mins
    tris = 0
    for o in objs:
        o.data.calc_loop_triangles()
        tris += len(o.data.loop_triangles)
    print(
        f"[sculpt] {filename:18s} | {tris:5d} tris | {len(objs):2d} meshes | {sz/1024:6.1f} KB | "
        f"X=[{mins.x:5.2f},{maxs.x:5.2f}]({dims.x:5.2f}) "
        f"Y=[{mins.y:5.2f},{maxs.y:5.2f}]({dims.y:5.2f}) "
        f"Z=[{mins.z:5.2f},{maxs.z:5.2f}]({dims.z:5.2f})"
    )
    return sz, tris, (mins, maxs)


def render_preview(filename, preview_dir, camera_az=38.0, camera_el=24.0):
    if not preview_dir:
        return
    os.makedirs(preview_dir, exist_ok=True)
    objs = [o for o in bpy.data.objects if o.type == "MESH"]
    if not objs:
        return
    mins, maxs = scene_bounds(objs)
    center = (mins + maxs) * 0.5
    radius = max(0.5, (maxs - mins).length * 0.52)

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "VERTEX"
    scene.display.shading.show_cavity = True
    scene.display.shading.show_shadows = True
    scene.render.resolution_x = 640
    scene.render.resolution_y = 480
    scene.render.film_transparent = False
    scene.world = bpy.data.worlds.new("PrevWorld")
    scene.world.color = (0.58, 0.78, 0.94)

    cam_data = bpy.data.cameras.new("PrevCam")
    cam_data.lens = 45.0
    cam = bpy.data.objects.new("PrevCam", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam

    dist = radius * 2.55
    az = math.radians(camera_az)
    el = math.radians(camera_el)
    cam.location = center + Vector((
        dist * math.cos(el) * math.cos(az),
        dist * math.cos(el) * math.sin(az),
        dist * math.sin(el),
    ))
    direction = center - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

    out_png = os.path.join(preview_dir, filename.replace(".glb", ".png"))
    scene.render.filepath = out_png
    bpy.ops.render.render(write_still=True)


# ===========================================================================
# A. 5 EXPRESSIVE SCULPTED ZELDA ANIMALS (Facing Blender +X, Z=0 Grounded)
# ===========================================================================

def add_expressive_eye(sk, pos, radius, mat_iris, mat_catch, mat_sclera=None, side_y=1):
    """Adds a glossy dark eye with a crisp white anime catchlight nestled cleanly in the head."""
    if mat_sclera is not None:
        sk.sphere(pos, (radius * 1.12, radius * 0.65, radius * 1.12), mat_sclera, segs=10, rings=7, tag="eye")
        iris_pos = pos + Vector((radius * 0.22, side_y * radius * 0.30, 0.0))
        sk.sphere(iris_pos, (radius * 0.86, radius * 0.52, radius * 0.90), mat_iris, segs=10, rings=7, tag="eye")
    else:
        iris_pos = pos
        sk.sphere(iris_pos, (radius, radius * 0.72, radius * 1.02), mat_iris, segs=10, rings=7, tag="eye")
    catch_pos = iris_pos + Vector((radius * 0.34, side_y * radius * 0.44, radius * 0.32))
    sk.sphere(catch_pos, (radius * 0.32, radius * 0.26, radius * 0.32), mat_catch, segs=7, rings=5, tag="eye")


def build_animal_cow():
    """
    animal_cow.glb — Hateno Highland Cow (facing +X, length ~2.00m, height ~1.40m):
    Plump smooth sculpted torso & chest, expressive head with soft cream-pink muzzle & nostrils,
    glossy dark eyes with white catchlights, gracefully curved cream-to-brown horns, floppy ears,
    leather collar + brass cowbell, sculpted legs with cloven hooves, tufted tail, painterly spots.
    """
    clear_scene()
    sk = SculptKit()

    m_coat = make_mat("cow_coat", hex_lin(0xFCF7EE), roughness=0.72)
    m_muzzle = make_mat("cow_muzzle", hex_lin(0xF4B6A8), roughness=0.62)
    m_nostril = make_mat("cow_nostril", hex_lin(0x52312E), roughness=0.52)
    m_horn = make_mat("cow_horn", hex_lin(0xF2E2BC), roughness=0.45)
    m_ear_in = make_mat("cow_ear_in", hex_lin(0xEC9F96), roughness=0.68)
    m_hoof = make_mat("cow_hoof", hex_lin(0x2B2420), roughness=0.52)
    m_collar = make_mat("cow_collar", hex_lin(0xC93A2B), roughness=0.56)
    m_bell = make_mat("cow_bell", hex_lin(0xF5C242), metallic=0.6, roughness=0.30)
    m_tail_tuft = make_mat("cow_tuft", hex_lin(0x362C2A), roughness=0.78)
    m_eye = make_mat("cow_eye", hex_lin(0x141218), roughness=0.14)
    m_catch = make_mat("cow_catch", (1.0, 1.0, 1.0), roughness=0.10)
    m_sclera = make_mat("cow_sclera", hex_lin(0xFFFDF8), roughness=0.22)
    m_udder = make_mat("cow_udder", hex_lin(0xF5BDB5), roughness=0.66)

    # 1. Plump Catmull-Clark lofted torso
    torso_stations = [
        (-0.68, 0.0, 0.84, 0.20, 0.19),
        (-0.52, 0.0, 0.86, 0.30, 0.29),
        (-0.22, 0.0, 0.83, 0.36, 0.34),
        (0.08, 0.0, 0.82, 0.35, 0.35),
        (0.34, 0.0, 0.85, 0.31, 0.32),
        (0.52, 0.0, 0.90, 0.22, 0.24),
        (0.66, 0.0, 0.98, 0.16, 0.18),
    ]
    sk.loft_body_x(torso_stations, m_coat, ring_verts=12, subsurf=1, tag="body")

    # Brisket chest + subtle blended haunch/shoulder fullness + pink udder
    sk.sphere((0.46, 0.0, 0.72), (0.16, 0.15, 0.14), m_coat, segs=10, rings=7, tag="body")
    sk.sphere((-0.26, 0.0, 0.52), (0.14, 0.13, 0.09), m_udder, segs=9, rings=6, tag="udder")
    for sy in (-1, 1):
        sk.sphere((0.32, sy * 0.15, 0.72), (0.13, 0.11, 0.14), m_coat, segs=8, rings=6, tag="body")
        sk.sphere((-0.44, sy * 0.15, 0.73), (0.14, 0.12, 0.15), m_coat, segs=8, rings=6, tag="body")

    # 2. Expressive sculpted cow head & broad soft muzzle
    head_stations = [
        (0.60, 0.0, 1.04, 0.15, 0.16),
        (0.72, 0.0, 1.05, 0.18, 0.18),
        (0.84, 0.0, 1.00, 0.15, 0.15),
        (0.94, 0.0, 0.94, 0.13, 0.12),
    ]
    sk.loft_body_x(head_stations, m_coat, ring_verts=10, subsurf=1, tag="head")

    sk.sphere((0.97, 0.0, 0.91), (0.11, 0.145, 0.105), m_muzzle, segs=12, rings=8, rot=(0, 0.22, 0), tag="muzzle")
    for sy in (-1, 1):
        sk.sphere((1.05, sy * 0.056, 0.925), (0.020, 0.018, 0.015), m_nostril, segs=7, rings=5, tag="nostril")
    # Soft swept-forward highland forelock tufts (blended organically over brow)
    sk.sphere((0.75, 0.0, 1.19), (0.095, 0.11, 0.052), m_coat, segs=10, rings=7, rot=(0, 0.28, 0), tag="forelock")
    sk.sphere((0.81, 0.025, 1.16), (0.068, 0.072, 0.036), m_coat, segs=8, rings=6, rot=(0, 0.48, 0), tag="forelock")

    for sy in (-1, 1):
        add_expressive_eye(
            sk,
            Vector((0.79, sy * 0.148, 1.055)),
            radius=0.035,
            mat_iris=m_eye,
            mat_catch=m_catch,
            mat_sclera=m_sclera,
            side_y=sy,
        )

    # Gracefully curved cream-to-brown horns
    for sy in (-1, 1):
        horn_pts = [
            (0.68, sy * 0.11, 1.16),
            (0.69, sy * 0.23, 1.20),
            (0.75, sy * 0.31, 1.27),
            (0.82, sy * 0.29, 1.36),
        ]
        sk.tube(horn_pts, [0.040, 0.032, 0.021, 0.008], m_horn, ring_verts=8, smooth_steps=2, tag="horn")

    # Floppy ears with soft pink inner cups
    for sy in (-1, 1):
        sk.sphere(
            (0.66, sy * 0.225, 1.07),
            (0.052, 0.112, 0.036),
            m_coat,
            segs=9,
            rings=6,
            rot=(sy * -0.42, 0.12, sy * -0.25),
            tag="ear",
        )
        sk.sphere(
            (0.675, sy * 0.23, 1.06),
            (0.036, 0.078, 0.018),
            m_ear_in,
            segs=7,
            rings=5,
            rot=(sy * -0.42, 0.12, sy * -0.25),
            tag="ear_in",
        )

    # Charming red leather collar + golden brass cowbell!
    sk.torus((0.58, 0.0, 0.94), 0.185, 0.030, m_collar, maj_s=14, min_s=7, rot=(0, 1.18, 0), tag="collar")
    sk.cyl((0.67, 0.0, 0.72), 0.050, 0.105, m_bell, verts=10, scale=(0.85, 1.15, 1.0), bevel=0.012, tag="bell")
    sk.sphere((0.67, 0.0, 0.655), (0.022, 0.022, 0.022), m_hoof, segs=7, rings=5, tag="bell_clapper")

    # 4 Sculpted sturdy legs + cloven hooves grounded at Z=0
    leg_specs = [
        (0.32, 0.18, 0.34, 0.33),
        (0.32, -0.18, 0.34, 0.33),
        (-0.44, 0.19, -0.50, -0.45),
        (-0.44, -0.19, -0.50, -0.45),
    ]
    for (hx, hy, kx, ax) in leg_specs:
        sk.tube(
            [(hx, hy, 0.68), (kx, hy, 0.38), (ax, hy, 0.14), (ax + 0.01, hy, 0.08)],
            [0.105, 0.068, 0.056, 0.062],
            m_coat,
            ring_verts=8,
            smooth_steps=2,
            cap_end=False,
            tag="leg",
        )
        for toe_y in (-0.024, 0.024):
            sk.cyl((ax + 0.02, hy + toe_y, 0.045), 0.036, 0.09, m_hoof, verts=8, scale=(1.25, 0.78, 1.0), tag="hoof")

    # Flowing curved tail + fluffy dark tail tuft
    tail_pts = [(-0.67, 0.0, 0.88), (-0.77, 0.02, 0.74), (-0.80, 0.05, 0.52), (-0.78, 0.07, 0.34)]
    sk.tube(tail_pts, [0.036, 0.024, 0.020, 0.018], m_coat, ring_verts=7, smooth_steps=2, tag="tail")
    sk.cone((-0.78, 0.07, 0.27), 0.050, 0.012, 0.14, m_tail_tuft, verts=8, rot=(math.pi, 0, 0), tag="tuft")

    normalize_meshes(sk.objs, target_width=2.00, center_xy=True, ground_z=True)

    c_cream = hex_lin(0xFDF8EF)
    c_spot = hex_lin(0x3E2C24)
    c_belly = hex_lin(0xF0E4CE)
    c_horn_tip = hex_lin(0x4E3A2A)
    spots = [
        (Vector((0.10, 0.24, 0.96)), 0.32),
        (Vector((-0.34, -0.22, 0.92)), 0.34),
        (Vector((-0.10, 0.28, 0.74)), 0.22),
        (Vector((0.36, -0.20, 0.86)), 0.26),
        (Vector((-0.56, 0.16, 0.82)), 0.24),
        (Vector((0.68, 0.13, 1.08)), 0.14),
    ]

    def paint_cow(obj, wp, wn, rgb, mat_name):
        tag = obj.get("part_tag", "")
        if tag in ("body", "head", "ear", "forelock"):
            col = c_cream
            if wn.z < -0.2:
                col = mix_rgb(col, c_belly, (-wn.z - 0.2) * 0.55)
            spot_m = 0.0
            n_val = smooth_noise3(wp, 3.8) * 0.08
            for sc, sr in spots:
                d = (wp - sc).length + n_val
                if d < sr:
                    t = max(0.0, min(1.0, (sr - d) / 0.06))
                    spot_m = max(spot_m, t)
            if tag == "ear" and wp.y > 0.0:
                spot_m = max(spot_m, 0.85)
            return mix_rgb(col, c_spot, spot_m)
        if tag == "horn":
            tip_t = max(0.0, min(1.0, (wp.z - 1.24) / 0.14))
            return mix_rgb(rgb, c_horn_tip, tip_t)
        return rgb

    bake_bvh_ao_and_paint(sk.objs, ao_strength=0.38, ao_dist=1.1, height_grad=0.14, paint_fn=paint_cow)
    joined = join_meshes(sk.objs, "Animal_Cow")
    return export_glb("animal_cow.glb", joined)


def build_animal_sheep():
    """
    animal_sheep.glb — Hyrule Meadow Sheep (facing +X, length ~1.26m, height ~0.94m):
    Lush multi-puff smooth cloud-wool fleece, adorable dark sculpted face with soft pink-tinted
    nose, expressive catchlight eyes, floppy ears, small curled cream horns, wool-cuffed legs & hooves.
    """
    clear_scene()
    sk = SculptKit()

    m_wool = make_mat("sheep_wool", hex_lin(0xFFFBF0), roughness=0.86)
    m_face = make_mat("sheep_face", hex_lin(0x3B3230), roughness=0.66)
    m_nose = make_mat("sheep_nose", hex_lin(0xD8868A), roughness=0.58)
    m_horn = make_mat("sheep_horn", hex_lin(0xEFE0B8), roughness=0.46)
    m_eye = make_mat("sheep_eye", hex_lin(0x101016), roughness=0.14)
    m_sclera = make_mat("sheep_sclera", hex_lin(0xFFFDF8), roughness=0.20)
    m_catch = make_mat("sheep_catch", (1.0, 1.0, 1.0), roughness=0.10)
    m_hoof = make_mat("sheep_hoof", hex_lin(0x201B19), roughness=0.50)

    # 1. Lush overlapping smooth cloud-wool fleece (uv_spheres read silky smooth under cel shading!)
    sk.sphere((0.0, 0.0, 0.56), (0.43, 0.27, 0.25), m_wool, segs=12, rings=8, tag="wool")
    wool_puffs = [
        ((-0.26, 0.0, 0.74), (0.18, 0.17, 0.14)),
        ((0.00, 0.0, 0.77), (0.19, 0.18, 0.15)),
        ((0.24, 0.0, 0.74), (0.18, 0.17, 0.14)),
        ((0.36, 0.0, 0.59), (0.18, 0.20, 0.18)),
        ((-0.38, 0.0, 0.59), (0.18, 0.20, 0.17)),
        ((-0.22, 0.21, 0.60), (0.19, 0.15, 0.17)),
        ((-0.22, -0.21, 0.60), (0.19, 0.15, 0.17)),
        ((0.04, 0.23, 0.58), (0.20, 0.16, 0.18)),
        ((0.04, -0.23, 0.58), (0.20, 0.16, 0.18)),
        ((0.25, 0.20, 0.61), (0.17, 0.14, 0.16)),
        ((0.25, -0.20, 0.61), (0.17, 0.14, 0.16)),
        ((-0.14, 0.17, 0.43), (0.17, 0.14, 0.13)),
        ((-0.14, -0.17, 0.43), (0.17, 0.14, 0.13)),
        ((0.16, 0.17, 0.43), (0.17, 0.14, 0.13)),
        ((0.16, -0.17, 0.43), (0.17, 0.14, 0.13)),
        ((0.38, 0.0, 0.72), (0.15, 0.16, 0.14)),
    ]
    for loc, rad in wool_puffs:
        sk.sphere(loc, rad, m_wool, segs=10, rings=7, tag="wool")

    # Fluffy bobtail at -X
    sk.sphere((-0.52, 0.0, 0.55), (0.11, 0.10, 0.10), m_wool, segs=10, rings=7, tag="wool")

    # 2. Adorable dark sculpted face poking out of the wool ruff
    head_stations = [
        (0.39, 0.0, 0.74, 0.115, 0.115),
        (0.49, 0.0, 0.74, 0.128, 0.125),
        (0.59, 0.0, 0.69, 0.098, 0.095),
        (0.67, 0.0, 0.65, 0.070, 0.064),
    ]
    sk.loft_body_x(head_stations, m_face, ring_verts=10, subsurf=1, tag="face")

    # Cute fluffy wool crown tuft on top of head
    sk.sphere((0.49, 0.0, 0.86), (0.115, 0.12, 0.085), m_wool, segs=10, rings=7, tag="wool")
    sk.sphere((0.55, 0.0, 0.83), (0.075, 0.088, 0.062), m_wool, segs=9, rings=6, tag="wool")

    # Soft flush pink-tinted nose integrated neatly on muzzle tip
    sk.sphere((0.695, 0.0, 0.648), (0.032, 0.048, 0.032), m_nose, segs=10, rings=7, tag="nose")

    for sy in (-1, 1):
        add_expressive_eye(
            sk,
            Vector((0.555, sy * 0.098, 0.73)),
            radius=0.028,
            mat_iris=m_eye,
            mat_catch=m_catch,
            mat_sclera=m_sclera,
            side_y=sy,
        )

    # Floppy dark drooping ears
    for sy in (-1, 1):
        sk.sphere(
            (0.46, sy * 0.172, 0.71),
            (0.044, 0.095, 0.030),
            m_face,
            segs=9,
            rings=6,
            rot=(sy * -0.68, 0.14, sy * -0.22),
            tag="ear",
        )

    # Small curled cream horns!
    for sy in (-1, 1):
        horn_pts = [
            (0.45, sy * 0.095, 0.82),
            (0.42, sy * 0.175, 0.83),
            (0.44, sy * 0.215, 0.76),
            (0.50, sy * 0.200, 0.70),
        ]
        sk.tube(horn_pts, [0.030, 0.025, 0.019, 0.009], m_horn, ring_verts=7, smooth_steps=2, tag="horn")

    # 4 Sturdy wool-cuffed legs & hooves grounded at Z=0 (slightly shorter for extra plump sheep silhouette!)
    for lx, ly in ((0.22, 0.135), (0.22, -0.135), (-0.24, 0.135), (-0.24, -0.135)):
        sk.sphere((lx, ly, 0.36), (0.085, 0.080, 0.085), m_wool, segs=8, rings=6, tag="wool")
        sk.tube(
            [(lx, ly, 0.34), (lx, ly, 0.19), (lx, ly, 0.055)],
            [0.054, 0.044, 0.040],
            m_face,
            ring_verts=8,
            smooth_steps=1,
            cap_end=False,
            tag="leg",
        )
        sk.cyl((lx + 0.01, ly, 0.030), 0.042, 0.060, m_hoof, verts=8, scale=(1.15, 0.92, 1.0), tag="hoof")

    normalize_meshes(sk.objs, target_width=1.26, center_xy=True, ground_z=True)

    c_wool_top = hex_lin(0xFFFDF6)
    c_wool_low = hex_lin(0xECE0CC)

    def paint_sheep(obj, wp, wn, rgb, mat_name):
        if obj.get("part_tag") == "wool":
            t = max(0.0, min(1.0, (wp.z - 0.30) / 0.55))
            n = smooth_noise3(wp, 5.5) * 0.10
            return mix_rgb(c_wool_low, c_wool_top, max(0.0, min(1.0, t + n - 0.05)))
        return rgb

    bake_bvh_ao_and_paint(sk.objs, ao_strength=0.40, ao_dist=0.72, height_grad=0.14, paint_fn=paint_sheep)
    joined = join_meshes(sk.objs, "Animal_Sheep")
    return export_glb("animal_sheep.glb", joined)


def build_animal_dog():
    """
    animal_dog.glb — Hylian Retriever (facing +X, length ~1.12m, height ~0.78m):
    Expressive athletic sculpted canine body, friendly golden retriever head with distinct brow stop
    and broad snout, glossy black nose, soulful catchlight eyes, soft drooping ears, vibrant red
    adventurer bandana with fluttering ties, golden-cream coat with white chest bib & paws, curled tail.
    """
    clear_scene()
    sk = SculptKit()

    m_fur = make_mat("dog_fur", hex_lin(0xEC9F40), roughness=0.74)
    m_cream = make_mat("dog_cream", hex_lin(0xFDF3DF), roughness=0.74)
    m_nose = make_mat("dog_nose", hex_lin(0x161418), roughness=0.18)
    m_tongue = make_mat("dog_tongue", hex_lin(0xF07882), roughness=0.45)
    m_bandana = make_mat("dog_bandana", hex_lin(0xE43232), roughness=0.58)
    m_eye = make_mat("dog_eye", hex_lin(0x181210), roughness=0.14)
    m_sclera = make_mat("dog_sclera", hex_lin(0xFFFDF8), roughness=0.20)
    m_catch = make_mat("dog_catch", (1.0, 1.0, 1.0), roughness=0.10)

    # 1. Athletic sculpted canine torso
    body_stations = [
        (-0.36, 0.0, 0.44, 0.12, 0.12),
        (-0.22, 0.0, 0.45, 0.16, 0.155),
        (-0.02, 0.0, 0.44, 0.145, 0.145),
        (0.18, 0.0, 0.45, 0.175, 0.185),
        (0.30, 0.0, 0.51, 0.145, 0.160),
        (0.38, 0.0, 0.61, 0.105, 0.115),
    ]
    sk.loft_body_x(body_stations, m_fur, ring_verts=12, subsurf=1, tag="body")

    # Fluffy golden-cream chest bib & soft haunch blend
    sk.sphere((0.30, 0.0, 0.44), (0.12, 0.135, 0.135), m_cream, segs=10, rings=7, tag="bib")

    # 2. Friendly Hylian Retriever head: round cranial dome + clear brow stop + broad warm muzzle!
    sk.sphere((0.44, 0.0, 0.69), (0.125, 0.125, 0.118), m_fur, segs=12, rings=8, tag="head")
    # Broad friendly snout & soft jowl cheeks
    muzzle_stations = [
        (0.49, 0.0, 0.655, 0.088, 0.075),
        (0.58, 0.0, 0.642, 0.070, 0.058),
        (0.64, 0.0, 0.638, 0.052, 0.045),
    ]
    sk.loft_body_x(muzzle_stations, m_fur, ring_verts=10, subsurf=1, tag="muzzle")
    # Glossy black nose + happy pink tongue
    sk.sphere((0.665, 0.0, 0.655), (0.030, 0.036, 0.026), m_nose, segs=10, rings=7, tag="nose")
    sk.sphere((0.60, 0.0, 0.588), (0.032, 0.026, 0.012), m_tongue, segs=8, rings=6, rot=(0, 0.42, 0), tag="tongue")

    # Soulful dark eyes nestled cleanly under the retriever brow!
    for sy in (-1, 1):
        add_expressive_eye(
            sk,
            Vector((0.525, sy * 0.076, 0.715)),
            radius=0.025,
            mat_iris=m_eye,
            mat_catch=m_catch,
            mat_sclera=m_sclera,
            side_y=sy,
        )

    # Soft velvety drooping retriever ears
    for sy in (-1, 1):
        sk.sphere(
            (0.415, sy * 0.138, 0.665),
            (0.056, 0.034, 0.108),
            m_fur,
            segs=10,
            rings=7,
            rot=(sy * 0.22, 0.14, sy * -0.15),
            tag="ear",
        )

    # 3. Vibrant Red Adventurer Bandana around neck + front triangle kerchief + back ties!
    sk.torus((0.36, 0.0, 0.57), 0.122, 0.028, m_bandana, maj_s=14, min_s=7, rot=(0, 0.85, 0), tag="bandana")
    sk.cone(
        (0.44, 0.0, 0.47),
        0.098,
        0.014,
        0.155,
        m_bandana,
        verts=8,
        rot=(0, math.pi * 0.78, 0),
        scale=(0.35, 1.15, 1.0),
        tag="bandana",
    )
    for sy in (-1, 1):
        sk.cone(
            (0.275, sy * 0.035, 0.60),
            0.026,
            0.008,
            0.095,
            m_bandana,
            verts=7,
            rot=(sy * 0.35, -1.25, 0),
            tag="bandana",
        )

    # 4. Athletic legs with cream paws grounded at Z=0
    leg_specs = [
        ((0.22, 0.11, 0.38), (0.24, 0.11, 0.20), (0.25, 0.11, 0.045)),
        ((0.22, -0.11, 0.38), (0.19, -0.11, 0.20), (0.20, -0.11, 0.045)),
        ((-0.24, 0.115, 0.40), (-0.31, 0.115, 0.21), (-0.25, 0.115, 0.045)),
        ((-0.24, -0.115, 0.40), (-0.29, -0.115, 0.21), (-0.23, -0.115, 0.045)),
    ]
    for p0, p1, p2 in leg_specs:
        sk.tube([p0, p1, p2], [0.064, 0.042, 0.036], m_fur, ring_verts=8, smooth_steps=2, cap_end=False, tag="leg")
        sk.sphere((p2[0] + 0.025, p2[1], 0.036), (0.056, 0.044, 0.036), m_cream, segs=9, rings=6, tag="paw")

    # 5. Joyfully curled wagging tail
    tail_pts = [(-0.35, 0.0, 0.48), (-0.46, 0.03, 0.56), (-0.52, 0.06, 0.69), (-0.46, 0.08, 0.79)]
    sk.tube(tail_pts, [0.048, 0.046, 0.040, 0.022], m_fur, ring_verts=8, smooth_steps=2, tag="tail")

    normalize_meshes(sk.objs, target_width=1.12, center_xy=True, ground_z=True)

    c_gold_hi = hex_lin(0xF2A644)
    c_gold_rich = hex_lin(0xCE7826)
    c_cream_coat = hex_lin(0xFCF3DC)
    c_ear_dark = hex_lin(0xBA6420)

    def paint_dog(obj, wp, wn, rgb, mat_name):
        tag = obj.get("part_tag", "")
        if tag == "ear":
            return mix_rgb(c_gold_hi, c_ear_dark, 0.65)
        if tag == "muzzle":
            return mix_rgb(c_gold_hi, c_cream_coat, 0.55)
        if tag in ("body", "head", "tail"):
            belly_t = max(0.0, min(1.0, (-wn.z - 0.15) * 1.15))
            back_t = max(0.0, min(1.0, (wn.z - 0.35) * 0.9))
            col = mix_rgb(c_gold_hi, c_gold_rich, back_t * 0.50)
            return mix_rgb(col, c_cream_coat, belly_t * 0.85)
        if tag == "leg":
            sock_t = max(0.0, min(1.0, (0.14 - wp.z) / 0.08))
            return mix_rgb(c_gold_hi, c_cream_coat, sock_t)
        return rgb

    bake_bvh_ao_and_paint(sk.objs, ao_strength=0.38, ao_dist=0.72, height_grad=0.14, paint_fn=paint_dog)
    joined = join_meshes(sk.objs, "Animal_Dog")
    return export_glb("animal_dog.glb", joined)


def build_animal_boar():
    """
    animal_boar.glb — Hyrule Woodland Boar (facing +X, length ~1.44m, height ~0.95m):
    Muscular hunched wild-boar silhouette, sculpted spiky bristle ridge along neck & spine,
    curved ivory tusks, expressive snout disk, tufted ears, dark earthy striped woodland coat.
    """
    clear_scene()
    sk = SculptKit()

    m_coat = make_mat("boar_coat", hex_lin(0x5A3D2E), roughness=0.84)
    m_bristle = make_mat("boar_bristle", hex_lin(0x2C1D17), roughness=0.88)
    m_snout = make_mat("boar_snout", hex_lin(0xAE6E5E), roughness=0.62)
    m_nostril = make_mat("boar_nostril", hex_lin(0x361E1B), roughness=0.50)
    m_tusk = make_mat("boar_tusk", hex_lin(0xFCF2DA), roughness=0.38)
    m_hoof = make_mat("boar_hoof", hex_lin(0x1E1917), roughness=0.50)
    m_eye = make_mat("boar_eye", hex_lin(0x1A0F0C), roughness=0.14)
    m_amber = make_mat("boar_amber", hex_lin(0xF8BE3D), roughness=0.22)
    m_catch = make_mat("boar_catch", (1.0, 1.0, 1.0), roughness=0.10)

    # 1. Muscular hunched boar torso
    body_stations = [
        (-0.50, 0.0, 0.50, 0.14, 0.14),
        (-0.34, 0.0, 0.54, 0.22, 0.22),
        (-0.08, 0.0, 0.57, 0.26, 0.27),
        (0.18, 0.0, 0.60, 0.27, 0.29),
        (0.38, 0.0, 0.57, 0.22, 0.24),
        (0.54, 0.0, 0.53, 0.16, 0.17),
        (0.68, 0.0, 0.49, 0.10, 0.10),
    ]
    sk.loft_body_x(body_stations, m_coat, ring_verts=12, subsurf=1, tag="body")

    # 2. Expressive flat snout disk + nostrils + swept cheek tufts
    sk.cyl((0.735, 0.0, 0.485), 0.088, 0.065, m_snout, verts=12, rot=(0, math.pi * 0.46, 0), scale=(0.88, 1.05, 1.0), bevel=0.015, tag="snout")
    for sy in (-1, 1):
        sk.sphere((0.768, sy * 0.032, 0.495), (0.016, 0.015, 0.020), m_nostril, segs=7, rings=5, tag="nostril")
        # Sleek swept-back cheek bristle tuft blended flush into jowl
        sk.cone((0.46, sy * 0.165, 0.48), 0.052, 0.008, 0.14, m_bristle, verts=7, rot=(sy * 0.28, -1.72, sy * 0.35), scale=(0.65, 1.0, 1.0), tag="bristle")

    # Fierce amber-rimmed eyes with crisp catchlights + furrowed brows
    for sy in (-1, 1):
        add_expressive_eye(
            sk,
            Vector((0.53, sy * 0.142, 0.595)),
            radius=0.025,
            mat_iris=m_eye,
            mat_catch=m_catch,
            mat_sclera=m_amber,
            side_y=sy,
        )
        sk.box((0.535, sy * 0.135, 0.635), (0.092, 0.044, 0.024), m_bristle, bevel=0.008, rot=(sy * -0.22, 0.22, sy * 0.12), tag="bristle")

    # 3. Prominent curved upward-sweeping ivory tusks!
    for sy in (-1, 1):
        tusk_pts = [
            (0.60, sy * 0.075, 0.44),
            (0.69, sy * 0.145, 0.47),
            (0.74, sy * 0.185, 0.56),
            (0.70, sy * 0.165, 0.66),
        ]
        sk.tube(tusk_pts, [0.032, 0.027, 0.019, 0.006], m_tusk, ring_verts=8, smooth_steps=2, tag="tusk")

    # 4. Tufted pointed ears
    for sy in (-1, 1):
        sk.cone(
            (0.41, sy * 0.155, 0.74),
            0.068,
            0.014,
            0.165,
            m_coat,
            verts=8,
            rot=(sy * -0.38, -0.22, 0),
            scale=(0.58, 1.0, 1.0),
            tag="ear",
        )

    # 5. Sculpted spiky dorsal bristle crest running along hunched spine
    crest_specs = [
        (0.44, 0.75, 0.075, 0.14, -0.35),
        (0.32, 0.84, 0.088, 0.19, -0.45),
        (0.18, 0.87, 0.095, 0.22, -0.52),
        (0.04, 0.86, 0.088, 0.20, -0.55),
        (-0.10, 0.83, 0.080, 0.18, -0.58),
        (-0.24, 0.78, 0.070, 0.15, -0.62),
        (-0.37, 0.72, 0.056, 0.12, -0.68),
    ]
    for (cx, cz, rad, h, pitch) in crest_specs:
        sk.cone((cx, 0.0, cz), rad, 0.010, h, m_bristle, verts=7, rot=(0, pitch, 0), scale=(1.15, 0.55, 1.0), tag="bristle")

    # 6. Stout muscular boar legs + dark cloven hooves grounded at Z=0
    for lx, ly in ((0.24, 0.155), (0.24, -0.155), (-0.30, 0.150), (-0.30, -0.150)):
        sk.tube(
            [(lx, ly, 0.42), (lx - 0.02, ly, 0.22), (lx, ly, 0.06)],
            [0.088, 0.060, 0.048],
            m_coat,
            ring_verts=8,
            smooth_steps=1,
            cap_end=False,
            tag="leg",
        )
        for ty in (-0.020, 0.020):
            sk.cyl((lx + 0.015, ly + ty, 0.038), 0.032, 0.076, m_hoof, verts=8, scale=(1.2, 0.78, 1.0), tag="hoof")

    # Curled whisked tail + bristle tassel
    tail_pts = [(-0.50, 0.0, 0.52), (-0.60, 0.02, 0.50), (-0.63, 0.04, 0.42), (-0.58, 0.03, 0.36)]
    sk.tube(tail_pts, [0.026, 0.020, 0.016, 0.014], m_coat, ring_verts=7, smooth_steps=2, tag="tail")
    sk.cone((-0.57, 0.03, 0.33), 0.034, 0.008, 0.09, m_bristle, verts=8, rot=(math.pi, 0.2, 0), tag="bristle")

    normalize_meshes(sk.objs, target_width=1.44, center_xy=True, ground_z=True)

    c_dark = hex_lin(0x462F24)
    c_russet = hex_lin(0x82553C)
    c_stripe = hex_lin(0xA87854)

    def paint_boar(obj, wp, wn, rgb, mat_name):
        if obj.get("part_tag") == "body":
            stripe = 0.5 + 0.5 * math.sin(wp.z * 26.0 + smooth_noise3(wp, 4.5) * 2.4)
            flank = max(0.0, 1.0 - abs(wn.z) * 1.35)
            col = mix_rgb(c_dark, c_russet, max(0.0, min(1.0, (wp.z - 0.32) / 0.48)))
            return mix_rgb(col, c_stripe, stripe * flank * 0.55)
        return rgb

    bake_bvh_ao_and_paint(sk.objs, ao_strength=0.42, ao_dist=0.92, height_grad=0.14, paint_fn=paint_boar)
    joined = join_meshes(sk.objs, "Animal_Boar")
    return export_glb("animal_boar.glb", joined)


def build_animal_goose():
    """
    animal_goose.glb — Village Goose (facing +X, length ~0.95m, height ~0.92m):
    Graceful plump sculpted teardrop body, sleek layered folded wing feathers with distinct tips,
    elegant S-curved neck, sculpted orange bill with nostril & nail detail, bright catchlight eyes,
    flared tail feathers, webbed 3-toed orange feet.
    """
    clear_scene()
    sk = SculptKit()

    m_white = make_mat("goose_white", hex_lin(0xFDFCF8), roughness=0.66)
    m_wing = make_mat("goose_wing", hex_lin(0xEEF2F8), roughness=0.70)
    m_bill = make_mat("goose_bill", hex_lin(0xFA8618), roughness=0.40)
    m_nail = make_mat("goose_nail", hex_lin(0xDA5C10), roughness=0.36)
    m_eye = make_mat("goose_eye", hex_lin(0x10131C), roughness=0.12)
    m_catch = make_mat("goose_catch", (1.0, 1.0, 1.0), roughness=0.10)

    # 1. Plump graceful teardrop goose body
    body_stations = [
        (-0.34, 0.0, 0.44, 0.065, 0.055),
        (-0.22, 0.0, 0.41, 0.140, 0.125),
        (-0.04, 0.0, 0.37, 0.182, 0.165),
        (0.12, 0.0, 0.38, 0.162, 0.155),
        (0.22, 0.0, 0.43, 0.105, 0.110),
    ]
    sk.loft_body_x(body_stations, m_white, ring_verts=12, subsurf=1, tag="body")

    # 2. Sleek folded wings hugging body + overlapping sculpted primary feather tips!
    for sy in (-1, 1):
        sk.sphere(
            (-0.06, sy * 0.148, 0.40),
            (0.22, 0.042, 0.102),
            m_wing,
            segs=12,
            rings=8,
            rot=(sy * 0.16, -0.22, sy * -0.14),
            tag="wing",
        )
        for k in range(4):
            fx = -0.22 - k * 0.032
            fz = 0.43 + k * 0.015
            fy = sy * (0.135 - k * 0.018)
            sk.cone(
                (fx, fy, fz),
                0.040 - k * 0.004,
                0.007,
                0.150,
                m_wing,
                verts=8,
                rot=(sy * 0.12, -math.pi * 0.42 - k * 0.05, sy * -0.16),
                scale=(0.42, 1.0, 1.0),
                tag="wing",
            )

    # 3. Flared tail feather fan
    for k in range(-2, 3):
        sk.cone(
            (-0.38, k * 0.025, 0.465 - abs(k) * 0.008),
            0.035,
            0.007,
            0.160,
            m_white,
            verts=8,
            rot=(0, -math.pi * 0.34, k * 0.18),
            scale=(0.40, 1.0, 1.0),
            tag="tail",
        )

    # 4. Elegant S-curved neck
    neck_pts = [
        (0.16, 0.0, 0.44),
        (0.23, 0.0, 0.56),
        (0.19, 0.0, 0.69),
        (0.22, 0.0, 0.80),
        (0.27, 0.0, 0.85),
    ]
    sk.tube(neck_pts, [0.084, 0.058, 0.048, 0.048, 0.058], m_white, ring_verts=11, smooth_steps=3, tag="neck")

    # 5. Smooth head & bright catchlight eyes
    head_c = Vector((0.295, 0.0, 0.855))
    sk.sphere(head_c, (0.084, 0.064, 0.066), m_white, segs=12, rings=8, tag="head")
    for sy in (-1, 1):
        add_expressive_eye(
            sk,
            head_c + Vector((0.032, sy * 0.054, 0.015)),
            radius=0.016,
            mat_iris=m_eye,
            mat_catch=m_catch,
            mat_sclera=None,
            side_y=sy,
        )

    # 6. Sculpted orange bill with cere knob, subtle flush nostrils & darker nail tip
    sk.sphere(head_c + Vector((0.070, 0.0, 0.010)), (0.028, 0.030, 0.022), m_bill, segs=9, rings=6, tag="bill")
    sk.cone(
        head_c + Vector((0.128, 0.0, -0.003)),
        0.036,
        0.016,
        0.130,
        m_bill,
        verts=10,
        rot=(0, math.pi * 0.53, 0),
        scale=(0.52, 1.18, 1.0),
        tag="bill",
    )
    sk.cone(
        head_c + Vector((0.118, 0.0, -0.020)),
        0.025,
        0.012,
        0.102,
        m_nail,
        verts=9,
        rot=(0, math.pi * 0.50, 0),
        scale=(0.40, 1.0, 1.0),
        tag="bill",
    )
    sk.sphere(head_c + Vector((0.190, 0.0, -0.012)), (0.013, 0.015, 0.010), m_nail, segs=7, rings=5, tag="bill")
    for sy in (-1, 1):
        sk.sphere(head_c + Vector((0.115, sy * 0.018, 0.004)), (0.008, 0.005, 0.004), m_eye, segs=6, rings=4, tag="nostril")

    # 7. Orange legs & 3-toed webbed orange feet grounded at Z=0
    for sy in (-1, 1):
        leg_x = 0.01 if sy > 0 else -0.03
        sk.tube(
            [(leg_x - 0.01, sy * 0.088, 0.25), (leg_x, sy * 0.088, 0.13), (leg_x + 0.01, sy * 0.088, 0.025)],
            [0.024, 0.018, 0.018],
            m_bill,
            ring_verts=8,
            smooth_steps=1,
            tag="leg",
        )
        sk.cone(
            (leg_x + 0.068, sy * 0.088, 0.014),
            0.066,
            0.020,
            0.125,
            m_bill,
            verts=8,
            rot=(0, -math.pi * 0.5, 0),
            scale=(0.22, 1.15, 1.0),
            tag="foot",
        )
        for toe_ang in (-0.34, 0.0, 0.34):
            tx = leg_x + 0.02 + math.cos(toe_ang) * 0.06
            ty = sy * 0.088 + math.sin(toe_ang) * 0.055
            sk.cyl((tx, ty, 0.014), 0.011, 0.115, m_nail, verts=6, rot=(0, math.pi * 0.5, toe_ang), tag="foot")

    normalize_meshes(sk.objs, target_width=0.95, center_xy=True, ground_z=True)

    c_snow = hex_lin(0xFEFDF9)
    c_sky_shade = hex_lin(0xE0E8F4)

    def paint_goose(obj, wp, wn, rgb, mat_name):
        if obj.get("part_tag") in ("body", "wing", "tail"):
            under = max(0.0, min(1.0, -wn.z * 0.60))
            return mix_rgb(c_snow, c_sky_shade, under * 0.65)
        return rgb

    bake_bvh_ao_and_paint(sk.objs, ao_strength=0.36, ao_dist=0.65, height_grad=0.12, paint_fn=paint_goose)
    joined = join_meshes(sk.objs, "Animal_Goose")
    return export_glb("animal_goose.glb", joined)


# ===========================================================================
# B. 4 STYLISH SCULPTED TRAFFIC VEHICLES (Facing Blender +Y, Z=0 Grounded)
# ===========================================================================

def add_sculpted_wheel(sk, x, y, z, radius, width, mat_tire, mat_rim, mat_hub, spokes=5, dish=0.0):
    """Sculpts a crisp stylized tire + beveled sidewall + crisp 5/6-spoke alloy wheel."""
    side = 1.0 if x >= 0 else -1.0
    sk.cyl(
        (x, y, z),
        radius,
        width,
        mat_tire,
        verts=14,
        rot=(0, math.pi * 0.5, 0),
        bevel=min(width * 0.22, radius * 0.15),
        bevel_segs=1,
        tag="tire",
    )
    outer_x = x + side * (width * 0.46)
    sk.torus(
        (outer_x, y, z),
        radius * 0.62,
        radius * 0.075,
        mat_rim,
        maj_s=14,
        min_s=5,
        rot=(0, math.pi * 0.5, 0),
        tag="rim",
    )
    # Recessed dark brake barrel sits cleanly behind the gleaming alloy spokes!
    hub_x = x + side * (width * 0.24 - dish)
    sk.cyl(
        (hub_x, y, z),
        radius * 0.58,
        width * 0.10,
        mat_hub,
        verts=12,
        rot=(0, math.pi * 0.5, 0),
        tag="hub",
    )
    spoke_x = x + side * (width * 0.46 - dish * 0.20)
    for i in range(spokes):
        ang = (2.0 * math.pi * i) / spokes
        sy = y + math.cos(ang) * (radius * 0.30)
        sz = z + math.sin(ang) * (radius * 0.30)
        sk.box(
            (spoke_x, sy, sz),
            (width * 0.08, radius * 0.58, radius * 0.13),
            mat_rim,
            bevel=0.0,
            rot=(ang, 0, 0),
            smooth=False,
            tag="rim",
        )
    sk.cyl((outer_x + side * 0.01, y, z), radius * 0.17, width * 0.09, mat_rim, verts=8, rot=(0, math.pi * 0.5, 0), tag="rim")


def build_sedan():
    """
    sedan.glb — Charming Ghibli/BOTW-harmonious retro-modern stylized coupe/sedan
    (facing +Y, length 4.22m, width ~2.08m, height ~1.48m, neutral tintable body for setColorAt!).
    """
    clear_scene()
    sk = SculptKit()

    m_body = make_mat("car_body", (0.96, 0.96, 0.95), metallic=0.25, roughness=0.30)
    m_glass = make_mat("car_glass", hex_lin(0x3B5E82), metallic=0.20, roughness=0.14)
    m_trim = make_mat("car_trim", hex_lin(0x222630), metallic=0.18, roughness=0.58)
    m_tire = make_mat("car_tire", hex_lin(0x181A22), roughness=0.88)
    m_chrome = make_mat("car_chrome", hex_lin(0xDCE2EA), metallic=0.82, roughness=0.22)
    m_head = make_mat("car_head", hex_lin(0xFFFBE6), emission=hex_lin(0xFFF3C4), emission_strength=1.6)
    m_tail = make_mat("car_tail", hex_lin(0xFF3648), emission=hex_lin(0xFF263B), emission_strength=1.5)

    # 1. Smooth Catmull-Clark sculpted lower body shell along Y
    body_stations = [
        (-2.06, [(0.0, 0.34), (0.78, 0.36), (0.90, 0.54), (0.88, 0.78), (0.76, 0.88), (0.0, 0.90)]),
        (-1.80, [(0.0, 0.28), (0.90, 0.30), (0.98, 0.56), (0.96, 0.84), (0.82, 0.93), (0.0, 0.95)]),
        (-1.24, [(0.0, 0.26), (0.92, 0.28), (1.02, 0.58), (0.98, 0.86), (0.86, 0.94), (0.0, 0.96)]),
        (0.00,  [(0.0, 0.25), (0.92, 0.27), (0.99, 0.56), (0.97, 0.85), (0.86, 0.93), (0.0, 0.95)]),
        (1.20,  [(0.0, 0.26), (0.92, 0.28), (1.02, 0.56), (0.97, 0.83), (0.84, 0.91), (0.0, 0.93)]),
        (1.80,  [(0.0, 0.28), (0.88, 0.30), (0.96, 0.52), (0.91, 0.76), (0.76, 0.84), (0.0, 0.87)]),
        (2.08,  [(0.0, 0.32), (0.76, 0.34), (0.86, 0.48), (0.82, 0.68), (0.68, 0.76), (0.0, 0.78)]),
    ]
    sk.loft_car_y(body_stations, m_body, subsurf=1, tag="body")

    # 2. Flush sculpted greenhouse: recessed sky-tinted glass + enveloping curved roof & embedded pillars!
    cabin_stations = [
        (-1.26, [(0.0, 0.88), (0.74, 0.88), (0.69, 1.08), (0.58, 1.28), (0.0, 1.32)]),
        (-0.82, [(0.0, 0.88), (0.80, 0.89), (0.75, 1.15), (0.65, 1.38), (0.0, 1.43)]),
        (0.24,  [(0.0, 0.88), (0.81, 0.89), (0.76, 1.15), (0.66, 1.40), (0.0, 1.44)]),
        (0.68,  [(0.0, 0.88), (0.79, 0.89), (0.73, 1.10), (0.62, 1.32), (0.0, 1.37)]),
        (1.06,  [(0.0, 0.87), (0.74, 0.88), (0.68, 0.98), (0.56, 1.06), (0.0, 1.08)]),
    ]
    sk.loft_car_y(cabin_stations, m_glass, subsurf=1, tag="glass")

    # Sleek full-coverage painted roof cap cleanly crowning the glass!
    roof_stations = [
        (-0.98, [(0.0, 1.32), (0.67, 1.31), (0.71, 1.37), (0.63, 1.44), (0.0, 1.47)]),
        (-0.20, [(0.0, 1.36), (0.72, 1.35), (0.75, 1.41), (0.66, 1.48), (0.0, 1.51)]),
        (0.68,  [(0.0, 1.32), (0.68, 1.31), (0.71, 1.37), (0.63, 1.43), (0.0, 1.46)]),
    ]
    sk.loft_car_y(roof_stations, m_body, subsurf=1, tag="roof")

    # Flush A, B, and C pillars plugging directly into the curved roof edge (zero sticking-out tips!)
    for sx in (-1, 1):
        sk.tube([(sx * 0.69, 0.90, 0.88), (sx * 0.62, 0.68, 1.15), (sx * 0.52, 0.44, 1.38)], [0.050, 0.046, 0.044], m_body, ring_verts=6, smooth_steps=1, tag="body")
        sk.tube([(sx * 0.74, -0.14, 0.88), (sx * 0.70, -0.15, 1.15), (sx * 0.62, -0.16, 1.39)], [0.044, 0.042, 0.040], m_trim, ring_verts=6, smooth_steps=1, tag="trim")
        sk.tube([(sx * 0.69, -1.12, 0.89), (sx * 0.62, -0.94, 1.15), (sx * 0.52, -0.76, 1.37)], [0.078, 0.070, 0.062], m_body, ring_verts=6, smooth_steps=1, tag="body")
        # Side mirrors cleanly stalked into door shoulder
        sk.box((sx * 0.94, 0.70, 0.94), (0.14, 0.04, 0.04), m_trim, bevel=0.008, tag="trim")
        sk.sphere((sx * 1.03, 0.68, 0.96), (0.072, 0.050, 0.046), m_body, segs=8, rings=6, tag="body")
        for wy in (-1.26, 1.24):
            sk.cyl((sx * 0.85, wy, 0.36), 0.39, 0.34, m_trim, verts=12, rot=(0, math.pi * 0.5, 0), tag="trim")
            sk.torus((sx * 0.97, wy, 0.36), 0.39, 0.032, m_body, maj_s=12, min_s=4, rot=(0, math.pi * 0.5, 0), tag="body")

    # 3. Retro-modern curved chrome bumpers, front slatted grille, twin jewel headlights & tail lamps!
    sk.box((0.0, 2.08, 0.38), (1.76, 0.16, 0.14), m_chrome, bevel=0.04, segs=2, tag="chrome")
    sk.box((0.0, 2.04, 0.57), (0.86, 0.08, 0.22), m_trim, bevel=0.02, tag="trim")
    for gz in (0.52, 0.57, 0.62):
        sk.box((0.0, 2.08, gz), (0.78, 0.03, 0.020), m_chrome, bevel=0.0, smooth=False, tag="chrome")
    for sx in (-1, 1):
        sk.cyl((sx * 0.66, 2.01, 0.62), 0.125, 0.10, m_chrome, verts=12, rot=(math.pi * 0.5, 0, 0), tag="chrome")
        sk.sphere((sx * 0.66, 2.05, 0.62), (0.102, 0.050, 0.102), m_head, segs=10, rings=7, tag="headlight")
        sk.sphere((sx * 0.82, 1.96, 0.52), (0.040, 0.030, 0.034), m_head, segs=7, rings=5, tag="headlight")

    sk.box((0.0, -2.06, 0.38), (1.74, 0.16, 0.14), m_chrome, bevel=0.04, segs=2, tag="chrome")
    sk.box((0.0, -2.04, 0.62), (0.46, 0.05, 0.17), m_chrome, bevel=0.01, tag="chrome")
    for sx in (-1, 1):
        sk.box((sx * 0.66, -2.02, 0.66), (0.34, 0.08, 0.15), m_tail, bevel=0.025, tag="taillight")
        sk.box((sx * 0.99, 0.0, 0.60), (0.035, 1.72, 0.032), m_chrome, bevel=0.0, smooth=False, tag="chrome")
        sk.box((sx * 0.98, -0.32, 0.78), (0.04, 0.14, 0.030), m_chrome, bevel=0.008, tag="chrome")
    sk.cyl((0.52, -2.04, 0.26), 0.045, 0.16, m_chrome, verts=8, rot=(math.pi * 0.5, 0, 0), tag="chrome")

    # 4. 4 Sculpted 5-spoke wheels grounded at Z=0
    for sx in (-1, 1):
        for wy in (-1.26, 1.24):
            add_sculpted_wheel(sk, sx * 0.91, wy, 0.34, 0.34, 0.26, m_tire, m_chrome, m_trim, spokes=5)

    normalize_meshes(sk.objs, target_length=4.22, center_xy=True, ground_z=True)

    c_glass_top = hex_lin(0x6FA8D8)
    c_glass_bot = hex_lin(0x284364)

    def paint_sedan(obj, wp, wn, rgb, mat_name):
        if obj.get("part_tag") == "glass":
            t = max(0.0, min(1.0, (wp.z - 0.88) / 0.55))
            return mix_rgb(c_glass_bot, c_glass_top, t)
        return rgb

    bake_bvh_ao_and_paint(sk.objs, ao_strength=0.38, ao_dist=1.3, height_grad=0.12, paint_fn=paint_sedan)
    joined = join_meshes(sk.objs, "Vehicle_Sedan")
    return export_glb("sedan.glb", joined)


def build_race_car():
    """
    race_car.glb — Sleek low-slung stylized GT hypercar
    (facing +Y, length 4.35m, width ~2.08m, height ~1.22m, neutral tintable body for setColorAt!).
    """
    clear_scene()
    sk = SculptKit()

    m_body = make_mat("rc_body", (0.96, 0.96, 0.95), metallic=0.35, roughness=0.24)
    m_glass = make_mat("rc_glass", hex_lin(0x233F5E), metallic=0.25, roughness=0.12)
    m_carbon = make_mat("rc_carbon", hex_lin(0x1E222B), metallic=0.22, roughness=0.46)
    m_tire = make_mat("rc_tire", hex_lin(0x15171E), roughness=0.88)
    m_alloy = make_mat("rc_alloy", hex_lin(0xD8E0EA), metallic=0.85, roughness=0.20)
    m_head = make_mat("rc_head", hex_lin(0xE8FCFF), emission=hex_lin(0xCFF6FF), emission_strength=1.8)
    m_tail = make_mat("rc_tail", hex_lin(0xFF2842), emission=hex_lin(0xFF1F38), emission_strength=1.8)

    # 1. Low-slung widebody aero GT hull
    body_stations = [
        (-2.12, [(0.0, 0.24), (0.86, 0.26), (0.98, 0.50), (0.95, 0.74), (0.78, 0.80), (0.0, 0.82)]),
        (-1.40, [(0.0, 0.18), (0.94, 0.20), (1.06, 0.48), (1.02, 0.78), (0.84, 0.84), (0.0, 0.86)]),
        (-0.20, [(0.0, 0.16), (0.90, 0.18), (0.98, 0.44), (0.95, 0.70), (0.82, 0.76), (0.0, 0.78)]),
        (1.22,  [(0.0, 0.17), (0.93, 0.19), (1.03, 0.44), (0.97, 0.70), (0.80, 0.74), (0.0, 0.72)]),
        (1.88,  [(0.0, 0.18), (0.88, 0.20), (0.94, 0.38), (0.86, 0.54), (0.68, 0.58), (0.0, 0.56)]),
        (2.16,  [(0.0, 0.20), (0.74, 0.22), (0.80, 0.30), (0.72, 0.40), (0.56, 0.44), (0.0, 0.45)]),
    ]
    sk.loft_car_y(body_stations, m_body, subsurf=1, tag="body")

    # 2. Teardrop canopy cockpit + roof air intake scoop + rear engine louver spine
    canopy_stations = [
        (-1.26, [(0.0, 0.76), (0.52, 0.76), (0.44, 0.90), (0.0, 0.95)]),
        (-0.55, [(0.0, 0.74), (0.68, 0.75), (0.60, 1.04), (0.0, 1.15)]),
        (0.28,  [(0.0, 0.72), (0.72, 0.74), (0.62, 1.06), (0.0, 1.18)]),
        (0.95,  [(0.0, 0.70), (0.66, 0.71), (0.54, 0.92), (0.0, 0.98)]),
        (1.38,  [(0.0, 0.68), (0.54, 0.69), (0.40, 0.76), (0.0, 0.78)]),
    ]
    sk.loft_car_y(canopy_stations, m_glass, subsurf=1, tag="glass")

    sk.box((0.0, -0.18, 1.15), (0.44, 0.88, 0.10), m_body, bevel=0.035, tag="body")
    sk.box((0.0, -1.04, 0.88), (0.52, 0.86, 0.08), m_carbon, bevel=0.02, rot=(-0.16, 0, 0), tag="carbon")
    for ly in (-0.78, -0.98, -1.18, -1.38):
        sk.box((0.0, ly, 0.90 + (ly + 1.04) * 0.15), (0.46, 0.08, 0.028), m_body, bevel=0.0, smooth=False, tag="body")

    # 3. Carbon front aero splitter, side skirts, flush side intakes & rear diffuser!
    sk.box((0.0, 2.02, 0.18), (1.84, 0.42, 0.055), m_carbon, bevel=0.015, tag="carbon")
    for sx in (-1, 1):
        sk.box((sx * 0.97, 0.0, 0.16), (0.12, 1.92, 0.065), m_carbon, bevel=0.012, tag="carbon")
        sk.box((sx * 0.97, -0.58, 0.45), (0.12, 0.56, 0.32), m_carbon, bevel=0.025, rot=(0, 0, sx * 0.12), tag="carbon")
        # Aero wing mirrors connected cleanly with dark stalks into doors
        sk.box((sx * 0.86, 0.66, 0.73), (0.04, 0.05, 0.12), m_carbon, bevel=0.006, rot=(0, sx * 0.25, 0), tag="carbon")
        sk.box((sx * 0.92, 0.66, 0.78), (0.18, 0.08, 0.046), m_body, bevel=0.014, tag="body")
        for wy in (-1.34, 1.32):
            sk.cyl((sx * 0.87, wy, 0.35), 0.38, 0.38, m_carbon, verts=14, rot=(0, math.pi * 0.5, 0), tag="carbon")

    sk.box((0.0, -2.08, 0.24), (1.72, 0.24, 0.18), m_carbon, bevel=0.02, tag="carbon")
    for dx in (-0.54, -0.18, 0.18, 0.54):
        sk.box((dx, -2.14, 0.22), (0.04, 0.22, 0.15), m_carbon, bevel=0.0, smooth=False, tag="carbon")
    for ex in (-0.42, -0.28, 0.28, 0.42):
        sk.cyl((ex, -2.16, 0.34), 0.044, 0.14, m_alloy, verts=9, rot=(math.pi * 0.5, 0, 0), tag="alloy")

    # 4. Rear GT wing cleanly mounted on twin struts + integrated endplates!
    sk.box((0.0, -1.94, 1.07), (1.86, 0.34, 0.055), m_carbon, bevel=0.015, rot=(-0.09, 0, 0), tag="carbon")
    for sx in (-1, 1):
        sk.box((sx * 0.94, -1.94, 1.05), (0.045, 0.42, 0.24), m_body, bevel=0.012, tag="body")
        sk.tube([(sx * 0.46, -1.80, 0.78), (sx * 0.46, -1.90, 0.95), (sx * 0.46, -1.94, 1.06)], [0.036, 0.032, 0.028], m_carbon, ring_verts=6, smooth_steps=1, tag="carbon")

    # 5. Sleek flush LED headlight blades & full-width rear lightbar!
    for sx in (-1, 1):
        sk.box((sx * 0.66, 1.78, 0.56), (0.34, 0.30, 0.065), m_head, bevel=0.015, rot=(-0.20, sx * -0.08, sx * -0.20), tag="headlight")
    sk.box((0.0, -2.10, 0.64), (1.64, 0.07, 0.085), m_tail, bevel=0.018, tag="taillight")

    # 6. Wide deep-dish 6-spoke GT alloy wheels grounded at Z=0
    for sx in (-1, 1):
        add_sculpted_wheel(sk, sx * 0.93, 1.32, 0.34, 0.34, 0.28, m_tire, m_alloy, m_carbon, spokes=6, dish=0.015)
        add_sculpted_wheel(sk, sx * 0.95, -1.34, 0.36, 0.36, 0.32, m_tire, m_alloy, m_carbon, spokes=6, dish=0.025)

    normalize_meshes(sk.objs, target_length=4.35, center_xy=True, ground_z=True)

    c_glass_hi = hex_lin(0x5890C4)
    c_glass_lo = hex_lin(0x182C46)

    def paint_rc(obj, wp, wn, rgb, mat_name):
        if obj.get("part_tag") == "glass":
            t = max(0.0, min(1.0, (wp.z - 0.72) / 0.44))
            return mix_rgb(c_glass_lo, c_glass_hi, t)
        return rgb

    bake_bvh_ao_and_paint(sk.objs, ao_strength=0.40, ao_dist=1.3, height_grad=0.12, paint_fn=paint_rc)
    joined = join_meshes(sk.objs, "Vehicle_RaceCar")
    return export_glb("race_car.glb", joined)


def build_police():
    """
    police.glb — Crisp stylized interceptor patrol cruiser (facing +Y, length 4.50m, height ~1.76m):
    Distinct black-and-white livery, sculpted roof lightbar (red/blue lenses with bright emissive bake),
    front push-bumper bullbar, side mirrors, gold badge accents, 5-spoke alloy wheels.
    """
    clear_scene()
    sk = SculptKit()

    m_navy = make_mat("pol_navy", hex_lin(0x16223B), metallic=0.28, roughness=0.30)
    m_white = make_mat("pol_white", hex_lin(0xF8F6F0), metallic=0.20, roughness=0.32)
    m_glass = make_mat("pol_glass", hex_lin(0x284668), metallic=0.22, roughness=0.14)
    m_trim = make_mat("pol_trim", hex_lin(0x1D212B), metallic=0.22, roughness=0.56)
    m_tire = make_mat("pol_tire", hex_lin(0x15171E), roughness=0.88)
    m_chrome = make_mat("pol_chrome", hex_lin(0xD4DCE6), metallic=0.82, roughness=0.22)
    m_gold = make_mat("pol_gold", hex_lin(0xF5C242), metallic=0.72, roughness=0.26)
    m_head = make_mat("pol_head", hex_lin(0xFFFBE6), emission=hex_lin(0xFFF2C2), emission_strength=1.7)
    m_red = make_mat("pol_red", hex_lin(0xFF2842), emission=hex_lin(0xFF203A), emission_strength=2.4)
    m_blue = make_mat("pol_blue", hex_lin(0x2482FF), emission=hex_lin(0x2894FF), emission_strength=2.4)

    # 1. Muscular patrol interceptor body shell
    body_stations = [
        (-2.18, [(0.0, 0.34), (0.84, 0.36), (0.96, 0.56), (0.94, 0.84), (0.80, 0.94), (0.0, 0.96)]),
        (-1.42, [(0.0, 0.27), (0.94, 0.29), (1.05, 0.58), (1.01, 0.88), (0.88, 0.97), (0.0, 0.99)]),
        (0.05,  [(0.0, 0.26), (0.94, 0.28), (1.02, 0.57), (0.99, 0.88), (0.88, 0.96), (0.0, 0.98)]),
        (1.32,  [(0.0, 0.27), (0.94, 0.29), (1.05, 0.57), (1.00, 0.86), (0.86, 0.95), (0.0, 0.97)]),
        (2.02,  [(0.0, 0.30), (0.90, 0.32), (0.98, 0.54), (0.93, 0.80), (0.78, 0.88), (0.0, 0.90)]),
        (2.22,  [(0.0, 0.34), (0.80, 0.36), (0.88, 0.50), (0.84, 0.72), (0.70, 0.80), (0.0, 0.82)]),
    ]
    sk.loft_car_y(body_stations, m_navy, subsurf=1, tag="body")

    # 2. Cabin glass & full-coverage crisp white roof cap + embedded flush pillars!
    cabin_stations = [
        (-1.32, [(0.0, 0.92), (0.76, 0.92), (0.71, 1.12), (0.60, 1.32), (0.0, 1.36)]),
        (-0.84, [(0.0, 0.92), (0.82, 0.93), (0.77, 1.20), (0.66, 1.46), (0.0, 1.50)]),
        (0.32,  [(0.0, 0.92), (0.82, 0.93), (0.77, 1.20), (0.66, 1.46), (0.0, 1.50)]),
        (1.08,  [(0.0, 0.91), (0.76, 0.92), (0.70, 1.04), (0.58, 1.12), (0.0, 1.14)]),
    ]
    sk.loft_car_y(cabin_stations, m_glass, subsurf=1, tag="glass")

    roof_stations = [
        (-0.98, [(0.0, 1.40), (0.70, 1.38), (0.73, 1.44), (0.65, 1.52), (0.0, 1.55)]),
        (-0.20, [(0.0, 1.42), (0.74, 1.40), (0.77, 1.46), (0.68, 1.54), (0.0, 1.57)]),
        (0.64,  [(0.0, 1.40), (0.70, 1.38), (0.73, 1.44), (0.65, 1.52), (0.0, 1.55)]),
    ]
    sk.loft_car_y(roof_stations, m_white, subsurf=1, tag="roof")

    for sx in (-1, 1):
        sk.tube([(sx * 0.70, 0.92, 0.92), (sx * 0.64, 0.70, 1.20), (sx * 0.54, 0.44, 1.45)], [0.050, 0.046, 0.044], m_white, ring_verts=6, smooth_steps=1, tag="white_trim")
        sk.tube([(sx * 0.76, -0.16, 0.93), (sx * 0.72, -0.17, 1.21), (sx * 0.64, -0.18, 1.47)], [0.046, 0.044, 0.042], m_trim, ring_verts=6, smooth_steps=1, tag="trim")
        sk.tube([(sx * 0.70, -1.16, 0.93), (sx * 0.64, -0.98, 1.20), (sx * 0.54, -0.78, 1.44)], [0.078, 0.070, 0.062], m_navy, ring_verts=6, smooth_steps=1, tag="navy_trim")
        sk.box((sx * 0.96, 0.74, 1.00), (0.14, 0.04, 0.04), m_trim, bevel=0.008, tag="trim")
        sk.sphere((sx * 1.06, 0.72, 1.02), (0.076, 0.054, 0.050), m_navy, segs=8, rings=6, tag="navy_trim")
        sk.cyl((sx * 1.02, 0.14, 0.66), 0.105, 0.03, m_gold, verts=6, rot=(0, math.pi * 0.5, 0), tag="badge")
        sk.cyl((sx * 0.90, 0.88, 1.08), 0.056, 0.08, m_chrome, verts=8, rot=(math.pi * 0.5, 0, 0), tag="chrome")
        sk.sphere((sx * 0.90, 0.92, 1.08), (0.046, 0.026, 0.046), m_head, segs=7, rings=5, tag="headlight")
        for wy in (-1.34, 1.32):
            sk.cyl((sx * 0.87, wy, 0.37), 0.40, 0.36, m_trim, verts=12, rot=(0, math.pi * 0.5, 0), tag="trim")

    # 3. Sculpted Roof Lightbar (sleek base + red/blue glowing lenses + center white strobe)
    sk.box((0.0, -0.08, 1.62), (1.18, 0.28, 0.07), m_trim, bevel=0.018, tag="trim")
    sk.box((-0.37, -0.08, 1.70), (0.44, 0.25, 0.12), m_red, bevel=0.032, tag="siren_red")
    sk.box((0.37, -0.08, 1.70), (0.44, 0.25, 0.12), m_blue, bevel=0.032, tag="siren_blue")
    sk.box((0.0, -0.08, 1.70), (0.24, 0.24, 0.11), m_chrome, bevel=0.022, tag="chrome")

    # 4. Heavy-duty Front Push-Bumper Bullbar + Grille + Headlights + Rear Spoiler!
    sk.box((0.0, 2.24, 0.42), (1.82, 0.16, 0.17), m_trim, bevel=0.03, tag="trim")
    for sx in (-1, 1):
        sk.box((sx * 0.42, 2.33, 0.62), (0.09, 0.12, 0.50), m_trim, bevel=0.018, tag="trim")
        sk.box((sx * 0.70, 2.18, 0.68), (0.34, 0.09, 0.14), m_head, bevel=0.022, tag="headlight")
    sk.cyl((0.0, 2.37, 0.76), 0.032, 1.00, m_trim, verts=8, rot=(0, math.pi * 0.5, 0), tag="trim")
    sk.cyl((0.0, 2.37, 0.54), 0.032, 1.06, m_trim, verts=8, rot=(0, math.pi * 0.5, 0), tag="trim")
    sk.box((0.0, 2.20, 0.64), (0.76, 0.06, 0.22), m_chrome, bevel=0.012, tag="chrome")
    sk.box((0.0, -2.18, 0.40), (1.82, 0.15, 0.16), m_trim, bevel=0.028, tag="trim")
    for sx in (-1, 1):
        sk.box((sx * 0.68, -2.16, 0.70), (0.38, 0.08, 0.15), m_red, bevel=0.022, tag="taillight")
        sk.cyl((sx * 0.58, -2.18, 0.26), 0.042, 0.14, m_chrome, verts=8, rot=(math.pi * 0.5, 0, 0), tag="chrome")
    sk.box((0.0, -2.06, 0.99), (1.58, 0.18, 0.06), m_navy, bevel=0.018, tag="navy_trim")

    # 5. 4 Heavy-duty 5-spoke interceptor wheels grounded at Z=0
    for sx in (-1, 1):
        for wy in (-1.34, 1.32):
            add_sculpted_wheel(sk, sx * 0.94, wy, 0.36, 0.36, 0.28, m_tire, m_chrome, m_trim, spokes=5)

    normalize_meshes(sk.objs, target_length=4.50, center_xy=True, ground_z=True)

    c_navy = hex_lin(0x16223B)
    c_white = hex_lin(0xF8F6F0)
    c_glass_hi = hex_lin(0x5282B0)
    c_glass_lo = hex_lin(0x1C324E)

    def paint_police(obj, wp, wn, rgb, mat_name):
        tag = obj.get("part_tag", "")
        if tag == "body":
            if -0.82 < wp.y < 0.86 and wp.z > 0.36 and abs(wp.x) > 0.55:
                return c_white
            return c_navy
        if tag == "glass":
            t = max(0.0, min(1.0, (wp.z - 0.92) / 0.60))
            return mix_rgb(c_glass_lo, c_glass_hi, t)
        return rgb

    bake_bvh_ao_and_paint(sk.objs, ao_strength=0.40, ao_dist=1.4, height_grad=0.12, paint_fn=paint_police)
    joined = join_meshes(sk.objs, "Vehicle_Police")
    return export_glb("police.glb", joined)


def build_truck():
    """
    truck.glb — Charming stylized Hyrule/Ghibli cargo hauler truck (facing +Y, length 6.90m, height ~3.35m):
    Rounded vintage-modern cobalt-and-cream cab with windshield visor, chrome bumper & grille,
    side mirrors, vertical exhaust stack, timber-and-steel flatbed cargo frame with crates,
    canvas tarp canopy, spare tire & side fuel tanks, dual rear wheels.
    """
    clear_scene()
    sk = SculptKit()

    m_cab = make_mat("trk_cab", hex_lin(0x2F78BD), metallic=0.22, roughness=0.36)
    m_cab_cream = make_mat("trk_cream", hex_lin(0xF8F2E4), metallic=0.08, roughness=0.48)
    m_glass = make_mat("trk_glass", hex_lin(0x36648C), metallic=0.22, roughness=0.14)
    m_chassis = make_mat("trk_chassis", hex_lin(0x262B36), metallic=0.35, roughness=0.58)
    m_tire = make_mat("trk_tire", hex_lin(0x16181F), roughness=0.88)
    m_chrome = make_mat("trk_chrome", hex_lin(0xD8DFE8), metallic=0.82, roughness=0.22)
    m_wood = make_mat("trk_wood", hex_lin(0xA67042), roughness=0.78)
    m_wood_dark = make_mat("trk_wood_dk", hex_lin(0x704829), roughness=0.80)
    m_tarp = make_mat("trk_tarp", hex_lin(0xEDE4CE), roughness=0.74)
    m_strap = make_mat("trk_strap", hex_lin(0xCE4430), roughness=0.62)
    m_head = make_mat("trk_head", hex_lin(0xFFF6D2), emission=hex_lin(0xFFEAA8), emission_strength=1.5)
    m_tail = make_mat("trk_tail", hex_lin(0xE8323A), emission=hex_lin(0xFF2838), emission_strength=1.4)

    # 1. Rounded vintage-modern cab (forward section Y ∈ [+1.15, +3.32])
    cab_stations = [
        (1.12, [(0.0, 0.92), (1.16, 0.94), (1.22, 1.55), (1.18, 2.38), (1.02, 2.86), (0.0, 2.94)]),
        (1.90, [(0.0, 0.88), (1.18, 0.90), (1.24, 1.55), (1.20, 2.40), (1.04, 2.90), (0.0, 2.98)]),
        (2.86, [(0.0, 0.84), (1.16, 0.86), (1.22, 1.52), (1.16, 2.30), (0.98, 2.76), (0.0, 2.84)]),
        (3.32, [(0.0, 0.84), (1.06, 0.86), (1.14, 1.46), (1.08, 1.88), (0.92, 2.02), (0.0, 2.06)]),
    ]
    sk.loft_car_y(cab_stations, m_cab, subsurf=1, tag="cab")

    # Flush panoramic windshield & side windows nestled cleanly on the rounded cab face!
    sk.box((0.0, 2.98, 2.32), (1.76, 0.28, 0.64), m_glass, bevel=0.03, rot=(-0.24, 0, 0), tag="glass")
    for sx in (-1, 1):
        sk.box((sx * 1.15, 2.22, 2.26), (0.12, 1.10, 0.62), m_glass, bevel=0.025, tag="glass")
        sk.tube(
            [(sx * 1.20, 2.66, 2.46), (sx * 1.42, 2.68, 2.42), (sx * 1.42, 2.68, 1.88), (sx * 1.20, 2.66, 1.84)],
            [0.022, 0.022, 0.022, 0.022],
            m_chrome,
            ring_verts=6,
            smooth_steps=1,
            tag="chrome",
        )
        sk.box((sx * 1.44, 2.66, 2.15), (0.07, 0.15, 0.40), m_chrome, bevel=0.015, tag="chrome")
        sk.box((sx * 1.20, 2.18, 0.84), (0.16, 0.40, 0.07), m_chrome, bevel=0.01, tag="chrome")

    # Retro windshield sun visor & 3 amber cab clearance lights
    sk.box((0.0, 3.08, 2.66), (1.96, 0.36, 0.09), m_cab_cream, bevel=0.02, rot=(0.20, 0, 0), tag="visor")
    for lx in (-0.60, 0.0, 0.60):
        sk.sphere((lx, 2.94, 2.92), (0.065, 0.085, 0.050), m_head, segs=7, rings=5, tag="headlight")

    # Heavy chrome front bumper, slatted grille & twin round headlights!
    sk.box((0.0, 3.36, 0.78), (2.38, 0.22, 0.26), m_chrome, bevel=0.04, tag="chrome")
    sk.box((0.0, 3.30, 1.38), (1.36, 0.12, 0.54), m_chassis, bevel=0.025, tag="chassis")
    for gz in (1.18, 1.30, 1.42, 1.54):
        sk.box((0.0, 3.36, gz), (1.26, 0.04, 0.042), m_chrome, bevel=0.0, smooth=False, tag="chrome")
    for sx in (-1, 1):
        sk.cyl((sx * 0.88, 3.28, 1.34), 0.155, 0.12, m_chrome, verts=12, rot=(math.pi * 0.5, 0, 0), tag="chrome")
        sk.sphere((sx * 0.88, 3.33, 1.34), (0.125, 0.055, 0.125), m_head, segs=10, rings=7, tag="headlight")

    # Vertical chrome exhaust stack behind cab right side
    sk.tube(
        [(1.18, 1.02, 1.15), (1.24, 1.02, 2.65), (1.24, 0.96, 3.20), (1.28, 0.86, 3.32)],
        [0.072, 0.068, 0.066, 0.064],
        m_chrome,
        ring_verts=8,
        smooth_steps=2,
        tag="chrome",
    )

    # 2. Steel chassis rails, side cylindrical chrome fuel tank, toolbox & spare tire!
    for sx in (-0.52, 0.52):
        sk.box((sx, -0.35, 0.82), (0.20, 6.18, 0.26), m_chassis, bevel=0.0, smooth=False, tag="chassis")
    sk.cyl((-1.04, 0.28, 0.74), 0.27, 1.32, m_chrome, verts=12, rot=(math.pi * 0.5, 0, 0), bevel=0.03, tag="chrome")
    sk.box((1.00, 0.28, 0.74), (0.42, 1.08, 0.42), m_chassis, bevel=0.025, tag="chassis")
    sk.cyl((0.0, -0.15, 0.52), 0.44, 0.26, m_tire, verts=12, bevel=0.04, tag="tire")

    # 3. Charming Timber-and-Steel Flatbed Cargo Frame!
    sk.box((0.0, -1.24, 1.06), (2.54, 4.44, 0.18), m_chassis, bevel=0.02, tag="chassis")
    sk.box((0.0, -1.24, 1.18), (2.42, 4.32, 0.10), m_wood, bevel=0.0, smooth=False, tag="wood")

    for sx in (-1.21, 1.21):
        for py in (-3.32, -2.30, -1.24, -0.18, 0.86):
            sk.box((sx, py, 1.72), (0.09, 0.09, 1.16), m_chassis, bevel=0.0, smooth=False, tag="chassis")
        for rz in (1.42, 1.74, 2.06):
            sk.box((sx, -1.24, rz), (0.07, 4.32, 0.18), m_wood, bevel=0.0, smooth=False, tag="wood")
    for py in (-3.38, 0.90):
        for rz in (1.42, 1.74, 2.06):
            sk.box((0.0, py, rz), (2.44, 0.08, 0.18), m_wood_dark, bevel=0.0, smooth=False, tag="wood")

    # Curved Ghibli canvas cargo canopy arch + neat arch tie-down straps hugging top!
    tarp_stations = [
        (-1.26, [(0.0, 2.00), (1.16, 2.04), (1.14, 2.68), (0.92, 3.10), (0.0, 3.22)]),
        (-0.20, [(0.0, 2.00), (1.16, 2.04), (1.14, 2.72), (0.92, 3.14), (0.0, 3.26)]),
        (0.84,  [(0.0, 2.00), (1.16, 2.04), (1.14, 2.68), (0.92, 3.10), (0.0, 3.22)]),
    ]
    sk.loft_car_y(tarp_stations, m_tarp, subsurf=1, tag="tarp")
    for sy_pos in (-0.90, -0.20, 0.50):
        arch_pts = [
            (-1.14, sy_pos, 2.04),
            (-1.10, sy_pos, 2.64),
            (-0.82, sy_pos, 3.04),
            (0.0, sy_pos, 3.19),
            (0.82, sy_pos, 3.04),
            (1.10, sy_pos, 2.64),
            (1.14, sy_pos, 2.04),
        ]
        sk.tube(arch_pts, [0.032] * len(arch_pts), m_strap, ring_verts=6, smooth_steps=1, tag="strap")

    # Stacked freight crates & barrels in the open rear section
    sk.box((-0.52, -2.18, 1.66), (1.02, 1.06, 0.92), m_wood, bevel=0.0, smooth=False, tag="wood")
    sk.box((0.52, -2.08, 1.62), (0.96, 0.96, 0.84), m_wood_dark, bevel=0.0, smooth=False, tag="wood")
    sk.box((-0.18, -2.26, 2.42), (0.86, 0.84, 0.66), m_wood, bevel=0.0, rot=(0, 0, 0.14), smooth=False, tag="wood")
    sk.cyl((0.56, -2.92, 1.64), 0.34, 0.88, m_strap, verts=10, bevel=0.02, tag="barrel")
    sk.cyl((-0.44, -2.98, 1.56), 0.30, 0.72, m_wood_dark, verts=10, bevel=0.02, tag="wood")

    sk.box((0.0, -3.44, 0.82), (2.44, 0.18, 0.22), m_chassis, bevel=0.02, tag="chassis")
    for sx in (-1, 1):
        sk.box((sx * 0.92, -3.48, 0.98), (0.36, 0.08, 0.14), m_tail, bevel=0.018, tag="taillight")

    # 4. Heavy front wheels + DUAL rear wheels grounded cleanly at Z=0!
    for sx in (-1, 1):
        add_sculpted_wheel(sk, sx * 1.12, 2.15, 0.48, 0.48, 0.34, m_tire, m_chrome, m_chassis, spokes=5)
        add_sculpted_wheel(sk, sx * 1.14, -1.78, 0.48, 0.48, 0.28, m_tire, m_chrome, m_chassis, spokes=5)
        sk.cyl((sx * 0.80, -1.78, 0.48), 0.47, 0.28, m_tire, verts=10, rot=(0, math.pi * 0.5, 0), bevel=0.0, tag="tire")
        sk.box((sx * 1.02, -2.38, 0.56), (0.62, 0.05, 0.54), m_chassis, bevel=0.0, smooth=False, tag="chassis")

    normalize_meshes(sk.objs, target_length=6.90, center_xy=True, ground_z=True)

    c_cab_blue = hex_lin(0x2F78BD)
    c_cab_cream = hex_lin(0xF8F2E4)
    c_wood_a = hex_lin(0xAC7646)
    c_wood_b = hex_lin(0x7C512D)
    c_glass_hi = hex_lin(0x5E98C8)
    c_glass_lo = hex_lin(0x203C58)

    def paint_truck(obj, wp, wn, rgb, mat_name):
        tag = obj.get("part_tag", "")
        if tag == "cab":
            if wp.z > 2.66:
                return c_cab_cream
            return c_cab_blue
        if tag == "glass":
            t = max(0.0, min(1.0, (wp.z - 1.95) / 0.65))
            return mix_rgb(c_glass_lo, c_glass_hi, t)
        if tag == "wood":
            n = smooth_noise3(wp, 3.2)
            return mix_rgb(c_wood_b, c_wood_a, n)
        return rgb

    bake_bvh_ao_and_paint(sk.objs, ao_strength=0.40, ao_dist=1.8, height_grad=0.14, paint_fn=paint_truck)
    joined = join_meshes(sk.objs, "Vehicle_Truck")
    return export_glb("truck.glb", joined)


# ===========================================================================
# C. 2 ICONIC ROADSIDE LANDMARK BUILDINGS (Multi-Material Zelda Toon + BVH AO!)
# ===========================================================================

def build_gas_station():
    """
    gas_station.glb — Zelda Stable-meets-Retro Highway Pit Stop:
    Multi-material scene joined cleanly by material (~15 draw calls) with BVH AO in COLOR_0,
    live emissive glowing lanterns/dials/storefront, and ZeldaToon glass/metal specular!
    """
    clear_scene()
    sk = SculptKit()

    m_apron = make_mat("gas_stone_apron", hex_lin(0x88837A), roughness=0.88)
    m_stone = make_mat("gas_stone_wall", hex_lin(0xA49A88), roughness=0.86)
    m_plaster = make_mat("gas_plaster_wall", hex_lin(0xFAF2E4), roughness=0.76)
    m_wood = make_mat("gas_timber_wood", hex_lin(0x945D36), roughness=0.74)
    m_wood_dk = make_mat("gas_beam_wood", hex_lin(0x5E3822), roughness=0.78)
    m_red = make_mat("gas_canopy_lacquer", hex_lin(0xDC3E32), metallic=0.16, roughness=0.34)
    m_cream = make_mat("gas_trim_cream", hex_lin(0xFCF6E8), roughness=0.58)
    m_roof = make_mat("gas_shingle_roof", hex_lin(0x3B546C), roughness=0.66)
    m_steel = make_mat("gas_metal_steel", hex_lin(0xD2DBE6), metallic=0.72, roughness=0.26)
    m_brass = make_mat("gas_metal_gold", hex_lin(0xEEBA44), metallic=0.78, roughness=0.24)
    m_glass = make_mat("gas_store_glass", hex_lin(0x528CB6), metallic=0.18, roughness=0.12)
    m_rubber = make_mat("gas_hose_rubber", hex_lin(0x20222A), roughness=0.86)
    m_yellow = make_mat("gas_bollard_yellow", hex_lin(0xF6BC34), roughness=0.44)
    m_foliage = make_mat("gas_bush_foliage", hex_lin(0x4AA64C), roughness=0.76)
    m_drum_b = make_mat("gas_drum_metal", hex_lin(0x2F78B8), metallic=0.52, roughness=0.34)
    m_lantern = make_mat(
        "gas_lantern_emissive",
        hex_lin(0xFFF2C2),
        roughness=0.28,
        emission=hex_lin(0xFFDC7C),
        emission_strength=1.80,
    )
    m_warm_win = make_mat(
        "gas_window_emissive",
        hex_lin(0xFFE8AC),
        roughness=0.20,
        emission=hex_lin(0xFFD674),
        emission_strength=1.30,
    )

    # 1. Cobble-bordered apron slab (X ∈ [-6.3, +9.9], Y ∈ [-8.2, +8.2], Z ∈ [0, 0.18])
    sk.box((1.8, 0.0, 0.09), (16.2, 16.4, 0.18), m_apron, bevel=0.04, smooth=False, tag="apron")
    sk.box((-6.15, 0.0, 0.14), (0.36, 16.4, 0.24), m_stone, bevel=0.02, smooth=False, tag="stone")
    sk.box((1.8, -8.05, 0.14), (16.0, 0.34, 0.24), m_stone, bevel=0.02, smooth=False, tag="stone")
    sk.box((1.8, 8.05, 0.14), (16.0, 0.34, 0.24), m_stone, bevel=0.02, smooth=False, tag="stone")

    # 2. Sweeping Cantilevered Timber-and-Metal Canopy Roof!
    sk.box((0.0, 0.0, 5.56), (10.72, 15.12, 1.12), m_red, bevel=0.09, segs=2, tag="canopy")
    sk.box((0.0, 0.0, 6.16), (11.00, 15.40, 0.16), m_cream, bevel=0.03, tag="canopy")
    sk.box((0.0, 0.0, 4.96), (10.88, 15.26, 0.18), m_wood, bevel=0.03, tag="wood")
    sk.prism_gable((0.0, 0.0, 6.22), 9.6, 14.2, 0.08, 0.95, m_roof, tag="roof")
    sk.box((0.0, 0.0, 7.26), (0.34, 14.8, 0.22), m_wood_dk, bevel=0.02, tag="wood")

    # Exposed timber rafters & warm glowing under-canopy lantern fixtures!
    for ry in (-6.0, -3.6, -1.2, 1.2, 3.6, 6.0):
        sk.box((0.0, ry, 4.78), (10.0, 0.22, 0.24), m_wood_dk, bevel=0.0, smooth=False, tag="wood")
    for lx in (-2.4, 0.4):
        for ly in (-4.4, 0.0, 4.4):
            sk.cyl((lx, ly, 4.72), 0.18, 0.12, m_brass, verts=10, tag="metal")
            sk.sphere((lx, ly, 4.48), (0.28, 0.28, 0.22), m_lantern, segs=10, rings=7, tag="lantern")
            sk.torus((lx, ly, 4.50), 0.27, 0.032, m_wood_dk, maj_s=10, min_s=5, tag="wood")

    # 3. 4 Heavy Stone-Plinth + Steel Columns with Clean Diagonal Timber Knee Braces!
    for px in (-3.2, 2.2):
        for py in (-4.6, 4.6):
            sk.box((px, py, 0.52), (0.86, 0.86, 0.86), m_stone, bevel=0.05, tag="stone")
            sk.box((px, py, 0.98), (0.94, 0.94, 0.12), m_wood_dk, bevel=0.02, tag="wood")
            sk.cyl((px, py, 2.95), 0.23, 3.92, m_steel, verts=12, tag="metal")
            sk.torus((px, py, 1.25), 0.26, 0.04, m_brass, maj_s=12, min_s=5, tag="metal")
            sk.torus((px, py, 4.62), 0.26, 0.04, m_brass, maj_s=12, min_s=5, tag="metal")
            for by in (-1, 1):
                sk.box((px, py + by * 0.54, 4.36), (0.18, 1.15, 0.18), m_wood, bevel=0.0, rot=(by * 0.72, 0, 0), smooth=False, tag="wood")

    # 4. Twin Sculpted Retro Fuel Pumps on Stone Islands (X = -1.6, Y = ±2.6)!
    for py in (-2.6, 2.6):
        sk.box((-1.6, py, 0.24), (1.78, 3.35, 0.22), m_stone, bevel=0.07, tag="stone")
        sk.box((-1.6, py, 0.86), (0.84, 1.26, 1.04), m_red, bevel=0.07, tag="pump")
        sk.box((-1.6, py, 1.62), (0.80, 1.18, 0.62), m_cream, bevel=0.06, tag="pump")
        sk.cyl((-1.6, py, 1.98), 0.38, 0.78, m_red, verts=12, rot=(0, math.pi * 0.5, 0), scale=(0.45, 1.0, 1.0), tag="pump")
        sk.cyl((-1.6, py, 2.16), 0.08, 0.14, m_brass, verts=8, tag="metal")
        sk.sphere((-1.6, py, 2.38), (0.16, 0.24, 0.24), m_lantern, segs=10, rings=7, tag="lantern")
        sk.box((-1.6, py, 1.62), (0.86, 0.78, 0.34), m_warm_win, bevel=0.0, smooth=False, tag="dial")
        sk.box((-1.6, py, 1.62), (0.84, 0.84, 0.40), m_brass, bevel=0.0, smooth=False, tag="metal")
        hose_pts = [
            (-1.60, py + 0.60, 1.72),
            (-1.60, py + 0.82, 1.48),
            (-1.62, py + 0.88, 1.05),
            (-1.62, py + 0.74, 0.78),
            (-1.60, py + 0.62, 1.18),
        ]
        sk.tube(hose_pts, [0.036] * len(hose_pts), m_rubber, ring_verts=7, smooth_steps=2, tag="hose")
        sk.box((-1.60, py + 0.62, 1.26), (0.08, 0.14, 0.24), m_steel, bevel=0.012, rot=(0.25, 0, 0), tag="metal")
        for bo in (-1.38, 1.38):
            sk.cyl((-1.6, py + bo, 0.66), 0.10, 0.86, m_yellow, verts=10, bevel=0.02, tag="bollard")
            sk.sphere((-1.6, py + bo, 1.09), (0.10, 0.10, 0.06), m_red, segs=8, rings=5, tag="bollard")

    # 5. Cozy Zelda Stone-and-Wood Service Kiosk behind pumps (facing -X!)
    sk.box((7.0, 0.0, 0.72), (4.6, 11.2, 1.12), m_stone, bevel=0.04, tag="stone")
    sk.box((7.0, 0.0, 2.75), (4.45, 11.0, 3.00), m_plaster, bevel=0.04, tag="wall")
    for cx in (4.76, 9.24):
        for cy in (-5.48, -1.85, 1.85, 5.48):
            sk.box((cx, cy, 2.25), (0.24, 0.24, 4.15), m_wood_dk, bevel=0.0, smooth=False, tag="wood")
    sk.box((7.0, 0.0, 1.32), (4.72, 11.28, 0.18), m_wood, bevel=0.0, smooth=False, tag="wood")
    sk.box((7.0, 0.0, 4.22), (4.78, 11.34, 0.24), m_wood_dk, bevel=0.0, smooth=False, tag="wood")

    sk.prism_gable((7.0, 0.0, 4.28), 5.6, 12.2, 0.14, 1.85, m_roof, tag="roof")
    sk.box((7.0, 0.0, 6.24), (0.30, 12.5, 0.20), m_wood_dk, bevel=0.02, tag="wood")

    # Framed glass storefront + glowing warm interior backing + wooden double door
    for wy in (-3.65, 3.65):
        sk.box((4.72, wy, 2.42), (0.14, 2.85, 1.85), m_warm_win, bevel=0.0, smooth=False, tag="window")
        sk.box((4.68, wy, 2.42), (0.06, 2.78, 1.78), m_glass, bevel=0.0, smooth=False, tag="glass")
        sk.box((4.66, wy, 3.36), (0.18, 3.05, 0.14), m_wood_dk, bevel=0.0, smooth=False, tag="wood")
        sk.box((4.66, wy, 1.48), (0.22, 3.05, 0.14), m_wood_dk, bevel=0.0, smooth=False, tag="wood")
        sk.box((4.66, wy, 2.42), (0.14, 0.10, 1.82), m_wood_dk, bevel=0.0, smooth=False, tag="wood")
    sk.box((4.72, 0.0, 1.56), (0.16, 1.75, 2.68), m_wood, bevel=0.0, smooth=False, tag="wood")
    sk.box((4.66, 0.0, 1.98), (0.08, 1.25, 1.45), m_warm_win, bevel=0.0, smooth=False, tag="window")
    for dy in (-0.16, 0.16):
        sk.cyl((4.58, dy, 1.26), 0.035, 0.34, m_brass, verts=8, tag="metal")

    # Striped red-and-cream canvas awning over storefront (now angled cleanly around each slat's own center!)
    for k in range(11):
        ay = -4.5 + k * 0.90
        mat_s = m_red if (k % 2 == 0) else m_cream
        sk.box((3.95, ay, 3.66), (1.58, 0.88, 0.11), mat_s, bevel=0.015, rot=(0, -0.34, 0), tag="awning")
    for ly in (-1.25, 1.25):
        sk.box((4.52, ly, 2.78), (0.24, 0.10, 0.10), m_brass, bevel=0.0, smooth=False, tag="metal")
        sk.sphere((4.42, ly, 2.62), (0.15, 0.15, 0.19), m_lantern, segs=9, rings=6, tag="lantern")

    # 6. Storytelling roadside details: oil drums & potted shrubs!
    sk.cyl((5.4, -6.4, 0.66), 0.34, 0.96, m_drum_b, verts=12, bevel=0.025, tag="metal")
    sk.cyl((6.2, -6.3, 0.66), 0.34, 0.96, m_red, verts=12, bevel=0.025, tag="metal")
    sk.cyl((5.8, -6.9, 0.66), 0.34, 0.96, m_yellow, verts=12, bevel=0.025, tag="metal")
    for sy in (-6.2, 6.2):
        sk.cyl((4.2, sy, 0.42), 0.42, 0.52, m_wood_dk, verts=10, bevel=0.02, tag="wood")
        sk.sphere((4.2, sy, 0.92), (0.52, 0.52, 0.44), m_foliage, segs=10, rings=7, tag="foliage")
        sk.sphere((4.38, sy + 0.18, 1.05), (0.34, 0.34, 0.30), m_foliage, segs=9, rings=6, tag="foliage")

    apply_all_transforms(sk.objs)
    mins, _ = scene_bounds(sk.objs)
    if abs(mins.z) > 1e-4:
        for o in sk.objs:
            o.location.z -= mins.z
        apply_all_transforms(sk.objs)

    def paint_gas(obj, wp, wn, rgb, mat_name):
        tag = obj.get("part_tag", "")
        if tag in ("stone", "apron", "wood", "foliage"):
            n = smooth_noise3(wp, 1.4)
            return mix_rgb(rgb, (rgb[0] * 0.84, rgb[1] * 0.84, rgb[2] * 0.84), n * 0.65)
        return rgb

    bake_bvh_ao_and_paint(
        sk.objs,
        ao_strength=0.38,
        ao_dist=2.6,
        height_grad=0.10,
        paint_fn=paint_gas,
        preserve_materials=True,
    )
    grouped = join_by_material(sk.objs, "GasStation")
    return export_glb("gas_station.glb", grouped)


def build_diner():
    """
    diner.glb — Charming Hyrule Traveler's Ramen / Roadside Inn Diner:
    Multi-material scene joined cleanly by material (~15 draw calls) with BVH AO in COLOR_0,
    glowing warm shoji windows & red/cream hanging paper lanterns, layered pitched terracotta roof,
    cobblestone chimney, covered wooden veranda, counter stools, dining tables, and potted bushes!
    """
    clear_scene()
    sk = SculptKit()

    m_patio = make_mat("diner_stone_patio", hex_lin(0x9E9484), roughness=0.88)
    m_stone = make_mat("diner_stone_chimney", hex_lin(0x8C8274), roughness=0.88)
    m_plaster = make_mat("diner_plaster_wall", hex_lin(0xFAF0DA), roughness=0.78)
    m_wood = make_mat("diner_cedar_wood", hex_lin(0x905832), roughness=0.74)
    m_wood_dk = make_mat("diner_beam_wood", hex_lin(0x52301C), roughness=0.78)
    m_tile = make_mat("diner_terracotta_roof", hex_lin(0xCC5A3B), roughness=0.66)
    m_tile_hi = make_mat("diner_tile_trim", hex_lin(0xA24028), roughness=0.68)
    m_noren = make_mat("diner_noren_fabric", hex_lin(0x2B4C7E), roughness=0.78)
    m_crimson = make_mat("diner_stool_lacquer", hex_lin(0xDC3A36), metallic=0.12, roughness=0.36)
    m_brass = make_mat("diner_metal_gold", hex_lin(0xEEBA44), metallic=0.75, roughness=0.26)
    m_foliage = make_mat("diner_bush_foliage", hex_lin(0x46A44A), roughness=0.76)
    m_pot = make_mat("diner_pot_clay", hex_lin(0xBE6640), roughness=0.74)
    m_shoji = make_mat(
        "diner_shoji_emissive",
        hex_lin(0xFFECAF),
        roughness=0.26,
        emission=hex_lin(0xFFD872),
        emission_strength=1.60,
    )
    m_lantern_r = make_mat(
        "diner_lantern_red_emissive",
        hex_lin(0xFF563E),
        roughness=0.30,
        emission=hex_lin(0xFF4228),
        emission_strength=1.90,
    )
    m_lantern_w = make_mat(
        "diner_lantern_cream_emissive",
        hex_lin(0xFFF2C6),
        roughness=0.30,
        emission=hex_lin(0xFFDE84),
        emission_strength=1.70,
    )

    # 1. Warm flagstone patio slab + timber veranda deck + inviting entrance steps
    sk.box((0.2, 0.0, 0.09), (12.8, 15.2, 0.18), m_patio, bevel=0.04, smooth=False, tag="stone")
    sk.box((-0.4, 0.0, 0.25), (10.6, 13.4, 0.16), m_wood, bevel=0.02, smooth=False, tag="wood")
    sk.box((5.15, 0.0, 0.20), (0.65, 3.2, 0.16), m_stone, bevel=0.02, smooth=False, tag="stone")
    sk.box((5.65, 0.0, 0.12), (0.55, 3.4, 0.12), m_stone, bevel=0.02, smooth=False, tag="stone")

    # 2. Main Hyrule Roadside Inn / Ramen House Structure
    sk.box((-2.05, 0.0, 0.86), (7.0, 12.6, 1.12), m_stone, bevel=0.04, tag="stone")
    sk.box((-2.05, 0.0, 3.08), (6.8, 12.4, 3.40), m_plaster, bevel=0.04, tag="wall")
    sk.box((-2.25, 2.5, 5.15), (5.8, 6.2, 1.55), m_plaster, bevel=0.04, tag="wall")

    for cx in (-5.45, 1.35):
        for cy in (-6.2, -3.1, 0.0, 3.1, 6.2):
            sk.box((cx, cy, 2.55), (0.24, 0.24, 4.45), m_wood_dk, bevel=0.0, smooth=False, tag="wood")
    sk.box((-2.05, 0.0, 1.44), (7.10, 12.75, 0.18), m_wood_dk, bevel=0.0, smooth=False, tag="wood")
    sk.box((-2.05, 0.0, 4.74), (7.18, 12.82, 0.24), m_wood_dk, bevel=0.0, smooth=False, tag="wood")

    # 3. Layered Pitched Terracotta Shingle/Tile Roofs with Overhanging Timber Fascia & Finials!
    sk.prism_gable((-2.05, 0.0, 4.78), 8.2, 13.8, 0.18, 2.15, m_tile, tag="roof")
    # Terracotta standing-seam tile ribs cleanly aligned on left (-X) and right (+X) slopes!
    # Left slope rises +X (+0.483 rad around Y); Right slope descends +X (-0.483 rad around Y)!
    for ry in (-5.8, -3.9, -1.95, 0.0, 1.95, 3.9, 5.8):
        sk.box((-4.05, ry, 6.02), (4.55, 0.14, 0.10), m_tile_hi, bevel=0.0, rot=(0, -0.485, 0), smooth=False, tag="roof")
        sk.box((-0.05, ry, 6.02), (4.55, 0.14, 0.10), m_tile_hi, bevel=0.0, rot=(0, 0.485, 0), smooth=False, tag="roof")
    # Heavy carved ridge beam + upturned brass roof finials
    sk.box((-2.05, 0.0, 7.12), (0.38, 14.3, 0.28), m_wood_dk, bevel=0.03, tag="wood")
    for fy in (-7.15, 7.15):
        sk.cone((-2.05, fy, 7.36), 0.20, 0.04, 0.52, m_brass, verts=8, rot=(0.22 * (1 if fy > 0 else -1), 0, 0), tag="metal")

    # Upper dormer cross-gable roof
    sk.prism_gable((-2.25, 2.5, 5.90), 6.8, 6.8, 0.12, 1.65, m_tile, rot_z=math.pi * 0.5, tag="roof")
    sk.box((-2.25, 2.5, 7.66), (7.2, 0.30, 0.22), m_wood_dk, bevel=0.02, tag="wood")

    # 4. Rustic Cobblestone Hearth Chimney on back roof
    sk.box((-4.65, 3.2, 4.35), (1.35, 1.35, 7.55), m_stone, bevel=0.05, tag="stone")
    sk.box((-4.65, 3.2, 8.15), (1.55, 1.55, 0.26), m_wood_dk, bevel=0.02, tag="wood")
    sk.cyl((-4.65, 3.2, 8.48), 0.36, 0.48, m_tile_hi, verts=10, bevel=0.02, tag="roof")

    # 5. Clean Architectural Timber Sign Support Frame backing WorldRenderer frontSign & sideSign!
    # Neatly framed timber posts & lintel behind frontSign (0.2, -6.7, 6.25) & sideSign (1.78, 0, 6.25)
    for sx in (-4.4, 1.60):
        sk.box((sx, -6.58, 6.18), (0.20, 0.20, 2.35), m_wood_dk, bevel=0.0, smooth=False, tag="wood")
    sk.box((-1.40, -6.58, 7.38), (6.4, 0.24, 0.18), m_wood_dk, bevel=0.0, smooth=False, tag="wood")
    for sy in (-5.8, 0.0, 5.8):
        sk.box((1.62, sy, 6.15), (0.20, 0.20, 2.45), m_wood_dk, bevel=0.0, smooth=False, tag="wood")
    sk.box((1.62, 0.0, 7.38), (0.24, 13.0, 0.18), m_wood_dk, bevel=0.0, smooth=False, tag="wood")

    # 6. Warm Glowing Shoji / Wood-Mullioned Windows & Noren Ramen Doorway!
    for wy in (-4.6, -2.2, 2.2, 4.6):
        sk.box((1.40, wy, 2.48), (0.14, 1.85, 1.58), m_shoji, bevel=0.0, smooth=False, tag="window")
        sk.box((1.48, wy, 3.30), (0.22, 2.04, 0.14), m_wood_dk, bevel=0.0, smooth=False, tag="wood")
        sk.box((1.48, wy, 1.66), (0.24, 2.04, 0.14), m_wood_dk, bevel=0.0, smooth=False, tag="wood")
        for mv in (-0.52, 0.0, 0.52):
            sk.box((1.48, wy + mv, 2.48), (0.08, 0.07, 1.56), m_wood_dk, bevel=0.0, smooth=False, tag="wood")
        sk.box((1.48, wy, 2.48), (0.08, 1.84, 0.07), m_wood_dk, bevel=0.0, smooth=False, tag="wood")

    for wx in (-3.6, -0.6):
        sk.box((wx, -6.26, 2.52), (1.95, 0.14, 1.58), m_shoji, bevel=0.0, smooth=False, tag="window")
        sk.box((wx, -6.34, 3.34), (2.12, 0.20, 0.14), m_wood_dk, bevel=0.0, smooth=False, tag="wood")
        sk.box((wx, -6.34, 1.70), (2.12, 0.22, 0.14), m_wood_dk, bevel=0.0, smooth=False, tag="wood")
        sk.box((wx, -6.34, 2.52), (0.08, 0.08, 1.56), m_wood_dk, bevel=0.0, smooth=False, tag="wood")
        sk.box((wx, -6.34, 2.52), (1.92, 0.08, 0.07), m_wood_dk, bevel=0.0, smooth=False, tag="wood")

    sk.box((1.40, 0.0, 1.65), (0.16, 2.15, 2.65), m_shoji, bevel=0.0, smooth=False, tag="window")
    sk.box((1.48, 0.0, 3.00), (0.24, 2.38, 0.16), m_wood_dk, bevel=0.0, smooth=False, tag="wood")
    for ny in (-0.75, -0.25, 0.25, 0.75):
        sk.box((1.62, ny, 2.55), (0.06, 0.44, 0.88), m_noren, bevel=0.01, rot=(0, 0.08, 0), tag="noren")

    # 7. Covered Wooden Veranda facing the Highway (+X)!
    sk.box((3.45, 0.0, 3.72), (4.35, 13.5, 0.20), m_tile, bevel=0.03, rot=(0, 0.22, 0), tag="roof")
    sk.box((5.42, 0.0, 3.24), (0.20, 13.6, 0.22), m_wood_dk, bevel=0.0, smooth=False, tag="wood")
    for vy in (-6.1, -3.1, -1.45, 1.45, 3.1, 6.1):
        sk.box((3.45, vy, 3.55), (4.15, 0.16, 0.18), m_wood_dk, bevel=0.0, rot=(0, 0.22, 0), smooth=False, tag="wood")
    for vy in (-6.0, -2.6, 2.6, 6.0):
        sk.box((5.18, vy, 0.44), (0.42, 0.42, 0.34), m_stone, bevel=0.02, tag="stone")
        sk.box((5.18, vy, 1.88), (0.24, 0.24, 2.68), m_wood, bevel=0.02, tag="wood")
        sk.box((4.78, vy, 2.98), (0.86, 0.14, 0.14), m_wood_dk, bevel=0.0, rot=(0, -0.68, 0), smooth=False, tag="wood")

    # 8. Hanging Glowing Ribbed Red-and-Cream Paper Lanterns under the Veranda Eaves!
    for idx, ly in enumerate((-4.8, -2.4, 0.0, 2.4, 4.8)):
        m_lan = m_lantern_r if (idx % 2 == 0) else m_lantern_w
        sk.cyl((5.02, ly, 3.16), 0.024, 0.34, m_wood_dk, verts=6, tag="wood")
        sk.sphere((5.02, ly, 2.74), (0.28, 0.28, 0.36), m_lan, segs=10, rings=7, tag="lantern")
        sk.cyl((5.02, ly, 3.06), 0.16, 0.08, m_wood_dk, verts=9, tag="wood")
        sk.cyl((5.02, ly, 2.42), 0.15, 0.08, m_wood_dk, verts=9, tag="wood")
        sk.cone((5.02, ly, 2.26), 0.04, 0.09, 0.22, m_brass, verts=7, tag="metal")

    # 9. Outdoor Ramen Counter, Crimson Stools, Veranda Dining Tables & Potted Bushes!
    sk.box((1.95, -3.4, 1.24), (0.72, 3.4, 0.10), m_wood, bevel=0.015, tag="wood")
    for sy in (-4.4, -3.4, -2.4):
        sk.cyl((2.68, sy, 0.78), 0.24, 0.09, m_crimson, verts=10, bevel=0.015, tag="stool")
        sk.cyl((2.68, sy, 0.54), 0.06, 0.44, m_wood_dk, verts=7, tag="wood")
        sk.cyl((2.68, sy, 0.34), 0.22, 0.05, m_wood_dk, verts=9, tag="wood")

    for ty in (-3.6, 3.6):
        sk.box((3.85, ty, 1.06), (1.28, 1.48, 0.10), m_wood, bevel=0.02, tag="wood")
        for lx in (-0.48, 0.48):
            for ly in (-0.58, 0.58):
                sk.box((3.85 + lx, ty + ly, 0.68), (0.10, 0.10, 0.72), m_wood_dk, bevel=0.0, smooth=False, tag="wood")
        sk.sphere((3.85, ty, 1.24), (0.11, 0.11, 0.14), m_lantern_w, segs=8, rings=6, tag="lantern")
        for sx_off in (-0.88, 0.88):
            sk.cyl((3.85 + sx_off, ty, 0.74), 0.24, 0.09, m_crimson, verts=10, bevel=0.015, tag="stool")
            sk.cyl((3.85 + sx_off, ty, 0.50), 0.07, 0.42, m_wood_dk, verts=7, tag="wood")

    for bx, by in ((5.35, -1.95), (5.35, 1.95), (5.35, -6.55), (5.35, 6.55)):
        sk.cone((bx, by, 0.46), 0.30, 0.42, 0.54, m_pot, verts=10, tag="pot")
        sk.sphere((bx, by, 0.96), (0.50, 0.50, 0.42), m_foliage, segs=10, rings=7, tag="foliage")
        sk.sphere((bx - 0.16, by + 0.16, 1.12), (0.34, 0.34, 0.30), m_foliage, segs=9, rings=6, tag="foliage")

    apply_all_transforms(sk.objs)
    mins, _ = scene_bounds(sk.objs)
    if abs(mins.z) > 1e-4:
        for o in sk.objs:
            o.location.z -= mins.z
        apply_all_transforms(sk.objs)

    def paint_diner(obj, wp, wn, rgb, mat_name):
        tag = obj.get("part_tag", "")
        if tag in ("stone", "wood", "roof", "foliage"):
            n = smooth_noise3(wp, 1.5)
            return mix_rgb(rgb, (rgb[0] * 0.82, rgb[1] * 0.82, rgb[2] * 0.82), n * 0.65)
        return rgb

    bake_bvh_ao_and_paint(
        sk.objs,
        ao_strength=0.40,
        ao_dist=2.8,
        height_grad=0.11,
        paint_fn=paint_diner,
        preserve_materials=True,
    )
    grouped = join_by_material(sk.objs, "Diner")
    return export_glb("diner.glb", grouped)


# ===========================================================================
# CLI Entrypoint
# ===========================================================================
BUILDERS = {
    "cow": ("animal_cow.glb", build_animal_cow, 42.0, 22.0),
    "sheep": ("animal_sheep.glb", build_animal_sheep, 42.0, 22.0),
    "dog": ("animal_dog.glb", build_animal_dog, 42.0, 22.0),
    "boar": ("animal_boar.glb", build_animal_boar, 42.0, 22.0),
    "goose": ("animal_goose.glb", build_animal_goose, 42.0, 22.0),
    "sedan": ("sedan.glb", build_sedan, 52.0, 22.0),
    "race_car": ("race_car.glb", build_race_car, 52.0, 20.0),
    "police": ("police.glb", build_police, 52.0, 22.0),
    "truck": ("truck.glb", build_truck, 50.0, 22.0),
    "gas_station": ("gas_station.glb", build_gas_station, -142.0, 18.0),
    "diner": ("diner.glb", build_diner, -36.0, 18.0),
}


def main():
    argv = sys.argv
    extra = argv[argv.index("--") + 1 :] if "--" in argv else []
    only = None
    preview_dir = None
    i = 0
    while i < len(extra):
        if extra[i] == "--only" and i + 1 < len(extra):
            only = [x.strip() for x in extra[i + 1].split(",") if x.strip()]
            i += 2
        elif extra[i] == "--preview-dir" and i + 1 < len(extra):
            preview_dir = extra[i + 1]
            i += 2
        else:
            i += 1

    keys = only if only else list(BUILDERS.keys())
    total_bytes = 0
    for k in keys:
        if k not in BUILDERS:
            print(f"[sculpt] WARNING: unknown target '{k}', skipping")
            continue
        fname, fn, az, el = BUILDERS[k]
        sz, tris, _ = fn()
        total_bytes += sz
        if preview_dir:
            render_preview(fname, preview_dir, camera_az=az, camera_el=el)
    print(f"[sculpt] Done! Built {len(keys)} models, total {total_bytes/1024:.1f} KB.")


if __name__ == "__main__":
    main()
