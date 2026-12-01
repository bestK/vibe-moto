"""Build three editable handheld models, their Y-up GLBs, and a Blender studio preview.

Run: blender -b --python-exit-code 1 --python scripts/create_household_weapons_blender.py
An optional `-- /output/root` stages the same outputs outside the repository.
The palm grip is at (0, 0, 0); the tip is +Z and the front is -Y in Blender
(+Y and +Z respectively in glTF/Three.js). No external textures are needed.
"""

import math
from pathlib import Path
import random
import sys

import bpy
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from create_wand_weapon_blender import hex_rgba, make_pbr_mat

TAU = math.tau
FRONT = Vector((0, -1, 0))


def mix(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def tint(rgba, factor):
    return (*[min(1, c * factor) for c in rgba[:3]], 1.0)


def material(name, color, roughness, *, metal=0.0, coat=0.0, vertex_color=False):
    mat = make_pbr_mat(name, color, metallic=metal, roughness=roughness, coat_weight=coat)
    if vertex_color:
        tree = mat.node_tree
        node = tree.nodes.new("ShaderNodeVertexColor")
        node.layer_name = "Col"
        tree.links.new(node.outputs["Color"], tree.nodes["Principled BSDF"].inputs["Base Color"])
    return mat


class Part:
    """Collect related mesh surfaces under one editable object and one material."""

    def __init__(self):
        self.verts, self.colors, self.faces, self.smooth = [], [], [], []

    def row(self, verts, colors=None):
        verts = list(verts)
        start = len(self.verts)
        self.verts.extend(verts)
        self.colors.extend(colors if colors is not None else [None] * len(verts))
        return range(start, start + len(verts))

    def face(self, indices, smooth=True):
        self.faces.append(tuple(indices))
        self.smooth.append(smooth)

    def skin(self, rows, *, wrap=True, caps=False, loop=False):
        n = len(rows[0])
        for i in range(len(rows) if loop else len(rows) - 1):
            a, b = rows[i], rows[(i + 1) % len(rows)]
            for j in range(n if wrap else n - 1):
                k = (j + 1) % n
                self.face((a[j], a[k], b[k], b[j]))
        if caps:
            self.face(reversed(rows[0]), smooth=False)
            self.face(rows[-1], smooth=False)

    def finish(self, name, mat, root):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.verts, [], self.faces)
        mesh.polygons.foreach_set("use_smooth", self.smooth)
        mesh.materials.append(mat)
        if any(c is not None for c in self.colors):
            attr = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="POINT")
            attr.data.foreach_set("color", [v for rgba in self.colors for v in rgba])
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        obj.parent = root
        return obj


def turned(part, profile, *, sides=20, wood=None):
    """Turn an elliptical profile about the grip axis; profile rows are (z, rx, ry)."""
    grain = hex_rgba(wood) if wood is not None else None
    rows = []
    for z, rx, ry in profile:
        angles = [TAU * i / sides for i in range(sides)]
        colors = (
            [tint(grain, 0.96 + 0.16 * math.sin(7 * a + 7 * z + 0.5 * math.sin(19 * z))
                  + 0.075 * math.cos(11 * a - 16 * z)) for a in angles]
            if grain is not None else None
        )
        rows.append(part.row(((rx * math.cos(a), ry * math.sin(a), z) for a in angles), colors))
    part.skin(rows, caps=True)


def tube(part, points, radius, *, sides=8, loop=False, ref=FRONT, color=None):
    """Sweep a small profile along a 3D path (bindings, feather shafts, rolled trim)."""
    points = [Vector(p) for p in points]
    rows = []
    for i, p in enumerate(points):
        prev = points[(i - 1) % len(points)] if loop or i else p
        nxt = points[(i + 1) % len(points)] if loop or i < len(points) - 1 else p
        axis = (nxt - prev).normalized()
        normal = ref if abs(axis.dot(ref)) < 0.97 else Vector((0, 0, 1))
        u = axis.cross(normal).normalized()
        v = axis.cross(u)
        r = radius(i / (len(points) - 1)) if callable(radius) else radius
        rows.append(part.row(
            (p + r * (u * math.cos(TAU * j / sides) + v * math.sin(TAU * j / sides))
             for j in range(sides)),
            [color] * sides if color is not None else None,
        ))
    part.skin(rows, caps=not loop, loop=loop)


def spiral(part, z0, z1, rx, ry, rounds, thread):
    steps = rounds * 12
    tube(part, [(rx * math.cos(TAU * i / 12), ry * math.sin(TAU * i / 12),
                 z0 + (z1 - z0) * i / steps) for i in range(steps + 1)], thread, sides=5)


def feather(vanes, shafts, root, tip, width, bend, twist, palette, variation, rng):
    start, end = Vector(root), Vector(tip)
    axis = (end - start).normalized()
    lateral = axis.cross(FRONT).normalized()
    side = lateral * math.cos(twist) + axis.cross(lateral) * math.sin(twist)
    front = side.cross(axis)
    fore, mid, apex = map(hex_rgba, palette)
    rows, spine = [], []
    n = 18
    cuts = (rng.randrange(8, 13), rng.randrange(11, 17))
    for i in range(n + 1):
        t = i / n
        fullness = math.sin(math.pi * t ** 1.12) ** 0.72
        arch = math.sin(math.pi * t)
        center = start.lerp(end, t) + bend * arch - front * (0.018 * t * t)
        spine.append(center + front * (0.13 * width * fullness + 0.0009))
        verts, colors = [], []
        for u in (-1, -0.58, 0, 0.58, 1):
            cut = cuts[int(u > 0)]
            narrow = (0.74 if i == cut else 0.88 if i >= 8 and i % 2 == 0 else 1.0) if abs(u) == 1 else 1.0
            w = width * (0.024 + 0.976 * fullness) * (1 + 0.16 * u)
            # A feather's barbs sweep away from the quill toward the tip.
            sweep = .072 * abs(u) * arch
            verts.append(center + side * (w * u * narrow) + axis * sweep
                         + front * (0.13 * width * fullness * (1 - u * u)))
            base = mix(fore, mid, min(1.0, t * 1.85)) if t < 0.54 else mix(mid, apex, (t - 0.54) / 0.46)
            barb = .87 + .16 * math.sin(2.63 * i + variation + .6 * abs(u)) * abs(u)
            band = .70 if variation > 3.2 and i in (11, 12) else 1.0
            colors.append(tint(base, (1 + .19 * u) * barb * band))
        rows.append(vanes.row(verts, colors))
    vanes.skin(rows, wrap=False)
    tube(shafts, spine[1:-1:2], lambda t: 0.0021 * (1 - t) + 0.00045, sides=5, ref=front)


def build_duster(root):
    handle = Part()
    turned(handle, [(-0.156, .018, .017), (-.150, .025, .023), (-.131, .027, .025),
                    (-.113, .022, .022), (-.075, .024, .023), (.005, .025, .024),
                    (.088, .024, .023), (.125, .022, .021), (.22, .020, .020),
                    (.31, .021, .020), (.393, .026, .023), (.44, .027, .026),
                    (.47, .020, .021)], wood=0xAC6738)
    handle.finish("Turned Bamboo Handle", material("duster_bamboo_wood", 0xAC6738, .42,
                                                  coat=.20, vertex_color=True), root)
    binding = Part()
    turned(binding, [(.365, .025, .023), (.378, .034, .031), (.404, .037, .033),
                     (.446, .040, .035), (.477, .036, .032), (.490, .028, .027)], sides=16)
    binding.finish("Russet Socket", material("duster_red_lacquer", 0x963B28, .33, coat=.26), root)
    threads = Part()
    spiral(threads, .389, .471, .0373, .034, 7, .0024)
    threads.finish("Bound Cotton Twine", material("duster_cotton", 0xDCA271, .79), root)
    bands = Part()
    for z, rx, ry in ((-.124, .026, .024), (.374, .0315, .0295), (.478, .0355, .0325)):
        turned(bands, [(z - .006, rx - .002, ry - .002), (z - .003, rx, ry),
                       (z + .003, rx, ry), (z + .006, rx - .002, ry - .002)], sides=16)
    bands.finish("Brass Collar Bands", material("duster_brass", 0xBD9056, .35, metal=.69), root)

    plumes = Part()
    quills = Part()
    colors = (
        (0x2D171B, 0x673027, 0x864329),
        (0x482019, 0x9F4727, 0xBD6B31),
        (0x22212A, 0x3A2C32, 0x6D4F46),
        (0x654831, 0xA78052, 0xDDB780),
    )
    rng = random.Random(67)
    for layer, (count, spread, crown, width) in enumerate((
        (10, .106, .997, .043), (11, .189, .865, .039), (7, .118, .718, .028),
    )):
        for i in range(count):
            a = TAU * (i + layer * .41) / count
            x, y = math.cos(a), math.sin(a)
            tip = (x * spread + rng.uniform(-.015, .015),
                   y * (.076 + layer * .017),
                   crown - .046 * abs(x) + rng.uniform(-.037, .037))
            base = (.022 * x, .018 * y, .445 + .015 * (2 - layer))
            palette = colors[3 if (i + 3 * layer) % 8 == 2 else (i + 2 * layer) % 3]
            feather(plumes, quills, base, tip, width * rng.uniform(.83, 1.14),
                    Vector((.055 * x, .031 * y, .009)), rng.uniform(-1.15, 1.15),
                    palette, rng.uniform(0, 6), rng)
    plumes.finish("Layered Feather Vanes", material("duster_feather_fleece", 0xAC6745, .78,
                                                    vertex_color=True), root)
    quills.finish("Tapered Feather Quills", material("duster_feather_quill", 0xA46743, .60), root)


def build_ladle(root):
    steel = material("ladle_brushed_steel", 0xC1CCD1, .27, metal=.93)
    bowl = Part()
    tilt = math.radians(18)
    up = Vector((0, math.sin(tilt), math.cos(tilt)))
    normal = Vector((1, 0, 0)).cross(up)
    center = Vector((0, .007, .581))
    # From the underside through the rolled lip to the bottom of the hollow bowl.
    contour = ((.035, -.137), (.18, -.134), (.35, -.126), (.51, -.114),
               (.67, -.092), (.80, -.069), (.90, -.044), (.972, -.019),
               (1.005, -.005), (1.023, .007), (1.016, .019), (.993, .023),
               (.969, .017), (.955, .004), (.920, -.020), (.850, -.042),
               (.750, -.064), (.619, -.086), (.467, -.105), (.302, -.117),
               (.151, -.121), (.035, -.122))
    rows = []
    for r, d in contour:
        rows.append(bowl.row(
            center + normal * d + Vector((.177 * r * math.cos(a), 0, 0)) + up * (.206 * r * math.sin(a))
            for a in (TAU * i / 48 for i in range(48))
        ))
    bowl.skin(rows, caps=True)
    bowl.finish("Deep Spun Bowl and Rolled Lip", steel, root)

    shank = Part()
    # Seat the stem against the back of the bowl without protruding into the cup.
    shape = ((.091, 0, .017, .006), (.142, .003, .021, .009), (.173, .008, .018, .008),
             (.237, .015, .016, .007), (.295, .017, .016, .007), (.335, .002, .020, .008),
             (.367, -.026, .025, .009), (.383, -.033, .028, .008),
             (.395, .002, .031, .007), (.411, .036, .027, .006), (.425, .058, .014, .004))
    shank.skin([shank.row((rx * math.cos(a), y + ry * math.sin(a), z)
                          for a in (TAU * k / 16 for k in range(16)))
                for z, y, rx, ry in shape], caps=True)
    tube(shank, [(.016 * math.cos(a), .003, -.151 + .027 * math.sin(a))
                 for a in (TAU * i / 22 for i in range(22))], .0038, loop=True, ref=FRONT)
    for z in (-.076, .069):
        tube(shank, [(0, -.019, z), (0, -.025, z), (0, -.0265, z)], .0070, sides=12, ref=Vector((1, 0, 0)))
    turned(shank, [(.100, .023, .019), (.107, .027, .023), (.129, .027, .023),
                   (.135, .023, .018)], sides=20)
    shank.finish("Bent Shank, Rivets and Hanging Eye", steel, root)

    handle = Part()
    turned(handle, [(-.148, .012, .012), (-.138, .022, .018), (-.117, .027, .021),
                    (-.091, .029, .023), (-.047, .031, .024), (.009, .031, .026),
                    (.063, .028, .025), (.093, .025, .022), (.117, .021, .019)],
           sides=24, wood=0x39756E)
    handle.finish("Jade Lacquer Wood Grip", material("ladle_jade_lacquer_wood", 0x39756E, .36,
                                                    coat=.23, vertex_color=True), root)


# Half-outline of the broad, flattened palm frond, from the crown to the throat.
PALM_OUTLINE = ((.000, .747), (.101, .750), (.200, .711), (.277, .654), (.315, .570),
                (.310, .468), (.259, .370), (.156, .284), (.035, .204))
PALM_PLEATS = 22


def palm(u, t):
    s = abs(u) * (len(PALM_OUTLINE) - 1)
    i = min(int(s), len(PALM_OUTLINE) - 2)
    a, b = (Vector(p) for p in PALM_OUTLINE[i:i + 2])
    prev = Vector(PALM_OUTLINE[i - 1]) if i else Vector((-b.x, b.y))
    nxt = Vector(PALM_OUTLINE[i + 2]) if i + 2 < len(PALM_OUTLINE) else 2 * b - a
    q = s - i
    # Smooth the stitched outline without rounding off its narrow throat.
    x, z = a.lerp(b, q * q * (3 - 2 * q)) + .5 * q * (1 - q) * ((1 - q) * (b - prev) - q * (nxt - a))
    x = math.copysign(x, u) + .013 * (z - .204)
    x = u * .009 * (1 - t) + x * t
    z = .170 + (z - .170) * t
    z += .0032 * math.cos(math.pi * (u + 1) * PALM_PLEATS) * t ** 4
    wave = math.cos(math.pi * (u + 1) * PALM_PLEATS)
    y = -.047 * math.sin(2.25 * t) * (1 - .67 * u * u) + .019 * u * u * t + .007 * u * t
    y -= .0056 * wave * math.sin(2.44 * t)
    return Vector((x, y, z))


def build_fan(root):
    blade = Part()
    light, shade = hex_rgba(0xD6AF63), hex_rgba(0x88713F)
    columns = PALM_PLEATS * 4
    rows = []
    for k in range(15):
        t = k / 14
        points, colors = [], []
        for i in range(columns + 1):
            u = 2 * i / columns - 1
            points.append(palm(u, t))
            pleat = .5 + .5 * math.cos(TAU * PALM_PLEATS * i / columns)
            fiber = .65 + .18 * pleat + .11 * math.sin(i * .71 + t * 2.0)
            age = (.72 + .28 * t) * (.95 + .05 * math.sin(k * 3.0 + i * .024))
            colors.append(tint(mix(shade, light, fiber), age))
        rows.append(blade.row(points, colors))
    blade.skin(rows, wrap=False)
    leaf = material("fan_folded_palm_leaf", 0xC6A45F, .78, vertex_color=True)
    leaf.use_backface_culling = False  # A thin two-sided leaf, not a thick wooden disk.
    blade.finish("Radiating Palm Leaf Pleats", leaf, root)

    handle = Part()
    turned(handle, [(-.139, .011, .011), (-.130, .021, .016), (-.102, .023, .017),
                    (-.044, .024, .017), (.035, .023, .017), (.091, .021, .016),
                    (.134, .023, .017), (.182, .022, .017), (.207, .018, .013)], wood=0xA37642)
    for side in (-1, 1):
        for u in (0, -.24, .24):
            tube(handle, [palm(u, .055 + .083 * i) + Vector((0, side * .0028, 0)) for i in range(11)],
                 lambda t: .0026 * (1 - t) + .00075, sides=5, color=hex_rgba(0xAB854C))
    handle.finish("Bamboo Grip and Leaf Veins", material("fan_bamboo_wood", 0xA37642, .51,
                                                        vertex_color=True), root)

    edge = ([palm(2 * i / columns - 1, 1) for i in range(columns + 1)]
            + [palm(1, i / 5) for i in range(4, -1, -1)] + [palm(-1, i / 5) for i in range(5)])
    rim = Part()
    tube(rim, edge, .0083, sides=8, loop=True)
    turned(rim, [(.128, .022, .016), (.134, .026, .021), (.183, .027, .023),
                 (.201, .023, .018)], sides=16)
    rim.finish("Vermilion Cloth Binding", material("fan_vermilion_cloth", 0x993F31, .80), root)

    stitches = Part()
    spiral(stitches, .136, .192, .0263, .022, 6, .0017)
    carry = 0.0
    for a, b in zip(edge, edge[1:] + edge[:1]):
        delta = b - a
        length = delta.length
        tangent = delta.normalized()
        across = tangent.cross(FRONT).normalized()
        while carry < length:
            p = a + carry * tangent
            r = .0087
            tube(stitches, [p + r * (math.cos(angle) * FRONT + math.sin(angle) * across)
                            + (i - 2) * .0011 * tangent
                            for i, angle in enumerate((-1.8, -.9, 0, .9, 1.8))],
                 .00105, sides=4, ref=tangent)
            carry += .024
        carry -= length
    stitches.finish("Hand-Sewn Edge and Stem Lashing", material("fan_natural_thread", 0xD8BB85, .82), root)


def write_model(output, stem, name, build):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    root = bpy.data.objects.new(name, None)
    root.empty_display_size = .045
    bpy.context.collection.objects.link(root)
    build(root)
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                space = area.spaces.active
                space.overlay.show_overlays = False
                space.shading.color_type = "MATERIAL"
                view = space.region_3d
                view.view_location = (0, 0, .37)
                view.view_distance = 1.65
                view.view_rotation = Vector((-.36, 3, -.25)).to_track_quat("-Z", "Y")
                view.view_perspective = "ORTHO"
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(output / "art" / "weapons" / f"{stem}.blend"), compress=True)
    glb = output / "public" / "models" / f"weapon_{stem}.glb"
    bpy.ops.export_scene.gltf(filepath=str(glb), export_format="GLB", export_yup=True,
                              export_texcoords=False, export_animations=False, export_skins=False)
    return glb


def render_preview(models, path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    for (glb, name), x, z, rotation in zip(
        models, (-.66, -.04, .66), (-.038, .114, .058), ((2, -7, -12), (-8, -5, 36), (3, 7, -16))
    ):
        # Render the actual round-tripped game assets, not substitute geometry.
        bpy.ops.import_scene.gltf(filepath=str(glb))
        model = bpy.data.objects[name]
        model.location = (x, 0, z)
        model.rotation_mode = "XYZ"
        model.rotation_euler = tuple(map(math.radians, rotation))

    bpy.ops.mesh.primitive_plane_add(size=200, location=(0, 0, -.24))
    bpy.context.object.data.materials.append(material("studio_slate", 0x526373, .86))
    scene.world = bpy.data.worlds.new("Studio Ambient")
    bg = scene.world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (.49, .57, .68, 1)
    bg.inputs["Strength"].default_value = .42

    aim = Vector((0, 0, .42))
    camera = bpy.data.cameras.new("Studio Camera")
    camera.type = "ORTHO"
    camera.ortho_scale = 2.33
    cam = bpy.data.objects.new("Studio Camera", camera)
    bpy.context.collection.objects.link(cam)
    cam.location = (0, -4, .93)
    cam.rotation_euler = (aim - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam

    for name, pos, power, size, color in (
        ("Warm Key", (-1.8, -2.1, 2.65), 230, 2.10, (1, .90, .77)),
        ("Cool Fill", (1.75, -1.7, 1.40), 118, 1.8, (.79, .89, 1)),
        ("Warm Rim", (.46, 1.55, 2.0), 240, 1.45, (1, .91, .73)),
        ("Steel Catchlight", (-.22, -1.6, .52), 28, .65, (1, .97, .91)),
    ):
        data = bpy.data.lights.new(name, "AREA")
        data.energy, data.size, data.color = power, size, color
        light = bpy.data.objects.new(name, data)
        bpy.context.collection.objects.link(light)
        light.location = pos
        light.rotation_euler = (aim - light.location).to_track_quat("-Z", "Y").to_euler()

    scene.render.engine = "CYCLES"
    scene.cycles.samples = 40
    scene.cycles.use_denoising = True
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = -.18
    scene.render.resolution_x, scene.render.resolution_y = 1440, 1000
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


def main():
    output = Path(sys.argv[sys.argv.index("--") + 1]).resolve() if "--" in sys.argv else Path(__file__).resolve().parents[1]
    (output / "art" / "weapons").mkdir(parents=True, exist_ok=True)
    (output / "public" / "models").mkdir(parents=True, exist_ok=True)
    models = []
    for stem, name, build in (
        ("feather_duster", "Weapon_FeatherDuster", build_duster),
        ("soup_ladle", "Weapon_SoupLadle", build_ladle),
        ("palm_fan", "Weapon_PalmFan", build_fan),
    ):
        models.append((write_model(output, stem, name, build), name))
    render_preview(models, output / "art" / "weapons" / "household_weapons_preview.png")


if __name__ == "__main__":
    main()
