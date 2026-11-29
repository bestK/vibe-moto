"""
Blender 5.3 Zelda: Breath of the Wild Cel-Shaded CC0 + Custom Sculpted Asset Pipeline
for Vibe Moto.

Generates:
  - 9 DISTINCT individually modeled rigged avatar GLBs (avatar_0.glb .. avatar_8.glb)
    combining 9 distinct Quaternius Modular Men outfits + custom Blender-sculpted smooth
    3D heads, ears, beaks, scarves, hats, backpacks, tails & floating crests skinned to
    the real CharacterArmature Head/Chest/Hips bones (height 1.78m, feet at Z=0, 19-bone
    clean skeleton, material slots replaced IN-PLACE without .clear()).
  - 5 DISTINCT refined animal GLBs (animal_cow, animal_sheep, animal_dog, animal_boar,
    animal_goose) oriented facing Blender +X (-> Three.js +X), grounded at Z=0, with
    TRUE BVH-raytraced Ambient Occlusion baked into COLOR_0.
  - Enhanced superbike.glb (Kenney motorcycle + smooth tinted windscreen + LED headlight
    & taillight accents + crisp bike_* materials) and sleek race_car.glb (Kenney
    race-future.glb, length 4.35m, facing +Y, BVH AO baked, neutral tintable body).
  - Refreshed Zelda-vibrant BVH-AO-baked world assets: pine_tree, palm_tree, boulder,
    sedan, truck, police, crate, crystal, gas_station, diner, lap_arch, delivery_box,
    character_human, and arch_{block,pillar,foliage,glass,neon,computer}.

Run:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/build_zelda_assets.py
"""

import math
import os
import bmesh
import bpy
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(REPO_ROOT, "public", "models")
SCRATCH = (
    "/Users/liuhaorannvpengyou/Library/Application Support/baocode/antigravity/home/"
    "antigravity-cli/brain/e73f9b21-d420-4ef3-9b2c-86df7ce11bc2/scratch/cc0_assets"
)
os.makedirs(OUT_DIR, exist_ok=True)


# ---------------------------------------------------------------------------
# Core Utilities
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


def make_pbr_mat(
    name,
    color_rgb,
    metallic=0.0,
    roughness=0.62,
    emission=None,
    emission_strength=0.0,
    coat=0.0,
):
    mat = bpy.data.materials.new(name=name)
    if not mat.node_tree:
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color_rgb, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if coat > 0 and "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if emission is not None and emission_strength > 0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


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


def flatten_hierarchy(objs):
    """Unparents meshes keeping world transforms and removes empty/armature wrapper nodes."""
    meshes = [o for o in objs if o.type == "MESH"]
    for m in meshes:
        mw = m.matrix_world.copy()
        m.parent = None
        m.matrix_world = mw
    for o in list(objs):
        if o.type in ("EMPTY", "ARMATURE"):
            bpy.data.objects.remove(o, do_unlink=True)
    return meshes


def normalize_meshes(
    meshes,
    rot_z=0.0,
    target_height=None,
    target_length=None,
    target_width=None,
    center_xy=True,
    ground_z=True,
    center_z=False,
):
    if rot_z != 0.0:
        r_mat = Matrix.Rotation(rot_z, 4, "Z")
        for m in meshes:
            m.matrix_world = r_mat @ m.matrix_world
    apply_all_transforms(meshes)

    mins, maxs = scene_bounds(meshes)
    sz = maxs - mins
    scale = 1.0
    if target_height is not None and sz.z > 1e-4:
        scale = target_height / sz.z
    elif target_length is not None and sz.y > 1e-4:
        scale = target_length / sz.y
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
    if abs(dx) > 1e-5 or abs(dy) > 1e-5 or abs(dz) > 1e-5:
        t_mat = Matrix.Translation((dx, dy, dz))
        for m in meshes:
            m.matrix_world = t_mat @ m.matrix_world
        apply_all_transforms(meshes)


def build_hemisphere_dirs(n=16):
    dirs = []
    golden = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(n):
        z = (i + 0.5) / n
        r = math.sqrt(max(0.0, 1.0 - z * z))
        theta = golden * i
        dirs.append(Vector((math.cos(theta) * r, math.sin(theta) * r, z)).normalized())
    return dirs


HEMI_DIRS = build_hemisphere_dirs(16)


def bake_bvh_ao_and_material_colors(
    meshes,
    ao_strength=0.40,
    ao_dist=1.8,
    height_grad=0.14,
    ground_plane=True,
    emissive_boost=0.38,
):
    """
    Combines all static meshes into a single BVH for TRUE raytraced Ambient Occlusion + subtle
    sunlit Zelda sky-to-ground gradient, baking (material_base_color * AO) directly into COLOR_0
    and wiring ShaderNodeVertexColor -> Principled BSDF so Blender 5.3 exports COLOR_0 cleanly!
    """
    bm_all = bmesh.new()
    for o in meshes:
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

    mins, maxs = scene_bounds(meshes)
    z_min = mins.z
    z_span = max(0.01, maxs.z - mins.z)

    for o in meshes:
        mesh = o.data
        if not mesh.color_attributes:
            mesh.color_attributes.new(name="Color", type="BYTE_COLOR", domain="CORNER")
        col_attr = mesh.color_attributes.active_color

        slot_colors = []
        for mat in mesh.materials:
            if mat and mat.use_nodes:
                bsdf = mat.node_tree.nodes.get("Principled BSDF")
                if bsdf:
                    bc = bsdf.inputs["Base Color"].default_value
                    r, g, b = bc[0], bc[1], bc[2]
                    if (
                        "Emission Strength" in bsdf.inputs
                        and bsdf.inputs["Emission Strength"].default_value > 0
                    ):
                        es = bsdf.inputs["Emission Strength"].default_value * emissive_boost
                        ec = bsdf.inputs["Emission Color"].default_value
                        r = min(1.0, r + ec[0] * es)
                        g = min(1.0, g + ec[1] * es)
                        b = min(1.0, b + ec[2] * es)
                    slot_colors.append((r, g, b))
                    continue
            slot_colors.append((0.88, 0.88, 0.88))
        if not slot_colors:
            slot_colors.append((0.88, 0.88, 0.88))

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
            origin = wp + wn * 0.015
            for d in HEMI_DIRS:
                wdir = (tx * d.x + ty * d.y + wn * d.z).normalized()
                hit_loc, _, _, hit_dist = bvh.ray_cast(origin, wdir, ao_dist)
                if hit_loc is not None:
                    occ += 1.0 - (hit_dist / ao_dist) * 0.65
                elif ground_plane and wdir.z < -0.05:
                    t_g = (z_min - origin.z) / wdir.z
                    if 0.0 < t_g < ao_dist:
                        occ += (1.0 - (t_g / ao_dist) * 0.7) * 0.68

            ao = 1.0 - min(1.0, occ / len(HEMI_DIRS)) * ao_strength
            h_t = max(0.0, min(1.0, (wp.z - z_min) / z_span))
            grad = (1.0 - height_grad) + height_grad * (h_t ** 0.68)
            sky_bias = 0.94 + 0.08 * max(-1.0, min(1.0, wn.z))
            v_ao[v.index] = max(0.42, min(1.08, ao * grad * sky_bias))

        for poly in mesh.polygons:
            mi = poly.material_index if poly.material_index < len(slot_colors) else 0
            br, bg, bb = slot_colors[mi]
            for li in poly.loop_indices:
                vi = mesh.loops[li].vertex_index
                f = v_ao[vi]
                col_attr.data[li].color = (
                    min(1.0, br * f),
                    min(1.0, bg * f),
                    min(1.0, bb * f),
                    1.0,
                )

        vc_mat = bpy.data.materials.get("ao_baked_vc")
        if not vc_mat:
            vc_mat = bpy.data.materials.new(name="ao_baked_vc")
            vc_mat.use_nodes = True
            nt = vc_mat.node_tree
            bsdf = nt.nodes.get("Principled BSDF")
            bsdf.inputs["Roughness"].default_value = 0.70
            bsdf.inputs["Metallic"].default_value = 0.05
            vcol = nt.nodes.new("ShaderNodeVertexColor")
            vcol.layer_name = "Color"
            nt.links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
        mesh.materials.clear()
        mesh.materials.append(vc_mat)
        for poly in mesh.polygons:
            poly.material_index = 0


def sample_colormap_face_rgb(obj, img):
    w, h = img.size
    if w == 0 or h == 0:
        return {}
    pix = list(img.pixels)
    uv_layer = obj.data.uv_layers.active
    if not uv_layer:
        return {}
    uvs = uv_layer.data
    out = {}
    for poly in obj.data.polygons:
        u_sum = 0.0
        v_sum = 0.0
        n = len(poly.loop_indices)
        for li in poly.loop_indices:
            u_sum += uvs[li].uv[0]
            v_sum += uvs[li].uv[1]
        u = (u_sum / n) % 1.0
        v = (v_sum / n) % 1.0
        ix = max(0, min(w - 1, int(u * w)))
        iy = max(0, min(h - 1, int(v * h)))
        idx = (iy * w + ix) * 4
        out[poly.index] = (pix[idx], pix[idx + 1], pix[idx + 2])
    return out


def load_image_for_kenney(glb_path):
    for img in bpy.data.images:
        if img.size[0] > 0:
            return img
    tex_path = os.path.join(os.path.dirname(glb_path), "Textures", "colormap.png")
    if os.path.exists(tex_path):
        return bpy.data.images.load(tex_path)
    return None


def assign_split_materials(obj, face_to_mat_idx, mats):
    obj.data.materials.clear()
    for m in mats:
        obj.data.materials.append(m)
    for poly in obj.data.polygons:
        poly.material_index = face_to_mat_idx.get(poly.index, 0)
        poly.use_smooth = True


def export_glb(filename, export_texcoords=False, export_colors=True, export_skins=False):
    path = os.path.join(OUT_DIR, filename)
    kwargs = dict(
        filepath=path,
        export_format="GLB",
        export_yup=True,
        export_apply=not export_skins,
        export_normals=True,
        export_texcoords=export_texcoords,
        export_attributes=export_colors,
        export_materials="EXPORT",
        export_skins=export_skins,
        export_animations=False,
    )
    if export_colors:
        kwargs["export_vertex_color"] = "MATERIAL"
    bpy.ops.export_scene.gltf(**kwargs)
    sz = os.path.getsize(path)
    print(f"[zelda-blender] exported {filename} ({sz:,} bytes)")
    return sz


# ---------------------------------------------------------------------------
# Smooth Sculpting Primitives Helper (World-space, tagged with target bone!)
# ---------------------------------------------------------------------------
class SculptBuilder:
    """Builds smooth cel-shading-friendly 3D shapes in world space and skins them to rig bones."""

    def __init__(self):
        self.parts = []  # list of (obj, bone_name)

    def _finish(self, obj, mat, bone_name, smooth=True, scale=None, rot=None):
        if scale is not None:
            obj.scale = scale
        if rot is not None:
            obj.rotation_euler = rot
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        for p in obj.data.polygons:
            p.use_smooth = smooth
        obj.data.materials.append(mat)
        self.parts.append((obj, bone_name))
        return obj

    def sphere(self, loc, rad_xyz, mat, bone="Head", segs=16, rings=10, rot=(0, 0, 0)):
        bpy.ops.mesh.primitive_uv_sphere_add(
            segments=segs, ring_count=rings, radius=1.0, location=loc
        )
        o = bpy.context.active_object
        return self._finish(o, mat, bone, smooth=True, scale=rad_xyz, rot=rot)

    def box(self, loc, size, mat, bone="Head", bevel=0.015, rot=(0, 0, 0), segs=2, smooth=True):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
        o = bpy.context.active_object
        o.scale = size
        bpy.ops.object.select_all(action="DESELECT")
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.transform_apply(scale=True)
        if bevel > 0:
            mod = o.modifiers.new("Bevel", "BEVEL")
            mod.width = bevel
            mod.segments = segs
            bpy.ops.object.modifier_apply(modifier=mod.name)
        return self._finish(o, mat, bone, smooth=smooth, rot=rot)

    def cyl(
        self,
        loc,
        rad,
        depth,
        mat,
        bone="Head",
        verts=16,
        rot=(0, 0, 0),
        scale=(1, 1, 1),
        smooth=True,
    ):
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=verts, radius=rad, depth=depth, location=loc
        )
        o = bpy.context.active_object
        return self._finish(o, mat, bone, smooth=smooth, scale=scale, rot=rot)

    def cone(
        self,
        loc,
        r1,
        r2,
        depth,
        mat,
        bone="Head",
        verts=14,
        rot=(0, 0, 0),
        scale=(1, 1, 1),
        smooth=True,
    ):
        bpy.ops.mesh.primitive_cone_add(
            vertices=verts, radius1=r1, radius2=r2, depth=depth, location=loc
        )
        o = bpy.context.active_object
        return self._finish(o, mat, bone, smooth=smooth, scale=scale, rot=rot)

    def torus(
        self,
        loc,
        major_r,
        minor_r,
        mat,
        bone="Head",
        maj_s=20,
        min_s=10,
        rot=(0, 0, 0),
        scale=(1, 1, 1),
    ):
        bpy.ops.mesh.primitive_torus_add(
            major_segments=maj_s,
            minor_segments=min_s,
            major_radius=major_r,
            minor_radius=minor_r,
            location=loc,
        )
        o = bpy.context.active_object
        return self._finish(o, mat, bone, smooth=True, scale=scale, rot=rot)

    def tube(self, points, radii, mat, bone="Head", ring_verts=10):
        """Creates a smooth organic tapered tube along 3D world-space centerline points (tails, scarves, necks, twigs)."""
        mesh = bpy.data.meshes.new("TubeMesh")
        obj = bpy.data.objects.new("Tube", mesh)
        bpy.context.collection.objects.link(obj)
        bm = bmesh.new()

        rings = []
        n_pts = len(points)
        for i, p in enumerate(points):
            pt = Vector(p)
            r = radii[i]
            if i == 0:
                tang = (Vector(points[1]) - pt).normalized()
            elif i == n_pts - 1:
                tang = (pt - Vector(points[i - 1])).normalized()
            else:
                tang = (Vector(points[i + 1]) - Vector(points[i - 1])).normalized()
            if tang.length < 1e-5:
                tang = Vector((0, 0, 1))
            ref = Vector((0, 0, 1)) if abs(tang.z) < 0.9 else Vector((1, 0, 0))
            u = ref.cross(tang).normalized()
            v = tang.cross(u).normalized()
            ring = []
            for k in range(ring_verts):
                ang = (2.0 * math.pi * k) / ring_verts
                pos = pt + (u * math.cos(ang) + v * math.sin(ang)) * r
                ring.append(bm.verts.new(pos))
            rings.append(ring)

        for i in range(n_pts - 1):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(ring_verts):
                kn = (k + 1) % ring_verts
                bm.faces.new([r0[k], r0[kn], r1[kn], r1[k]])

        # Cap start and end smoothly
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()

        for p in mesh.polygons:
            p.use_smooth = True
        mesh.materials.append(mat)
        self.parts.append((obj, bone))
        return obj

    def bind_to_armature(self, arm, mesh_name="Avatar_Sculpt"):
        """Assigns vertex groups by bone, joins all sculpted parts into 1 lean mesh, and skins cleanly to arm."""
        if not self.parts:
            return None

        objs = []
        for obj, bone_name in self.parts:
            vg = obj.vertex_groups.new(name=bone_name)
            vg.add(list(range(len(obj.data.vertices))), 1.0, "REPLACE")
            objs.append(obj)

        bpy.ops.object.select_all(action="DESELECT")
        for o in objs:
            o.select_set(True)
        bpy.context.view_layer.objects.active = objs[0]
        if len(objs) > 1:
            bpy.ops.object.join()
        joined = bpy.context.active_object
        joined.name = mesh_name

        # Transform vertices directly into arm's local space so matrix_parent_inverse is Identity
        # (matches Suit_Body/Suit_Legs/Suit_Feet parenting 100% identically!)
        arm_inv = arm.matrix_world.inverted()
        local_xf = arm_inv @ joined.matrix_world
        joined.data.transform(local_xf)
        joined.matrix_world = arm.matrix_world.copy()
        joined.parent = arm
        joined.matrix_parent_inverse = Matrix.Identity(4)
        joined.location = (0.0, 0.0, 0.0)
        joined.rotation_euler = (0.0, 0.0, 0.0)
        joined.scale = (1.0, 1.0, 1.0)

        mod = joined.modifiers.new(name="Armature", type="ARMATURE")
        mod.object = arm
        return joined


# ---------------------------------------------------------------------------
# Quaternius Modular Men Base Preparation (Used by ALL 9 Avatars + Human)
# ---------------------------------------------------------------------------
def prepare_modular_man(
    glb_name,
    remove_head=True,
    remove_backpack=True,
    decimate_ratio=0.38,
    target_height=1.78,
):
    """
    Loads a Quaternius modular_men GLB, fixes Adventurer's pose-vs-rest offset cleanly,
    removes Icosphere & finger bones (merging weights into Hand.L/R), scales uniformly to
    1.78m height grounded at Z=0, decimates heavy body meshes cleanly, and returns
    (arm, remaining_meshes, anchor_positions_dict).
    """
    clear_scene()
    src = os.path.join(SCRATCH, f"quat/public/glb/modular_men/{glb_name}")
    import_glb(src)
    bpy.context.view_layer.update()

    # Remove stray Icosphere bone-shape object
    for o in list(bpy.data.objects):
        if o.type == "MESH" and "icosphere" in o.name.lower():
            bpy.data.objects.remove(o, do_unlink=True)

    arm = next((o for o in bpy.data.objects if o.type == "ARMATURE"), None)
    all_meshes = [o for o in bpy.data.objects if o.type == "MESH"]

    # CRITICAL FIX for Adventurer.glb (and any rig where Root has a pose offset vs rest pose):
    # Bake current pose directly into rest pose so ALL 9 avatars have identical bone transforms!
    if arm:
        root_pb = arm.pose.bones.get("Root")
        needs_pose_bake = False
        if root_pb:
            q = root_pb.rotation_quaternion
            if abs(q.w - 1.0) > 1e-3 or root_pb.location.length > 1e-4:
                needs_pose_bake = True
        if needs_pose_bake:
            for m in all_meshes:
                arm_mod = next((md for md in m.modifiers if md.type == "ARMATURE"), None)
                if arm_mod:
                    bpy.ops.object.select_all(action="DESELECT")
                    m.select_set(True)
                    bpy.context.view_layer.objects.active = m
                    bpy.ops.object.modifier_apply(modifier=arm_mod.name)
            bpy.ops.object.select_all(action="DESELECT")
            arm.select_set(True)
            bpy.context.view_layer.objects.active = arm
            bpy.ops.object.mode_set(mode="POSE")
            bpy.ops.pose.armature_apply(selected=False)
            bpy.ops.object.mode_set(mode="OBJECT")
            for m in all_meshes:
                md = m.modifiers.new(name="Armature", type="ARMATURE")
                md.object = arm
            bpy.context.view_layer.update()

    # Scale smoothly to 1.78m using full original character height (before head removal)
    # so hip/shoulder/leg proportions are 100% consistent across all 9 avatars!
    if arm:
        arm.rotation_euler = (0.0, 0.0, 0.0)
        bpy.context.view_layer.update()
        mins, maxs = scene_bounds(all_meshes)
        cur_h = max(0.1, maxs.z - mins.z)
        sc = target_height / cur_h
        arm.scale = (arm.scale.x * sc, arm.scale.y * sc, arm.scale.z * sc)
        bpy.context.view_layer.update()
        mins, maxs = scene_bounds(all_meshes)
        arm.location.z -= mins.z
        bpy.context.view_layer.update()

    # Remove original head / backpack meshes when sculpting custom avatar heads
    for m in list(all_meshes):
        nl = m.name.lower()
        if remove_head and "head" in nl:
            bpy.data.objects.remove(m, do_unlink=True)
        elif remove_backpack and "backpack" in nl:
            bpy.data.objects.remove(m, do_unlink=True)

    meshes = [o for o in bpy.data.objects if o.type == "MESH"]

    # Merge tiny finger weights into Hand.L / Hand.R and remove unused finger bones -> clean 19-bone rig
    if arm:
        finger_prefixes = ("Index", "Middle", "Ring", "Pinky", "Thumb")
        # Remove finger *_end empties FIRST so removing finger bones produces 0 parent warnings
        for o in list(bpy.data.objects):
            if o.type == "EMPTY" and o.name.startswith(finger_prefixes):
                bpy.data.objects.remove(o, do_unlink=True)

        for m in meshes:
            for side in (".L", ".R"):
                hand_vg = m.vertex_groups.get("Hand" + side)
                if not hand_vg:
                    continue
                to_remove = [
                    vg
                    for vg in m.vertex_groups
                    if vg.name.endswith(side) and vg.name.startswith(finger_prefixes)
                ]
                for vg in to_remove:
                    for v in m.data.vertices:
                        for g in v.groups:
                            if g.group == vg.index and g.weight > 0.0:
                                hand_vg.add([v.index], g.weight, "ADD")
                    m.vertex_groups.remove(vg)

        bpy.ops.object.select_all(action="DESELECT")
        arm.select_set(True)
        bpy.context.view_layer.objects.active = arm
        bpy.ops.object.mode_set(mode="EDIT")
        for eb in list(arm.data.edit_bones):
            if eb.name.startswith(finger_prefixes):
                arm.data.edit_bones.remove(eb)
        bpy.ops.object.mode_set(mode="OBJECT")

    # Light decimation on body/legs/feet meshes to keep every avatar GLB lean (<300 KB!) + smooth shading
    for m in meshes:
        for p in m.data.polygons:
            p.use_smooth = True
        vc = len(m.data.vertices)
        ratio = None
        if vc > 2200:
            ratio = decimate_ratio
        elif vc > 900:
            ratio = 0.62
        if ratio is not None:
            dec = m.modifiers.new(name="Decimate", type="DECIMATE")
            dec.ratio = ratio
            bpy.ops.object.select_all(action="DESELECT")
            m.select_set(True)
            bpy.context.view_layer.objects.active = m
            bpy.ops.object.modifier_apply(modifier=dec.name)

    bpy.context.view_layer.update()

    # Measure world-space bone anchors (remember: Quaternius faces -Y, back is +Y, up is +Z!)
    anchors = {}
    for bname in ("Hips", "Torso", "Chest", "Neck", "Head"):
        b = arm.data.bones.get(bname)
        if b:
            anchors[bname] = arm.matrix_world @ b.head_local
    return arm, meshes, anchors


def apply_body_materials_in_place(
    meshes,
    jacket_hex,
    pants_hex,
    boots_hex,
    accent_hex,
    skin_hex,
    trim_hex=0x1C1E26,
    hair_hex=0x28201B,
    tie_hex=None,
    metallic_suit=0.04,
):
    """
    Replaces every Quaternius body/legs/feet material slot IN-PLACE (NEVER .clear(), so polygon
    material_index is preserved 100%!) with vibrant Zelda-ready materials.
    """
    mat_jacket = make_pbr_mat("char_jacket", hex_lin(jacket_hex), metallic=metallic_suit, roughness=0.68)
    mat_pants = make_pbr_mat("char_pants", hex_lin(pants_hex), metallic=metallic_suit * 0.5, roughness=0.76)
    mat_boots = make_pbr_mat("char_boots", hex_lin(boots_hex), metallic=0.08, roughness=0.58)
    mat_accent = make_pbr_mat("char_accent", hex_lin(accent_hex), metallic=0.06, roughness=0.62)
    mat_skin = make_pbr_mat("char_skin", hex_lin(skin_hex), metallic=0.0, roughness=0.72)
    mat_trim = make_pbr_mat("char_trim", hex_lin(trim_hex), metallic=0.05, roughness=0.55)
    mat_hair = make_pbr_mat("char_hair", hex_lin(hair_hex), metallic=0.02, roughness=0.74)
    mat_tie = (
        make_pbr_mat("char_tie", hex_lin(tie_hex), metallic=0.04, roughness=0.60)
        if tie_hex is not None
        else mat_accent
    )

    for m in meshes:
        nl = m.name.lower()
        for i, old in enumerate(list(m.data.materials)):
            on = (old.name if old else "").lower()
            if "skin" in on:
                m.data.materials[i] = mat_skin
            elif "hair" in on or "moustache" in on:
                m.data.materials[i] = mat_hair
            elif "eye" in on or "brow" in on:
                m.data.materials[i] = mat_trim
            elif "tie" in on:
                m.data.materials[i] = mat_tie
            elif "feet" in nl:
                if "white" in on or "grey" in on or "accent" in on or "red" in on:
                    m.data.materials[i] = mat_accent
                else:
                    m.data.materials[i] = mat_boots
            elif "legs" in nl or "pants" in nl:
                if "white" in on or "accent" in on:
                    m.data.materials[i] = mat_accent
                elif "dark" in on or "brown2" in on:
                    m.data.materials[i] = mat_trim
                else:
                    m.data.materials[i] = mat_pants
            else:
                # Body mesh slots
                if "white" in on or "accent" in on or "vest" in on or "lightgreen" in on or "beige" in on:
                    m.data.materials[i] = mat_accent
                elif "dark" in on or "black" in on:
                    m.data.materials[i] = mat_trim
                else:
                    m.data.materials[i] = mat_jacket


# ---------------------------------------------------------------------------
# 9 DISTINCT SCULPTED RIGGED AVATAR GLBS (avatar_0.glb .. avatar_8.glb)
# Coordinate frame inside Blender:
#   Front (face/beak/eyes) = -Y, Back (tail/scarf/backpack) = +Y, Up = +Z
# ---------------------------------------------------------------------------

def build_avatar_0_penguin():
    """avatar_0.glb (PENGUIN): Suit.glb tuxedo + smooth 3D Penguin head, orange beak & crimson scarf."""
    arm, meshes, anc = prepare_modular_man("Suit.glb", remove_head=True, decimate_ratio=0.36)
    apply_body_materials_in_place(
        meshes,
        jacket_hex=0x161D2C,  # Sleek tuxedo black-navy
        pants_hex=0x1C2436,
        boots_hex=0xF58A10,   # Cute orange penguin shoes!
        accent_hex=0xFFFFFF,  # Crisp white dress shirt
        skin_hex=0x182030,    # Black penguin flipper hands
        trim_hex=0x121620,
        tie_hex=0xE81E3E,     # Crimson tie
    )

    h = anc["Head"] + Vector((0.0, 0.0, 0.11))
    c = anc["Chest"]
    sb = SculptBuilder()

    m_blk = make_pbr_mat("peng_black", hex_lin(0x161C2B), roughness=0.58)
    m_wht = make_pbr_mat("peng_white", hex_lin(0xF8FAFC), roughness=0.64)
    m_beak = make_pbr_mat("peng_beak", hex_lin(0xFA8B10), roughness=0.42)
    m_beak_lo = make_pbr_mat("peng_beak_lo", hex_lin(0xDC6B06), roughness=0.46)
    m_eye = make_pbr_mat("peng_eye", hex_lin(0x0B0E16), roughness=0.18)
    m_scarf = make_pbr_mat("peng_scarf", hex_lin(0xE81E3E), roughness=0.66)
    m_scarf_hi = make_pbr_mat("peng_scarf_hi", hex_lin(0xFF3352), roughness=0.64)
    m_crest = make_pbr_mat("peng_cyan", hex_lin(0x08B4FF), roughness=0.44)

    # Smooth plump penguin head dome
    sb.sphere(h, (0.165, 0.160, 0.165), m_blk, "Head", segs=18, rings=12)
    # White cheek & lower face mask (sweeps front & sides)
    sb.sphere(h + Vector((0, -0.055, -0.025)), (0.138, 0.120, 0.115), m_wht, "Head", segs=16, rings=10)
    sb.sphere(h + Vector((-0.070, -0.078, 0.015)), (0.068, 0.065, 0.072), m_wht, "Head", segs=12, rings=8)
    sb.sphere(h + Vector((0.070, -0.078, 0.015)), (0.068, 0.065, 0.072), m_wht, "Head", segs=12, rings=8)
    # Bright expressive eyes + specular white catchlight dots
    for sx in (-1, 1):
        sb.sphere(h + Vector((sx * 0.064, -0.140, 0.028)), (0.026, 0.018, 0.032), m_eye, "Head", 10, 8)
        sb.sphere(h + Vector((sx * 0.056, -0.155, 0.040)), (0.010, 0.008, 0.010), m_wht, "Head", 8, 6)
    # Sculpted curved orange penguin beak (upper + lower bill protruding toward -Y)
    sb.cone(
        h + Vector((0.0, -0.195, -0.020)),
        0.058, 0.012, 0.13, m_beak, "Head", verts=14,
        rot=(math.pi * 0.56, 0, 0), scale=(1.15, 0.65, 1.0),
    )
    sb.cone(
        h + Vector((0.0, -0.175, -0.044)),
        0.044, 0.010, 0.095, m_beak_lo, "Head", verts=12,
        rot=(math.pi * 0.44, 0, 0), scale=(1.0, 0.55, 1.0),
    )
    # Lush crimson scarf wrapped snugly around neck + 2 dynamic fluttering tails streaming back (+Y)!
    sb.torus(h + Vector((0.0, 0.0, -0.145)), 0.125, 0.046, m_scarf, "Head", maj_s=18, min_s=10, scale=(1.05, 1.05, 0.92))
    sb.tube(
        [
            h + Vector((-0.07, 0.11, -0.14)),
            h + Vector((-0.11, 0.24, -0.17)),
            h + Vector((-0.14, 0.38, -0.22)),
            h + Vector((-0.15, 0.48, -0.27)),
        ],
        [0.038, 0.042, 0.038, 0.024],
        m_scarf_hi, "Chest", ring_verts=8,
    )
    sb.tube(
        [
            h + Vector((0.06, 0.11, -0.15)),
            h + Vector((0.10, 0.22, -0.21)),
            h + Vector((0.12, 0.34, -0.28)),
        ],
        [0.034, 0.038, 0.022],
        m_scarf, "Chest", ring_verts=8,
    )
    # Subtle iconic cyan badge crest on tuxedo back (pops in Chase Cam!)
    sb.box(c + Vector((0.0, 0.115, -0.02)), (0.16, 0.04, 0.07), m_crest, "Chest", bevel=0.014)

    sb.bind_to_armature(arm, "Penguin_Sculpt")
    return export_glb("avatar_0.glb", export_texcoords=False, export_colors=False, export_skins=True)


def build_avatar_1_laugh():
    """avatar_1.glb (LAUGH): Casual2.glb hoodie + sculpted golden laughing head & folded amber hood."""
    arm, meshes, anc = prepare_modular_man("Casual2.glb", remove_head=True, decimate_ratio=0.36)
    apply_body_materials_in_place(
        meshes,
        jacket_hex=0xF6C414,  # Vibrant golden hoodie
        pants_hex=0x3E2F1A,   # Warm espresso pants
        boots_hex=0xFF8C14,   # Amber sneakers
        accent_hex=0xFFFDF5,
        skin_hex=0xFFE018,    # Golden emoji hands
        trim_hex=0x261C0E,
    )

    h = anc["Head"] + Vector((0.0, 0.0, 0.12))
    c = anc["Chest"]
    sb = SculptBuilder()

    m_gold = make_pbr_mat("laugh_gold", hex_lin(0xFFE018), roughness=0.46)
    m_amber = make_pbr_mat("laugh_amber", hex_lin(0xFF9618), roughness=0.58)
    m_hood = make_pbr_mat("laugh_hood", hex_lin(0xFF7D08), roughness=0.66)
    m_dark = make_pbr_mat("laugh_dark", hex_lin(0x1E150B), roughness=0.32)
    m_mouth = make_pbr_mat("laugh_mouth", hex_lin(0x633814), roughness=0.48)
    m_teeth = make_pbr_mat("laugh_teeth", hex_lin(0xFFFFFF), roughness=0.30)
    m_blush = make_pbr_mat("laugh_blush", hex_lin(0xFF7B28), roughness=0.55)

    # Plump oversized golden laughing stylized head
    sb.sphere(h, (0.185, 0.175, 0.182), m_gold, "Head", segs=20, rings=12)
    # Cheeky curved amber cowlick tuft on crown
    sb.tube(
        [
            h + Vector((0.0, 0.0, 0.165)),
            h + Vector((0.02, -0.02, 0.215)),
            h + Vector((0.05, 0.01, 0.235)),
        ],
        [0.032, 0.024, 0.010],
        m_amber, "Head", ring_verts=8,
    )
    # Squinting joyful laughing crescent eyes (^ ^) angled cleanly on front (-Y)
    for sx in (-1, 1):
        sb.tube(
            [
                h + Vector((sx * 0.032, -0.166, 0.032)),
                h + Vector((sx * 0.068, -0.162, 0.062)),
                h + Vector((sx * 0.104, -0.145, 0.030)),
            ],
            [0.012, 0.015, 0.012],
            m_dark, "Head", ring_verts=6,
        )
        # Rosy warm laughing cheeks
        sb.sphere(h + Vector((sx * 0.125, -0.132, -0.018)), (0.038, 0.020, 0.026), m_blush, "Head", 10, 8)
    # Huge happy laughing open grin + gleaming white upper teeth arc!
    sb.sphere(h + Vector((0.0, -0.148, -0.055)), (0.105, 0.048, 0.062), m_mouth, "Head", 14, 10)
    sb.box(h + Vector((0.0, -0.178, -0.022)), (0.145, 0.026, 0.028), m_teeth, "Head", bevel=0.009)
    # Thick amber hoodie collar + sculpted folded hood resting across upper back (Chest)
    sb.torus(h + Vector((0.0, 0.005, -0.155)), 0.145, 0.044, m_amber, "Head", maj_s=18, min_s=10, scale=(1.06, 1.04, 0.85))
    sb.sphere(c + Vector((0.0, 0.135, 0.06)), (0.165, 0.105, 0.105), m_hood, "Chest", 14, 10)
    sb.sphere(c + Vector((0.0, 0.165, 0.06)), (0.115, 0.065, 0.065), m_gold, "Chest", 12, 8)

    sb.bind_to_armature(arm, "Laugh_Sculpt")
    return export_glb("avatar_1.glb", export_texcoords=False, export_colors=False, export_skins=True)


def build_avatar_2_shock_cat():
    """avatar_2.glb (SHOCK CAT): Casual.glb jacket + smooth orange tabby cat head, pointed ears & curled tail."""
    arm, meshes, anc = prepare_modular_man("Casual.glb", remove_head=True, decimate_ratio=0.34)
    apply_body_materials_in_place(
        meshes,
        jacket_hex=0xEE8612,  # Vibrant tabby orange jacket
        pants_hex=0x224EA6,   # Royal Hyrule blue jeans
        boots_hex=0xF59610,
        accent_hex=0xFCE090,  # Warm tabby cream
        skin_hex=0xF59610,    # Orange tabby paws
        trim_hex=0x8A3B1A,
    )

    h = anc["Head"] + Vector((0.0, 0.0, 0.11))
    c = anc["Chest"]
    hip = anc["Hips"]
    sb = SculptBuilder()

    m_fur = make_pbr_mat("cat_fur", hex_lin(0xF59410), roughness=0.64)
    m_cream = make_pbr_mat("cat_cream", hex_lin(0xFCE08E), roughness=0.66)
    m_stripe = make_pbr_mat("cat_stripe", hex_lin(0x8A3A18), roughness=0.68)
    m_mint = make_pbr_mat("cat_mint", hex_lin(0x9CE8DB), roughness=0.22)
    m_blk = make_pbr_mat("cat_blk", hex_lin(0x0D1018), roughness=0.20)
    m_wht = make_pbr_mat("cat_wht", hex_lin(0xFFFFFF), roughness=0.20)

    # Smooth wide tabby cat head
    sb.sphere(h, (0.172, 0.158, 0.155), m_fur, "Head", 18, 12)
    # Soft cream cheeks & muzzle
    sb.sphere(h + Vector((0.0, -0.125, -0.055)), (0.092, 0.058, 0.062), m_cream, "Head", 14, 10)
    # Tall sculpted pointed cat ears (outer orange + cream inner + dark russet tips)
    for sx in (-1, 1):
        sb.cone(
            h + Vector((sx * 0.115, 0.005, 0.175)),
            0.068, 0.012, 0.155, m_fur, "Head", verts=12,
            rot=(0.08, sx * 0.20, 0.0), scale=(0.95, 0.65, 1.0),
        )
        sb.cone(
            h + Vector((sx * 0.112, -0.025, 0.168)),
            0.038, 0.006, 0.105, m_cream, "Head", verts=10,
            rot=(0.08, sx * 0.20, 0.0), scale=(0.90, 0.50, 1.0),
        )
        sb.cone(
            h + Vector((sx * 0.130, 0.008, 0.238)),
            0.025, 0.008, 0.048, m_stripe, "Head", verts=10,
            rot=(0.08, sx * 0.20, 0.0), scale=(0.90, 0.65, 1.0),
        )
    # Bold tiger tabby stripes across crown and back of head (+Y, clearly visible in Chase Cam!)
    sb.box(h + Vector((0.0, 0.00, 0.148)), (0.042, 0.19, 0.024), m_stripe, "Head", bevel=0.008)
    for sx in (-1, 1):
        sb.box(h + Vector((sx * 0.052, -0.01, 0.138)), (0.028, 0.16, 0.020), m_stripe, "Head", bevel=0.007)
    for dz, w in ((0.08, 0.19), (0.01, 0.22), (-0.06, 0.18)):
        sb.box(h + Vector((0.0, 0.142, dz)), (w, 0.032, 0.030), m_stripe, "Head", bevel=0.010)
    # Giant shocked mint-teal oval eyes + dark pupils + glints
    for sx in (-1, 1):
        sb.sphere(h + Vector((sx * 0.068, -0.142, 0.022)), (0.044, 0.022, 0.050), m_mint, "Head", 12, 8)
        sb.sphere(h + Vector((sx * 0.068, -0.158, 0.022)), (0.020, 0.014, 0.026), m_blk, "Head", 10, 8)
        sb.sphere(h + Vector((sx * 0.056, -0.166, 0.036)), (0.010, 0.008, 0.010), m_wht, "Head", 8, 6)
    # Wide open shocked 'O' mouth
    sb.sphere(h + Vector((0.0, -0.165, -0.068)), (0.044, 0.026, 0.050), m_blk, "Head", 12, 8)
    # Back tabby stripes on Chest
    sb.box(c + Vector((0.0, 0.115, 0.04)), (0.24, 0.035, 0.038), m_stripe, "Chest", bevel=0.010)
    sb.box(c + Vector((0.0, 0.118, -0.05)), (0.22, 0.035, 0.038), m_stripe, "Chest", bevel=0.010)
    # Sculpted curled tabby cat tail skinned to Hips!
    tail_pts = [
        hip + Vector((0.0, 0.11, 0.02)),
        hip + Vector((0.02, 0.24, 0.05)),
        hip + Vector((0.04, 0.36, 0.14)),
        hip + Vector((0.05, 0.42, 0.28)),
        hip + Vector((0.04, 0.38, 0.40)),
    ]
    sb.tube(tail_pts, [0.044, 0.042, 0.040, 0.038, 0.034], m_fur, "Hips", ring_verts=10)
    sb.sphere(tail_pts[-1] + Vector((0.0, -0.02, 0.03)), (0.040, 0.040, 0.040), m_stripe, "Hips", 10, 8)

    sb.bind_to_armature(arm, "ShockCat_Sculpt")
    return export_glb("avatar_2.glb", export_texcoords=False, export_colors=False, export_skins=True)


def build_avatar_3_noodle():
    """avatar_3.glb (NOODLE): Worker.glb apron body + black bowl-cut hair, ramen headband & ramen bowl backpack."""
    arm, meshes, anc = prepare_modular_man("Worker.glb", remove_head=True, decimate_ratio=0.34)
    apply_body_materials_in_place(
        meshes,
        jacket_hex=0x216B5D,  # Deep ramen-shop emerald streetwear
        pants_hex=0x1D2B2A,
        boots_hex=0x262830,
        accent_hex=0xF7C931,  # Warm golden apron/vest trim
        skin_hex=0xD8A782,
        trim_hex=0x14171D,
    )

    h = anc["Head"] + Vector((0.0, 0.0, 0.11))
    c = anc["Chest"]
    sb = SculptBuilder()

    m_skin = make_pbr_mat("nood_skin", hex_lin(0xD8A782), roughness=0.70)
    m_hair = make_pbr_mat("nood_hair", hex_lin(0x161820), roughness=0.68)
    m_band = make_pbr_mat("nood_band", hex_lin(0xF8FAFC), roughness=0.66)
    m_red = make_pbr_mat("nood_red", hex_lin(0xE84426), roughness=0.46)
    m_noodle = make_pbr_mat("nood_gold", hex_lin(0xFCE294), roughness=0.52)
    m_stick = make_pbr_mat("nood_wood", hex_lin(0xD6A26E), roughness=0.62)
    m_eye = make_pbr_mat("nood_eye", hex_lin(0x12141B), roughness=0.22)
    m_mouth = make_pbr_mat("nood_mouth", hex_lin(0x88321E), roughness=0.52)
    m_pink = make_pbr_mat("nood_naru", hex_lin(0xFF7B9C), roughness=0.50)

    # Smooth stylized head + thick sculpted jet-black bowl-cut hair dome!
    sb.sphere(h, (0.145, 0.142, 0.155), m_skin, "Head", 16, 12)
    sb.sphere(h + Vector((0.0, 0.015, 0.048)), (0.168, 0.168, 0.135), m_hair, "Head", 18, 12)
    sb.cyl(h + Vector((0.0, 0.020, 0.030)), 0.164, 0.095, m_hair, "Head", verts=18)
    # Sculpted white ramen headband + crimson center knot + 2 fluttering rear headband tails!
    sb.torus(h + Vector((0.0, 0.008, 0.055)), 0.160, 0.024, m_band, "Head", maj_s=20, min_s=8)
    sb.sphere(h + Vector((0.0, -0.165, 0.055)), (0.036, 0.022, 0.032), m_red, "Head", 10, 8)
    sb.tube(
        [
            h + Vector((-0.03, 0.165, 0.055)),
            h + Vector((-0.08, 0.28, 0.035)),
            h + Vector((-0.11, 0.40, 0.00)),
        ],
        [0.022, 0.026, 0.014],
        m_band, "Head", ring_verts=6,
    )
    sb.tube(
        [
            h + Vector((0.03, 0.165, 0.050)),
            h + Vector((0.09, 0.27, 0.015)),
            h + Vector((0.12, 0.37, -0.03)),
        ],
        [0.020, 0.024, 0.012],
        m_band, "Head", ring_verts=6,
    )
    # Expressive eyes + happy slurping mouth with dangling noodle!
    for sx in (-1, 1):
        sb.sphere(h + Vector((sx * 0.052, -0.134, 0.008)), (0.022, 0.014, 0.016), m_eye, "Head", 10, 8)
    sb.sphere(h + Vector((0.0, -0.136, -0.055)), (0.034, 0.022, 0.028), m_mouth, "Head", 10, 8)
    sb.tube(
        [
            h + Vector((0.01, -0.145, -0.055)),
            h + Vector((0.015, -0.165, -0.105)),
            h + Vector((0.025, -0.160, -0.155)),
        ],
        [0.010, 0.009, 0.008],
        m_noodle, "Head", ring_verts=6,
    )

    # Steaming Ceramic Ramen Bowl & Crossed Wooden Chopsticks Backpack skinned to Chest!
    bp = c + Vector((0.0, 0.215, -0.04))
    sb.cone(bp, 0.105, 0.165, 0.19, m_red, "Chest", verts=16)
    sb.torus(bp + Vector((0.0, 0.0, 0.095)), 0.162, 0.018, m_band, "Chest", maj_s=18, min_s=8)
    sb.sphere(bp + Vector((0.0, 0.0, 0.098)), (0.142, 0.142, 0.052), m_noodle, "Chest", 14, 8)
    # Cute pink-and-white narutomaki slice peeking out of the noodles!
    sb.cyl(bp + Vector((-0.055, 0.04, 0.135)), 0.044, 0.018, m_band, "Chest", verts=12, rot=(0.45, 0.25, 0))
    sb.cyl(bp + Vector((-0.055, 0.045, 0.138)), 0.022, 0.020, m_pink, "Chest", verts=10, rot=(0.45, 0.25, 0))
    # Pair of tall wooden chopsticks sticking out at a jaunty angle!
    sb.cone(bp + Vector((0.085, 0.02, 0.22)), 0.014, 0.007, 0.34, m_stick, "Chest", verts=8, rot=(-0.10, 0.22, 0))
    sb.cone(bp + Vector((0.125, -0.01, 0.20)), 0.014, 0.007, 0.32, m_stick, "Chest", verts=8, rot=(0.08, 0.36, 0))

    sb.bind_to_armature(arm, "Noodle_Sculpt")
    return export_glb("avatar_3.glb", export_texcoords=False, export_colors=False, export_skins=True)


def build_avatar_4_log():
    """avatar_4.glb (LOG): Farmer.glb outdoor body + cylindrical wood-bark log head, rings & green leaf sprout."""
    arm, meshes, anc = prepare_modular_man("Farmer.glb", remove_head=True, decimate_ratio=0.34)
    apply_body_materials_in_place(
        meshes,
        jacket_hex=0xA26234,  # Warm cedar outdoor shirt/overalls
        pants_hex=0x4E2C14,   # Deep bark brown trousers
        boots_hex=0x3B200E,
        accent_hex=0xE8B474,  # Cut timber tan
        skin_hex=0xB47444,    # Wooden hands
        trim_hex=0x5C2C10,
    )

    h = anc["Head"] + Vector((0.0, 0.0, 0.15))
    c = anc["Chest"]
    sb = SculptBuilder()

    m_bark = make_pbr_mat("log_bark", hex_lin(0xA86B3E), roughness=0.80)
    m_ridge = make_pbr_mat("log_ridge", hex_lin(0x6B3412), roughness=0.84)
    m_cut = make_pbr_mat("log_cut", hex_lin(0xECC082), roughness=0.72)
    m_ring = make_pbr_mat("log_ring", hex_lin(0xC98444), roughness=0.74)
    m_leaf1 = make_pbr_mat("log_leaf1", hex_lin(0x3CD874), roughness=0.56)
    m_leaf2 = make_pbr_mat("log_leaf2", hex_lin(0x28AD5C), roughness=0.58)
    m_blue = make_pbr_mat("log_eye_b", hex_lin(0x8FD6ED), roughness=0.26)
    m_gold = make_pbr_mat("log_eye_g", hex_lin(0xF5A818), roughness=0.26)
    m_blk = make_pbr_mat("log_blk", hex_lin(0x160C06), roughness=0.24)

    # Organic cylindrical wooden log head with slight organic taper
    sb.cone(h, 0.155, 0.146, 0.36, m_bark, "Head", verts=16)
    # Sculpted vertical bark ridges wrapping sides & back (+Y)
    for ang_deg in (-145, -110, -70, 70, 110, 145, 180):
        ang = math.radians(ang_deg)
        rx = math.sin(ang) * 0.148
        ry = -math.cos(ang) * 0.148
        sb.cyl(
            h + Vector((rx, ry, 0.0)),
            0.022, 0.34, m_ridge, "Head", verts=8,
            scale=(1.0, 0.75, 1.0), rot=(0, 0, ang),
        )
    # Pale cut timber crown + concentric growth rings on top!
    sb.cyl(h + Vector((0.0, 0.0, 0.182)), 0.134, 0.018, m_cut, "Head", verts=16)
    sb.torus(h + Vector((0.0, 0.0, 0.190)), 0.095, 0.008, m_ring, "Head", maj_s=16, min_s=6)
    sb.torus(h + Vector((0.0, 0.0, 0.192)), 0.050, 0.008, m_ring, "Head", maj_s=14, min_s=6)
    # Cute sprouting wooden twig + 2 lush green Zelda leaves on top!
    sb.tube(
        [
            h + Vector((0.02, 0.0, 0.185)),
            h + Vector((0.035, -0.01, 0.255)),
            h + Vector((0.06, -0.01, 0.315)),
        ],
        [0.020, 0.015, 0.010],
        m_ridge, "Head", ring_verts=8,
    )
    sb.sphere(h + Vector((0.125, -0.01, 0.330)), (0.082, 0.042, 0.022), m_leaf1, "Head", 12, 8, rot=(0.15, -0.30, 0.15))
    sb.sphere(h + Vector((-0.022, 0.015, 0.285)), (0.064, 0.036, 0.020), m_leaf2, "Head", 12, 8, rot=(-0.10, 0.38, -0.25))
    # Quirky mismatched sky-blue & golden-amber eyes + carved bark smile (-Y)
    sb.sphere(h + Vector((-0.056, -0.145, 0.032)), (0.038, 0.020, 0.038), m_blue, "Head", 12, 8)
    sb.sphere(h + Vector((0.056, -0.145, 0.032)), (0.038, 0.020, 0.038), m_gold, "Head", 12, 8)
    for sx in (-1, 1):
        sb.sphere(h + Vector((sx * 0.056, -0.160, 0.032)), (0.018, 0.012, 0.020), m_blk, "Head", 8, 6)
    sb.box(h + Vector((0.0, -0.150, -0.048)), (0.105, 0.022, 0.026), m_blk, "Head", bevel=0.008)
    # Miniature strapped firewood bundle on Chest back
    sb.cyl(c + Vector((-0.06, 0.155, -0.02)), 0.055, 0.22, m_bark, "Chest", verts=10, rot=(0.08, 0.14, 0))
    sb.cyl(c + Vector((0.06, 0.155, -0.04)), 0.050, 0.20, m_ridge, "Chest", verts=10, rot=(-0.06, -0.18, 0))

    sb.bind_to_armature(arm, "Log_Sculpt")
    return export_glb("avatar_4.glb", export_texcoords=False, export_colors=False, export_skins=True)


def build_avatar_5_what():
    """avatar_5.glb (WHAT?): Punk.glb street body + curly fade hair & 3 floating 3D '?' crests above head."""
    arm, meshes, anc = prepare_modular_man("Punk.glb", remove_head=True, decimate_ratio=0.34)
    apply_body_materials_in_place(
        meshes,
        jacket_hex=0xF0EDF4,  # Crisp white streetwear tee/jacket
        pants_hex=0x26232D,   # Charcoal street jeans
        boots_hex=0x1B1920,
        accent_hex=0xFF3B5C,  # Vivid crimson streetwear accent
        skin_hex=0xA46D4B,    # Warm bronze skin
        trim_hex=0x241D20,
    )

    h = anc["Head"] + Vector((0.0, 0.0, 0.11))
    sb = SculptBuilder()

    m_skin = make_pbr_mat("what_skin", hex_lin(0xA46D4B), roughness=0.68)
    m_hair = make_pbr_mat("what_hair", hex_lin(0x231B1E), roughness=0.76)
    m_wht = make_pbr_mat("what_wht", hex_lin(0xFFFFFF), roughness=0.25, emission=hex_lin(0xFFFFFF), emission_strength=0.45)
    m_blk = make_pbr_mat("what_blk", hex_lin(0x14131A), roughness=0.35)
    m_red = make_pbr_mat("what_red", hex_lin(0xFF3B5C), roughness=0.30, emission=hex_lin(0xFF3B5C), emission_strength=0.65)
    m_cyan = make_pbr_mat("what_cyan", hex_lin(0x34E8D8), roughness=0.30, emission=hex_lin(0x34E8D8), emission_strength=0.65)
    m_gold = make_pbr_mat("what_gold", hex_lin(0xFFC632), roughness=0.30, emission=hex_lin(0xFFC632), emission_strength=0.65)

    # Smooth stylized head + side ears
    sb.sphere(h, (0.145, 0.145, 0.158), m_skin, "Head", 16, 12)
    for sx in (-1, 1):
        sb.sphere(h + Vector((sx * 0.145, 0.0, -0.005)), (0.026, 0.024, 0.040), m_skin, "Head", 8, 6)
    # Sculpted dense curly fade hair crown (clustered smooth curls!)
    sb.sphere(h + Vector((0.0, 0.015, 0.088)), (0.155, 0.155, 0.095), m_hair, "Head", 14, 10)
    curl_offsets = [
        (-0.09, -0.07, 0.13), (0.0, -0.09, 0.14), (0.09, -0.07, 0.13),
        (-0.11, 0.02, 0.12), (0.0, 0.02, 0.16), (0.11, 0.02, 0.12),
        (-0.08, 0.10, 0.11), (0.0, 0.11, 0.12), (0.08, 0.10, 0.11),
        (-0.07, 0.13, 0.03), (0.0, 0.14, 0.03), (0.07, 0.13, 0.03),
    ]
    for dx, dy, dz in curl_offsets:
        sb.sphere(h + Vector((dx, dy, dz)), (0.054, 0.052, 0.048), m_hair, "Head", 8, 6)
    # Confused asymmetrical furrowed eyebrows + squinted side-eye gaze + smirk
    sb.box(h + Vector((-0.055, -0.142, 0.040)), (0.058, 0.018, 0.018), m_hair, "Head", bevel=0.005, rot=(0, -0.18, 0))
    sb.box(h + Vector((0.058, -0.142, 0.054)), (0.058, 0.018, 0.018), m_hair, "Head", bevel=0.005, rot=(0, 0.25, 0))
    for sx in (-1, 1):
        sb.sphere(h + Vector((sx * 0.055, -0.138, 0.012)), (0.026, 0.012, 0.018), m_wht, "Head", 8, 6)
        sb.sphere(h + Vector((sx * 0.055 + 0.008, -0.148, 0.012)), (0.012, 0.008, 0.014), m_blk, "Head", 8, 6)
    sb.box(h + Vector((0.015, -0.142, -0.052)), (0.068, 0.016, 0.016), m_hair, "Head", bevel=0.005, rot=(0, 0.12, 0))

    # Helper for a crisp, thick 3D sculpted floating '?' question mark crest (reads from front & back!)
    def add_qmark(center, sc, mat_main, mat_dot):
        pts = [
            center + Vector((-0.055 * sc, 0, 0.075 * sc)),
            center + Vector((-0.015 * sc, 0, 0.125 * sc)),
            center + Vector((0.050 * sc, 0, 0.115 * sc)),
            center + Vector((0.062 * sc, 0, 0.055 * sc)),
            center + Vector((0.010 * sc, 0, 0.012 * sc)),
            center + Vector((0.000 * sc, 0, -0.040 * sc)),
        ]
        rads = [0.024 * sc] * len(pts)
        sb.tube(pts, rads, mat_main, "Head", ring_verts=8)
        sb.sphere(center + Vector((0.0, 0.0, -0.098 * sc)), (0.028 * sc, 0.028 * sc, 0.028 * sc), mat_dot, "Head", 10, 8)

    # 3 floating stylized 3D question mark crests orbiting the head!
    add_qmark(h + Vector((-0.24, 0.02, 0.22)), 1.05, m_red, m_gold)
    add_qmark(h + Vector((0.24, 0.02, 0.25)), 1.05, m_wht, m_gold)
    add_qmark(h + Vector((0.00, 0.04, 0.35)), 0.90, m_cyan, m_gold)

    sb.bind_to_armature(arm, "What_Sculpt")
    return export_glb("avatar_5.glb", export_texcoords=False, export_colors=False, export_skins=True)


def build_avatar_6_phone():
    """avatar_6.glb (PHONE): Beach.glb body + yellow chick tuft, beak, headphones & glowing smartphone backpack."""
    arm, meshes, anc = prepare_modular_man("Beach.glb", remove_head=True, decimate_ratio=0.34)
    apply_body_materials_in_place(
        meshes,
        jacket_hex=0xF5D628,  # Sunny chick yellow shirt
        pants_hex=0x4E3872,   # Vibrant plum-violet shorts
        boots_hex=0x8F6CE8,   # Lavender kicks
        accent_hex=0xFFFFFF,
        skin_hex=0xFBE02E,    # Yellow chick hands
        trim_hex=0x2B1E42,
    )

    h = anc["Head"] + Vector((0.0, 0.0, 0.11))
    c = anc["Chest"]
    sb = SculptBuilder()

    m_yel = make_pbr_mat("ph_yel", hex_lin(0xFBE02E), roughness=0.52)
    m_tuft = make_pbr_mat("ph_tuft", hex_lin(0xFFF078), roughness=0.56)
    m_beak = make_pbr_mat("ph_beak", hex_lin(0xEC9E14), roughness=0.42)
    m_blk = make_pbr_mat("ph_blk", hex_lin(0x0D1018), roughness=0.20)
    m_wht = make_pbr_mat("ph_wht", hex_lin(0xFFFFFF), roughness=0.22)
    m_hp = make_pbr_mat("ph_hp", hex_lin(0x9C72F2), roughness=0.38)
    m_case = make_pbr_mat("ph_case", hex_lin(0x523E7E), roughness=0.36, metallic=0.25)
    m_scr = make_pbr_mat("ph_scr", hex_lin(0xCFA8FF), roughness=0.18, emission=hex_lin(0xBA8CFF), emission_strength=1.1)
    m_tile = make_pbr_mat("ph_tile", hex_lin(0x4EEAFF), roughness=0.22, emission=hex_lin(0x3EE5FF), emission_strength=0.9)

    # Smooth sunny yellow chick head
    sb.sphere(h, (0.165, 0.158, 0.158), m_yel, "Head", 18, 12)
    # Sculpted 3-feather chick crest/tuft on crown
    sb.cone(h + Vector((0.0, 0.0, 0.195)), 0.040, 0.008, 0.105, m_tuft, "Head", 10, rot=(-0.15, 0.0, 0))
    sb.cone(h + Vector((-0.045, 0.01, 0.175)), 0.032, 0.007, 0.085, m_yel, "Head", 10, rot=(0.0, -0.45, 0))
    sb.cone(h + Vector((0.045, 0.01, 0.172)), 0.030, 0.007, 0.080, m_yel, "Head", 10, rot=(0.0, 0.48, 0))
    # Cute glossy eyes + flat rounded duck/chick beak
    for sx in (-1, 1):
        sb.sphere(h + Vector((sx * 0.065, -0.145, 0.022)), (0.026, 0.016, 0.030), m_blk, "Head", 10, 8)
        sb.sphere(h + Vector((sx * 0.058, -0.158, 0.032)), (0.009, 0.007, 0.009), m_wht, "Head", 8, 6)
    sb.sphere(h + Vector((0.0, -0.178, -0.024)), (0.068, 0.052, 0.032), m_beak, "Head", 14, 10)
    # Sleek lavender headphones band & earcups
    sb.torus(h + Vector((0.0, 0.0, 0.025)), 0.178, 0.020, m_case, "Head", maj_s=20, min_s=8, rot=(math.pi * 0.5, 0, 0), scale=(1.0, 1.0, 0.96))
    for sx in (-1, 1):
        sb.cyl(h + Vector((sx * 0.180, 0.0, 0.005)), 0.062, 0.048, m_hp, "Head", verts=14, rot=(0, math.pi * 0.5, 0))
    # Oversized glowing stylized Smartphone Backpack skinned to Chest!
    bp = c + Vector((0.0, 0.185, -0.02))
    sb.box(bp, (0.24, 0.075, 0.38), m_case, "Chest", bevel=0.022)
    sb.box(bp + Vector((0.0, 0.032, 0.0)), (0.195, 0.022, 0.32), m_scr, "Chest", bevel=0.008)
    sb.box(bp + Vector((0.0, 0.042, 0.135)), (0.075, 0.014, 0.020), m_blk, "Chest", bevel=0.005)  # dynamic island
    # Crisp glowing app tiles on back screen
    for tx in (-0.048, 0.048):
        for tz in (0.05, -0.04):
            sb.box(bp + Vector((tx, 0.042, tz)), (0.058, 0.012, 0.058), m_tile, "Chest", bevel=0.006)

    sb.bind_to_armature(arm, "Phone_Sculpt")
    return export_glb("avatar_6.glb", export_texcoords=False, export_colors=False, export_skins=True)


def build_avatar_7_alien_cat():
    """avatar_7.glb (ALIEN CAT): Spacesuit.glb astronaut body + yellow cat ears, glowing cyan antennae & silver space pack."""
    arm, meshes, anc = prepare_modular_man("Spacesuit.glb", remove_head=True, decimate_ratio=0.30)
    apply_body_materials_in_place(
        meshes,
        jacket_hex=0xB8C6D6,  # Lunar silver-white spacesuit
        pants_hex=0x52647A,
        boots_hex=0x2E3848,
        accent_hex=0xFFE614,  # Solar yellow space stripes
        skin_hex=0xFCEB14,
        trim_hex=0x263244,
        metallic_suit=0.22,
    )

    h = anc["Head"] + Vector((0.0, 0.0, 0.11))
    c = anc["Chest"]
    sb = SculptBuilder()

    m_yel = make_pbr_mat("al_yel", hex_lin(0xFCEB14), roughness=0.48)
    m_cream = make_pbr_mat("al_cream", hex_lin(0xFFFA98), roughness=0.56)
    m_inner = make_pbr_mat("al_inner", hex_lin(0xF2A25E), roughness=0.60)
    m_blk = make_pbr_mat("al_blk", hex_lin(0x0B0E16), roughness=0.14)
    m_wht = make_pbr_mat("al_wht", hex_lin(0xFFFFFF), roughness=0.18)
    m_cyan = make_pbr_mat("al_cyan", hex_lin(0x3CF8FF), roughness=0.20, emission=hex_lin(0x28F2FF), emission_strength=1.8)
    m_silver = make_pbr_mat("al_silver", hex_lin(0xB8C6D8), metallic=0.48, roughness=0.34)
    m_dark = make_pbr_mat("al_dark", hex_lin(0x263042), metallic=0.35, roughness=0.45)

    # Smooth alien cat head + cream muzzle
    sb.sphere(h, (0.168, 0.155, 0.152), m_yel, "Head", 18, 12)
    sb.sphere(h + Vector((0.0, -0.128, -0.052)), (0.082, 0.048, 0.046), m_cream, "Head", 12, 8)
    # Pointy yellow cat ears on sides
    for sx in (-1, 1):
        sb.cone(
            h + Vector((sx * 0.125, 0.0, 0.152)),
            0.058, 0.010, 0.125, m_yel, "Head", 12,
            rot=(0.04, sx * 0.36, 0.0), scale=(0.95, 0.65, 1.0),
        )
        sb.cone(
            h + Vector((sx * 0.122, -0.022, 0.146)),
            0.032, 0.005, 0.082, m_inner, "Head", 10,
            rot=(0.04, sx * 0.36, 0.0), scale=(0.90, 0.50, 1.0),
        )
    # Twin curved antennae stalks topped with glowing cyan alien orbs!
    for sx in (-1, 1):
        sb.tube(
            [
                h + Vector((sx * 0.055, 0.01, 0.138)),
                h + Vector((sx * 0.078, 0.015, 0.245)),
                h + Vector((sx * 0.105, 0.010, 0.335)),
            ],
            [0.016, 0.014, 0.012],
            m_dark, "Head", ring_verts=8,
        )
        sb.sphere(h + Vector((sx * 0.108, 0.010, 0.355)), (0.044, 0.044, 0.044), m_cyan, "Head", 12, 10)
    # Iconic big glossy black alien oval eyes with specular catchlights
    for sx in (-1, 1):
        sb.sphere(h + Vector((sx * 0.068, -0.138, 0.015)), (0.042, 0.020, 0.052), m_blk, "Head", 12, 8, rot=(0, sx * -0.18, 0))
        sb.sphere(h + Vector((sx * 0.054, -0.155, 0.032)), (0.012, 0.008, 0.014), m_wht, "Head", 8, 6)
    # Sculpted silver astro space jetpack skinned to Chest!
    bp = c + Vector((0.0, 0.195, -0.02))
    sb.box(bp, (0.28, 0.15, 0.32), m_silver, "Chest", bevel=0.030)
    sb.box(bp + Vector((0.0, 0.072, 0.0)), (0.072, 0.032, 0.24), m_cyan, "Chest", bevel=0.012)
    for sx in (-1, 1):
        sb.cyl(bp + Vector((sx * 0.088, 0.01, 0.0)), 0.058, 0.28, m_silver, "Chest", verts=12)
        sb.cone(bp + Vector((sx * 0.088, 0.01, -0.175)), 0.046, 0.028, 0.085, m_dark, "Chest", verts=12)
        sb.sphere(bp + Vector((sx * 0.088, 0.01, -0.215)), (0.030, 0.030, 0.024), m_cyan, "Chest", 8, 6)

    sb.bind_to_armature(arm, "AlienCat_Sculpt")
    return export_glb("avatar_7.glb", export_texcoords=False, export_colors=False, export_skins=True)


def build_avatar_8_cowboy():
    """avatar_8.glb (COWBOY): Adventurer.glb body + wide-brimmed cowboy hat, white cat ears, red bandana & fluffy tail."""
    arm, meshes, anc = prepare_modular_man(
        "Adventurer.glb", remove_head=True, remove_backpack=True, decimate_ratio=0.30
    )
    apply_body_materials_in_place(
        meshes,
        jacket_hex=0x965428,  # Warm saddle-leather adventurer coat
        pants_hex=0x34527A,   # Indigo frontier denim
        boots_hex=0x462612,   # Dark western leather boots
        accent_hex=0xE8B84B,  # Warm gold trim
        skin_hex=0xF4F6FA,    # Snow-white cat paws
        trim_hex=0x2B190E,
    )

    h = anc["Head"] + Vector((0.0, 0.0, 0.11))
    c = anc["Chest"]
    hip = anc["Hips"]
    sb = SculptBuilder()

    m_wht = make_pbr_mat("cw_wht", hex_lin(0xF6F8FC), roughness=0.64)
    m_slv = make_pbr_mat("cw_slv", hex_lin(0xD2D6DC), roughness=0.66)
    m_hat = make_pbr_mat("cw_hat", hex_lin(0x8A4C22), roughness=0.68)
    m_brim = make_pbr_mat("cw_brim", hex_lin(0x6E3A18), roughness=0.72)
    m_band = make_pbr_mat("cw_band", hex_lin(0x361B0C), roughness=0.58)
    m_gold = make_pbr_mat("cw_gold", hex_lin(0xFFBE2E), metallic=0.65, roughness=0.28)
    m_red = make_pbr_mat("cw_red", hex_lin(0xDF3242), roughness=0.64)
    m_pink = make_pbr_mat("cw_pink", hex_lin(0xE0948E), roughness=0.60)
    m_blk = make_pbr_mat("cw_blk", hex_lin(0x0D1018), roughness=0.20)

    # Crisp snow-white & silver-cheeked cat head
    sb.sphere(h, (0.162, 0.152, 0.148), m_wht, "Head", 18, 12)
    sb.sphere(h + Vector((0.0, 0.005, -0.058)), (0.154, 0.144, 0.088), m_slv, "Head", 14, 10)
    # White cat ears peeking out from under the cowboy hat brim!
    for sx in (-1, 1):
        sb.cone(
            h + Vector((sx * 0.152, -0.01, 0.095)),
            0.052, 0.010, 0.105, m_wht, "Head", 10,
            rot=(0.05, sx * 0.62, 0.0), scale=(0.95, 0.65, 1.0),
        )
        sb.cone(
            h + Vector((sx * 0.148, -0.028, 0.092)),
            0.028, 0.006, 0.068, m_pink, "Head", 8,
            rot=(0.05, sx * 0.62, 0.0), scale=(0.90, 0.50, 1.0),
        )
    # Cat face: bright dark eyes & cute pink nose
    for sx in (-1, 1):
        sb.sphere(h + Vector((sx * 0.062, -0.142, 0.018)), (0.024, 0.016, 0.028), m_blk, "Head", 10, 8)
        sb.sphere(h + Vector((sx * 0.056, -0.154, 0.028)), (0.008, 0.006, 0.008), m_wht, "Head", 8, 6)
    sb.sphere(h + Vector((0.0, -0.154, -0.024)), (0.024, 0.018, 0.016), m_pink, "Head", 10, 8)

    # ICONIC SCULPTED WIDE-BRIMMED WESTERN COWBOY HAT!
    hat_z = h + Vector((0.0, 0.0, 0.135))
    # Main wide oval brim with upturned side curls
    sb.cyl(hat_z, 0.30, 0.026, m_brim, "Head", verts=22, scale=(1.12, 0.94, 1.0))
    for sx in (-1, 1):
        sb.tube(
            [
                hat_z + Vector((sx * 0.295, -0.15, 0.018)),
                hat_z + Vector((sx * 0.330, 0.0, 0.052)),
                hat_z + Vector((sx * 0.295, 0.15, 0.018)),
            ],
            [0.026, 0.032, 0.026],
            m_brim, "Head", ring_verts=8,
        )
    # Pinched western crown + dark leather hatband + golden front buckle
    sb.cone(hat_z + Vector((0.0, 0.0, 0.095)), 0.172, 0.138, 0.175, m_hat, "Head", verts=18, scale=(0.96, 1.06, 1.0))
    sb.sphere(hat_z + Vector((-0.052, 0.0, 0.178)), (0.075, 0.115, 0.036), m_hat, "Head", 12, 8)
    sb.sphere(hat_z + Vector((0.052, 0.0, 0.178)), (0.075, 0.115, 0.036), m_hat, "Head", 12, 8)
    sb.torus(hat_z + Vector((0.0, 0.0, 0.030)), 0.165, 0.020, m_band, "Head", maj_s=20, min_s=8, scale=(0.98, 1.06, 1.0))
    sb.box(hat_z + Vector((0.0, -0.180, 0.032)), (0.068, 0.022, 0.044), m_gold, "Head", bevel=0.008)

    # Vivid crimson red western bandana around neck + triangle scarf on upper back (Chest)
    sb.torus(h + Vector((0.0, 0.0, -0.140)), 0.130, 0.038, m_red, "Head", maj_s=18, min_s=8)
    sb.cone(
        c + Vector((0.0, 0.125, 0.055)),
        0.135, 0.018, 0.18, m_red, "Chest", verts=6,
        rot=(math.pi * 0.94, 0, 0), scale=(1.05, 0.35, 1.0),
    )
    # Fluffy snow-white curled cat tail skinned to Hips!
    tail_pts = [
        hip + Vector((0.0, 0.11, 0.02)),
        hip + Vector((0.0, 0.25, 0.06)),
        hip + Vector((0.0, 0.37, 0.16)),
        hip + Vector((0.0, 0.41, 0.30)),
        hip + Vector((0.0, 0.36, 0.40)),
    ]
    sb.tube(tail_pts, [0.048, 0.052, 0.056, 0.052, 0.044], m_wht, "Hips", ring_verts=10)

    sb.bind_to_armature(arm, "Cowboy_Sculpt")
    return export_glb("avatar_8.glb", export_texcoords=False, export_colors=False, export_skins=True)


def build_character_human():
    """Fallback generic rigged stylized human (Zelda-vibrant Casual.glb)."""
    arm, meshes, _ = prepare_modular_man("Casual.glb", remove_head=False, decimate_ratio=0.48)
    apply_body_materials_in_place(
        meshes,
        jacket_hex=0x2E8BE6,
        pants_hex=0x3B4D61,
        boots_hex=0x4A301D,
        accent_hex=0xF5F0E4,
        skin_hex=0xEAC09C,
        trim_hex=0x1E1B1A,
        hair_hex=0x4E3622,
    )
    return export_glb("character_human.glb", export_texcoords=False, export_colors=False, export_skins=True)


# ---------------------------------------------------------------------------
# 5 DISTINCT REFINED ANIMAL GLBS (Facing Blender +X -> Three.js +X, Z=0 grounded, BVH AO!)
# ---------------------------------------------------------------------------
def _prepare_quaternius_animal(glb_name, target_length_x, z_boost=1.0, decimate_ratio=0.55):
    """Imports a Quaternius animal, resets to clean REST pose, removes armature, rotates +90deg Z to face +X."""
    clear_scene()
    src = os.path.join(SCRATCH, f"quat/public/glb/animals_pack/{glb_name}")
    import_glb(src)
    bpy.context.view_layer.update()

    # Remove Icosphere bone-shape object
    for o in list(bpy.data.objects):
        if o.type == "MESH" and "icosphere" in o.name.lower():
            bpy.data.objects.remove(o, do_unlink=True)

    arm = next((o for o in bpy.data.objects if o.type == "ARMATURE"), None)
    if arm:
        if arm.animation_data:
            arm.animation_data_clear()
        arm.data.pose_position = "REST"
        bpy.context.view_layer.update()

    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    for m in meshes:
        for md in list(m.modifiers):
            if md.type == "ARMATURE":
                m.modifiers.remove(md)
        mw = m.matrix_world.copy()
        m.parent = None
        m.matrix_world = mw

    for o in list(bpy.data.objects):
        if o.type in ("ARMATURE", "EMPTY"):
            bpy.data.objects.remove(o, do_unlink=True)

    # Quaternius animals face Blender -Y -> rotate +90deg (+pi/2) around Z so they face Blender +X!
    normalize_meshes(meshes, rot_z=math.pi * 0.5, target_width=target_length_x, center_xy=True, ground_z=True)

    if abs(z_boost - 1.0) > 1e-3:
        for m in meshes:
            m.scale = (1.0, 1.0, z_boost)
        apply_all_transforms(meshes)
        mins, _ = scene_bounds(meshes)
        for m in meshes:
            m.location.z -= mins.z
        apply_all_transforms(meshes)

    for m in meshes:
        for p in m.data.polygons:
            p.use_smooth = True
        if len(m.data.vertices) > 2500:
            dec = m.modifiers.new(name="Decimate", type="DECIMATE")
            dec.ratio = decimate_ratio
            bpy.ops.object.select_all(action="DESELECT")
            m.select_set(True)
            bpy.context.view_layer.objects.active = m
            bpy.ops.object.modifier_apply(modifier=dec.name)

    # Re-ground exact Z=0 using only polygon-referenced vertices (glTF strips loose verts!)
    bpy.context.view_layer.update()
    used_z = [
        (m.matrix_world @ m.data.vertices[vi].co).z
        for m in meshes
        for poly in m.data.polygons
        for vi in poly.vertices
    ]
    min_vz = min(used_z) if used_z else 0.0
    if abs(min_vz) > 1e-4:
        for m in meshes:
            m.location.z -= min_vz
        apply_all_transforms(meshes)

    return meshes


def build_animal_cow():
    """animal_cow.glb: Quaternius Cow.glb (length ~2.0m, height ~1.35m, facing +X, dairy cow patches + horns + BVH AO)."""
    meshes = _prepare_quaternius_animal("Cow.glb", target_length_x=2.02, z_boost=1.15, decimate_ratio=0.55)
    for m in meshes:
        for i, old in enumerate(list(m.data.materials)):
            on = (old.name if old else "").lower()
            if "light" in on:
                m.data.materials[i] = make_pbr_mat("cow_white", hex_lin(0xF8F5EE), roughness=0.72)
            elif "muzzle" in on:
                m.data.materials[i] = make_pbr_mat("cow_muzzle", hex_lin(0xEEA99B), roughness=0.66)
            elif "hoof" in on or "hoov" in on:
                m.data.materials[i] = make_pbr_mat("cow_hoof", hex_lin(0x282422), roughness=0.56)
            elif "horn" in on:
                m.data.materials[i] = make_pbr_mat("cow_horn", hex_lin(0xF2E5C6), roughness=0.46)
            elif "eye_white" in on:
                m.data.materials[i] = make_pbr_mat("cow_eyew", hex_lin(0xFFFFFF), roughness=0.22)
            elif "eye" in on:
                m.data.materials[i] = make_pbr_mat("cow_eyeb", hex_lin(0x101218), roughness=0.18)
            else:
                m.data.materials[i] = make_pbr_mat("cow_patch", hex_lin(0x2A272C), roughness=0.74)

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.42, ao_dist=1.2, height_grad=0.14)
    return export_glb("animal_cow.glb", export_texcoords=False, export_colors=True)


def build_animal_sheep():
    """animal_sheep.glb: Quaternius Alpaca.glb (length ~1.25m, height ~1.05m, facing +X, fluffy warm cream wool + BVH AO)."""
    meshes = _prepare_quaternius_animal("Alpaca.glb", target_length_x=1.25, z_boost=0.70, decimate_ratio=0.56)
    for m in meshes:
        for i, old in enumerate(list(m.data.materials)):
            on = (old.name if old else "").lower()
            if "light" in on:
                m.data.materials[i] = make_pbr_mat("sh_wool_hi", hex_lin(0xFAF4E8), roughness=0.84)
            elif "dark" in on or "muzzle" in on or "hoov" in on:
                m.data.materials[i] = make_pbr_mat("sh_dark", hex_lin(0x362F2C), roughness=0.72)
            elif "eyes_white" in on:
                m.data.materials[i] = make_pbr_mat("sh_eyew", hex_lin(0xFFFFFF), roughness=0.22)
            elif "eye" in on:
                m.data.materials[i] = make_pbr_mat("sh_eyeb", hex_lin(0x101218), roughness=0.18)
            else:
                m.data.materials[i] = make_pbr_mat("sh_wool", hex_lin(0xEDE4D2), roughness=0.84)

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.42, ao_dist=0.9, height_grad=0.14)
    return export_glb("animal_sheep.glb", export_texcoords=False, export_colors=True)


def build_animal_dog():
    """animal_dog.glb: Quaternius ShibaInu.glb (length ~1.1m, height ~0.78m, facing +X, vibrant Shiba orange-tan & cream + BVH AO)."""
    meshes = _prepare_quaternius_animal("ShibaInu.glb", target_length_x=1.10, z_boost=0.90, decimate_ratio=0.58)
    for m in meshes:
        for i, old in enumerate(list(m.data.materials)):
            on = (old.name if old else "").lower()
            if "light" in on:
                m.data.materials[i] = make_pbr_mat("dog_cream", hex_lin(0xFBF2DF), roughness=0.74)
            elif "eyes_white" in on:
                m.data.materials[i] = make_pbr_mat("dog_eyew", hex_lin(0xFFFFFF), roughness=0.20)
            elif "black" in on or "pupil" in on or "eye" in on:
                m.data.materials[i] = make_pbr_mat("dog_blk", hex_lin(0x18161A), roughness=0.26)
            else:
                m.data.materials[i] = make_pbr_mat("dog_shiba", hex_lin(0xEB8E34), roughness=0.72)

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.40, ao_dist=0.8, height_grad=0.14)
    return export_glb("animal_dog.glb", export_texcoords=False, export_colors=True)


def build_animal_boar():
    """animal_boar.glb: Quaternius Bull.glb sculpted into a Hyrule wild boar (length ~1.45m, height ~0.95m, dark bristled coat + curved ivory tusks!)."""
    meshes = _prepare_quaternius_animal("Bull.glb", target_length_x=1.45, z_boost=1.12, decimate_ratio=0.55)
    for m in meshes:
        for i, old in enumerate(list(m.data.materials)):
            on = (old.name if old else "").lower()
            if "horn" in on:
                m.data.materials[i] = make_pbr_mat("boar_ivory", hex_lin(0xF6ECD4), roughness=0.42)
            elif "muzzle" in on:
                m.data.materials[i] = make_pbr_mat("boar_snout", hex_lin(0x8C594B), roughness=0.66)
            elif "light" in on:
                m.data.materials[i] = make_pbr_mat("boar_bristle", hex_lin(0x523B2F), roughness=0.82)
            elif "hoov" in on:
                m.data.materials[i] = make_pbr_mat("boar_hoof", hex_lin(0x1E1A18), roughness=0.54)
            elif "eye_white" in on:
                m.data.materials[i] = make_pbr_mat("boar_eyew", hex_lin(0xFFE6A8), roughness=0.22)
            elif "eye" in on:
                m.data.materials[i] = make_pbr_mat("boar_eyeb", hex_lin(0x160E0C), roughness=0.18)
            else:
                m.data.materials[i] = make_pbr_mat("boar_coat", hex_lin(0x38261E), roughness=0.84)

    # Sculpt prominent curved upward-sweeping wild boar ivory tusks & dark dorsal bristle crest!
    mins, maxs = scene_bounds(meshes)
    sb = SculptBuilder()
    m_tusk = make_pbr_mat("boar_tusk_s", hex_lin(0xF8F0DA), roughness=0.38)
    m_mane = make_pbr_mat("boar_mane_s", hex_lin(0x261914), roughness=0.86)

    snout_x = maxs.x - 0.12
    snout_z = mins.z + (maxs.z - mins.z) * 0.58
    for sy in (-1, 1):
        sb.tube(
            [
                Vector((snout_x - 0.04, sy * 0.08, snout_z)),
                Vector((snout_x + 0.08, sy * 0.15, snout_z + 0.02)),
                Vector((snout_x + 0.14, sy * 0.18, snout_z + 0.12)),
                Vector((snout_x + 0.10, sy * 0.16, snout_z + 0.22)),
            ],
            [0.032, 0.028, 0.020, 0.007],
            m_tusk, "None", ring_verts=8,
        )
    # Bristled ridge running along spine from neck to rump
    sb.tube(
        [
            Vector((0.28, 0.0, maxs.z * 0.88)),
            Vector((0.06, 0.0, maxs.z * 0.92)),
            Vector((-0.20, 0.0, maxs.z * 0.86)),
            Vector((-0.42, 0.0, maxs.z * 0.78)),
        ],
        [0.055, 0.062, 0.050, 0.032],
        m_mane, "None", ring_verts=8,
    )
    extra_objs = [o for o, _ in sb.parts]
    all_m = meshes + extra_objs
    normalize_meshes(all_m, target_width=1.45, center_xy=True, ground_z=True)
    bake_bvh_ao_and_material_colors(all_m, ao_strength=0.44, ao_dist=1.0, height_grad=0.14)
    return export_glb("animal_boar.glb", export_texcoords=False, export_colors=True)


def build_animal_goose():
    """animal_goose.glb: Smooth Zelda-style white goose (facing +X, length ~0.95m, height ~0.85m, S-neck, orange beak & webbed feet, BVH AO)."""
    clear_scene()
    sb = SculptBuilder()

    m_wht = make_pbr_mat("gs_white", hex_lin(0xFAF9F4), roughness=0.68)
    m_wing = make_pbr_mat("gs_wing", hex_lin(0xECEFF4), roughness=0.72)
    m_orng = make_pbr_mat("gs_orange", hex_lin(0xFA8414), roughness=0.44)
    m_blk = make_pbr_mat("gs_eye", hex_lin(0x10131C), roughness=0.16)

    # Plump smooth goose torso (oriented along +X forward, tilted slightly up at tail)
    sb.sphere(Vector((-0.04, 0.0, 0.36)), (0.28, 0.165, 0.160), m_wht, "None", 20, 14, rot=(0, -0.14, 0))
    # Breast puff at +X
    sb.sphere(Vector((0.15, 0.0, 0.39)), (0.14, 0.135, 0.135), m_wht, "None", 16, 10)
    # Layered sculpted folded wings hugging both sides (±Y)
    for sy in (-1, 1):
        sb.sphere(Vector((-0.08, sy * 0.145, 0.38)), (0.23, 0.055, 0.115), m_wing, "None", 14, 10, rot=(sy * 0.18, -0.18, sy * -0.12))
        sb.cone(Vector((-0.27, sy * 0.11, 0.42)), 0.055, 0.010, 0.14, m_wing, "None", 10, rot=(0, -math.pi * 0.42, sy * -0.15))
    # Upturned sculpted tail feather fan at -X
    sb.cone(Vector((-0.34, 0.0, 0.44)), 0.095, 0.014, 0.22, m_wht, "None", 12, rot=(0, -math.pi * 0.34, 0), scale=(1.0, 1.35, 0.65))
    # Graceful S-curved smooth neck sweeping up and forward (+X)
    neck_pts = [
        Vector((0.14, 0.0, 0.43)),
        Vector((0.20, 0.0, 0.54)),
        Vector((0.18, 0.0, 0.66)),
        Vector((0.21, 0.0, 0.76)),
        Vector((0.25, 0.0, 0.80)),
    ]
    sb.tube(neck_pts, [0.082, 0.062, 0.052, 0.052, 0.060], m_wht, "None", ring_verts=12)
    # Smooth sculpted goose head + bright dark eyes
    head_c = Vector((0.27, 0.0, 0.80))
    sb.sphere(head_c, (0.082, 0.064, 0.066), m_wht, "None", 14, 10)
    for sy in (-1, 1):
        sb.sphere(head_c + Vector((0.032, sy * 0.055, 0.014)), (0.016, 0.012, 0.016), m_blk, "None", 10, 8)
    # Vibrant sculpted flattened orange goose beak facing +X
    sb.cone(head_c + Vector((0.120, 0.0, -0.008)), 0.038, 0.014, 0.135, m_orng, "None", 12, rot=(0, math.pi * 0.54, 0), scale=(0.68, 1.15, 1.0))
    sb.sphere(head_c + Vector((0.072, 0.0, 0.012)), (0.026, 0.028, 0.020), m_orng, "None", 10, 8)
    # Sturdy orange legs & 3-toed webbed orange feet grounded cleanly at Z=0
    for sy in (-1, 1):
        sb.cyl(Vector((0.02, sy * 0.085, 0.14)), 0.020, 0.24, m_orng, "None", verts=10, rot=(0, 0.08, 0))
        # Webbed flat foot pad + 3 toes pointing +X
        sb.cone(Vector((0.08, sy * 0.085, 0.016)), 0.068, 0.022, 0.13, m_orng, "None", 6, rot=(0, -math.pi * 0.5, 0), scale=(0.24, 1.15, 1.0))

    meshes = [o for o, _ in sb.parts]
    normalize_meshes(meshes, target_width=0.95, center_xy=True, ground_z=True)
    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.38, ao_dist=0.7, height_grad=0.12)
    return export_glb("animal_goose.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# ENHANCED SUPERBIKE.GLB + SLEEK RACE_CAR.GLB
# ---------------------------------------------------------------------------
def build_superbike():
    """
    Kenney vehicle-motorcycle.glb enhanced with smooth tinted windscreen, glowing LED
    headlight & twin LED taillight accents, and crisp bike_* materials for Zelda cel-shading!
    Preserves separate body / fork / wheel-front / wheel-back nodes.
    """
    clear_scene()
    src = os.path.join(SCRATCH, "kenney-racing/models/vehicle-motorcycle.glb")
    objs = import_glb(src)
    img = load_image_for_kenney(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, rot_z=math.pi, target_length=2.22, center_xy=True, ground_z=True)

    mat_primary = make_pbr_mat("bike_primary", hex_lin(0xF2F0EC), metallic=0.45, roughness=0.26, coat=0.7)
    mat_accent = make_pbr_mat("bike_accent", hex_lin(0xF06A38), metallic=0.32, roughness=0.32, coat=0.4)
    mat_chrome = make_pbr_mat("bike_chrome", hex_lin(0xCFD8E3), metallic=0.88, roughness=0.20)
    mat_carbon = make_pbr_mat("bike_carbon", hex_lin(0x252A34), metallic=0.18, roughness=0.50)
    mat_tire = make_pbr_mat("bike_tire", hex_lin(0x16181F), metallic=0.0, roughness=0.88)
    mat_screen = make_pbr_mat("bike_windscreen", hex_lin(0x264466), metallic=0.28, roughness=0.10, coat=0.9)
    mat_head = make_pbr_mat("bike_headlight", hex_lin(0xFFF6D6), roughness=0.14, emission=hex_lin(0xFFF0BE), emission_strength=2.4)
    mat_tail = make_pbr_mat("bike_taillight", hex_lin(0xFF2842), roughness=0.18, emission=hex_lin(0xFF223C), emission_strength=2.4)
    mats = [mat_primary, mat_accent, mat_chrome, mat_carbon, mat_tire]

    fork_obj = None
    body_obj = None
    for o in meshes:
        face_rgb = sample_colormap_face_rgb(o, img)
        nl = o.name.lower()
        is_wheel = "wheel" in nl
        if "fork" in nl:
            fork_obj = o
        elif "body" in nl:
            body_obj = o
        mapping = {}
        for poly in o.data.polygons:
            r, g, b = face_rgb.get(poly.index, (0.5, 0.5, 0.5))
            lum = 0.299 * r + 0.587 * g + 0.114 * b
            is_greenish = (g - r > 0.14) and (g > 0.35)
            if is_wheel:
                if lum < 0.30:
                    mapping[poly.index] = 4
                elif is_greenish:
                    mapping[poly.index] = 1
                else:
                    mapping[poly.index] = 2
            else:
                if is_greenish:
                    mapping[poly.index] = 1
                elif lum > 0.64:
                    mapping[poly.index] = 0
                elif lum < 0.32:
                    mapping[poly.index] = 3
                else:
                    mapping[poly.index] = 2
        assign_split_materials(o, mapping, mats)

    # Add refined smooth curved windscreen & glowing LED headlight visor onto fork_obj
    if fork_obj:
        f_min, f_max = scene_bounds([fork_obj])
        fx = (f_min.x + f_max.x) * 0.5
        front_y = f_max.y
        top_z = f_max.z

        bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=1.0, location=(fx, front_y - 0.16, top_z - 0.02))
        ws = bpy.context.active_object
        ws.scale = (0.20, 0.22, 0.18)
        ws.rotation_euler = (-0.52, 0.0, 0.0)
        bpy.ops.object.transform_apply(rotation=True, scale=True)
        for p in ws.data.polygons:
            p.use_smooth = True
        ws.data.materials.append(mat_screen)

        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(fx, front_y - 0.04, top_z - 0.22))
        hl = bpy.context.active_object
        hl.scale = (0.26, 0.08, 0.09)
        bpy.ops.object.transform_apply(scale=True)
        mod = hl.modifiers.new("Bevel", "BEVEL")
        mod.width = 0.022
        mod.segments = 2
        bpy.ops.object.modifier_apply(modifier=mod.name)
        for p in hl.data.polygons:
            p.use_smooth = True
        hl.data.materials.append(mat_head)

        bpy.ops.object.select_all(action="DESELECT")
        fork_obj.select_set(True)
        ws.select_set(True)
        hl.select_set(True)
        bpy.context.view_layer.objects.active = fork_obj
        bpy.ops.object.join()

    # Add crisp twin LED taillight blades onto rear of body_obj
    if body_obj:
        b_min, b_max = scene_bounds([body_obj])
        rear_y = b_min.y
        tail_z = b_min.z + (b_max.z - b_min.z) * 0.72
        tails = []
        for sx in (-1, 1):
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(sx * 0.11, rear_y + 0.04, tail_z))
            tl = bpy.context.active_object
            tl.scale = (0.12, 0.06, 0.045)
            tl.rotation_euler = (0.0, sx * 0.22, 0.0)
            bpy.ops.object.transform_apply(rotation=True, scale=True)
            for p in tl.data.polygons:
                p.use_smooth = True
            tl.data.materials.append(mat_tail)
            tails.append(tl)
        bpy.ops.object.select_all(action="DESELECT")
        body_obj.select_set(True)
        for tl in tails:
            tl.select_set(True)
        bpy.context.view_layer.objects.active = body_obj
        bpy.ops.object.join()

    return export_glb("superbike.glb", export_texcoords=False, export_colors=False)


def build_race_car():
    """race_car.glb <- Kenney race-future.glb (length 4.35m, facing +Y, BVH AO baked, neutral tintable body!)."""
    clear_scene()
    src = os.path.join(SCRATCH, "kenney-all/3d/car/race-future.glb")
    objs = import_glb(src)
    img = load_image_for_kenney(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, rot_z=math.pi, target_length=4.35, center_xy=True, ground_z=True)

    # Neutral bright tintable body so InstancedMesh.setColorAt() tints race cars vividly!
    mat_body = make_pbr_mat("rc_body", (0.95, 0.95, 0.94), metallic=0.40, roughness=0.26)
    mat_glass = make_pbr_mat("rc_glass", hex_lin(0x233852), metallic=0.25, roughness=0.12)
    mat_trim = make_pbr_mat("rc_trim", hex_lin(0x20242E), metallic=0.20, roughness=0.55)
    mat_tire = make_pbr_mat("rc_tire", hex_lin(0x16181F), metallic=0.0, roughness=0.88)
    mat_chrome = make_pbr_mat("rc_chrome", hex_lin(0xCFD6DF), metallic=0.85, roughness=0.22)
    mat_head = make_pbr_mat("rc_head", hex_lin(0xFFF6D4), emission=hex_lin(0xD8FAFF), emission_strength=1.6)
    mat_tail = make_pbr_mat("rc_tail", hex_lin(0xFF2842), emission=hex_lin(0xFF2440), emission_strength=1.6)
    mats = [mat_body, mat_glass, mat_trim, mat_tire, mat_chrome, mat_head, mat_tail]

    for o in meshes:
        face_rgb = sample_colormap_face_rgb(o, img)
        is_wheel = "wheel" in o.name.lower()
        mapping = {}
        for poly in o.data.polygons:
            r, g, b = face_rgb.get(poly.index, (0.5, 0.5, 0.5))
            lum = 0.299 * r + 0.587 * g + 0.114 * b
            sat = max(r, g, b) - min(r, g, b)
            if is_wheel:
                mapping[poly.index] = 3 if lum < 0.38 else 4
            else:
                if r > 0.70 and g > 0.60 and b < 0.50 and poly.center.y > 0.8:
                    mapping[poly.index] = 5  # front LED
                elif r > 0.58 and g < 0.34 and b < 0.36 and poly.center.y < -0.9:
                    mapping[poly.index] = 6  # rear tailbar
                elif sat > 0.15:
                    mapping[poly.index] = 0  # tintable aero body panels
                elif lum < 0.30:
                    mapping[poly.index] = 2  # carbon aero diffuser/trim
                elif b > r + 0.03 and lum < 0.65:
                    mapping[poly.index] = 1  # sleek canopy glass
                elif lum > 0.68:
                    mapping[poly.index] = 0  # bright bodywork
                else:
                    mapping[poly.index] = 1
        assign_split_materials(o, mapping, mats)

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.42, ao_dist=1.4, height_grad=0.14)
    return export_glb("race_car.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# REFRESHED ZELDA-VIBRANT AO-BAKED WORLD ASSETS
# ---------------------------------------------------------------------------
def build_sedan():
    clear_scene()
    src = os.path.join(SCRATCH, "kenney-all/3d/car/sedan-sports.glb")
    objs = import_glb(src)
    img = load_image_for_kenney(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, rot_z=math.pi, target_length=4.22, center_xy=True, ground_z=True)

    mat_body = make_pbr_mat("car_body", (0.95, 0.95, 0.94), metallic=0.35, roughness=0.30)
    mat_glass = make_pbr_mat("car_glass", hex_lin(0x2C4663), metallic=0.22, roughness=0.14)
    mat_trim = make_pbr_mat("car_trim", hex_lin(0x252A34), metallic=0.18, roughness=0.60)
    mat_tire = make_pbr_mat("car_tire", hex_lin(0x181A20), metallic=0.0, roughness=0.88)
    mat_chrome = make_pbr_mat("car_chrome", hex_lin(0xCFD6DF), metallic=0.82, roughness=0.24)
    mat_head = make_pbr_mat("car_head", hex_lin(0xFFF6D6), emission=hex_lin(0xFFF0C4), emission_strength=1.5)
    mat_tail = make_pbr_mat("car_tail", hex_lin(0xE8323A), emission=hex_lin(0xFF2838), emission_strength=1.4)
    mats = [mat_body, mat_glass, mat_trim, mat_tire, mat_chrome, mat_head, mat_tail]

    for o in meshes:
        face_rgb = sample_colormap_face_rgb(o, img)
        is_wheel = "wheel" in o.name.lower()
        mapping = {}
        for poly in o.data.polygons:
            r, g, b = face_rgb.get(poly.index, (0.5, 0.5, 0.5))
            lum = 0.299 * r + 0.587 * g + 0.114 * b
            sat = max(r, g, b) - min(r, g, b)
            if is_wheel:
                mapping[poly.index] = 3 if lum < 0.38 else 4
            elif "spoiler" in o.name.lower():
                mapping[poly.index] = 2
            else:
                if r > 0.72 and g > 0.62 and b < 0.48:
                    mapping[poly.index] = 5
                elif r > 0.62 and g < 0.30 and b < 0.32 and poly.center.y < -0.5:
                    mapping[poly.index] = 6
                elif sat > 0.18 and r > 0.45:
                    mapping[poly.index] = 0
                elif lum < 0.32:
                    mapping[poly.index] = 2
                elif b > r + 0.04 and lum < 0.65:
                    mapping[poly.index] = 1
                elif lum > 0.68:
                    mapping[poly.index] = 4
                else:
                    mapping[poly.index] = 1
        assign_split_materials(o, mapping, mats)

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.42, ao_dist=1.4, height_grad=0.14)
    return export_glb("sedan.glb", export_texcoords=False, export_colors=True)


def build_truck():
    clear_scene()
    src = os.path.join(SCRATCH, "kenney-all/3d/car/delivery.glb")
    objs = import_glb(src)
    img = load_image_for_kenney(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, rot_z=math.pi, target_length=6.9, center_xy=True, ground_z=True)

    mat_cab = make_pbr_mat("truck_cab", hex_lin(0x2F78BD), metallic=0.22, roughness=0.40)
    mat_cargo = make_pbr_mat("truck_cargo", hex_lin(0xF6F1E5), metallic=0.05, roughness=0.60)
    mat_glass = make_pbr_mat("truck_glass", hex_lin(0x2B4766), metallic=0.20, roughness=0.16)
    mat_trim = make_pbr_mat("truck_trim", hex_lin(0x282C36), metallic=0.15, roughness=0.66)
    mat_tire = make_pbr_mat("truck_tire", hex_lin(0x17191F), metallic=0.0, roughness=0.88)
    mat_chrome = make_pbr_mat("truck_chrome", hex_lin(0xCFD6DF), metallic=0.78, roughness=0.26)
    mat_head = make_pbr_mat("truck_head", hex_lin(0xFFF4CE), emission=hex_lin(0xFFEAA8), emission_strength=1.3)
    mats = [mat_cab, mat_cargo, mat_glass, mat_trim, mat_tire, mat_chrome, mat_head]

    for o in meshes:
        face_rgb = sample_colormap_face_rgb(o, img)
        is_wheel = "wheel" in o.name.lower()
        mapping = {}
        for poly in o.data.polygons:
            r, g, b = face_rgb.get(poly.index, (0.5, 0.5, 0.5))
            lum = 0.299 * r + 0.587 * g + 0.114 * b
            sat = max(r, g, b) - min(r, g, b)
            if is_wheel:
                mapping[poly.index] = 4 if lum < 0.38 else 5
            else:
                if r > 0.72 and g > 0.62 and b < 0.45:
                    mapping[poly.index] = 6
                elif lum > 0.74 and sat < 0.14:
                    mapping[poly.index] = 1
                elif sat > 0.16:
                    mapping[poly.index] = 0
                elif lum < 0.30:
                    mapping[poly.index] = 3
                elif b >= r and lum < 0.65:
                    mapping[poly.index] = 2
                else:
                    mapping[poly.index] = 5
        assign_split_materials(o, mapping, mats)

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.42, ao_dist=2.2, height_grad=0.14)
    return export_glb("truck.glb", export_texcoords=False, export_colors=True)


def build_police():
    clear_scene()
    src = os.path.join(SCRATCH, "kenney-all/3d/car/police.glb")
    objs = import_glb(src)
    img = load_image_for_kenney(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, rot_z=math.pi, target_length=4.5, center_xy=True, ground_z=True)

    mat_dark = make_pbr_mat("pol_dark", hex_lin(0x1A2847), metallic=0.30, roughness=0.32)
    mat_white = make_pbr_mat("pol_white", hex_lin(0xF6F4EE), metallic=0.20, roughness=0.34)
    mat_glass = make_pbr_mat("pol_glass", hex_lin(0x2B4666), metallic=0.22, roughness=0.14)
    mat_tire = make_pbr_mat("pol_tire", hex_lin(0x16181F), metallic=0.0, roughness=0.88)
    mat_chrome = make_pbr_mat("pol_chrome", hex_lin(0xCFD6DF), metallic=0.82, roughness=0.24)
    mat_red = make_pbr_mat("pol_red", hex_lin(0xF03244), emission=hex_lin(0xFF2842), emission_strength=2.4)
    mat_blue = make_pbr_mat("pol_blue", hex_lin(0x2574FF), emission=hex_lin(0x2B8AFF), emission_strength=2.4)
    mats = [mat_dark, mat_white, mat_glass, mat_tire, mat_chrome, mat_red, mat_blue]

    for o in meshes:
        face_rgb = sample_colormap_face_rgb(o, img)
        is_wheel = "wheel" in o.name.lower()
        mapping = {}
        for poly in o.data.polygons:
            r, g, b = face_rgb.get(poly.index, (0.5, 0.5, 0.5))
            lum = 0.299 * r + 0.587 * g + 0.114 * b
            if is_wheel:
                mapping[poly.index] = 3 if lum < 0.38 else 4
            else:
                if r > 0.65 and g < 0.35 and b < 0.38:
                    mapping[poly.index] = 5
                elif b > 0.55 and r < 0.35 and poly.center.z > 1.35:
                    mapping[poly.index] = 6
                elif lum > 0.72:
                    mapping[poly.index] = 1
                elif lum < 0.32:
                    mapping[poly.index] = 0
                elif b > r + 0.04 and lum < 0.65:
                    mapping[poly.index] = 2
                else:
                    mapping[poly.index] = 4
        assign_split_materials(o, mapping, mats)

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.42, ao_dist=1.6, height_grad=0.14)
    return export_glb("police.glb", export_texcoords=False, export_colors=True)


def build_pine_tree():
    clear_scene()
    src = os.path.join(SCRATCH, "quat/public/glb/nature_pack/PineTree_1.glb")
    objs = import_glb(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, target_height=10.8, center_xy=True, ground_z=True)

    # Lush sunlit Hyrule emerald pine foliage + warm cedar bark
    for m in bpy.data.materials:
        bsdf = m.node_tree.nodes.get("Principled BSDF") if m.use_nodes else None
        if not bsdf:
            continue
        if "wood" in m.name.lower() or "bark" in m.name.lower():
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x6E472D), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.88
        else:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x2F8A4D), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.76

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.48, ao_dist=3.0, height_grad=0.22)
    return export_glb("pine_tree.glb", export_texcoords=False, export_colors=True)


def build_palm_tree():
    clear_scene()
    src = os.path.join(SCRATCH, "quat/public/glb/nature_pack/PalmTree_1.glb")
    objs = import_glb(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, target_height=9.4, center_xy=True, ground_z=True)

    # Vibrant Lurelin Village tropical Hyrule palm
    for m in bpy.data.materials:
        bsdf = m.node_tree.nodes.get("Principled BSDF") if m.use_nodes else None
        if not bsdf:
            continue
        nl = m.name.lower()
        if "wood" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x8E6744), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.86
        elif "dark" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x32883F), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.74
        else:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x52B048), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.72

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.44, ao_dist=2.6, height_grad=0.18)
    return export_glb("palm_tree.glb", export_texcoords=False, export_colors=True)


def build_boulder():
    clear_scene()
    src = os.path.join(SCRATCH, "quat/public/glb/nature_pack/Rock_2.glb")
    objs = import_glb(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, target_height=3.6, center_xy=True, ground_z=True)

    # Warm sunlit Hyrule sandstone cliff boulder
    for m in bpy.data.materials:
        bsdf = m.node_tree.nodes.get("Principled BSDF") if m.use_nodes else None
        if bsdf:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x9E9382), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.90

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.46, ao_dist=2.4, height_grad=0.18)
    return export_glb("boulder.glb", export_texcoords=False, export_colors=True)


def build_crate():
    clear_scene()
    src = os.path.join(SCRATCH, "quat/public/glb/cyberpunk_pack/Lootbox.glb")
    objs = import_glb(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, target_height=1.12, center_xy=True, ground_z=False, center_z=True)

    # Zelda ancient Sheikah treasure chest palette
    for m in bpy.data.materials:
        bsdf = m.node_tree.nodes.get("Principled BSDF") if m.use_nodes else None
        if not bsdf:
            continue
        nl = m.name.lower()
        if "orange" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0xFFAF36), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.30
            if "Emission Color" in bsdf.inputs:
                bsdf.inputs["Emission Color"].default_value = (*hex_lin(0xFFC44D), 1.0)
                bsdf.inputs["Emission Strength"].default_value = 1.1
        elif "dark" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x28354D), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.44
        else:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x647896), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.38

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.38, ao_dist=0.8, height_grad=0.10, ground_plane=False)
    return export_glb("crate.glb", export_texcoords=False, export_colors=True)


def build_crystal():
    clear_scene()
    mat_rock = make_pbr_mat("crys_rock", hex_lin(0x4C586C), metallic=0.05, roughness=0.86)
    mat_main = make_pbr_mat("crys_main", (0.96, 0.98, 1.0), metallic=0.16, roughness=0.16, emission=(0.76, 0.92, 1.0), emission_strength=0.95)
    mat_side = make_pbr_mat("crys_side", (0.86, 0.92, 0.98), metallic=0.14, roughness=0.20, emission=(0.66, 0.86, 0.96), emission_strength=0.72)

    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.82, location=(0, 0, 0.16))
    base = bpy.context.active_object
    base.scale = (1.15, 1.05, 0.36)
    bpy.ops.object.transform_apply(scale=True)
    for p in base.data.polygons:
        p.use_smooth = False
    base.data.materials.append(mat_rock)

    def spire(rad, h, loc, rot, mat):
        bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=rad, depth=h * 0.68, location=(0, 0, 0))
        o = bpy.context.active_object
        bm = bmesh.new()
        bm.from_mesh(o.data)
        sh = h * 0.68
        for v in bm.verts:
            v.co.z += sh * 0.5
            s = 0.80 if v.co.z < sh * 0.5 else 1.06
            v.co.x *= s
            v.co.y *= s
        bm.faces.ensure_lookup_table()
        bm.normal_update()
        tops = [f for f in bm.faces if f.normal.z > 0.7]
        if tops:
            res = bmesh.ops.poke(bm, faces=tops)
            for v in res["verts"]:
                v.co.z = h
        bm.to_mesh(o.data)
        bm.free()
        o.location = loc
        o.rotation_euler = rot
        for p in o.data.polygons:
            p.use_smooth = False
        o.data.materials.append(mat)
        return o

    objs = [
        base,
        spire(0.24, 1.55, (0.0, 0.0, 0.24), (0.05, -0.06, 0.2), mat_main),
        spire(0.18, 1.15, (-0.28, 0.14, 0.20), (0.18, -0.32, 1.1), mat_side),
        spire(0.16, 0.96, (0.28, -0.14, 0.20), (-0.20, 0.34, -0.6), mat_side),
        spire(0.11, 0.62, (0.10, 0.28, 0.20), (-0.38, -0.14, 0.8), mat_side),
    ]
    apply_all_transforms(objs)
    bake_bvh_ao_and_material_colors(objs, ao_strength=0.38, ao_dist=1.2, height_grad=0.14)
    return export_glb("crystal.glb", export_texcoords=False, export_colors=True)


def build_delivery_box():
    clear_scene()
    mat_body = make_pbr_mat("deliv_body", hex_lin(0xF6BE26), metallic=0.08, roughness=0.44)
    mat_trim = make_pbr_mat("deliv_trim", hex_lin(0x262C36), metallic=0.20, roughness=0.52)
    mat_accent = make_pbr_mat("deliv_accent", hex_lin(0xFAF8F2), metallic=0.06, roughness=0.36)

    def box(size, loc, mat, bev=0.05):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
        o = bpy.context.active_object
        o.scale = size
        bpy.ops.object.transform_apply(scale=True)
        mod = o.modifiers.new("Bevel", "BEVEL")
        mod.width = bev
        mod.segments = 2
        bpy.ops.object.modifier_apply(modifier=mod.name)
        for p in o.data.polygons:
            p.use_smooth = True
        o.data.materials.append(mat)
        return o

    objs = [
        box((0.54, 0.52, 0.46), (0, 0, 0), mat_body, 0.06),
        box((0.56, 0.54, 0.08), (0, 0, 0.21), mat_trim, 0.02),
        box((0.46, 0.46, 0.05), (0, 0, -0.24), mat_trim, 0.015),
        box((0.36, 0.03, 0.07), (0, -0.265, 0.05), mat_accent, 0.008),
    ]
    bake_bvh_ao_and_material_colors(objs, ao_strength=0.34, ao_dist=0.7, height_grad=0.10, ground_plane=False)
    return export_glb("delivery_box.glb", export_texcoords=False, export_colors=True)


def build_gas_station():
    clear_scene()
    src_store = os.path.join(SCRATCH, "kenney-all/3d/city-commercial/building-c.glb")
    objs_s = import_glb(src_store)
    img_s = load_image_for_kenney(src_store)
    meshes_s = flatten_hierarchy(objs_s)
    normalize_meshes(meshes_s, rot_z=math.pi / 2, target_height=4.8, center_xy=True, ground_z=True)

    # Sunlit Zelda coastal service station palette
    mat_wall = make_pbr_mat("gas_wall", hex_lin(0xF6F1E6), metallic=0.04, roughness=0.70)
    mat_roof = make_pbr_mat("gas_roof", hex_lin(0x364356), metallic=0.20, roughness=0.56)
    mat_glass = make_pbr_mat("gas_glass", hex_lin(0x3C7096), metallic=0.20, roughness=0.14)
    mat_warm = make_pbr_mat("gas_warm", hex_lin(0xFFEBBA), emission=hex_lin(0xFFDF8C), emission_strength=1.3)
    mat_red = make_pbr_mat("gas_red", hex_lin(0xDA4236), metallic=0.16, roughness=0.40)
    mat_steel = make_pbr_mat("gas_steel", hex_lin(0xD2D9E2), metallic=0.62, roughness=0.30)
    mat_apron = make_pbr_mat("gas_apron", hex_lin(0x767B84), metallic=0.02, roughness=0.88)
    mat_yellow = make_pbr_mat("gas_yellow", hex_lin(0xF2B034), metallic=0.10, roughness=0.46)
    store_mats = [mat_wall, mat_roof, mat_glass, mat_red, mat_steel]

    for o in meshes_s:
        face_rgb = sample_colormap_face_rgb(o, img_s)
        mapping = {}
        for poly in o.data.polygons:
            r, g, b = face_rgb.get(poly.index, (0.7, 0.7, 0.7))
            lum = 0.299 * r + 0.587 * g + 0.114 * b
            if b > r + 0.08 and lum < 0.72:
                mapping[poly.index] = 2
            elif lum < 0.36:
                mapping[poly.index] = 1
            elif r > b + 0.12:
                mapping[poly.index] = 3
            else:
                mapping[poly.index] = 0
        assign_split_materials(o, mapping, store_mats)
        o.scale = (1.1, 1.85, 1.0)
        o.location = (5.6, 0.0, 0.16)
    apply_all_transforms(meshes_s)

    def add_b(size, loc, mat, bev=0.05):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
        o = bpy.context.active_object
        o.scale = size
        bpy.ops.object.transform_apply(scale=True)
        if bev > 0:
            mod = o.modifiers.new("Bevel", "BEVEL")
            mod.width = bev
            mod.segments = 2
            bpy.ops.object.modifier_apply(modifier=mod.name)
        for p in o.data.polygons:
            p.use_smooth = True
        o.data.materials.append(mat)
        return o

    def add_c(rad, d, loc, mat, verts=16):
        bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=rad, depth=d, location=loc)
        o = bpy.context.active_object
        for p in o.data.polygons:
            p.use_smooth = True
        o.data.materials.append(mat)
        return o

    extra = [
        add_b((16.2, 16.4, 0.18), (1.8, 0, 0.09), mat_apron, 0.04),
        add_b((10.6, 15.0, 1.05), (0, 0, 5.52), mat_red, 0.18),
        add_b((10.9, 15.3, 0.18), (0, 0, 6.10), mat_wall, 0.04),
        add_b((10.3, 14.7, 0.20), (0, 0, 4.92), mat_wall, 0.05),
    ]
    for gx in (-2.4, 0.0, 2.4):
        extra.append(add_b((0.40, 11.2, 0.08), (gx, 0, 4.78), mat_warm, 0.015))
    for px in (-3.2, 2.2):
        for py in (-4.6, 4.6):
            extra.append(add_c(0.24, 4.82, (px, py, 2.50), mat_steel, 14))
            extra.append(add_c(0.40, 0.68, (px, py, 0.44), mat_red, 8))
    for py in (-2.6, 2.6):
        extra.append(add_b((1.75, 3.4, 0.20), (-1.6, py, 0.22), mat_wall, 0.06))
        extra.append(add_b((0.90, 1.45, 1.00), (-1.6, py, 0.82), mat_red, 0.05))
        extra.append(add_b((0.86, 1.38, 0.72), (-1.6, py, 1.62), mat_wall, 0.05))
        extra.append(add_b((0.90, 0.88, 0.34), (-1.6, py, 1.66), mat_warm, 0.015))
        extra.append(add_b((0.96, 1.52, 0.12), (-1.6, py, 2.02), mat_roof, 0.025))
        for bo in (-1.38, 1.38):
            extra.append(add_c(0.09, 0.80, (-1.6, py + bo, 0.68), mat_yellow, 10))

    all_m = meshes_s + extra
    bake_bvh_ao_and_material_colors(all_m, ao_strength=0.42, ao_dist=3.0, height_grad=0.12)
    return export_glb("gas_station.glb", export_texcoords=False, export_colors=True)


def build_diner():
    clear_scene()
    all_m = []

    src_b1 = os.path.join(SCRATCH, "quat/public/glb/buildings_pack_3/2Story_Sign_Mat.glb")
    m1 = flatten_hierarchy(import_glb(src_b1))
    normalize_meshes(m1, rot_z=math.pi / 2, target_height=6.2, center_xy=True, ground_z=True)
    for o in m1:
        o.scale = (1.15, 1.35, 1.0)
        o.location = (-2.6, -2.5, 0.16)
    apply_all_transforms(m1)
    all_m.extend(m1)

    src_b2 = os.path.join(SCRATCH, "quat/public/glb/buildings_pack_3/1Story_Sign_Mat.glb")
    m2 = flatten_hierarchy(import_glb(src_b2))
    normalize_meshes(m2, rot_z=math.pi / 2, target_height=4.4, center_xy=True, ground_z=True)
    for o in m2:
        o.scale = (1.15, 1.35, 1.0)
        o.location = (-2.6, 3.6, 0.16)
    apply_all_transforms(m2)
    all_m.extend(m2)

    # Sunlit Hateno-Village / Zelda Mediterranean plaster, terracotta brick & glowing lantern windows
    for mat in bpy.data.materials:
        bsdf = mat.node_tree.nodes.get("Principled BSDF") if mat.use_nodes else None
        if not bsdf:
            continue
        nl = mat.name.lower()
        if "brick" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0xCC6846), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.82
        elif "wood" in nl or "brown" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x7A4E2E), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.72
        elif "glass" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0xFFE9AF), 1.0)
            if "Emission Color" in bsdf.inputs:
                bsdf.inputs["Emission Color"].default_value = (*hex_lin(0xFFD980), 1.0)
                bsdf.inputs["Emission Strength"].default_value = 1.15
        elif "dark" in nl or "black" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x303B4B), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.64
        else:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0xF7EDD9), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.76

    src_p = os.path.join(SCRATCH, "kenney-all/3d/city-commercial/detail-parasol-a.glb")
    for py in (-3.2, 3.2):
        mp = flatten_hierarchy(import_glb(src_p))
        normalize_meshes(mp, target_height=2.65, center_xy=True, ground_z=True)
        mat_umb = make_pbr_mat(f"umb_{py}", hex_lin(0xE0523A), roughness=0.68)
        for o in mp:
            o.data.materials.clear()
            o.data.materials.append(mat_umb)
            o.location = (3.4, py, 0.16)
        apply_all_transforms(mp)
        all_m.extend(mp)

    mat_patio = make_pbr_mat("diner_patio", hex_lin(0x988F80), roughness=0.86)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.2, 0.4, 0.08))
    slab = bpy.context.active_object
    slab.scale = (12.8, 15.2, 0.16)
    bpy.ops.object.transform_apply(scale=True)
    slab.data.materials.append(mat_patio)
    all_m.append(slab)

    bake_bvh_ao_and_material_colors(all_m, ao_strength=0.44, ao_dist=3.0, height_grad=0.14)
    return export_glb("diner.glb", export_texcoords=False, export_colors=True)


def build_lap_arch():
    clear_scene()
    src = os.path.join(SCRATCH, "kenney-all/3d/racing/overheadLights.glb")
    objs = import_glb(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, target_width=19.2, center_xy=True, ground_z=True)

    mins, maxs = scene_bounds(meshes)
    h_cur = max(0.1, maxs.z - mins.z)
    z_scale = 8.4 / h_cur
    for o in meshes:
        o.scale = (1.0, 1.35, z_scale)
    apply_all_transforms(meshes)
    mins, _ = scene_bounds(meshes)
    for o in meshes:
        o.location.z -= mins.z
    apply_all_transforms(meshes)

    for mat in bpy.data.materials:
        bsdf = mat.node_tree.nodes.get("Principled BSDF") if mat.use_nodes else None
        if not bsdf:
            continue
        nl = mat.name.lower()
        if "red" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0xF03E38), 1.0)
            if "Emission Color" in bsdf.inputs:
                bsdf.inputs["Emission Color"].default_value = (*hex_lin(0xFF453A), 1.0)
                bsdf.inputs["Emission Strength"].default_value = 1.8
        elif "road" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x2B3444), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.50
        else:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0xD8E0EA), 1.0)
            bsdf.inputs["Metallic"].default_value = 0.50
            bsdf.inputs["Roughness"].default_value = 0.32

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.38, ao_dist=2.5, height_grad=0.10)
    return export_glb("lap_arch.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# PLAYER ARCHITECTURAL VOXEL MODULES (1x1x1 grounded, Zelda-vibrant + BVH AO)
# ---------------------------------------------------------------------------
def build_arch_block():
    clear_scene()
    mat = make_pbr_mat("arch_block_mat", (1.0, 1.0, 1.0), metallic=0.04, roughness=0.70)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0))
    o = bpy.context.active_object
    mod = o.modifiers.new("Bevel", "BEVEL")
    mod.width = 0.045
    mod.segments = 2
    bpy.ops.object.modifier_apply(modifier=mod.name)
    for p in o.data.polygons:
        p.use_smooth = True
    o.data.materials.append(mat)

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
    return export_glb("arch_block.glb", export_texcoords=True, export_colors=False)


def build_arch_pillar():
    clear_scene()
    mat_wood = make_pbr_mat("pil_wood", hex_lin(0x885836), roughness=0.74)
    mat_cap = make_pbr_mat("pil_cap", hex_lin(0x5A3A24), roughness=0.68)
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.44, depth=0.92, location=(0, 0, 0))
    c = bpy.context.active_object
    for p in c.data.polygons:
        p.use_smooth = True
    c.data.materials.append(mat_wood)
    caps = [c]
    for z in (-0.44, 0.44):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, z))
        b = bpy.context.active_object
        b.scale = (0.96, 0.96, 0.12)
        bpy.ops.object.transform_apply(scale=True)
        b.data.materials.append(mat_cap)
        caps.append(b)
    bake_bvh_ao_and_material_colors(caps, ao_strength=0.40, ao_dist=0.8, height_grad=0.10, ground_plane=False)
    return export_glb("arch_pillar.glb", export_texcoords=False, export_colors=True)


def build_arch_foliage():
    clear_scene()
    src = os.path.join(SCRATCH, "quat/public/glb/nature_pack/Bush_1.glb")
    objs = import_glb(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, target_height=1.02, center_xy=True, ground_z=False, center_z=True)
    for m in bpy.data.materials:
        bsdf = m.node_tree.nodes.get("Principled BSDF") if m.use_nodes else None
        if bsdf:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x3F9B46), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.76
    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.44, ao_dist=0.9, height_grad=0.18, ground_plane=False)
    return export_glb("arch_foliage.glb", export_texcoords=False, export_colors=True)


def build_arch_glass():
    clear_scene()
    mat_frame = make_pbr_mat("g_frame", hex_lin(0x2D384A), metallic=0.60, roughness=0.34)
    mat_pane = make_pbr_mat("g_pane", hex_lin(0x98D8F5), metallic=0.16, roughness=0.10)
    objs = []
    e = 0.455
    t = 0.085
    for a in (-e, e):
        for b in (-e, e):
            for sz, loc in (
                ((1.0, t, t), (0, a, b)),
                ((t, 1.0, t), (a, 0, b)),
                ((t, t, 1.0), (a, b, 0)),
            ):
                bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
                o = bpy.context.active_object
                o.scale = sz
                bpy.ops.object.transform_apply(scale=True)
                o.data.materials.append(mat_frame)
                objs.append(o)
    bpy.ops.mesh.primitive_cube_add(size=0.86, location=(0, 0, 0))
    core = bpy.context.active_object
    core.data.materials.append(mat_pane)
    objs.append(core)
    bake_bvh_ao_and_material_colors(objs, ao_strength=0.32, ao_dist=0.7, height_grad=0.06, ground_plane=False)
    return export_glb("arch_glass.glb", export_texcoords=False, export_colors=True)


def build_arch_neon():
    clear_scene()
    mat_frame = make_pbr_mat("n_frame", hex_lin(0x2A3446), metallic=0.58, roughness=0.36)
    mat_glow = make_pbr_mat("n_glow", hex_lin(0xFFE69A), emission=hex_lin(0xFFD470), emission_strength=1.5)
    objs = []
    bpy.ops.mesh.primitive_cube_add(size=0.88, location=(0, 0, 0))
    core = bpy.context.active_object
    core.data.materials.append(mat_glow)
    objs.append(core)
    e = 0.455
    t = 0.10
    for a in (-e, e):
        for b in (-e, e):
            for sz, loc in (
                ((0.99, t, t), (0, a, b)),
                ((t, 0.99, t), (a, 0, b)),
                ((t, t, 0.99), (a, b, 0)),
            ):
                bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
                o = bpy.context.active_object
                o.scale = sz
                bpy.ops.object.transform_apply(scale=True)
                o.data.materials.append(mat_frame)
                objs.append(o)
    bake_bvh_ao_and_material_colors(objs, ao_strength=0.32, ao_dist=0.7, height_grad=0.06, ground_plane=False)
    return export_glb("arch_neon.glb", export_texcoords=False, export_colors=True)


def build_arch_computer():
    clear_scene()
    src = os.path.join(SCRATCH, "quat/public/glb/cyberpunk_pack/Computer_Large.glb")
    objs = import_glb(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, rot_z=math.pi, target_height=1.0, center_xy=True, ground_z=False, center_z=True)

    # Sheikah-shrine ancient cyan terminal palette
    for m in bpy.data.materials:
        bsdf = m.node_tree.nodes.get("Principled BSDF") if m.use_nodes else None
        if not bsdf:
            continue
        nl = m.name.lower()
        if "screen" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x2898A8), 1.0)
            if "Emission Color" in bsdf.inputs:
                bsdf.inputs["Emission Color"].default_value = (*hex_lin(0x3CF2E8), 1.0)
                bsdf.inputs["Emission Strength"].default_value = 1.6
        elif "orange" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0xF5AA36), 1.0)
        elif "dark" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x263042), 1.0)
        else:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x78889E), 1.0)

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.40, ao_dist=0.9, height_grad=0.10, ground_plane=False)
    return export_glb("arch_computer.glb", export_texcoords=False, export_colors=True)


if __name__ == "__main__":
    sizes = {
        # 9 DISTINCT Sculpted Rigged Avatars
        "avatar_0.glb": build_avatar_0_penguin(),
        "avatar_1.glb": build_avatar_1_laugh(),
        "avatar_2.glb": build_avatar_2_shock_cat(),
        "avatar_3.glb": build_avatar_3_noodle(),
        "avatar_4.glb": build_avatar_4_log(),
        "avatar_5.glb": build_avatar_5_what(),
        "avatar_6.glb": build_avatar_6_phone(),
        "avatar_7.glb": build_avatar_7_alien_cat(),
        "avatar_8.glb": build_avatar_8_cowboy(),
        "character_human.glb": build_character_human(),
        # 5 DISTINCT Refined Crossing Animals (facing +X, grounded Z=0, BVH AO)
        "animal_cow.glb": build_animal_cow(),
        "animal_sheep.glb": build_animal_sheep(),
        "animal_dog.glb": build_animal_dog(),
        "animal_boar.glb": build_animal_boar(),
        "animal_goose.glb": build_animal_goose(),
        # Vehicles & World Props (Zelda-vibrant + BVH AO)
        "superbike.glb": build_superbike(),
        "race_car.glb": build_race_car(),
        "sedan.glb": build_sedan(),
        "truck.glb": build_truck(),
        "police.glb": build_police(),
        "pine_tree.glb": build_pine_tree(),
        "palm_tree.glb": build_palm_tree(),
        "boulder.glb": build_boulder(),
        "crate.glb": build_crate(),
        "crystal.glb": build_crystal(),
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
    print(
        f"[zelda-blender] ALL {len(sizes)} Zelda cel-shaded GLB models exported! "
        f"Total: {total:,} bytes ({total / 1024:.1f} KB)"
    )
