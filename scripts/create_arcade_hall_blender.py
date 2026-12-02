"""Build the editable Victoria Grand Hall, its game GLB, and a Blender preview.

Run: blender -b --factory-startup --python-exit-code 1 --python scripts/create_arcade_hall_blender.py
Append `-- /output/root` to stage the files elsewhere. Hall_* empties in the
source scene are the game camera bounds, spawn, and face of each interaction.
"""

import math
from pathlib import Path
import sys

import bpy
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from create_arcade_city_blender import (
    arc, block, chinese_font, collection, export_model, horizontal_loft, lettering,
    link, material, panel, plate, point, rail, tiers, tube,
)

PI = math.pi
TAU = math.tau
ROOM_X = (10.58, 8.25, 5.92)
WINGS = (
    (-1, 'snow', 'SNOWBALL', ('FROST VILLAGE', 'FROZEN LAKE', 'AURORA RUSH')),
    (1, 'cs', 'CS 1.6', ('de_dust2', 'cs_italy', 'fy_iceworld')),
)


def palette():
    return {key: material(*args) for key, args in (
        ('ivory', ('Honey ivory limestone', 0xe8d7b7, .62)),
        ('sand', ('Sandstone wall panels', 0xa88a69, .70)),
        ('brass', ('Brushed honey brass', 0xb7894e, .36, .42)),
        ('gilt', ('Bright gold details', 0xedc380, .35, .26)),
        ('night', ('Night blue lacquer', 0x182839, .46, .13)),
        ('blue', ('Petrol blue enamel', 0x264458, .40, .15)),
        ('roof', ('Smoked walnut soffit', 0x3c2627, .72)),
        ('rug', ('Oxblood woven runner', 0x6a293a, .93)),
        ('seat', ('Claret leather', 0x471e2f, .47)),
        ('base', ('Deep basalt', 0x292624, .72)),
        ('stone_a', ('Honed greige terrazzo', 0x928783, .61)),
        ('stone_b', ('Honed dark terrazzo', 0x736a68, .67)),
        ('light', ('Frosted amber tubes', 0xffe7c1, .37, 0, 0xffb96e, 2.6)),
        ('type', ('Opal marquee type', 0xffe5bd, .53, 0, 0xffd39a, .66)),
        ('ice', ('Snowball cyan tubes', 0xa7f5fe, .37, 0, 0x48d9fc, 2.4)),
        ('iceglass', ('Frosted cyan enamel', 0x305f74, .33, .20, 0x2d879e, .37)),
        ('amber', ('CS copper tubes', 0xffc18b, .37, 0, 0xff853f, 2.35)),
        ('amberglass', ('Smoked copper enamel', 0x6e3b29, .32, .23, 0xb0602b, .28)),
    )}


def disk(name, mat, x, d, r, bottom, top):
    horizontal_loft(name, mat, [[(px, pd, h) for px, pd in arc(x, d, r, r, 0, TAU, 48)[:-1]]
                                for h in (bottom, top)])


def oval_ring(name, mat, rx, rd, d, y, gauge):
    tube(name, mat, [(x, z, y) for x, z in arc(0, d, rx, rd, 0, TAU, 48)[:-1]], gauge, True)


def floor(m):
    block('Foundation floor', m['base'], 0, 0, -.25, 26.25, 12.82, .243)
    for side in (-1, 1):
        for i in range(5):
            for j in range(5):
                block('Terrazzo square', m['stone_a' if (i + j) % 3 else 'stone_b'], side * (3.11 + 2.16*i),
                      (j-2)*2.51, -.009, 2.133, 2.483, .016)
    block('Central smoked brass runner border', m['brass'], 0, .04, -.015, 4.03, 12.65, .033)
    block('Oxblood aisle', m['rug'], 0, .04, .006, 3.82, 12.54, .022)
    for s in (-1, 1):
        for x in (1.76, 1.90):
            tube('Fine runner piping', m['gilt'], [(s*x, -5.91, .030), (s*x, 6.08, .030)], .014)
        tube('Wing inlaid route', m['brass'], [(s*2.10, -1.18, .018), (s*5.14, -1.18, .018),
             (s*6.08, -2.41, .018), (s*11.20, -2.41, .018)], .026)
        mat = m['ice' if s < 0 else 'amber']
        for i in range(3):
            block('Wayfinding strip', mat, s*(5.92 + i*2.33), -3.04, .010, 1.28, .076, .019, .024)
    disk('Medallion blue bed', m['night'], 0, .08, 1.64, .027, .041)
    for r, gauge in ((1.63, .031), (1.50, .015), (1.31, .009)):
        oval_ring('Medallion brass keyline', m['gilt'], r, r, .08, .048, gauge)
    for shift in (0, .17, .34):
        tube('Medallion V', m['gilt'], [(-.87+shift, .67, .057), (shift*.55, -.77, .057),
                                      (.9-shift, .67, .057)], .021)


def frieze(m):
    block('Solid rear wall', m['sand'], 0, -6.29, -.02, 26.2, .41, 6.58)
    block('Black stone skirting', m['base'], 0, -6.03, .01, 26, .20, .35)
    block('Continuous rear brass entablature', m['brass'], 0, -6.03, 5.37, 25.99, .31, .20)
    block('Rear indirect light slot', m['light'], 0, -5.86, 5.59, 25.6, .048, .062)
    for x in (-4.62, 4.62):
        tiers('Tall limestone pilaster', m['ivory'], x, -5.78, [(.01, .72, .72, .11), (.37, .72, .72, .11),
                                                               (.52, .50, .46, .095), (5.26, .50, .46, .095),
                                                               (5.41, .69, .56, .11)])
        for offset in (-.126, 0, .126):
            tube('Pilaster brass reed', m['brass'], [(x+offset, -5.54, .62), (x+offset, -5.54, 5.16)], .021)
    for side in (-1, 1):
        sx = side*12.83
        block('Side walnut panel wall', m['roof'], sx, .06, 0, .36, 12.47, 6.4)
        for h, mat, w in ((.15, m['base'], .39), (1.26, m['brass'], .37), (3.61, m['brass'], .37),
                          (5.39, m['ivory'], .41), (5.64, m['light'], .39)):
            block('Side horizontal trim', mat, sx-side*.102, .12, h, w, 12.29, .115)
        for d in (-4.23, -1.44, 1.34, 4.14):
            block('Recessed tall cobalt panel', m['blue'], sx-side*.19, d, 1.41, .21, 2.38, 2.04, .08)
            block('Corner side fluting', m['ivory'], sx-side*.16, d+1.29, .35, .32, .23, 5.07)
            for dx in (-.45, -.15, .15, .45):
                tube('Sconce frame', m['brass'], [(sx-side*.40, d+dx, 3.69), (sx-side*.40, d+dx, 4.73)], .04)
            block('Banded sconce', m['light'], sx-side*.39, d, 3.83, .17, .59, .75, .065)
            block('Sconce cap', m['brass'], sx-side*.39, d, 4.56, .23, .74, .16, .10)
        for d in (-1.37, 2.63):
            tiers('Banquette carved plinth', m['night'], side*11.96, d, [(.02, 1.20, 2.80, .22), (.22, 1.20, 2.80, .22),
                                                                      (.42, 1.14, 2.63, .21)])
            block('Leather banquette seat', m['seat'], side*11.93, d, .38, 1.24, 2.65, .20, .24)
            block('Tufted back rest', m['seat'], side*12.44, d, .50, .34, 2.57, .69, .15)
            for j in range(-4, 5):
                tube('Banquette stitching', m['brass'], [(side*12.263, d+j*.255, .68),
                                                         (side*12.263, d+j*.255, 1.04)], .013)


def reception(m):
    plate('Walnut centre proscenium', m['roof'], 0, 2.71, 8.27, 5.13, -5.97, .32, .15)
    plate('Cut stone backdrop', m['ivory'], 0, 2.80, 7.71, 4.78, -5.77, .26, .24)
    plate('Midnight sign panel', m['night'], 0, 2.78, 6.27, 4.34, -5.58, .32, .18)
    line = arc(0, 3.22, 2.76, 1.55, 0, PI, 34)
    panel('Carved copper sunburst', m['seat'], line, -5.50)
    tube('Sunburst gilt rim', m['gilt'], [(x, -5.455, y) for x, y in line], .050, True)
    for i in range(1, 18):
        a = i * PI / 18
        ex, ey = 2.57 * math.cos(a), 1.37 * math.sin(a)
        tube('Raked sunburst reed', m['light' if i % 4 == 1 else 'brass'], [(ex*.16, -5.406, 3.23+ey*.20),
                                                                             (ex, -5.406, 3.23+ey)], .024)
    panel('Keystone', m['gilt'], [(0, 3.09), (.35, 3.35), (0, 3.70), (-.35, 3.35)], -5.37, .078)
    lettering('VICTORIA', m['type'], 0, -5.393, 2.80, 5.8, .61, spacing=1.11, depth=.013)
    font = chinese_font()
    lettering('中央大厅' if font else 'GRAND HALL', m['type'], 0, -5.39, 2.19, 4.2, .27, spacing=1.51, font=font)
    for x in (-3.56, 3.56):
        plate('Tower wall sconce back', m['brass'], x, 3.41, .46, 1.12, -5.55, .17, .09)
        plate('Tower wall sconce', m['light'], x, 3.41, .25, .82, -5.47, .108)

    # Slightly curved front, stepped brass toe kick, and a low counter that doesn't block the skyline.
    tiers('Curved concierge desk', m['night'], 0, -4.48, [(.01, 4.47, 2.0, .62), (.20, 4.47, 2.0, .62),
                                                         (.28, 4.74, 2.16, .70), (1.12, 4.74, 2.16, .70)])
    tiers('Reception brass cap and burgundy top', m['brass'], 0, -4.48, [(1.10, 4.76, 2.18, .71), (1.22, 4.98, 2.23, .73)])
    block('Concierge oxidized red top', m['seat'], 0, -4.48, 1.207, 4.76, 2.04, .039, .66)
    rail('Reception brass toe line', m['brass'], 0, -4.48, .235, 4.74, 2.17, .70, .038)
    rail('Under-counter opal light', m['light'], 0, -4.48, 1.04, 4.77, 2.18, .70, .027)
    for j in range(-9, 10):
        x = j*.183
        tube('Fluted reception face', m['brass'], [(x, -3.384, .35), (x, -3.384, .98)], .021)
    plate('Concierge plaque', m['night'], 0, .69, 2.15, .35, -3.34, .10, .075)
    lettering('RECEPTION', m['type'], 0, -3.312, .699, 1.84, .22, spacing=1.14)
    for x in (-1.82, 1.82):
        block('Desk lamp brass base', m['gilt'], x, -4.50, 1.236, .52, .35, .08, .10)
        block('Desk lamp stem', m['brass'], x, -4.50, 1.30, .065, .065, .39)
        tiers('Frosted desk lamp', m['light'], x, -4.50, [(1.54, .71, .43, .16), (1.77, .41, .31, .13),
                                                        (1.80, .37, .29, .12)])


def wing(m, side, prefix, title, rooms):
    # Number rooms from left to right across each wing.
    xs = tuple(-x for x in ROOM_X) if side < 0 else ROOM_X[::-1]
    glass, accent = (m['iceglass'], m['ice']) if side < 0 else (m['amberglass'], m['amber'])
    x0 = side*8.25
    plate('Banded wing lintel', m['night'], x0, 4.45, 7.02, 1.16, -5.79, .21, .22)
    plate('Wing livery ribbon', accent, x0, 3.95, 6.79, .075, -5.70, .03)
    lettering(title, m['type'], x0, -5.69, 4.50, 5.8, .54, spacing=1.19)
    for i, (x, name) in enumerate(zip(xs, rooms), 1):
        # Real door (slabs set back behind the bronze jamb and lit chamfer).
        plate('Shallow bronze door frame', m['brass'], x, 1.85, 2.17, 3.63, -5.66, .24, .18)
        plate('Shadow rebate', m['night'], x, 1.81, 1.99, 3.43, -5.62, .20, .18)
        plate('Colored enamel room door', glass, x, 1.79, 1.86, 3.31, -5.581, .175, .105)
        panel('Glazing diagonal', m['blue'] if side < 0 else m['seat'], [(x-.89, 1.70), (x+.89, 2.40),
              (x+.89, 2.69), (x-.89, 1.98)], -5.57, .016)
        tube('Door chamfer light', accent, [(x-.89, -5.563, .22), (x-.89, -5.563, 3.14),
             (x-.69, -5.563, 3.36), (x+.69, -5.563, 3.36), (x+.89, -5.563, 3.14),
             (x+.89, -5.563, .22)], .042)
        block('Door meeting mullion', m['night'], x, -5.546, .17, .032, .042, 3.20)
        for s in (-1, 1):
            block('Brass pull', m['gilt'], x+s*.12, -5.507, .78, .061, .105, .46, .027)
        plate('Number inset', m['night'], x, 2.43, 1.03, .74, -5.52, .13)
        lettering(f'0{i}', m['type'], x, -5.490, 2.43, .78, .45)
        plate('Room map inset', m['night'], x, 1.69, 1.69, .34, -5.52, .105)
        lettering(name, m['type'], x, -5.490, 1.69, 1.45, .17, spacing=1.06)
        block('Room sill', m['ivory'], x, -5.71, .010, 2.11, .63, .052, .096)


def ceiling(m):
    block('Coffered ceiling deck', m['night'], 0, .05, 6.40, 26.16, 12.55, .30)
    for x in (-8.27, 0, 8.27):
        tiers('Stepped ceiling coffer', m['roof'], x, .04, [(5.98, 7.62, 10.88, .64), (6.15, 7.93, 11.17, .72),
                                                          (6.37, 7.99, 11.22, .72)])
        for height, mat_, width, span in ((6.001, m['brass'], 7.29, 10.53), (5.971, m['light'], 6.80, 10.00)):
            rail('Coffer line', mat_, x, .04, height, width, span, .63, .032)
        for d in (-4.34, -2.17, 0, 2.17, 4.34):
            if x == 0 and abs(d) < 2.2:
                continue
            for shift in (-2.27, 2.27):
                block('Recessed downlight', m['light'], x+shift, d, 5.87, .60, .32, .105, .12)
    for x in (-4.32, 4.32):
        block('Long dividing ceiling rib', m['ivory'], x, .11, 5.80, .36, 12.46, .55, .13)
        block('Ceiling rib brass inset', m['brass'], x, .11, 5.75, .13, 12.4, .12, .04)

    for rx, rd, h in ((2.62, 1.60, 5.49), (2.38, 1.44, 5.20), (1.83, 1.10, 4.94), (.98, .66, 4.62)):
        oval_ring('Chandelier gilded chassis', m['brass'], rx, rd, -.33, h, .085)
        oval_ring('Chandelier folded opal', m['light'], rx, rd, -.33, h-.09, .050)
    for i in range(12):
        a = i*TAU/12
        c, s = math.cos(a), math.sin(a)
        tube('Chandelier support', m['gilt'], [(2.10*c, -.33+1.34*s, 6.15), (2.62*c, -.33+1.60*s, 5.49),
                                               (1.83*c, -.33+1.10*s, 4.94), (.98*c, -.33+.66*s, 4.62)], .027)
        bx, bd = 2.38*c, -.33+1.44*s
        h = .31 + (i % 3)*.085
        horizontal_loft('Faceted pendant', m['light'], [[(x, d, y) for x, d in arc(bx, bd, r, r, 0, TAU, 6)[:-1]]
                       for y, r in ((5.11-h, .024), (5.16-h, .071), (5.22, .043))])


def entry(m):
    block('Entrance envelope', m['roof'], 0, 6.24, 0, 26.03, .36, 6.42)
    for x in (-8.83, -4.34, 4.34, 8.83):
        block('Vestibule wall bay', m['blue'], x, 6.07, .51, 3.34, .23, 4.92, .19)
        block('Fine floor-to-ceiling lintel', m['brass'], x, 5.96, 1.21, 3.13, .07, .12)
    block('Arched vestibule casing', m['brass'], 0, 6.01, .015, 5.17, .59, 4.64, .20)
    block('Deep glass vestibule', m['night'], 0, 5.913, .10, 4.89, .48, 4.02, .17)
    for i in (-1, 0, 1):
        x = i*1.51
        block('Frosted exit pane', m['iceglass'], x, 5.778, .25, 1.38, .32, 3.65, .105)
        block('Glazed exit break', m['brass'], x, 5.595, 2.98, 1.30, .061, .08)
    for s in (-1, 1):
        block('Vestibule door pull', m['gilt'], s*.17, 5.57, .92, .078, .17, .72, .038)
    block('Return sign', m['night'], 0, 5.595, 4.07, 2.78, .12, .45, .12)
    lettering('EXIT', m['type'], 0, 5.513, 4.31, 2.1, .28, turn=PI, spacing=1.42)


def layout_markers():
    coll = collection('08 — Game anchors and walkable area')

    def mark(name, x, d, y=0):
        obj = link('Hall_' + name, None)
        obj.location = point(x, d, y)
        obj.empty_display_size = .30

    # The walk box ends in front of the desk and banquettes. The six doors
    # have anchors on the visible faces; runtime approach cues stay inside it.
    mark('Spawn', 0, 4.96)
    mark('Walk_Min', -11.02, -3.19)
    mark('Walk_Max', 11.02, 5.07)
    mark('Reception', 0, -3.36, .95)
    mark('Exit', 0, 5.54, 1.72)
    for side, prefix, _, _ in WINGS:
        xs = tuple(-x for x in ROOM_X) if side < 0 else ROOM_X[::-1]
        for i, x in enumerate(xs, 1):
            mark(f'{prefix}_{i}', x, -5.56, 1.80)
    return list(coll.objects)


def preview():
    collection('90 — Render lights and cameras (not exported)')
    scene = bpy.context.scene
    scene.world = bpy.data.worlds.new('Dark studio')
    sky = scene.world.node_tree.nodes['Background']
    sky.inputs['Color'].default_value = (.20, .23, .31, 1)
    sky.inputs['Strength'].default_value = .31
    camera = link('Grand entry view', bpy.data.cameras.new('Grand entry view'))
    camera.location = point(0, 7.72, 2.30)
    target = Vector(point(0, -4.60, 2.96))
    camera.rotation_euler = (target - camera.location).to_track_quat('-Z', 'Y').to_euler()
    camera.data.lens = 18.2
    scene.camera = camera
    for name, pos, target, watts, size, color in (
        ('Doorway fill', (0, 4.65, 3.78), (0, -4.0, 1.8), 2500, 8.0, (1., .91, .79)),
        ('Ceiling pool', (0, 1.12, 5.23), (0, -2.8, .23), 1650, 4.8, (1., .83, .65)),
        ('Snowball wash', (-8.15, -.15, 4.70), (-8.25, -5.49, 1.85), 640, 3.7, (.59, .84, 1.)),
        ('Copper wash', (8.22, -.15, 4.70), (8.25, -5.49, 1.85), 655, 3.7, (1., .71, .49)),
    ):
        obj = link(name, bpy.data.lights.new(name, 'AREA'))
        obj.location = point(*pos)
        obj.rotation_euler = (Vector(point(*target)) - obj.location).to_track_quat('-Z', 'Y').to_euler()
        obj.data.energy, obj.data.size, obj.data.color = watts, size, color
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 36
    scene.cycles.use_denoising = True
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'
    scene.render.resolution_x, scene.render.resolution_y = 1500, 945
    scene.render.image_settings.file_format = 'JPEG'
    scene.render.image_settings.quality = 92
    scene.render.filepath = '//arcade_hall_preview.jpg'
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == 'VIEW_3D':
                space = area.spaces.active
                space.shading.color_type = 'MATERIAL'
                space.overlay.show_overlays = False
                view = space.region_3d
                view.view_location = point(0, -3, 2.62)
                view.view_rotation = camera.rotation_euler.to_quaternion()
                view.view_distance = 8.0
                view.view_perspective = 'PERSP'


def main():
    root = Path(sys.argv[sys.argv.index('--') + 1]).resolve() if '--' in sys.argv else Path(__file__).resolve().parents[1]
    art, models = root / 'art' / 'arcade-city', root / 'public' / 'models'
    art.mkdir(parents=True, exist_ok=True)
    models.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = 'METRIC'
    mats = palette()
    parts = []
    for name, build in (
        ('01 — Terrazzo and runner', floor), ('02 — Walnut friezes and booths', frieze),
        ('03 — Concierge and sunburst', reception), ('04 — Snowball wing', lambda m: wing(m, *WINGS[0])),
        ('05 — CS 1.6 wing', lambda m: wing(m, *WINGS[1])), ('06 — Coffers and chandelier', ceiling),
        ('07 — Road exit vestibule', entry),
    ):
        coll = collection(name)
        build(mats)
        parts.extend(coll.objects)
    markers = layout_markers()
    preview()
    bpy.context.view_layer.active_layer_collection = bpy.context.view_layer.layer_collection.children['03 — Concierge and sunburst']
    bpy.ops.object.select_all(action='DESELECT')
    # The preview camera is behind the vestibule. Hide it only for the studio
    # render; the viewport and glTF (selected-object export) retain the real wall.
    bpy.data.collections['07 — Road exit vestibule'].hide_render = True
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(art / 'arcade_hall.blend'), compress=True)
    bpy.ops.render.render(write_still=True)
    export_model(parts, models / 'arcade_hall.glb', markers)


if __name__ == '__main__':
    main()
