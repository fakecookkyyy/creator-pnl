# Renders the built-in backgrounds: a broken object with lightning, one per theme.
# Run: blender -b --factory-startup -P art/render.py -- THEME out.png [samples]
# Then art/build.sh adds the glow and saves the JPG.
import bpy, bmesh, sys, math, random
from mathutils import Vector, Matrix, Euler

args = sys.argv[sys.argv.index('--') + 1:]
theme, out = args[0], args[1]
samples = int(args[2]) if len(args) > 2 else 64

# shell = metal, inside = glowing break, light = lamps, arc/hot = lightning halo and core
THEMES = {
    'shatter': dict(shell=(0.20, 0.016, 0.026), inside=(1.0, 0.004, 0.02), light=(1.0, 0.16, 0.18), arc=(1.0, 0.10, 0.13), hot=(1.0, 0.62, 0.6), seed=11),
    'arrow': dict(shell=(0.012, 0.17, 0.10), inside=(0.0, 0.75, 0.35), light=(0.16, 1.0, 0.62), arc=(0.06, 1.0, 0.55), hot=(0.6, 1.0, 0.82), seed=5),
    'coins': dict(shell=(0.86, 0.56, 0.11), inside=(1.0, 0.45, 0.02), light=(1.0, 0.80, 0.46), arc=(1.0, 0.58, 0.10), hot=(1.0, 0.86, 0.56), seed=23),
    'diamond': dict(shell=(0.10, 0.34, 0.52), inside=(0.02, 0.50, 1.0), light=(0.40, 0.80, 1.0), arc=(0.10, 0.62, 1.0), hot=(0.70, 0.93, 1.0), seed=31),
    'crown': dict(shell=(0.13, 0.03, 0.30), inside=(0.42, 0.04, 1.0), light=(0.60, 0.32, 1.0), arc=(0.50, 0.14, 1.0), hot=(0.86, 0.72, 1.0), seed=47),
}
T = THEMES[theme]
random.seed(T['seed'])
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def material(name, color=(0, 0, 0), metal=0.0, rough=0.5, glow=None, power=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    node = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    node.inputs['Base Color'].default_value = (*color, 1)
    node.inputs['Metallic'].default_value = metal
    node.inputs['Roughness'].default_value = rough
    if glow:
        node.inputs['Emission Color'].default_value = (*glow, 1)
        node.inputs['Emission Strength'].default_value = power
    return mat


shell = material('shell', T['shell'], 0.9, 0.2 if theme == 'diamond' else 0.34)
inside = material('inside', tuple(c * 0.35 for c in T['inside']), 0.2, 0.5, T['inside'], 0.35)
bolt = material('bolt', T['hot'], 0, 0.4, T['arc'], 9)
core = material('core', (1, 1, 1), 0, 0.4, T['hot'], 16)

rig = bpy.data.objects.new('rig', None)
scene.collection.objects.link(rig)


def add(bm, shift=(0, 0, 0), turn=(0, 0, 0), bevel=0.028):
    mesh = bpy.data.meshes.new('part')
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(shell)
    mesh.materials.append(inside)
    obj = bpy.data.objects.new('part', mesh)
    scene.collection.objects.link(obj)
    center = sum((v.co for v in mesh.vertices), Vector()) / len(mesh.vertices)
    mesh.transform(Matrix.Translation(-center))
    obj.location = center + Vector(shift)
    obj.rotation_euler = Euler(turn)
    obj.parent = rig
    mod = obj.modifiers.new('bevel', 'BEVEL')
    mod.width = bevel
    mod.segments = 3
    return obj


def extrude(outline, depth):
    bm = bmesh.new()
    front = [bm.verts.new((x, y, depth)) for x, y in outline]
    back = [bm.verts.new((x, y, -depth)) for x, y in outline]
    bm.faces.new(front)
    bm.faces.new(back[::-1])
    for i in range(len(outline)):
        j = (i + 1) % len(outline)
        bm.faces.new((front[i], back[i], back[j], front[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


# Cut a shape into slabs with tilted planes, then push and turn each slab.
def shatter(make, cuts, moves, bevel=0.028):
    for index in range(len(cuts) + 1):
        bm = make()

        def cut(which, keep_below):
            y, tilt = cuts[which]
            normal = Vector((math.sin(tilt), math.cos(tilt), 0.22 * (-1) ** which)).normalized()
            geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
            result = bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, y, 0), plane_no=normal,
                                            clear_outer=keep_below, clear_inner=not keep_below)
            edges = [e for e in result['geom_cut'] if isinstance(e, bmesh.types.BMEdge)]
            filled = bmesh.ops.triangle_fill(bm, edges=edges, use_beauty=True)
            for face in filled['geom']:
                if isinstance(face, bmesh.types.BMFace):
                    face.material_index = 1

        if index > 0:
            cut(index - 1, True)
        if index < len(cuts):
            cut(index, False)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        shift, turn = moves[index]
        add(bm, shift, turn, bevel)


MOVES = [((-0.10, 0.25, 0.06), (0.10, -0.12, 0.10)), ((0.07, 0.11, -0.05), (-0.06, 0.08, -0.035)),
         ((-0.05, 0.0, 0.07), (0.05, -0.05, 0.02)), ((0.09, -0.12, -0.04), (-0.07, 0.10, -0.05)),
         ((-0.08, -0.27, 0.07), (0.12, -0.10, 0.11))]
turn, scale, place = (0.16, 0.50, -0.10), 0.9, (1.62, 0, 0)

if theme == 'shatter':
    shape = [(-1.25, 1.55), (-1.25, -1.55), (1.5, 0.0)]
    shatter(lambda: extrude(shape, 0.46), [(0.86, 0.20), (0.22, -0.16), (-0.38, 0.14), (-0.98, -0.18)], MOVES)

elif theme == 'arrow':
    shape = [(0, 1.85), (-1.35, 0.35), (-0.58, 0.35), (-0.58, -1.75), (0.58, -1.75), (0.58, 0.35), (1.35, 0.35)]
    shatter(lambda: extrude(shape, 0.46), [(0.98, 0.16), (0.12, -0.14), (-0.52, 0.18), (-1.14, -0.2)], MOVES)
    turn = (0.20, 0.52, -0.16)

elif theme == 'crown':
    shape = [(-1.35, -1.0), (-1.55, 0.85), (-0.78, 0.0), (0, 1.35), (0.78, 0.0), (1.55, 0.85), (1.35, -1.0)]
    shatter(lambda: extrude(shape, 0.40), [(0.40, 0.14), (-0.22, -0.12), (-0.66, 0.12)],
            [((-0.05, 0.20, 0.06), (0.08, -0.08, 0.05)), ((0.06, 0.07, -0.05), (-0.05, 0.08, -0.03)),
             ((-0.05, -0.08, 0.06), (0.05, -0.06, 0.03)), ((0.06, -0.24, -0.02), (0.08, 0.10, -0.06))])
    for x, y in ((-1.62, 1.28), (-0.02, 1.80), (1.60, 1.27)):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.21, location=(x, y, 0))
        gem = bpy.context.object
        gem.data.materials.append(inside)
        gem.rotation_euler = (0.4, 0.3, 0.2)
        gem.parent = rig
    turn, scale = (0.24, 0.46, -0.10), 0.80

elif theme == 'diamond':
    def gem():
        bm = bmesh.new()
        ring = lambda n, r, y, off: [bm.verts.new((math.cos((i + off) / n * math.tau) * r, y,
                                                   math.sin((i + off) / n * math.tau) * r)) for i in range(n)]
        ring(8, 0.86, 1.02, 0.5)
        ring(8, 1.28, 0.74, 0)
        ring(8, 1.52, 0.40, 0.5)
        ring(8, 0.80, -0.62, 0)
        bm.verts.new((0, -1.62, 0))
        bmesh.ops.convex_hull(bm, input=bm.verts[:])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        return bm
    shatter(gem, [(0.42, 0.12), (-0.12, -0.16), (-0.76, 0.16)],
            [((-0.08, 0.24, 0.05), (0.14, -0.1, 0.10)), ((0.07, 0.07, -0.04), (-0.05, 0.12, -0.04)),
             ((-0.06, -0.08, 0.06), (0.06, -0.08, 0.05)), ((0.05, -0.28, 0.02), (0.1, 0.1, -0.12))], 0.014)
    turn, scale = (0.34, 0.30, -0.14), 0.86

elif theme == 'coins':
    def coin(radius=1.12, thick=0.20):
        bm = bmesh.new()
        profile = [(0, thick * 0.62), (radius * 0.70, thick * 0.62), (radius * 0.75, thick), (radius, thick),
                   (radius, -thick), (radius * 0.75, -thick), (radius * 0.70, -thick * 0.62), (0, -thick * 0.62)]
        n = 72
        rings = [[bm.verts.new((math.cos(i / n * math.tau) * r, y, math.sin(i / n * math.tau) * r)) for i in range(n)]
                 for r, y in profile[1:-1]]
        for a, b in zip(rings, rings[1:]):
            for i in range(n):
                j = (i + 1) % n
                bm.faces.new((a[i], a[j], b[j], b[i])).smooth = True
        for edge in bm.edges:
            # Only the round sides blend, the rims stay crisp.
            edge.smooth = abs(edge.verts[0].co.y - edge.verts[1].co.y) > 1e-5
        bm.faces.new(rings[0])
        bm.faces.new(rings[-1][::-1])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        return bm
    tilt = [(0.10, 0.10), (-0.16, -0.12), (0.12, 0.20), (-0.08, -0.22), (0.28, 0.30)]
    for i, (a, b) in enumerate(tilt):
        y = -1.52 + i * 0.72 + (0.12 if i == 4 else 0)
        x = (-0.06, 0.12, -0.12, 0.10, -0.14)[i]
        if i in (1, 3):
            for side in (1, -1):
                bm = coin()
                geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
                cut = bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0.1, 0, 0), plane_no=(1, 0.3, 0.35),
                                             clear_outer=side > 0, clear_inner=side < 0)
                edges = [e for e in cut['geom_cut'] if isinstance(e, bmesh.types.BMEdge)]
                for face in bmesh.ops.triangle_fill(bm, edges=edges, use_beauty=True)['geom']:
                    if isinstance(face, bmesh.types.BMFace):
                        face.material_index = 1
                add(bm, (x - side * 0.13, y + side * 0.05, 0), (a, 0, b - side * 0.10), 0.012)
        else:
            add(coin(), (x, y, 0), (a, 0, b), 0.012)
    turn, scale, place = (0.42, 0.0, -0.10), 0.84, (1.66, -0.16, 0)

rig.location = place
rig.scale = (scale,) * 3
rig.rotation_euler = Euler(turn)


# Lightning: jagged tapering lines with a hot core, plus side branches.
def lightning(start, end, width, steps=9, wild=0.2, branches=2):
    start, end = Vector(start), Vector(end)
    along = end - start
    points = [start]
    for i in range(1, steps):
        jolt = Vector((random.uniform(-1, 1), random.uniform(-1, 1), random.uniform(-0.6, 0.6))) * wild
        points.append(start + along * (i / steps) + jolt)
    points.append(end)
    for mat, size in ((bolt, 1.0), (core, 0.42)):
        curve = bpy.data.curves.new('bolt', 'CURVE')
        curve.dimensions = '3D'
        curve.bevel_depth = width * size
        curve.bevel_resolution = 1
        line = curve.splines.new('POLY')
        line.points.add(len(points) - 1)
        for i, p in enumerate(points):
            line.points[i].co = (p.x, p.y, p.z + (0.02 if mat is core else 0), 1)
            line.points[i].radius = max(0.05, min(1, 0.25 + i * 0.6) * (1 - (i / (len(points) - 1)) ** 1.4))
        curve.materials.append(mat)
        scene.collection.objects.link(bpy.data.objects.new('bolt', curve))
    for _ in range(branches):
        at = random.randint(2, steps - 2)
        side = Vector((random.uniform(-1, 1), random.uniform(-0.9, 0.2), random.uniform(-0.4, 0.4))).normalized()
        lightning(points[at], points[at] + side * along.length * random.uniform(0.18, 0.34), width * 0.5, 5, wild * 0.5, 0)


# The top right stays clear, because the name goes there.
lightning((0.75, 3.4, 0.9), (1.15, 0.95, 0.95), 0.036, 12, 0.11, 2)
lightning((1.15, 0.95, 0.97), (1.55, -0.75, 1.0), 0.020, 12, 0.10, 3)
lightning((4.6, 2.0, -0.9), (2.6, 0.35, -0.7), 0.028, 12, 0.12, 1)
lightning((0.2, 2.0, -0.9), (0.45, -1.9, -0.8), 0.018, 15, 0.13, 3)
lightning((3.9, 0.2, -0.8), (3.0, -2.6, -0.6), 0.022, 13, 0.14, 3)
lightning((1.3, -1.3, -0.5), (2.2, -3.2, -0.2), 0.026, 11, 0.13, 3)

# Small shards thrown off the break.
for _ in range(46):
    bpy.ops.mesh.primitive_cone_add(vertices=3, radius1=1, depth=1.4)
    shard = bpy.context.object
    size = random.uniform(0.010, 0.048)
    shard.scale = (size, size * random.uniform(0.5, 1.6), size)
    angle, reach = random.uniform(0, math.tau), random.uniform(1.1, 2.4)
    shard.location = (1.75 + math.cos(angle) * reach, math.sin(angle) * reach, random.uniform(-0.8, 1.1))
    shard.rotation_euler = [random.uniform(0, 6) for _ in range(3)]
    shard.data.materials.append(shell if random.random() < 0.7 else inside)


def area(location, size, power, depth=1.0):
    light = bpy.data.lights.new('area', 'AREA')
    # A deeper color for the side and back lamps.
    light.energy, light.size, light.color = power, size, [c ** depth for c in T['light']]
    obj = bpy.data.objects.new('area', light)
    obj.location = location
    obj.rotation_euler = (Vector((1.75, 0, 0)) - Vector(location)).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(obj)


dim = {'coins': 0.42, 'diamond': 0.55}.get(theme, 1.0)
area((-2.2, 3.4, 3.6), 1.5, 620 * dim)
area((5.2, 2.6, 1.0), 1.0, 460 * dim, 1.6)
area((2.2, -4.2, 1.6), 2.4, 170 * dim, 1.8)
area((1.2, 1.2, 5.5), 3.0, 210 * dim)
area((1.8, 0.5, -4.0), 3.0, 300 * dim, 1.8)

world = bpy.data.worlds.new('world')
scene.world = world
world.use_nodes = True
back = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')
back.inputs[0].default_value = (*[0.0012 + c * 0.0024 for c in T['inside']], 1)

camera = bpy.data.cameras.new('camera')
camera.lens = 50
cam = bpy.data.objects.new('camera', camera)
cam.location = (0, 0, 8.4)
scene.collection.objects.link(cam)
scene.camera = cam

scene.render.engine = 'CYCLES'
scene.cycles.samples = samples
scene.cycles.use_denoising = True
try:
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'METAL'
    prefs.get_devices()
    for device in prefs.devices:
        device.use = True
    scene.cycles.device = 'GPU'
except Exception as error:
    print('CPU render:', error)
scene.render.resolution_x, scene.render.resolution_y = 1440, 960
scene.view_settings.view_transform = 'AgX'
scene.render.filepath = out
bpy.ops.render.render(write_still=True)
