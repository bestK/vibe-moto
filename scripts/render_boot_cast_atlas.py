"""
Render all 14 playable Vibe Moto characters (public/models/avatar_0.glb .. avatar_13.glb)
in dynamic heroic group-photo poses with golden-hour Pacific Coast Highway lighting,
then stitch them into a single 7x2 RGBA WebP sprite atlas (public/boot-cast-atlas.webp)
for the animated boot cover screen.
"""
import math
import os
import subprocess
import sys
import bpy
import mathutils

MODELS_DIR = "/Users/liuhaorannvpengyou/workspace/vibe-moto/public/models"
OUT_PNG_DIR = "/Users/liuhaorannvpengyou/Library/Application Support/baocode/antigravity/home/antigravity-cli/brain/21570ee3-655b-4ad3-9779-b1739ed5f869/scratch/boot_cast_frames"
ATLAS_PNG = os.path.join(OUT_PNG_DIR, "boot-cast-atlas.png")
ATLAS_WEBP = "/Users/liuhaorannvpengyou/workspace/vibe-moto/public/boot-cast-atlas.webp"

CELL_W = 280
CELL_H = 420

# Per-avatar heroic poses:
# (yaw_deg toward group center, pose_style)
# Bones are posed in local XYZ Euler matching HqHumanWalking.ts conventions:
#   UpperArm.L/R: rx = -1.28 hangs down; rx = 0 horizontal; rx > 0 raised overhead
#   UpperArm.L: rz < 0 swings forward; LowerArm.L rz < 0 bends elbow forward
#   UpperArm.R: rz > 0 swings forward; LowerArm.R rz > 0 bends elbow forward
AVATAR_POSES = {
    0:  (  8, "wave_right"),    # 企鹅 (Front-left hero)
    1:  ( 14, "cheer_both"),    # 滑稽 (Mid-left)
    2:  ( 16, "akimbo"),        # 震惊橘猫 (Back-left)
    3:  ( 10, "cool_lean"),     # 拉面头 (Back-left-center)
    4:  (  0, "power_stand"),   # 木头人 (Back-center tall)
    5:  (  6, "shrug_cool"),    # 问号君 (Mid-left-center)
    6:  ( -6, "wave_left"),     # 玩手机 / 奶娃 (Mid-right-center)
    7:  (-12, "cheer_left"),    # 外星猫 (Back-right-center)
    8:  (-16, "akimbo"),        # 牛仔猫 (Back-right)
    9:  (  4, "hero_wave"),     # 豆包 (Front-center-left star)
    10: ( -5, "boss_swagger"),  # 范德彪 (Front-center-right star)
    11: (-14, "boss_akimbo"),   # 马大帅 (Mid-right)
    12: (-10, "cyber_peace"),   # 赛博猫耳 (Mid-far-right / wing)
    13: (-12, "officer_hero"),  # 酷飒女警 (Front-right hero)
}


def set_bone_euler(arm, name, rx=0.0, ry=0.0, rz=0.0):
    pb = arm.pose.bones.get(name)
    if not pb:
        return
    pb.rotation_mode = 'XYZ'
    pb.rotation_euler = (rx, ry, rz)


def apply_pose(arm, style):
    # Reset all pose bones first
    for pb in arm.pose.bones:
        pb.rotation_mode = 'XYZ'
        pb.rotation_euler = (0.0, 0.0, 0.0)
        pb.location = (0.0, 0.0, 0.0)

    # Slight confident natural stance base
    set_bone_euler(arm, "UpperLeg.L", 0.03, 0.0, 0.05)
    set_bone_euler(arm, "UpperLeg.R", -0.03, 0.0, -0.05)

    # All arm poses stay within natural anatomical range (rx in [-1.36, -0.96])
    # to avoid armpit skinning pinch while giving every character distinct swagger!
    if style == "wave_right":
        set_bone_euler(arm, "Torso", -0.03, 0.09, -0.04)
        set_bone_euler(arm, "Head", -0.04, -0.08, 0.05)
        set_bone_euler(arm, "UpperArm.L", -1.28, 0.0, -0.06)
        set_bone_euler(arm, "LowerArm.L", 0.0, 0.0, -0.22)
        set_bone_euler(arm, "UpperArm.R", -1.04, 0.0, 0.24)
        set_bone_euler(arm, "LowerArm.R", 0.0, 0.0, 0.68)
    elif style == "wave_left":
        set_bone_euler(arm, "Torso", -0.03, -0.09, 0.04)
        set_bone_euler(arm, "Head", -0.04, 0.08, -0.05)
        set_bone_euler(arm, "UpperArm.L", -1.04, 0.0, -0.24)
        set_bone_euler(arm, "LowerArm.L", 0.0, 0.0, -0.68)
        set_bone_euler(arm, "UpperArm.R", -1.28, 0.0, 0.06)
        set_bone_euler(arm, "LowerArm.R", 0.0, 0.0, 0.22)
    elif style == "cheer_both":
        set_bone_euler(arm, "Torso", -0.05, 0.04, -0.03)
        set_bone_euler(arm, "Head", -0.06, -0.04, 0.06)
        set_bone_euler(arm, "UpperArm.L", -1.08, 0.0, -0.18)
        set_bone_euler(arm, "LowerArm.L", 0.0, 0.0, -0.58)
        set_bone_euler(arm, "UpperArm.R", -1.08, 0.0, 0.18)
        set_bone_euler(arm, "LowerArm.R", 0.0, 0.0, 0.58)
    elif style == "cheer_left":
        set_bone_euler(arm, "Torso", -0.04, -0.07, 0.03)
        set_bone_euler(arm, "Head", -0.05, 0.07, -0.05)
        set_bone_euler(arm, "UpperArm.L", -1.02, 0.0, -0.22)
        set_bone_euler(arm, "LowerArm.L", 0.0, 0.0, -0.62)
        set_bone_euler(arm, "UpperArm.R", -1.26, 0.0, 0.10)
        set_bone_euler(arm, "LowerArm.R", 0.0, 0.0, 0.28)
    elif style == "akimbo":
        set_bone_euler(arm, "Torso", -0.04, 0.07, 0.0)
        set_bone_euler(arm, "Head", -0.03, -0.06, 0.03)
        set_bone_euler(arm, "UpperArm.L", -1.14, 0.0, 0.14)
        set_bone_euler(arm, "LowerArm.L", 0.0, 0.0, -0.62)
        set_bone_euler(arm, "UpperArm.R", -1.14, 0.0, -0.14)
        set_bone_euler(arm, "LowerArm.R", 0.0, 0.0, 0.62)
    elif style == "boss_akimbo":
        set_bone_euler(arm, "Torso", -0.05, -0.10, 0.0)
        set_bone_euler(arm, "Head", -0.04, 0.10, 0.02)
        set_bone_euler(arm, "UpperArm.L", -1.16, 0.0, 0.12)
        set_bone_euler(arm, "LowerArm.L", 0.0, 0.0, -0.55)
        set_bone_euler(arm, "UpperArm.R", -1.30, 0.0, 0.08)
        set_bone_euler(arm, "LowerArm.R", 0.0, 0.0, 0.26)
    elif style == "cool_lean":
        set_bone_euler(arm, "Torso", 0.02, 0.12, -0.05)
        set_bone_euler(arm, "Head", -0.04, -0.12, 0.05)
        set_bone_euler(arm, "UpperArm.L", -1.30, 0.0, -0.06)
        set_bone_euler(arm, "LowerArm.L", 0.0, 0.0, -0.22)
        set_bone_euler(arm, "UpperArm.R", -1.14, 0.0, 0.16)
        set_bone_euler(arm, "LowerArm.R", 0.0, 0.0, 0.56)
    elif style == "power_stand":
        set_bone_euler(arm, "Torso", -0.05, 0.0, 0.0)
        set_bone_euler(arm, "Head", -0.04, 0.0, 0.0)
        set_bone_euler(arm, "UpperArm.L", -1.22, 0.0, -0.10)
        set_bone_euler(arm, "LowerArm.L", 0.0, 0.0, -0.36)
        set_bone_euler(arm, "UpperArm.R", -1.22, 0.0, 0.10)
        set_bone_euler(arm, "LowerArm.R", 0.0, 0.0, 0.36)
    elif style == "shrug_cool":
        set_bone_euler(arm, "Torso", 0.0, 0.06, 0.03)
        set_bone_euler(arm, "Head", 0.02, -0.06, -0.07)
        set_bone_euler(arm, "UpperArm.L", -1.12, 0.0, -0.14)
        set_bone_euler(arm, "LowerArm.L", 0.0, 0.0, -0.52)
        set_bone_euler(arm, "UpperArm.R", -1.12, 0.0, 0.14)
        set_bone_euler(arm, "LowerArm.R", 0.0, 0.0, 0.52)
    elif style == "hero_wave":
        set_bone_euler(arm, "Torso", -0.04, 0.08, -0.03)
        set_bone_euler(arm, "Head", -0.05, -0.06, 0.06)
        set_bone_euler(arm, "UpperArm.L", -1.06, 0.0, -0.22)
        set_bone_euler(arm, "LowerArm.L", 0.0, 0.0, -0.64)
        set_bone_euler(arm, "UpperArm.R", -1.28, 0.0, 0.08)
        set_bone_euler(arm, "LowerArm.R", 0.0, 0.0, 0.24)
    elif style == "boss_swagger":
        set_bone_euler(arm, "Torso", -0.05, -0.12, 0.02)
        set_bone_euler(arm, "Head", -0.04, 0.11, -0.03)
        set_bone_euler(arm, "UpperArm.L", -1.32, 0.0, -0.06)
        set_bone_euler(arm, "LowerArm.L", 0.0, 0.0, -0.22)
        set_bone_euler(arm, "UpperArm.R", -1.16, 0.0, -0.10)
        set_bone_euler(arm, "LowerArm.R", 0.0, 0.0, 0.54)
    elif style == "cyber_peace":
        set_bone_euler(arm, "Torso", -0.03, -0.10, 0.04)
        set_bone_euler(arm, "Head", -0.04, 0.10, -0.06)
        set_bone_euler(arm, "UpperArm.L", -1.28, 0.0, -0.08)
        set_bone_euler(arm, "LowerArm.L", 0.0, 0.0, -0.26)
        set_bone_euler(arm, "UpperArm.R", -1.05, 0.0, 0.20)
        set_bone_euler(arm, "LowerArm.R", 0.0, 0.0, 0.64)
    elif style == "officer_hero":
        set_bone_euler(arm, "Torso", -0.05, -0.12, 0.02)
        set_bone_euler(arm, "Head", -0.03, 0.12, -0.02)
        set_bone_euler(arm, "UpperArm.L", -1.14, 0.0, 0.14)
        set_bone_euler(arm, "LowerArm.L", 0.0, 0.0, -0.58)
        set_bone_euler(arm, "UpperArm.R", -1.30, 0.0, 0.08)
        set_bone_euler(arm, "LowerArm.R", 0.0, 0.0, 0.26)


def setup_scene():
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x = CELL_W
    scene.render.resolution_y = CELL_H
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.view_settings.view_transform = 'AgX'
    try:
        scene.view_settings.look = 'AgX - Punchy'
    except Exception:
        scene.view_settings.look = 'None'
    scene.view_settings.exposure = 0.22

    # Bright coastal ambient world so shadows are rich & clean, never muddy
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.38, 0.56, 0.82, 1.0)
        bg.inputs[1].default_value = 0.72

    # Warm Pacific sunset key light (top-right-front)
    key_data = bpy.data.lights.new("KeySun", type='AREA')
    key_data.energy = 260
    key_data.color = (1.0, 0.87, 0.68)
    key_data.size = 2.6
    key_obj = bpy.data.objects.new("KeySun", key_data)
    scene.collection.objects.link(key_obj)
    key_obj.location = (2.4, -3.2, 2.9)
    key_obj.rotation_euler = (math.radians(56), 0, math.radians(36))

    # Cool azure sky fill light (front-left)
    fill_data = bpy.data.lights.new("SkyFill", type='AREA')
    fill_data.energy = 115
    fill_data.color = (0.58, 0.84, 1.0)
    fill_data.size = 3.2
    fill_obj = bpy.data.objects.new("SkyFill", fill_data)
    scene.collection.objects.link(fill_obj)
    fill_obj.location = (-2.8, -2.6, 1.8)
    fill_obj.rotation_euler = (math.radians(74), 0, math.radians(-48))

    # Dramatic golden-sunset rim light from behind-right matching boot-bg.webp sun!
    rim_data = bpy.data.lights.new("GoldRim", type='AREA')
    rim_data.energy = 320
    rim_data.color = (1.0, 0.66, 0.28)
    rim_data.size = 2.2
    rim_obj = bpy.data.objects.new("GoldRim", rim_data)
    scene.collection.objects.link(rim_obj)
    rim_obj.location = (1.8, 2.8, 2.4)
    rim_obj.rotation_euler = (math.radians(118), 0, math.radians(146))

    # Subtle cyan rim accent from behind-left for arcade pop
    rim2_data = bpy.data.lights.new("CyanRim", type='AREA')
    rim2_data.energy = 150
    rim2_data.color = (0.25, 0.90, 1.0)
    rim2_data.size = 2.0
    rim2_obj = bpy.data.objects.new("CyanRim", rim2_data)
    scene.collection.objects.link(rim2_obj)
    rim2_obj.location = (-2.0, 2.5, 1.9)
    rim2_obj.rotation_euler = (math.radians(110), 0, math.radians(-140))

    # Portrait telephoto camera (85mm) facing character front along +Y (or -Y, auto-detected)
    cam_data = bpy.data.cameras.new("CastCam")
    cam_data.lens = 75
    cam_obj = bpy.data.objects.new("CastCam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj
    return scene, cam_obj


def render_avatar(idx):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene, cam_obj = setup_scene()

    glb_path = os.path.join(MODELS_DIR, f"avatar_{idx}.glb")
    bpy.ops.import_scene.gltf(filepath=glb_path)

    # Delete stray GLTF bone-display Icosphere helper meshes
    for obj in list(bpy.data.objects):
        if obj.type == 'MESH' and (obj.name.startswith("Icosphere") or obj.parent is None):
            bpy.data.objects.remove(obj, do_unlink=True)

    arm = next((o for o in bpy.data.objects if o.type == 'ARMATURE'), None)
    root = next((o for o in bpy.data.objects if o.name == 'RootNode'), arm)
    meshes = [o for o in bpy.data.objects if o.type == 'MESH']

    yaw_deg, pose_style = AVATAR_POSES[idx]
    if arm:
        apply_pose(arm, pose_style)

    # Rotate character to face camera cleanly (in glTF -> Blender, Three.js +Z faces Blender -Y)
    if root:
        root.rotation_mode = 'XYZ'
        root.rotation_euler.z += math.radians(yaw_deg)

    bpy.context.view_layer.update()

    # Evaluate deformed mesh bounds cleanly so feet sit near bottom with consistent headroom
    depsgraph = bpy.context.evaluated_depsgraph_get()
    min_x = min_y = min_z = 1e9
    max_x = max_y = max_z = -1e9
    for m in meshes:
        ev = m.evaluated_get(depsgraph)
        me = ev.to_mesh()
        for v in me.vertices:
            w = ev.matrix_world @ v.co
            if w.x < min_x: min_x = w.x
            if w.x > max_x: max_x = w.x
            if w.y < min_y: min_y = w.y
            if w.y > max_y: max_y = w.y
            if w.z < min_z: min_z = w.z
            if w.z > max_z: max_z = w.z
        ev.to_mesh_clear()

    cx = 0.5 * (min_x + max_x)
    cy = 0.5 * (min_y + max_y)
    h = max(0.5, max_z - min_z)
    w_span = max(0.4, max_x - min_x)

    # Frame full character cleanly inside the 280x420 portrait cell (feet at bottom 6%, head room ~10%)
    target_z = min_z + h * 0.51
    aspect = CELL_W / CELL_H
    # Vertical FOV of 75mm lens on 36mm sensor (Blender fits horizontal=36mm -> sensor_height = 36/aspect? No, AUTO fits larger side!)
    cam_obj.data.sensor_fit = 'VERTICAL'
    cam_obj.data.sensor_height = 36.0
    vfov = 2.0 * math.atan(18.0 / cam_obj.data.lens)
    hfov = 2.0 * math.atan(math.tan(vfov * 0.5) * aspect)

    dist_v = (h * 1.15) / (2.0 * math.tan(vfov * 0.5))
    dist_h = (w_span * 1.18) / (2.0 * math.tan(hfov * 0.5))
    dist = max(dist_v, dist_h, 3.6)

    # Camera at -Y looking toward +Y (slight heroic low-angle tilt)
    cam_pos = mathutils.Vector((cx, cy - dist, target_z - h * 0.04))
    look_at = mathutils.Vector((cx, cy, target_z))
    cam_obj.location = cam_pos
    direction = look_at - cam_pos
    cam_obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()

    out_png = os.path.join(OUT_PNG_DIR, f"avatar_{idx:02d}.png")
    scene.render.filepath = out_png
    bpy.ops.render.render(write_still=True)
    print(f"Rendered avatar_{idx:02d}: h={h:.2f} w={w_span:.2f} dist={dist:.2f} -> {out_png}")


def main():
    os.makedirs(OUT_PNG_DIR, exist_ok=True)
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if "--test" in args:
        for idx in (0, 10):
            render_avatar(idx)
        return

    for idx in range(14):
        render_avatar(idx)

    # Stitch all 14 RGBA PNGs into a 7x2 sprite atlas using ffmpeg, then encode to crisp WebP
    inputs = []
    for idx in range(14):
        inputs.extend(["-i", os.path.join(OUT_PNG_DIR, f"avatar_{idx:02d}.png")])
    filter_parts = [f"[{i}:v]" for i in range(14)]
    filter_complex = "".join(filter_parts) + "xstack=inputs=14:layout="
    coords = []
    for idx in range(14):
        col = idx % 7
        row = idx // 7
        coords.append(f"{col * CELL_W}_{row * CELL_H}")
    filter_complex += "|".join(coords)

    subprocess.run(
        ["ffmpeg", "-y", *inputs, "-filter_complex", filter_complex, "-pix_fmt", "rgba", ATLAS_PNG],
        check=True,
    )
    subprocess.run(
        ["cwebp", "-q", "86", "-alpha_q", "92", "-m", "6", ATLAS_PNG, "-o", ATLAS_WEBP],
        check=True,
    )
    size_kb = os.path.getsize(ATLAS_WEBP) / 1024.0
    print(f"Built {ATLAS_WEBP} ({7*CELL_W}x{2*CELL_H}, {size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
