"""
Blender Headless Stylized PBR Asset Generator for Vibe Moto (High-Quality Mode).
Run:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/build_blender_assets.py

Generates 8 sculpted, beveled, smooth-shaded PBR GLB models into public/models/:
  - superbike.glb  (aerodynamic neo-sport motorcycle chassis, fairing, tank, forks, exhausts, alloy wheels)
  - sedan.glb      (stylized sports coupe traffic car with glass cabin, wheel arches, LED light bars)
  - truck.glb      (stylized highway cargo truck with beveled cab, chrome grille, ribbed cargo box)
  - pine_tree.glb  (organic multi-tier sculpted stylized pine tree with roots)
  - palm_tree.glb  (gracefully curved ringed palm trunk + coconuts + arched fronds)
  - boulder.glb    (sculpted faceted natural rock formation)
  - crate.glb      (beveled sci-fi metallic powerup crate ~1.15m cube with glowing cyan/gold corner frames)
  - crystal.glb    (cluster of 3 faceted translucent-look glowing energy crystals on a beveled hex stone pedestal ~2.0m tall)
"""

import math
import os
import bmesh
import bpy
from mathutils import Vector

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(REPO_ROOT, "public", "models")
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_pbr_mat(name, base_color, metallic=0.0, roughness=0.45, emission=None, emission_strength=0.0, coat=0.0):
    mat = bpy.data.materials.new(name=name)
    if not mat.node_tree:
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if coat > 0 and "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if emission is not None and emission_strength > 0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
        elif "Emission" in bsdf.inputs:
            bsdf.inputs["Emission"].default_value = (*emission, 1.0)
    return mat


def set_smooth(obj, angle_deg=38.0):
    mesh = obj.data
    for poly in mesh.polygons:
        poly.use_smooth = True
    if hasattr(mesh, "use_auto_smooth"):
        mesh.use_auto_smooth = True
        mesh.auto_smooth_angle = math.radians(angle_deg)


def set_flat(obj):
    mesh = obj.data
    for poly in mesh.polygons:
        poly.use_smooth = False


def add_bevel(obj, width=0.03, segments=2):
    mod = obj.modifiers.new(name="Bevel", type="BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(32.0)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)


def add_box(name, size, loc, rot=(0, 0, 0), mat=None, bevel=0.03, segs=2, smooth=True):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel > 0:
        add_bevel(obj, bevel, segs)
    if smooth:
        set_smooth(obj)
    else:
        set_flat(obj)
    if mat:
        obj.data.materials.append(mat)
    return obj


def add_cyl(name, radius, depth, loc, rot=(0, 0, 0), verts=18, mat=None, smooth=True, bevel=0.0, segs=1):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    if bevel > 0:
        add_bevel(obj, bevel, segs)
    if smooth:
        set_smooth(obj)
    else:
        set_flat(obj)
    if mat:
        obj.data.materials.append(mat)
    return obj


def add_torus(name, major_r, minor_r, loc, rot=(0, 0, 0), maj_seg=22, min_seg=10, mat=None):
    bpy.ops.mesh.primitive_torus_add(
        major_radius=major_r,
        minor_radius=minor_r,
        major_segments=maj_seg,
        minor_segments=min_seg,
        location=loc,
        rotation=rot,
    )
    obj = bpy.context.active_object
    obj.name = name
    set_smooth(obj, 60.0)
    if mat:
        obj.data.materials.append(mat)
    return obj


def add_cone(name, r1, r2, depth, loc, rot=(0, 0, 0), verts=12, mat=None, smooth=True):
    bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=r1, radius2=r2, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    if smooth:
        set_smooth(obj, 42.0)
    else:
        set_flat(obj)
    if mat:
        obj.data.materials.append(mat)
    return obj


def add_sphere(name, radius, loc, scale=(1.0, 1.0, 1.0), rot=(0, 0, 0), segs=16, rings=10, mat=None, smooth=True):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=rings, radius=radius, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if smooth:
        set_smooth(obj, 65.0)
    else:
        set_flat(obj)
    if mat:
        obj.data.materials.append(mat)
    return obj


def export_glb(filename, export_texcoords=False):
    path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=export_texcoords,
        export_materials="EXPORT",
    )
    sz = os.path.getsize(path)
    print(f"[blender] exported {filename} ({sz:,} bytes)")
    return sz


# ---------------------------------------------------------------------------
# 1. SUPERBIKE.GLB  (Blender +Y -> Three.js -Z FORWARD, Blender +Z -> Three.js +Y UP)
# ---------------------------------------------------------------------------
def build_superbike():
    clear_scene()
    mat_primary = make_pbr_mat("bike_primary", (0.92, 0.92, 0.96), metallic=0.68, roughness=0.22, coat=0.9)
    mat_accent = make_pbr_mat("bike_accent", (0.08, 0.88, 0.82), metallic=0.45, roughness=0.25, emission=(0.08, 0.88, 0.82), emission_strength=0.65)
    mat_carbon = make_pbr_mat("bike_carbon", (0.09, 0.11, 0.15), metallic=0.25, roughness=0.42)
    mat_chrome = make_pbr_mat("bike_chrome", (0.85, 0.88, 0.92), metallic=0.95, roughness=0.14)
    mat_tire = make_pbr_mat("bike_tire", (0.05, 0.055, 0.065), metallic=0.0, roughness=0.82)
    mat_glass = make_pbr_mat("bike_glass", (0.06, 0.12, 0.22), metallic=0.15, roughness=0.08, coat=1.0)
    mat_head = make_pbr_mat("bike_headlight", (1.0, 0.97, 0.88), metallic=0.0, roughness=0.1, emission=(1.0, 0.95, 0.82), emission_strength=4.5)
    mat_tail = make_pbr_mat("bike_taillight", (1.0, 0.12, 0.2), metallic=0.0, roughness=0.15, emission=(1.0, 0.1, 0.18), emission_strength=3.8)

    # Front & Rear sculpted wheels (bottom of both tires cleanly grounded at Z=0.0)
    for wy, tire_r, tire_w in ((0.86, 0.27, 0.09), (-0.78, 0.26, 0.10)):
        wz = tire_r + tire_w
        add_torus(f"Tire_{wy}", tire_r, tire_w, (0, wy, wz), rot=(0, math.pi / 2, 0), maj_seg=22, min_seg=10, mat=mat_tire)
        add_torus(f"Rim_{wy}", tire_r - 0.06, 0.025, (0, wy, wz), rot=(0, math.pi / 2, 0), maj_seg=18, min_seg=8, mat=mat_accent)
        add_cyl(f"Hub_{wy}", 0.075, tire_w * 1.9, (0, wy, wz), rot=(0, math.pi / 2, 0), verts=12, mat=mat_chrome)
        add_cyl(f"Disc_{wy}", 0.17, 0.02, (0.085, wy, wz), rot=(0, math.pi / 2, 0), verts=16, mat=mat_chrome)
        for k in range(5):
            ang = k * (math.pi * 2 / 5)
            add_box(
                f"Spoke_{wy}_{k}",
                (0.03, 0.035, tire_r * 1.6),
                (0, wy, wz),
                rot=(ang, 0, 0),
                mat=mat_carbon,
                bevel=0.005,
                segs=1,
            )

    # Engine block & sculpted trellis frame
    add_box("EngineBlock", (0.34, 0.62, 0.38), (0, 0.02, 0.44), mat=mat_carbon, bevel=0.04, segs=2)
    add_box("BellyPan", (0.38, 0.84, 0.18), (0, 0.08, 0.25), rot=(0.08, 0, 0), mat=mat_primary, bevel=0.04, segs=2)

    # Sculpted aerodynamic fuel tank & side fairings
    add_box("FuelTank", (0.44, 0.56, 0.28), (0, 0.22, 0.84), rot=(-0.14, 0, 0), mat=mat_primary, bevel=0.08, segs=2)
    for sx in (-1, 1):
        add_box(f"FairingSide_{sx}", (0.14, 0.72, 0.42), (sx * 0.22, 0.44, 0.66), rot=(-0.22, sx * 0.1, sx * -0.08), mat=mat_primary, bevel=0.05, segs=2)
        add_box(f"Winglet_{sx}", (0.16, 0.24, 0.04), (sx * 0.31, 0.68, 0.72), rot=(0.18, sx * -0.15, sx * -0.22), mat=mat_accent, bevel=0.01, segs=1)

    # Sharp front nose cowl + tinted windscreen + twin LED headlights
    add_box("NoseCowl", (0.42, 0.54, 0.32), (0, 0.78, 0.84), rot=(-0.38, 0, 0), mat=mat_primary, bevel=0.07, segs=2)
    add_box("Windscreen", (0.32, 0.44, 0.05), (0, 0.70, 1.07), rot=(-0.62, 0, 0), mat=mat_glass, bevel=0.015, segs=2)
    for sx in (-1, 1):
        add_box(f"Headlight_{sx}", (0.11, 0.07, 0.06), (sx * 0.12, 1.02, 0.82), rot=(-0.32, sx * 0.22, 0), mat=mat_head, bevel=0.012, segs=1)
        add_cyl(f"Fork_{sx}", 0.032, 0.68, (sx * 0.13, 0.76, 0.65), rot=(0.36, 0, 0), verts=12, mat=mat_chrome)
        add_cyl(f"Handlebar_{sx}", 0.022, 0.30, (sx * 0.26, 0.56, 0.96), rot=(0, math.pi / 2 + sx * 0.18, sx * -0.18), verts=10, mat=mat_carbon)

    # Sculpted saddle + sleek upswept tail cowl + LED taillight bar
    add_box("Saddle", (0.32, 0.48, 0.11), (0, -0.24, 0.76), rot=(0.06, 0, 0), mat=mat_carbon, bevel=0.04, segs=2)
    add_box("TailCowl", (0.34, 0.64, 0.20), (0, -0.64, 0.88), rot=(0.24, 0, 0), mat=mat_primary, bevel=0.06, segs=2)
    add_box("TailAccent", (0.26, 0.42, 0.05), (0, -0.62, 0.99), rot=(0.24, 0, 0), mat=mat_accent, bevel=0.015, segs=1)
    add_box("TailLight", (0.24, 0.06, 0.06), (0, -0.95, 0.95), rot=(0.2, 0, 0), mat=mat_tail, bevel=0.012, segs=1)

    # Rear swingarm & dual swept titanium exhaust pipes
    for sx in (-1, 1):
        add_box(f"Swingarm_{sx}", (0.06, 0.68, 0.11), (sx * 0.16, -0.44, 0.38), rot=(0.05, 0, 0), mat=mat_carbon, bevel=0.015, segs=1)
        add_cyl(f"Exhaust_{sx}", 0.055, 0.62, (sx * 0.22, -0.62, 0.56), rot=(1.32, 0, sx * 0.08), verts=14, mat=mat_chrome)
        add_cyl(f"ExhaustTip_{sx}", 0.042, 0.08, (sx * 0.24, -0.92, 0.64), rot=(1.32, 0, sx * 0.08), verts=12, mat=mat_accent)

    return export_glb("superbike.glb")


# ---------------------------------------------------------------------------
# 2. SEDAN.GLB (Stylized Sports Coupe Traffic Car — body near-white for setColorAt tinting)
# ---------------------------------------------------------------------------
def build_sedan():
    clear_scene()
    mat_body = make_pbr_mat("car_body", (0.92, 0.93, 0.96), metallic=0.58, roughness=0.24, coat=0.85)
    mat_glass = make_pbr_mat("car_glass", (0.05, 0.09, 0.16), metallic=0.25, roughness=0.08, coat=1.0)
    mat_trim = make_pbr_mat("car_trim", (0.08, 0.09, 0.12), metallic=0.2, roughness=0.5)
    mat_tire = make_pbr_mat("car_tire", (0.05, 0.05, 0.06), metallic=0.0, roughness=0.85)
    mat_rim = make_pbr_mat("car_rim", (0.82, 0.85, 0.9), metallic=0.9, roughness=0.2)
    mat_head = make_pbr_mat("car_head", (1.0, 0.96, 0.86), emission=(1.0, 0.96, 0.84), emission_strength=4.0)
    mat_tail = make_pbr_mat("car_tail", (1.0, 0.1, 0.16), emission=(1.0, 0.08, 0.14), emission_strength=3.6)

    # Lower aerodynamic chassis + hood + trunk
    add_box("ChassisLower", (1.84, 4.18, 0.54), (0, 0, 0.54), mat=mat_body, bevel=0.14, segs=2)
    add_box("FrontSplitter", (1.86, 0.42, 0.14), (0, 1.94, 0.26), mat=mat_trim, bevel=0.04, segs=1)
    add_box("RearDiffuser", (1.80, 0.36, 0.18), (0, -1.96, 0.28), mat=mat_trim, bevel=0.04, segs=1)

    # Sculpted cabin & glasshouse
    add_box("CabinGlass", (1.50, 2.05, 0.56), (0, -0.14, 1.04), mat=mat_glass, bevel=0.16, segs=2)
    add_box("RoofCap", (1.42, 1.56, 0.10), (0, -0.18, 1.31), mat=mat_body, bevel=0.05, segs=2)
    add_box("Spoiler", (1.68, 0.28, 0.06), (0, -1.92, 0.94), rot=(0.12, 0, 0), mat=mat_trim, bevel=0.02, segs=1)

    # Headlights & full-width taillight bar
    for sx in (-1, 1):
        add_box(f"Head_{sx}", (0.38, 0.12, 0.12), (sx * 0.62, 2.04, 0.60), mat=mat_head, bevel=0.025, segs=1)
    add_box("TailBar", (1.56, 0.09, 0.11), (0, -2.06, 0.64), mat=mat_tail, bevel=0.02, segs=1)

    # 4 Sculpted wheels (bottom grounded cleanly at Z=0.0)
    for sx in (-0.88, 0.88):
        for wy in (1.32, -1.28):
            add_torus(f"Wheel_{sx}_{wy}", 0.26, 0.095, (sx, wy, 0.355), rot=(0, math.pi / 2, 0), maj_seg=18, min_seg=8, mat=mat_tire)
            add_cyl(f"Rim_{sx}_{wy}", 0.19, 0.17, (sx, wy, 0.355), rot=(0, math.pi / 2, 0), verts=12, mat=mat_rim)

    return export_glb("sedan.glb")


# ---------------------------------------------------------------------------
# 3. TRUCK.GLB (Stylized Highway Cargo Truck — near-white cab/cargo for clean tinting)
# ---------------------------------------------------------------------------
def build_truck():
    clear_scene()
    mat_cab = make_pbr_mat("truck_cab", (0.86, 0.90, 0.96), metallic=0.42, roughness=0.28, coat=0.65)
    mat_cargo = make_pbr_mat("truck_cargo", (0.92, 0.93, 0.96), metallic=0.18, roughness=0.48)
    mat_trim = make_pbr_mat("truck_trim", (0.09, 0.11, 0.15), metallic=0.25, roughness=0.5)
    mat_chrome = make_pbr_mat("truck_chrome", (0.86, 0.89, 0.93), metallic=0.92, roughness=0.18)
    mat_glass = make_pbr_mat("truck_glass", (0.05, 0.10, 0.18), metallic=0.2, roughness=0.08, coat=1.0)
    mat_tire = make_pbr_mat("truck_tire", (0.05, 0.05, 0.06), metallic=0.0, roughness=0.86)
    mat_head = make_pbr_mat("truck_head", (1.0, 0.96, 0.84), emission=(1.0, 0.95, 0.82), emission_strength=3.8)
    mat_tail = make_pbr_mat("truck_tail", (1.0, 0.12, 0.16), emission=(1.0, 0.1, 0.15), emission_strength=3.5)

    # Chassis rails
    add_box("TruckFrame", (2.10, 7.20, 0.34), (0, 0, 0.58), mat=mat_trim, bevel=0.04, segs=1)
    # Cab
    add_box("CabBody", (2.28, 2.05, 2.15), (0, 2.55, 1.72), mat=mat_cab, bevel=0.14, segs=2)
    add_box("CabWindshield", (2.06, 0.16, 0.82), (0, 3.54, 2.06), mat=mat_glass, bevel=0.04, segs=1)
    add_box("CabGrille", (1.76, 0.14, 0.62), (0, 3.55, 1.16), mat=mat_chrome, bevel=0.03, segs=1)
    add_box("CabBumper", (2.34, 0.28, 0.34), (0, 3.58, 0.56), mat=mat_trim, bevel=0.05, segs=1)
    for sx in (-1, 1):
        add_box(f"TruckHead_{sx}", (0.34, 0.12, 0.18), (sx * 0.86, 3.60, 0.86), mat=mat_head, bevel=0.02, segs=1)

    # Sculpted ribbed cargo container
    add_box("CargoBox", (2.42, 5.10, 2.58), (0, -1.10, 2.04), mat=mat_cargo, bevel=0.10, segs=2)
    for ry in (-3.0, -2.0, -1.0, 0.0, 1.0):
        add_box(f"CargoRib_{ry}", (2.48, 0.12, 2.48), (0, ry, 2.04), mat=mat_trim, bevel=0.02, segs=1)
    add_box("RearBumper", (2.36, 0.22, 0.26), (0, -3.66, 0.56), mat=mat_chrome, bevel=0.03, segs=1)
    for sx in (-1, 1):
        add_box(f"TruckTail_{sx}", (0.42, 0.10, 0.16), (sx * 0.84, -3.66, 0.88), mat=mat_tail, bevel=0.02, segs=1)

    # 6 Heavy wheels (front + dual rear axles, bottom grounded cleanly at Z=0.0)
    for sx in (-1.08, 1.08):
        for wy in (2.55, -1.55, -2.65):
            add_torus(f"TruckWheel_{sx}_{wy}", 0.35, 0.13, (sx, wy, 0.48), rot=(0, math.pi / 2, 0), maj_seg=18, min_seg=8, mat=mat_tire)
            add_cyl(f"TruckRim_{sx}_{wy}", 0.23, 0.23, (sx, wy, 0.48), rot=(0, math.pi / 2, 0), verts=12, mat=mat_chrome)

    return export_glb("truck.glb")


# ---------------------------------------------------------------------------
# 4. PINE_TREE.GLB (Stylized Sculpted Multi-Tier Pine)
# ---------------------------------------------------------------------------
def build_pine_tree():
    clear_scene()
    mat_bark = make_pbr_mat("pine_bark", (0.28, 0.18, 0.12), metallic=0.0, roughness=0.92)
    mat_leaf1 = make_pbr_mat("pine_leaf_dark", (0.09, 0.34, 0.22), metallic=0.0, roughness=0.72)
    mat_leaf2 = make_pbr_mat("pine_leaf_mid", (0.14, 0.46, 0.27), metallic=0.0, roughness=0.68)
    mat_leaf3 = make_pbr_mat("pine_leaf_top", (0.20, 0.56, 0.32), metallic=0.0, roughness=0.64)

    # Tapered trunk + flared root collar grounded at Z=0
    add_cone("Trunk", 0.62, 0.22, 4.6, (0, 0, 2.3), verts=10, mat=mat_bark, smooth=True)
    # 4 Sculpted stylized foliage cones with organic slight tilts
    tiers = [
        (3.3, 0.65, 3.6, 4.8, 0.03, mat_leaf1),
        (2.65, 0.45, 3.3, 7.1, -0.04, mat_leaf2),
        (1.95, 0.25, 3.0, 9.2, 0.03, mat_leaf2),
        (1.25, 0.04, 2.6, 11.1, -0.02, mat_leaf3),
    ]
    for i, (r1, r2, h, z, tilt, mat) in enumerate(tiers):
        obj = add_cone(f"Foliage_{i}", r1, r2, h, (0, 0, z), rot=(tilt, -tilt * 0.7, i * 0.7), verts=9, mat=mat, smooth=False)
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        for v in bm.verts:
            if v.co.z < 0:
                ang = math.atan2(v.co.y, v.co.x)
                ripple = 1.0 + 0.14 * math.sin(ang * 4.0 + i)
                v.co.x *= ripple
                v.co.y *= ripple
                v.co.z += 0.18 * math.cos(ang * 3.0 + i)
        bm.to_mesh(obj.data)
        bm.free()

    return export_glb("pine_tree.glb")


# ---------------------------------------------------------------------------
# 5. PALM_TREE.GLB (Curved Coastal Palm)
# ---------------------------------------------------------------------------
def build_palm_tree():
    clear_scene()
    mat_bark = make_pbr_mat("palm_bark", (0.42, 0.29, 0.19), metallic=0.0, roughness=0.88)
    mat_frond = make_pbr_mat("palm_frond", (0.16, 0.54, 0.26), metallic=0.0, roughness=0.62)
    mat_frond_tip = make_pbr_mat("palm_frond_tip", (0.24, 0.66, 0.30), metallic=0.0, roughness=0.58)
    mat_coco = make_pbr_mat("palm_coco", (0.28, 0.16, 0.08), metallic=0.0, roughness=0.75)

    # Segmented gracefully curving trunk grounded at Z=0
    segs = 7
    cur_x = 0.0
    cur_z = 0.0
    for i in range(segs):
        t0 = i / segs
        r1 = 0.44 * (1.0 - t0 * 0.48)
        r2 = 0.44 * (1.0 - (t0 + 1 / segs) * 0.48)
        tilt = 0.08 + t0 * 0.22
        seg_h = 1.15
        nx = cur_x + math.sin(tilt) * seg_h * 0.5
        nz = cur_z + math.cos(tilt) * seg_h * 0.5
        add_cone(f"PalmTrunk_{i}", r1, r2, seg_h + 0.12, (nx, 0, nz), rot=(0, tilt, 0), verts=9, mat=mat_bark, smooth=True)
        cur_x += math.sin(tilt) * seg_h
        cur_z += math.cos(tilt) * seg_h

    # Coconuts cluster
    for k in range(3):
        ang = k * (math.pi * 2 / 3)
        bpy.ops.mesh.primitive_ico_sphere_add(
            subdivisions=2,
            radius=0.22,
            location=(cur_x + math.cos(ang) * 0.24, math.sin(ang) * 0.24, cur_z - 0.15),
        )
        c = bpy.context.active_object
        c.name = f"Coconut_{k}"
        set_smooth(c)
        c.data.materials.append(mat_coco)

    # 7 Arched sculpted palm fronds
    for k in range(7):
        ang = k * (math.pi * 2 / 7)
        for p, (dist, dz, pitch, sx, sy, mat) in enumerate([
            (1.2, 0.28, -0.35, 1.5, 0.68, mat_frond),
            (2.4, -0.15, 0.35, 1.6, 0.46, mat_frond_tip),
        ]):
            fx = cur_x + math.cos(ang) * dist
            fy = math.sin(ang) * dist
            fz = cur_z + dz
            add_box(f"Frond_{k}_{p}", (sx, sy, 0.08), (fx, fy, fz), rot=(0, pitch, ang), mat=mat, bevel=0.02, segs=1, smooth=True)

    return export_glb("palm_tree.glb")


# ---------------------------------------------------------------------------
# 6. BOULDER.GLB (Sculpted Multi-Faceted Canyon Rock, grounded at Z=0)
# ---------------------------------------------------------------------------
def build_boulder():
    clear_scene()
    mat_rock = make_pbr_mat("canyon_rock", (0.58, 0.46, 0.36), metallic=0.0, roughness=0.90)
    mat_rock_dark = make_pbr_mat("canyon_rock_dark", (0.44, 0.34, 0.27), metallic=0.0, roughness=0.92)

    # Main sculpted boulder
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=2.15, location=(0, 0, 1.45))
    obj = bpy.context.active_object
    obj.name = "BoulderMain"
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    for v in bm.verts:
        nx, ny, nz = v.co.x, v.co.y, v.co.z
        disp = 1.0 + 0.22 * math.sin(nx * 1.6 + ny * 1.3) + 0.15 * math.cos(nz * 1.9 - nx * 1.1)
        v.co.x *= disp * 1.14
        v.co.y *= disp * 0.96
        v.co.z *= disp * 0.85
        if v.co.z < -1.45:
            v.co.z = -1.45
    bm.to_mesh(obj.data)
    bm.free()
    set_flat(obj)
    obj.data.materials.append(mat_rock)

    # Secondary grounded accent rock outcrop
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=1.15, location=(1.65, 0.72, 0.68))
    sub = bpy.context.active_object
    sub.name = "BoulderSub"
    bm2 = bmesh.new()
    bm2.from_mesh(sub.data)
    for v in bm2.verts:
        nx, ny, nz = v.co.x, v.co.y, v.co.z
        disp = 1.0 + 0.18 * math.cos(nx * 2.2 - ny * 1.8) + 0.12 * math.sin(nz * 2.4)
        v.co.x *= disp * 1.1
        v.co.y *= disp * 0.92
        v.co.z *= disp * 0.76
        if v.co.z < -0.68:
            v.co.z = -0.68
    bm2.to_mesh(sub.data)
    bm2.free()
    set_flat(sub)
    sub.data.materials.append(mat_rock_dark)

    return export_glb("boulder.glb")


# ---------------------------------------------------------------------------
# 7. CRATE.GLB (Beveled Sci-Fi Metallic Powerup Crate ~1.15m cube, centered at origin)
# ---------------------------------------------------------------------------
def build_crate():
    clear_scene()
    mat_hull = make_pbr_mat("crate_hull", (0.14, 0.18, 0.26), metallic=0.72, roughness=0.30, coat=0.4)
    mat_gold = make_pbr_mat("crate_gold", (1.0, 0.78, 0.24), metallic=0.82, roughness=0.22, emission=(0.85, 0.62, 0.14), emission_strength=0.45)
    mat_cyan = make_pbr_mat("crate_cyan", (0.12, 0.96, 0.90), metallic=0.25, roughness=0.14, emission=(0.08, 0.96, 0.90), emission_strength=2.6)
    mat_panel = make_pbr_mat("crate_panel", (0.24, 0.30, 0.42), metallic=0.62, roughness=0.34)

    # Recessed metallic inner core cube
    add_box("CoreHull", (0.94, 0.94, 0.94), (0, 0, 0), mat=mat_hull, bevel=0.05, segs=2)

    # Recessed glowing energy panels & diamond emblems on all 6 faces
    face_specs = [
        ((0, 0, 0.475), (0, 0, 0)),
        ((0, 0, -0.475), (math.pi, 0, 0)),
        ((0, 0.475, 0), (-math.pi / 2, 0, 0)),
        ((0, -0.475, 0), (math.pi / 2, 0, 0)),
        ((0.475, 0, 0), (0, math.pi / 2, 0)),
        ((-0.475, 0, 0), (0, -math.pi / 2, 0)),
    ]
    for i, (loc, rot) in enumerate(face_specs):
        # Recessed armored trim plate
        add_box(f"FacePlate_{i}", (0.72, 0.72, 0.05), loc, rot=rot, mat=mat_panel, bevel=0.015, segs=1)
        # Glowing cyan energy core inlay rotated 45 deg (diamond silhouette)
        n = Vector(loc).normalized()
        glow_loc = tuple(n * 0.505)
        add_box(f"CoreGlow_{i}", (0.36, 0.36, 0.05), glow_loc, rot=(rot[0], rot[1], rot[2] + math.pi / 4), mat=mat_cyan, bevel=0.012, segs=1)
        # Center gold core jewel
        jewel_loc = tuple(n * 0.53)
        add_box(f"CoreJewel_{i}", (0.15, 0.15, 0.05), jewel_loc, rot=rot, mat=mat_gold, bevel=0.01, segs=1)

    # 12 Outer sculpted edge frame rails (total span ~1.12m)
    e = 0.495
    rail_len = 0.96
    rail_t = 0.11
    for a in (-e, e):
        for b in (-e, e):
            add_box(f"RailX_{a}_{b}", (rail_len, rail_t, rail_t), (0, a, b), mat=mat_hull, bevel=0.02, segs=1)
            add_box(f"RailY_{a}_{b}", (rail_t, rail_len, rail_t), (a, 0, b), mat=mat_hull, bevel=0.02, segs=1)
            add_box(f"RailZ_{a}_{b}", (rail_t, rail_t, rail_len), (a, b, 0), mat=mat_hull, bevel=0.02, segs=1)

    # 8 Beveled gold sci-fi corner bumpers (1.15m outer span)
    c = 0.48
    for sx in (-1, 1):
        for sy in (-1, 1):
            for sz in (-1, 1):
                add_box(
                    f"Corner_{sx}_{sy}_{sz}",
                    (0.19, 0.19, 0.19),
                    (sx * c, sy * c, sz * c),
                    mat=mat_gold,
                    bevel=0.03,
                    segs=2,
                )

    return export_glb("crate.glb")


# ---------------------------------------------------------------------------
# 8. CRYSTAL.GLB (3 Faceted Glowing Energy Crystals on Hex Stone Pedestal ~2.0m tall)
# ---------------------------------------------------------------------------
def build_crystal_spire(name, radius, height, loc, rot, mat):
    """Builds a crisp 6-sided faceted crystal spire with local base at Z=0 tapering to sharp apex at Z=height."""
    shaft_h = height * 0.66
    bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=radius, depth=shaft_h, location=(0, 0, 0))
    obj = bpy.context.active_object
    obj.name = name
    bm = bmesh.new()
    bm.from_mesh(obj.data)

    # Shift cylinder so base sits cleanly at local z=0 and shoulder sits at z=shaft_h
    for v in bm.verts:
        v.co.z += shaft_h * 0.5
        if v.co.z < shaft_h * 0.5:
            v.co.x *= 0.82
            v.co.y *= 0.82
        else:
            v.co.x *= 1.08
            v.co.y *= 1.08

    bm.faces.ensure_lookup_table()
    bm.normal_update()
    # Poke the top hexagonal cap upward into a crisp faceted crystal apex
    top_faces = [f for f in bm.faces if f.normal.z > 0.7]
    if top_faces:
        res = bmesh.ops.poke(bm, faces=top_faces)
        for v in res["verts"]:
            v.co.z = height

    bm.normal_update()
    bm.to_mesh(obj.data)
    bm.free()

    obj.location = loc
    obj.rotation_euler = rot
    set_flat(obj)
    obj.data.materials.append(mat)
    return obj


def build_crystal():
    clear_scene()
    # Pedestal in neutral dark slate; crystal spires near-white icy-bright so setColorAt() tints resource nodes vividly!
    mat_pedestal_base = make_pbr_mat("crystal_stone_base", (0.34, 0.38, 0.46), metallic=0.18, roughness=0.78)
    mat_pedestal_rim = make_pbr_mat("crystal_stone_rim", (0.50, 0.56, 0.66), metallic=0.35, roughness=0.52)
    mat_crystal_main = make_pbr_mat(
        "crystal_main",
        (0.96, 0.99, 1.0),
        metallic=0.15,
        roughness=0.10,
        emission=(0.82, 0.94, 1.0),
        emission_strength=1.4,
        coat=1.0,
    )
    mat_crystal_side = make_pbr_mat(
        "crystal_side",
        (0.84, 0.95, 1.0),
        metallic=0.18,
        roughness=0.14,
        emission=(0.68, 0.88, 1.0),
        emission_strength=1.1,
        coat=1.0,
    )
    mat_crystal_shard = make_pbr_mat(
        "crystal_shard",
        (0.90, 0.97, 1.0),
        metallic=0.15,
        roughness=0.12,
        emission=(0.75, 0.92, 1.0),
        emission_strength=1.2,
        coat=1.0,
    )

    # Beveled hexagonal double-tier stone pedestal grounded at Z=0
    add_cyl("HexPedestalLower", 0.82, 0.22, (0, 0, 0.11), verts=6, mat=mat_pedestal_base, smooth=False, bevel=0.04, segs=2)
    add_cyl("HexPedestalUpper", 0.62, 0.16, (0, 0, 0.28), rot=(0, 0, math.pi / 6), verts=6, mat=mat_pedestal_rim, smooth=False, bevel=0.03, segs=2)

    # 3 Main sculpted faceted energy crystals rising from pedestal (~2.0m total height)
    build_crystal_spire("CrystalSpireMain", 0.28, 1.72, (0.0, 0.0, 0.28), (0.04, -0.05, 0.25), mat_crystal_main)
    build_crystal_spire("CrystalSpireLeft", 0.20, 1.24, (-0.30, 0.14, 0.26), (0.16, -0.34, 1.15), mat_crystal_side)
    build_crystal_spire("CrystalSpireRight", 0.18, 1.04, (0.30, -0.15, 0.26), (-0.22, 0.38, -0.65), mat_crystal_side)

    # 2 Small accent crystal shards nestled at base
    build_crystal_spire("CrystalShardA", 0.12, 0.62, (0.12, 0.30, 0.26), (-0.42, -0.12, 0.8), mat_crystal_shard)
    build_crystal_spire("CrystalShardB", 0.11, 0.54, (-0.18, -0.26, 0.26), (0.36, 0.22, 2.1), mat_crystal_shard)

    return export_glb("crystal.glb")


# ---------------------------------------------------------------------------
# 9. RIDER_TORSO.GLB (Sculpted Stylized Moto-Racer Torso + Aero Full-Face Helmet)
#    Origin = hip/waist pivot (0,0,0); Blender +Y = Forward (-Z Three), +Z = Up (+Y Three)
#    Named materials for dynamic per-player tinting:
#      char_jacket, char_accent, char_trim, char_helmet, char_visor
# ---------------------------------------------------------------------------
def build_rider_torso():
    clear_scene()
    mat_jacket = make_pbr_mat("char_jacket", (0.85, 0.88, 0.94), metallic=0.14, roughness=0.44, coat=0.25)
    mat_accent = make_pbr_mat("char_accent", (0.12, 0.92, 0.86), metallic=0.38, roughness=0.28, emission=(0.12, 0.92, 0.86), emission_strength=0.45)
    mat_trim = make_pbr_mat("char_trim", (0.11, 0.13, 0.17), metallic=0.26, roughness=0.42)
    mat_helmet = make_pbr_mat("char_helmet", (0.92, 0.94, 0.98), metallic=0.52, roughness=0.18, coat=1.0)
    mat_visor = make_pbr_mat("char_visor", (0.04, 0.08, 0.14), metallic=0.78, roughness=0.06, coat=1.0)

    # Athletic tapered waist & sculpted chest armor jacket
    add_cyl("Pelvis", 0.165, 0.14, (0, 0.0, 0.07), verts=14, mat=mat_trim, smooth=True, bevel=0.02, segs=1)
    add_box("BeltBuckle", (0.11, 0.05, 0.06), (0, 0.155, 0.08), mat=mat_accent, bevel=0.012, segs=1)
    add_box("LowerTorso", (0.35, 0.23, 0.26), (0, 0.01, 0.22), mat=mat_jacket, bevel=0.06, segs=2)
    add_box("UpperChest", (0.45, 0.28, 0.29), (0, 0.02, 0.41), rot=(-0.06, 0, 0), mat=mat_jacket, bevel=0.08, segs=2)

    # Sculpted chest armor plate & central reflective zipper accent
    add_box("ChestArmor", (0.32, 0.07, 0.22), (0, 0.14, 0.42), rot=(-0.08, 0, 0), mat=mat_trim, bevel=0.025, segs=2)
    add_box("ChestStripe", (0.06, 0.05, 0.34), (0, 0.16, 0.35), mat=mat_accent, bevel=0.012, segs=1)

    # Heroic sculpted back aero speed-hump & glowing spine ridge (front-and-center in Chase Cam!)
    add_box("BackArmorShell", (0.34, 0.12, 0.34), (0, -0.12, 0.38), rot=(0.14, 0, 0), mat=mat_trim, bevel=0.045, segs=2)
    add_sphere("AeroHump", 0.15, (0, -0.15, 0.45), scale=(0.88, 0.72, 1.15), rot=(0.24, 0, 0), segs=14, rings=8, mat=mat_jacket)
    add_box("SpineNeon", (0.055, 0.05, 0.30), (0, -0.21, 0.38), rot=(0.16, 0, 0), mat=mat_accent, bevel=0.012, segs=1)
    for sx in (-1, 1):
        add_box(f"BackWing_{sx}", (0.09, 0.05, 0.22), (sx * 0.13, -0.17, 0.42), rot=(0.14, sx * 0.2, sx * -0.15), mat=mat_accent, bevel=0.012, segs=1)
        # Sculpted shoulder pauldrons
        add_sphere(f"ShoulderPad_{sx}", 0.115, (sx * 0.255, 0.0, 0.49), scale=(1.05, 0.95, 0.85), segs=12, rings=8, mat=mat_trim)
        add_box(f"ShoulderTrim_{sx}", (0.08, 0.14, 0.03), (sx * 0.26, 0.0, 0.56), rot=(0, sx * 0.25, 0), mat=mat_accent, bevel=0.008, segs=1)

    # Neck collar & armored neck gaiter
    add_cyl("Collar", 0.115, 0.08, (0, 0.01, 0.56), verts=14, mat=mat_trim, smooth=True, bevel=0.015, segs=1)
    add_cyl("Neck", 0.075, 0.11, (0, 0.01, 0.61), verts=12, mat=mat_trim, smooth=True)

    # Sculpted Aerodynamic Full-Face Moto Helmet (centered at bz = 0.76)
    add_sphere("HelmetShell", 0.215, (0, -0.01, 0.76), scale=(0.94, 1.08, 0.98), segs=20, rings=14, mat=mat_helmet)
    # Sculpted aggressive jaw/chin guard
    add_box("ChinGuard", (0.25, 0.18, 0.12), (0, 0.15, 0.675), rot=(0.18, 0, 0), mat=mat_helmet, bevel=0.045, segs=2)
    add_box("ChinVent", (0.11, 0.06, 0.055), (0, 0.235, 0.67), mat=mat_trim, bevel=0.012, segs=1)
    # Wrap-around curved glossy panoramic racing visor
    add_sphere("VisorGlass", 0.205, (0, 0.045, 0.765), scale=(0.92, 1.02, 0.52), segs=18, rings=10, mat=mat_visor)
    # Crown racing ridge & dual rear aero spoiler fins (iconic silhouette from behind!)
    add_box("CrownCrest", (0.06, 0.30, 0.05), (0, -0.02, 0.96), rot=(-0.12, 0, 0), mat=mat_accent, bevel=0.015, segs=2)
    add_box("RearSpoiler", (0.24, 0.13, 0.055), (0, -0.20, 0.85), rot=(-0.28, 0, 0), mat=mat_trim, bevel=0.016, segs=2)
    add_box("RearSpoilerEdge", (0.22, 0.04, 0.035), (0, -0.26, 0.87), rot=(-0.28, 0, 0), mat=mat_accent, bevel=0.008, segs=1)
    for sx in (-1, 1):
        add_cyl(f"HelmetEarPod_{sx}", 0.055, 0.045, (sx * 0.20, 0.01, 0.75), rot=(0, math.pi / 2, 0), verts=12, mat=mat_trim, smooth=True, bevel=0.01, segs=1)

    return export_glb("rider_torso.glb")


# ---------------------------------------------------------------------------
# 10. RIDER_ARM.GLB (Sculpted Articulated Arm + Armored Elbow + Moto Gauntlet Glove)
#     Origin = shoulder joint (0,0,0), hangs down along -Z (Three.js -Y) to -0.56m
# ---------------------------------------------------------------------------
def build_rider_arm():
    clear_scene()
    mat_jacket = make_pbr_mat("char_jacket", (0.85, 0.88, 0.94), metallic=0.14, roughness=0.44, coat=0.25)
    mat_accent = make_pbr_mat("char_accent", (0.12, 0.92, 0.86), metallic=0.38, roughness=0.28)
    mat_trim = make_pbr_mat("char_trim", (0.11, 0.13, 0.17), metallic=0.26, roughness=0.42)

    add_sphere("ArmShoulder", 0.088, (0, 0, -0.02), segs=12, rings=8, mat=mat_jacket)
    add_cone("UpperArm", 0.068, 0.082, 0.22, (0, 0, -0.13), verts=12, mat=mat_jacket, smooth=True)
    add_sphere("ElbowJoint", 0.072, (0, -0.015, -0.25), scale=(0.95, 1.12, 1.05), segs=10, rings=8, mat=mat_trim)
    add_cone("Forearm", 0.056, 0.070, 0.20, (0, 0.01, -0.36), verts=12, mat=mat_jacket, smooth=True)
    add_cyl("WristCuff", 0.062, 0.045, (0, 0.01, -0.46), verts=12, mat=mat_accent, smooth=True)
    # Sculpted armored moto glove + knuckle guard
    add_box("GlovePalm", (0.095, 0.115, 0.11), (0, 0.015, -0.53), mat=mat_trim, bevel=0.028, segs=2)
    add_box("GloveKnuckle", (0.098, 0.045, 0.04), (0, 0.055, -0.52), mat=mat_accent, bevel=0.01, segs=1)

    return export_glb("rider_arm.glb")


# ---------------------------------------------------------------------------
# 11. RIDER_LEG.GLB (Sculpted Articulated Leg + Knee Slider + Armored Moto Boot)
#     Origin = hip joint (0,0,0), hangs down along -Z (Three.js -Y) to -0.68m
# ---------------------------------------------------------------------------
def build_rider_leg():
    clear_scene()
    mat_pants = make_pbr_mat("char_pants", (0.20, 0.24, 0.34), metallic=0.08, roughness=0.62)
    mat_accent = make_pbr_mat("char_accent", (0.12, 0.92, 0.86), metallic=0.38, roughness=0.28)
    mat_boots = make_pbr_mat("char_boots", (0.09, 0.10, 0.14), metallic=0.24, roughness=0.38)

    add_sphere("HipCap", 0.105, (0, 0, -0.02), segs=12, rings=8, mat=mat_pants)
    add_cone("Thigh", 0.084, 0.102, 0.28, (0, 0, -0.16), verts=14, mat=mat_pants, smooth=True)
    # Moto racing knee slider armor protruding slightly forward (+Y)
    add_sphere("KneePad", 0.088, (0, 0.032, -0.31), scale=(0.95, 0.85, 1.15), segs=12, rings=8, mat=mat_accent)
    add_cone("Shin", 0.072, 0.084, 0.22, (0, -0.005, -0.43), verts=14, mat=mat_pants, smooth=True)
    # Armored racing moto boot
    add_cyl("BootShaft", 0.082, 0.14, (0, 0.0, -0.55), verts=12, mat=mat_boots, smooth=True, bevel=0.015, segs=1)
    add_box("BootFoot", (0.145, 0.24, 0.10), (0, 0.05, -0.625), mat=mat_boots, bevel=0.035, segs=2)
    add_box("BootSole", (0.155, 0.25, 0.035), (0, 0.05, -0.665), mat=mat_accent, bevel=0.008, segs=1)

    return export_glb("rider_leg.glb")


# ---------------------------------------------------------------------------
# 12. DELIVERY_BOX.GLB (Aerodynamic Rounded Thermal Delivery Cargo Pod ~0.58m)
# ---------------------------------------------------------------------------
def build_delivery_box():
    clear_scene()
    mat_body = make_pbr_mat("deliv_body", (0.98, 0.78, 0.08), metallic=0.28, roughness=0.26, coat=0.75)
    mat_trim = make_pbr_mat("deliv_trim", (0.11, 0.13, 0.17), metallic=0.35, roughness=0.40)
    mat_accent = make_pbr_mat("deliv_accent", (0.98, 0.98, 1.0), metallic=0.2, roughness=0.2, emission=(0.95, 0.98, 1.0), emission_strength=0.9)

    add_box("PodMain", (0.58, 0.56, 0.50), (0, 0, 0.0), mat=mat_body, bevel=0.08, segs=2)
    add_box("PodLid", (0.60, 0.58, 0.10), (0, 0, 0.23), mat=mat_trim, bevel=0.03, segs=2)
    add_box("PodRack", (0.52, 0.52, 0.06), (0, 0, -0.26), mat=mat_trim, bevel=0.015, segs=1)
    # Glowing reflective safety light strips on rear & sides
    add_box("PodRearStrip", (0.42, 0.04, 0.08), (0, -0.285, 0.06), mat=mat_accent, bevel=0.01, segs=1)
    for sx in (-1, 1):
        add_box(f"PodSideBar_{sx}", (0.04, 0.36, 0.07), (sx * 0.295, 0, 0.06), mat=mat_accent, bevel=0.01, segs=1)

    return export_glb("delivery_box.glb")


# ---------------------------------------------------------------------------
# 13. GAS_STATION.GLB (Modern Highway Service Station & Glass 24H Convenience Store)
#     Matches WorldRenderer buildGasStationGroup footprint: ~11m x 15m, store at +X
# ---------------------------------------------------------------------------
def build_gas_station():
    clear_scene()
    mat_apron = make_pbr_mat("gas_apron", (0.34, 0.37, 0.42), metallic=0.05, roughness=0.86)
    mat_curb = make_pbr_mat("gas_curb", (0.76, 0.78, 0.82), metallic=0.08, roughness=0.72)
    mat_canopy_red = make_pbr_mat("gas_red", (0.84, 0.14, 0.16), metallic=0.45, roughness=0.24, coat=0.75)
    mat_canopy_white = make_pbr_mat("gas_white", (0.93, 0.95, 0.98), metallic=0.22, roughness=0.32)
    mat_steel = make_pbr_mat("gas_steel", (0.78, 0.82, 0.88), metallic=0.85, roughness=0.22)
    mat_dark = make_pbr_mat("gas_dark", (0.13, 0.15, 0.20), metallic=0.35, roughness=0.42)
    mat_glass = make_pbr_mat("gas_glass", (0.14, 0.32, 0.48), metallic=0.25, roughness=0.08, coat=1.0)
    mat_warm_glow = make_pbr_mat("gas_warm", (1.0, 0.94, 0.74), emission=(1.0, 0.92, 0.70), emission_strength=2.4)
    mat_cyan_glow = make_pbr_mat("gas_cyan", (0.14, 0.94, 0.90), emission=(0.12, 0.94, 0.90), emission_strength=2.0)
    mat_bollard = make_pbr_mat("gas_yellow", (0.98, 0.76, 0.12), metallic=0.25, roughness=0.34)

    # Chamfered concrete forecourt apron slab
    add_box("Forecourt", (15.8, 16.6, 0.20), (1.8, 0, 0.08), mat=mat_apron, bevel=0.06, segs=1)

    # Sculpted curved-edge cantilevered highway canopy
    add_box("CanopyFascia", (10.8, 15.2, 1.15), (0, 0, 5.58), mat=mat_canopy_red, bevel=0.22, segs=2)
    add_box("CanopyTrimTop", (11.0, 15.4, 0.18), (0, 0, 6.20), mat=mat_canopy_white, bevel=0.05, segs=1)
    add_box("CanopySoffit", (10.5, 14.8, 0.24), (0, 0, 4.92), mat=mat_canopy_white, bevel=0.06, segs=1)
    # Recessed glowing LED ceiling strips under canopy
    for gx in (-2.6, 0.0, 2.6):
        add_box(f"CanopyLight_{gx}", (0.45, 11.4, 0.10), (gx, 0, 4.78), mat=mat_warm_glow, bevel=0.02, segs=1)

    # 4 Sleek cylindrical steel support pillars + octagonal concrete bollards
    for px in (-3.2, 2.2):
        for py in (-4.6, 4.6):
            add_cyl(f"Pillar_{px}_{py}", 0.28, 4.85, (px, py, 2.48), verts=16, mat=mat_steel, smooth=True)
            add_cyl(f"PillarBase_{px}_{py}", 0.44, 0.72, (px, py, 0.44), verts=8, mat=mat_canopy_red, smooth=False, bevel=0.04, segs=1)
            add_cyl(f"PillarCap_{px}_{py}", 0.38, 0.24, (px, py, 4.78), verts=14, mat=mat_dark, smooth=True)

    # 2 Detailed fuel dispenser islands with digital screens, nozzles & yellow safety bollards
    for py in (-2.6, 2.6):
        add_box(f"PumpIsland_{py}", (1.85, 3.6, 0.22), (-1.6, py, 0.22), mat=mat_curb, bevel=0.08, segs=2)
        add_box(f"PumpBase_{py}", (0.95, 1.55, 1.05), (-1.6, py, 0.84), mat=mat_canopy_red, bevel=0.06, segs=2)
        add_box(f"PumpHead_{py}", (0.90, 1.48, 0.78), (-1.6, py, 1.66), mat=mat_canopy_white, bevel=0.06, segs=2)
        add_box(f"PumpScreen_{py}", (0.94, 0.96, 0.36), (-1.6, py, 1.72), mat=mat_cyan_glow, bevel=0.02, segs=1)
        add_box(f"PumpTopCap_{py}", (1.02, 1.62, 0.14), (-1.6, py, 2.08), mat=mat_dark, bevel=0.03, segs=1)
        for by_off in (-1.45, 1.45):
            add_cyl(f"Bollard_{py}_{by_off}", 0.10, 0.85, (-1.6, py + by_off, 0.72), verts=10, mat=mat_bollard, smooth=True, bevel=0.02, segs=1)

    # Modern 24H Glass-Curtain-Wall Convenience Store behind pumps (x = +5.6)
    add_box("StoreShell", (5.0, 11.4, 4.1), (5.6, 0, 2.15), mat=mat_canopy_white, bevel=0.10, segs=2)
    add_box("StoreParapet", (5.3, 11.7, 0.42), (5.6, 0, 4.32), mat=mat_canopy_red, bevel=0.08, segs=2)
    # Recessed warm-glowing storefront behind tinted glass curtain wall
    add_box("StoreGlow", (0.20, 9.6, 2.9), (3.18, 0, 1.72), mat=mat_warm_glow, bevel=0.0, segs=1)
    add_box("StoreGlass", (0.14, 9.8, 3.05), (3.08, 0, 1.72), mat=mat_glass, bevel=0.02, segs=1)
    # Architectural aluminum mullions framing storefront glass & sliding doors
    for my in (-4.8, -2.4, -0.95, 0.95, 2.4, 4.8):
        add_box(f"Mullion_{my}", (0.20, 0.12, 3.2), (3.06, my, 1.72), mat=mat_dark, bevel=0.015, segs=1)
    add_box("DoorHeader", (0.28, 10.0, 0.18), (3.05, 0, 3.28), mat=mat_dark, bevel=0.02, segs=1)
    # Rooftop HVAC condenser units
    for hy in (-2.8, 2.4):
        add_box(f"HVAC_{hy}", (1.5, 1.8, 0.85), (6.0, hy, 4.65), mat=mat_steel, bevel=0.05, segs=1)

    return export_glb("gas_station.glb")


# ---------------------------------------------------------------------------
# 14. DINER.GLB (Modern Stylized Highway Rest Café / "国道驿站")
#     Matches WorldRenderer buildDinerGroup footprint: building at -X, patio at +X
# ---------------------------------------------------------------------------
def build_diner():
    clear_scene()
    mat_patio = make_pbr_mat("diner_patio", (0.48, 0.46, 0.44), metallic=0.04, roughness=0.88)
    mat_stucco = make_pbr_mat("diner_stucco", (0.94, 0.91, 0.84), metallic=0.04, roughness=0.68)
    mat_timber = make_pbr_mat("diner_timber", (0.52, 0.31, 0.17), metallic=0.06, roughness=0.58)
    mat_roof = make_pbr_mat("diner_roof", (0.16, 0.20, 0.28), metallic=0.52, roughness=0.38)
    mat_awning = make_pbr_mat("diner_awning", (0.14, 0.36, 0.78), metallic=0.22, roughness=0.40)
    mat_glass = make_pbr_mat("diner_glass", (0.16, 0.30, 0.42), metallic=0.22, roughness=0.08, coat=1.0)
    mat_warm = make_pbr_mat("diner_warm", (1.0, 0.86, 0.56), emission=(1.0, 0.82, 0.48), emission_strength=2.2)
    mat_lantern = make_pbr_mat("diner_lantern", (1.0, 0.22, 0.16), emission=(1.0, 0.18, 0.12), emission_strength=2.8)
    mat_steel = make_pbr_mat("diner_steel", (0.72, 0.76, 0.82), metallic=0.82, roughness=0.26)
    mat_chair = make_pbr_mat("diner_chair", (0.86, 0.20, 0.22), metallic=0.18, roughness=0.38)
    mat_table = make_pbr_mat("diner_table", (0.96, 0.96, 0.98), metallic=0.12, roughness=0.28)
    mat_umbrella = make_pbr_mat("diner_umbrella", (0.95, 0.58, 0.14), metallic=0.05, roughness=0.58)

    # Raised stone terrace patio
    add_box("PatioSlab", (13.4, 15.6, 0.22), (0.4, 0, 0.09), mat=mat_patio, bevel=0.08, segs=1)

    # Main architectural café volume (x = -2.4)
    add_box("DinerPlinth", (8.2, 13.8, 0.75), (-2.4, 0, 0.48), mat=mat_roof, bevel=0.06, segs=1)
    add_box("DinerWalls", (7.8, 13.4, 3.85), (-2.4, 0, 2.65), mat=mat_stucco, bevel=0.12, segs=2)

    # Vertical cedar timber facade slats along upper band
    for sy in range(-6, 7):
        add_box(f"Slat_{sy}", (0.22, 0.24, 1.35), (1.56, sy * 1.0, 3.92), mat=mat_timber, bevel=0.03, segs=1)

    # Sweeping pitched standing-seam dark slate roof with generous overhanging eaves
    add_box("RoofLeft", (5.2, 14.8, 0.26), (-4.5, 0, 5.05), rot=(0, -0.26, 0), mat=mat_roof, bevel=0.05, segs=1)
    add_box("RoofRight", (5.2, 14.8, 0.26), (-0.3, 0, 5.05), rot=(0, 0.26, 0), mat=mat_roof, bevel=0.05, segs=1)
    add_box("RoofRidge", (0.55, 15.0, 0.34), (-2.4, 0, 5.72), mat=mat_timber, bevel=0.05, segs=1)
    add_cyl("Chimney", 0.38, 1.8, (-4.2, -4.0, 5.8), verts=12, mat=mat_roof, smooth=True, bevel=0.03, segs=1)

    # Panoramic warm-glowing storefront windows facing highway (+X)
    add_box("InteriorGlow", (0.16, 11.2, 2.45), (1.42, 0, 2.02), mat=mat_warm, bevel=0.0, segs=1)
    add_box("WindowGlass", (0.12, 11.4, 2.55), (1.54, 0, 2.02), mat=mat_glass, bevel=0.02, segs=1)
    for my in (-5.6, -2.8, 0.0, 2.8, 5.6):
        add_box(f"WinFrame_{my}", (0.22, 0.14, 2.7), (1.58, my, 2.02), mat=mat_roof, bevel=0.02, segs=1)

    # Cantilevered sloped patio awning + steel columns
    add_box("PatioAwning", (4.5, 14.2, 0.22), (3.5, 0, 3.62), rot=(0, 0.14, 0), mat=mat_awning, bevel=0.05, segs=2)
    add_box("AwningBeam", (0.22, 14.2, 0.26), (5.5, 0, 3.30), mat=mat_steel, bevel=0.03, segs=1)
    for py in (-6.2, 0.0, 6.2):
        add_cyl(f"PatioPost_{py}", 0.12, 3.3, (5.5, py, 1.68), verts=12, mat=mat_steel, smooth=True)

    # 4 Sculpted warm glowing spherical red lanterns hanging under the awning
    for ly in (-4.8, -1.6, 1.6, 4.8):
        add_cyl(f"LanternCord_{ly}", 0.02, 0.45, (5.1, ly, 3.22), verts=6, mat=mat_roof, smooth=False)
        add_sphere(f"Lantern_{ly}", 0.30, (5.1, ly, 2.88), scale=(1.0, 1.0, 1.18), segs=14, rings=10, mat=mat_lantern)
        add_cyl(f"LanternCap_{ly}", 0.14, 0.08, (5.1, ly, 3.20), verts=10, mat=mat_roof, smooth=True)

    # 2 Stylized Patio Bistro Tables + Sculpted Chairs + Parasol Umbrellas
    for ty in (-3.2, 3.2):
        add_cyl(f"TableTop_{ty}", 0.85, 0.08, (3.4, ty, 0.84), verts=16, mat=mat_table, smooth=True, bevel=0.02, segs=1)
        add_cyl(f"TableLeg_{ty}", 0.09, 0.78, (3.4, ty, 0.44), verts=10, mat=mat_steel, smooth=True)
        add_cyl(f"TableBase_{ty}", 0.42, 0.06, (3.4, ty, 0.22), verts=12, mat=mat_steel, smooth=True)
        # Umbrella pole & sculpted faceted canopy
        add_cyl(f"UmbPole_{ty}", 0.045, 2.45, (3.4, ty, 1.45), verts=8, mat=mat_steel, smooth=True)
        add_cone(f"UmbTop_{ty}", 1.55, 0.12, 0.46, (3.4, ty, 2.65), verts=8, mat=mat_umbrella, smooth=False)
        for cx in (-1.1, 1.1):
            add_cyl(f"ChairSeat_{ty}_{cx}", 0.26, 0.07, (3.4 + cx, ty, 0.50), verts=12, mat=mat_chair, smooth=True)
            add_cyl(f"ChairLeg_{ty}_{cx}", 0.05, 0.38, (3.4 + cx, ty, 0.31), verts=8, mat=mat_steel, smooth=True)
            add_box(f"ChairBack_{ty}_{cx}", (0.07, 0.44, 0.42), (3.4 + cx * 1.18, ty, 0.72), mat=mat_chair, bevel=0.02, segs=1)

    return export_glb("diner.glb")


# ---------------------------------------------------------------------------
# 15. LAP_ARCH.GLB (Sculpted Futuristic Racing Start/Finish Gantry Arch)
#     Matches ROAD_HALF_WIDTH + 1.3 = 8.9m half-span
# ---------------------------------------------------------------------------
def build_lap_arch():
    clear_scene()
    mat_steel = make_pbr_mat("arch_steel", (0.16, 0.19, 0.27), metallic=0.72, roughness=0.30)
    mat_silver = make_pbr_mat("arch_silver", (0.82, 0.86, 0.92), metallic=0.86, roughness=0.20)
    mat_cyan = make_pbr_mat("arch_cyan", (0.08, 0.96, 0.90), emission=(0.08, 0.96, 0.90), emission_strength=2.6)
    mat_gold = make_pbr_mat("arch_gold", (1.0, 0.78, 0.22), metallic=0.65, roughness=0.22, emission=(1.0, 0.76, 0.20), emission_strength=0.9)
    mat_red = make_pbr_mat("arch_red", (1.0, 0.14, 0.24), emission=(1.0, 0.14, 0.24), emission_strength=3.0)

    span = 8.9
    for sx in (-1, 1):
        # Chamfered concrete/steel base plinth
        add_box(f"Plinth_{sx}", (1.55, 1.85, 1.10), (sx * span, 0, 0.55), mat=mat_silver, bevel=0.14, segs=2)
        # Main swept structural pylon tower
        add_box(f"Tower_{sx}", (0.95, 1.20, 7.20), (sx * span, 0, 4.10), mat=mat_steel, bevel=0.10, segs=2)
        # Glowing cyan vertical race-strip inlay
        add_box(f"TowerGlow_{sx}", (0.14, 1.28, 6.20), (sx * (span - 0.44), 0, 4.10), mat=mat_cyan, bevel=0.02, segs=1)
        # Top aero crown cap
        add_box(f"TowerCap_{sx}", (1.35, 1.50, 0.55), (sx * span, 0, 7.80), mat=mat_gold, bevel=0.08, segs=2)

    # Overhead aerodynamic gantry bridge beam
    add_box("BridgeTop", (span * 2 + 1.6, 1.05, 0.55), (0, 0, 7.65), mat=mat_steel, bevel=0.10, segs=2)
    add_box("BridgeGoldTrim", (span * 2 + 1.2, 1.14, 0.16), (0, 0, 7.92), mat=mat_gold, bevel=0.03, segs=1)
    add_box("BridgeBot", (span * 2 - 0.4, 0.65, 0.28), (0, 0, 5.05), mat=mat_silver, bevel=0.05, segs=1)

    # 5 F1-style overhead start light pods under the gantry bridge
    for i in range(-2, 3):
        lx = i * 1.45
        add_box(f"LightPod_{i}", (0.62, 0.55, 0.34), (lx, 0, 4.78), mat=mat_steel, bevel=0.04, segs=1)
        add_cyl(f"StartLamp_{i}", 0.13, 0.60, (lx, 0, 4.78), rot=(math.pi / 2, 0, 0), verts=12, mat=mat_red, smooth=True)

    return export_glb("lap_arch.glb")


# ---------------------------------------------------------------------------
# 16. ARCH_BLOCK.GLB (Beveled 1x1x1 Architectural Module with clean box UVs)
# ---------------------------------------------------------------------------
def build_arch_block():
    clear_scene()
    mat_base = make_pbr_mat("arch_block_mat", (1.0, 1.0, 1.0), metallic=0.08, roughness=0.58)
    obj = add_box("ArchBlock", (1.0, 1.0, 1.0), (0, 0, 0), mat=mat_base, bevel=0.055, segs=2, smooth=True)

    # Generate clean cube-projected UVs in [0,1] on all faces so 256px PBR textures tile seamlessly
    bm = bmesh.new()
    bm.from_mesh(obj.data)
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
    bm.to_mesh(obj.data)
    bm.free()

    return export_glb("arch_block.glb", export_texcoords=True)


# ---------------------------------------------------------------------------
# 17. ARCH_PILLAR.GLB (Sculpted Architectural Timber/Fluted Column for LOG block 5)
# ---------------------------------------------------------------------------
def build_arch_pillar():
    clear_scene()
    mat_wood = make_pbr_mat("pillar_wood", (0.46, 0.30, 0.18), metallic=0.04, roughness=0.68)
    mat_ring = make_pbr_mat("pillar_ring", (0.28, 0.19, 0.12), metallic=0.14, roughness=0.52)
    mat_core = make_pbr_mat("pillar_core", (0.68, 0.50, 0.31), metallic=0.02, roughness=0.72)

    add_cyl("ColumnShaft", 0.44, 0.88, (0, 0, 0), verts=14, mat=mat_wood, smooth=True)
    add_cyl("ColumnCore", 0.36, 0.99, (0, 0, 0), verts=14, mat=mat_core, smooth=True)
    add_box("BasePlinth", (0.96, 0.96, 0.12), (0, 0, -0.44), mat=mat_ring, bevel=0.025, segs=1)
    add_box("TopCapital", (0.96, 0.96, 0.12), (0, 0, 0.44), mat=mat_ring, bevel=0.025, segs=1)

    return export_glb("arch_pillar.glb")


# ---------------------------------------------------------------------------
# 18. ARCH_FOLIAGE.GLB (Sculpted Botanical Hedge Cluster for LEAF block 6)
# ---------------------------------------------------------------------------
def build_arch_foliage():
    clear_scene()
    mat_l1 = make_pbr_mat("hedge_dark", (0.14, 0.44, 0.22), metallic=0.0, roughness=0.74)
    mat_l2 = make_pbr_mat("hedge_mid", (0.20, 0.56, 0.27), metallic=0.0, roughness=0.68)
    mat_l3 = make_pbr_mat("hedge_bright", (0.28, 0.68, 0.32), metallic=0.0, roughness=0.62)

    add_box("HedgeCore", (0.86, 0.86, 0.86), (0, 0, 0), mat=mat_l1, bevel=0.16, segs=2)
    lobes = [
        ((-0.24, -0.22, 0.22), 0.30, mat_l2),
        ((0.24, 0.20, 0.24), 0.31, mat_l3),
        ((0.22, -0.24, -0.18), 0.28, mat_l2),
        ((-0.24, 0.24, -0.20), 0.29, mat_l2),
        ((0.0, 0.0, 0.30), 0.28, mat_l3),
        ((0.0, -0.28, 0.05), 0.26, mat_l1),
        ((0.28, 0.0, 0.04), 0.27, mat_l2),
    ]
    for i, (loc, rad, mat) in enumerate(lobes):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=rad, location=loc)
        obj = bpy.context.active_object
        obj.name = f"HedgeLobe_{i}"
        set_flat(obj)
        obj.data.materials.append(mat)

    return export_glb("arch_foliage.glb")


# ---------------------------------------------------------------------------
# 19. ARCH_GLASS.GLB (Architectural Curtain-Wall Aluminum Frame & Glass for GLASS block 7)
# ---------------------------------------------------------------------------
def build_arch_glass():
    clear_scene()
    mat_frame = make_pbr_mat("glass_frame", (0.16, 0.20, 0.28), metallic=0.82, roughness=0.26)
    mat_pane = make_pbr_mat("glass_pane", (0.58, 0.88, 0.98), metallic=0.22, roughness=0.08, coat=1.0)

    # Outer 12 sleek anodized aluminum frame rails (1x1x1 outer envelope)
    e = 0.455
    t = 0.09
    for a in (-e, e):
        for b in (-e, e):
            add_box(f"GFrameX_{a}_{b}", (1.0, t, t), (0, a, b), mat=mat_frame, bevel=0.015, segs=1)
            add_box(f"GFrameY_{a}_{b}", (t, 1.0, t), (a, 0, b), mat=mat_frame, bevel=0.015, segs=1)
            add_box(f"GFrameZ_{a}_{b}", (t, t, 1.0), (a, b, 0), mat=mat_frame, bevel=0.015, segs=1)
    # Recessed translucent-look sky-tinted reflective glazing core
    add_box("GlassCore", (0.86, 0.86, 0.86), (0, 0, 0), mat=mat_pane, bevel=0.02, segs=1)

    return export_glb("arch_glass.glb")


# ---------------------------------------------------------------------------
# 20. ARCH_NEON.GLB (Modern Architectural LED Light Block for GLOW block 8)
# ---------------------------------------------------------------------------
def build_arch_neon():
    clear_scene()
    mat_housing = make_pbr_mat("neon_housing", (0.14, 0.17, 0.25), metallic=0.78, roughness=0.28)
    mat_cyan = make_pbr_mat("neon_cyan", (0.14, 0.94, 0.90), emission=(0.12, 0.94, 0.90), emission_strength=2.2)
    mat_gold = make_pbr_mat("neon_gold", (1.0, 0.84, 0.38), emission=(1.0, 0.82, 0.34), emission_strength=2.8)

    add_box("NeonCore", (0.88, 0.88, 0.88), (0, 0, 0), mat=mat_gold, bevel=0.04, segs=1)
    e = 0.45
    t = 0.11
    for a in (-e, e):
        for b in (-e, e):
            add_box(f"NRailX_{a}_{b}", (0.98, t, t), (0, a, b), mat=mat_housing, bevel=0.018, segs=1)
            add_box(f"NRailY_{a}_{b}", (t, 0.98, t), (a, 0, b), mat=mat_housing, bevel=0.018, segs=1)
            add_box(f"NRailZ_{a}_{b}", (t, t, 0.98), (a, b, 0), mat=mat_housing, bevel=0.018, segs=1)
    # 8 glowing cyan corner accents
    for sx in (-1, 1):
        for sy in (-1, 1):
            for sz in (-1, 1):
                add_box(f"NCorner_{sx}_{sy}_{sz}", (0.15, 0.15, 0.15), (sx * 0.43, sy * 0.43, sz * 0.43), mat=mat_cyan, bevel=0.02, segs=1)

    return export_glb("arch_neon.glb")


# ---------------------------------------------------------------------------
# 21. ARCH_COMPUTER.GLB (Sculpted Vibe-Coding Studio Workstation for COMPUTER block 10)
#     Fills 1x1x1 centered at (0,0,0), bottom at bz = -0.50
# ---------------------------------------------------------------------------
def build_arch_computer():
    clear_scene()
    mat_desk = make_pbr_mat("pc_desk", (0.16, 0.19, 0.26), metallic=0.45, roughness=0.36)
    mat_alu = make_pbr_mat("pc_alu", (0.76, 0.80, 0.86), metallic=0.88, roughness=0.20)
    mat_bezel = make_pbr_mat("pc_bezel", (0.07, 0.09, 0.13), metallic=0.35, roughness=0.32)
    mat_screen = make_pbr_mat("pc_screen", (0.04, 0.18, 0.22), emission=(0.06, 0.92, 0.84), emission_strength=1.8)
    mat_led = make_pbr_mat("pc_led", (0.12, 0.98, 0.68), emission=(0.12, 0.98, 0.68), emission_strength=3.0)
    mat_key = make_pbr_mat("pc_key", (0.24, 0.28, 0.36), metallic=0.25, roughness=0.42)

    # Compact studio console pedestal & bevel desk top (bottom cleanly at bz = -0.50)
    add_box("DeskBase", (0.94, 0.92, 0.36), (0, 0, -0.32), mat=mat_desk, bevel=0.04, segs=2)
    add_box("DeskTop", (0.98, 0.96, 0.06), (0, 0, -0.11), mat=mat_alu, bevel=0.02, segs=1)
    # Glowing cyan under-desk LED strip
    add_box("DeskLed", (0.86, 0.94, 0.03), (0, 0, -0.15), mat=mat_led, bevel=0.008, segs=1)

    # Ultrawide studio monitor + brushed aluminum stand
    add_box("MonStand", (0.18, 0.12, 0.20), (-0.08, -0.22, 0.02), mat=mat_alu, bevel=0.02, segs=1)
    add_box("MonFoot", (0.30, 0.22, 0.03), (-0.08, -0.18, -0.065), mat=mat_alu, bevel=0.01, segs=1)
    add_box("MonBody", (0.68, 0.06, 0.42), (-0.08, -0.20, 0.24), mat=mat_bezel, bevel=0.02, segs=2)
    add_box("MonScreen", (0.62, 0.02, 0.36), (-0.08, -0.165, 0.24), mat=mat_screen, bevel=0.006, segs=1)
    # Subtle side wing panels to give an ultrawide curved studio display look
    for sx in (-1, 1):
        add_box(f"MonWing_{sx}", (0.12, 0.055, 0.40), (-0.08 + sx * 0.36, -0.18, 0.24), rot=(0, 0, sx * -0.28), mat=mat_bezel, bevel=0.015, segs=1)

    # Tilted mechanical keyboard & mouse pad on front of desk
    add_box("Keyboard", (0.44, 0.18, 0.035), (-0.10, 0.22, -0.06), rot=(0.12, 0, 0), mat=mat_key, bevel=0.01, segs=1)
    add_box("Mouse", (0.08, 0.12, 0.035), (0.22, 0.22, -0.06), mat=mat_alu, bevel=0.015, segs=1)

    # Mini brushed-aluminum workstation tower on right side
    add_box("Tower", (0.20, 0.34, 0.42), (0.35, -0.10, 0.13), mat=mat_bezel, bevel=0.025, segs=2)
    add_box("TowerLed", (0.04, 0.02, 0.32), (0.35, 0.075, 0.13), mat=mat_led, bevel=0.006, segs=1)

    return export_glb("arch_computer.glb")


if __name__ == "__main__":
    sizes = {
        "superbike.glb": build_superbike(),
        "sedan.glb": build_sedan(),
        "truck.glb": build_truck(),
        "pine_tree.glb": build_pine_tree(),
        "palm_tree.glb": build_palm_tree(),
        "boulder.glb": build_boulder(),
        "crate.glb": build_crate(),
        "crystal.glb": build_crystal(),
        "rider_torso.glb": build_rider_torso(),
        "rider_arm.glb": build_rider_arm(),
        "rider_leg.glb": build_rider_leg(),
        "delivery_box.glb": build_delivery_box(),
        "gas_station.glb": build_gas_station(),
        "diner.glb": build_diner(),
        "lap_arch.glb": build_lap_arch(),
        "arch_block.glb": build_arch_block(),
        "arch_pillar.glb": build_arch_pillar(),
        "arch_foliage.glb": build_arch_foliage(),
        "arch_glass.glb": build_arch_glass(),
        "arch_neon.glb": build_arch_neon(),
        "arch_computer.glb": build_arch_computer(),
    }
    total = sum(sizes.values())
    print(f"[blender] ALL {len(sizes)} stylized PBR GLB models generated! Total: {total:,} bytes ({total / 1024:.1f} KB)")
