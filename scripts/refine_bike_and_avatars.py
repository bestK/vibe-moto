"""
Blender 5.3+ High-Poly Smooth Sculpting Pipeline for Vibe Moto:
  1. `public/models/superbike.glb`:
     - True Catmull-Clark SUBSURF (level 2) sculpted Ducati/Zelda superbike!
     - Continuous multi-station flowing aero nose, side cowls, MotoGP winglets, knee-indented
       teardrop fuel tank, seamless curved saddle, upswept Panigale tail cowl, recessed LEDs,
       smooth bubble windscreen, 3D helical monoshock coil, continuous sweeping dual upswept
       exhausts with hollow slash-cut tips, 40-segment smooth tires, open 5-spoke Y-alloy rims,
       hollow slotted brake rotors, and TRUE wheel-axle & steering-head pivots!
  2. `public/models/avatar_0.glb .. avatar_8.glb`:
     - Seamless, zero-joint ("零分段") high-poly organic vinyl-toy characters sculpted with
       Blender VOXEL REMESH + SMOOTH (~10k-14k silky-smooth tris per avatar!) + anti-aliased
       smooth vertex colors (COLOR_0) + soft organic ambient occlusion + Catmull-Clark SUBSURF
       level 2 sculpted faces & iconic accessories!
     - 100% faithful non-humanoid silhouettes matching the 9 avatars, bound with buttery-smooth
       continuous capsule-distance skinning to the exact 19-bone CharacterArmature!

Run:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/refine_bike_and_avatars.py
"""

import math
import os
import shutil
import sys
import bpy
import bmesh
from mathutils import Euler, Matrix, Vector

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(REPO_ROOT, "public", "models")
TEMPLATE_ARMATURE_GLB = "/tmp/vmoto_armature_template.glb"


def srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_lin(hex_int: int) -> tuple[float, float, float, float]:
    r = ((hex_int >> 16) & 0xFF) / 255.0
    g = ((hex_int >> 8) & 0xFF) / 255.0
    b = (hex_int & 0xFF) / 255.0
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b), 1.0)


def hex_rgb_lin(hex_int: int) -> tuple[float, float, float]:
    r, g, b, _ = hex_lin(hex_int)
    return (r, g, b)


def clamp01(x: float) -> float:
    return 0.0 if x < 0.0 else (1.0 if x > 1.0 else x)


def smoothstep(e0: float, e1: float, x: float) -> float:
    if abs(e1 - e0) < 1e-7:
        return 1.0 if x >= e1 else 0.0
    t = clamp01((x - e0) / (e1 - e0))
    return t * t * (3.0 - 2.0 * t)


def mix_rgb(a: tuple[float, float, float], b: tuple[float, float, float], t: float) -> tuple[float, float, float]:
    t = clamp01(t)
    return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(
    name: str,
    hex_color: int,
    metallic: float = 0.0,
    roughness: float = 0.48,
    coat: float = 0.0,
    emission_hex: int | None = None,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        rgba = hex_lin(hex_color)
        bsdf.inputs["Base Color"].default_value = rgba
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness
        if "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = coat
        if emission_hex is not None and emission_strength > 0.0:
            bsdf.inputs["Emission Color"].default_value = hex_lin(emission_hex)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
        mat.diffuse_color = rgba
    return mat


def make_vcol_mat(name: str, roughness: float = 0.50, coat: float = 0.14) -> bpy.types.Material:
    """Material driven directly by smooth vertex Color Attribute `Col` (renders in EEVEE, Cycles & Three.js!)."""
    mat = bpy.data.materials.new(name=name)
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf:
        vcol = nt.nodes.new("ShaderNodeVertexColor")
        vcol.layer_name = "Col"
        nt.links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
        bsdf.inputs["Metallic"].default_value = 0.0
        bsdf.inputs["Roughness"].default_value = roughness
        if "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = coat
    return mat


def apply_modifiers_to_mesh(obj: bpy.types.Object) -> bpy.types.Mesh:
    """Headless-safe modifier evaluation via depsgraph (zero UI context assumptions!)."""
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    eval_obj = obj.evaluated_get(deps)
    new_mesh = bpy.data.meshes.new_from_object(eval_obj, preserve_all_data_layers=True, depsgraph=deps)
    old_mesh = obj.data
    obj.modifiers.clear()
    obj.data = new_mesh
    if old_mesh and old_mesh.users == 0:
        bpy.data.meshes.remove(old_mesh)
    return new_mesh


def set_smooth_all(mesh: bpy.types.Mesh, smooth: bool = True):
    mesh.polygons.foreach_set("use_smooth", [smooth] * len(mesh.polygons))
    mesh.update()


def export_glb(filename: str, export_skins: bool = False):
    out_path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=not export_skins,
        export_normals=True,
        export_texcoords=False,
        export_materials="EXPORT",
        export_skins=export_skins,
        export_morph=True,
        export_morph_normal=True,
        export_all_influences=False,
        export_def_bones=False,
        export_animations=False,
    )
    kb = os.path.getsize(out_path) / 1024.0
    print(f"  -> {filename} ({kb:.1f} KB)")
    return out_path


# =============================================================================
# PART 1: HIGH-POLY CATMULL-CLARK SUBSURF SCULPTED SUPERBIKE (`superbike.glb`)
# =============================================================================
class SubsurfPart:
    """
    Builds high-poly automotive-grade bike components by collecting clean quad cages
    and subdividing sculpted bodywork shells with real Catmull-Clark SUBSURF (level 2)!
    """

    def __init__(self, name: str, pivot: tuple[float, float, float] = (0.0, 0.0, 0.0)):
        self.name = name
        self.pivot = Vector(pivot)
        self.sub_objs: list[bpy.types.Object] = []

    def _finalize_sub(
        self,
        bm: bmesh.types.BMesh,
        mat: bpy.types.Material,
        subsurf: int = 0,
        smooth: bool = True,
        edge_split_deg: float | None = None,
    ):
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        for v in bm.verts:
            v.co -= self.pivot
        mesh = bpy.data.meshes.new(f"{self.name}_part_{len(self.sub_objs)}")
        bm.to_mesh(mesh)
        bm.free()
        mesh.materials.append(mat)
        set_smooth_all(mesh, smooth)
        obj = bpy.data.objects.new(mesh.name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        if subsurf > 0:
            m = obj.modifiers.new("Subsurf", "SUBSURF")
            m.levels = subsurf
            m.render_levels = subsurf
            m.subdivision_type = "CATMULL_CLARK"
        if edge_split_deg is not None:
            es = obj.modifiers.new("EdgeSplit", "EDGE_SPLIT")
            es.use_edge_angle = True
            es.split_angle = math.radians(edge_split_deg)
        if obj.modifiers:
            apply_modifiers_to_mesh(obj)
            set_smooth_all(obj.data, smooth)
        self.sub_objs.append(obj)

    def loft_section(
        self,
        stations: list[list[tuple[float, float, float]]],
        mat: bpy.types.Material,
        closed_ring: bool = True,
        cap_start: bool = True,
        cap_end: bool = True,
        subsurf: int = 2,
        smooth: bool = True,
        edge_split_deg: float | None = None,
    ):
        """Creates a smooth flowing quad shell across cross-section rings, refined by Catmull-Clark SUBSURF."""
        bm = bmesh.new()
        rings = []
        for st in stations:
            rings.append([bm.verts.new(Vector(p)) for p in st])
        n_ring = len(rings[0])
        for i in range(len(rings) - 1):
            r0, r1 = rings[i], rings[i + 1]
            cnt = n_ring if closed_ring else n_ring - 1
            for k in range(cnt):
                k2 = (k + 1) % n_ring
                bm.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
        if closed_ring and cap_start:
            c0 = sum((v.co for v in rings[0]), Vector()) / n_ring
            vc0 = bm.verts.new(c0)
            for k in range(n_ring):
                bm.faces.new((rings[0][(k + 1) % n_ring], rings[0][k], vc0))
        if closed_ring and cap_end:
            c1 = sum((v.co for v in rings[-1]), Vector()) / n_ring
            vc1 = bm.verts.new(c1)
            for k in range(n_ring):
                bm.faces.new((rings[-1][k], rings[-1][(k + 1) % n_ring], vc1))
        self._finalize_sub(bm, mat, subsurf=subsurf, smooth=smooth, edge_split_deg=edge_split_deg)

    def box(
        self,
        loc: tuple[float, float, float],
        size: tuple[float, float, float],
        mat: bpy.types.Material,
        rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
        bevel: float = 0.0,
        bevel_segs: int = 3,
        subsurf: int = 0,
        taper_y_pos: tuple[float, float] | None = None,
        taper_y_neg: tuple[float, float] | None = None,
        taper_z_pos: tuple[float, float] | None = None,
        smooth: bool = True,
        edge_split_deg: float | None = None,
    ):
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        sx, sy, sz = size
        for v in bm.verts:
            v.co.x *= sx
            v.co.y *= sy
            v.co.z *= sz
            if taper_y_pos and v.co.y > 0:
                v.co.x *= taper_y_pos[0]
                v.co.z *= taper_y_pos[1]
            if taper_y_neg and v.co.y < 0:
                v.co.x *= taper_y_neg[0]
                v.co.z *= taper_y_neg[1]
            if taper_z_pos and v.co.z > 0:
                v.co.x *= taper_z_pos[0]
                v.co.y *= taper_z_pos[1]
        if bevel > 0.0:
            bmesh.ops.bevel(
                bm, geom=list(bm.edges), offset=bevel, segments=bevel_segs, affect="EDGES", clamp_overlap=True
            )
        m = Matrix.Translation(loc) @ Euler(rot, "XYZ").to_matrix().to_4x4()
        bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
        self._finalize_sub(bm, mat, subsurf=subsurf, smooth=smooth, edge_split_deg=edge_split_deg)

    def tube(
        self,
        points: list[tuple[float, float, float]],
        radii: list[float],
        mat: bpy.types.Material,
        segs: int = 20,
        cap_start: bool = True,
        cap_end: bool = True,
        subsurf: int = 0,
        smooth: bool = True,
        edge_split_deg: float | None = None,
    ):
        pts = [Vector(p) for p in points]
        bm = bmesh.new()
        rings = []
        n = len(pts)
        # Parallel transport frames for zero twisting!
        tang0 = (pts[1] - pts[0]).normalized()
        ref = Vector((1, 0, 0)) if abs(tang0.x) < 0.85 else Vector((0, 0, 1))
        u = tang0.cross(ref).normalized()
        v = tang0.cross(u).normalized()
        for i in range(n):
            if i == 0:
                tang = (pts[1] - pts[0]).normalized()
            elif i == n - 1:
                tang = (pts[-1] - pts[-2]).normalized()
            else:
                tang = (pts[i + 1] - pts[i - 1]).normalized()
            # Keep u orthogonal to new tang
            u = (u - tang * u.dot(tang))
            if u.length < 1e-5:
                ref = Vector((1, 0, 0)) if abs(tang.x) < 0.85 else Vector((0, 0, 1))
                u = tang.cross(ref)
            u.normalize()
            v = tang.cross(u).normalized()
            rad = radii[i]
            ring = []
            for k in range(segs):
                a = (2.0 * math.pi * k) / segs
                ring.append(bm.verts.new(pts[i] + (u * math.cos(a) + v * math.sin(a)) * rad))
            rings.append(ring)
        for i in range(n - 1):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(segs):
                k2 = (k + 1) % segs
                bm.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
        if cap_start:
            bm.faces.new(list(reversed(rings[0])))
        if cap_end:
            bm.faces.new(rings[-1])
        self._finalize_sub(bm, mat, subsurf=subsurf, smooth=smooth, edge_split_deg=edge_split_deg)

    def hollow_exhaust(
        self,
        points: list[tuple[float, float, float]],
        radii: list[float],
        mat_body: bpy.types.Material,
        mat_tip: bpy.types.Material,
        mat_bore: bpy.types.Material,
        segs: int = 22,
    ):
        """
        Sculpts ONE continuous Akrapovic-style curved header -> upswept tapered megaphone muffler ->
        beveled slash-cut hollow carbon exhaust tip (ZERO disconnected cylinders or floating balls!).
        """
        # Smooth metallic pipe + tapered canister up to penultimate station
        self.tube(points[:-1], radii[:-1], mat_body, segs=segs, cap_start=True, cap_end=True, edge_split_deg=55.0)
        # Sleek carbon bevel collar & deep recessed black exhaust bore coaxially aligned with last segment!
        p_a = Vector(points[-2])
        p_b = Vector(points[-1])
        tang = (p_b - p_a).normalized()
        r_a = radii[-2]
        r_b = radii[-1]
        p_mid = p_a.lerp(p_b, 0.86)
        p_lip = p_b
        p_in = p_b - tang * 0.085

        # Outer carbon slash-cut sleeve + thick beveled lip
        ref = Vector((1, 0, 0)) if abs(tang.x) < 0.85 else Vector((0, 0, 1))
        u = tang.cross(ref).normalized()
        v = tang.cross(u).normalized()

        def make_ring(bm_t, center, rad, slash=0.0):
            ring = []
            for k in range(segs):
                a = (2.0 * math.pi * k) / segs
                d = u * math.cos(a) + v * math.sin(a)
                # Diagonal MotoGP slash-cut along +Z!
                z_bias = d.z * slash
                ring.append(bm_t.verts.new(center + d * rad + tang * z_bias))
            return ring

        bm_c = bmesh.new()
        r0 = make_ring(bm_c, p_a - tang * 0.01, r_a * 1.01, 0.0)
        r1 = make_ring(bm_c, p_mid, r_b * 1.02, 0.015)
        r2 = make_ring(bm_c, p_lip, r_b * 0.90, 0.022)
        r3 = make_ring(bm_c, p_lip - tang * 0.008, r_b * 0.72, 0.018)
        r4 = make_ring(bm_c, p_in, r_b * 0.66, 0.0)
        for ra, rb in ((r0, r1), (r1, r2), (r2, r3), (r3, r4)):
            for k in range(segs):
                k2 = (k + 1) % segs
                bm_c.faces.new((ra[k], ra[k2], rb[k2], rb[k]))
        bm_c.faces.new(list(reversed(r0)))
        self._finalize_sub(bm_c, mat_tip, subsurf=0, smooth=True, edge_split_deg=50.0)

        # Dark interior exhaust bore plug recessed cleanly inside tip
        bm_b = bmesh.new()
        ri0 = make_ring(bm_b, p_lip - tang * 0.012, r_b * 0.70, 0.015)
        ri1 = make_ring(bm_b, p_in, r_b * 0.64, 0.0)
        for k in range(segs):
            k2 = (k + 1) % segs
            bm_b.faces.new((ri0[k], ri0[k2], ri1[k2], ri1[k]))
        bm_b.faces.new(ri1)
        self._finalize_sub(bm_b, mat_bore, subsurf=0, smooth=True)

    def cyl(
        self,
        loc: tuple[float, float, float],
        r1: float,
        r2: float,
        length: float,
        mat: bpy.types.Material,
        axis: str = "Z",
        rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
        segs: int = 24,
        smooth: bool = True,
        edge_split_deg: float | None = 45.0,
    ):
        bm = bmesh.new()
        bmesh.ops.create_cone(
            bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=length
        )
        if axis == "X":
            bmesh.ops.transform(bm, matrix=Matrix.Rotation(math.pi / 2.0, 4, "Y"), verts=bm.verts)
        elif axis == "Y":
            bmesh.ops.transform(bm, matrix=Matrix.Rotation(-math.pi / 2.0, 4, "X"), verts=bm.verts)
        m = Matrix.Translation(loc) @ Euler(rot, "XYZ").to_matrix().to_4x4()
        bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
        self._finalize_sub(bm, mat, subsurf=0, smooth=smooth, edge_split_deg=edge_split_deg)

    def lathe_x(
        self,
        center: tuple[float, float, float],
        profile_rx: list[tuple[float, float]],
        mat: bpy.types.Material,
        segs: int = 40,
        arc_start_deg: float = 0.0,
        arc_end_deg: float = 360.0,
        smooth: bool = True,
        edge_split_deg: float | None = None,
    ):
        """Revolves closed 2D (radius, x_offset) profile around X axis (full 360 wheel or curved tire-hugging fender!)."""
        cx, cy, cz = center
        bm = bmesh.new()
        n_prof = len(profile_rx)
        full = abs((arc_end_deg - arc_start_deg) - 360.0) < 1e-3
        n_steps = segs if full else segs + 1
        rings = []
        for s in range(n_steps):
            t = s / segs
            a = math.radians(arc_start_deg + (arc_end_deg - arc_start_deg) * t)
            ca, sa = math.cos(a), math.sin(a)
            ring = []
            for rad, xo in profile_rx:
                ring.append(bm.verts.new((cx + xo, cy + rad * sa, cz + rad * ca)))
            rings.append(ring)
        span = segs if full else segs
        for s in range(span):
            r0 = rings[s]
            r1 = rings[(s + 1) % n_steps]
            for p in range(n_prof):
                p2 = (p + 1) % n_prof
                bm.faces.new((r0[p], r1[p], r1[p2], r0[p2]))
        if not full:
            bm.faces.new(list(reversed(rings[0])))
            bm.faces.new(rings[-1])
        self._finalize_sub(bm, mat, subsurf=0, smooth=smooth, edge_split_deg=edge_split_deg)

    def finish(self, collection: bpy.types.Collection) -> bpy.types.Object:
        """Merges all subdivided smooth parts cleanly into one multi-material Blender object with exact pivot."""
        bm_all = bmesh.new()
        mats: list[bpy.types.Material] = []
        mat_idx: dict[str, int] = {}

        for obj in self.sub_objs:
            m = obj.data.materials[0]
            if m.name not in mat_idx:
                mat_idx[m.name] = len(mats)
                mats.append(m)
            mi = mat_idx[m.name]

            tmp = bmesh.new()
            tmp.from_mesh(obj.data)
            vmap = {}
            for v in tmp.verts:
                vmap[v.index] = bm_all.verts.new(v.co)
            bm_all.verts.ensure_lookup_table()
            for f in tmp.faces:
                try:
                    nf = bm_all.faces.new([vmap[v.index] for v in f.verts])
                    nf.material_index = mi
                    nf.smooth = f.smooth
                except ValueError:
                    pass
            tmp.free()

            mesh_old = obj.data
            bpy.data.objects.remove(obj, do_unlink=True)
            if mesh_old.users == 0:
                bpy.data.meshes.remove(mesh_old)

        bmesh.ops.triangulate(bm_all, faces=bm_all.faces)
        final_mesh = bpy.data.meshes.new(self.name)
        bm_all.to_mesh(final_mesh)
        bm_all.free()
        for m in mats:
            final_mesh.materials.append(m)
        final_obj = bpy.data.objects.new(self.name, final_mesh)
        final_obj.location = self.pivot
        collection.objects.link(final_obj)
        return final_obj


def oval_ring(y: float, z_bot: float, z_top: float, half_w: float, crown_w: float = 0.72, n: int = 12):
    """Generates a smooth automotive cross-section ring at longitudinal station `y`."""
    zc = 0.5 * (z_bot + z_top)
    rz = 0.5 * (z_top - z_bot)
    pts = []
    for k in range(n):
        a = (2.0 * math.pi * k) / n
        sa = math.sin(a)  # -1 bottom .. +1 top
        ca = math.cos(a)  # -1 left .. +1 right
        # Subtle sportbike tumblehome (sleeker top crown, sculpted widest waist near mid-height)
        w_mod = half_w * (crown_w + (1.0 - crown_w) * (1.0 - max(0.0, sa) ** 1.6))
        if sa < -0.3:
            w_mod *= 0.88
        pts.append((ca * w_mod, y, zc + sa * rz))
    return pts


def build_superbike():
    clear_scene()
    col = bpy.context.scene.collection

    # Exact material names expected by HqAssets.ts cloneHqSuperbike()!
    mat_primary = make_mat("bike_primary", 0xF4F2EE, metallic=0.36, roughness=0.20, coat=0.90)
    mat_accent = make_mat("bike_accent", 0xF05E2A, metallic=0.30, roughness=0.24, coat=0.75)
    mat_chrome = make_mat("bike_chrome", 0xDCE5F2, metallic=0.92, roughness=0.16)
    mat_gold = make_mat("bike_gold", 0xF0BC38, metallic=0.88, roughness=0.20)
    mat_carbon = make_mat("bike_carbon", 0x242A38, metallic=0.20, roughness=0.44)
    mat_seat = make_mat("bike_seat", 0x1A1E29, metallic=0.04, roughness=0.74)
    mat_tire = make_mat("bike_tire", 0x242935, metallic=0.0, roughness=0.82)
    mat_screen = make_mat("bike_windscreen", 0x204A76, metallic=0.22, roughness=0.06, coat=1.0)
    mat_head = make_mat("bike_headlight", 0xFFFCE6, roughness=0.08, emission_hex=0xFFF4C8, emission_strength=2.6)
    mat_drl = make_mat("bike_drl", 0xE6F8FF, roughness=0.08, emission_hex=0xBCEEFF, emission_strength=2.5)
    mat_dash = make_mat("bike_dash", 0x42F4E6, roughness=0.10, emission_hex=0x2AE8DC, emission_strength=2.2)
    mat_tail = make_mat("bike_taillight", 0xFF1836, roughness=0.12, emission_hex=0xFF1A3A, emission_strength=2.4)
    mat_plate = make_mat("bike_plate", 0xF2F4F8, roughness=0.30, coat=0.35)
    mat_heat_blue = make_mat("bike_exhaust_tip", 0x6F94D4, metallic=0.92, roughness=0.16, coat=0.55)

    WHEEL_R = 0.34
    FRONT_Y = 0.74
    REAR_Y = -0.74
    STEER_PIVOT = (0.0, 0.50, 0.80)

    # -------------------------------------------------------------------------
    # 1. `body` — Continuous Catmull-Clark SUBSURF Sculpted Ducati Superbike Bodywork
    # -------------------------------------------------------------------------
    body = SubsurfPart("body", pivot=(0.0, 0.0, 0.0))

    # A. CONTINUOUS SCULPTED AERODYNAMIC NOSE + SIDE COWL + BELLY PAN SHELL (SUBSURF Lv2!)
    # Flows smoothly from sharp aero snout (y=+0.96) wrapping back around chassis to mid-body (y=-0.12)!
    nose_stations = [
        oval_ring(0.95, 0.72, 0.82, 0.08, crown_w=0.65),   # sharp nose tip
        oval_ring(0.88, 0.67, 0.89, 0.17, crown_w=0.68),   # headlight brow
        oval_ring(0.75, 0.60, 0.96, 0.23, crown_w=0.74),   # windscreen collar
        oval_ring(0.58, 0.44, 0.94, 0.27, crown_w=0.78),   # broad fairing shoulders
        oval_ring(0.36, 0.24, 0.88, 0.27, crown_w=0.82),   # deep aero side fairing
        oval_ring(0.14, 0.21, 0.82, 0.25, crown_w=0.84),   # engine shroud waist
        oval_ring(-0.08, 0.24, 0.74, 0.20, crown_w=0.86),  # tapers smoothly into chassis
    ]
    body.loft_section(nose_stations, mat_primary, subsurf=2)

    # B. SCULPTED AERODYNAMIC ACCENT FAIRING BLADES + MOTOGP WINGLETS (SUBSURF Lv2!)
    for sx in (-1.0, 1.0):
        # Sweeping sculpted fairing speed blade hugging the side cowl seamlessly
        blade_st = []
        for y, zb, zt, x_in, x_out in (
            (0.80, 0.72, 0.78, 0.14, 0.21),
            (0.62, 0.65, 0.73, 0.21, 0.29),
            (0.38, 0.56, 0.66, 0.22, 0.30),
            (0.12, 0.51, 0.58, 0.20, 0.26),
        ):
            blade_st.append([
                (sx * x_in, y, zb),
                (sx * x_out, y, zb + 0.015),
                (sx * x_out, y, zt - 0.015),
                (sx * x_in, y, zt),
            ])
        body.loft_section(blade_st, mat_accent, subsurf=2)

        # Recessed carbon side air-extractor scoop under blade (sleek & flush!)
        scoop_st = []
        for y, zb, zt, x_in, x_out in (
            (0.50, 0.45, 0.57, 0.21, 0.272),
            (0.28, 0.44, 0.56, 0.22, 0.275),
            (0.06, 0.43, 0.53, 0.19, 0.245),
        ):
            scoop_st.append([
                (sx * x_in, y, zb),
                (sx * x_out, y, zb + 0.012),
                (sx * x_out, y, zt - 0.012),
                (sx * x_in, y, zt),
            ])
        body.loft_section(scoop_st, mat_carbon, subsurf=2)

        # Swept MotoGP aerodynamic downforce front winglets (sleek clean blade, zero pinch!)
        wing_st = []
        for t in (0.0, 0.35, 0.72, 1.0):
            wx = sx * (0.22 + t * 0.145)
            wy = 0.66 - t * 0.10
            wz = 0.70 + t * 0.032
            chord = 0.15 * (1.0 - 0.22 * t)
            th = 0.016 * (1.0 - 0.25 * t)
            wing_st.append([
                (wx, wy + chord * 0.5, wz + th * 0.35),
                (wx, wy, wz + th),
                (wx, wy - chord * 0.5, wz - th * 0.25),
                (wx, wy, wz - th * 0.65),
            ])
        body.loft_section(wing_st, mat_accent, subsurf=1)

    # C. CONTINUOUS SCULPTED KNEE-INDENTED TEARDROP FUEL TANK (SUBSURF Lv2!)
    tank_stations = [
        oval_ring(0.50, 0.76, 0.94, 0.16, crown_w=0.68),   # front airbox neck
        oval_ring(0.36, 0.74, 1.02, 0.24, crown_w=0.70),   # muscular tank shoulders
        oval_ring(0.18, 0.71, 1.04, 0.25, crown_w=0.66),   # sculpted high crown
        oval_ring(0.02, 0.69, 0.96, 0.19, crown_w=0.72),   # inward knee grip waist!
        oval_ring(-0.14, 0.68, 0.80, 0.15, crown_w=0.78),  # flows directly into saddle!
    ]
    body.loft_section(tank_stations, mat_primary, subsurf=2)

    # Tank center accent crest + machined aluminum filler cap
    crest_st = [
        oval_ring(0.46, 0.92, 0.965, 0.055, crown_w=0.75, n=8),
        oval_ring(0.24, 1.00, 1.055, 0.068, crown_w=0.75, n=8),
        oval_ring(0.02, 0.94, 0.985, 0.052, crown_w=0.75, n=8),
    ]
    body.loft_section(crest_st, mat_accent, subsurf=2)
    body.cyl((0.0, 0.24, 1.042), 0.048, 0.045, 0.028, mat_chrome, axis="Z", segs=20)
    body.cyl((0.0, 0.24, 1.054), 0.032, 0.032, 0.012, mat_carbon, axis="Z", segs=16)

    # D. CONTINUOUS STEPPED RACER SADDLE (SUBSURF Lv2!)
    seat_stations = [
        oval_ring(-0.04, 0.70, 0.80, 0.145, crown_w=0.78, n=10),
        oval_ring(-0.22, 0.68, 0.79, 0.185, crown_w=0.82, n=10),
        oval_ring(-0.40, 0.71, 0.83, 0.175, crown_w=0.80, n=10),
        oval_ring(-0.56, 0.79, 0.89, 0.135, crown_w=0.76, n=10),
    ]
    body.loft_section(seat_stations, mat_seat, subsurf=2)

    # E. CONTINUOUS UPSWEPT DUCATI PANIGALE TAIL COWL (SWEEPS CLEANLY UP & BACK! ZERO GAP!)
    tail_stations = [
        oval_ring(-0.34, 0.62, 0.78, 0.18, crown_w=0.80),   # seamlessly joins chassis & seat!
        oval_ring(-0.52, 0.67, 0.86, 0.19, crown_w=0.76),   # sculpted pillion hip
        oval_ring(-0.72, 0.75, 0.93, 0.175, crown_w=0.70),  # sleek rising tail spine
        oval_ring(-0.90, 0.83, 0.96, 0.135, crown_w=0.66),  # razor-sharp Panigale tail
        oval_ring(-1.04, 0.87, 0.95, 0.090, crown_w=0.65),  # crisp aerodynamic tail edge
    ]
    body.loft_section(tail_stations, mat_primary, subsurf=2)

    # Flush sculpted racing accent stripes hugging the upswept tail flanks
    for sx in (-1.0, 1.0):
        t_acc = []
        for y, zb, zt, xi, xo in (
            (-0.46, 0.74, 0.80, 0.155, 0.198),
            (-0.68, 0.81, 0.87, 0.145, 0.185),
            (-0.88, 0.87, 0.92, 0.110, 0.145),
        ):
            t_acc.append([
                (sx * xi, y, zb), (sx * xo, y, zb + 0.008),
                (sx * xo, y, zt - 0.008), (sx * xi, y, zt),
            ])
        body.loft_section(t_acc, mat_accent, subsurf=2)

    # Recessed carbon taillight bezel & bold glowing twin angled Ducati crimson LED blades EMBEDDED cleanly inside tail tip!
    body.box((0.0, -1.01, 0.91), (0.21, 0.085, 0.074), mat_carbon, rot=(-0.20, 0, 0), bevel=0.015, subsurf=1)
    for sx in (-1.0, 1.0):
        body.box(
            (sx * 0.064, -1.046, 0.912), (0.095, 0.036, 0.040), mat_tail,
            rot=(-0.18, sx * 0.14, sx * -0.20), bevel=0.008, subsurf=1
        )
    # Sleek tail-tidy license plate bracket + mini racing plate + micro amber turn signals (crisp rear chase-cam detail!)
    body.tube([(0.0, -0.92, 0.85), (0.0, -1.00, 0.77)], [0.016, 0.014], mat_carbon, segs=10)
    body.box((0.0, -1.015, 0.755), (0.148, 0.016, 0.092), mat_carbon, rot=(-0.38, 0, 0), bevel=0.005)
    body.box((0.0, -1.023, 0.754), (0.128, 0.008, 0.072), mat_plate, rot=(-0.38, 0, 0), bevel=0.003)
    for sx in (-1.0, 1.0):
        body.box((sx * 0.096, -1.005, 0.785), (0.042, 0.018, 0.018), mat_gold, rot=(-0.25, 0, sx * -0.15), bevel=0.005)

    # F. SLEEK CURVED BUBBLE WINDSCREEN (HIGH-POLY SUBSURF Lv2 — NESTLED SEAMLESSLY INTO NOSE!)
    bm_ws = bmesh.new()
    nu, nv = 11, 7
    fg, bg = [], []
    for iv in range(nv):
        t = iv / (nv - 1)
        half_w = 0.215 * (1.0 - 0.36 * (t ** 1.35))
        yb = 0.80 - t * 0.29
        zb = 0.91 + t * 0.26
        fr, br = [], []
        for iu in range(nu):
            s = (iu / (nu - 1)) * 2.0 - 1.0
            x = s * half_w
            ay = -0.088 * (s * s) * (1.0 - 0.22 * t)
            az = -0.038 * (s * s)
            po = Vector((x, yb + ay, zb + az))
            pi = po + Vector((0.0, -0.015, -0.010))
            fr.append(bm_ws.verts.new(po))
            br.append(bm_ws.verts.new(pi))
        fg.append(fr)
        bg.append(br)
    for iv in range(nv - 1):
        for iu in range(nu - 1):
            bm_ws.faces.new((fg[iv][iu], fg[iv][iu + 1], fg[iv + 1][iu + 1], fg[iv + 1][iu]))
            bm_ws.faces.new((bg[iv][iu], bg[iv + 1][iu], bg[iv + 1][iu + 1], bg[iv][iu + 1]))
    for iu in range(nu - 1):
        bm_ws.faces.new((fg[0][iu], bg[0][iu], bg[0][iu + 1], fg[0][iu + 1]))
        bm_ws.faces.new((fg[-1][iu], fg[-1][iu + 1], bg[-1][iu + 1], bg[-1][iu]))
    for iv in range(nv - 1):
        bm_ws.faces.new((fg[iv][0], fg[iv + 1][0], bg[iv + 1][0], bg[iv][0]))
        bm_ws.faces.new((fg[iv][-1], bg[iv][-1], bg[iv + 1][-1], fg[iv + 1][-1]))
    body._finalize_sub(bm_ws, mat_screen, subsurf=2, smooth=True)

    # Fierce recessed twin angled LED projector headlights + razor DRL eyebrow blades + ram-air scoop + sleek aero mirrors!
    body.box((0.0, 0.94, 0.76), (0.12, 0.08, 0.055), mat_carbon, rot=(-0.15, 0, 0), bevel=0.012, subsurf=1)
    for sx in (-1.0, 1.0):
        # Dark sculpted projector housing bezel
        body.box(
            (sx * 0.115, 0.892, 0.812), (0.140, 0.055, 0.068), mat_carbon,
            rot=(-0.16, sx * -0.18, sx * -0.26), bevel=0.014, subsurf=1
        )
        # Luminous LED projector lens
        body.box(
            (sx * 0.116, 0.908, 0.810), (0.114, 0.042, 0.046), mat_head,
            rot=(-0.16, sx * -0.18, sx * -0.26), bevel=0.012, subsurf=1
        )
        # Crisp glowing cyan-white LED eyebrow DRL strip sweeping back along the fairing brow
        body.tube(
            [
                (sx * 0.065, 0.935, 0.836),
                (sx * 0.142, 0.902, 0.848),
                (sx * 0.205, 0.825, 0.865),
            ],
            [0.010, 0.011, 0.007], mat_drl, segs=10
        )
        # Sleek curved aerodynamic mirror stalks & sculpted housings
        body.tube(
            [(sx * 0.18, 0.69, 0.94), (sx * 0.25, 0.70, 1.01), (sx * 0.31, 0.70, 1.06)],
            [0.013, 0.012, 0.010], mat_carbon, segs=12
        )
        body.box(
            (sx * 0.35, 0.70, 1.075), (0.125, 0.058, 0.048), mat_carbon,
            rot=(0.0, 0.0, sx * -0.22), bevel=0.016, subsurf=1
        )

    # G. INNER CHASSIS, EXPOSED V-TWIN ENGINE, TUBULAR TRELLIS FRAME, SWINGARM & 3D HELICAL COIL SHOCK!
    body.box((0.0, -0.06, 0.50), (0.34, 0.96, 0.34), mat_carbon, bevel=0.04, subsurf=1)
    body.box((0.0, 0.08, 0.44), (0.42, 0.40, 0.24), mat_chrome, bevel=0.03, subsurf=1)
    body.cyl((0.0, 0.02, 0.41), 0.122, 0.122, 0.47, mat_chrome, axis="X", segs=28)
    body.cyl((0.0, 0.02, 0.41), 0.086, 0.086, 0.495, mat_carbon, axis="X", segs=24)
    body.cyl((0.0, 0.02, 0.41), 0.046, 0.046, 0.51, mat_gold, axis="X", segs=18)

    # Sculpted lower carbon spoiler keel under engine
    body.loft_section([
        oval_ring(0.46, 0.20, 0.28, 0.12, n=8),
        oval_ring(0.18, 0.18, 0.27, 0.18, n=8),
        oval_ring(-0.14, 0.20, 0.28, 0.15, n=8),
    ], mat_carbon, subsurf=2)

    # Ducati red tubular steel trellis frame rails (peeking cleanly from frame waist, NOT piercing nose cowl!)
    for sx in (-1.0, 1.0):
        body.tube(
            [(sx * 0.16, 0.14, 0.74), (sx * 0.18, -0.02, 0.66), (sx * 0.17, -0.22, 0.54)],
            [0.018, 0.019, 0.018], mat_accent, segs=12
        )
        body.tube(
            [(sx * 0.15, 0.10, 0.62), (sx * 0.18, -0.04, 0.65), (sx * 0.16, -0.22, 0.64)],
            [0.016, 0.016, 0.016], mat_accent, segs=12
        )
        # Sculpted aluminum swingarm reaching cleanly to rear axle (y = -0.74, z = 0.34)
        body.tube(
            [(sx * 0.16, -0.14, 0.44), (sx * 0.18, -0.44, 0.40), (sx * 0.16, REAR_Y, WHEEL_R)],
            [0.052, 0.046, 0.038], mat_chrome, segs=16, edge_split_deg=55.0
        )
        # Rearset footpeg & machined carbon heel guard
        body.cyl((sx * 0.26, -0.24, 0.36), 0.020, 0.020, 0.14, mat_chrome, axis="X", segs=14)
        body.box((sx * 0.20, -0.20, 0.42), (0.028, 0.15, 0.075), mat_carbon, rot=(-0.22, 0, 0), bevel=0.008)

    # Real 3D helical coil rear monoshock spring!
    coil_pts = []
    coil_rads = []
    p_s0 = Vector((0.0, -0.18, 0.64))
    p_s1 = Vector((0.0, -0.38, 0.46))
    s_dir = (p_s1 - p_s0).normalized()
    s_u = Vector((1.0, 0.0, 0.0))
    s_v = s_dir.cross(s_u).normalized()
    for i in range(42):
        t = i / 41.0
        ang = t * 5.5 * 2.0 * math.pi
        c = p_s0.lerp(p_s1, t) + (s_u * math.cos(ang) + s_v * math.sin(ang)) * 0.042
        coil_pts.append(tuple(c))
        coil_rads.append(0.011)
    body.tube(coil_pts, coil_rads, mat_accent, segs=8)
    body.tube([tuple(p_s0), tuple(p_s1)], [0.024, 0.024], mat_gold, segs=12)

    # Curved tire-hugging rear carbon hugger mudguard (lathed arc concentric with rear tire!)
    hugger_prof = [
        (0.365, -0.115), (0.378, -0.105), (0.382, 0.0), (0.378, 0.105),
        (0.365, 0.115), (0.355, 0.100), (0.360, 0.0), (0.355, -0.100),
    ]
    body.lathe_x((0.0, REAR_Y, WHEEL_R), hugger_prof, mat_carbon, segs=16, arc_start_deg=-10, arc_end_deg=62)

    # Rear Brembo radial brake caliper on right swingarm + sleek carbon drive-chain guard on left swingarm!
    body.box((0.125, REAR_Y + 0.115, WHEEL_R + 0.088), (0.056, 0.105, 0.088), mat_accent, rot=(-0.45, 0, 0), bevel=0.015, subsurf=1)
    body.box((-0.175, -0.46, 0.435), (0.036, 0.44, 0.042), mat_carbon, rot=(-0.08, 0, 0), bevel=0.010, subsurf=1)

    # H. CONTINUOUS SWEEPING DUAL UPSWEPT TITANIUM EXHAUSTS WITH HEAT-BLUED COLLARS & HOLLOW SLASH-CUT TIPS!
    # Smoothly sweeps UPWARD from lower headers to y=-1.04, z=0.47 (aligned with nitro flames!)
    for sx in (-1.0, 1.0):
        body.hollow_exhaust(
            points=[
                (sx * 0.16, 0.20, 0.30),
                (sx * 0.21, -0.08, 0.28),
                (sx * 0.23, -0.34, 0.30),
                (sx * 0.24, -0.54, 0.34),
                (sx * 0.25, -0.78, 0.405),
                (sx * 0.255, -0.96, 0.452),
                (sx * 0.258, -1.045, 0.476),
            ],
            radii=[0.032, 0.034, 0.038, 0.044, 0.056, 0.062, 0.058],
            mat_body=mat_chrome,
            mat_tip=mat_carbon,
            mat_bore=mat_seat,
            segs=22,
        )
        # Heat-blued titanium weld accent ring right ahead of carbon tip!
        body.tube(
            [(sx * 0.253, -0.915, 0.440), (sx * 0.255, -0.955, 0.451)],
            [0.063, 0.065], mat_heat_blue, segs=22, edge_split_deg=50.0
        )

    body.finish(col)

    # -------------------------------------------------------------------------
    # 2. `fork` — TRUE Steering-Head Pivot at STEER_PIVOT (Smooth USD Forks + Curved Fender + Clip-ons!)
    # -------------------------------------------------------------------------
    fork = SubsurfPart("fork", pivot=STEER_PIVOT)
    for sx in (-1.0, 1.0):
        # Smooth 24-segment gold inverted USD outer tube + chrome lower slider
        fork.tube(
            [(sx * 0.15, 0.47, 0.91), (sx * 0.15, 0.615, 0.60)],
            [0.043, 0.041], mat_gold, segs=24, edge_split_deg=55.0
        )
        fork.tube(
            [(sx * 0.15, 0.615, 0.60), (sx * 0.15, FRONT_Y, WHEEL_R)],
            [0.033, 0.032], mat_chrome, segs=24, edge_split_deg=55.0
        )
        # Sculpted Brembo radial brake caliper gripping front rotor
        fork.box((sx * 0.125, FRONT_Y - 0.125, WHEEL_R + 0.055), (0.056, 0.11, 0.095), mat_accent, rot=(0.35, 0, 0), bevel=0.016, subsurf=1)

    # CNC-machined triple clamps + luminous TFT cockpit display (shines through translucent windscreen!)
    fork.box((0.0, 0.48, 0.90), (0.36, 0.11, 0.048), mat_carbon, bevel=0.015, subsurf=1)
    fork.box((0.0, 0.56, 0.72), (0.34, 0.11, 0.048), mat_carbon, bevel=0.015, subsurf=1)
    fork.box((0.0, 0.555, 0.96), (0.182, 0.065, 0.098), mat_carbon, rot=(-0.45, 0, 0), bevel=0.014, subsurf=1)
    fork.box((0.0, 0.536, 0.967), (0.144, 0.018, 0.068), mat_dash, rot=(-0.45, 0, 0), bevel=0.005)
    # Anodized gold steering stem cap nut
    fork.cyl((0.0, 0.48, 0.930), 0.024, 0.022, 0.018, mat_gold, axis="Z", segs=16)

    # Silky curved aero front fender concentric with front tire (R = 0.365 arc!)
    fender_prof = [
        (0.362, -0.112), (0.376, -0.102), (0.382, 0.0), (0.376, 0.102),
        (0.362, 0.112), (0.354, 0.098), (0.360, 0.0), (0.354, -0.098),
    ]
    fork.lathe_x((0.0, FRONT_Y, WHEEL_R), fender_prof, mat_primary, segs=20, arc_start_deg=-32, arc_end_deg=44)

    # Smooth swept clip-on handlebars + ergonomic grips + gold bar-ends + sculpted levers!
    for sx in (-1.0, 1.0):
        fork.tube(
            [(sx * 0.15, 0.48, 0.91), (sx * 0.29, 0.44, 0.93), (sx * 0.42, 0.39, 0.91)],
            [0.023, 0.022, 0.021], mat_chrome, segs=16
        )
        fork.tube(
            [(sx * 0.28, 0.445, 0.928), (sx * 0.415, 0.393, 0.911)],
            [0.031, 0.031], mat_seat, segs=18, edge_split_deg=55.0
        )
        fork.cyl((sx * 0.432, 0.386, 0.909), 0.031, 0.022, 0.038, mat_gold, axis="X", segs=16)
        fork.tube(
            [(sx * 0.27, 0.47, 0.92), (sx * 0.35, 0.485, 0.912), (sx * 0.41, 0.465, 0.905)],
            [0.011, 0.009, 0.012], mat_chrome, segs=10
        )

    fork.finish(col)

    # -------------------------------------------------------------------------
    # 3 & 4. `wheel-front` & `wheel-back` — Silky 40-Seg Tires + Open 5-Spoke Y-Alloy + Hollow Brake Rotors!
    # -------------------------------------------------------------------------
    def build_wheel(name: str, axle_y: float, tire_half_w: float):
        w = SubsurfPart(name, pivot=(0.0, axle_y, WHEEL_R))
        # Ultra-smooth 12-point curved racing slick tire profile revolved 40 times around X!
        tire_prof = []
        for k in range(12):
            th = (2.0 * math.pi * k) / 12.0
            # Outer crown at r=0.340, bead seat at r=0.212
            rc = 0.276 + 0.064 * math.cos(th)
            xc = tire_half_w * math.sin(th)
            if math.cos(th) < -0.25:
                xc *= 0.84
            tire_prof.append((rc, xc))
        w.lathe_x((0.0, axle_y, WHEEL_R), tire_prof, mat_tire, segs=40)

        # Racing orange rim pinstripe lip on BOTH sides
        for sx in (-1.0, 1.0):
            stripe = [
                (0.208, sx * tire_half_w * 0.72),
                (0.224, sx * tire_half_w * 0.74),
                (0.224, sx * tire_half_w * 0.87),
                (0.208, sx * tire_half_w * 0.85),
            ]
            w.lathe_x((0.0, axle_y, WHEEL_R), stripe, mat_accent, segs=40)

        # Forged metallic alloy rim barrel
        rim_prof = [
            (0.188, -tire_half_w * 0.76),
            (0.214, -tire_half_w * 0.78),
            (0.214, tire_half_w * 0.78),
            (0.188, tire_half_w * 0.76),
        ]
        w.lathe_x((0.0, axle_y, WHEEL_R), rim_prof, mat_chrome, segs=40, edge_split_deg=50.0)

        # Sculpted center hub + anodized gold axle nut
        w.cyl((0.0, axle_y, WHEEL_R), 0.064, 0.064, tire_half_w * 1.65, mat_carbon, axis="X", segs=24)
        w.cyl((0.0, axle_y, WHEEL_R), 0.036, 0.036, tire_half_w * 2.02, mat_gold, axis="X", segs=18)

        # TRUE HOLLOW FLOATING BRAKE ROTOR RINGS + 8 Gold Floating Bobbins (iconic Brembo superbike detail!)
        for sx in (-1.0, 1.0):
            xo = sx * (tire_half_w * 0.86)
            rotor_ring = [
                (0.118, xo - 0.008), (0.166, xo - 0.008),
                (0.166, xo + 0.008), (0.118, xo + 0.008),
            ]
            w.lathe_x((0.0, axle_y, WHEEL_R), rotor_ring, mat_chrome, segs=32, edge_split_deg=45.0)
            # Anodized gold inner rotor carrier ring
            carrier_ring = [
                (0.088, xo - 0.009), (0.120, xo - 0.009),
                (0.120, xo + 0.009), (0.088, xo + 0.009),
            ]
            w.lathe_x((0.0, axle_y, WHEEL_R), carrier_ring, mat_gold, segs=24, edge_split_deg=45.0)
            for bi in range(8):
                ba = (2.0 * math.pi * bi) / 8.0
                w.cyl(
                    (xo, axle_y + math.sin(ba) * 0.119, WHEEL_R + math.cos(ba) * 0.119),
                    0.009, 0.009, 0.022, mat_gold, axis="X", segs=10
                )

        # Anodized gold rear drive sprocket on left side of rear wheel!
        if name == "wheel-back":
            sp_x = -tire_half_w * 0.96
            sp_ring = [
                (0.072, sp_x - 0.008), (0.132, sp_x - 0.008),
                (0.132, sp_x + 0.008), (0.072, sp_x + 0.008),
            ]
            w.lathe_x((0.0, axle_y, WHEEL_R), sp_ring, mat_gold, segs=28, edge_split_deg=42.0)

        # 5 Sculpted Forged Split Y-Spokes (open wheel silhouette looks awesome spinning!)
        for i in range(5):
            base_ang = (2.0 * math.pi * i) / 5.0
            for sp_off in (-0.14, 0.14):
                p0 = (0.0, axle_y + math.sin(base_ang) * 0.055, WHEEL_R + math.cos(base_ang) * 0.055)
                p1 = (0.0, axle_y + math.sin(base_ang + sp_off * 0.5) * 0.125, WHEEL_R + math.cos(base_ang + sp_off * 0.5) * 0.125)
                p2 = (0.0, axle_y + math.sin(base_ang + sp_off) * 0.196, WHEEL_R + math.cos(base_ang + sp_off) * 0.196)
                w.tube([p0, p1, p2], [0.020, 0.017, 0.015], mat_chrome, segs=10)

        w.finish(col)

    build_wheel("wheel-front", FRONT_Y, 0.105)
    build_wheel("wheel-back", REAR_Y, 0.132)

    return export_glb("superbike.glb", export_skins=False)


# =============================================================================
# PART 1B: CHINESE DELIVERY E-SCOOTERS — MEITUAN (美团) & ELE.ME (饿了么)
# Authentic step-through Chinese delivery electric scooters ("外卖神车") sculpted with
# Catmull-Clark SUBSURF Lv2, front basket/visor, handlebar order smartphone mount,
# plush scooter bench saddle, dual rear shocks, 3D branded thermal delivery box
# (Meituan Yellow + Kangaroo Ears / Ele.me Blue + Iconic White 'e' Emblem), and
# TRUE `fork`, `wheel-front`, `wheel-back` pivots matching superbike.glb!
# =============================================================================
def build_delivery_scooter(brand: str):
    assert brand in ("meituan", "eleme")
    is_mt = brand == "meituan"
    clear_scene()
    col = bpy.context.scene.collection

    # Brand-authentic high-gloss Chinese delivery palettes!
    if is_mt:
        c_primary = 0xFFC300    # Iconic Meituan Canary Yellow!
        c_accent = 0x1D212A     # Bold Meituan Jet Black trim
        c_logo = 0x181B22       # Black kangaroo-ear & logo badge
        c_screen = 0xFFE252     # Glowing yellow Meituan order map screen
        out_name = "delivery_meituan.glb"
    else:
        c_primary = 0x0085FF    # Iconic Ele.me Electric Cobalt Blue!
        c_accent = 0xF8FAFC     # Crisp Ele.me Pure White contrast
        c_logo = 0xFFFFFF       # Pure white smiling 'e' emblem
        c_screen = 0x62C8FF     # Glowing cyan-blue Ele.me order map screen
        out_name = "delivery_eleme.glb"

    mat_primary = make_mat("bike_primary", c_primary, metallic=0.14, roughness=0.24, coat=0.88)
    mat_accent = make_mat("bike_accent", c_accent, metallic=0.12, roughness=0.30, coat=0.60)
    mat_logo = make_mat("delivery_logo", c_logo, metallic=0.05, roughness=0.34, coat=0.50)
    mat_white = make_mat("delivery_white", 0xF8FAFC, metallic=0.06, roughness=0.28, coat=0.55)
    mat_reflect = make_mat("delivery_reflect", 0xDCE6F4, metallic=0.72, roughness=0.18, emission_hex=0xDCE8FF, emission_strength=0.45)
    mat_chrome = make_mat("bike_chrome", 0xDCE5F2, metallic=0.90, roughness=0.18)
    mat_carbon = make_mat("bike_carbon", 0x242A38, metallic=0.12, roughness=0.52)
    mat_seat = make_mat("bike_seat", 0x1A1E29, metallic=0.04, roughness=0.76)
    mat_tire = make_mat("bike_tire", 0x242935, metallic=0.0, roughness=0.84)
    mat_glass = make_mat("bike_windscreen", 0xC6E4F8 if is_mt else 0x1E467A, metallic=0.15, roughness=0.06, coat=1.0)
    mat_head = make_mat("bike_headlight", 0xFFFDF0, roughness=0.08, emission_hex=0xFFF6D6, emission_strength=2.6)
    mat_drl = make_mat("delivery_drl", 0xFFAE18 if is_mt else 0x52D6FF, roughness=0.12, emission_hex=0xFFAE18 if is_mt else 0x48D2FF, emission_strength=2.3)
    mat_tail = make_mat("bike_taillight", 0xFF1836, roughness=0.12, emission_hex=0xFF1C3A, emission_strength=2.3)
    mat_phone_scr = make_mat("delivery_phone_scr", c_screen, roughness=0.10, emission_hex=c_screen, emission_strength=1.9)
    mat_bag = make_mat("delivery_bag", 0xE5C18A, roughness=0.70)
    mat_cup = make_mat("delivery_cup", 0x22A86E if is_mt else 0xF8FAFC, roughness=0.35, coat=0.3)

    WHEEL_R = 0.285
    FRONT_Y = 0.68
    REAR_Y = -0.66
    STEER_PIVOT = (0.0, 0.50, 0.84)

    # -------------------------------------------------------------------------
    # 1. `body` — Step-Through Delivery E-Scooter Shell, Battery Deck, Saddle, Rack & Thermal Box!
    # -------------------------------------------------------------------------
    body = SubsurfPart("body", pivot=(0.0, 0.0, 0.0))

    # A. UNDERFLOOR LITHIUM BATTERY DECK & FLAT STEP-THROUGH FOOTBOARD (true scooter geometry!)
    deck_st = [
        oval_ring(0.56, 0.17, 0.27, 0.18, crown_w=0.88, n=10),
        oval_ring(0.34, 0.16, 0.27, 0.23, crown_w=0.92, n=10),
        oval_ring(0.06, 0.16, 0.27, 0.23, crown_w=0.92, n=10),
        oval_ring(-0.14, 0.19, 0.34, 0.22, crown_w=0.88, n=10),
    ]
    body.loft_section(deck_st, mat_carbon, subsurf=2)
    # Anti-slip textured footboard mat + side brand skirt trim
    body.box((0.0, 0.20, 0.272), (0.37, 0.52, 0.024), mat_seat, bevel=0.010, subsurf=1)
    for sx in (-1.0, 1.0):
        body.box((sx * 0.225, 0.20, 0.215), (0.04, 0.62, 0.072), mat_primary, bevel=0.016, subsurf=1)

    # B. CURVED UPRIGHT FRONT LEG SHIELD & HEADLIGHT APRON (SUBSURF Lv2!)
    apron_st = [
        oval_ring(0.46, 0.24, 0.42, 0.21, crown_w=0.82, n=12),
        oval_ring(0.56, 0.32, 0.64, 0.23, crown_w=0.80, n=12),
        oval_ring(0.66, 0.42, 0.86, 0.225, crown_w=0.76, n=12),
        oval_ring(0.73, 0.56, 0.96, 0.185, crown_w=0.74, n=12),
        oval_ring(0.76, 0.66, 0.93, 0.120, crown_w=0.72, n=12),
    ]
    body.loft_section(apron_st, mat_primary, subsurf=2)

    # Brand-distinct front face styling!
    if is_mt:
        # Meituan: sporty black front accent panel + big bright round retro-modern LED headlamp + amber signals + FRONT CARGO BASKET!
        body.box((0.0, 0.745, 0.78), (0.26, 0.08, 0.22), mat_accent, rot=(-0.15, 0, 0), bevel=0.025, subsurf=1)
        body.cyl((0.0, 0.785, 0.81), 0.092, 0.088, 0.045, mat_chrome, axis="Y", rot=(-0.12, 0, 0), segs=28)
        body.cyl((0.0, 0.802, 0.81), 0.076, 0.074, 0.024, mat_head, axis="Y", rot=(-0.12, 0, 0), segs=28)
        for sx in (-1.0, 1.0):
            body.box((sx * 0.155, 0.745, 0.79), (0.055, 0.036, 0.042), mat_drl, rot=(-0.12, 0, sx * -0.22), bevel=0.010, subsurf=1)
        # Heavy-duty front metal delivery basket + brown takeout paper bag inside!
        bk_c = Vector((0.0, 0.89, 0.69))
        body.box((0.0, 0.885, 0.59), (0.31, 0.22, 0.024), mat_carbon, bevel=0.008)
        for z_bar in (0.64, 0.72, 0.80):
            body.tube([(-0.16, 0.78, z_bar), (-0.17, 0.99, z_bar), (0.17, 0.99, z_bar), (0.16, 0.78, z_bar)], [0.010] * 4, mat_carbon, segs=8)
        for sx in (-0.165, -0.055, 0.055, 0.165):
            body.tube([(sx, 0.99, 0.59), (sx, 0.99, 0.80)], [0.009, 0.009], mat_carbon, segs=8)
        body.box((0.0, 0.89, 0.71), (0.18, 0.13, 0.21), mat_bag, rot=(0.04, 0.05, 0.12), bevel=0.018, subsurf=1)
        # Cute takeaway iced-coffee cup with domed white lid & straw peeking beside the takeout bag!
        body.cyl((-0.095, 0.885, 0.695), 0.032, 0.040, 0.115, mat_cup, axis="Z", segs=18)
        body.cyl((-0.095, 0.885, 0.758), 0.043, 0.038, 0.022, mat_white, axis="Z", segs=18)
        body.tube([(-0.095, 0.885, 0.760), (-0.082, 0.892, 0.822)], [0.0055, 0.0055], mat_primary, segs=8)
    else:
        # Ele.me: sleek white V-shield accent + wide horizontal cyan LED DRL lightbar + twin projector LED eyes!
        body.box((0.0, 0.748, 0.76), (0.24, 0.075, 0.30), mat_accent, rot=(-0.16, 0, 0), bevel=0.024, subsurf=1)
        body.box((0.0, 0.785, 0.845), (0.32, 0.032, 0.038), mat_drl, rot=(-0.14, 0, 0), bevel=0.010, subsurf=1)
        for sx in (-1.0, 1.0):
            body.box((sx * 0.095, 0.788, 0.76), (0.095, 0.036, 0.055), mat_head, rot=(-0.16, 0, sx * -0.18), bevel=0.012, subsurf=1)
            # Glowing cyan floorboard safety accent strips!
            body.box((sx * 0.245, 0.20, 0.215), (0.012, 0.44, 0.020), mat_drl, bevel=0.004)
        # Sleek white aerodynamic front utility rail
        body.tube([(-0.15, 0.74, 0.62), (-0.17, 0.84, 0.62), (0.17, 0.84, 0.62), (0.15, 0.74, 0.62)], [0.012] * 4, mat_chrome, segs=10)

    # C. SCULPTED REAR SCOOTER BODYWORK & SIDE PANELS (SUBSURF Lv2!)
    rear_st = [
        oval_ring(-0.04, 0.22, 0.66, 0.22, crown_w=0.84, n=12),
        oval_ring(-0.24, 0.28, 0.70, 0.245, crown_w=0.82, n=12),
        oval_ring(-0.48, 0.38, 0.72, 0.235, crown_w=0.80, n=12),
        oval_ring(-0.74, 0.48, 0.74, 0.200, crown_w=0.78, n=12),
        oval_ring(-0.90, 0.56, 0.73, 0.145, crown_w=0.76, n=12),
    ]
    body.loft_section(rear_st, mat_primary, subsurf=2)

    # Clean side brand stripe + rear LED taillight cluster + mini e-bike license plate & reflector!
    for sx in (-1.0, 1.0):
        body.box((sx * 0.235, -0.36, 0.56), (0.032, 0.46, 0.068), mat_accent, rot=(-0.14, 0, 0), bevel=0.012, subsurf=1)
    body.box((0.0, -0.905, 0.65), (0.26, 0.050, 0.076), mat_carbon, bevel=0.014, subsurf=1)
    body.box((0.0, -0.930, 0.65), (0.22, 0.028, 0.052), mat_tail, bevel=0.008, subsurf=1)
    # Stylized city e-scooter green/white rear plate & safety reflector
    body.box((0.0, -0.910, 0.545), (0.142, 0.016, 0.078), mat_white, rot=(-0.18, 0, 0), bevel=0.005)
    body.box((0.0, -0.918, 0.545), (0.118, 0.008, 0.056), mat_primary, rot=(-0.18, 0, 0), bevel=0.003)
    # Rear swingarm & dual chrome coil shocks!
    for sx in (-1.0, 1.0):
        body.tube([(sx * 0.14, -0.22, 0.30), (sx * 0.15, REAR_Y, WHEEL_R)], [0.040, 0.034], mat_carbon, segs=14)
        p0, p1 = Vector((sx * 0.17, -0.58, 0.56)), Vector((sx * 0.16, REAR_Y + 0.02, WHEEL_R + 0.02))
        body.tube([tuple(p0), tuple(p1)], [0.018, 0.018], mat_chrome, segs=12)
        c_pts = []
        s_dir = (p1 - p0).normalized()
        s_u = Vector((0.0, 1.0, 0.0))
        s_v = s_dir.cross(s_u).normalized()
        for i in range(28):
            t = i / 27.0
            a = t * 5.0 * 2.0 * math.pi
            c_pts.append(tuple(p0.lerp(p1, t) + (s_u * math.cos(a) + s_v * math.sin(a)) * 0.032))
        body.tube(c_pts, [0.008] * len(c_pts), mat_primary if not is_mt else mat_chrome, segs=8)

    # Rear tire-hugging mudguard
    rh_prof = [
        (0.308, -0.102), (0.320, -0.095), (0.325, 0.0), (0.320, 0.095),
        (0.308, 0.102), (0.300, 0.090), (0.305, 0.0), (0.300, -0.090),
    ]
    body.lathe_x((0.0, REAR_Y, WHEEL_R), rh_prof, mat_carbon, segs=18, arc_start_deg=-62, arc_end_deg=42)

    # D. PLUSH LONG SCOOTER BENCH SADDLE (sits right at y=-0.22, z=0.73 so riders straddle cleanly!)
    saddle_st = [
        oval_ring(0.06, 0.65, 0.77, 0.16, crown_w=0.84, n=10),
        oval_ring(-0.16, 0.66, 0.79, 0.21, crown_w=0.86, n=10),
        oval_ring(-0.40, 0.68, 0.80, 0.21, crown_w=0.86, n=10),
    ]
    body.loft_section(saddle_st, mat_seat, subsurf=2)

    # E. HEAVY-DUTY TUBULAR STEEL REAR CARGO RACK + ICONIC BRANDED THERMAL DELIVERY BOX!
    for sx in (-1.0, 1.0):
        body.tube([(sx * 0.18, -0.36, 0.72), (sx * 0.22, -0.50, 0.74), (sx * 0.22, -0.96, 0.74)], [0.016] * 3, mat_carbon, segs=10)
        body.tube([(sx * 0.18, -0.56, 0.56), (sx * 0.21, -0.84, 0.74)], [0.014, 0.014], mat_carbon, segs=10)
    body.box((0.0, -0.71, 0.745), (0.48, 0.48, 0.032), mat_carbon, bevel=0.008)

    # Insulated Thermal Delivery Box (`y = -0.71`, `z = 0.76 .. 1.24`, crisp rounded bevels!)
    bx_y = -0.71
    bx_z = 0.99
    # Main insulated box shell
    body.box((0.0, bx_y, bx_z), (0.46, 0.46, 0.44), mat_primary, bevel=0.036, subsurf=1)
    # Rugged dark base trim + overlapping top thermal lid + glowing night-reflective safety band!
    body.box((0.0, bx_y, 0.79), (0.475, 0.475, 0.055), mat_carbon, bevel=0.016, subsurf=1)
    body.box((0.0, bx_y, 1.205), (0.485, 0.485, 0.068), mat_primary if is_mt else mat_white, bevel=0.022, subsurf=1)
    body.box((0.0, bx_y, 1.168), (0.478, 0.478, 0.020), mat_accent, bevel=0.006)
    # High-visibility silver reflective night safety band wrapping back & sides!
    body.box((0.0, bx_y - 0.005, 0.855), (0.472, 0.472, 0.034), mat_reflect, bevel=0.006)
    # Front/side thermal latch straps, 4 protective rubber corner bumpers, rear chrome clasps & rack tie-down straps!
    for sx in (-1.0, 1.0):
        body.box((sx * 0.236, bx_y, 1.13), (0.024, 0.078, 0.110), mat_carbon, bevel=0.008)
        body.box((sx * 0.246, bx_y, 1.168), (0.012, 0.048, 0.036), mat_chrome, bevel=0.004)
        # Rear thermal lid clasp buckles (crisp chase-cam mechanical detail!)
        body.box((sx * 0.135, bx_y - 0.238, 1.155), (0.048, 0.022, 0.082), mat_carbon, bevel=0.006)
        body.box((sx * 0.135, bx_y - 0.248, 1.170), (0.032, 0.012, 0.034), mat_chrome, bevel=0.003)
        # Securing cargo-rack tie-down straps anchoring box to tubular steel rack
        body.tube(
            [(sx * 0.235, bx_y - 0.18, 0.745), (sx * 0.245, bx_y - 0.18, 0.94), (sx * 0.240, bx_y - 0.18, 1.165)],
            [0.012, 0.012, 0.011], mat_carbon, segs=8
        )
        # Protective corner bumper caps at all 4 vertical box edges
        for sy in (-1.0, 1.0):
            body.box((sx * 0.228, bx_y + sy * 0.228, bx_z), (0.032, 0.032, 0.34), mat_carbon, bevel=0.009)
    body.box((0.14, bx_y + 0.238, 0.94), (0.14, 0.042, 0.16), mat_carbon, bevel=0.012, subsurf=1)

    # ICONIC 3D BRAND EMBLEMS ON BACK & BOTH SIDES OF THERMAL BOX!
    if is_mt:
        # MEITUAN: Iconic black Kangaroo-Ear crown silhouette on lid + bold black Meituan kangaroo-face emblem on back & sides!
        for sx in (-1.0, 1.0):
            # Cute iconic Meituan black kangaroo ears on top of the yellow box!
            body.box(
                (sx * 0.125, bx_y + 0.06, 1.295), (0.085, 0.055, 0.145), mat_logo,
                rot=(-0.12, sx * -0.18, 0.0), bevel=0.024, subsurf=2, taper_z_pos=(0.55, 0.72)
            )
            body.box(
                (sx * 0.125, bx_y + 0.038, 1.290), (0.044, 0.022, 0.088), mat_primary,
                rot=(-0.12, sx * -0.18, 0.0), bevel=0.012, subsurf=1, taper_z_pos=(0.55, 0.72)
            )
        # Bold black graphic emblem on REAR face (visible from Chase Cam!) and both SIDE faces!
        for face_pos, face_rot in (
            ((0.0, bx_y - 0.234, 1.01), (0.0, 0.0, 0.0)),
            ((0.234, bx_y, 1.01), (0.0, 0.0, math.pi * 0.5)),
            ((-0.234, bx_y, 1.01), (0.0, 0.0, -math.pi * 0.5)),
        ):
            fm = Matrix.Translation(face_pos) @ Euler(face_rot, "XYZ").to_matrix().to_4x4()
            # Clean rounded black emblem badge + yellow kangaroo silhouette bars inside
            body.box(tuple(fm @ Vector((0.0, 0.0, 0.0))), (0.28, 0.016, 0.145), mat_logo, rot=face_rot, bevel=0.024, subsurf=1)
            body.box(tuple(fm @ Vector((-0.055, -0.010, 0.022))), (0.042, 0.012, 0.072), mat_primary, rot=face_rot, bevel=0.008)
            body.box(tuple(fm @ Vector((0.055, -0.010, 0.022))), (0.042, 0.012, 0.072), mat_primary, rot=face_rot, bevel=0.008)
            body.box(tuple(fm @ Vector((0.0, -0.010, -0.028))), (0.155, 0.012, 0.032), mat_primary, rot=face_rot, bevel=0.008)
    else:
        # ELE.ME: Crisp Pure-White Circular Medallion + Iconic Tilted Smiling 'e' Logo on REAR & BOTH SIDES!
        for face_pos, face_rot, ax in (
            ((0.0, bx_y - 0.234, 1.01), (0.0, 0.0, 0.0), "Y"),
            ((0.234, bx_y, 1.01), (0.0, 0.0, math.pi * 0.5), "X"),
            ((-0.234, bx_y, 1.01), (0.0, 0.0, -math.pi * 0.5), "X"),
        ):
            fm = Matrix.Translation(face_pos) @ Euler(face_rot, "XYZ").to_matrix().to_4x4()
            # Pure white circular ring badge
            body.cyl(face_pos, 0.132, 0.132, 0.018, mat_logo, axis=ax, segs=28)
            body.cyl(tuple(fm @ Vector((0.0, -0.006, 0.0))), 0.105, 0.105, 0.018, mat_primary, axis=ax, segs=28)
            # Iconic sculpted white smiling 'e' curve inside circle!
            e_pts = []
            for k in range(14):
                t = k / 13.0
                ang = math.radians(-18 + t * 295)
                ex = math.cos(ang) * 0.068
                ez = math.sin(ang) * 0.068
                e_pts.append(tuple(fm @ Vector((ex, -0.014, ez))))
            body.tube(e_pts, [0.014] * len(e_pts), mat_logo, segs=10)
            # Signature tilted crossbar of 'e'
            body.tube(
                [tuple(fm @ Vector((-0.064, -0.014, -0.010))), tuple(fm @ Vector((0.066, -0.014, 0.016)))],
                [0.014, 0.014], mat_logo, segs=10
            )
        # Cute Ele.me pure-white winged speed-crest accent on top of thermal lid!
        for sx in (-1.0, 1.0):
            body.box(
                (sx * 0.115, bx_y + 0.02, 1.265), (0.11, 0.038, 0.072), mat_white,
                rot=(0.0, sx * -0.26, sx * 0.18), bevel=0.014, subsurf=1
            )
            body.box(
                (sx * 0.115, bx_y + 0.02, 1.265), (0.065, 0.042, 0.026), mat_drl,
                rot=(0.0, sx * -0.26, sx * 0.18), bevel=0.006
            )

    body.finish(col)

    # -------------------------------------------------------------------------
    # 2. `fork` — TRUE Steering-Head Pivot (Scooter Handlebars + Phone Mount + Visor + Telescopic Fork!)
    # -------------------------------------------------------------------------
    fork = SubsurfPart("fork", pivot=STEER_PIVOT)
    for sx in (-1.0, 1.0):
        # Telescopic front fork tubes reaching down to front axle (y=0.68, z=0.285)
        fork.tube([(sx * 0.125, 0.50, 0.84), (sx * 0.125, FRONT_Y, WHEEL_R)], [0.030, 0.026], mat_chrome, segs=18)
        fork.tube([(sx * 0.125, 0.59, 0.56), (sx * 0.125, FRONT_Y, WHEEL_R)], [0.036, 0.034], mat_carbon, segs=18)
        # Side amber/cyan reflector stud on fork leg
        fork.cyl((sx * 0.158, 0.62, 0.48), 0.018, 0.018, 0.012, mat_drl, axis="X", segs=14)
    # Front disc brake caliper gripping right front rotor
    fork.box((0.095, FRONT_Y - 0.105, WHEEL_R + 0.048), (0.046, 0.088, 0.072), mat_primary if not is_mt else mat_accent, rot=(0.30, 0, 0), bevel=0.012, subsurf=1)

    # Steering nacelle / handlebar fairing cowl + digital speedometer!
    fork.box((0.0, 0.51, 0.98), (0.34, 0.16, 0.12), mat_primary, rot=(-0.18, 0, 0), bevel=0.036, subsurf=1)
    fork.box((0.0, 0.46, 1.02), (0.19, 0.06, 0.08), mat_carbon, rot=(-0.48, 0, 0), bevel=0.012, subsurf=1)
    fork.box((0.0, 0.442, 1.026), (0.145, 0.016, 0.054), mat_phone_scr, rot=(-0.48, 0, 0), bevel=0.005)

    # Iconic Handlebar Smartphone Mount holding glowing Delivery Order App!
    fork.tube([(0.12, 0.49, 0.99), (0.16, 0.47, 1.08)], [0.010, 0.009], mat_carbon, segs=8)
    fork.box((0.17, 0.465, 1.11), (0.095, 0.022, 0.155), mat_carbon, rot=(-0.38, 0.0, -0.22), bevel=0.012, subsurf=1)
    fork.box((0.166, 0.453, 1.112), (0.076, 0.010, 0.132), mat_phone_scr, rot=(-0.38, 0.0, -0.22), bevel=0.006)

    # Clear protective scooter mini-windshield on handlebars!
    bm_sv = bmesh.new()
    nu, nv = 9, 5
    fg, bg = [], []
    for iv in range(nv):
        t = iv / (nv - 1)
        hw = 0.21 * (1.0 - 0.18 * t)
        yb = 0.58 - t * 0.11
        zb = 1.02 + t * 0.24
        fr, br = [], []
        for iu in range(nu):
            s = (iu / (nu - 1)) * 2.0 - 1.0
            po = Vector((s * hw, yb - 0.055 * s * s, zb - 0.015 * s * s))
            pi = po + Vector((0.0, -0.012, -0.004))
            fr.append(bm_sv.verts.new(po))
            br.append(bm_sv.verts.new(pi))
        fg.append(fr)
        bg.append(br)
    for iv in range(nv - 1):
        for iu in range(nu - 1):
            bm_sv.faces.new((fg[iv][iu], fg[iv][iu + 1], fg[iv + 1][iu + 1], fg[iv + 1][iu]))
            bm_sv.faces.new((bg[iv][iu], bg[iv + 1][iu], bg[iv + 1][iu + 1], bg[iv][iu + 1]))
    for iu in range(nu - 1):
        bm_sv.faces.new((fg[0][iu], bg[0][iu], bg[0][iu + 1], fg[0][iu + 1]))
        bm_sv.faces.new((fg[-1][iu], fg[-1][iu + 1], bg[-1][iu + 1], bg[-1][iu]))
    for iv in range(nv - 1):
        bm_sv.faces.new((fg[iv][0], fg[iv + 1][0], bg[iv + 1][0], bg[iv][0]))
        bm_sv.faces.new((fg[iv][-1], bg[iv][-1], bg[iv + 1][-1], fg[iv + 1][-1]))
    fork._finalize_sub(bm_sv, mat_glass, subsurf=2, smooth=True)

    # Upright scooter handlebars + soft rubber grips + twin chrome mirrors!
    for sx in (-1.0, 1.0):
        fork.tube([(sx * 0.16, 0.50, 0.98), (sx * 0.29, 0.45, 0.99), (sx * 0.42, 0.40, 0.98)], [0.022, 0.022, 0.020], mat_chrome, segs=14)
        fork.tube([(sx * 0.28, 0.455, 0.99), (sx * 0.415, 0.402, 0.98)], [0.030, 0.030], mat_seat, segs=16, edge_split_deg=55.0)
        fork.tube([(sx * 0.24, 0.49, 1.01), (sx * 0.30, 0.50, 1.12), (sx * 0.35, 0.49, 1.16)], [0.011, 0.010, 0.009], mat_chrome, segs=10)
        if is_mt:
            fork.cyl((sx * 0.37, 0.49, 1.18), 0.056, 0.052, 0.026, mat_carbon, axis="Y", rot=(0, 0, sx * -0.20), segs=22)
        else:
            fork.box((sx * 0.38, 0.49, 1.17), (0.125, 0.032, 0.068), mat_carbon, rot=(0, 0, sx * -0.22), bevel=0.016, subsurf=1)

    # Curved brand-colored front mudguard hugging front scooter tire (R=0.285!)
    ff_prof = [
        (0.308, -0.100), (0.322, -0.090), (0.328, 0.0), (0.322, 0.090),
        (0.308, 0.100), (0.300, 0.088), (0.306, 0.0), (0.300, -0.088),
    ]
    fork.lathe_x((0.0, FRONT_Y, WHEEL_R), ff_prof, mat_primary, segs=20, arc_start_deg=-26, arc_end_deg=48)

    fork.finish(col)

    # -------------------------------------------------------------------------
    # 3 & 4. `wheel-front` & `wheel-back` — Chunky 12-inch Scooter Tires + Electric Hub Motor!
    # -------------------------------------------------------------------------
    def build_scooter_wheel(name: str, axle_y: float, is_rear: bool):
        w = SubsurfPart(name, pivot=(0.0, axle_y, WHEEL_R))
        hw = 0.096 if is_rear else 0.086
        tire_prof = []
        for k in range(12):
            th = (2.0 * math.pi * k) / 12.0
            rc = 0.228 + 0.057 * math.cos(th)
            xc = hw * math.sin(th)
            if math.cos(th) < -0.25:
                xc *= 0.84
            tire_prof.append((rc, xc))
        w.lathe_x((0.0, axle_y, WHEEL_R), tire_prof, mat_tire, segs=36)

        # Brand-colored rim pinstripe!
        for sx in (-1.0, 1.0):
            stripe = [
                (0.165, sx * hw * 0.72), (0.180, sx * hw * 0.74),
                (0.180, sx * hw * 0.88), (0.165, sx * hw * 0.86),
            ]
            w.lathe_x((0.0, axle_y, WHEEL_R), stripe, mat_primary, segs=36)

        # Alloy rim barrel
        rim_p = [(0.145, -hw * 0.76), (0.172, -hw * 0.78), (0.172, hw * 0.78), (0.145, hw * 0.76)]
        w.lathe_x((0.0, axle_y, WHEEL_R), rim_p, mat_chrome, segs=36, edge_split_deg=50.0)

        # Rear electric brushless hub motor (authentic Chinese e-bike!) or front hollow brake disc!
        if is_rear:
            w.cyl((0.0, axle_y, WHEEL_R), 0.118, 0.118, hw * 1.55, mat_carbon, axis="X", segs=24)
            w.cyl((0.0, axle_y, WHEEL_R), 0.092, 0.092, hw * 1.72, mat_chrome, axis="X", segs=24)
        else:
            w.cyl((0.0, axle_y, WHEEL_R), 0.052, 0.052, hw * 1.65, mat_carbon, axis="X", segs=20)
            xo = hw * 0.88
            w.lathe_x((0.0, axle_y, WHEEL_R), [(0.088, xo - 0.007), (0.132, xo - 0.007), (0.132, xo + 0.007), (0.088, xo + 0.007)], mat_chrome, segs=28)

        for i in range(5):
            ang = (2.0 * math.pi * i) / 5.0
            p0 = (0.0, axle_y + math.sin(ang) * 0.048, WHEEL_R + math.cos(ang) * 0.048)
            p1 = (0.0, axle_y + math.sin(ang) * 0.155, WHEEL_R + math.cos(ang) * 0.155)
            w.tube([p0, p1], [0.020, 0.016], mat_chrome, segs=10)

        w.finish(col)

    build_scooter_wheel("wheel-front", FRONT_Y, False)
    build_scooter_wheel("wheel-back", REAR_Y, True)

    return export_glb(out_name, export_skins=False)


# =============================================================================
# PART 2: SEAMLESS HIGH-POLY ORGANIC VOXEL-REMESH + SUBSURF AVATARS (`avatar_0..8.glb`)
# ZERO segmented ("一节一节") limbs! Every creature body is ONE continuous sculpted organic mesh
# fused via Blender VOXEL REMESH + SMOOTH (~10k-14k silky-smooth tris), painted with crisp
# anti-aliased smooth vertex colors (COLOR_0), paired with Catmull-Clark SUBSURF Lv2 props/faces!
# =============================================================================
def ensure_armature_template():
    if not os.path.exists(TEMPLATE_ARMATURE_GLB):
        shutil.copyfile(os.path.join(OUT_DIR, "avatar_0.glb"), TEMPLATE_ARMATURE_GLB)


def load_clean_armature() -> tuple[bpy.types.Object, dict[str, Vector]]:
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=TEMPLATE_ARMATURE_GLB)

    arm = None
    to_delete = []
    for o in list(bpy.data.objects):
        if o.type == "ARMATURE":
            arm = o
        elif o.type == "MESH":
            to_delete.append(o)
    for o in to_delete:
        bpy.data.objects.remove(o, do_unlink=True)

    assert arm is not None, "Missing CharacterArmature in template GLB"
    bpy.context.view_layer.update()

    anc: dict[str, Vector] = {}
    for b in arm.data.bones:
        anc[b.name] = (arm.matrix_world @ b.head_local).copy()
    return arm, anc


def dist_point_to_segment(p: Vector, a: Vector, b: Vector) -> tuple[float, float]:
    ab = b - a
    l2 = ab.length_squared
    if l2 < 1e-9:
        return (p - a).length, 0.0
    t = clamp01((p - a).dot(ab) / l2)
    proj = a + ab * t
    return (p - proj).length, t


class OrganicAvatarBuilder:
    """
    Two-layer AAA vinyl-toy character pipeline:
      1) `organic_bm` -> Fused via Blender VOXEL REMESH + SMOOTH -> 100% SEAMLESS ZERO-JOINT BODY
         with anti-aliased painted vertex colors (`Col` -> `COLOR_0`) + smooth capsule skinning!
      2) `props` -> Catmull-Clark SUBSURF Lv2 high-poly crisp accessories & faces (eyes, glasses,
         cowboy hat, ramen bowl, bat, smartphone, floating '???', glowing antennae)!
    """

    def __init__(self, arm: bpy.types.Object, anc: dict[str, Vector]):
        self.arm = arm
        self.anc = anc
        self.body_bm = bmesh.new()
        self.prop_parts: list[tuple[bpy.types.Object, object]] = []  # (obj, weight_spec)
        # Morphable high-poly parts with exact 1-to-1 vertex lists: (cos_basis, cos_grip_l, cos_grip_r, faces, mat, weight_spec)
        self.morph_parts: list[tuple[list[Vector], list[Vector], list[Vector], list[tuple[int, ...]], bpy.types.Material, object]] = []
        self.shoulder_rx: float = 0.24
        self.arm_r: float = 0.092

    # ---- Layer 1: Organic Volumes (fused seamlessly by VOXEL REMESH + SMOOTH!) ----
    def body_sphere(
        self,
        loc: Vector,
        scale: tuple[float, float, float],
        rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
        segs: int = 24,
        rings: int = 16,
    ):
        tmp = bmesh.new()
        bmesh.ops.create_uvsphere(tmp, u_segments=segs, v_segments=rings, radius=1.0)
        m = (
            Matrix.Translation(loc)
            @ Euler(rot, "XYZ").to_matrix().to_4x4()
            @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
        )
        bmesh.ops.transform(tmp, matrix=m, verts=tmp.verts)
        self._merge_body(tmp)

    def body_cone(
        self,
        loc: Vector,
        r1: float,
        r2: float,
        depth: float,
        rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
        scale: tuple[float, float, float] = (1.0, 1.0, 1.0),
        segs: int = 20,
    ):
        tmp = bmesh.new()
        bmesh.ops.create_cone(tmp, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth)
        m = (
            Matrix.Translation(loc)
            @ Euler(rot, "XYZ").to_matrix().to_4x4()
            @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
        )
        bmesh.ops.transform(tmp, matrix=m, verts=tmp.verts)
        self._merge_body(tmp)

    def body_tube(
        self,
        points: list[Vector],
        radii: list[float],
        segs: int = 18,
        flat_z: float = 1.0,
    ):
        """Adds one continuous smooth limb/tail volume with rounded caps (melts seamlessly in Voxel Remesh!)."""
        tmp = bmesh.new()
        rings = []
        n = len(points)
        tang0 = (points[1] - points[0]).normalized()
        ref = Vector((1, 0, 0)) if abs(tang0.x) < 0.85 else Vector((0, 0, 1))
        u = tang0.cross(ref).normalized()
        v = tang0.cross(u).normalized()
        for i in range(n):
            if i == 0:
                tang = (points[1] - points[0]).normalized()
            elif i == n - 1:
                tang = (points[-1] - points[-2]).normalized()
            else:
                tang = (points[i + 1] - points[i - 1]).normalized()
            u = u - tang * u.dot(tang)
            if u.length < 1e-5:
                ref = Vector((1, 0, 0)) if abs(tang.x) < 0.85 else Vector((0, 0, 1))
                u = tang.cross(ref)
            u.normalize()
            v = tang.cross(u).normalized()
            rad = radii[i]
            ring = []
            for k in range(segs):
                a = (2.0 * math.pi * k) / segs
                d = (u * math.cos(a) + v * math.sin(a)) * rad
                d.z *= flat_z
                ring.append(tmp.verts.new(points[i] + d))
            rings.append(ring)
        for i in range(n - 1):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(segs):
                k2 = (k + 1) % segs
                tmp.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
        tmp.faces.new(list(reversed(rings[0])))
        tmp.faces.new(rings[-1])
        self._merge_body(tmp)
        # Smooth end-cap bulbs so tube tips are organically rounded
        self.body_sphere(points[0], (radii[0], radii[0], radii[0] * flat_z), segs=14, rings=10)
        self.body_sphere(points[-1], (radii[-1], radii[-1], radii[-1] * flat_z), segs=14, rings=10)

    def body_loft(self, z_rx_ry_yoff: list[tuple[float, float, float, float]], segs: int = 28):
        # Record true torso half-width at shoulder height (z ≈ 1.37) so shoulder skinning NEVER pinches chest!
        for i in range(len(z_rx_ry_yoff) - 1):
            z0, rx0, _, _ = z_rx_ry_yoff[i]
            z1, rx1, _, _ = z_rx_ry_yoff[i + 1]
            if z0 <= 1.374 <= z1:
                t = (1.374 - z0) / max(1e-5, z1 - z0)
                self.shoulder_rx = rx0 + (rx1 - rx0) * t
                break
        tmp = bmesh.new()
        rings = []
        for z, rx, ry, yoff in z_rx_ry_yoff:
            ring = []
            for k in range(segs):
                a = (2.0 * math.pi * k) / segs
                ring.append(tmp.verts.new((math.cos(a) * rx, yoff + math.sin(a) * ry, z)))
            rings.append(ring)
        for i in range(len(rings) - 1):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(segs):
                k2 = (k + 1) % segs
                tmp.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
        z0, _, _, y0 = z_rx_ry_yoff[0]
        vb = tmp.verts.new((0.0, y0, z0 - 0.04))
        for k in range(segs):
            tmp.faces.new((rings[0][(k + 1) % segs], rings[0][k], vb))
        z1, _, _, y1 = z_rx_ry_yoff[-1]
        vt = tmp.verts.new((0.0, y1, z1 + 0.04))
        for k in range(segs):
            tmp.faces.new((rings[-1][k], rings[-1][(k + 1) % segs], vt))
        self._merge_body(tmp)

    def add_seamless_arms(
        self,
        r_sh: float = 0.095,
        r_el: float = 0.080,
        r_wr: float = 0.056,
        r_paw: float = 0.086,
        flat_z: float = 1.0,
        hand_hex: int | None = None,
        num_fingers: int = 4,
        hand_scale: float = 1.0,
    ):
        """
        Builds clearly articulated, smooth seamless upper arm -> elbow -> forearm -> tapered wrist,
        plus high-poly Catmull-Clark SUBSURF sculpted palms, opposable thumbs & individual curved fingers!
        """
        self.arm_r = r_sh
        for side in ("L", "R"):
            sgn = 1.0 if side == "L" else -1.0
            p_in = Vector((sgn * 0.12, -0.055, 1.365))
            p_sh = self.anc[f"UpperArm.{side}"]
            p_el = self.anc[f"LowerArm.{side}"]
            p_ha = self.anc[f"Hand.{side}"]
            # Taper cleanly into a crisp cartoon wrist at Hand bone (NO featureless mitten blob!)
            w_rad = min(r_wr, 0.056)
            self.body_tube(
                [p_in, p_sh, p_sh.lerp(p_el, 0.5), p_el, p_el.lerp(p_ha, 0.52), p_ha],
                [r_sh * 1.06, r_sh, (r_sh + r_el) * 0.52, r_el, (r_el + w_rad) * 0.50, w_rad],
                segs=18,
                flat_z=flat_z,
            )

        if hand_hex is not None:
            self.add_sculpted_hands(
                hand_hex=hand_hex,
                num_fingers=num_fingers,
                scale=hand_scale,
                flat_z=flat_z,
            )

    @staticmethod
    def _build_capsule_verts_faces(
        pts: list[Vector],
        rads: list[float],
        segs: int = 14,
    ) -> tuple[list[Vector], list[tuple[int, ...]]]:
        """
        Builds a silky-smooth rounded multi-ring finger/thumb capsule (including 3-ring rounded dome caps
        at both ends!) with deterministic topology so Basis and Grip share 100% identical vertex indices!
        """
        n = len(pts)
        # Extend with smooth hemispherical dome rings at start & end
        d0 = (pts[1] - pts[0]).normalized()
        d1 = (pts[-1] - pts[-2]).normalized()
        full_pts = [
            pts[0] - d0 * (rads[0] * 0.72),
            pts[0] - d0 * (rads[0] * 0.32),
            *pts,
            pts[-1] + d1 * (rads[-1] * 0.38),
            pts[-1] + d1 * (rads[-1] * 0.78),
        ]
        full_rads = [
            rads[0] * 0.52,
            rads[0] * 0.88,
            *rads,
            rads[-1] * 0.86,
            rads[-1] * 0.50,
        ]

        verts: list[Vector] = []
        rings: list[list[int]] = []
        m = len(full_pts)

        tang0 = (full_pts[1] - full_pts[0]).normalized()
        # Use stable Y reference so fingers curving cleanly in XZ plane NEVER twist between open & closed!
        ref = Vector((0.0, 1.0, 0.0)) if abs(tang0.y) < 0.85 else Vector((0.0, 0.0, 1.0))
        u = tang0.cross(ref).normalized()
        v = tang0.cross(u).normalized()

        for i in range(m):
            if i == 0:
                tang = (full_pts[1] - full_pts[0]).normalized()
            elif i == m - 1:
                tang = (full_pts[-1] - full_pts[-2]).normalized()
            else:
                tang = (full_pts[i + 1] - full_pts[i - 1]).normalized()
            u = u - tang * u.dot(tang)
            if u.length < 1e-5:
                ref = Vector((0.0, 1.0, 0.0)) if abs(tang.y) < 0.85 else Vector((0.0, 0.0, 1.0))
                u = tang.cross(ref)
            u.normalize()
            v = tang.cross(u).normalized()
            r = full_rads[i]
            ring = []
            for k in range(segs):
                a = (2.0 * math.pi * k) / segs
                verts.append(full_pts[i] + (u * math.cos(a) + v * math.sin(a)) * r)
                ring.append(len(verts) - 1)
            rings.append(ring)

        # End pole vertices
        p_start = len(verts)
        verts.append(pts[0] - d0 * (rads[0] * 0.96))
        p_end = len(verts)
        verts.append(pts[-1] + d1 * (rads[-1] * 0.98))

        faces: list[tuple[int, ...]] = []
        for i in range(m - 1):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(segs):
                k2 = (k + 1) % segs
                faces.append((r0[k], r0[k2], r1[k2], r1[k]))
        for k in range(segs):
            k2 = (k + 1) % segs
            faces.append((rings[0][k2], rings[0][k], p_start))
            faces.append((rings[-1][k], rings[-1][k2], p_end))
        return verts, faces

    def add_sculpted_hands(
        self,
        hand_hex: int,
        num_fingers: int = 4,
        scale: float = 1.0,
        flat_z: float = 1.0,
    ):
        """
        Sculpts crisp high-poly cartoon hands with TRUE MORPH TARGETS (`Grip.L` & `Grip.R`):
          - `Basis` (0.0): Natural relaxed slightly-curved open hand (walking, waving, idle!)
          - `Grip.L / Grip.R` (1.0): TRUE 240° CLENCHED FIST wrapping tightly AROUND a R=0.031m
            handlebar / weapon grip cylinder centered at `G = p_ha + (sgn*0.090*s, 0, -0.044*s)`
            with the opposable thumb locking across the front/index finger!
        """
        m_hand = make_mat(f"hand_mat_{hand_hex:06x}", hand_hex, roughness=0.46, coat=0.14)
        fz = max(0.75, flat_z)
        GRIP_R = 0.031 * scale

        for side in ("L", "R"):
            sgn = 1.0 if side == "L" else -1.0
            p_ha = self.anc[f"Hand.{side}"]
            bone_hand = f"Hand.{side}"
            bone_low = f"LowerArm.{side}"

            def hand_weight(co: Vector, s=sgn, bh=bone_hand, bl=bone_low, hx=abs(p_ha.x)):
                ax = abs(co.x)
                if ax < hx + 0.010:
                    t = smoothstep(hx - 0.028, hx + 0.010, ax)
                    return {bl: 1.0 - t, bh: t}
                return {bh: 1.0}

            # Smooth wrist cuff bridging forearm into palm
            self.prop_sphere(
                p_ha + Vector((sgn * 0.012 * scale, 0.0, 0.0)),
                (0.044 * scale, 0.048 * scale, 0.036 * scale * fz),
                m_hand, hand_weight, segs=18, rings=12,
            )
            # Sculpted arched palm hugging back-top of the grip cylinder G!
            palm_c = p_ha + Vector((sgn * 0.054 * scale, 0.0, -0.004 * scale))
            self.prop_box(
                palm_c,
                (0.094 * scale, 0.096 * scale, 0.042 * scale * fz),
                m_hand, hand_weight,
                rot=(0.0, sgn * 0.14, 0.0),
                bevel=0.018 * scale, bevel_segs=3, subsurf=1,
            )

            # Exact center G of the enclosed handlebar / weapon grip cylinder (axis along Y!)
            G = p_ha + Vector((sgn * 0.090 * scale, 0.0, -0.044 * scale))

            # ---- 1. OPPOSABLE THUMB (Open -> Locked tightly over underside/front of grip!) ----
            th_rads = [0.020 * scale, 0.0185 * scale, 0.0170 * scale, 0.0155 * scale, 0.0140 * scale]
            th_open = [
                p_ha + Vector((sgn * 0.024 * scale, -0.042 * scale, -0.008 * scale)),
                p_ha + Vector((sgn * 0.048 * scale, -0.062 * scale, -0.014 * scale)),
                p_ha + Vector((sgn * 0.072 * scale, -0.078 * scale, -0.022 * scale)),
                p_ha + Vector((sgn * 0.094 * scale, -0.090 * scale, -0.030 * scale)),
                p_ha + Vector((sgn * 0.112 * scale, -0.098 * scale, -0.038 * scale)),
            ]
            # Clenched thumb wraps around front-inner bottom of grip & locks onto index/middle fingers!
            th_grip = [
                p_ha + Vector((sgn * 0.024 * scale, -0.044 * scale, -0.012 * scale)),
                G + Vector((-sgn * 0.036 * scale, -0.048 * scale, -0.018 * scale)),
                G + Vector((-sgn * 0.006 * scale, -0.048 * scale, -0.044 * scale)),
                G + Vector(( sgn * 0.028 * scale, -0.036 * scale, -0.046 * scale)),
                G + Vector(( sgn * 0.046 * scale, -0.016 * scale, -0.024 * scale)),
            ]
            v_th_open, f_th = self._build_capsule_verts_faces(th_open, th_rads, segs=14)
            v_th_grip, _ = self._build_capsule_verts_faces(th_grip, th_rads, segs=14)
            if side == "L":
                self.morph_parts.append((v_th_open, v_th_grip, v_th_open, f_th, m_hand, bone_hand))
            else:
                self.morph_parts.append((v_th_open, v_th_open, v_th_grip, f_th, m_hand, bone_hand))

            # ---- 2. INDIVIDUAL CURVED FINGERS (Open -> TRUE 240° WRAP AROUND GRIP CYLINDER G!) ----
            if num_fingers >= 4:
                f_specs = [
                    (-0.035, 0.105, 0.0142),  # Index
                    (-0.012, 0.114, 0.0146),  # Middle
                    ( 0.012, 0.106, 0.0142),  # Ring
                    ( 0.035, 0.088, 0.0128),  # Pinky
                ]
            else:
                f_specs = [
                    (-0.031, 0.106, 0.0165),  # Index
                    ( 0.000, 0.114, 0.0170),  # Middle
                    ( 0.031, 0.098, 0.0156),  # Ring/Pinky
                ]

            n_pts = 7
            for y_off, f_len, f_rad in f_specs:
                rads = [f_rad * scale * (1.0 - 0.24 * (i / (n_pts - 1))) for i in range(n_pts)]
                fan_y = y_off * 0.22
                # Basis: natural relaxed slightly-curved open finger
                pts_open = []
                p_kn = p_ha + Vector((sgn * 0.084 * scale, y_off * scale, -0.003 * scale))
                for i in range(n_pts):
                    t = i / (n_pts - 1)
                    pts_open.append(p_kn + Vector((
                        sgn * f_len * t * scale,
                        fan_y * t * scale,
                        -0.026 * (t * t) * scale,
                    )))

                # Grip: wraps tightly 240° OVER, DOWN FRONT, and ALL THE WAY UNDERNEATH cylinder G!
                # Inner skin radius = (GRIP_R + f_rad*0.85) - f_rad ≈ GRIP_R -> hugs rubber grip with 0.0mm gap!
                R_wrap = GRIP_R + f_rad * 0.88 * scale
                pts_grip = []
                for i in range(n_pts):
                    t = i / (n_pts - 1)
                    # Angle sweeps from +102° (top knuckle) -> 0° (front of bar) -> -138° (curled underneath bar!)
                    ang = math.radians(102.0 - t * 240.0)
                    pts_grip.append(Vector((
                        G.x + sgn * R_wrap * math.cos(ang),
                        G.y + y_off * scale,
                        G.z + R_wrap * math.sin(ang),
                    )))

                v_open, f_fin = self._build_capsule_verts_faces(pts_open, rads, segs=12)
                v_grip, _ = self._build_capsule_verts_faces(pts_grip, rads, segs=12)
                if side == "L":
                    self.morph_parts.append((v_open, v_grip, v_open, f_fin, m_hand, bone_hand))
                else:
                    self.morph_parts.append((v_open, v_open, v_grip, f_fin, m_hand, bone_hand))

    def add_seamless_legs(
        self,
        r_hip: float = 0.092,
        r_kn: float = 0.082,
        r_ank: float = 0.072,
        foot_scale: tuple[float, float, float] = (0.090, 0.150, 0.058),
    ):
        """
        One continuous smooth leg spline per side (hip -> knee -> ankle -> rounded foot grounded at Z=0).
        Maintains guaranteed >= 4.8cm air gap across X=0 so Voxel Remesh NEVER bridges left & right feet/thighs!
        """
        safe_hip = min(r_hip, 0.092)
        safe_kn = min(r_kn, 0.082)
        safe_ank = min(r_ank, 0.074)
        safe_fx = min(foot_scale[0], 0.090)
        safe_foot = (safe_fx, foot_scale[1], foot_scale[2])
        for side in ("L", "R"):
            sgn = 1.0 if side == "L" else -1.0
            p_hip = self.anc[f"UpperLeg.{side}"]
            p_top = p_hip + Vector((0.0, 0.0, 0.06))
            p_kn = self.anc[f"LowerLeg.{side}"]
            p_ft = self.anc[f"Foot.{side}"]
            p_ank = Vector((p_ft.x, p_ft.y, safe_foot[2] * 0.95))
            self.body_tube(
                [p_top, p_hip, p_hip.lerp(p_kn, 0.5), p_kn, p_kn.lerp(p_ank, 0.5), p_ank],
                [safe_hip * 1.04, safe_hip, (safe_hip + safe_kn) * 0.5, safe_kn, (safe_kn + safe_ank) * 0.5, safe_ank],
                segs=18,
            )
            # Slight outward foot bias (8mm) guarantees >6cm separation between Left & Right shoes during Voxel Remesh!
            foot_c = Vector((p_ft.x + sgn * 0.008, p_ft.y - safe_foot[1] * 0.34, safe_foot[2]))
            self.body_sphere(foot_c, safe_foot, segs=18, rings=12)

    def _merge_body(self, tmp: bmesh.types.BMesh):
        bmesh.ops.recalc_face_normals(tmp, faces=tmp.faces)
        vmap = {}
        for v in tmp.verts:
            vmap[v.index] = self.body_bm.verts.new(v.co)
        self.body_bm.verts.ensure_lookup_table()
        for f in tmp.faces:
            try:
                self.body_bm.faces.new([vmap[v.index] for v in f.verts])
            except ValueError:
                pass
        tmp.free()

    # ---- Layer 2: Crisp Catmull-Clark SUBSURF High-Poly Accessories & Faces ----
    def _add_prop_bm(
        self,
        bm: bmesh.types.BMesh,
        mat: bpy.types.Material,
        weight_spec,
        subsurf: int = 1,
        smooth: bool = True,
        edge_split_deg: float | None = None,
    ):
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh = bpy.data.meshes.new(f"Prop_{len(self.prop_parts)}")
        bm.to_mesh(mesh)
        bm.free()
        mesh.materials.append(mat)
        set_smooth_all(mesh, smooth)
        obj = bpy.data.objects.new(mesh.name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        if subsurf > 0:
            m = obj.modifiers.new("Subsurf", "SUBSURF")
            m.levels = subsurf
            m.render_levels = subsurf
            m.subdivision_type = "CATMULL_CLARK"
        if edge_split_deg is not None:
            es = obj.modifiers.new("EdgeSplit", "EDGE_SPLIT")
            es.use_edge_angle = True
            es.split_angle = math.radians(edge_split_deg)
        if obj.modifiers:
            apply_modifiers_to_mesh(obj)
            set_smooth_all(obj.data, smooth)
        self.prop_parts.append((obj, weight_spec))

    def prop_sphere(
        self,
        loc: Vector,
        scale: tuple[float, float, float],
        mat: bpy.types.Material,
        weight,
        rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
        segs: int = 24,
        rings: int = 16,
    ):
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=1.0)
        m = (
            Matrix.Translation(loc)
            @ Euler(rot, "XYZ").to_matrix().to_4x4()
            @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
        )
        bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
        self._add_prop_bm(bm, mat, weight, subsurf=0, smooth=True)

    def prop_box(
        self,
        loc: Vector,
        size: tuple[float, float, float],
        mat: bpy.types.Material,
        weight,
        rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
        bevel: float = 0.012,
        bevel_segs: int = 3,
        subsurf: int = 1,
        taper_top: tuple[float, float] | None = None,
    ):
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        for v in bm.verts:
            v.co.x *= size[0]
            v.co.y *= size[1]
            v.co.z *= size[2]
            if taper_top and v.co.z > 0:
                v.co.x *= taper_top[0]
                v.co.y *= taper_top[1]
        if bevel > 0.0:
            bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=bevel_segs, affect="EDGES", clamp_overlap=True)
        m = Matrix.Translation(loc) @ Euler(rot, "XYZ").to_matrix().to_4x4()
        bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
        self._add_prop_bm(bm, mat, weight, subsurf=subsurf, smooth=True)

    def prop_cone(
        self,
        loc: Vector,
        r1: float,
        r2: float,
        depth: float,
        mat: bpy.types.Material,
        weight,
        segs: int = 24,
        rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
        scale: tuple[float, float, float] = (1.0, 1.0, 1.0),
        subsurf: int = 1,
        edge_split_deg: float | None = None,
    ):
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth)
        m = (
            Matrix.Translation(loc)
            @ Euler(rot, "XYZ").to_matrix().to_4x4()
            @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
        )
        bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
        self._add_prop_bm(bm, mat, weight, subsurf=subsurf, smooth=True, edge_split_deg=edge_split_deg)

    def prop_torus(
        self,
        loc: Vector,
        major_r: float,
        minor_r: float,
        mat: bpy.types.Material,
        weight,
        maj_s: int = 32,
        min_s: int = 16,
        rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
        scale: tuple[float, float, float] = (1.0, 1.0, 1.0),
    ):
        bm = bmesh.new()
        rings = []
        for i in range(maj_s):
            th = (2.0 * math.pi * i) / maj_s
            ct, st = math.cos(th), math.sin(th)
            ring = []
            for j in range(min_s):
                ph = (2.0 * math.pi * j) / min_s
                r = major_r + minor_r * math.cos(ph)
                ring.append(bm.verts.new((r * ct, r * st, minor_r * math.sin(ph))))
            rings.append(ring)
        for i in range(maj_s):
            r0, r1 = rings[i], rings[(i + 1) % maj_s]
            for j in range(min_s):
                j2 = (j + 1) % min_s
                bm.faces.new((r0[j], r1[j], r1[j2], r0[j2]))
        m = (
            Matrix.Translation(loc)
            @ Euler(rot, "XYZ").to_matrix().to_4x4()
            @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
        )
        bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
        self._add_prop_bm(bm, mat, weight, subsurf=0, smooth=True)

    def prop_tube(
        self,
        points: list[Vector],
        radii: list[float],
        mat: bpy.types.Material,
        weight,
        segs: int = 16,
        subsurf: int = 1,
    ):
        bm = bmesh.new()
        rings = []
        n = len(points)
        tang0 = (points[1] - points[0]).normalized()
        ref = Vector((1, 0, 0)) if abs(tang0.x) < 0.85 else Vector((0, 0, 1))
        u = tang0.cross(ref).normalized()
        v = tang0.cross(u).normalized()
        for i in range(n):
            if i == 0:
                tang = (points[1] - points[0]).normalized()
            elif i == n - 1:
                tang = (points[-1] - points[-2]).normalized()
            else:
                tang = (points[i + 1] - points[i - 1]).normalized()
            u = u - tang * u.dot(tang)
            if u.length < 1e-5:
                ref = Vector((1, 0, 0)) if abs(tang.x) < 0.85 else Vector((0, 0, 1))
                u = tang.cross(ref)
            u.normalize()
            v = tang.cross(u).normalized()
            rad = radii[i]
            ring = []
            for k in range(segs):
                a = (2.0 * math.pi * k) / segs
                ring.append(bm.verts.new(points[i] + (u * math.cos(a) + v * math.sin(a)) * rad))
            rings.append(ring)
        for i in range(n - 1):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(segs):
                k2 = (k + 1) % segs
                bm.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
        self._add_prop_bm(bm, mat, weight, subsurf=subsurf, smooth=True)

    # ---- Smooth Continuous Anatomical Bone Skinning ----
    def compute_organic_weights(self, p: Vector, whole_head_blend: bool = False) -> dict[str, float]:
        """
        Computes buttery-smooth, zero-crease bone weights for any world-space point `p`
        on the Voxel-Remeshed seamless organic body!
        """
        a = self.anc

        # 1. Rear tail (behind hips): cleanly owned by Hips so tail rides naturally with rider!
        if p.y > 0.16 and p.z < 1.38 and abs(p.x) < 0.22:
            # Blend softly from torso/hips into pure Hips as y increases
            t_tail = smoothstep(0.16, 0.24, p.y)
            if t_tail > 0.85:
                return {"Hips": 1.0}

        # 2. Pure Spine Weight (Hips -> Torso -> Chest -> Head)
        z_hips = a["Hips"].z     # 0.858
        z_torso = a["Torso"].z   # 1.114
        z_chest = a["Chest"].z   # 1.321
        z_neck = a["Neck"].z     # 1.449
        z_head = a["Head"].z     # 1.523

        if p.z <= z_hips:
            spine_w = {"Hips": 1.0}
        elif p.z <= z_torso:
            t = smoothstep(z_hips, z_torso, p.z)
            spine_w = {"Hips": 1.0 - t, "Torso": t}
        elif p.z <= z_chest:
            t = smoothstep(z_torso, z_chest, p.z)
            spine_w = {"Torso": 1.0 - t, "Chest": t}
        elif p.z <= (z_head if whole_head_blend else z_neck):
            z_hi = z_head if whole_head_blend else z_neck
            t = smoothstep(z_chest, z_hi, p.z)
            spine_w = {"Chest": 1.0 - t, "Head": t}
        else:
            spine_w = {"Head": 1.0}

        # 3. Smooth Arm Blending — STRICTLY outside plump torso radius + 100% arm ownership past torso edge!
        ax = abs(p.x)
        arm_start = max(0.175, self.shoulder_rx - 0.028)
        if ax > arm_start and 1.18 < p.z < 1.54:
            side = "L" if p.x > 0.0 else "R"
            el_x = abs(a[f"LowerArm.{side}"].x)  # 0.321
            ha_x = abs(a[f"Hand.{side}"].x)      # 0.544
            # Distance to true arm centerline (interpolating y smoothly from shoulder -0.057 to hand -0.082)
            t_hand = clamp01((ax - 0.146) / (0.544 - 0.146))
            arm_cy = -0.057 * (1.0 - t_hand) + (-0.082) * t_hand
            r_arm_axis = math.hypot(p.y - arm_cy, p.z - 1.374)
            # Tight radial mask right at shoulder socket; once clear of torso width (+0.04m), 100% arm!
            r_rad = max(self.arm_r + 0.025, 0.088)
            socket_radial = 1.0 - smoothstep(r_rad, r_rad + 0.045, r_arm_axis)
            clear_of_torso = smoothstep(self.shoulder_rx + 0.015, self.shoulder_rx + 0.055, ax)
            radial_mask = max(socket_radial, clear_of_torso)
            x_mask = smoothstep(arm_start, arm_start + 0.055, ax)
            arm_mask = x_mask * radial_mask
            if arm_mask > 0.01:
                if ax <= el_x:
                    t = smoothstep(el_x - 0.055, el_x + 0.055, ax)
                    arm_w = {f"UpperArm.{side}": 1.0 - t, f"LowerArm.{side}": t}
                elif ax <= ha_x:
                    t = smoothstep(ha_x - 0.055, ha_x + 0.045, ax)
                    arm_w = {f"LowerArm.{side}": 1.0 - t, f"Hand.{side}": t}
                else:
                    arm_w = {f"Hand.{side}": 1.0}
                out = {}
                for k, v in spine_w.items():
                    out[k] = out.get(k, 0.0) + v * (1.0 - arm_mask)
                for k, v in arm_w.items():
                    out[k] = out.get(k, 0.0) + v * arm_mask
                return out

        # 4. Smooth Leg Blending (below hip Z, cleanly separated Left vs Right across X=0!)
        if p.z < 0.92 and p.y < 0.17:
            side = "L" if p.x >= 0.0 else "R"
            z_kn = a[f"LowerLeg.{side}"].z  # 0.512
            z_ft = 0.115
            leg_mask = 1.0 - smoothstep(0.74, 0.89, p.z)
            # Keep inner pelvis slightly hip-weighted for clean crotch deformation
            if leg_mask > 0.01:
                if p.z >= z_kn:
                    t = smoothstep(z_kn - 0.07, z_kn + 0.07, p.z)
                    leg_w = {f"LowerLeg.{side}": 1.0 - t, f"UpperLeg.{side}": t}
                elif p.z >= z_ft:
                    t = smoothstep(z_ft - 0.04, z_ft + 0.06, p.z)
                    leg_w = {f"Foot.{side}": 1.0 - t, f"LowerLeg.{side}": t}
                else:
                    leg_w = {f"Foot.{side}": 1.0}
                out = {}
                for k, v in spine_w.items():
                    out[k] = out.get(k, 0.0) + v * (1.0 - leg_mask)
                for k, v in leg_w.items():
                    out[k] = out.get(k, 0.0) + v * leg_mask
                return out

        return spine_w

    def finish(
        self,
        base_name: str,
        paint_fn,
        voxel_size: float = 0.015,
        smooth_iters: int = 14,
        decimate_ratio: float = 0.56,
        whole_head_blend: bool = False,
        roughness: float = 0.48,
        coat: float = 0.16,
    ):
        inv_arm = self.arm.matrix_world.inverted()

        # ---- 1. Build SEAMLESS VOXEL-REMESHED + SMOOTHED ORGANIC BODY ----
        raw_mesh = bpy.data.meshes.new(f"{base_name}_RawBody")
        self.body_bm.to_mesh(raw_mesh)
        self.body_bm.free()

        body_obj = bpy.data.objects.new(f"{base_name}_Body", raw_mesh)
        bpy.context.scene.collection.objects.link(body_obj)

        # Fuse all overlapping volumes into ONE continuous watertight high-poly vinyl-clay sculpt!
        rem = body_obj.modifiers.new("VoxelRemesh", "REMESH")
        rem.mode = "VOXEL"
        rem.voxel_size = voxel_size
        rem.adaptivity = 0.0018
        rem.use_smooth_shade = True

        # Polish away voxel micro-steps into silky Pixar/Amiibo organic curvature!
        sm = body_obj.modifiers.new("OrganicSmooth", "SMOOTH")
        sm.factor = 0.62
        sm.iterations = smooth_iters

        # Keep clean dense high-poly silhouette (~9k-14k tris) without bloated redundant flat quads
        if decimate_ratio < 0.99:
            dec = body_obj.modifiers.new("CleanDecimate", "DECIMATE")
            dec.decimate_type = "COLLAPSE"
            dec.ratio = decimate_ratio

        mesh = apply_modifiers_to_mesh(body_obj)
        set_smooth_all(mesh, True)

        # Triangulate cleanly & compute crisp smooth normals BEFORE reading world-space vertex positions
        bm_f = bmesh.new()
        bm_f.from_mesh(mesh)
        bmesh.ops.triangulate(bm_f, faces=bm_f.faces)
        bmesh.ops.recalc_face_normals(bm_f, faces=bm_f.faces)
        bm_f.to_mesh(mesh)
        bm_f.free()
        set_smooth_all(mesh, True)

        # Capture world-space vertex positions & normals for vertex painting + bone skinning
        world_cos = [v.co.copy() for v in mesh.vertices]
        world_nrms = [v.normal.copy() for v in mesh.vertices]

        # Paint crisp anti-aliased smooth vertex colors (`Col` -> glTF `COLOR_0`) + subtle organic AO!
        vcol_layer = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
        vert_rgbs: list[tuple[float, float, float]] = []
        for p, n in zip(world_cos, world_nrms):
            r, g, b = paint_fn(p, n)
            # Subtle organic soft-sculpture contact AO (armpits, inner thighs, under chin/neck)
            ao = 1.0
            # Inner-thigh crease shadow
            if p.z < 0.84 and abs(p.x) < 0.080:
                ao *= 0.82 + 0.18 * smoothstep(0.0, 0.080, abs(p.x))
            # Armpit crease shadow
            if 1.23 < p.z < 1.37 and 0.14 < abs(p.x) < 0.26 and n.z < -0.12:
                ao *= 0.84
            # Under-chin / collar crease shadow (adds clean head-to-torso separation!)
            if 1.38 < p.z < 1.50 and n.z < -0.22:
                ao *= 0.88
            # Subtle warm-up / cool-down studio soft bounce (luminous Zelda vinyl-toy form!)
            ao *= 0.93 + 0.09 * clamp01(n.z * 0.5 + 0.5)
            vert_rgbs.append((clamp01(r * ao), clamp01(g * ao), clamp01(b * ao)))

        for poly in mesh.polygons:
            for li in poly.loop_indices:
                vi = mesh.loops[li].vertex_index
                cr, cg, cb = vert_rgbs[vi]
                vcol_layer.data[li].color = (cr, cg, cb, 1.0)

        # Assign vertex-color Principled BSDF material (works in EEVEE, Cycles, AND Three.js ZeldaToon!)
        mat_body = make_vcol_mat(f"{base_name}_SkinMat", roughness=roughness, coat=coat)
        mesh.materials.clear()
        mesh.materials.append(mat_body)

        # CRITICAL: Transform vertices into CharacterArmature local space (scale ≈ 95.8572)!
        mesh.transform(inv_arm)
        mesh.update()

        body_obj.parent = self.arm
        vg_cache: dict[str, bpy.types.VertexGroup] = {}
        for vi, p in enumerate(world_cos):
            wdict = self.compute_organic_weights(p, whole_head_blend=whole_head_blend)
            # Keep top 4 weights & normalize (glTF 2.0 standard!)
            items = sorted(
                ((k, v) for k, v in wdict.items() if k in self.arm.data.bones and v > 0.004),
                key=lambda kv: kv[1],
                reverse=True,
            )[:4]
            total = sum(v for _, v in items) or 1.0
            for bname, wval in items:
                if bname not in vg_cache:
                    vg_cache[bname] = body_obj.vertex_groups.new(name=bname)
                vg_cache[bname].add([vi], wval / total, "REPLACE")

        arm_mod = body_obj.modifiers.new("Armature", "ARMATURE")
        arm_mod.object = self.arm

        # ---- 2. Merge & Bind High-Poly SUBSURF Props/Faces + Grip.L/Grip.R Finger Morph Targets! ----
        if self.prop_parts or self.morph_parts:
            bm_p = bmesh.new()
            p_mats: list[bpy.types.Material] = []
            p_mat_idx: dict[str, int] = {}
            p_weights: list[dict[str, float]] = []
            p_grip_l: list[Vector] = []
            p_grip_r: list[Vector] = []

            for pobj, wspec in self.prop_parts:
                m = pobj.data.materials[0]
                if m.name not in p_mat_idx:
                    p_mat_idx[m.name] = len(p_mats)
                    p_mats.append(m)
                mi = p_mat_idx[m.name]

                tmp = bmesh.new()
                tmp.from_mesh(pobj.data)
                vmap = {}
                for v in tmp.verts:
                    nv = bm_p.verts.new(v.co)
                    vmap[v.index] = nv
                    w = wspec(v.co) if callable(wspec) else {wspec: 1.0}
                    p_weights.append(w)
                    p_grip_l.append(v.co.copy())
                    p_grip_r.append(v.co.copy())
                bm_p.verts.ensure_lookup_table()
                for f in tmp.faces:
                    try:
                        nf = bm_p.faces.new([vmap[v.index] for v in f.verts])
                        nf.material_index = mi
                        nf.smooth = f.smooth
                    except ValueError:
                        pass
                tmp.free()

                old_m = pobj.data
                bpy.data.objects.remove(pobj, do_unlink=True)
                if old_m.users == 0:
                    bpy.data.meshes.remove(old_m)

            # Append morphable sculpted fingers & thumbs with 1-to-1 Basis / Grip.L / Grip.R coordinates!
            for v_open, v_gl, v_gr, faces_m, mat_m, wspec in self.morph_parts:
                if mat_m.name not in p_mat_idx:
                    p_mat_idx[mat_m.name] = len(p_mats)
                    p_mats.append(mat_m)
                mi = p_mat_idx[mat_m.name]
                bm_verts = []
                for co_b, co_l, co_r in zip(v_open, v_gl, v_gr):
                    nv = bm_p.verts.new(co_b)
                    bm_verts.append(nv)
                    w = wspec(co_b) if callable(wspec) else {wspec: 1.0}
                    p_weights.append(w)
                    p_grip_l.append(co_l.copy())
                    p_grip_r.append(co_r.copy())
                bm_p.verts.ensure_lookup_table()
                for f_idx in faces_m:
                    try:
                        nf = bm_p.faces.new([bm_verts[i] for i in f_idx])
                        nf.material_index = mi
                        nf.smooth = True
                    except ValueError:
                        pass

            bmesh.ops.recalc_face_normals(bm_p, faces=bm_p.faces)
            bmesh.ops.transform(bm_p, matrix=inv_arm, verts=bm_p.verts)
            bmesh.ops.triangulate(bm_p, faces=bm_p.faces)
            prop_mesh = bpy.data.meshes.new(f"{base_name}_Props")
            bm_p.to_mesh(prop_mesh)
            bm_p.free()
            for m in p_mats:
                prop_mesh.materials.append(m)

            prop_obj = bpy.data.objects.new(f"{base_name}_Props", prop_mesh)
            bpy.context.scene.collection.objects.link(prop_obj)
            prop_obj.parent = self.arm

            # Create Basis, Grip.L & Grip.R Shape Keys (exported natively to glTF 2.0 morphTargets!)
            if self.morph_parts:
                prop_obj.shape_key_add(name="Basis", from_mix=False)
                sk_l = prop_obj.shape_key_add(name="Grip.L", from_mix=False)
                sk_r = prop_obj.shape_key_add(name="Grip.R", from_mix=False)
                for vi in range(len(prop_mesh.vertices)):
                    sk_l.data[vi].co = inv_arm @ p_grip_l[vi]
                    sk_r.data[vi].co = inv_arm @ p_grip_r[vi]

            pvg: dict[str, bpy.types.VertexGroup] = {}
            for vi, wdict in enumerate(p_weights):
                total = sum(wdict.values()) or 1.0
                for bname, wval in wdict.items():
                    if bname not in self.arm.data.bones:
                        continue
                    if bname not in pvg:
                        pvg[bname] = prop_obj.vertex_groups.new(name=bname)
                    pvg[bname].add([vi], wval / total, "REPLACE")

            pmod = prop_obj.modifiers.new("Armature", "ARMATURE")
            pmod.object = self.arm

        print(f"    [{base_name}] body_tris={len(mesh.polygons)} prop_tris={len(prop_mesh.polygons) if (self.prop_parts or self.morph_parts) else 0}")


# -----------------------------------------------------------------------------
# AVATAR 0: PENGUIN (Seamless Plump Black & White Penguin + Shades + Orange Beak + Bowtie + Scarf!)
# -----------------------------------------------------------------------------
def build_avatar_0_penguin():
    arm, anc = load_clean_armature()
    b = OrganicAvatarBuilder(arm, anc)

    # One continuous egg-shaped penguin body + head + tail nub + flippers + orange webbed feet!
    b.body_loft([
        (0.75, 0.24, 0.22, -0.04),
        (0.96, 0.31, 0.28, -0.04),
        (1.18, 0.31, 0.28, -0.04),
        (1.38, 0.25, 0.23, -0.04),
        (1.52, 0.21, 0.20, -0.04),
    ])
    h = anc["Head"] + Vector((0.0, 0.0, 0.12))
    b.body_sphere(h, (0.225, 0.215, 0.215))
    b.body_cone(Vector((0.0, 0.25, 0.85)), 0.095, 0.022, 0.20, rot=(-1.22, 0, 0))
    b.add_seamless_arms(r_sh=0.088, r_el=0.072, r_wr=0.052, flat_z=0.78, hand_hex=0x161D2B, num_fingers=3, hand_scale=1.02)
    b.add_seamless_legs(r_hip=0.105, r_kn=0.084, r_ank=0.068, foot_scale=(0.122, 0.172, 0.052))

    c_blk = hex_rgb_lin(0x161D2B)
    c_wht = hex_rgb_lin(0xFAFBFD)
    c_foot = hex_rgb_lin(0xFA8A0E)
    c_cyan = hex_rgb_lin(0x12A8FF)

    def paint_penguin(p: Vector, _n: Vector):
        # Vibrant orange webbed feet at bottom
        t_foot = 1.0 - smoothstep(0.095, 0.125, p.z)
        if t_foot > 0.01:
            return mix_rgb(c_blk, c_foot, t_foot)
        # Crisp snow-white penguin belly oval on front (-Y)
        belly_d = ((p.x / 0.215) ** 2 + ((p.z - 1.12) / 0.31) ** 2) ** 0.5
        t_belly = (1.0 - smoothstep(0.92, 1.04, belly_d)) * smoothstep(-0.08, -0.15, p.y)
        # Crisp snow-white face cheeks & lower mask (matching avatars_ref.png tile 0!)
        face_d = ((p.x / 0.165) ** 2 + ((p.z - (h.z - 0.015)) / 0.145) ** 2) ** 0.5
        t_face = (1.0 - smoothstep(0.90, 1.02, face_d)) * smoothstep(-0.07, -0.13, p.y)
        # Subtle cyan crest badge on upper back for Chase Cam pop
        back_d = ((p.x / 0.10) ** 2 + ((p.z - 1.24) / 0.055) ** 2) ** 0.5
        t_back = (1.0 - smoothstep(0.85, 1.05, back_d)) * smoothstep(0.14, 0.20, p.y)
        col = mix_rgb(c_blk, c_wht, max(t_belly, t_face))
        return mix_rgb(col, c_cyan, t_back)

    # High-poly SUBSURF Lv2 props: glossy black sunglasses, curved orange beak, crisp crimson bowtie & scarf!
    m_shades = make_mat("peng_shades_visor", 0x090C12, metallic=0.35, roughness=0.08, coat=1.0)
    m_wht = make_mat("peng_glint", 0xFFFFFF, roughness=0.12, emission_hex=0xFFFFFF, emission_strength=0.75)
    m_beak = make_mat("peng_beak", 0xFA8A0E, roughness=0.32, coat=0.4)
    m_beak_lo = make_mat("peng_beak_lo", 0xD86804, roughness=0.40)
    m_bow = make_mat("peng_bowtie", 0xE01B38, roughness=0.44, coat=0.25)
    m_bow_hi = make_mat("peng_bowtie_hi", 0xFF3352, roughness=0.42, coat=0.25)

    # Cool shades with crisp dual anime specular glints
    b.prop_box(h + Vector((0.0, -0.205, 0.048)), (0.31, 0.042, 0.024), m_shades, "Head", bevel=0.008, subsurf=1)
    for sx in (-1, 1):
        b.prop_box(h + Vector((sx * 0.088, -0.214, 0.032)), (0.125, 0.046, 0.082), m_shades, "Head", bevel=0.018, subsurf=2)
        b.prop_box(h + Vector((sx * 0.068, -0.238, 0.052)), (0.040, 0.010, 0.018), m_wht, "Head", bevel=0.004, subsurf=1)
        b.prop_box(h + Vector((sx * 0.112, -0.238, 0.024)), (0.018, 0.008, 0.010), m_wht, "Head", bevel=0.003, subsurf=0)
    # Sculpted curved beak
    b.prop_cone(h + Vector((0.0, -0.255, -0.022)), 0.078, 0.014, 0.16, m_beak, "Head", segs=24, rot=(math.pi * 0.56, 0, 0), scale=(1.24, 0.65, 1.0), subsurf=2)
    b.prop_cone(h + Vector((0.0, -0.226, -0.055)), 0.056, 0.012, 0.115, m_beak_lo, "Head", segs=20, rot=(math.pi * 0.44, 0, 0), scale=(1.05, 0.55, 1.0), subsurf=2)
    # Iconic crimson bowtie tucked flush on front neck + sleek fluttering rear scarf tails!
    bt = anc["Chest"] + Vector((0.0, -0.222, 0.11))
    b.prop_sphere(bt, (0.040, 0.036, 0.040), m_bow_hi, "Chest")
    for sx in (-1, 1):
        b.prop_cone(bt + Vector((sx * 0.078, 0.0, 0.0)), 0.068, 0.018, 0.135, m_bow, "Chest", segs=18, rot=(0, sx * math.pi * 0.5, 0), scale=(0.58, 0.92, 1.0), subsurf=2)
    b.prop_torus(h + Vector((0.0, 0.0, -0.175)), 0.190, 0.034, m_bow, "Chest", maj_s=32, min_s=14)
    b.prop_tube([h + Vector((-0.07, 0.16, -0.17)), h + Vector((-0.13, 0.32, -0.21)), h + Vector((-0.17, 0.47, -0.28))], [0.042, 0.048, 0.022], m_bow_hi, "Chest")
    b.prop_tube([h + Vector((0.07, 0.16, -0.18)), h + Vector((0.13, 0.30, -0.24)), h + Vector((0.16, 0.42, -0.32))], [0.036, 0.042, 0.020], m_bow, "Chest")

    b.finish("Avatar0_Penguin", paint_penguin, whole_head_blend=False)
    return export_glb("avatar_0.glb", export_skins=True)


# -----------------------------------------------------------------------------
# AVATAR 1: LAUGH (Seamless Plump Pear-Shaped Yellow Smug Meme Bean!)
# -----------------------------------------------------------------------------
def build_avatar_1_laugh():
    arm, anc = load_clean_armature()
    b = OrganicAvatarBuilder(arm, anc)

    # Continuous plump pear-shaped yellow bean creature + seamless chubby arms & legs!
    b.body_loft([
        (0.75, 0.25, 0.23, -0.04),
        (0.96, 0.34, 0.31, -0.05),
        (1.18, 0.33, 0.30, -0.06),
        (1.40, 0.27, 0.25, -0.07),
        (1.62, 0.23, 0.22, -0.06),
        (1.80, 0.15, 0.15, -0.04),
    ])
    b.add_seamless_arms(r_sh=0.094, r_el=0.080, r_wr=0.056, hand_hex=0xFFE01C, num_fingers=4, hand_scale=1.05)
    b.add_seamless_legs(r_hip=0.112, r_kn=0.092, r_ank=0.078, foot_scale=(0.110, 0.152, 0.058))
    # Cute organic tuft melted right into crown!
    h = anc["Head"] + Vector((0.0, -0.03, 0.10))
    b.body_tube([h + Vector((0.0, 0.0, 0.18)), h + Vector((0.03, -0.03, 0.27)), h + Vector((0.08, 0.01, 0.31))], [0.044, 0.030, 0.014], segs=14)

    c_yel = hex_rgb_lin(0xFFE01C)
    c_soft = hex_rgb_lin(0xFFF078)
    c_gold = hex_rgb_lin(0xF0AE10)
    c_foot = hex_rgb_lin(0xE88612)

    def paint_laugh(p: Vector, _n: Vector):
        t_foot = 1.0 - smoothstep(0.095, 0.135, p.z)
        # Soft sunlit cream-yellow tummy glow (subtle & cute, NOT an awkward orange spot!)
        bd = ((p.x / 0.22) ** 2 + ((p.z - 1.12) / 0.26) ** 2) ** 0.5
        t_belly = (1.0 - smoothstep(0.65, 1.15, bd)) * smoothstep(-0.12, -0.26, p.y)
        # Warm golden-amber flank/lower-back contour shading so chase-cam silhouette pops instead of flat yellow!
        t_back_warm = smoothstep(0.06, 0.24, p.y) * (1.0 - smoothstep(0.95, 1.52, p.z))
        # Warm golden tint on top tuft & paws
        t_tuft = smoothstep(1.80, 1.90, p.z)
        t_paw = smoothstep(0.50, 0.58, abs(p.x))
        col = mix_rgb(c_yel, c_soft, t_belly * 0.65)
        col = mix_rgb(col, c_gold, max(t_tuft, t_paw * 0.6, t_back_warm * 0.36))
        return mix_rgb(col, c_foot, t_foot)

    # Mischievous smug laughing face props (SUBSURF Lv2!)
    m_dark = make_mat("laugh_dark", 0x16120B, roughness=0.14, coat=0.75)
    m_mouth = make_mat("laugh_mouth", 0x4E2E0D, roughness=0.40)
    m_wht = make_mat("laugh_white", 0xFFFFFF, roughness=0.18)
    m_glint = make_mat("laugh_glint", 0xFFFFFF, roughness=0.10, emission_hex=0xFFFFFF, emission_strength=0.65)
    m_blush = make_mat("laugh_blush", 0xFF8C36, roughness=0.48)

    # Cheeky slanted smug brows + glossy mischievous eyes with dual anime catchlights + wide cheeky grin!
    b.prop_box(h + Vector((-0.078, -0.215, 0.072)), (0.115, 0.034, 0.026), m_dark, "Head", rot=(0, -0.24, 0), bevel=0.008, subsurf=1)
    b.prop_box(h + Vector((0.082, -0.215, 0.086)), (0.115, 0.034, 0.026), m_dark, "Head", rot=(0, 0.20, 0), bevel=0.008, subsurf=1)
    for sx in (-1, 1):
        b.prop_sphere(h + Vector((sx * 0.076, -0.212, 0.028)), (0.042, 0.028, 0.034), m_dark, "Head")
        b.prop_sphere(h + Vector((sx * 0.064, -0.236, 0.040)), (0.015, 0.010, 0.015), m_glint, "Head")
        b.prop_sphere(h + Vector((sx * 0.088, -0.235, 0.016)), (0.008, 0.007, 0.008), m_glint, "Head")
        b.prop_sphere(h + Vector((sx * 0.135, -0.182, -0.018)), (0.042, 0.022, 0.028), m_blush, "Head")
    b.prop_sphere(h + Vector((0.0, -0.205, -0.068)), (0.112, 0.044, 0.056), m_mouth, "Head", rot=(0, 0.08, 0))
    b.prop_box(h + Vector((0.0, -0.234, -0.040)), (0.148, 0.026, 0.028), m_wht, "Head", rot=(0, 0.08, 0), bevel=0.009, subsurf=1)

    b.finish("Avatar1_LaughBean", paint_laugh, whole_head_blend=True)
    return export_glb("avatar_1.glb", export_skins=True)


# -----------------------------------------------------------------------------
# AVATAR 2: SHOCK CAT (Seamless Plump Fluffy Orange Tabby Cat + Tall Ears + Painted Stripes + Curled Tail!)
# -----------------------------------------------------------------------------
def build_avatar_2_shock_cat():
    arm, anc = load_clean_armature()
    b = OrganicAvatarBuilder(arm, anc)

    b.body_loft([
        (0.75, 0.24, 0.22, -0.04),
        (0.96, 0.30, 0.28, -0.04),
        (1.18, 0.29, 0.26, -0.04),
        (1.38, 0.23, 0.22, -0.04),
        (1.50, 0.19, 0.18, -0.04),
    ])
    h = anc["Head"] + Vector((0.0, 0.0, 0.12))
    b.body_sphere(h, (0.235, 0.215, 0.208))
    # Tall pointed organic cat ears fused seamlessly into skull!
    for sx in (-1, 1):
        b.body_cone(h + Vector((sx * 0.148, 0.0, 0.205)), 0.092, 0.018, 0.20, rot=(0.06, sx * 0.22, 0), scale=(0.95, 0.70, 1.0))
    # Lush curled organic cat tail fused seamlessly into rump!
    hip = anc["Hips"]
    b.body_tube(
        [
            hip + Vector((0.0, 0.14, 0.02)),
            hip + Vector((0.01, 0.32, 0.07)),
            hip + Vector((0.03, 0.46, 0.20)),
            hip + Vector((0.04, 0.50, 0.36)),
            hip + Vector((0.03, 0.43, 0.49)),
        ],
        [0.064, 0.058, 0.054, 0.050, 0.044],
        segs=16,
    )
    b.add_seamless_arms(r_sh=0.090, r_el=0.076, r_wr=0.054, hand_hex=0xFDE294, num_fingers=3, hand_scale=1.05)
    b.add_seamless_legs(r_hip=0.106, r_kn=0.086, r_ank=0.072, foot_scale=(0.102, 0.150, 0.058))

    c_fur = hex_rgb_lin(0xF5920A)
    c_cream = hex_rgb_lin(0xFDE294)
    c_stripe = hex_rgb_lin(0x883814)
    c_ear_in = hex_rgb_lin(0xFAD6A0)

    def paint_cat(p: Vector, _n: Vector):
        col = c_fur
        # Soft cream kitty belly & muzzle
        bd = ((p.x / 0.185) ** 2 + ((p.z - 1.11) / 0.25) ** 2) ** 0.5
        t_belly = (1.0 - smoothstep(0.85, 1.06, bd)) * smoothstep(-0.10, -0.20, p.y)
        md = ((p.x / 0.108) ** 2 + ((p.z - (h.z - 0.055)) / 0.078) ** 2) ** 0.5
        t_muzz = (1.0 - smoothstep(0.85, 1.08, md)) * smoothstep(-0.12, -0.18, p.y)
        # Cream kitty paws & feet
        t_paw = smoothstep(0.50, 0.57, abs(p.x))
        t_foot = 1.0 - smoothstep(0.085, 0.125, p.z)
        col = mix_rgb(col, c_cream, max(t_belly, t_muzz, t_paw, t_foot))

        # Inner ears cream-peach
        if p.z > h.z + 0.13 and abs(p.x) > 0.09 and p.y < -0.015:
            col = mix_rgb(col, c_ear_in, smoothstep(-0.015, -0.050, p.y) * (1.0 - smoothstep(h.z + 0.24, h.z + 0.28, p.z)))
        # Ear tips dark tabby brown
        if p.z > h.z + 0.255:
            col = mix_rgb(col, c_stripe, smoothstep(h.z + 0.255, h.z + 0.285, p.z))

        # SLEEK PAINTED TABBY TIGER STRIPES (100% flush in fur — NO sticking-out blocks!)
        # 3 forehead stripes
        if p.z > h.z + 0.10 and p.z < h.z + 0.23 and abs(p.x) < 0.11 and p.y < 0.08:
            st_f = max(
                1.0 - smoothstep(0.014, 0.026, abs(p.x)),
                1.0 - smoothstep(0.012, 0.024, abs(abs(p.x) - 0.062)),
            ) * smoothstep(h.z + 0.11, h.z + 0.145, p.z)
            col = mix_rgb(col, c_stripe, st_f * 0.92)
        # Back of head + back + tail smooth zebra/tabby stripes!
        if p.y > 0.12 and abs(p.x) < 0.17:
            wave = math.sin((p.z - 0.90) * 34.0)
            st_b = smoothstep(0.52, 0.78, wave) * smoothstep(0.12, 0.18, p.y) * (1.0 - smoothstep(0.12, 0.175, abs(p.x)))
            col = mix_rgb(col, c_stripe, st_b * 0.92)
        return col

    # Giant startled mint-cyan eyes + glossy pupils + dual luminous catchlights + cute red cat collar & gold bell!
    m_mint = make_mat("cat_mint", 0x8AF4E2, roughness=0.14, coat=0.85)
    m_blk = make_mat("cat_blk", 0x0B0E16, roughness=0.12, coat=0.95)
    m_wht = make_mat("cat_glint", 0xFFFFFF, roughness=0.10, emission_hex=0xFFFFFF, emission_strength=0.65)
    m_pink = make_mat("cat_nose", 0xE87A70, roughness=0.45)
    m_collar = make_mat("cat_collar", 0xDE243A, roughness=0.42, coat=0.25)
    m_bell = make_mat("cat_gold_bell", 0xF8C632, metallic=0.88, roughness=0.18, coat=0.45)

    for sx in (-1, 1):
        b.prop_sphere(h + Vector((sx * 0.088, -0.195, 0.036)), (0.058, 0.030, 0.066), m_mint, "Head")
        b.prop_sphere(h + Vector((sx * 0.088, -0.217, 0.036)), (0.028, 0.018, 0.036), m_blk, "Head")
        b.prop_sphere(h + Vector((sx * 0.072, -0.230, 0.054)), (0.015, 0.010, 0.015), m_wht, "Head")
        b.prop_sphere(h + Vector((sx * 0.102, -0.228, 0.022)), (0.008, 0.007, 0.008), m_wht, "Head")
    b.prop_sphere(h + Vector((0.0, -0.215, -0.018)), (0.022, 0.016, 0.016), m_pink, "Head")
    # Classic huge shocked gaping 'O' mouth!
    b.prop_sphere(h + Vector((0.0, -0.205, -0.088)), (0.062, 0.038, 0.074), m_blk, "Head")
    # Cute crimson cat collar + gleaming golden bell (crisp silhouette accent visible front & back!)
    b.prop_torus(h + Vector((0.0, -0.015, -0.175)), 0.178, 0.022, m_collar, "Chest", maj_s=28, min_s=12)
    b.prop_sphere(h + Vector((0.0, -0.198, -0.205)), (0.034, 0.032, 0.034), m_bell, "Chest")

    b.finish("Avatar2_ShockCat", paint_cat, whole_head_blend=False)
    return export_glb("avatar_2.glb", export_skins=True)


# -----------------------------------------------------------------------------
# AVATAR 3: NOODLE (Seamless Chubby Happy Ramen Guy + Beaming Smile + Steaming Ramen Bowl Backpack!)
# -----------------------------------------------------------------------------
def build_avatar_3_noodle():
    arm, anc = load_clean_armature()
    b = OrganicAvatarBuilder(arm, anc)

    b.body_loft([
        (0.75, 0.25, 0.23, -0.04),
        (0.98, 0.32, 0.29, -0.04),
        (1.22, 0.31, 0.27, -0.04),
        (1.42, 0.22, 0.20, -0.04),
    ])
    h = anc["Head"] + Vector((0.0, 0.0, 0.12))
    b.body_sphere(h, (0.222, 0.212, 0.212))
    b.add_seamless_arms(r_sh=0.100, r_el=0.080, r_wr=0.054, hand_hex=0xE2AE84, num_fingers=4, hand_scale=1.05)
    b.add_seamless_legs(r_hip=0.114, r_kn=0.092, r_ank=0.078, foot_scale=(0.108, 0.158, 0.062))

    c_skin = hex_rgb_lin(0xE2AE84)
    c_hair = hex_rgb_lin(0x161922)
    c_tee = hex_rgb_lin(0x246F60)
    c_pants = hex_rgb_lin(0x1F2B30)
    c_shoe = hex_rgb_lin(0x2F3442)
    c_blush = hex_rgb_lin(0xF08A72)

    def paint_noodle(p: Vector, _n: Vector):
        if p.z < 0.11:
            return c_shoe
        if p.z < 0.855:
            return mix_rgb(c_pants, c_tee, smoothstep(0.835, 0.855, p.z))
        if p.z > 1.44:
            # Chubby head: skin + neat black hair cap on top & back!
            t_hair = smoothstep(h.z + 0.055, h.z + 0.080, p.z)
            t_back_hair = smoothstep(0.015, 0.050, p.y) * smoothstep(h.z - 0.10, h.z - 0.05, p.z)
            col = mix_rgb(c_skin, c_hair, max(t_hair, t_back_hair))
            # Soft rosy cheek blush painted smoothly into skin!
            for sx in (-1.0, 1.0):
                cd = (((p.x - sx * 0.125) / 0.052) ** 2 + ((p.z - (h.z - 0.025)) / 0.036) ** 2) ** 0.5
                t_c = (1.0 - smoothstep(0.60, 1.05, cd)) * smoothstep(-0.10, -0.17, p.y)
                col = mix_rgb(col, c_blush, t_c * 0.55)
            return col
        # Emerald green short-sleeve t-shirt: ONLY forearms at arm-height (z > 1.24) turn skin-colored!
        t_skin = smoothstep(0.255, 0.285, abs(p.x)) * smoothstep(1.23, 1.28, p.z)
        return mix_rgb(c_tee, c_skin, t_skin)

    # High-poly SUBSURF Lv2 props: ramen headband + beaming happy teeth smile + steaming ramen bowl & chopsticks!
    m_band = make_mat("nood_band", 0xF8FAFC, roughness=0.52)
    m_red = make_mat("nood_red", 0xE63D22, roughness=0.38, coat=0.35)
    m_noodle = make_mat("nood_gold", 0xFCE294, roughness=0.45)
    m_stick = make_mat("nood_wood", 0xD6A26E, roughness=0.52)
    m_dark = make_mat("nood_dark", 0x12141B, roughness=0.20)
    m_mouth = make_mat("nood_mouth", 0x5E1C18, roughness=0.44)
    m_wht = make_mat("nood_white", 0xFFFFFF, roughness=0.20)

    # White headband + red emblem + fluttering tails
    b.prop_torus(h + Vector((0.0, 0.008, 0.072)), 0.215, 0.026, m_band, "Head", maj_s=32, min_s=14)
    b.prop_sphere(h + Vector((0.0, -0.222, 0.072)), (0.040, 0.024, 0.036), m_red, "Head")
    b.prop_tube([h + Vector((-0.04, 0.215, 0.075)), h + Vector((-0.11, 0.36, 0.05)), h + Vector((-0.15, 0.50, 0.01))], [0.026, 0.030, 0.014], m_band, "Head")
    b.prop_tube([h + Vector((0.04, 0.215, 0.070)), h + Vector((0.12, 0.34, 0.02)), h + Vector((0.16, 0.46, -0.04))], [0.022, 0.026, 0.012], m_band, "Head")
    # Joyful curved happy squinting eyes + wide beaming smile with clean white teeth + dangling golden noodle!
    for sx in (-1, 1):
        b.prop_tube(
            [h + Vector((sx * 0.042, -0.208, 0.012)), h + Vector((sx * 0.078, -0.214, 0.026)), h + Vector((sx * 0.114, -0.198, 0.012))],
            [0.013, 0.015, 0.013], m_dark, "Head"
        )
    b.prop_sphere(h + Vector((0.0, -0.196, -0.068)), (0.086, 0.024, 0.038), m_mouth, "Head")
    b.prop_box(h + Vector((0.0, -0.212, -0.058)), (0.138, 0.020, 0.032), m_wht, "Head", bevel=0.008, subsurf=1)
    b.prop_tube([h + Vector((0.03, -0.222, -0.082)), h + Vector((0.045, -0.240, -0.165)), h + Vector((0.025, -0.230, -0.235))], [0.014, 0.013, 0.011], m_noodle, "Head")

    # Detailed SUBSURF Ramen Bowl Backpack with golden noodles, narutomaki fishcake, scallions, steam swirls & chopsticks!
    m_naruto = make_mat("nood_naruto", 0xFF8AA8, roughness=0.42)
    m_scallion = make_mat("nood_scallion", 0x42B848, roughness=0.48)
    m_steam = make_mat("nood_steam", 0xFFFDF8, roughness=0.30, emission_hex=0xFFF9EC, emission_strength=0.42)
    bp = anc["Chest"] + Vector((0.0, 0.28, -0.04))
    b.prop_cone(bp, 0.13, 0.205, 0.22, m_red, "Chest", segs=28, subsurf=1, edge_split_deg=55.0)
    b.prop_torus(bp + Vector((0.0, 0.0, 0.108)), 0.202, 0.026, m_wht, "Chest", maj_s=32, min_s=14)
    b.prop_sphere(bp + Vector((0.0, 0.0, 0.112)), (0.170, 0.170, 0.075), m_noodle, "Chest")
    # Cute pink-and-white Narutomaki fishcake disc & emerald scallion slices on top of noodles!
    b.prop_cone(bp + Vector((-0.065, 0.045, 0.168)), 0.048, 0.048, 0.016, m_wht, "Chest", segs=18, rot=(0.24, -0.22, 0), subsurf=0)
    b.prop_cone(bp + Vector((-0.065, 0.049, 0.174)), 0.026, 0.026, 0.010, m_naruto, "Chest", segs=16, rot=(0.24, -0.22, 0), subsurf=0)
    for sc_off in ((0.032, 0.065, 0.178), (-0.012, -0.035, 0.184), (0.062, -0.020, 0.172)):
        b.prop_torus(bp + Vector(sc_off), 0.018, 0.007, m_scallion, "Chest", maj_s=14, min_s=8)
    # Two stylized cozy BOTW cream steam wisps curling above the hot ramen bowl!
    b.prop_tube(
        [bp + Vector((-0.04, 0.02, 0.22)), bp + Vector((-0.07, 0.04, 0.30)), bp + Vector((-0.02, 0.02, 0.37))],
        [0.016, 0.022, 0.010], m_steam, "Chest", segs=10, subsurf=1
    )
    b.prop_tube(
        [bp + Vector((0.05, 0.01, 0.24)), bp + Vector((0.08, 0.03, 0.31)), bp + Vector((0.04, 0.01, 0.38))],
        [0.013, 0.018, 0.008], m_steam, "Chest", segs=10, subsurf=1
    )
    b.prop_cone(bp + Vector((0.10, 0.02, 0.24)), 0.015, 0.007, 0.36, m_stick, "Chest", segs=16, rot=(0.10, 0.26, 0), subsurf=0)
    b.prop_cone(bp + Vector((0.16, -0.01, 0.22)), 0.015, 0.007, 0.34, m_stick, "Chest", segs=16, rot=(0.04, 0.40, 0), subsurf=0)

    b.finish("Avatar3_Noodle", paint_noodle, whole_head_blend=False)
    return export_glb("avatar_3.glb", export_skins=True)


# -----------------------------------------------------------------------------
# AVATAR 4: LOG — TUNG TUNG TUNG SAHUR! (Seamless Sculpted Wooden Log + Mismatched Eyes + Stick Limbs + Bat!)
# -----------------------------------------------------------------------------
def build_avatar_4_log():
    arm, anc = load_clean_armature()
    b = OrganicAvatarBuilder(arm, anc)

    # ONE CONTINUOUS ORGANIC SCULPTED WOODEN LOG TRUNK + jagged natural crown + stick arms/legs!
    b.body_loft([
        (0.75, 0.215, 0.205, -0.04),
        (1.02, 0.225, 0.215, -0.04),
        (1.28, 0.228, 0.218, -0.04),
        (1.56, 0.232, 0.220, -0.04),
        (1.84, 0.228, 0.215, -0.04),
        (1.96, 0.205, 0.195, -0.04),
    ], segs=28)
    # Natural splintered bark peaks fused organically into the log crown!
    for sx, sy, h_t in ((-0.12, -0.02, 0.12), (0.02, 0.06, 0.15), (0.13, -0.05, 0.11), (-0.04, -0.12, 0.09)):
        b.body_sphere(Vector((sx, sy, 1.98 + h_t * 0.22)), (0.052, 0.048, h_t * 0.65))
    b.add_seamless_arms(r_sh=0.050, r_el=0.044, r_wr=0.038, hand_hex=0xB85C22, num_fingers=3, hand_scale=0.92)
    b.add_seamless_legs(r_hip=0.056, r_kn=0.050, r_ank=0.044, foot_scale=(0.088, 0.155, 0.044))

    c_bark = hex_rgb_lin(0xC96626)
    c_groove = hex_rgb_lin(0x7B350F)
    c_ring = hex_rgb_lin(0xEBB876)
    c_core = hex_rgb_lin(0xC8803F)
    c_limb = hex_rgb_lin(0x9E4B18)

    def paint_log(p: Vector, n: Vector):
        # Pale annual-ring cut-wood top!
        if p.z > 1.92 and n.z > 0.45:
            rr = ((p.x) ** 2 + (p.y + 0.04) ** 2) ** 0.5
            ring_w = 0.5 + 0.5 * math.sin(rr * 85.0)
            return mix_rgb(c_core, c_ring, smoothstep(0.06, 0.12, rr) * (0.65 + 0.35 * ring_w))
        # Wooden stick arms & legs slightly richer walnut tone
        if abs(p.x) > 0.24 or p.z < 0.74:
            return c_limb
        # Organic fluted bark grain wrapping cleanly around trunk (smooth front face for meme eyes!)
        ang = math.atan2(p.y + 0.04, p.x)
        grain = 0.5 + 0.5 * math.sin(ang * 10.0 + math.sin(p.z * 5.0) * 0.4)
        front_clear = smoothstep(-0.14, -0.22, p.y) * smoothstep(1.34, 1.46, p.z) * (1.0 - smoothstep(1.74, 1.84, p.z))
        t_gr = smoothstep(0.62, 0.88, grain) * (1.0 - front_clear)
        return mix_rgb(c_bark, c_groove, t_gr * 0.72)

    # Iconic giant mismatched blue & gold eyes + dual luminous catchlights + high-craft slung slugger bat!
    m_eye_l = make_mat("log_eye_blue", 0x9AD8F2, roughness=0.12, coat=0.95)
    m_eye_r = make_mat("log_eye_gold", 0xFAD624, roughness=0.12, coat=0.95)
    m_blk = make_mat("log_blk", 0x0C0E14, roughness=0.12, coat=0.9)
    m_wht = make_mat("log_glint", 0xFFFFFF, roughness=0.10, emission_hex=0xFFFFFF, emission_strength=0.65)
    m_bat = make_mat("log_bat", 0xDF944A, roughness=0.44, coat=0.35)
    m_bat_grip = make_mat("log_bat_grip", 0x241E28, roughness=0.72)
    m_bat_tape = make_mat("log_bat_tape", 0xDF283E, roughness=0.58)
    m_bat_steel = make_mat("log_bat_metal_steel", 0x3A4456, metallic=0.86, roughness=0.26)
    m_bat_spike = make_mat("log_bat_metal_chrome", 0xDCE6F4, metallic=0.94, roughness=0.16)
    m_bat_gold = make_mat("log_bat_gold", 0xF4BA30, metallic=0.88, roughness=0.22)

    fy = -0.242
    b.prop_sphere(Vector((-0.088, fy, 1.62)), (0.074, 0.046, 0.078), m_eye_l, "Head")
    b.prop_sphere(Vector((0.088, fy, 1.62)), (0.074, 0.046, 0.078), m_eye_r, "Head")
    b.prop_sphere(Vector((-0.088, fy - 0.038, 1.62)), (0.032, 0.020, 0.036), m_blk, "Head")
    b.prop_sphere(Vector((0.088, fy - 0.038, 1.62)), (0.032, 0.020, 0.036), m_blk, "Head")
    b.prop_sphere(Vector((-0.074, fy - 0.054, 1.64)), (0.015, 0.010, 0.015), m_wht, "Head")
    b.prop_sphere(Vector((0.102, fy - 0.054, 1.64)), (0.015, 0.010, 0.015), m_wht, "Head")
    b.prop_sphere(Vector((-0.102, fy - 0.052, 1.602)), (0.008, 0.007, 0.008), m_wht, "Head")
    b.prop_sphere(Vector((0.074, fy - 0.052, 1.602)), (0.008, 0.007, 0.008), m_wht, "Head")
    # Expressive curved cheeky grin with subtle wooden teeth!
    b.prop_tube(
        [Vector((-0.11, fy + 0.01, 1.46)), Vector((-0.05, fy - 0.015, 1.43)), Vector((0.05, fy - 0.015, 1.43)), Vector((0.11, fy + 0.01, 1.46))],
        [0.026, 0.034, 0.034, 0.026], m_blk, "Head"
    )
    # High-craft slugger baseball bat slung diagonally across back (wrapped grip, gold pommel, riveted steel bands & spikes!)
    bat_p0 = anc["Chest"] + Vector((-0.26, 0.25, -0.24))
    bat_p1 = anc["Chest"] + Vector((0.36, 0.29, 0.34))
    bat_dir = (bat_p1 - bat_p0).normalized()
    bat_u = bat_dir.cross(Vector((0.0, 1.0, 0.0))).normalized()
    bat_v = bat_dir.cross(bat_u).normalized()
    b.prop_tube(
        [bat_p0, bat_p0.lerp(bat_p1, 0.16), bat_p0.lerp(bat_p1, 0.36), bat_p0.lerp(bat_p1, 0.72), bat_p1],
        [0.042, 0.028, 0.036, 0.076, 0.082], m_bat, "Chest", segs=22, subsurf=1
    )
    # Leather grip + crimson wrap stripes + gold pommel cap & ferrule!
    b.prop_tube([bat_p0, bat_p0.lerp(bat_p1, 0.25)], [0.044, 0.031], m_bat_grip, "Chest", segs=18, subsurf=0)
    for t_w in (0.07, 0.14, 0.21):
        b.prop_tube([bat_p0.lerp(bat_p1, t_w - 0.018), bat_p0.lerp(bat_p1, t_w + 0.018)], [0.037, 0.035], m_bat_tape, "Chest", segs=16, subsurf=0)
    b.prop_sphere(bat_p0 - bat_dir * 0.012, (0.044, 0.044, 0.044), m_bat_gold, "Chest", segs=16, rings=10)
    b.prop_tube([bat_p0.lerp(bat_p1, 0.24), bat_p0.lerp(bat_p1, 0.28)], [0.036, 0.038], m_bat_gold, "Chest", segs=16, subsurf=0)
    # Twin forged steel bands + radiating spikes around the sweet-spot barrel (immediately readable from chase cam!)
    for t_b, rb_s in ((0.64, 0.075), (0.86, 0.084)):
        bc = bat_p0.lerp(bat_p1, t_b)
        b.prop_tube([bc - bat_dir * 0.032, bc + bat_dir * 0.032], [rb_s, rb_s], m_bat_steel, "Chest", segs=20, subsurf=0)
        for sk in range(4):
            sa = (math.pi * 0.5) * sk + (0.4 if t_b < 0.75 else 1.2)
            sdir = (bat_u * math.cos(sa) + bat_v * math.sin(sa)).normalized()
            b.prop_tube([bc + sdir * (rb_s - 0.006), bc + sdir * (rb_s + 0.056)], [0.014, 0.0025], m_bat_spike, "Chest", segs=8, subsurf=0)

    b.finish("Avatar4_TungTungLog", paint_log, whole_head_blend=True)
    return export_glb("avatar_4.glb", export_skins=True)


# -----------------------------------------------------------------------------
# AVATAR 5: WHAT? (问号人 — Faithful 3-View Toddler Sculpt: Chubby Domed Buzzcut Head,
#           Knitted Furrowed Brows, Squinting Suspicious Eyes, Cute Button Nose, Protruding
#           Pouty Downturned Lips, Prominent Toddler Ears, Dark Charcoal Fleece Zip-Up Hoodie
#           with Draped Hood, Silver Metal Zipper, White Chest Lettering, Kangaroo Pockets &
#           Grey Piping, Red Crew-Neck Tee w/ Yellow Graphic Stripe, Charcoal Jogger Sweatpants,
#           and Chunky White & Light-Grey Sneakers!)
# -----------------------------------------------------------------------------
def _build_what_sculpted_head(arm: bpy.types.Object, anc: dict[str, Vector], h: Vector) -> tuple[bpy.types.Object, callable]:
    """
    Creates a pole-free high-resolution sculpted toddler head + ears + neck mesh (`Avatar5_What_Head`)
    with face-concentrated topology, true 3D facial anatomy matching the 3-view turnaround,
    and smooth vertex colors (warm toddler peach skin, rosy cheeks, brow furrow/lip crease shading,
    and soft feathered buzzcut hair fade).
    Returns (head_obj, eval_head_surface_fn).
    """
    inv_arm = arm.matrix_world.inverted()
    # Upright oval-rounded toddler cranium (matching exact Front/Side/Back 3-view ratio!)
    rx_base, ry_base, rz_base = 0.194, 0.204, 0.226

    def gauss(dx: float, dz: float, sx: float, sz: float) -> float:
        return math.exp(-0.5 * ((dx / sx) ** 2 + (dz / sz) ** 2))

    def eval_hairline_z(ux: float, uy: float) -> float:
        """
        Smooth continuous buzzcut hairline height in normalized sphere Z (`uz`) around the head:
          - Front (-Y): high gently curved toddler forehead hairline (~0.45), slight temple rise (~0.50)
          - Side (|ux| ~ 1, near ears): sweeps smoothly down to neat sideburn in front of ear (~0.02),
            arches cleanly just over the ear (~0.10), then drops smoothly behind ear to lower nape (-0.58)
          - Back (+Y): even rounded low buzzcut nape (~-0.58)
        """
        ax = abs(ux)
        # Front-to-back smooth angular azimuth around vertical Z axis: 0 = front (-Y), pi = back (+Y)
        az = math.atan2(ax, -uy)  # [0, pi]
        # Piecewise smooth cosine/smoothstep hairline curve vs azimuth:
        # az=0.00 (center forehead): +0.44
        # az=0.55 (temple corner):   +0.49
        # az=1.18 (sideburn front of ear): +0.02
        # az=1.52 (directly above ear): +0.08
        # az=1.95 (behind ear):      -0.46
        # az=3.14 (center back nape): -0.58
        t_temple = math.exp(-((az - 0.52) / 0.28) ** 2)
        t_side = smoothstep(0.72, 1.24, az)
        t_ear_arch = math.exp(-((az - 1.54) / 0.24) ** 2)
        t_back = smoothstep(1.56, 2.20, az)
        hl = 0.44 + 0.055 * t_temple - 0.44 * t_side + 0.095 * t_ear_arch - 0.58 * t_back
        return hl

    def eval_head_point(u_in: Vector) -> Vector:
        ux, uy, uz = u_in.x, u_in.y, u_in.z

        x = ux * rx_base
        y = uy * ry_base
        z = uz * rz_base

        # 1) High broad domed toddler forehead (Front & Side views!)
        forehead_m = smoothstep(0.08, 0.62, uz) * smoothstep(0.35, -0.35, uy)
        x *= 1.0 + 0.048 * forehead_m * (1.0 - smoothstep(0.72, 0.98, uz))
        y -= 0.014 * forehead_m * math.exp(-((uz - 0.36) / 0.36) ** 2) * max(0.0, -uy)
        z += 0.008 * smoothstep(0.45, 0.95, uz)

        # 2) Natural plump toddler cheeks — soft rounded fullness (NOT balloon-wide hamster pouches!)
        cheek_side = (
            math.exp(-((abs(ux) - 0.68) / 0.32) ** 2)
            * math.exp(-((uz + 0.24) / 0.28) ** 2)
            * smoothstep(0.35, -0.25, uy)
        )
        x += math.copysign(0.011 * cheek_side, ux) if abs(ux) > 1e-4 else 0.0
        y -= 0.014 * cheek_side

        cheek_front = (
            (gauss(ux - 0.40, uz + 0.22, 0.24, 0.22) + gauss(ux + 0.40, uz + 0.22, 0.24, 0.22))
            * smoothstep(0.10, -0.45, uy)
        )
        y -= 0.015 * cheek_front

        # 3) Smooth soft toddler jaw & chubby lower chin contour (graceful oval taper!)
        chin_taper = smoothstep(-0.35, -0.92, uz)
        x *= 1.0 - 0.17 * chin_taper
        # Soft tucked chin underside blending smoothly into toddler neck
        if uz < -0.78:
            z += 0.014 * smoothstep(-0.78, -1.0, uz)

        # 4) Full rounded toddler occiput (back of skull) + neat nape curve
        occiput = smoothstep(0.15, 0.82, uy) * math.exp(-((uz - 0.08) / 0.46) ** 2)
        y += 0.014 * occiput
        nape_in = smoothstep(0.22, 0.78, uy) * smoothstep(-0.40, -0.82, uz)
        y -= 0.022 * nape_in

        # 5) Subtle +2mm tactile buzzcut cap volume smoothly following hairline
        hl_z = eval_hairline_z(ux, uy)
        hair_cap = smoothstep(hl_z - 0.05, hl_z + 0.08, uz)
        x += ux * 0.0022 * hair_cap
        y += uy * 0.0022 * hair_cap
        z += uz * 0.0022 * hair_cap

        # 6) Sculpted Front Facial Anatomy (STRICTLY on front face uy < -0.22!)
        fm = smoothstep(-0.20, -0.58, uy)
        if fm > 0.001:
            fx = ux
            fz = uz

            # (a) Knitted furrowed brow ridges dipping DOWN toward nose bridge (八字皱眉)
            brow_z_l = 0.048 + 0.140 * clamp01((abs(fx) - 0.06) / 0.34) - 0.03 * smoothstep(0.34, 0.50, abs(fx))
            brow_ridge = (
                math.exp(-((fz - brow_z_l) / 0.052) ** 2)
                * smoothstep(0.035, 0.095, abs(fx))
                * (1.0 - smoothstep(0.36, 0.52, abs(fx)))
            )
            y -= 0.0115 * brow_ridge * fm

            # (b) Vertical glabella frown cleft + twin knitted vertical frown folds ("川" frown!)
            glab_cleft = gauss(fx, fz - 0.060, 0.030, 0.080)
            glab_knits = gauss(abs(fx) - 0.068, fz - 0.068, 0.028, 0.072)
            y += 0.0080 * glab_cleft * fm
            y -= 0.0060 * glab_knits * fm

            # (c) Gentle orbital recesses + hooded squinting upper eyelid + puffy squint lower bag (卧蚕)
            eye_sock = gauss(abs(fx) - 0.285, fz + 0.032, 0.118, 0.064)
            y += 0.0135 * eye_sock * fm
            upper_lid = gauss(abs(fx) - 0.285, fz - 0.018, 0.110, 0.028)
            y -= 0.0080 * upper_lid * fm
            lower_bag = gauss(abs(fx) - 0.295, fz + 0.098, 0.125, 0.042)
            y -= 0.0105 * lower_bag * fm

            # (d) Soft rounded toddler button nose (pug dome tip — NOT pointy cone!)
            nose_bridge = gauss(fx, fz + 0.115, 0.068, 0.088)
            # Soft broad rounded dome nose tip using quartic-blended Gaussian so profile tip is ROUND!
            nr2 = (fx / 0.095) ** 2 + ((fz + 0.215) / 0.078) ** 2
            nose_dome = math.exp(-0.5 * (nr2 ** 1.25))
            nostril_wings = gauss(abs(fx) - 0.096, fz + 0.236, 0.048, 0.038)
            nostril_under = gauss(abs(fx) - 0.052, fz + 0.275, 0.026, 0.018)
            y -= (0.009 * nose_bridge + 0.0235 * nose_dome + 0.0125 * nostril_wings) * fm
            y += 0.0065 * nostril_under * fm

            # (e) Iconic PROTRUDING POUTY DOWNTURNED LIPS ("委屈撇嘴 / 嘟嘴" — Front & Side views!)
            # Full soft oral mound so lips jut forward smoothly from cheeks in Side profile
            muzzle = gauss(fx, fz + 0.400, 0.225, 0.135)
            y -= 0.0155 * muzzle * fm

            philtrum = gauss(fx, fz + 0.308, 0.036, 0.036)
            y += 0.0040 * philtrum * fm

            # Wider, unmistakable inverted-U downturned frown curve z_m(fx) (`︵`)!
            fx_c = max(-0.26, min(0.26, fx))
            z_m = -0.376 - 1.24 * (fx_c * fx_c)
            mouth_w = math.exp(-((fx / 0.205) ** 4))

            # Full soft protruding upper lip cushion (rounded in Side view!)
            up_lip = math.exp(-((fz - (z_m + 0.032)) / 0.036) ** 2) * mouth_w
            y -= 0.0195 * up_lip * fm

            # Clean downturned frown seam crease + downturned corner dimples (soft enough in Side view so no beak!)
            m_seam = math.exp(-((fz - z_m) / 0.0135) ** 2) * math.exp(-((fx / 0.220) ** 4))
            m_corners = gauss(abs(fx) - 0.205, fz - (z_m - 0.008), 0.042, 0.034)
            y += (0.0075 * m_seam + 0.0068 * m_corners) * fm

            # Plump protruding pouty LOWER lip pillow kissing right beneath upper lip (true toddler double-lip pout!)
            lo_lip = math.exp(-((fz - (z_m - 0.032)) / 0.042) ** 2) * math.exp(-((fx / 0.185) ** 4))
            y -= 0.0235 * lo_lip * fm

            # Clear concave mentolabial dip beneath lower lip + full cute rounded toddler chin!
            chin_crease = gauss(fx, fz + 0.505, 0.145, 0.036)
            chin_button = gauss(fx, fz + 0.610, 0.170, 0.105)
            y += 0.0105 * chin_crease * fm
            y -= 0.0205 * chin_button * fm

        return h + Vector((x, y, z))

    # Build pole-free high-res subdivided cube-sphere (`cuts=18` -> ~4,400 smooth face-concentrated tris!)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    bmesh.ops.subdivide_edges(bm, edges=list(bm.edges), cuts=18, use_grid_fill=True)

    for v in bm.verts:
        u = v.co.normalized()
        theta = math.acos(max(-1.0, min(1.0, -u.y)))
        if 1e-5 < theta < math.pi - 1e-5:
            theta_new = theta - 0.22 * math.sin(theta)
            scale_xz = math.sin(theta_new) / math.sin(theta)
            u = Vector((u.x * scale_xz, -math.cos(theta_new), u.z * scale_xz)).normalized()
        v.co = eval_head_point(u)

    # Short, thick chubby toddler neck nestled deep inside the red crew-neck & charcoal hood collar!
    neck_rings = [
        (1.365, 0.128, 0.122, -0.028),
        (1.415, 0.122, 0.118, -0.030),
        (1.460, 0.120, 0.116, -0.032),
        (1.505, 0.126, 0.120, -0.034),
    ]
    n_seg = 28
    n_rows = []
    for zn, rxn, ryn, yn in neck_rings:
        row = []
        for k in range(n_seg):
            a = (2.0 * math.pi * k) / n_seg
            row.append(bm.verts.new((math.cos(a) * rxn, yn + math.sin(a) * ryn, zn)))
        n_rows.append(row)
    for r in range(len(n_rows) - 1):
        for k in range(n_seg):
            k2 = (k + 1) % n_seg
            bm.faces.new((n_rows[r][k], n_rows[r][k2], n_rows[r + 1][k2], n_rows[r + 1][k]))

    # Sculpted prominent toddler ears (C-curved helix rim + recessed inner concha + soft earlobe!)
    ear_vert_indices: set[int] = set()
    for sgn in (-1.0, 1.0):
        bm_e = bmesh.new()
        bmesh.ops.create_uvsphere(bm_e, u_segments=20, v_segments=14, radius=1.0)
        for ev in bm_e.verts:
            ex, ey, ez = ev.co.x, ev.co.y, ev.co.z
            w_z = 1.0 + 0.22 * smoothstep(-0.4, 0.6, ez) - 0.12 * smoothstep(0.65, 1.0, ez)
            px = ex * 0.017
            py = ey * 0.037 * w_z
            pz = ez * 0.055
            r_ear = math.hypot((ey + 0.12) / 0.62, (ez + 0.04) / 0.66)
            if sgn * ex > 0.05:
                bowl = (1.0 - smoothstep(0.35, 0.80, r_ear)) * smoothstep(0.05, 0.55, sgn * ex)
                rim = math.exp(-((r_ear - 0.90) / 0.20) ** 2) * smoothstep(0.0, 0.5, sgn * ex) * smoothstep(-0.6, 0.4, ey)
                px += sgn * (0.0055 * rim - 0.011 * bowl)
            py += 0.010 * max(0.0, sgn * ex)
            ev.co = Vector((px, py, pz))
        ear_m = (
            Matrix.Translation(h + Vector((sgn * 0.194, 0.014, -0.026)))
            @ Euler((0.06, -sgn * 0.06, sgn * 0.36), "XYZ").to_matrix().to_4x4()
        )
        bmesh.ops.transform(bm_e, matrix=ear_m, verts=bm_e.verts)
        bmesh.ops.recalc_face_normals(bm_e, faces=bm_e.faces)
        ev_map = {}
        for ev in bm_e.verts:
            nv = bm.verts.new(ev.co)
            ev_map[ev.index] = nv
        bm.verts.ensure_lookup_table()
        for nv in ev_map.values():
            ear_vert_indices.add(nv.index)
        for ef in bm_e.faces:
            try:
                bm.faces.new([ev_map[ev.index] for ev in ef.verts])
            except ValueError:
                pass
        bm_e.free()

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.verts.index_update()
    # Preserve exact ear vertex mask after triangulation via spatial tagging on original ear vert indices
    ear_flag_mask = [v.index in ear_vert_indices for v in bm.verts]

    head_mesh = bpy.data.meshes.new("Avatar5_What_HeadMesh")
    bm.to_mesh(head_mesh)
    bm.free()
    set_smooth_all(head_mesh, True)

    world_cos = [v.co.copy() for v in head_mesh.vertices]
    world_nrms = [v.normal.copy() for v in head_mesh.vertices]

    # Authentic warm East-Asian toddler skin & cool-charcoal velvety buzzcut shading!
    c_skin = hex_rgb_lin(0xE1A585)       # Healthy warm toddler peach-tan base (matching 3-view!)
    c_skin_hi = hex_rgb_lin(0xF0BF9F)    # Soft sunlit forehead / nose / cheek highlight
    c_skin_sh = hex_rgb_lin(0xAE6E51)    # Warm anatomical crease / under-eye / under-chin shade
    c_blush = hex_rgb_lin(0xD8745E)      # Natural rosy toddler cheeks & subtle nose warmth
    c_lip = hex_rgb_lin(0xC57061)        # Soft rosy-peach pouty lips
    c_mouth_ln = hex_rgb_lin(0x5E2E22)   # Crisp dark downturned frown crease line (`︵`)
    c_scalp_fade = hex_rgb_lin(0x94796B) # Soft buzzcut temple skin-hair fade
    c_hair_mid = hex_rgb_lin(0x443F3E)   # Short buzzed cool charcoal-taupe sides
    c_hair_dk = hex_rgb_lin(0x232020)    # Dense buzzcut crown & upper back deep charcoal

    def paint_head(vi: int, p: Vector, n: Vector) -> tuple[float, float, float]:
        d = p - h
        u = Vector((d.x / rx_base, d.y / ry_base, d.z / rz_base))
        ul = u.length or 1.0
        ux, uy, uz = u.x / ul, u.y / ul, u.z / ul

        # Neck shading below jaw
        if p.z < h.z - 0.180 and not ear_flag_mask[vi]:
            t_neck_ao = smoothstep(h.z - 0.25, h.z - 0.175, p.z)
            return mix_rgb(c_skin_sh, c_skin, 0.44 + 0.42 * t_neck_ao)

        # Base warm toddler skin with gentle upper-plane highlight
        col = mix_rgb(c_skin, c_skin_hi, smoothstep(-0.1, 0.72, n.z) * 0.28)

        # ONLY true ear geometry gets ear shading (ZERO bald square cutout on skull behind ear!)
        if ear_flag_mask[vi]:
            t_ear_w = smoothstep(0.185, 0.212, abs(d.x))
            col = mix_rgb(col, c_blush, t_ear_w * 0.26)
            t_bowl = smoothstep(0.018, -0.016, d.y - 0.014) * (1.0 - smoothstep(0.018, 0.042, abs(d.z + 0.026)))
            col = mix_rgb(col, c_skin_sh, t_bowl * 0.56)
            return col

        # Front face shading (rosy cheeks, knitted frown lines, squint fold, button nose, downturned pout!)
        fm = smoothstep(-0.20, -0.58, uy)
        if fm > 0.001:
            fx, fz = ux, uz
            # Warm rosy cheek apples + cute slight rosy nose tip
            t_chk = (gauss(fx - 0.38, fz + 0.21, 0.22, 0.18) + gauss(fx + 0.38, fz + 0.21, 0.22, 0.18)) * fm
            t_nose_r = gauss(fx, fz + 0.215, 0.075, 0.058) * fm
            col = mix_rgb(col, c_blush, clamp01(t_chk * 0.48 + t_nose_r * 0.24))

            # Clear knitted glabella frown crease shadow right between inner brows ("||")
            t_frown = (gauss(fx, fz - 0.052, 0.032, 0.082) + 0.52 * gauss(abs(fx) - 0.074, fz - 0.062, 0.024, 0.062)) * fm
            col = mix_rgb(col, c_skin_sh, clamp01(t_frown * 0.56))

            # Natural squinting eyelid shadow & lower cheek squint crease
            t_orb = gauss(abs(fx) - 0.285, fz + 0.028, 0.118, 0.062) * fm
            t_bag_sh = gauss(abs(fx) - 0.295, fz + 0.132, 0.105, 0.026) * fm
            col = mix_rgb(col, c_skin_sh, clamp01(t_orb * 0.36 + t_bag_sh * 0.28))

            # Warm nostril openings & under-nose tip shadow (crisp front-view nose read!)
            t_nose_sh = gauss(fx, fz + 0.268, 0.090, 0.026) * fm
            t_nostril = gauss(abs(fx) - 0.050, fz + 0.258, 0.022, 0.015) * fm
            col = mix_rgb(col, c_skin_sh, clamp01(t_nose_sh * 0.46))
            col = mix_rgb(col, c_mouth_ln, clamp01(t_nostril * 0.42))

            # Downturned pouty lips (`︵`) + crisp darker frown seam + chin dimple shadow!
            fx_c = max(-0.26, min(0.26, fx))
            z_m = -0.376 - 1.24 * (fx_c * fx_c)
            mouth_w = math.exp(-((fx / 0.205) ** 4))
            t_lip = (
                math.exp(-((fz - (z_m + 0.032)) / 0.034) ** 2) * mouth_w
                + math.exp(-((fz - (z_m - 0.040)) / 0.040) ** 2) * math.exp(-((fx / 0.180) ** 4))
            ) * fm
            col = mix_rgb(col, c_lip, clamp01(t_lip * 0.66))

            t_seam = math.exp(-((fz - z_m) / 0.0165) ** 2) * math.exp(-((fx / 0.220) ** 4)) * fm
            t_corner = gauss(abs(fx) - 0.205, fz - (z_m - 0.010), 0.044, 0.034) * fm
            col = mix_rgb(col, c_mouth_ln, clamp01(t_seam * 0.90 + t_corner * 0.56))

            # Mentolabial dimple crease right beneath pouty lower lip
            t_chin_sh = gauss(fx, fz + 0.528, 0.135, 0.036) * fm
            col = mix_rgb(col, c_skin_sh, t_chin_sh * 0.52)

        # Ultra-clean, smooth feathered cool-charcoal toddler buzzcut ("青皮寸头" — ZERO square cutouts!)
        hl_z = eval_hairline_z(ux, uy)
        t_hair_edge = smoothstep(hl_z - 0.070, hl_z + 0.100, uz)
        if t_hair_edge > 0.004:
            t_back_dense = smoothstep(-0.22, 0.65, uy)
            t_top_dense = smoothstep(0.22, 0.85, uz)
            t_temple_fade = smoothstep(0.38, 0.88, abs(ux)) * smoothstep(0.30, -0.22, uy) * (1.0 - smoothstep(0.34, 0.72, uz))
            # Subtle crown top velvety light catch (matches exact 3-view photo buzzcut!)
            t_crown_sheen = math.exp(-((ux / 0.48) ** 2 + ((uz - 0.78) / 0.28) ** 2)) * 0.22
            # Very gentle micro buzzcut mottling (±4% only, zero aliasing!)
            fuzz = 0.04 * math.sin(p.x * 95.0 + p.z * 83.0) * math.cos(p.y * 89.0)
            t_dense = clamp01(0.46 + 0.34 * t_back_dense + 0.24 * t_top_dense - 0.34 * t_temple_fade - t_crown_sheen + fuzz)
            hair_col = mix_rgb(c_hair_mid, c_hair_dk, t_dense)
            hair_col = mix_rgb(c_scalp_fade, hair_col, smoothstep(0.05, 0.70, t_hair_edge))
            col = mix_rgb(col, hair_col, t_hair_edge * (0.93 - 0.14 * t_temple_fade))

        return col

    vcol_layer = head_mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
    vert_rgbs = []
    for vi, (p, n) in enumerate(zip(world_cos, world_nrms)):
        r, g, b_c = paint_head(vi, p, n)
        ao = 0.94 + 0.08 * clamp01(n.z * 0.5 + 0.5)
        if p.z < h.z - 0.145 and n.z < -0.22:
            ao *= 0.86
        vert_rgbs.append((clamp01(r * ao), clamp01(g * ao), clamp01(b_c * ao)))

    for poly in head_mesh.polygons:
        for li in poly.loop_indices:
            vi = head_mesh.loops[li].vertex_index
            cr, cg, cb = vert_rgbs[vi]
            vcol_layer.data[li].color = (cr, cg, cb, 1.0)

    mat_head = make_vcol_mat("Avatar5_What_HeadSkinMat", roughness=0.74, coat=0.04)
    head_mesh.materials.clear()
    head_mesh.materials.append(mat_head)

    head_mesh.transform(inv_arm)
    head_mesh.update()

    head_obj = bpy.data.objects.new("Avatar5_What_Head", head_mesh)
    bpy.context.scene.collection.objects.link(head_obj)
    head_obj.parent = arm

    vg_head = head_obj.vertex_groups.new(name="Head")
    vg_chest = head_obj.vertex_groups.new(name="Chest")
    for vi, p in enumerate(world_cos):
        if p.z >= 1.460:
            vg_head.add([vi], 1.0, "REPLACE")
        elif p.z <= 1.390:
            vg_chest.add([vi], 1.0, "REPLACE")
        else:
            t_h = smoothstep(1.390, 1.460, p.z)
            vg_head.add([vi], t_h, "REPLACE")
            vg_chest.add([vi], 1.0 - t_h, "REPLACE")

    hmod = head_obj.modifiers.new("Armature", "ARMATURE")
    hmod.object = arm
    return head_obj, eval_head_point


def build_avatar_5_what():
    arm, anc = load_clean_armature()
    b = OrganicAvatarBuilder(arm, anc)

    # -------------------------------------------------------------------------
    # 1) SEAMLESS COZY CHARCOAL ZIP-UP HOODIE + FULL BAGGY JOGGER SWEATPANTS + CHUNKY SNEAKERS
    #    Natural toddler Side-View flow: gentle little front tummy, trim back, smooth seat/hips,
    #    fuller elliptical sweatpants legs (expanded in Y & outer-X while keeping clean inseam gap!)
    # -------------------------------------------------------------------------
    torso_prof = [
        (0.73, 0.214, 0.172, -0.042),  # hip / pelvis seat blending smoothly into full sweatpants!
        (0.82, 0.236, 0.194, -0.048),  # ribbed hoodie waistband transition
        (0.94, 0.258, 0.216, -0.056),  # cozy hoodie lower pouch & cute toddler belly curve
        (1.08, 0.262, 0.220, -0.058),  # fullest front tummy / pocket zone (Side view!)
        (1.22, 0.254, 0.208, -0.048),  # full chest (lettering & V-collar base)
        (1.34, 0.240, 0.186, -0.038),  # cozy hoodie shoulders
        (1.42, 0.182, 0.154, -0.030),  # shoulder slope into hood collar
        (1.46, 0.132, 0.124, -0.026),  # collar base
    ]
    b.body_loft(torso_prof, segs=32)

    def sample_torso(z: float) -> tuple[float, float, float]:
        if z <= torso_prof[0][0]:
            _, rx, ry, yo = torso_prof[0]
            return rx, ry, yo
        if z >= torso_prof[-1][0]:
            _, rx, ry, yo = torso_prof[-1]
            return rx, ry, yo
        for i in range(len(torso_prof) - 1):
            z0, rx0, ry0, y0 = torso_prof[i]
            z1, rx1, ry1, y1 = torso_prof[i + 1]
            if z0 <= z <= z1:
                t = (z - z0) / max(1e-5, z1 - z0)
                return rx0 + (rx1 - rx0) * t, ry0 + (ry1 - ry0) * t, y0 + (y1 - y0) * t
        _, rx, ry, yo = torso_prof[-1]
        return rx, ry, yo

    def torso_front_y(x: float, z: float, shrink: float = 0.968) -> float:
        rx, ry, yo = sample_torso(z)
        rx *= shrink
        ry *= shrink
        nx = max(-0.98, min(0.98, x / max(1e-4, rx)))
        return yo - ry * math.sqrt(max(0.0, 1.0 - nx * nx))

    # Cozy slouchy hoodie sleeves (tapered cleanly to 0.050 at wrist so 3D ribbed cuff wraps cleanly!)
    b.add_seamless_arms(r_sh=0.096, r_el=0.084, r_wr=0.050, hand_hex=0xE1A585, num_fingers=4, hand_scale=0.94)

    # Full relaxed elliptical charcoal sweatpants legs (stopped at ankle z=0.14 so crisp 3D sneakers sit below!)
    for sgn, side in ((1.0, "L"), (-1.0, "R")):
        p_hip = anc[f"UpperLeg.{side}"]
        p_kn = anc[f"LowerLeg.{side}"]
        p_ft = anc[f"Foot.{side}"]
        p_ank = Vector((p_ft.x, p_ft.y, 0.140))
        # Core leg shaft (strictly <= 0.090 hip radius so guaranteed >= 5cm X=0 air gap!)
        b.body_tube(
            [p_hip + Vector((0.0, 0.0, 0.06)), p_hip, p_hip.lerp(p_kn, 0.5), p_kn, p_kn.lerp(p_ank, 0.58), p_ank],
            [0.092, 0.090, 0.086, 0.080, 0.072, 0.054],
            segs=16,
        )
        # Front-to-back sweatpants drape fullness (expanded in Y while staying clear of X=0!)
        for dy_off, r_sc in ((-0.048, 0.90), (0.046, 0.94)):
            b.body_tube(
                [
                    p_hip + Vector((sgn * 0.012, dy_off * 1.18, -0.02)),
                    p_hip.lerp(p_kn, 0.42) + Vector((sgn * 0.016, dy_off * 1.08, 0.0)),
                    p_kn + Vector((sgn * 0.012, dy_off * 0.85, 0.0)),
                    p_kn.lerp(p_ank, 0.72) + Vector((sgn * 0.008, dy_off * 0.52, 0.0)),
                ],
                [0.082 * r_sc, 0.080 * r_sc, 0.072 * r_sc, 0.052 * r_sc],
                segs=14,
            )
        # Outer hip & thigh relaxed jogger drape fullness
        b.body_tube(
            [
                p_hip + Vector((sgn * 0.036, -0.002, -0.02)),
                p_hip.lerp(p_kn, 0.45) + Vector((sgn * 0.032, 0.002, 0.0)),
                p_kn + Vector((sgn * 0.022, 0.002, 0.0)),
                p_kn.lerp(p_ank, 0.72) + Vector((sgn * 0.010, 0.002, 0.0)),
            ],
            [0.084, 0.080, 0.070, 0.050],
            segs=14,
        )

    # -------------------------------------------------------------------------
    # 2) DEDICATED HIGH-RES SCULPTED TODDLER HEAD (NESTLED COZILY ON SHORT NECK!)
    # -------------------------------------------------------------------------
    h = anc["Head"] + Vector((0.0, -0.004, 0.136))
    _head_obj, eval_head = _build_what_sculpted_head(arm, anc, h)

    # -------------------------------------------------------------------------
    # 3) CLEAN BODY VERTEX PAINTING (SMOOTH MATTE CHARCOAL FLEECE ONLY — SHOES ARE CRISP 3D PROPS!)
    # -------------------------------------------------------------------------
    c_fleece_hi = hex_rgb_lin(0x343940)   # Very subtle smooth fleece tone variation
    c_fleece_lo = hex_rgb_lin(0x262A30)   # Subtle crease/shadow tone
    c_skin_w = hex_rgb_lin(0xE1A585)      # Warm toddler wrist skin STRICTLY inside ribbed cuff

    def paint_what_body(p: Vector, _n: Vector):
        soft_var = 0.5 + 0.5 * math.sin(p.z * 24.0 + p.x * 18.0) * math.cos(p.y * 22.0)
        fleece_col = mix_rgb(c_fleece_lo, c_fleece_hi, 0.36 + 0.28 * soft_var)
        if p.z < 0.785:
            t_hem = smoothstep(0.73, 0.785, p.z)
            return mix_rgb(fleece_col, c_fleece_lo, t_hem * 0.32)
        if abs(p.x) > 0.514 and p.z > 1.22:
            return mix_rgb(fleece_col, c_skin_w, smoothstep(0.514, 0.536, abs(p.x)))
        return fleece_col

    # -------------------------------------------------------------------------
    # 4) CRISP 3D MATERIALS (SAFE NAMES: NO 'dark'/'blk'/'gold' ON FABRIC; 'metal' ONLY ON ZIPPER!)
    # -------------------------------------------------------------------------
    m_hoodie = make_mat("what_hoodie_fleece", 0x2E3238, roughness=0.86, coat=0.0)
    m_rib = make_mat("what_hoodie_rib", 0x25292F, roughness=0.88, coat=0.0)
    m_piping = make_mat("what_piping_grey", 0xB8BEC6, roughness=0.70, coat=0.0)
    m_zipper = make_mat("what_zipper_metal", 0xD0D5DC, metallic=0.84, roughness=0.26, coat=0.22)
    m_tee = make_mat("what_tee_red", 0xCA2328, roughness=0.82, coat=0.0)
    m_tee_yel = make_mat("what_tee_yellow", 0xE8B923, roughness=0.78, coat=0.0)
    m_tee_gry = make_mat("what_tee_slate", 0x56606E, roughness=0.78, coat=0.0)
    m_print = make_mat("what_print_white", 0xEEF1F5, roughness=0.76, coat=0.0)
    m_shoe_w = make_mat("what_shoe_white", 0xF4F5F7, roughness=0.58, coat=0.08)
    m_shoe_g = make_mat("what_shoe_grey", 0xA4A9B2, roughness=0.74, coat=0.0)
    m_shoe_mid = make_mat("what_shoe_midsole", 0xEBECEB, roughness=0.66, coat=0.04)
    m_shoe_out = make_mat("what_shoe_outsole", 0xCFCBC3, roughness=0.80, coat=0.0)
    m_brow = make_mat("what_brow_hair", 0x352B27, roughness=0.82, coat=0.0)
    m_lash = make_mat("what_lash_hair", 0x241B17, roughness=0.68, coat=0.0)
    m_lid = make_mat("what_eyelid_skin", 0xD49677, roughness=0.74, coat=0.04)
    m_sclera = make_mat("what_sclera_wht", 0xECE7E2, roughness=0.24, coat=0.30)
    m_iris = make_mat("what_eye_iris", 0x1A120E, roughness=0.08, coat=0.96)
    m_glint = make_mat("what_glint", 0xFFFFFF, roughness=0.05, emission_hex=0xFFFFFF, emission_strength=0.80)

    def torso_w(co: Vector) -> dict[str, float]:
        return b.compute_organic_weights(co, whole_head_blend=False)

    # -------------------------------------------------------------------------
    # 5) NATURAL SQUINTING SUSPICIOUS TODDLER EYES + SKIN EYELIDS + LOWER KNITTED BROWS!
    # -------------------------------------------------------------------------
    for sx in (-1.0, 1.0):
        p_eye_surf = eval_head(Vector((sx * 0.288, -0.957, -0.028)).normalized())
        # Compact narrow almond sclera tucked snugly inside orbital socket
        b.prop_sphere(
            p_eye_surf + Vector((0.0, 0.0020, 0.0)),
            (0.025, 0.010, 0.0138), m_sclera, "Head",
            rot=(0.0, 0.0, sx * 0.26), segs=16, rings=10,
        )
        # Focused dark espresso-brown iris clearly visible in the squinting almond opening!
        b.prop_sphere(
            p_eye_surf + Vector((-sx * 0.001, -0.0058, -0.0005)),
            (0.0150, 0.0082, 0.0132), m_iris, "Head",
            rot=(0.0, 0.0, sx * 0.26), segs=14, rings=10,
        )
        # Crisp bright catchlight speck on upper-left of iris
        b.prop_sphere(
            p_eye_surf + Vector((-0.0045, -0.0125, 0.0035)),
            (0.0038, 0.0026, 0.0038), m_glint, "Head", segs=8, rings=6,
        )
        # Soft skin-colored squinting upper eyelid sloping down inward toward nose bridge (`\  /`)
        up_lid_pts = [
            eval_head(Vector((sx * 0.172, -0.985, -0.014)).normalized()) + Vector((0.0, -0.0052, 0.0)),
            eval_head(Vector((sx * 0.288, -0.957,  0.014)).normalized()) + Vector((0.0, -0.0064, 0.0)),
            eval_head(Vector((sx * 0.402, -0.915,  0.004)).normalized()) + Vector((0.0, -0.0044, 0.0)),
        ]
        b.prop_tube(up_lid_pts, [0.0045, 0.0062, 0.0045], m_lid, "Head", segs=8, subsurf=1)
        # Subtle lower skin eyelid rim gently supporting lower eye without blocking iris!
        lo_lid_pts = [
            eval_head(Vector((sx * 0.192, -0.981, -0.066)).normalized()) + Vector((0.0, -0.0032, 0.0)),
            eval_head(Vector((sx * 0.288, -0.957, -0.072)).normalized()) + Vector((0.0, -0.0042, 0.0)),
            eval_head(Vector((sx * 0.388, -0.920, -0.056)).normalized()) + Vector((0.0, -0.0030, 0.0)),
        ]
        b.prop_tube(lo_lid_pts, [0.0028, 0.0038, 0.0028], m_lid, "Head", segs=8, subsurf=0)
        # Delicate dark lash rim nestled right under the skin upper eyelid
        lash_pts = [
            eval_head(Vector((sx * 0.185, -0.982, -0.022)).normalized()) + Vector((0.0, -0.0048, 0.0)),
            eval_head(Vector((sx * 0.288, -0.957,  0.002)).normalized()) + Vector((0.0, -0.0058, 0.0)),
            eval_head(Vector((sx * 0.390, -0.920, -0.008)).normalized()) + Vector((0.0, -0.0040, 0.0)),
        ]
        b.prop_tube(lash_pts, [0.0024, 0.0036, 0.0024], m_lash, "Head", segs=8, subsurf=0)

        # Lower, softer knitted toddler eyebrows pressed close above squinting inner eyes!
        brow_pts = [
            eval_head(Vector((sx * 0.105, -0.994, 0.024)).normalized()) + Vector((0.0, -0.0030, 0.0)),
            eval_head(Vector((sx * 0.220, -0.975, 0.064)).normalized()) + Vector((0.0, -0.0038, 0.0)),
            eval_head(Vector((sx * 0.345, -0.935, 0.090)).normalized()) + Vector((0.0, -0.0034, 0.0)),
            eval_head(Vector((sx * 0.448, -0.890, 0.072)).normalized()) + Vector((0.0, -0.0022, 0.0)),
        ]
        b.prop_tube(brow_pts, [0.0056, 0.0066, 0.0054, 0.0030], m_brow, "Head", segs=8, subsurf=1)

    # -------------------------------------------------------------------------
    # 6) CRISP PROUD 3D RED CREW-NECK T-SHIRT INSERT + YELLOW STRIPE (ZERO CLIPPING!)
    # -------------------------------------------------------------------------
    # Placed cleanly proud (shrink=1.0, offset=-0.011m) so charcoal torso NEVER pokes through red shirt!
    bm_tee = bmesh.new()
    nt_u, nt_v = 9, 8
    t_out, t_in = [], []
    for iv in range(nt_v):
        vv = iv / (nt_v - 1)
        zt = 1.228 + vv * (1.452 - 1.228)
        half_w = 0.014 + vv * 0.098
        orow, irow = [], []
        for iu in range(nt_u):
            uu = -1.0 + 2.0 * (iu / (nt_u - 1))
            xt = uu * half_w
            yt = torso_front_y(xt, zt, shrink=1.00) - 0.011
            orow.append(bm_tee.verts.new((xt, yt, zt)))
            irow.append(bm_tee.verts.new((xt, yt + 0.018, zt)))
        t_out.append(orow)
        t_in.append(irow)
    for iv in range(nt_v - 1):
        for iu in range(nt_u - 1):
            bm_tee.faces.new((t_out[iv][iu], t_out[iv][iu + 1], t_out[iv + 1][iu + 1], t_out[iv + 1][iu]))
            bm_tee.faces.new((t_in[iv][iu], t_in[iv + 1][iu], t_in[iv + 1][iu + 1], t_in[iv][iu + 1]))
    for iu in range(nt_u - 1):
        bm_tee.faces.new((t_out[-1][iu], t_out[-1][iu + 1], t_in[-1][iu + 1], t_in[-1][iu]))
    b._add_prop_bm(bm_tee, m_tee, torso_w, subsurf=1, smooth=True)

    # Yellow horizontal band & slate-grey lower shield proud on front of red t-shirt!
    for z_lo, z_hi, mat_g, off_y in ((1.268, 1.300, m_tee_yel, -0.0150), (1.236, 1.268, m_tee_gry, -0.0145)):
        bm_g = bmesh.new()
        g_rows = []
        for zz in (z_lo, z_hi):
            hw = 0.012 + ((zz - 1.228) / (1.452 - 1.228)) * 0.090
            row = []
            for iu in range(7):
                uu = -1.0 + 2.0 * (iu / 6.0)
                xg = uu * hw
                yg = torso_front_y(xg, zz, shrink=1.00) + off_y
                row.append(bm_g.verts.new((xg, yg, zz)))
            g_rows.append(row)
        for iu in range(6):
            bm_g.faces.new((g_rows[0][iu], g_rows[0][iu + 1], g_rows[1][iu + 1], g_rows[1][iu]))
        b._add_prop_bm(bm_g, mat_g, torso_w, subsurf=0, smooth=True)

    # Front-only curved red crew-neck rim hugging the toddler's front neck (ZERO red peeking at back of neck!)
    collar_pts = []
    for i in range(11):
        a = math.radians(-145.0 + i * 11.0)  # front arc around -Y only!
        collar_pts.append(Vector((math.cos(a) * 0.120, -0.032 + math.sin(a) * 0.118, 1.454)))
    b.prop_tube(collar_pts, [0.013] * 11, m_tee, "Chest", segs=10, subsurf=1)

    # -------------------------------------------------------------------------
    # 7) WIDE SOFT DRAPED 3D CHARCOAL HOOD (COVERS BACK NECK COMPLETELY + WIDE U/V BACK DRAPE!)
    # -------------------------------------------------------------------------
    bm_hd = bmesh.new()
    n_hu = 24
    hood_rows = [
        # (x_span, y_front, y_back, z_front, z_back, thickness)
        (0.146, -0.112, 0.102, 1.454, 1.472, 0.018),  # inner collar root rising cleanly up back & sides of neck!
        (0.215, -0.128, 0.172, 1.452, 1.468, 0.026),  # broad shoulder-hugging hood rim
        (0.258, -0.118, 0.244, 1.422, 1.428, 0.028),  # wide soft draped upper hood fold (Back view!)
        (0.244, -0.095, 0.282, 1.385, 1.348, 0.026),  # cozy rounded mid-hood drape (Side view!)
        (0.214, -0.055, 0.264, 1.355, 1.262, 0.022),  # soft wide lower drape
        (0.152, -0.020, 0.214, 1.320, 1.196, 0.016),  # wide cozy U-rounded back hood hem (Back view!)
    ]
    h_out, h_in = [], []
    for ri, (xsp, yf, yb, zf, zb, th) in enumerate(hood_rows):
        orow, irow = [], []
        # Taper front angular sweep smoothly toward shoulders on lower hood rows so hood drapes cleanly on BACK!
        a_half = math.pi * (0.48 - 0.12 * (ri / 5.0))
        for k in range(n_hu):
            u = k / (n_hu - 1)
            a = -a_half + u * (2.0 * a_half)
            sa = math.sin(a)
            ca = math.cos(a)
            back_w = clamp01(ca)
            x_cur = sa * xsp
            y_cur = yf * (1.0 - back_w) + yb * back_w
            y_cur += 0.012 * math.sin(ri * 1.45) * (back_w ** 1.3)
            z_cur = zf * (1.0 - back_w) + zb * back_w
            po = Vector((x_cur, y_cur, z_cur))
            pi = Vector((x_cur * 0.93, y_cur - th * (0.45 + 0.55 * back_w), z_cur - th * 0.42))
            orow.append(bm_hd.verts.new(po))
            irow.append(bm_hd.verts.new(pi))
        h_out.append(orow)
        h_in.append(irow)

    nhr = len(hood_rows)
    for r in range(nhr - 1):
        for k in range(n_hu - 1):
            bm_hd.faces.new((h_out[r][k], h_out[r + 1][k], h_out[r + 1][k + 1], h_out[r][k + 1]))
            bm_hd.faces.new((h_in[r][k], h_in[r][k + 1], h_in[r + 1][k + 1], h_in[r + 1][k]))
    for k in range(n_hu - 1):
        bm_hd.faces.new((h_out[0][k], h_out[0][k + 1], h_in[0][k + 1], h_in[0][k]))
        bm_hd.faces.new((h_out[-1][k], h_in[-1][k], h_in[-1][k + 1], h_out[-1][k + 1]))
    for r in range(nhr - 1):
        bm_hd.faces.new((h_out[r][0], h_in[r][0], h_in[r + 1][0], h_out[r + 1][0]))
        bm_hd.faces.new((h_out[r][-1], h_out[r + 1][-1], h_in[r + 1][-1], h_in[r][-1]))
    b._add_prop_bm(bm_hd, m_hoodie, "Chest", subsurf=1, smooth=True)

    # Thick cozy rolled V-collar lapels cleanly overlapping the outer edges of the red shirt!
    for sx in (-1.0, 1.0):
        lapel_pts = []
        lapel_rads = []
        for i in range(8):
            t = i / 7.0
            zl = 1.232 + t * 0.222
            xl = sx * (0.016 + t * 0.114)
            yl = torso_front_y(xl, zl, shrink=1.00) - 0.016 - 0.008 * math.sin(t * math.pi)
            lapel_pts.append(Vector((xl, yl, zl)))
            lapel_rads.append(0.014 + 0.008 * math.sin(t * math.pi * 0.90))
        b.prop_tube(lapel_pts, lapel_rads, m_hoodie, torso_w, segs=10, subsurf=1)

    # -------------------------------------------------------------------------
    # 8) FULL-LENGTH SILVER METAL ZIPPER + SLIDER PULL + V-OPENING ZIPPER TEETH
    # -------------------------------------------------------------------------
    zip_pts = []
    for i in range(11):
        t = i / 10.0
        zz = 0.772 + t * (1.236 - 0.772)
        zy = torso_front_y(0.0, zz, shrink=0.985) - 0.008
        zip_pts.append(Vector((0.0, zy, zz)))
    b.prop_tube(zip_pts, [0.0080] * 11, m_zipper, torso_w, segs=8, subsurf=0)

    z_pull = 1.234
    y_pull = torso_front_y(0.0, z_pull, shrink=0.995) - 0.018
    b.prop_box(Vector((0.0, y_pull, z_pull)), (0.020, 0.015, 0.022), m_zipper, torso_w, bevel=0.004, subsurf=0)
    b.prop_box(Vector((0.0, y_pull - 0.005, z_pull - 0.022)), (0.013, 0.007, 0.030), m_zipper, torso_w, rot=(0.12, 0.0, 0.0), bevel=0.003, subsurf=0)

    for sx in (-1.0, 1.0):
        vz_pts = []
        for i in range(6):
            t = i / 5.0
            zz = 1.236 + t * 0.178
            zx = sx * (0.010 + t * 0.098)
            zy = torso_front_y(zx, zz, shrink=1.00) - 0.022
            vz_pts.append(Vector((zx, zy, zz)))
        b.prop_tube(vz_pts, [0.0048] * 6, m_zipper, torso_w, segs=8, subsurf=0)

    # -------------------------------------------------------------------------
    # 9) FRONT KANGAROO POCKETS + ICONIC LIGHT-GREY HORIZONTAL PIPING TRIM!
    # -------------------------------------------------------------------------
    for sx in (-1.0, 1.0):
        bm_pk = bmesh.new()
        nu_p, nv_p = 7, 6
        p_out, p_in = [], []
        for iv in range(nv_p):
            vv = iv / (nv_p - 1)
            zp = 0.836 + vv * (1.052 - 0.836)
            x_min = 0.016
            x_max = 0.198 - 0.050 * (vv ** 1.15)
            orow, irow = [], []
            for iu in range(nu_p):
                uu = iu / (nu_p - 1)
                xp = sx * (x_min + uu * (x_max - x_min))
                puff = 0.014 + 0.009 * math.sin(uu * math.pi) * math.sin(vv * math.pi)
                yp = torso_front_y(xp, zp, shrink=0.980) - puff
                orow.append(bm_pk.verts.new((xp, yp, zp)))
                irow.append(bm_pk.verts.new((xp, yp + 0.014, zp)))
            p_out.append(orow)
            p_in.append(irow)
        for iv in range(nv_p - 1):
            for iu in range(nu_p - 1):
                if sx > 0:
                    bm_pk.faces.new((p_out[iv][iu], p_out[iv][iu + 1], p_out[iv + 1][iu + 1], p_out[iv + 1][iu]))
                    bm_pk.faces.new((p_in[iv][iu], p_in[iv + 1][iu], p_in[iv + 1][iu + 1], p_in[iv][iu + 1]))
                else:
                    bm_pk.faces.new((p_out[iv][iu], p_out[iv + 1][iu], p_out[iv + 1][iu + 1], p_out[iv][iu + 1]))
                    bm_pk.faces.new((p_in[iv][iu], p_in[iv][iu + 1], p_in[iv + 1][iu + 1], p_in[iv + 1][iu]))
        for iu in range(nu_p - 1):
            bm_pk.faces.new((p_out[0][iu], p_in[0][iu], p_in[0][iu + 1], p_out[0][iu + 1]))
            bm_pk.faces.new((p_out[-1][iu], p_out[-1][iu + 1], p_in[-1][iu + 1], p_in[-1][iu]))
        for iv in range(nv_p - 1):
            bm_pk.faces.new((p_out[iv][0], p_out[iv + 1][0], p_in[iv + 1][0], p_in[iv][0]))
            bm_pk.faces.new((p_out[iv][-1], p_in[iv][-1], p_in[iv + 1][-1], p_out[iv + 1][-1]))
        b._add_prop_bm(bm_pk, m_hoodie, torso_w, subsurf=1, smooth=True)

        ent_pts = []
        for i in range(6):
            t = i / 5.0
            ze = 0.842 + t * 0.204
            xe = sx * (0.198 - 0.050 * (t ** 1.15))
            ye = torso_front_y(xe, ze, shrink=0.980) - 0.0155
            ent_pts.append(Vector((xe, ye, ze)))
        b.prop_tube(ent_pts, [0.0080] * 6, m_rib, torso_w, segs=8, subsurf=0)

        # Crisp light-grey horizontal piping running across top seam of kangaroo pocket!
        pipe_pts = []
        for i in range(9):
            t = i / 8.0
            xp = sx * (0.012 + t * 0.186)
            zp = 1.054
            yp = torso_front_y(xp, zp, shrink=0.980) - 0.0155
            pipe_pts.append(Vector((xp, yp, zp)))
        b.prop_tube(pipe_pts, [0.0044] * 9, m_piping, torso_w, segs=8, subsurf=0)

    # -------------------------------------------------------------------------
    # 10) CRISP ULTRA-CLEAN WHITE CHEST PRINT ("ADE / WEICH / EXCEED / MAKE") ON RIGHT CHEST (-X)!
    #     Flat screen-printed ink shell (extrude=0 -> 4x fewer tris!), shifted clear of V-lapel!
    # -------------------------------------------------------------------------
    font_path = "/System/Library/Fonts/Supplemental/Times New Roman Bold.ttf"
    curve_data = bpy.data.curves.new(name="WhatChestTextCurve", type="FONT")
    curve_data.body = "ADE\nWEICH\nEXCEED\nMAKE"
    curve_data.align_x = "CENTER"
    curve_data.align_y = "CENTER"
    curve_data.space_line = 0.96
    curve_data.space_character = 0.92
    curve_data.size = 0.041
    curve_data.extrude = 0.0012
    curve_data.resolution_u = 1
    if os.path.exists(font_path):
        try:
            curve_data.font = bpy.data.fonts.load(font_path)
        except Exception:
            pass
    txt_obj = bpy.data.objects.new("WhatChestTextTmp", curve_data)
    bpy.context.scene.collection.objects.link(txt_obj)
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    eval_txt = txt_obj.evaluated_get(deps)
    txt_mesh = bpy.data.meshes.new_from_object(eval_txt, depsgraph=deps)
    bpy.data.objects.remove(txt_obj, do_unlink=True)
    bpy.data.curves.remove(curve_data)

    txt_mesh.validate(verbose=False)
    bm_txt = bmesh.new()
    bm_txt.from_mesh(txt_mesh)
    bpy.data.meshes.remove(txt_mesh)
    bmesh.ops.triangulate(bm_txt, faces=bm_txt.faces)
    for v in bm_txt.verts:
        # Positioned cleanly on right chest (-X) clear of V-lapel so ALL 4 lines ("ADE / WEICH / EXCEED / MAKE") read sharp!
        tx = -0.138 + v.co.x * 0.56
        tz = 1.182 + v.co.y * 0.94
        depth_off = v.co.z
        ty_surf = torso_front_y(tx, tz, shrink=1.012) - 0.0110
        rx_c, _, _ = sample_torso(tz)
        nx_c = max(-0.92, min(0.92, tx / max(1e-4, rx_c * 1.012)))
        ny_c = -math.sqrt(max(0.05, 1.0 - nx_c * nx_c))
        v.co = Vector((tx + nx_c * depth_off, ty_surf + ny_c * depth_off, tz))
    b._add_prop_bm(bm_txt, m_print, torso_w, subsurf=0, smooth=False)

    # -------------------------------------------------------------------------
    # 11) RIBBED HOODIE WAISTBAND HEM, SLEEVE CUFFS, AND JOGGER ANKLE CUFFS!
    # -------------------------------------------------------------------------
    bm_hem = bmesh.new()
    n_hu_h = 32
    hem_rings = [
        (0.764, 0.222, 0.184, -0.044),
        (0.796, 0.236, 0.198, -0.048),
        (0.834, 0.240, 0.202, -0.049),
    ]
    hm_rows = []
    for zh, rxh, ryh, yoh in hem_rings:
        row = []
        for k in range(n_hu_h):
            a = (2.0 * math.pi * k) / n_hu_h
            rib_f = 1.0 + 0.010 * math.cos(k * math.pi)
            row.append(bm_hem.verts.new((math.cos(a) * rxh * rib_f, yoh + math.sin(a) * ryh * rib_f, zh)))
        hm_rows.append(row)
    for r in range(len(hm_rows) - 1):
        for k in range(n_hu_h):
            k2 = (k + 1) % n_hu_h
            bm_hem.faces.new((hm_rows[r][k], hm_rows[r][k2], hm_rows[r + 1][k2], hm_rows[r + 1][k]))
    for idx_r, dz_c in ((0, 0.005), (-1, -0.005)):
        in_row = [bm_hem.verts.new((v.co.x * 0.88, -0.046 + (v.co.y + 0.046) * 0.88, v.co.z + dz_c)) for v in hm_rows[idx_r]]
        for k in range(n_hu_h):
            k2 = (k + 1) % n_hu_h
            if idx_r == 0:
                bm_hem.faces.new((hm_rows[0][k2], hm_rows[0][k], in_row[k], in_row[k2]))
            else:
                bm_hem.faces.new((hm_rows[-1][k], hm_rows[-1][k2], in_row[k2], in_row[k]))
    b._add_prop_bm(bm_hem, m_rib, torso_w, subsurf=1, smooth=True)

    # Plump clean ribbed charcoal sleeve cuffs completely enclosing the wrist transition!
    for sx, side in ((1.0, "L"), (-1.0, "R")):
        p_wr = anc[f"Hand.{side}"]
        b.prop_cone(
            p_wr + Vector((-sx * 0.036, 0.0, 0.0)), 0.074, 0.062, 0.068,
            m_rib, f"LowerArm.{side}", segs=16, rot=(0.0, sx * math.pi * 0.5, 0.0), subsurf=1,
        )

    # Crisp cozy ribbed charcoal sweatpants jogger ankle cuffs overhanging top of white sneakers!
    for sgn, side in ((1.0, "L"), (-1.0, "R")):
        p_ft = anc[f"Foot.{side}"]
        b.prop_cone(
            Vector((p_ft.x + sgn * 0.006, p_ft.y, 0.146)), 0.070, 0.078, 0.062,
            m_rib, f"LowerLeg.{side}", segs=16, subsurf=1,
        )

    # -------------------------------------------------------------------------
    # 12) STUDIO-SCULPTED CHUNKY WHITE & LIGHT-GREY TODDLER SNEAKERS (Foot.L / Foot.R)
    #     Clean lofted flat-bottom rubber sole + rounded leather upper + grey U-heel counter +
    #     white heel tab + grey side quarter stripe + double white velcro/lace straps + tongue!
    # -------------------------------------------------------------------------
    def build_sneaker_loft(cx: float, cy: float, stations: list[tuple[float, float, float, float]], n_s: int = 20):
        """Builds a clean watertight rounded sneaker sole/upper loft from (z, half_x, y_front, y_back) rings."""
        bm_s = bmesh.new()
        rings_s = []
        for zs, hx, yf, yb in stations:
            yc = 0.5 * (yf + yb)
            hy = 0.5 * (yb - yf)
            ring = []
            for k in range(n_s):
                a = (2.0 * math.pi * k) / n_s
                ca, sa = math.cos(a), math.sin(a)
                # Slightly fuller rounded toe box (-Y, sa < 0) and sleeker heel (+Y, sa > 0)
                w_tap = 1.0 + (0.06 if sa < 0 else -0.06) * abs(sa)
                ring.append(bm_s.verts.new((cx + ca * hx * w_tap, yc + sa * hy, zs)))
            rings_s.append(ring)
        for r in range(len(rings_s) - 1):
            for k in range(n_s):
                k2 = (k + 1) % n_s
                bm_s.faces.new((rings_s[r][k], rings_s[r][k2], rings_s[r + 1][k2], rings_s[r + 1][k]))
        # Flat cap bottom & top cleanly
        z0, _, yf0, yb0 = stations[0]
        v_bot = bm_s.verts.new((cx, 0.5 * (yf0 + yb0), z0))
        z1, _, yf1, yb1 = stations[-1]
        v_top = bm_s.verts.new((cx, 0.5 * (yf1 + yb1), z1))
        for k in range(n_s):
            k2 = (k + 1) % n_s
            bm_s.faces.new((rings_s[0][k2], rings_s[0][k], v_bot))
            bm_s.faces.new((rings_s[-1][k], rings_s[-1][k2], v_top))
        return bm_s

    for sgn, side in ((1.0, "L"), (-1.0, "R")):
        p_ft = anc[f"Foot.{side}"]
        sx_c = p_ft.x + sgn * 0.008
        sy_b = p_ft.y + 0.088   # heel back (+Y)
        sy_f = p_ft.y - 0.210   # chunky rounded toe front (-Y)

        # (a) Flat-bottom warm-putty rubber outsole (Z = 0.000 .. 0.016)
        bm_out = build_sneaker_loft(sx_c, p_ft.y, [
            (0.000, 0.082, sy_f + 0.006, sy_b - 0.004),
            (0.016, 0.088, sy_f,         sy_b),
        ], n_s=16)
        b._add_prop_bm(bm_out, m_shoe_out, f"Foot.{side}", subsurf=1, smooth=True)

        # (b) Crisp chunky white midsole (Z = 0.015 .. 0.044)
        bm_mid = build_sneaker_loft(sx_c, p_ft.y, [
            (0.015, 0.088, sy_f,         sy_b),
            (0.030, 0.090, sy_f - 0.002, sy_b + 0.002),
            (0.044, 0.086, sy_f + 0.004, sy_b - 0.002),
        ], n_s=16)
        b._add_prop_bm(bm_mid, m_shoe_mid, f"Foot.{side}", subsurf=1, smooth=True)

        # (c) Clean rounded white leather sneaker upper (Z = 0.040 .. 0.122)
        bm_up = build_sneaker_loft(sx_c, p_ft.y, [
            (0.040, 0.084, sy_f + 0.006, sy_b - 0.004),
            (0.068, 0.082, sy_f + 0.014, sy_b - 0.006),
            (0.094, 0.076, sy_f + 0.056, sy_b - 0.010),
            (0.118, 0.066, sy_f + 0.118, sy_b - 0.018),
        ], n_s=16)
        b._add_prop_bm(bm_up, m_shoe_w, f"Foot.{side}", subsurf=1, smooth=True)

        # (d) Crisp curved light-grey U-shaped heel counter wrap (matches Back & Side views!)
        bm_hc = bmesh.new()
        n_hc = 12
        hc_rows = [(0.040, 0.087, sy_b + 0.001), (0.062, 0.086, sy_b), (0.082, 0.080, sy_b - 0.006)]
        ho_g, hi_g = [], []
        for zh, rxh, yb_h in hc_rows:
            orow, irow = [], []
            for k in range(n_hc):
                a = math.radians(-8.0 + (196.0 * k) / (n_hc - 1))
                ca, sa = math.cos(a), math.sin(a)
                yc_h = p_ft.y - 0.010
                hy_h = yb_h - yc_h
                orow.append(bm_hc.verts.new((sx_c + ca * rxh, yc_h + sa * hy_h, zh)))
                irow.append(bm_hc.verts.new((sx_c + ca * (rxh - 0.012), yc_h + sa * (hy_h - 0.012), zh)))
            ho_g.append(orow)
            hi_g.append(irow)
        for r in range(len(hc_rows) - 1):
            for k in range(n_hc - 1):
                bm_hc.faces.new((ho_g[r][k], ho_g[r][k + 1], ho_g[r + 1][k + 1], ho_g[r + 1][k]))
                bm_hc.faces.new((hi_g[r][k], hi_g[r + 1][k], hi_g[r + 1][k + 1], hi_g[r][k + 1]))
        for k in range(n_hc - 1):
            bm_hc.faces.new((ho_g[-1][k], ho_g[-1][k + 1], hi_g[-1][k + 1], hi_g[-1][k]))
            bm_hc.faces.new((ho_g[0][k], hi_g[0][k], hi_g[0][k + 1], ho_g[0][k + 1]))
        b._add_prop_bm(bm_hc, m_shoe_g, f"Foot.{side}", subsurf=1, smooth=True)

        # (e) Clean flush white curved heel collar pad right above grey counter (NO protruding rear nub!)
        b.prop_box(
            Vector((sx_c, sy_b - 0.020, 0.100)), (0.098, 0.032, 0.034),
            m_shoe_w, f"Foot.{side}", bevel=0.014, subsurf=1,
        )
        # (f) Padded white sneaker tongue + twin crisp white velcro/lace straps across front instep!
        b.prop_box(
            Vector((sx_c, p_ft.y - 0.072, 0.118)), (0.078, 0.036, 0.052),
            m_shoe_w, f"Foot.{side}", rot=(0.45, 0.0, 0.0), bevel=0.012, subsurf=1,
        )
        for y_st, z_st in ((p_ft.y - 0.108, 0.102), (p_ft.y - 0.142, 0.088)):
            b.prop_box(
                Vector((sx_c, y_st, z_st)), (0.118, 0.022, 0.017),
                m_shoe_w, f"Foot.{side}", rot=(0.30, 0.0, 0.0), bevel=0.006, subsurf=1,
            )
        # (g) Sleek flush light-grey diagonal side quarter trim panels (matches Side view cleanly!)
        for sd_x in (-1.0, 1.0):
            b.prop_box(
                Vector((sx_c + sd_x * 0.073, p_ft.y - 0.074, 0.066)), (0.011, 0.088, 0.020),
                m_shoe_g, f"Foot.{side}", rot=(-0.22, 0.0, 0.0), bevel=0.005, subsurf=1,
            )

    b.finish(
        "Avatar5_What",
        paint_what_body,
        voxel_size=0.014,
        smooth_iters=10,
        decimate_ratio=0.44,
        whole_head_blend=False,
        roughness=0.84,
        coat=0.02,
    )
    props_obj = bpy.data.objects.get("Avatar5_What_Props")
    if props_obj and props_obj.type == "MESH":
        props_obj.data.validate(verbose=False)
    return export_glb("avatar_5.glb", export_skins=True)


# -----------------------------------------------------------------------------
# AVATAR 6: PHONE (Seamless Plump Pear-Shaped Yellow Creature + Glowing Purple Smartphone!)
# -----------------------------------------------------------------------------
def build_avatar_6_phone():
    arm, anc = load_clean_armature()
    b = OrganicAvatarBuilder(arm, anc)

    b.body_loft([
        (0.74, 0.25, 0.24, -0.04),
        (0.96, 0.34, 0.32, -0.04),
        (1.18, 0.30, 0.28, -0.04),
        (1.40, 0.22, 0.21, -0.04),
        (1.62, 0.17, 0.17, -0.04),
        (1.78, 0.13, 0.13, -0.04),
    ])
    b.body_cone(Vector((0.0, 0.28, 0.87)), 0.135, 0.030, 0.30, rot=(-1.20, 0, 0))
    b.add_seamless_arms(r_sh=0.092, r_el=0.078, r_wr=0.054, hand_hex=0xF9DE28, num_fingers=3, hand_scale=1.02)
    b.add_seamless_legs(r_hip=0.115, r_kn=0.092, r_ank=0.078, foot_scale=(0.114, 0.158, 0.058))

    c_yel = hex_rgb_lin(0xF9DE28)
    c_cream = hex_rgb_lin(0xFAF4A2)
    c_gold = hex_rgb_lin(0xE2AA16)

    def paint_phone(p: Vector, _n: Vector):
        bd = ((p.x / 0.23) ** 2 + ((p.z - 1.08) / 0.28) ** 2) ** 0.5
        t_belly = (1.0 - smoothstep(0.82, 1.06, bd)) * smoothstep(-0.10, -0.22, p.y)
        t_back_warm = smoothstep(0.08, 0.25, p.y) * (1.0 - smoothstep(0.95, 1.48, p.z))
        t_foot = 1.0 - smoothstep(0.09, 0.13, p.z)
        t_paw = smoothstep(0.50, 0.57, abs(p.x))
        col = mix_rgb(c_yel, c_cream, t_belly)
        return mix_rgb(col, c_gold, max(t_foot, t_paw * 0.7, t_back_warm * 0.34))

    m_blk = make_mat("phone_blk", 0x0C0F16, roughness=0.12, coat=0.95)
    m_glint = make_mat("phone_glint", 0xFFFFFF, roughness=0.10, emission_hex=0xFFFFFF, emission_strength=0.65)
    m_blush = make_mat("phone_blush", 0xFF8C54, roughness=0.46)
    m_gold = make_mat("phone_mouth", 0xD69C10, roughness=0.45)
    m_case = make_mat("phone_case", 0x674896, metallic=0.18, roughness=0.28, coat=0.65)
    m_strap = make_mat("phone_strap", 0x262238, roughness=0.58)
    m_scr = make_mat("phone_screen", 0xC6A2FF, roughness=0.10, emission_hex=0xB48AFF, emission_strength=1.3)
    m_ui_cyan = make_mat("phone_ui_cyan", 0x4CF6EA, roughness=0.10, emission_hex=0x36ECE0, emission_strength=1.7)
    m_ui_gold = make_mat("phone_ui_gold", 0xFFD452, roughness=0.12, emission_hex=0xFFC83A, emission_strength=1.6)

    h = anc["Head"] + Vector((0.0, 0.0, 0.14))
    for sx in (-1, 1):
        b.prop_sphere(h + Vector((sx * 0.074, -0.162, 0.036)), (0.028, 0.024, 0.032), m_blk, "Head")
        b.prop_sphere(h + Vector((sx * 0.066, -0.182, 0.046)), (0.010, 0.007, 0.010), m_glint, "Head")
        b.prop_sphere(h + Vector((sx * 0.115, -0.145, 0.002)), (0.028, 0.015, 0.018), m_blush, "Head")
    b.prop_box(h + Vector((0.0, -0.172, -0.020)), (0.105, 0.024, 0.020), m_gold, "Head", bevel=0.008, subsurf=1)

    # Smooth rounded purple smartphone on front belly + oversized glowing hero smartphone on back with UI cards & harness!
    b.prop_box(anc["Chest"] + Vector((0.0, -0.30, -0.08)), (0.20, 0.042, 0.30), m_case, "Chest", rot=(-0.18, 0, 0), bevel=0.022, subsurf=1)
    b.prop_box(anc["Chest"] + Vector((0.0, -0.322, -0.08)), (0.162, 0.014, 0.252), m_scr, "Chest", rot=(-0.18, 0, 0), bevel=0.012, subsurf=1)

    # Back hero smartphone (front & center in chase cam!): sleek bezel + glowing chat-bubble UI cards + strap harness!
    b.prop_box(anc["Chest"] + Vector((0.0, 0.26, -0.06)), (0.295, 0.064, 0.435), m_case, "Chest", bevel=0.030, subsurf=1)
    b.prop_box(anc["Chest"] + Vector((0.0, 0.292, -0.06)), (0.238, 0.020, 0.365), m_scr, "Chest", bevel=0.016, subsurf=1)
    b.prop_box(anc["Chest"] + Vector((0.0, 0.304, 0.092)), (0.088, 0.014, 0.028), m_blk, "Chest", bevel=0.008, subsurf=1)
    # Glowing chat-bubble UI tiles & bottom nav pill so the back phone reads crisp & lively from chase cam!
    b.prop_box(anc["Chest"] + Vector((-0.028, 0.304, 0.015)), (0.145, 0.010, 0.048), m_ui_cyan, "Chest", bevel=0.008, subsurf=1)
    b.prop_box(anc["Chest"] + Vector((0.028, 0.304, -0.065)), (0.145, 0.010, 0.048), m_ui_gold, "Chest", bevel=0.008, subsurf=1)
    b.prop_box(anc["Chest"] + Vector((0.0, 0.304, -0.178)), (0.095, 0.008, 0.016), m_blk, "Chest", bevel=0.005, subsurf=0)
    # Compact flush harness straps hugging the shoulders cleanly behind the giant phone
    for sx in (-1.0, 1.0):
        b.prop_tube(
            [
                anc["Chest"] + Vector((sx * 0.105, 0.225, 0.05)),
                anc["Chest"] + Vector((sx * 0.145, 0.165, 0.02)),
                anc["Chest"] + Vector((sx * 0.148, 0.095, -0.09)),
            ],
            [0.015, 0.015, 0.014], m_strap, "Chest", segs=10, subsurf=0
        )

    b.finish("Avatar6_PhoneCreature", paint_phone, whole_head_blend=True)
    return export_glb("avatar_6.glb", export_skins=True)


# -----------------------------------------------------------------------------
# AVATAR 7: ALIEN CAT (Seamless Golden-Yellow Alien Kitty + Twin Glowing Antennae + Yellow Tail!)
# -----------------------------------------------------------------------------
def build_avatar_7_alien_cat():
    arm, anc = load_clean_armature()
    b = OrganicAvatarBuilder(arm, anc)

    b.body_loft([
        (0.75, 0.24, 0.22, -0.04),
        (0.96, 0.30, 0.28, -0.04),
        (1.18, 0.29, 0.26, -0.04),
        (1.38, 0.23, 0.22, -0.04),
        (1.50, 0.19, 0.18, -0.04),
    ])
    h = anc["Head"] + Vector((0.0, 0.0, 0.12))
    b.body_sphere(h, (0.235, 0.215, 0.206))
    for sx in (-1, 1):
        b.body_cone(h + Vector((sx * 0.155, 0.0, 0.188)), 0.082, 0.016, 0.175, rot=(0.05, sx * 0.36, 0), scale=(0.92, 0.68, 1.0))
    hip = anc["Hips"]
    t_pts = [
        hip + Vector((0.0, 0.14, 0.02)),
        hip + Vector((-0.02, 0.33, 0.10)),
        hip + Vector((-0.04, 0.45, 0.25)),
        hip + Vector((-0.03, 0.42, 0.39)),
    ]
    b.body_tube(t_pts, [0.056, 0.050, 0.044, 0.036], segs=16)
    b.add_seamless_arms(r_sh=0.090, r_el=0.076, r_wr=0.054, hand_hex=0xFEF99C, num_fingers=3, hand_scale=1.02)
    b.add_seamless_legs(r_hip=0.106, r_kn=0.086, r_ank=0.072, foot_scale=(0.102, 0.148, 0.056))

    c_yel = hex_rgb_lin(0xFCEB08)
    c_gold = hex_rgb_lin(0xE2AA08)
    c_cream = hex_rgb_lin(0xFEF99C)
    c_ear = hex_rgb_lin(0xEE9C54)

    def paint_alien(p: Vector, _n: Vector):
        bd = ((p.x / 0.19) ** 2 + ((p.z - 1.12) / 0.25) ** 2) ** 0.5
        t_belly = (1.0 - smoothstep(0.84, 1.06, bd)) * smoothstep(-0.10, -0.20, p.y)
        md = ((p.x / 0.098) ** 2 + ((p.z - (h.z - 0.052)) / 0.058) ** 2) ** 0.5
        t_muzz = (1.0 - smoothstep(0.82, 1.08, md)) * smoothstep(-0.12, -0.18, p.y)
        t_paw = smoothstep(0.50, 0.57, abs(p.x))
        t_foot = 1.0 - smoothstep(0.085, 0.125, p.z)
        col = mix_rgb(c_yel, c_cream, max(t_belly, t_muzz, t_paw, t_foot))
        if p.z > h.z + 0.13 and abs(p.x) > 0.10 and p.y < -0.015:
            col = mix_rgb(col, c_ear, smoothstep(-0.015, -0.048, p.y))
        if p.y > 0.14 and abs(p.x) < 0.14 and 0.96 < p.z < 1.34:
            wave = math.sin((p.z - 0.96) * 38.0)
            col = mix_rgb(col, c_gold, smoothstep(0.55, 0.80, wave) * 0.72)
        return col

    m_blk = make_mat("alien_blk", 0x0A0D14, roughness=0.10, coat=1.0)
    m_orb = make_mat("alien_orb", 0xFEFB88, roughness=0.14, emission_hex=0xFFF66B, emission_strength=2.2)
    m_nose = make_mat("alien_nose", 0xEE9C54, roughness=0.45)
    m_wht = make_mat("alien_glint", 0xFFFFFF, roughness=0.10, emission_hex=0xFFFFFF, emission_strength=0.65)
    m_star = make_mat("alien_star_cyan", 0x42F4E8, roughness=0.14, emission_hex=0x2EEAE0, emission_strength=1.8)

    for sx in (-1, 1):
        a_pts = [
            h + Vector((sx * 0.068, 0.01, 0.17)),
            h + Vector((sx * 0.092, 0.01, 0.29)),
            h + Vector((sx * 0.118, 0.01, 0.40)),
        ]
        b.prop_tube(a_pts, [0.022, 0.018, 0.016], m_blk, "Head", segs=14, subsurf=1)
        b.prop_sphere(a_pts[-1] + Vector((0.0, 0.0, 0.042)), (0.064, 0.064, 0.064), m_orb, "Head")
        b.prop_sphere(h + Vector((sx * 0.088, -0.195, 0.026)), (0.056, 0.032, 0.066), m_blk, "Head")
        b.prop_sphere(h + Vector((sx * 0.072, -0.222, 0.046)), (0.016, 0.010, 0.016), m_wht, "Head")
        b.prop_sphere(h + Vector((sx * 0.102, -0.220, 0.010)), (0.008, 0.007, 0.008), m_wht, "Head")
    b.prop_sphere(h + Vector((0.0, -0.214, -0.036)), (0.026, 0.018, 0.020), m_nose, "Head")
    b.prop_sphere(t_pts[-1] + Vector((0.0, 0.0, 0.035)), (0.058, 0.058, 0.058), m_orb, "Hips")
    # Cute futuristic dark space-collar with glowing cyan star-core badge on upper back!
    b.prop_torus(h + Vector((0.0, -0.015, -0.175)), 0.178, 0.020, m_blk, "Chest", maj_s=26, min_s=10)
    b.prop_box(anc["Chest"] + Vector((0.0, 0.225, -0.02)), (0.062, 0.018, 0.062), m_star, "Chest", rot=(0.0, math.pi * 0.25, 0.0), bevel=0.006, subsurf=0)

    b.finish("Avatar7_AlienCat", paint_alien, whole_head_blend=False)
    return export_glb("avatar_7.glb", export_skins=True)


# -----------------------------------------------------------------------------
# AVATAR 8: COWBOY CAT (Seamless Snowy-White Cat + SUBSURF Smooth Curved Leather Cowboy Hat!)
# -----------------------------------------------------------------------------
def build_avatar_8_cowboy():
    arm, anc = load_clean_armature()
    b = OrganicAvatarBuilder(arm, anc)

    b.body_loft([
        (0.75, 0.25, 0.23, -0.04),
        (0.96, 0.31, 0.29, -0.04),
        (1.18, 0.30, 0.27, -0.04),
        (1.38, 0.24, 0.22, -0.04),
        (1.50, 0.19, 0.19, -0.04),
    ])
    h = anc["Head"] + Vector((0.0, 0.0, 0.11))
    b.body_sphere(h, (0.230, 0.215, 0.205))
    # Pointed snowy-white cat ears peeking cleanly above/around hat brim!
    for sx in (-1, 1):
        b.body_cone(h + Vector((sx * 0.168, 0.0, 0.155)), 0.076, 0.016, 0.16, rot=(0.04, sx * 0.40, 0), scale=(0.92, 0.68, 1.0))
    # Fluffy curved snowy-white cat tail fused organically into hips!
    hip = anc["Hips"]
    b.body_tube(
        [
            hip + Vector((0.0, 0.14, 0.02)),
            hip + Vector((0.0, 0.33, 0.10)),
            hip + Vector((0.0, 0.46, 0.24)),
            hip + Vector((0.0, 0.43, 0.41)),
        ],
        [0.064, 0.066, 0.066, 0.060],
        segs=16,
    )
    b.add_seamless_arms(r_sh=0.092, r_el=0.078, r_wr=0.054, hand_hex=0xF6F8FB, num_fingers=3, hand_scale=1.04)
    b.add_seamless_legs(r_hip=0.108, r_kn=0.088, r_ank=0.074, foot_scale=(0.104, 0.150, 0.058))

    c_wht = hex_rgb_lin(0xF6F8FB)
    c_silv = hex_rgb_lin(0xD8DDE6)
    c_pink = hex_rgb_lin(0xE89FA0)

    def paint_cowboy(p: Vector, _n: Vector):
        bd = ((p.x / 0.19) ** 2 + ((p.z - 1.12) / 0.26) ** 2) ** 0.5
        t_belly = (1.0 - smoothstep(0.84, 1.08, bd)) * smoothstep(-0.10, -0.20, p.y)
        t_paw = smoothstep(0.50, 0.57, abs(p.x))
        t_foot = 1.0 - smoothstep(0.085, 0.125, p.z)
        col = mix_rgb(c_wht, c_silv, max(t_belly * 0.55, t_paw * 0.65, t_foot * 0.65))
        if p.z > h.z + 0.10 and abs(p.x) > 0.12 and p.y < -0.015:
            col = mix_rgb(col, c_pink, smoothstep(-0.015, -0.048, p.y))
        return col

    # ONE CONTINUOUS SMOOTH SCULPTED COWBOY HAT (SUBSURF Lv2 curved saddle-brim & pinched crown!)
    m_hat = make_mat("cow_hat", 0xBD6B2F, roughness=0.52, coat=0.18)
    m_band = make_mat("cow_band", 0x3D1E0E, roughness=0.46)
    m_gold = make_mat("cow_gold", 0xFFBE3B, metallic=0.84, roughness=0.20)
    m_bandana = make_mat("cow_bandana", 0xDE243A, roughness=0.52)
    m_nose = make_mat("cow_nose", 0xD2918B, roughness=0.45)
    m_blush = make_mat("cow_blush", 0xF49AA0, roughness=0.48)
    m_blk = make_mat("cow_blk", 0x0A0D14, roughness=0.10, coat=0.95)
    m_wht = make_mat("cow_glint", 0xFFFFFF, roughness=0.10, emission_hex=0xFFFFFF, emission_strength=0.65)

    hat_c = h + Vector((-0.015, 0.0, 0.155))
    hat_m = Matrix.Translation(hat_c) @ Euler((0.05, -0.14, 0.0), "XYZ").to_matrix().to_4x4()

    # Sculpt smooth continuous curved Stetson cowboy brim + pinched crown as ONE seamless Catmull-Clark shell!
    bm_h = bmesh.new()
    n_ang = 16
    # Radial profile from outer rolled brim edge -> inner band -> pinched tall crown -> center dent!
    # (rx, ry, z_base, curl_side_z)
    rings_def = [
        (0.41, 0.38, 0.025, 0.095),   # outer curved brim lip (curls UP on left & right sides!)
        (0.35, 0.34, 0.008, 0.052),   # mid brim sweep
        (0.24, 0.25, -0.005, 0.012),  # brim-to-crown crease
        (0.21, 0.22, 0.055, 0.000),   # crown lower wall
        (0.18, 0.19, 0.165, 0.000),   # crown upper taper
        (0.13, 0.16, 0.225, 0.008),   # crown pinched ridge
        (0.05, 0.08, 0.195, 0.000),   # classic center cowboy crown crease!
    ]
    top_rings = []
    bot_rings = []
    for rx, ry, zb, curl in rings_def:
        tr, br = [], []
        for k in range(n_ang):
            a = (2.0 * math.pi * k) / n_ang
            ca, sa = math.cos(a), math.sin(a)
            # Iconic upturned cowboy hat sides (cos^2 = 1 on ±X sides, -dip on front/back!)
            z_curve = zb + curl * (ca * ca) - 0.018 * (sa * sa) * (1.0 if rx > 0.28 else 0.0)
            p_top = Vector((ca * rx, sa * ry, z_curve + 0.012))
            p_bot = Vector((ca * rx * 0.98, sa * ry * 0.98, z_curve - 0.014))
            tr.append(bm_h.verts.new(hat_m @ p_top))
            br.append(bm_h.verts.new(hat_m @ p_bot))
        top_rings.append(tr)
        bot_rings.append(br)
    for i in range(len(rings_def) - 1):
        for k in range(n_ang):
            k2 = (k + 1) % n_ang
            bm_h.faces.new((top_rings[i][k], top_rings[i][k2], top_rings[i + 1][k2], top_rings[i + 1][k]))
            bm_h.faces.new((bot_rings[i][k], bot_rings[i + 1][k], bot_rings[i + 1][k2], bot_rings[i][k2]))
    # Stitch outer brim edge smoothly
    for k in range(n_ang):
        k2 = (k + 1) % n_ang
        bm_h.faces.new((top_rings[0][k], bot_rings[0][k], bot_rings[0][k2], top_rings[0][k2]))
    # Cap center crown crease
    ct = bm_h.verts.new(hat_m @ Vector((0.0, 0.0, 0.200)))
    cb = bm_h.verts.new(hat_m @ Vector((0.0, 0.0, 0.175)))
    for k in range(n_ang):
        k2 = (k + 1) % n_ang
        bm_h.faces.new((top_rings[-1][k], top_rings[-1][k2], ct))
        bm_h.faces.new((bot_rings[-1][k2], bot_rings[-1][k], cb))
    b._add_prop_bm(bm_h, m_hat, "Head", subsurf=1, smooth=True)

    # Smooth leather hatband + shiny gold buckle!
    b.prop_torus(hat_m @ Vector((0.0, 0.0, 0.042)), 0.215, 0.024, m_band, "Head", maj_s=24, min_s=10, rot=(0.05, -0.14, 0.0), scale=(0.98, 1.04, 1.0))
    b.prop_box(hat_m @ Vector((0.0, -0.228, 0.042)), (0.088, 0.032, 0.056), m_gold, "Head", rot=(0.05, -0.14, 0.0), bevel=0.012, subsurf=1)

    # Adorable deadpan snowy cat eyes with dual luminous catchlights, rosy cheeks, crimson cowboy bandana & ':3' mouth!
    for sx in (-1, 1):
        b.prop_sphere(h + Vector((sx * 0.086, -0.198, 0.022)), (0.045, 0.028, 0.045), m_blk, "Head")
        b.prop_sphere(h + Vector((sx * 0.072, -0.220, 0.036)), (0.015, 0.009, 0.015), m_wht, "Head")
        b.prop_sphere(h + Vector((sx * 0.098, -0.218, 0.008)), (0.008, 0.007, 0.008), m_wht, "Head")
        b.prop_sphere(h + Vector((sx * 0.132, -0.175, -0.020)), (0.030, 0.016, 0.018), m_blush, "Head")
    b.prop_sphere(h + Vector((0.0, -0.212, -0.024)), (0.028, 0.022, 0.022), m_nose, "Head")
    b.prop_tube([h + Vector((-0.038, -0.205, -0.058)), h + Vector((0.0, -0.214, -0.052)), h + Vector((0.038, -0.205, -0.058))], [0.010, 0.011, 0.010], m_blk, "Head", segs=10, subsurf=0)
    # Classic crimson cowboy bandana neckerchief with knotted rear tails (awesome warm chase-cam accent!)
    b.prop_torus(h + Vector((0.0, -0.010, -0.168)), 0.185, 0.030, m_bandana, "Chest", maj_s=28, min_s=12)
    b.prop_cone(anc["Chest"] + Vector((0.0, -0.225, 0.055)), 0.115, 0.016, 0.145, m_bandana, "Chest", segs=14, rot=(math.pi, 0.0, 0.0), scale=(1.0, 0.45, 1.0), subsurf=1)
    b.prop_tube([h + Vector((-0.05, 0.175, -0.165)), h + Vector((-0.10, 0.30, -0.21)), h + Vector((-0.13, 0.39, -0.27))], [0.030, 0.034, 0.014], m_bandana, "Chest", segs=10, subsurf=0)
    b.prop_tube([h + Vector((0.05, 0.175, -0.165)), h + Vector((0.10, 0.29, -0.22)), h + Vector((0.12, 0.37, -0.28))], [0.028, 0.030, 0.014], m_bandana, "Chest", segs=10, subsurf=0)

    # Keep cowboy cat cleanly under ~1.45 MB GLB budget while preserving silky smooth silhouette
    b.finish("Avatar8_CowboyCat", paint_cowboy, decimate_ratio=0.54, whole_head_blend=False)
    return export_glb("avatar_8.glb", export_skins=True)


# -----------------------------------------------------------------------------
# AVATAR 9: DOUBAO (豆包 — Studio-Quality Cute 3D AI Girl: Silky Continuous SUBSURF Chestnut Bob
#           & Feathered Airy Bangs, Twin Blue/Mint Hairclips, Sparkling Sky-Blue Eyes, Clean 3D White
#           Peter-Pan Collar & Ribbon, Doubao Blue Knit Sweater, Pleated Navy Skirt & Glowing AI Pack!)
# -----------------------------------------------------------------------------
def build_avatar_9_doubao():
    arm, anc = load_clean_armature()
    b = OrganicAvatarBuilder(arm, anc)

    # Smooth agile chibi-anime proportions: neat waist, clean shoulders, slender neck, cute oval head!
    b.body_loft([
        (0.75, 0.210, 0.185, -0.030),
        (0.92, 0.205, 0.180, -0.030),
        (1.10, 0.195, 0.172, -0.030),
        (1.28, 0.210, 0.174, -0.030),
        (1.38, 0.178, 0.150, -0.025),
        (1.44, 0.084, 0.080, -0.018),
        (1.50, 0.080, 0.076, -0.015),
    ], segs=28)
    h = anc["Head"] + Vector((0.0, 0.0, 0.118))
    # Soft warm rounded porcelain face + delicate ears
    b.body_sphere(h, (0.204, 0.194, 0.198))
    for sx in (-1, 1):
        b.body_sphere(h + Vector((sx * 0.195, 0.010, -0.018)), (0.028, 0.022, 0.042))

    # Slender blue sweater sleeves + fair articulated 4-finger hands (full Grip.L & Grip.R 240° wrap!)
    b.add_seamless_arms(r_sh=0.074, r_el=0.060, r_wr=0.043, hand_hex=0xFCE1CF, num_fingers=4, hand_scale=0.95)
    # Navy tights + crisp white/blue Doubao sneakers (foot_scale[0] <= 0.090 prevents foot bridging!)
    b.add_seamless_legs(r_hip=0.090, r_kn=0.072, r_ank=0.060, foot_scale=(0.088, 0.148, 0.052))

    c_skin = hex_rgb_lin(0xFCE1CF)
    c_blush = hex_rgb_lin(0xFF90A8)
    c_sweater = hex_rgb_lin(0x3B96FF)       # Iconic Doubao fresh sky-tech blue sweater!
    c_sweater_hi = hex_rgb_lin(0x69BEFF)    # Soft upper sweater sheen
    c_tights = hex_rgb_lin(0x263452)        # Clean deep navy leggings
    c_shoe_w = hex_rgb_lin(0xF6FAFF)
    c_shoe_b = hex_rgb_lin(0x246BFF)
    c_sole_m = hex_rgb_lin(0x37E1BE)        # Signature Doubao mint-cyan sneaker outsole!

    def paint_doubao(p: Vector, _n: Vector):
        # 1) Sneakers (mint sole + white upper + Doubao blue trim)
        if p.z < 0.032:
            return c_sole_m
        if p.z < 0.120:
            t_stripe = smoothstep(0.056, 0.072, p.z) * (1.0 - smoothstep(0.088, 0.102, p.z))
            return mix_rgb(c_shoe_w, c_shoe_b, t_stripe * 0.88)
        # 2) Legs & Navy Tights (below 3D pleated skirt hem at z=0.84)
        if p.z < 0.84:
            return c_tights
        # 3) Neck & Head ONLY (strictly narrow cylinder at neck z=1.425..1.49 so shoulders stay 100% blue sweater!)
        if p.z > 1.485 or (p.z > 1.425 and abs(p.x) < 0.105):
            col = c_skin
            # Soft rosy cheek blush ovals right under eyes
            for sx in (-1.0, 1.0):
                cd = (((p.x - sx * 0.112) / 0.048) ** 2 + ((p.z - (h.z - 0.048)) / 0.030) ** 2) ** 0.5
                t_c = (1.0 - smoothstep(0.50, 1.05, cd)) * smoothstep(-0.08, -0.155, p.y)
                col = mix_rgb(col, c_blush, t_c * 0.54)
            return col
        # 4) Long Blue Sweater Sleeves -> Fair Hands (clean transition covered by 3D white ribbed cuff!)
        if abs(p.x) > 0.470 and p.z > 1.18:
            return mix_rgb(c_sweater, c_skin, smoothstep(0.470, 0.495, abs(p.x)))
        # 5) Clean Sky-Blue Knit Sweater Torso & Sleeves
        t_grad = smoothstep(0.92, 1.38, p.z)
        return mix_rgb(c_sweater, c_sweater_hi, t_grad * 0.38)

    # --- VELVETY MATTE-SATIN CHESTNUT HAIR & CRISP DOUBAO STUDIO MATERIALS ---
    m_hair = make_mat("doubao_hair", 0x35262C, roughness=0.48, coat=0.16)
    m_hair_hi = make_mat("doubao_hair_hi", 0x4A363E, roughness=0.42, coat=0.22)
    m_clip_b = make_mat("doubao_clip_blue", 0x1E5BFF, roughness=0.22, coat=0.75)
    m_clip_m = make_mat("doubao_clip_mint", 0x37E1BE, roughness=0.20, coat=0.75, emission_hex=0x37E1BE, emission_strength=0.42)
    m_eye_w = make_mat("doubao_sclera", 0xFFFDFC, roughness=0.14)
    m_eye_d = make_mat("doubao_eye_dark", 0x221728, roughness=0.08, coat=0.95)
    m_eye_b = make_mat("doubao_eye_blue", 0x4AC0FF, roughness=0.10, coat=0.95, emission_hex=0x3DA8FF, emission_strength=0.40)
    m_glint = make_mat("doubao_glint", 0xFFFFFF, roughness=0.05, emission_hex=0xFFFFFF, emission_strength=0.90)
    m_lash = make_mat("doubao_lash", 0x1D141C, roughness=0.24)
    m_nose = make_mat("doubao_nose", 0xF4BDA6, roughness=0.46)
    m_smile = make_mat("doubao_smile", 0xE26C7C, roughness=0.36)
    m_collar = make_mat("doubao_collar", 0xFFFFFF, roughness=0.42, coat=0.12)
    m_ribbon = make_mat("doubao_ribbon", 0x1E5BFF, roughness=0.36, coat=0.24)
    m_skirt = make_mat("doubao_skirt", 0x22345A, roughness=0.52)
    m_skirt_trim = make_mat("doubao_skirt_trim", 0x66C6FF, roughness=0.42)
    m_pack_w = make_mat("doubao_pack_white", 0xF5F9FF, roughness=0.32, coat=0.35)
    m_pack_b = make_mat("doubao_pack_blue", 0x2B7FFF, roughness=0.28, coat=0.45)
    m_pack_g = make_mat("doubao_pack_glow", 0x37E1BE, roughness=0.18, emission_hex=0x37E1BE, emission_strength=1.20)

    # =========================================================================
    # 1) ONE SILKY CONTINUOUS CATMULL-CLARK BOB HAIR SHELL (ZERO sausage seams, ZERO forehead poke-through!)
    #    Open cleanly across the face window (-148°..-32° around -Y) while wrapping seamlessly over
    #    the crown, temples, back of head, and curling gently INWARD at chin/jawline!
    # =========================================================================
    bm_bob = bmesh.new()
    n_u = 28  # angular segments around head (starts at right cheek -32°, goes CCW over back +90° to left cheek +212°!)
    ang_start = math.radians(-30.0)
    ang_end = math.radians(210.0)
    # Profile from top crown -> upper dome -> temple -> cheek swell -> inward-curled chin bob hem!
    # (rx_out, ry_out, z_rel, thick)
    bob_prof = [
        (0.050, 0.048,  0.228, 0.022),  # crown apex
        (0.145, 0.140,  0.208, 0.024),  # upper dome
        (0.214, 0.206,  0.142, 0.026),  # upper temple
        (0.242, 0.232,  0.045, 0.028),  # full mid-bob curve
        (0.244, 0.230, -0.058, 0.028),  # cheek-level bob volume
        (0.226, 0.212, -0.132, 0.024),  # gentle inward taper
        (0.190, 0.178, -0.170, 0.016),  # iconic inward-curled bob hem right at jawline!
    ]
    out_grid, in_grid = [], []
    for ri, (rx, ry, zr, th) in enumerate(bob_prof):
        orow, irow = [], []
        for k in range(n_u):
            u = k / (n_u - 1)
            a = ang_start + (ang_end - ang_start) * u
            ca, sa = math.cos(a), math.sin(a)
            # Subtle organic hair-silhouette fullness along sides & gentle soft bob curve toward front edge!
            edge_dist = min(u, 1.0 - u)
            front_taper = 1.0 - 0.12 * (1.0 - smoothstep(0.0, 0.14, edge_dist))
            # Soft inward tuck on lower cheek edges so bob frames the jawline gracefully!
            z_edge = zr + (0.016 if ri >= 5 else 0.0) * (1.0 - smoothstep(0.0, 0.20, edge_dist))
            # Gentle subtle organic wave so back hair feels silky, not geometric
            wave = 1.0 + 0.015 * math.sin(u * math.pi * 6.0) * smoothstep(0.1, 0.8, ri / 6.0)
            r_x = rx * wave
            r_y = ry * wave
            y_off = 0.016
            po = h + Vector((ca * r_x, sa * r_y + y_off, z_edge))
            pi = h + Vector((ca * max(0.02, r_x - th * front_taper), sa * max(0.02, r_y - th * front_taper) + y_off, z_edge + (0.008 if ri == 6 else -0.004)))
            orow.append(bm_bob.verts.new(po))
            irow.append(bm_bob.verts.new(pi))
        out_grid.append(orow)
        in_grid.append(irow)

    nr = len(bob_prof)
    for r in range(nr - 1):
        for k in range(n_u - 1):
            bm_bob.faces.new((out_grid[r][k], out_grid[r + 1][k], out_grid[r + 1][k + 1], out_grid[r][k + 1]))
            bm_bob.faces.new((in_grid[r][k], in_grid[r][k + 1], in_grid[r + 1][k + 1], in_grid[r + 1][k]))
    # Close bottom hem smoothly
    for k in range(n_u - 1):
        bm_bob.faces.new((out_grid[-1][k], in_grid[-1][k], in_grid[-1][k + 1], out_grid[-1][k + 1]))
    # Close left & right front vertical edges smoothly so cheek framing has clean rounded volume
    for r in range(nr - 1):
        bm_bob.faces.new((out_grid[r][0], in_grid[r][0], in_grid[r + 1][0], out_grid[r + 1][0]))
        bm_bob.faces.new((out_grid[r][-1], out_grid[r + 1][-1], in_grid[r + 1][-1], in_grid[r][-1]))
    # Cap top crown cleanly
    c_top = bm_bob.verts.new(h + Vector((0.0, 0.016, 0.232)))
    c_bot = bm_bob.verts.new(h + Vector((0.0, 0.016, 0.206)))
    for k in range(n_u - 1):
        bm_bob.faces.new((c_top, out_grid[0][k], out_grid[0][k + 1]))
        bm_bob.faces.new((c_bot, in_grid[0][k + 1], in_grid[0][k]))
    b._add_prop_bm(bm_bob, m_hair, "Head", subsurf=1, smooth=True)

    # Smooth crown cap dome bridging crown cleanly forward into bangs (STRICTLY above z = +0.06 so ZERO eye overlap!)
    b.prop_sphere(h + Vector((0.0, 0.014, 0.112)), (0.214, 0.200, 0.122), m_hair, "Head", segs=28, rings=16)

    # =========================================================================
    # 2) SILKY CONTINUOUS CURVED FOREHEAD BANGS CURTAIN (flattened smooth ribbon shell with soft airy notches!)
    # =========================================================================
    bm_bg = bmesh.new()
    n_bu = 21
    b_start = math.radians(-152.0)
    b_end = math.radians(-28.0)
    # 5 vertical rows tucking cleanly under crown dome & sweeping down to soft curved tips above her eyes!
    bang_rows = [
        (0.145, 0.138, 0.200, 0.014),
        (0.200, 0.192, 0.168, 0.020),
        (0.228, 0.220, 0.116, 0.022),
        (0.226, 0.220, 0.072, 0.018),
        (0.218, 0.212, 0.044, 0.008),  # soft tapered bang tips cleanly ABOVE eyes (eyes top at +0.036)!
    ]
    bo_g, bi_g = [], []
    for ri, (rx, ry, zr, th) in enumerate(bang_rows):
        orow, irow = [], []
        for k in range(n_bu):
            u = k / (n_bu - 1)
            a = b_start + (b_end - b_start) * u
            ca, sa = math.cos(a), math.sin(a)
            # Soft iconic Doubao curved bangs contour: slightly higher airy curve in center, sweeping slightly lower at temples!
            center_d = abs(u - 0.5) * 2.0  # 0 at center, 1 at temples
            arch = (1.0 - center_d * center_d) * 0.018 if ri >= 3 else 0.0
            # Two delicate airy feather notches on bottom edge!
            notch = 0.0
            if ri == 4:
                for nc in (0.34, 0.62):
                    nd = abs(u - nc)
                    if nd < 0.065:
                        notch += (1.0 - nd / 0.065) * 0.024
            z_cur = zr + arch + notch
            # Sides sweep seamlessly down along temples (-0.018) to merge smoothly into side bob!
            if ri >= 3 and center_d > 0.72:
                z_cur -= (center_d - 0.72) * 0.11
            y_off = 0.008
            po = h + Vector((ca * rx, sa * ry + y_off, z_cur))
            pi = h + Vector((ca * (rx - th), sa * (ry - th) + y_off, z_cur + 0.004))
            orow.append(bm_bg.verts.new(po))
            irow.append(bm_bg.verts.new(pi))
        bo_g.append(orow)
        bi_g.append(irow)

    nbr = len(bang_rows)
    for r in range(nbr - 1):
        for k in range(n_bu - 1):
            bm_bg.faces.new((bo_g[r][k], bo_g[r + 1][k], bo_g[r + 1][k + 1], bo_g[r][k + 1]))
            bm_bg.faces.new((bi_g[r][k], bi_g[r][k + 1], bi_g[r + 1][k + 1], bi_g[r + 1][k]))
    for k in range(n_bu - 1):
        bm_bg.faces.new((bo_g[-1][k], bi_g[-1][k], bi_g[-1][k + 1], bo_g[-1][k + 1]))
        bm_bg.faces.new((bo_g[0][k], bo_g[0][k + 1], bi_g[0][k + 1], bi_g[0][k]))
    for r in range(nbr - 1):
        bm_bg.faces.new((bo_g[r][0], bi_g[r][0], bi_g[r + 1][0], bo_g[r + 1][0]))
        bm_bg.faces.new((bo_g[r][-1], bo_g[r + 1][-1], bi_g[r + 1][-1], bi_g[r][-1]))
    b._add_prop_bm(bm_bg, m_hair, "Head", subsurf=1, smooth=True)

    # Cute delicate crown ahoge strand + twin iconic Doubao Blue & Mint-Cyan rounded hairclips on left temple!
    b.prop_tube(
        [h + Vector((0.00, 0.00, 0.220)), h + Vector((0.020, -0.025, 0.272)), h + Vector((0.066, -0.015, 0.288)), h + Vector((0.102, 0.005, 0.260))],
        [0.014, 0.013, 0.010, 0.004], m_hair_hi, "Head", segs=10, subsurf=1
    )
    b.prop_box(h + Vector((0.132, -0.188, 0.088)), (0.066, 0.016, 0.018), m_clip_b, "Head", rot=(0.06, -0.22, -0.56), bevel=0.007, subsurf=1)
    b.prop_box(h + Vector((0.152, -0.172, 0.064)), (0.056, 0.015, 0.016), m_clip_m, "Head", rot=(0.06, -0.16, -0.66), bevel=0.006, subsurf=1)

    # =========================================================================
    # 3) BIG CLEAR SPARKLING DOUBAO ANIME EYES + DELICATE LASHES + BUTTON NOSE + WARM SMILE!
    # =========================================================================
    for sx in (-1.0, 1.0):
        ex = sx * 0.072
        ez = -0.014
        # Clean bright sclera oval
        b.prop_sphere(h + Vector((ex, -0.182, ez)), (0.044, 0.018, 0.047), m_eye_w, "Head")
        # Deep warm espresso-indigo iris
        b.prop_sphere(h + Vector((ex * 0.98, -0.192, ez - 0.002)), (0.034, 0.018, 0.039), m_eye_d, "Head")
        # Luminous Doubao sky-blue lower iris reflection crescent
        b.prop_sphere(h + Vector((ex * 0.98, -0.203, ez - 0.018)), (0.023, 0.012, 0.014), m_eye_b, "Head")
        # Dual crisp bright white catchlights!
        b.prop_sphere(h + Vector((ex - 0.013, -0.209, ez + 0.014)), (0.012, 0.008, 0.012), m_glint, "Head")
        b.prop_sphere(h + Vector((ex + 0.014, -0.208, ez - 0.012)), (0.006, 0.005, 0.006), m_glint, "Head")
        # Graceful curved dark upper eyelash arc + soft delicate eyebrow peeking cleanly below bangs!
        b.prop_tube(
            [
                h + Vector((ex - sx * 0.036, -0.194, ez + 0.024)),
                h + Vector((ex,              -0.203, ez + 0.043)),
                h + Vector((ex + sx * 0.043, -0.184, ez + 0.028)),
            ],
            [0.006, 0.010, 0.008], m_lash, "Head", segs=8, subsurf=1
        )
        b.prop_tube(
            [
                h + Vector((ex - sx * 0.026, -0.192, ez + 0.058)),
                h + Vector((ex,              -0.196, ez + 0.064)),
                h + Vector((ex + sx * 0.028, -0.182, ez + 0.056)),
            ],
            [0.0045, 0.0055, 0.0045], m_hair, "Head", segs=8, subsurf=0
        )

    b.prop_sphere(h + Vector((0.0, -0.198, -0.046)), (0.014, 0.013, 0.012), m_nose, "Head")
    b.prop_tube(
        [
            h + Vector((-0.034, -0.188, -0.082)),
            h + Vector((-0.014, -0.194, -0.092)),
            h + Vector(( 0.014, -0.194, -0.092)),
            h + Vector(( 0.034, -0.188, -0.082)),
        ],
        [0.006, 0.008, 0.008, 0.006], m_smile, "Head", segs=8, subsurf=1
    )

    # =========================================================================
    # 4) CRISP 3D SCULPTED WHITE PETER-PAN COLLAR + BLUE RIBBON + RIBBED CUFFS + PLEATED NAVY SKIRT!
    #    (Eliminates ALL jagged vertex-color seams with crisp 3D cel-shaded garments!)
    # =========================================================================
    # White Peter-Pan collar wrapping proudly OUTSIDE the blue sweater neckline!
    collar_z = 1.418
    b.prop_torus(Vector((0.0, -0.020, collar_z + 0.010)), 0.118, 0.026, m_collar, "Chest", maj_s=28, min_s=12, scale=(1.12, 1.05, 0.85))
    for sx in (-1.0, 1.0):
        b.prop_sphere(
            Vector((sx * 0.072, -0.155, collar_z - 0.030)),
            (0.078, 0.026, 0.048), m_collar, "Chest", rot=(0.45, sx * 0.18, -sx * 0.34), segs=18, rings=12
        )
    # Cute royal-blue & mint-cyan bow tie sitting proudly in front of collar!
    b.prop_sphere(Vector((0.0, -0.188, collar_z - 0.052)), (0.024, 0.020, 0.022), m_ribbon, "Chest")
    for sx in (-1.0, 1.0):
        b.prop_cone(Vector((sx * 0.046, -0.185, collar_z - 0.054)), 0.032, 0.010, 0.058, m_ribbon, "Chest", segs=14, rot=(0.0, sx * math.pi * 0.5, 0.0), scale=(0.55, 0.85, 1.0), subsurf=1)
        b.prop_tube([Vector((sx * 0.012, -0.194, collar_z - 0.062)), Vector((sx * 0.032, -0.204, collar_z - 0.128))], [0.011, 0.015], m_clip_m, "Chest", segs=8, subsurf=0)

    # Crisp white ribbed sweater cuffs right at wrists (bound cleanly to LowerArm.L/R!)
    for sx, side in ((1.0, "L"), (-1.0, "R")):
        p_wr = anc[f"Hand.{side}"]
        b.prop_torus(p_wr + Vector((-sx * 0.035, 0.0, 0.0)), 0.048, 0.015, m_collar, f"LowerArm.{side}", maj_s=20, min_s=10, rot=(0.0, math.pi * 0.5, 0.0))

    # Crisp 3D A-line navy pleated skirt + flush sky-blue college hem stripe + white sweater waist rib (bound to Hips!)
    b.prop_torus(Vector((0.0, -0.030, 0.902)), 0.204, 0.025, m_collar, "Hips", maj_s=32, min_s=12, scale=(1.04, 0.92, 0.95))
    b.prop_cone(Vector((0.0, -0.030, 0.775)), 0.268, 0.208, 0.245, m_skirt, "Hips", segs=32, scale=(1.04, 0.94, 1.0), subsurf=0, edge_split_deg=55.0)
    b.prop_torus(Vector((0.0, -0.030, 0.678)), 0.258, 0.012, m_skirt_trim, "Hips", maj_s=32, min_s=10, scale=(1.04, 0.94, 1.0))

    # Crisp white ankle sock cuffs right above both sneakers (bound to LowerLeg.L/R!)
    for side in ("L", "R"):
        p_ank = anc[f"Foot.{side}"]
        b.prop_torus(p_ank + Vector((0.0, 0.0, 0.068)), 0.062, 0.014, m_collar, f"LowerLeg.{side}", maj_s=20, min_s=10)

    # =========================================================================
    # 5) SIGNATURE CHASE-CAM DETAIL: SLEEK DOUBAO WHITE-AND-BLUE AI MINI-BACKPACK WITH GLOWING MINT EMBLEM!
    # =========================================================================
    bp = anc["Chest"] + Vector((0.0, 0.215, -0.08))
    b.prop_box(bp, (0.235, 0.125, 0.265), m_pack_w, "Chest", bevel=0.042, subsurf=1)
    b.prop_box(bp + Vector((0.0, 0.012, 0.078)), (0.242, 0.132, 0.112), m_pack_b, "Chest", bevel=0.036, subsurf=1)
    b.prop_torus(bp + Vector((0.0, 0.068, -0.032)), 0.052, 0.011, m_pack_g, "Chest", maj_s=24, min_s=10, rot=(math.pi * 0.5, 0.0, 0.0))
    b.prop_sphere(bp + Vector((-0.018, 0.072, -0.022)), (0.009, 0.008, 0.009), m_pack_b, "Chest")
    b.prop_sphere(bp + Vector(( 0.018, 0.072, -0.022)), (0.009, 0.008, 0.009), m_pack_b, "Chest")
    b.prop_tube(
        [bp + Vector((-0.024, 0.072, -0.040)), bp + Vector((0.0, 0.075, -0.050)), bp + Vector((0.024, 0.072, -0.040))],
        [0.006, 0.007, 0.006], m_pack_b, "Chest", segs=8, subsurf=0
    )
    b.prop_torus(bp + Vector((0.0, -0.005, 0.140)), 0.044, 0.011, m_pack_b, "Chest", maj_s=18, min_s=8, rot=(math.pi * 0.5, 0.0, 0.0))

    b.finish("Avatar9_Doubao", paint_doubao, decimate_ratio=0.45, whole_head_blend=False)
    return export_glb("avatar_9.glb", export_skins=True)


def main():
    ensure_armature_template()
    only = set()
    if "--only" in sys.argv:
        idx = sys.argv.index("--only")
        if idx + 1 < len(sys.argv):
            only = {s.strip() for s in sys.argv[idx + 1].split(",") if s.strip()}

    builders = [
        ("superbike", build_superbike),
        ("meituan", lambda: build_delivery_scooter("meituan")),
        ("eleme", lambda: build_delivery_scooter("eleme")),
        ("avatar_0", build_avatar_0_penguin),
        ("avatar_1", build_avatar_1_laugh),
        ("avatar_2", build_avatar_2_shock_cat),
        ("avatar_3", build_avatar_3_noodle),
        ("avatar_4", build_avatar_4_log),
        ("avatar_5", build_avatar_5_what),
        ("avatar_6", build_avatar_6_phone),
        ("avatar_7", build_avatar_7_alien_cat),
        ("avatar_8", build_avatar_8_cowboy),
        ("avatar_9", build_avatar_9_doubao),
    ]
    print("=== Building HIGH-POLY Models (" + (", ".join(sorted(only)) if only else "ALL 13") + ") ===")
    for name, fn in builders:
        if only and name not in only:
            continue
        fn()
    print("=== EXPORT COMPLETE ===")


if __name__ == "__main__":
    main()
