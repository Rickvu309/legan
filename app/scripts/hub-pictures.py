import math
import sys
import bpy, bmesh
import numpy as np

args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
WHAT, MODE, STATE, OUT = args[0], args[1], args[2], args[3]
SIZE = int(args[4]) if len(args) > 4 else 900
SAMPLES = int(args[5]) if len(args) > 5 else 160
DARK = MODE == 'dark'
ELEV = math.radians(35)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def srgb(h):
    h = h.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple((x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4) for x in c) + (1,)


def mat(name, color, rough=.5, metal=0., emit=None, strength=0., coat=0., bump=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = srgb(color)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if coat:
        b.inputs['Coat Weight'].default_value = coat
        b.inputs['Coat Roughness'].default_value = .08
    if emit:
        b.inputs['Emission Color'].default_value = srgb(emit)
        b.inputs['Emission Strength'].default_value = strength
    if bump:
        scale, amount = bump
        n = nt.nodes.new('ShaderNodeTexNoise')
        n.inputs['Scale'].default_value = scale
        n.inputs['Detail'].default_value = 3
        bp = nt.nodes.new('ShaderNodeBump')
        bp.inputs['Strength'].default_value = amount
        bp.inputs['Distance'].default_value = .002
        co = nt.nodes.new('ShaderNodeTexCoord')
        nt.links.new(co.outputs['Object'], n.inputs['Vector'])
        nt.links.new(n.outputs['Fac'] if 'Fac' in n.outputs else n.outputs[0], bp.inputs['Height'])
        nt.links.new(bp.outputs['Normal'], b.inputs['Normal'])
    return m


def wood():
    m = bpy.data.materials.new('pine')
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes.get('Principled BSDF')
    co = nt.nodes.new('ShaderNodeTexCoord')
    mp = nt.nodes.new('ShaderNodeMapping')
    mp.inputs['Scale'].default_value = (9, 9, .7)
    info = nt.nodes.new('ShaderNodeObjectInfo')
    add = nt.nodes.new('ShaderNodeVectorMath')
    add.operation = 'ADD'
    sc = nt.nodes.new('ShaderNodeVectorMath')
    sc.operation = 'SCALE'
    sc.inputs['Scale'].default_value = 40
    comb = nt.nodes.new('ShaderNodeCombineXYZ')
    n = nt.nodes.new('ShaderNodeTexNoise')
    n.inputs['Scale'].default_value = 2.2
    n.inputs['Detail'].default_value = 7
    n.inputs['Roughness'].default_value = .62
    r = nt.nodes.new('ShaderNodeValToRGB')
    r.color_ramp.elements[0].position = .32
    r.color_ramp.elements[0].color = srgb('#8A5E36')
    r.color_ramp.elements[1].position = .68
    r.color_ramp.elements[1].color = srgb('#D6A872')
    nt.links.new(info.outputs['Random'], comb.inputs['X'])
    nt.links.new(info.outputs['Random'], comb.inputs['Z'])
    nt.links.new(comb.outputs[0], sc.inputs[0])
    nt.links.new(co.outputs['Object'], mp.inputs['Vector'])
    nt.links.new(mp.outputs[0], add.inputs[0])
    nt.links.new(sc.outputs[0], add.inputs[1])
    nt.links.new(add.outputs[0], n.inputs['Vector'])
    fac = n.outputs[0]
    nt.links.new(fac, r.inputs['Fac'])
    nt.links.new(r.outputs['Color'], b.inputs['Base Color'])
    b.inputs['Roughness'].default_value = .46
    bp = nt.nodes.new('ShaderNodeBump')
    bp.inputs['Strength'].default_value = .12
    bp.inputs['Distance'].default_value = .004
    nt.links.new(fac, bp.inputs['Height'])
    nt.links.new(bp.outputs['Normal'], b.inputs['Normal'])
    return m


root = bpy.data.objects.new('root', None)
scene.collection.objects.link(root)


def finish(ob, m, edge, seg=5):
    if edge:
        bv = ob.modifiers.new('b', 'BEVEL')
        bv.width = edge
        bv.segments = seg
        bv.limit_method = 'ANGLE'
        bv.angle_limit = math.radians(40)
        bv.harden_normals = True
    for p in ob.data.polygons:
        p.use_smooth = True
    ob.data.materials.append(m)
    ob.parent = root
    return ob


def slab(w, d, h, r, edge, m, at=(0, 0, 0), rot=(0, 0, 0), seg=20, name='slab'):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    r = max(1e-4, min(r, w / 2 - 1e-4, d / 2 - 1e-4))
    pts = []
    for cx, cy, a0 in ((w / 2 - r, d / 2 - r, 0), (-w / 2 + r, d / 2 - r, 90), (-w / 2 + r, -d / 2 + r, 180), (w / 2 - r, -d / 2 + r, 270)):
        for i in range(seg + 1):
            a = math.radians(a0 + 90 * i / seg)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    lo = [bm.verts.new((x, y, 0)) for x, y in pts]
    hi = [bm.verts.new((x, y, h)) for x, y in pts]
    bm.faces.new(hi)
    bm.faces.new(lo[::-1])
    n = len(pts)
    for i in range(n):
        bm.faces.new((lo[i], lo[(i + 1) % n], hi[(i + 1) % n], hi[i]))
    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    ob.location = at
    ob.rotation_euler = rot
    return finish(ob, m, edge)


def disc(rad, h, m, at, rot=(0, 0, 0), edge=0., seg=64):
    return slab(rad * 2, rad * 2, h, rad, edge, m, at, rot, seg // 4)


GREEN = '#5BE39A'
graphite = mat('graphite', '#566064' if DARK else '#2F3536', .42 if DARK else .38, .8, bump=(900, .25))
graphite2 = mat('graphite2', '#15191A', .5, .4)
black = mat('black', '#060707', .35)
gloss = mat('gloss', '#050606', .06, coat=1)
silver = mat('silver', '#A9ADB0' if DARK else '#D3D6D8', .3, 1., bump=(900, .2))
silver2 = mat('silver2', '#7E8386', .34, 1.)
rubber = mat('rubber', '#0C0D0E', .8)
keys = mat('keys', '#101213', .55)
on = STATE != 'off'
led = mat('led', '#0B2417' if on else '#1C2220', .4, emit=GREEN if on else None, strength=9 if on else 0)
led_soft = mat('ledsoft', '#0B2417' if on else '#1C2220', .4, emit=GREEN if on else None, strength=3.2 if on else 0)
led_white = mat('ledwhite', '#DDE5E0' if on else '#2A2F2D', .4, emit='#EAFFF3' if on else None, strength=5 if on else 0)


def wallpaper(kind):
    w, h = 1280, 800
    x, y = np.meshgrid(np.linspace(0, 1, w), np.linspace(0, 1, h))
    top, low = np.array([.012, .055, .035]), np.array([.05, .26, .16])
    img = top + (low - top) * y[..., None]
    rng = np.random.default_rng(7 if kind == 'laptop' else 11)
    layers = 7
    for k in range(layers):
        t = k / (layers - 1)
        base = .74 - .62 * t
        f = sum(rng.uniform(.5, 1) * a * np.sin(x * math.tau * n + rng.uniform(0, 7)) for n, a in ((.6, .1), (1.3, .045), (2.7, .014)))
        edge = base + f
        inside = 1 / (1 + np.exp((y - edge) * 900))
        depth = np.clip((edge - y) / .34, 0, 1)
        c0 = np.array([.22, .62, .38]) * (1 - .9 * t) ** 1.5 + np.array([.012, .075, .045]) * (.9 * t)
        c = c0 * (1 - .75 * depth[..., None]) + np.array([.006, .035, .024]) * (.75 * depth[..., None])
        img = img * (1 - inside[..., None]) + c * inside[..., None]
    out = np.ones((h, w, 4), dtype=np.float32)
    out[..., :3] = np.clip(img, 0, 1)
    im = bpy.data.images.new('wall' + kind, w, h, float_buffer=True)
    im.pixels.foreach_set(out.ravel())
    im.update()
    return im


def screen_mat(kind):
    m = bpy.data.materials.new('screen')
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (.002, .002, .002, 1)
    b.inputs['Roughness'].default_value = .16
    b.inputs['Specular IOR Level'].default_value = .18
    if on:
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = wallpaper(kind)
        nt.links.new(t.outputs['Color'], b.inputs['Emission Color'])
        b.inputs['Emission Strength'].default_value = .8 if DARK else .95
    return m


def panel(w, h, m, parent_mat, at, rot):
    me = bpy.data.meshes.new('panel')
    me.from_pydata([(-w / 2, 0, 0), (w / 2, 0, 0), (w / 2, 0, h), (-w / 2, 0, h)], [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new()
    for i, c in enumerate(((0, 0), (1, 0), (1, 1), (0, 1))):
        uv.data[i].uv = c
    ob = bpy.data.objects.new('panel', me)
    scene.collection.objects.link(ob)
    ob.location = at
    ob.rotation_euler = rot
    me.materials.append(m)
    ob.parent = root
    return ob


def perforate(nx, ny, sx, sy, at, m, rad, plane='z', skip=None):
    me = bpy.data.meshes.new('holes')
    bm = bmesh.new()
    for i in range(nx):
        for j in range(ny):
            ox = (i - (nx - 1) / 2) * sx + (sx / 2 if j % 2 else 0)
            oy = (j - (ny - 1) / 2) * sy
            if skip and skip(ox, oy):
                continue
            vs = []
            for k in range(10):
                a = math.tau * k / 10
                u, v = ox + rad * math.cos(a), oy + rad * math.sin(a)
                vs.append(bm.verts.new((u, v, 0) if plane == 'z' else (0, u, v) if plane == 'x' else (u, 0, v)))
            bm.faces.new(vs)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new('holes', me)
    scene.collection.objects.link(ob)
    ob.location = at
    me.materials.append(m)
    ob.parent = root
    return ob


def tower():
    w, d, h = 1.72, 2.5, 2.86
    slab(w - .16, d - .2, .1, .16, .02, rubber, (0, 0, 0))
    base = .1
    slab(w, d, h, .2, .045, graphite, (0, 0, base), name='body')
    fy = -d / 2
    slab(w - .2, .06, h - .52, .02, .008, black, (0, fy + .004, base + .34))
    n = 13
    pitch = (w - .26) / n
    pine = wood()
    for i in range(n):
        x = -(w - .26) / 2 + pitch * (i + .5)
        slab(pitch * .6, .11, h - .56, .018, .012, pine, (x, fy - .012, base + .36), seg=4, name='slat%d' % i)
    slab(w - .34, .03, .036, .012, .006, led, (0, fy - .008, base + .2), seg=4)
    top = base + h
    perforate(17, 27, .066, .057, (0, .28, top + .0012), black, .0205)
    disc(.105, .012, silver2, (w / 2 - .32, fy + .34, top - .002), edge=.004)
    disc(.082, .016, led_white, (w / 2 - .32, fy + .34, top - .002), edge=.004)
    disc(.068, .02, graphite, (w / 2 - .32, fy + .34, top - .002), edge=.004)
    for k in range(2):
        slab(.17, .06, .008, .03, .002, black, (-w / 2 + .32 + k * .27, fy + .34, top - .001))
    slab(.06, .06, .008, .03, .002, black, (-w / 2 + .82, fy + .34, top - .001))
    perforate(30, 30, .066, .066, (w / 2 + .0012, .1, base + h / 2), black, .0215, 'x')
    return dict(turn=-31, frame=5.6, aim=1.2)


def laptop():
    w, d, t = 3.05, 2.12, .115
    slab(w, d, t, .17, .03, silver, (0, 0, .02))
    slab(w - .5, .06, .03, .02, .01, rubber, (0, d / 2 - .3, 0))
    slab(w - .5, .06, .03, .02, .01, rubber, (0, -d / 2 + .3, 0))
    top = .02 + t
    slab(w - .34, .98, .004, .05, 0, graphite2, (0, .28, top - .001))
    rows = [(14, 1.), (14, 1.), (13, 1.), (12, 1.), (9, 1.)]
    kw, kd = (w - .4) / 14, .172
    for j, (n, _) in enumerate(rows):
        y = .28 + .40 - j * (kd + .018)
        span = w - .4
        if j < 4:
            x = -span / 2
            widths = [kw * (1.6 if (j, i) in ((1, 0), (2, 0), (3, 0), (0, n - 1), (2, n - 1), (3, n - 1)) else 1) for i in range(n)]
            k = span / sum(widths)
            for q in widths:
                q *= k
                slab(q - .022, kd, .012, .026, .004, keys, (x + q / 2, y, top + .001), seg=4)
                x += q
        else:
            widths = [1, 1, 1, 1.25, 5.4, 1.25, 1, 1, 1]
            k = span / sum(widths)
            x = -span / 2
            for q in widths:
                q *= k
                slab(q - .022, kd, .012, .026, .004, keys, (x + q / 2, y, top + .001), seg=4)
                x += q
    slab(1.15, .68, .003, .05, 0, mat('pad', '#8F9396' if DARK else '#C9CCCE', .5, .8), (0, -.62, top))
    lean = math.radians(-20)
    hy = d / 2 - .05
    H = 2.0
    lid = slab(w, .066, H, .03, .014, silver, (0, hy, top - .02), (lean, 0, 0), seg=6)
    face = slab(w - .03, .012, H - .03, .004, .002, gloss, (0, hy - .036 * math.cos(lean), top - .005 - .0 * math.sin(lean)), (lean, 0, 0), seg=2)
    s = math.sin(-lean)
    off = .0445
    off, zo = .062, .1
    panel(w - .14, H - .2, screen_mat('laptop'), None, (0, hy - off * math.cos(lean) + zo * s, top - .02 + off * s + zo * math.cos(lean)), (lean, 0, 0))
    return dict(turn=24, frame=5.1, aim=.98)


def display():
    w, h, t = 3.7, 2.24, .13
    slab(1.25, .92, .05, .12, .018, silver, (0, .1, 0))
    slab(.62, .075, 1.3, .03, .015, silver, (0, .34, .03), (math.radians(9), 0, 0), seg=5)
    z = .62
    slab(w, t, h, .03, .022, silver, (0, .02, z), seg=6)
    slab(w - .03, .02, h - .03, .006, .003, gloss, (0, .02 - t / 2 - .002, z + .015), seg=2)
    panel(w - .16, h - .16, screen_mat('display'), None, (0, .02 - t / 2 - .0135, z + .08), (0, 0, 0))
    slab(1.7, .5, .035, .06, .012, silver, (-.1, -1.0, .005))
    for j in range(4):
        n = 15 if j < 3 else 0
        for i in range(n):
            slab(.092, .088, .012, .014, .004, mat('kk', '#E9EBEC', .5) if i == j == 0 else bpy.data.materials['kk'], (-.1 - .77 + i * .11, -1.0 + .16 - j * .107, .04), seg=3)
    slab(.9, .088, .012, .014, .004, bpy.data.materials['kk'], (-.1, -1.0 - .16, .04), seg=3)
    slab(.3, .5, .07, .14, .03, silver, (1.12, -1.0, .005))
    return dict(turn=22, frame=5.9, aim=1.2)


def mini():
    w, h = 1.9, .74
    slab(w - .34, w - .34, .06, .5, .01, rubber, (0, 0, 0))
    slab(w, w, h, .46, .055, silver, (0, 0, .055), seg=28)
    fy = -w / 2
    z = .055 + h * .42
    for x in (-.52, -.25):
        slab(.17, .012, .05, .005, .002, black, (x, fy - .002, z - .025), seg=3)
    disc(.03, .01, black, (.02, fy + .001, z), (math.radians(90), 0, 0))
    disc(.022, .012, led_white, (.62, fy + .001, z), (math.radians(90), 0, 0))
    return dict(turn=26, frame=3.7, aim=.3)


def tile():
    c = mat('ceramic', '#46524C' if DARK else '#FFFFFF', .34, 0, coat=.4)
    slab(1.5, 1.5, .2, .4, .05, c, (0, 0, .05), seg=28)
    slab(1.36, 1.36, .05, .36, 0, led_soft if STATE == 'live' else rubber, (0, 0, .004), seg=28)
    return dict(turn=0, frame=2.7, aim=.08)


shape = dict(tower=tower, laptop=laptop, display=display, mini=mini, tile=tile)[WHAT]()
root.rotation_euler = (0, 0, math.radians(shape['turn']))

bpy.ops.mesh.primitive_plane_add(size=60)
floor = bpy.context.object
floor.is_shadow_catcher = True
floor.data.materials.append(mat('floor', '#2A2E2C' if DARK else '#EDEFEC', .6))


def area(name, at, size, power, color='#FFFFFF', target=(0, 0, .8), sy=None):
    li = bpy.data.lights.new(name, 'AREA')
    li.shape = 'RECTANGLE'
    li.size, li.size_y, li.energy = size, sy or size, power
    li.color = srgb(color)[:3]
    o = bpy.data.objects.new(name, li)
    scene.collection.objects.link(o)
    o.location = at
    dx, dy, dz = (target[i] - at[i] for i in range(3))
    o.rotation_euler = (math.atan2(math.hypot(dx, dy), -dz), 0, math.atan2(dy, dx) - math.pi / 2)
    return o


world = bpy.data.worlds.new('w')
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes['Background']
if DARK:
    bg.inputs[0].default_value = srgb('#8FA79B')
    bg.inputs[1].default_value = .09
    area('key', (-4.5, 3.4, 7.5), 5, 860 if WHAT == 'tower' else 560, '#F2FFF8', sy=3)
    area('rim', (5.2, 4.2, 4.0), 1.4, 420, '#C9F5DC', sy=5)
    area('fill', (5.5, -7, 3.4), 6, 300 if WHAT == 'tower' else 110, '#EAF5EF')
    area('strip', (-6, -2.5, 3), .8, 130, '#FFFFFF', sy=5)
else:
    bg.inputs[0].default_value = srgb('#FFFFFF')
    bg.inputs[1].default_value = .62
    area('key', (-4.5, 1.5, 8), 5, 620, '#FFFDF8', sy=4)
    area('rim', (5.5, 4, 5), 2.2, 260, '#FFFFFF', sy=5)
    area('fill', (3, -8, 4), 6, 170)
    area('strip', (-6, -3.5, 3), 1, 160, sy=5)

cam_data = bpy.data.cameras.new('cam')
cam_data.type = 'ORTHO'
cam_data.ortho_scale = shape['frame']
cam = bpy.data.objects.new('cam', cam_data)
scene.collection.objects.link(cam)
dist = 20
cam.location = (0, -dist * math.cos(ELEV), dist * math.sin(ELEV) + shape['aim'])
cam.rotation_euler = (math.pi / 2 - ELEV, 0, 0)
scene.camera = cam

r = scene.render
r.engine = 'CYCLES'
r.resolution_x = r.resolution_y = SIZE
r.film_transparent = True
r.threads_mode = 'FIXED'
r.threads = 10
r.image_settings.file_format = 'PNG'
r.image_settings.color_mode = 'RGBA'
r.filepath = OUT
c = scene.cycles
c.samples = SAMPLES
c.use_denoising = True
c.max_bounces = 6
c.use_adaptive_sampling = True
c.adaptive_threshold = .02
scene.view_settings.view_transform = 'AgX'
try:
    scene.view_settings.look = 'AgX - Medium High Contrast'
except TypeError:
    pass
scene.view_settings.exposure = (.55 if DARK else .95) if WHAT == 'tile' else .25 if DARK else .15
bpy.ops.render.render(write_still=True)
im = bpy.data.images.load(OUT)
px = np.empty(SIZE * SIZE * 4, dtype=np.float32)
im.pixels.foreach_get(px)
px = px.reshape(SIZE, SIZE, 4)
u = np.abs(np.linspace(-1, 1, SIZE))
fade = np.clip((1 - u) / .3, 0, 1)
fade = fade * fade * (3 - 2 * fade)
g = np.linspace(-1, 1, SIZE)
rr = np.sqrt((g[None, :] / .98) ** 2 + ((g[:, None] + .28) / .72) ** 2)
m = np.clip((1 - rr) / .55, 0, 1)
m = m * m * (3 - 2 * m)
a = px[..., 3]
soft = a < .985
dim = px[..., :3].max(axis=2) < .02
shade = np.clip(a - .012, 0, 1) * m * .85
mix = np.clip((a - .8) / .185, 0, 1)
a[soft] = np.where(dim, shade, a * mix + shade * (1 - mix))[soft]
px[..., 3] = a
im.pixels.foreach_set(px.ravel())
im.filepath_raw = OUT
im.file_format = 'PNG'
im.save()
print('done', WHAT, MODE, STATE)
