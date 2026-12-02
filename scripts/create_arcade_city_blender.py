"""Author Victoria Arcade, export a Y-up game GLB, and render a studio preview.

Run: blender -b --factory-startup --python-exit-code 1 --python scripts/create_arcade_city_blender.py
Optional: append `-- /output/root` to stage the same outputs elsewhere.
"""

from collections import defaultdict
import math
import os
from pathlib import Path
import sys

import bpy
from mathutils import Vector


# Width and height in metres; the GLB empty carries the dimensions to the game.
LED_WIDTH, LED_HEIGHT = 8.36, .326
LED_LEVEL, LED_FRONT = 4.387, 8.072


def rgba(value):
    channels = [(value >> shift & 255) / 255 for shift in (16, 8, 0)]
    return (*(c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in channels), 1.)


def material(name, color, roughness, metal=0, emission=None, strength=0):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = rgba(color)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = mat.diffuse_color
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metal
    if emission is not None:
        bsdf.inputs['Emission Color'].default_value = rgba(emission)
        bsdf.inputs['Emission Strength'].default_value = strength
    return mat


def collection(name):
    scene = bpy.context.scene
    coll = bpy.data.collections.new(name)
    scene.collection.children.link(coll)
    bpy.context.view_layer.active_layer_collection = bpy.context.view_layer.layer_collection.children[name]
    return coll


def link(name, data, mat=None):
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    if mat is not None:
        data.materials.append(mat)
    return obj


def select_only(objects):
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = objects[0]
    for obj in objects:
        obj.select_set(True)


# Design coordinates are (x, depth toward the highway, height). Blender's -Y
# front exports as +Z in Three.js; the pivot is at the center of the building.
def point(x, depth, height):
    return x, -depth, height


def mesh(name, mat, vertices, faces):
    coords = [point(*v) for v in vertices]
    pivot = tuple((min(axis) + max(axis)) / 2 for axis in zip(*coords))
    data = bpy.data.meshes.new(name)
    data.from_pydata([tuple(v - p for v, p in zip(co, pivot)) for co in coords], [], faces)
    data.update()
    obj = link(name, data, mat)
    obj.location = pivot
    return obj


def arc(x, y, rx, ry, start, end, steps):
    return [(x + rx * math.cos(a), y + ry * math.sin(a))
            for i in range(steps + 1) for a in [start + (end - start) * i / steps]]


def rounded_rect(x, d, w, span, radius):
    if radius == 0:
        return [(x - w/2, d - span/2), (x + w/2, d - span/2),
                (x + w/2, d + span/2), (x - w/2, d + span/2)]
    corners = ((1, 1), (-1, 1), (-1, -1), (1, -1))
    return [p for i, (sx, sd) in enumerate(corners)
            for p in arc(x + sx * (w/2 - radius), d + sd * (span/2 - radius),
                         radius, radius, i * math.pi/2, (i + 1) * math.pi/2, 4)]


def horizontal_loft(name, mat, rings):
    n = len(rings[0])
    last = (len(rings) - 1) * n
    faces = [tuple(range(n)), tuple(reversed(range(last, last + n)))]
    for r in range(0, last, n):
        for i in range(n):
            j = (i + 1) % n
            faces.append((r + j, r + i, r + i + n, r + j + n))
    return mesh(name, mat, [p for ring in rings for p in ring], faces)


def tiers(name, mat, x, d, rows):
    return horizontal_loft(name, mat, [[(px, pd, h) for px, pd in rounded_rect(x, d, w, span, rad)]
                                      for h, w, span, rad in rows])


def block(name, mat, x, d, bottom, w, span, height, radius=0):
    return tiers(name, mat, x, d, [(bottom, w, span, radius), (bottom + height, w, span, radius)])


def panel(name, mat, outline, front, thickness=.08):
    n = len(outline)
    vertices = [(x, d, h) for d in (front - thickness, front) for x, h in outline]
    faces = [tuple(reversed(range(n))), tuple(range(n, 2*n))]
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, j, j+n, i+n))
    return mesh(name, mat, vertices, faces)


def plate(name, mat, x, y, w, h, front, radius=.10, thickness=.08):
    return panel(name, mat, rounded_rect(x, y, w, h, radius), front, thickness)


def tube(name, mat, pts, radius, loop=False):
    data = bpy.data.curves.new(name, 'CURVE')
    data.dimensions = '3D'
    data.bevel_depth = radius
    data.bevel_resolution = 1
    data.use_fill_caps = not loop
    spline = data.splines.new('POLY')
    spline.points.add(len(pts) - 1)
    spline.points.foreach_set('co', [c for p in pts for c in (*point(*p), 1)])
    spline.use_cyclic_u = loop
    return link(name, data, mat)


def rail(name, mat, x, d, y, w, span, radius, gauge=.025):
    tube(name, mat, [(px, pd, y) for px, pd in rounded_rect(x, d, w, span, radius)], gauge, True)


def lettering(text, mat, x, d, y, width, height, *, spacing=1., turn=0., font=None, depth=0.):
    data = bpy.data.curves.new(text, 'FONT')
    data.body, data.space_character = text, spacing
    data.align_x, data.align_y = 'CENTER', 'CENTER'
    data.resolution_u = 3
    data.extrude = depth
    if font:
        data.font = font
    obj = link(text, data, mat)
    bpy.context.view_layer.update()
    scale = min(width / obj.dimensions.x, height / obj.dimensions.y)
    obj.scale = (scale,) * 3
    obj.location = point(x, d, y)
    obj.rotation_euler = (math.pi / 2, 0, turn)
    if font:
        # Bake the language-specific outlines, not the host's font, into the source file.
        select_only([obj])
        bpy.ops.object.convert(target='MESH')


def chinese_font():
    for path in (
        os.environ.get('BLENDER_CJK_FONT'),
        '/System/Library/Fonts/Hiragino Sans GB.ttc',
        '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    ):
        if path and Path(path).is_file():
            return bpy.data.fonts.load(path)
    return None


def palette():
    return {
        'stone': material('Ivory limestone', 0xd6c9af, .71),
        'trim': material('Cream glazed cornices', 0xf4e4c6, .47),
        'gold': material('Satin champagne brass', 0xb88752, .32, .44),
        'black': material('Graphite enamel', 0x242b32, .43, .18),
        'roof': material('Storm blue roof and paving', 0x44505d, .83),
        'pave': material('Silver grey terrazzo', 0x727d86, .92),
        'line': material('Pale terrazzo inlay', 0x9fa9aa, .89),
        'red': material('Oxblood enamel', 0x683b43, .56, .04),
        'glass': material('Petrol blue glazing', 0x213f50, .27, .31, 0x214f66, .23),
        'sheen': material('Glazing reflection bands', 0x5d8794, .34, .24, 0x27515f, .31),
        'opal': material('Marquee ivory lettering', 0xffe9bd, .38, .08, 0xffce82, .76),
        'warm': material('Warm marquee tubes', 0xffce79, .36, 0, 0xffa84b, 2.2),
        'iceglass': material('Snowball hall glazing', 0x206074, .29, .23, 0x257e9d, .41),
        'amberglass': material('CS hall glazing', 0x653d2b, .30, .23, 0xc46939, .31),
        'ice': material('Ice blue tubes', 0x8ce6f5, .37, 0, 0x40d7f5, 2.0),
        'amber': material('Tangerine tubes', 0xffc087, .37, 0, 0xff822e, 2.0),
    }


def grade(x, d):
    # Fit to the existing landmark's ground plane; raise the finish just clear of grass.
    return .044 - .025 * x - .0062 * d


def forecourt(m):
    outline = [(-14.6, -7.5), (14.6, -7.5), (15.25, -6.7), (15.25, 6.65),
               (13.65, 8.65), (8.1, 14.8), (6.6, 15.45), (-6.6, 15.45),
               (-8.1, 14.8), (-13.65, 8.65), (-15.25, 6.65), (-15.25, -6.7)]

    # The rendering mesh is depressed near the highway. Ease the plaza into that
    # shoulder instead of exposing a vertical plinth from the player's approach.
    def ramp_distance(p):
        x, d = p
        return d - (13.15 + .115*x)

    def surface(x, d):
        return grade(x, d) - .23*max(0, ramp_distance((x, d)))

    def crossing(a, b, av, bv):
        t = av / (av - bv)
        return tuple(x + (y - x)*t for x, y in zip(a, b))

    def paving(name, mat, poly, bottom, top):
        flat, ramp = [], []
        for a, b in zip(poly, poly[1:] + poly[:1]):
            av, bv = ramp_distance(a), ramp_distance(b)
            if av <= 0:
                flat.append(a)
            if av >= 0:
                ramp.append(a)
            if av*bv < 0:
                split = crossing(a, b, av, bv)
                flat.append(split)
                ramp.append(split)
        for section, suffix in ((flat, ''), (ramp, ' — shoulder ramp')):
            if section:
                horizontal_loft(name + suffix, mat, [[(x, d, surface(x, d) + h) for x, d in section]
                                                    for h in (bottom, top)])

    def inlay(name, mat, pts, radius):
        joined = [pts[0]]
        for a, b in zip(pts, pts[1:]):
            av, bv = ramp_distance(a), ramp_distance(b)
            if av*bv < 0:
                joined.append(crossing(a, b, av, bv))
            joined.append(b)
        tube(name, mat, [(x, d, surface(x, d) + .022) for x, d in joined], radius)

    paving('Terrain-fit terrazzo forecourt', m['pave'], outline, -.94, 0)
    paving('Oxblood arrival lane', m['red'], [(-3.6, 4.8), (3.6, 4.8), (4.7, 15.40), (-4.7, 15.40)], 0, .018)
    for s, accent in ((-1, m['ice']), (1, m['amber'])):
        stripe = [(s*3.62, 5.08), (s*3.8, 7.1), (s*4.67, 15.28)]
        inlay('Brass runner edge', m['gold'], stripe, .038)
        inlay('Outboard runner edge', m['line'], [(x + s*.19, d) for x, d in stripe], .024)
        for i in range(4):
            d = 7.9 + 1.47*i
            outer = 13.1 - i*1.31
            inlay('Paving joint', m['line'], [(s*(4.34 + .16*i), d), (s*outer, d)], .019)
        for i in range(3):
            x = s * (5.65 + i*2.66)
            inlay('Hall approach marker', accent, [(x, 7.04), (x + s*1.23, 7.04)], .036)
        # A flush line continues toward the highway; no curb or raised stairs in the riding lane.
        inlay('Arrival lane pilot light', m['warm'], [(s*.98, 13.31), (s*.98, 14.92)], .025)

    d0 = 10.8  # Same local offset as the live entrance interaction.
    for start in range(0, 360, 90):
        for r, mat, gauge in ((2.12, m['gold'], .039), (2.53, m['gold'], .028)):
            inlay('Circular threshold inlay', mat,
                  arc(0, d0, r, r, math.radians(start + 5), math.radians(start + 85), 12), gauge)
    for s in (-1, 1):
        inlay('Chevron inset', m['warm'], [(-.72, d0 + .44*s), (0, d0 + .44*s - .53),
                                         (.72, d0 + .44*s)], .050)


def hall(m, s):
    x = s*9.35
    label, room_ids, glass, light = (
        ('SNOWBALL', ('FROST VILLAGE', 'FROZEN LAKE', 'AURORA RUSH'), m['iceglass'], m['ice']) if s < 0 else
        ('CS 1.6', ('de_dust2', 'cs_italy', 'fy_iceworld'), m['amberglass'], m['amber'])
    )
    block('Rounded hall volume', m['stone'], x, -.55, -.64, 7.75, 11.15, 6.64, .87)
    block('Basalt skirt', m['black'], x, -.53, -.57, 7.83, 11.20, 1.36, .89)
    tiers('Stepped wing parapet', m['trim'], x, -.48, [(5.45, 8.15, 11.49, .95), (5.75, 8.21, 11.55, .98),
                                                     (6.04, 8.21, 11.55, .98), (6.18, 7.86, 11.24, .92)])
    block('Roof well', m['roof'], x, -.50, 6.15, 7.29, 10.43, .14, .68)
    rail('Wing crown light', light, x, -.48, 5.85, 8.23, 11.57, .99, .043)
    block('Roof lantern riser', m['black'], x, -1.66, 6.25, 5.2, 4.9, .58, .49)
    block('Lantern monitor glazing', glass, x, -1.66, 6.70, 4.8, 4.6, .34, .42)
    block('Lantern monitor cap', m['gold'], x, -1.66, 7.00, 5.08, 4.93, .13, .50)
    for dx in (-1.6, -.8, 0, .8, 1.6):
        block('Lantern monitor rib', m['black'], x+dx, .64, 6.69, .085, .105, .37)

    for side_d in (-4.65, -3.33, -2.01, -.69, .63, 1.95, 3.27):
        block('Side glazing module', glass, s*13.22, side_d, 1.53, .11, 1.17, 2.76)
        block('Side bronze mullion', m['gold'], s*13.28, side_d-.63, 1.42, .14, .085, 2.94)
        block('High glazing reflection', m['sheen'], s*13.29, side_d, 3.86, .065, 1.12, .14)
    block('Side window sill', m['trim'], s*13.25, -.69, 1.34, .29, 9.26, .14)
    block('Side lintel', m['gold'], s*13.25, -.69, 4.34, .27, 9.26, .12)

    bank_floor = grade(x, 5.28)
    plate('Room bank surround', m['black'], x, (4.02 + bank_floor) / 2, 6.98, 4.02 - bank_floor, 5.20, .23, .18)
    for i, room in enumerate(room_ids):
        bx = x + (i - 1)*2.16
        base = grade(bx, 5.38) + .075
        plate('Cast bronze door casing', m['gold'], bx, (3.94 + base) / 2, 1.98, 3.94 - base, 5.38, .21, .19)
        plate('Recessed door glazing', glass, bx, (3.96 + base) / 2, 1.78, 3.76 - base, 5.405, .14)
        panel('Oblique window reflection', m['sheen'], [(bx-.84, 2.49), (bx+.84, 3.04),
              (bx+.84, 3.27), (bx-.84, 2.72)], 5.415, .016)
        block('Door meeting rail', m['black'], bx, 5.43, base+.10, .037, .04, 3.76 - base)
        plate('Room number inset', m['black'], bx, 2.43, .83, .66, 5.49, .11)
        lettering(f'0{i+1}', m['opal'], bx, 5.51, 2.43, .65, .36)
        plate('Room name inset', m['black'], bx, 1.63, 1.53, .29, 5.49, .07)
        lettering(room, m['opal'], bx, 5.51, 1.63, 1.32, .14)
        tube('Room surround light', light, [(bx-.87, 5.45, 1.02), (bx-.87, 5.45, 3.53),
             (bx-.75, 5.45, 3.69), (bx+.75, 5.45, 3.69), (bx+.87, 5.45, 3.53),
             (bx+.87, 5.45, 1.02)], .028)

    tiers('Wing sweep canopy', m['black'], x, 5.04, [(3.99, 7.35, 2.48, .59), (4.12, 7.63, 2.81, .66),
                                                   (4.87, 7.63, 2.81, .66), (5.03, 7.38, 2.63, .60)])
    rail('Upper canopy bevel', m['gold'], x, 5.04, 4.89, 7.64, 2.82, .66, .056)
    rail('Hall color band', light, x, 5.04, 4.16, 7.65, 2.84, .66, .048)
    lettering(label, m['opal'], x, 6.469, 4.55, 6.16, .44, spacing=1.17)
    for sx in (-1, 1):
        block('Entrance pier', m['stone'], x + sx*3.53, 5.33, -.39, .52, .73, 4.5, .10)
        block('Pier bronze tracer', m['gold'], x + sx*3.53, 5.70, .48, .091, .045, 3.46)


def tower(m):
    block('Central limestone core', m['stone'], 0, -.68, -.60, 11.32, 11.75, 9.76, .88)
    block('Basalt base course', m['black'], 0, -.66, -.64, 11.45, 11.78, 1.46, .86)
    tiers('Main setback cornice', m['trim'], 0, -.64, [(8.99, 11.3, 11.71, .89), (9.16, 11.70, 11.98, .94),
                                                      (9.39, 11.70, 11.98, .94), (9.57, 10.44, 10.87, .81)])
    rail('Setback champagne bead', m['gold'], 0, -.64, 9.28, 11.73, 12.0, .96, .050)
    for y, w, d, height in ((9.35, 8.72, 9.55, 2.57), (11.83, 7.95, 8.47, .55),
                            (12.32, 6.68, 7.2, .48), (12.77, 5.48, 5.92, .46), (13.21, 3.5, 4.22, .52)):
        block('Stepped limestone crown', m['stone'], 0, -.23, y, w, d, height, .39)
        rail('Crown brass bead', m['gold'], 0, -.23, y + height - .07, w + .035, d + .035, .42, .039)
    tiers('Bronze crown lantern', m['gold'], 0, .60, [(13.60, 1.62, 2.19, .23), (13.91, 1.16, 1.71, .21),
                                                      (14.02, .81, 1.03, .16), (14.19, .48, .68, .14)])
    rail('Crown lantern seam', m['warm'], 0, .60, 13.92, 1.17, 1.73, .21, .038)

    plate('High glazed proscenium', m['glass'], 0, 7.13, 8.91, 3.66, 5.26, .27, .15)
    plate('Victoria nameplate', m['black'], 0, 7.37, 7.87, 2.56, 5.40, .22, .15)
    lettering('VICTORIA', m['opal'], 0, 5.45, 7.73, 7.18, .96, spacing=1.12, depth=.023)
    lettering('ARCADE', m['opal'], 0, 5.45, 6.66, 4.7, .49, spacing=1.75, depth=.020)
    for sx in (-1, 1):
        for j in range(3):
            x = sx * (4.02 + j * .49)
            height = 12.0 - j*.79
            tiers('Stepped vertical pilaster', m['trim'], x, 4.93,
                  [(4.66, .32, .74, .105), (height-.21, .32, .74, .105), (height, .23, .51, .095)])
            tube('Pilaster brass reed', m['gold'], [(x, 5.307, 5.08), (x, 5.307, height-.37)], .039)
        for j in range(5):
            block('Tower side window', m['glass'], sx*5.67, -3.87 + j*1.57, 5.62, .115, 1.43, 2.86)
        block('Side approach sign casing', m['black'], sx*5.78, -.70, 7.12, .26, 6.77, 1.3, .12)
        lettering('ARCADE', m['opal'], sx*5.933, -.7, 7.77, 5.89, .79, turn=sx*math.pi/2, spacing=1.31)

    # A raised fan of cast brass and lacquer echoes the layered shape of the entire complex.
    fan_base = 9.61
    arch = arc(0, fan_base, 3.36, 2.23, 0, math.pi, 32)
    panel('Rising sun backing', m['black'], arch, 4.84, .24)
    enamel = arc(0, fan_base+.07, 3.19, 2.08, 0, math.pi, 32)
    panel('Oxblood fan inlay', m['red'], enamel, 4.87, .09)
    tube('Cast fan rim', m['gold'], [(x, 4.92, y) for x, y in arch], .081, True)
    for i in range(1, 16):
        a = i*math.pi/16
        tip_x, tip_y = 3.07*math.cos(a), 1.96*math.sin(a)
        base_x, base_y = tip_x*.18, tip_y*.20
        tip = [(base_x-.058, fan_base+base_y), (base_x+.058, fan_base+base_y),
               (tip_x, fan_base+tip_y)]
        panel('Tapered sunburst reed', m['gold'] if i % 3 else m['opal'], tip, 4.93, .055)
    panel('Sunburst centerpiece', m['opal'], [(0, 9.58), (.52, 9.96), (0, 10.50), (-.52, 9.96)], 5.02, .19)


def lobby(m):
    plate('Grand lobby opening', m['black'], 0, 2.05, 8.63, 4.10, 5.32, .32, .20)
    for i, px in enumerate((-3.20, -1.58, 0, 1.58, 3.20)):
        plate('Tall lobby glazing', m['glass'], px, 1.98, 1.46, 3.70, 5.38, .13, .12)
        panel('Lobby glazing reflection', m['sheen'], [(px-.71, 2.33), (px+.71, 3.03),
              (px+.71, 3.27), (px-.71, 2.57)], 5.398, .026)
        block('Lobby bronze sill', m['gold'], px, 5.44, .53, 1.49, .15, .10)
        block('Lobby window transom', m['gold'], px, 5.44, 2.85, 1.48, .14, .063)
        if i in (1, 2, 3):
            for s in (-1, 1):
                block('Lobby door pull', m['opal'], px + s*.11, 5.45, 1.27, .065, .14, .51, .026)
    for x in (-4.56, 4.56):
        block('Vestibule pier', m['trim'], x, 5.45, -.45, .55, 1.27, 4.76, .16)
        block('Pier kick plate', m['gold'], x, 5.45, .20, .61, 1.31, .47, .15)

    tiers('Curved street marquee', m['black'], 0, 5.99, [(3.86, 9.80, 3.64, .74), (4.05, 10.56, 3.91, .83),
                                                       (4.98, 10.56, 3.91, .83), (5.17, 10.14, 3.76, .82)])
    for h, gauge, mat in ((4.10, .039, m['warm']), (4.17, .024, m['gold']), (4.96, .049, m['warm'])):
        rail('Streamlined marquee bead', mat, 0, 5.99, h, 10.59, 3.94, .845, gauge)
    plate('Entry fascia plaque', m['red'], 0, 4.753, 7.70, .345, 8.008, .12, .13)
    font = chinese_font()
    lettering('维多利亚娱乐城' if font else 'VICTORIA ARCADE', m['opal'], 0, 8.04, 4.754,
              6.7, .269, spacing=1.42, font=font)
    plate('Brass LED cabinet', m['gold'], 0, LED_LEVEL, LED_WIDTH+.28, LED_HEIGHT+.072, 8.042, .09, .17)
    plate('Recessed LED face', m['black'], 0, LED_LEVEL, LED_WIDTH+.065, LED_HEIGHT+.025, 8.066, .035, .04)
    for d, count in ((7.55, 15), (6.98, 17)):
        for i in range(count):
            px = (i - (count - 1)/2)*.53
            block('Marquee downlight lens', m['warm'], px, d, 3.83, .20, .24, .045, .065)


def setup_studio():
    collection('90 — Preview studio (not exported)')
    scene = bpy.context.scene
    font = chinese_font()
    preview_led = material('LED preview red', 0xff6166, .58, emission=0xff3343, strength=.92)
    lettering('欢迎新老客户光临维多利亚娱乐城' if font else 'WELCOME TO VICTORIA ARCADE', preview_led,
              0, LED_FRONT, LED_LEVEL, LED_WIDTH-.27, .234, spacing=1.10, font=font)
    block('Studio ground', material('Studio slate', 0x333944, .86), 0, 0, -.91, 2200, 2200, .32)
    scene.world = bpy.data.worlds.new('Blue hour sky')
    sky = scene.world.node_tree.nodes['Background']
    sky.inputs['Color'].default_value = (.24, .32, .49, 1)
    sky.inputs['Strength'].default_value = .40

    aim = Vector((0, -.95, 5.3))
    camera = link('Street corner hero view', bpy.data.cameras.new('Street corner hero view'))
    camera.location = (33, -52, 22)
    camera.rotation_euler = (aim - camera.location).to_track_quat('-Z', 'Y').to_euler()
    camera.data.lens = 50
    scene.camera = camera
    for name, pos, energy, size, color in (
        ('Warm facade key', (-22, -22, 27), 14900, 18, (1., .87, .72)),
        ('Blue street fill', (23, -15, 16), 6500, 15, (.66, .80, 1.)),
        ('Skyline edge', (1, 17, 29), 17400, 17, (.78, .86, 1.)),
    ):
        lamp = link(name, bpy.data.lights.new(name, 'AREA'))
        lamp.data.energy, lamp.data.size, lamp.data.color = energy, size, color
        lamp.location = pos
        lamp.rotation_euler = (aim - lamp.location).to_track_quat('-Z', 'Y').to_euler()

    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 32
    scene.cycles.use_denoising = True
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'
    scene.render.resolution_x, scene.render.resolution_y = 1500, 1020
    scene.render.image_settings.file_format = 'JPEG'
    scene.render.image_settings.quality = 91
    scene.render.filepath = '//arcade_city_preview.jpg'
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == 'VIEW_3D':
                space = area.spaces.active
                space.overlay.show_overlays = False
                space.shading.color_type = 'MATERIAL'
                view = space.region_3d
                view.view_location = (0, -.95, 5.6)
                view.view_distance = 49
                view.view_rotation = camera.rotation_euler.to_quaternion()
                view.view_perspective = 'ORTHO'


def export_model(objects, path, markers=()):
    # Keep each part editable in the .blend. Only the runtime export is batched.
    select_only(objects)
    bpy.ops.object.convert(target='MESH')
    batches = defaultdict(list)
    for obj in bpy.context.selected_objects:
        batches[obj.data.materials[0].name].append(obj)
    batched = []
    for name, meshes in batches.items():
        select_only(meshes)
        obj = meshes[0]
        if len(meshes) > 1:
            bpy.ops.object.join()
        obj.name = name
        batched.append(obj)
    select_only(batched)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for marker in markers:
        marker.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(path), export_format='GLB', export_yup=True,
                              use_selection=True, export_texcoords=False, export_animations=False)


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
        ('01 — Grade-fit forecourt', forecourt), ('02 — Victoria tower', tower),
        ('03 — Grand lobby and marquee', lobby), ('04 — Snowball hall', lambda m: hall(m, -1)),
        ('05 — CS 1.6 hall', lambda m: hall(m, 1)),
    ):
        coll = collection(name)
        build(mats)
        parts.extend(coll.objects)
    collection('06 — LED screen anchor')
    led = link('ArcadeWelcomeLed', None)
    led.location = point(0, LED_FRONT, LED_LEVEL)
    led.scale = (LED_WIDTH, 1., LED_HEIGHT)
    led.empty_display_size = .15
    setup_studio()
    bpy.context.view_layer.active_layer_collection = bpy.context.view_layer.layer_collection.children['02 — Victoria tower']
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(art / 'arcade_city.blend'), compress=True)
    export_model(parts, models / 'arcade_city.glb', (led,))
    bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    main()
