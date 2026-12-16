"""Build the zero-pose station with Blender 3.3, no third-party add-ons required.

blender --background --factory-startup --python tools/build_station.py
Keep the CAD origins. The viewer binds each named part to its URDF visual.
"""
from pathlib import Path
import math
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[1] / 'models' / 'station'
# sRGB, metalness, roughness, texture finish
FINISHES = {
    'Hull': ('194677', .26, .59, 'paint'),
    'Deck': ('377c77', .26, .59, 'deck'),
    'Safety yellow': ('f6b829', .22, .46, 'paint'),
    'Drive shaft': ('41515a', .63, .46, 'cast'),
    'Rack': ('196799', .25, .42, 'paint'),
    'Cabinet': ('d6e0dd', .18, .39, 'paint'),
    'Rail bed': ('38495b', .41, .46, 'paint'),
    'Guideway': ('becbd2', .86, .24, 'brushed'),
    'Cutter oxide': ('af5133', .47, .56, 'oxide'),
    'Worn edge': ('887c70', .74, .46, 'cast'),
    'ER155 enamel': ('eff1f4', .08, .34, 'enamel'),
    'EFORT red': ('eb1631', .05, .33, 'enamel'),
    'Base casting': ('424449', .33, .53, 'paint'),
    'Motor': ('303136', .32, .42, 'paint'),
    'Wrist drive': ('75787b', .62, .34, 'brushed'),
    'Cable': ('171d24', .06, .61, 'rubber'),
    'Coupling': ('2497ab', .36, .33, 'paint'),
    'Gripper': ('c5ced2', .76, .32, 'brushed'),
    'Tooth': ('238456', .37, .49, 'cast'),
}

def noise(rng, size, nx, ny):
    """Smooth, periodic value noise at a given spatial frequency."""
    a = rng.uniform(-1, 1, (ny, nx))
    for n in (nx, ny):
        x = np.arange(size) * n / size
        lo = x.astype(int)
        f = x - lo
        t = f*f*(3-2*f)
        a = (a[:, lo]*(1-t) + a[:, (lo+1) % n]*t).T
    return a

def texture(name, pixels, linear=False):
    h, w, _ = pixels.shape
    img = bpy.data.images.new(name, width=w, height=h, alpha=False)
    img.colorspace_settings.name = 'Non-Color' if linear else 'sRGB'
    rgba = np.ones((h, w, 4), dtype='f')
    rgba[:, :, :3] = pixels.clip(0, 1)
    img.pixels.foreach_set(rgba.ravel())
    img.update()
    img.pack()
    return img

def finish_maps(name, rgb, finish):
    size = {'oxide': 768, 'deck': 512, 'cast': 384}.get(finish, 256)
    rng = np.random.default_rng(155)
    def field(n):
        return noise(rng, size, n, n)
    grain = field(size)
    patches = field(4)*.39 + field(11)*.3 + field(32)*.21 + field(90)*.15
    streaks = noise(rng, size, 120, 4)
    strength = {'paint': .085, 'cast': .20, 'rubber': .07, 'deck': .21,
                'enamel': .028,
                'brushed': .13, 'oxide': .43}[finish]
    signal = patches + grain*.26 + streaks*.12
    if finish == 'brushed':
        signal = noise(rng, size, 4, size) + grain*.18
    base = (np.array(list(bytes.fromhex(rgb))) / 255.)[None, None, :]
    color = base * (1 + strength * signal[:, :, None])
    if finish in ('cast', 'deck', 'oxide'):
        chips = np.clip((patches + grain*.22 + field(120)*.22 - .50)*5, 0, 1)
        color += chips[:, :, None] * (np.array([.52, .49, .42]) - color)*.56
    if finish == 'oxide':
        rust = np.clip((-signal - .17)*3., 0, 1)
        color = color * (1 - .66*rust[:, :, None]) + rust[:, :, None]*[.16, .085, .055]
    return texture(name, color)

def normal_map():
    rng = np.random.default_rng(42)
    bump = sum(noise(rng, 256, n, n) for n in (12, 31, 100, 256))
    dx, dy = [np.roll(bump, 1, i) - np.roll(bump, -1, i) for i in (1, 0)]
    normals = np.stack([dx, dy, np.full_like(dx, 4)], axis=2)
    normals /= np.linalg.norm(normals, axis=2, keepdims=True)
    return texture('Marine surface relief', normals*.5+.5, True)

def make_material(name, normal):
    rgb, metal, rough, finish = FINISHES[name]
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    shader = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    shader.inputs['Metallic'].default_value = metal
    shader.inputs['Roughness'].default_value = rough
    albedo = nodes.new('ShaderNodeTexImage')
    albedo.image = finish_maps(name, rgb, finish)
    links.new(albedo.outputs[0], shader.inputs['Base Color'])
    relief = nodes.new('ShaderNodeTexImage')
    relief.image = normal
    bump = nodes.new('ShaderNodeNormalMap')
    bump.inputs['Strength'].default_value = {
        'oxide': .87, 'cast': .46, 'deck': .32, 'brushed': .06,
    }.get(finish, .10)
    links.new(relief.outputs[0], bump.inputs['Color'])
    links.new(bump.outputs[0], shader.inputs['Normal'])
    return mat

def islands(faces, count):
    # Several unrelated welded structures share one STL.
    parent = np.arange(count)
    for a, b, c in faces:
        while parent[a] != a:
            a = parent[a]
        while parent[b] != b:
            b = parent[b]
        while parent[c] != c:
            c = parent[c]
        parent[a] = parent[b] = parent[c] = min(a, b, c)
    while np.any(parent != parent[parent]):
        parent = parent[parent]
    group = parent[faces[:, 0]]
    for label in np.unique(group):
        yield group == label

def materials(index, xyz, faces):
    """Classify in the viewer's Z-up frame (+X points out over the bow)."""
    tris = xyz[faces]
    x, y, z = tris.mean(axis=1).T
    out = np.full(len(faces), 'ER155 enamel', dtype=object)
    if index == 1:
        for mask in islands(faces, len(xyz)):
            lo = tris[mask].min(axis=(0, 1))
            hi = tris[mask].max(axis=(0, 1))
            if hi[2] > 10:  # bow hull and lifting gantry
                out[mask] = 'Hull'
                gantry = (tris[:, :, 2].max(axis=1) > 6.93) | (np.abs(y) > 7.51)
                out[mask & gantry] = 'Safety yellow'
                out[mask & (np.abs(z - 6.925) < .001)] = 'Deck'
            elif lo[0] < -10:
                out[mask] = 'Drive shaft'
            elif lo[1] > 5:
                out[mask] = 'Rack' if hi[0] > 4 else 'Cabinet'
                out[mask & (tris[:, :, 2].min(axis=1) > 1.36) & (z < 1.56)] = 'Rail bed'
            else:
                out[mask] = 'Safety yellow'
                top = (np.abs(z-.625) < .001) | (np.abs(z-5.625) < .001)
                out[mask & top] = 'Deck'
    elif index == 2:
        out[:] = 'Rail bed'
        out[z > 1.005] = 'Guideway'
    elif index in (3, 8):
        out[:] = 'Guideway'
    elif index == 4:
        # Exposed faces on the tips and the machined hub of the cutter.
        out[:] = 'Cutter oxide'
        radius = np.hypot(y, z - .94 - (x-4.3)*.108)
        out[(radius > 2.19) | (x > 6.30) | (radius < .76)] = 'Worn edge'
    elif index in (5, 6):
        out[:] = 'Motor'
    elif index in (15, 16, 17):
        out[:] = 'Cable'
    elif index == 9:
        # Both EFORT marks are reliefs in the CAD. Select their raised surfaces.
        # The outer (+X) cover has a shallow crown in both directions.
        a, b, c = (tris * 1000).transpose(2, 0, 1)
        crown = .000044*(b - 5585)**2 + .00016*(c - 3395)**2
        inside = (a < 3619.6) & (abs(b-5590) < 132) & (abs(c-3400) < 26)
        outside = (a + crown > 4022.7) & (abs(b-5577) < 132) & (abs(c-3395) < 27)
        out[(inside | outside).all(axis=1)] = 'EFORT red'
    elif index == 10:
        out[:] = 'Wrist drive'
    elif index in (11, 12):
        # J2 and J3 servo housings are fused to the painted castings in the STL.
        xmin, ymin, zmin = tris.min(axis=1).T
        ymax, zmax = tris.max(axis=1).T[1:]
        x0, z0 = (3.91, 2.005) if index == 11 else (3.727, 3.195)
        servo = ((xmin >= x0) & (ymin >= 3.975) & (ymax <= 4.207)
                 & (zmin >= z0-.106) & (zmax <= z0+.106))
        if index == 12:
            servo |= (xmin > 4.055) & (zmax <= 3.43) & (zmin > 3.29)
        out[servo] = 'Motor'
    elif index == 13:
        out[:] = 'Base casting'
    elif index == 18:
        for mask in islands(faces, len(xyz)):
            span = np.ptp(tris[mask], axis=(0, 1))
            if span[2] > .30:
                out[mask] = 'Coupling'
            elif span[0] > .35:
                out[mask] = 'Safety yellow'
            elif span[1] > .3:
                out[mask] = 'Motor'
            else:
                out[mask] = 'Gripper'
    elif index in (19, 29):
        out[:] = 'Gripper'
        for mask in islands(faces, len(xyz)):
            if tris[mask, :, 1].max() > 6.62:
                out[mask] = 'Motor'
    elif 20 <= index <= 28:
        out[:] = 'Tooth'
    return out

def build_part(scene, index, palette):
    path, = (ROOT / 'meshes').glob(f'part_{index:03d}_*.stl')
    record = [('normal', '3f'), ('vertices', '(3,3)f'), ('attr', 'u2')]
    stl = np.fromfile(path, dtype=record, offset=84)
    verts, indices = np.unique(stl['vertices'].reshape(-1, 3), axis=0, return_inverse=True)
    verts *= .001
    faces = indices.reshape(-1, 3)
    # Some exported STL triangles repeat a vertex. Remove these *before*
    # computing split normals so Blender's glTF validation cannot shift loops.
    keys = np.sort(faces, axis=1)
    _, first = np.unique(keys, axis=0, return_index=True)
    first.sort()
    faces = faces[first[(np.diff(keys[first], axis=1) > 0).all(axis=1)]]
    mesh = bpy.data.meshes.new(path.stem[:8])
    mesh.from_pydata(verts.tolist(), [], faces.tolist())
    mesh.update()
    obj = bpy.data.objects.new(mesh.name, mesh)
    scene.collection.objects.link(obj)
    xyz = verts[:, [1, 0, 2]] * [1, -1, 1]
    labels = materials(index, xyz, faces)
    names, slots = np.unique(labels, return_inverse=True)
    for name in names:
        mesh.materials.append(palette[name])
    mesh.polygons.foreach_set('material_index', slots.astype('i'))
    mesh.polygons.foreach_set('use_smooth', np.ones(len(faces), dtype=bool))
    mesh.use_auto_smooth = True
    mesh.auto_smooth_angle = math.radians(32)
    # World-size box projection, vertical grain on both sides of the deck.
    tris = xyz[faces]
    normals = np.cross(tris[:, 1]-tris[:, 0], tris[:, 2]-tris[:, 0])
    axis = np.abs(normals).argmax(axis=1)
    uv = tris[:, :, [0, 1]].copy()
    for a, plane in [(0, [1, 2]), (1, [0, 2])]:
        uv[axis == a] = tris[axis == a][:, :, plane]
    size = 2.7 if index == 1 else 1.5 if index == 4 else .55
    uv /= size
    layer = mesh.uv_layers.new()
    layer.data.foreach_set('uv', uv.astype('f').ravel())
    mesh.update()
    return obj

def occlusion(mesh):
    # Bake local crevices only. Inter-part shadows have to follow the moving arm.
    bvh = BVHTree.FromPolygons([v.co for v in mesh.vertices],
                              [p.vertices for p in mesh.polygons], all_triangles=True)
    rays = []
    for i in range(16):
        h = 1 - (2*i+1) / 16
        r = math.sqrt(1-h*h)
        rays.append(Vector((r*math.cos(2.4*i), r*math.sin(2.4*i), h)))
    ao = np.ones(len(mesh.vertices))
    for v in mesh.vertices:
        n = v.normal
        origin = v.co + n*.0003
        shade = 0
        for ray in rays:
            weight = n.dot(ray)
            if weight > .05:
                d = bvh.ray_cast(origin, ray, .12)[3]
                if d is not None:
                    shade += weight * (1-d/.12)
        ao[v.index] = max(.32, 1 - shade*.15)
    idx = np.empty(len(mesh.loops), 'i')
    mesh.loops.foreach_get('vertex_index', idx)
    colors = np.ones((len(mesh.loops), 4), 'f')
    colors[:, :3] = ao[idx, None]
    mesh.vertex_colors.new(name='Crevice').data.foreach_set('color', colors.ravel())

def build():
    # Use a dedicated scene and only remove data created by this invocation.
    old_scene = bpy.context.window.scene
    scene = bpy.data.scenes.new('CSD export')
    bpy.context.window.scene = scene
    palette = {}
    try:
        relief = normal_map()
        for name in FINISHES:
            palette[name] = make_material(name, relief)
        for i in range(1, 30):
            obj = build_part(scene, i, palette)
            assert obj.name == f'part_{i:03d}', 'Run from a fresh Blender file'
            if i not in (1, 2, 3):
                occlusion(obj.data)
        bpy.ops.export_scene.gltf(
            filepath=str(ROOT / 'station.glb'), export_format='GLB',
            use_active_scene=True, export_yup=True, export_animations=False,
            export_texcoords=True, export_normals=True, export_colors=True,
            export_materials='EXPORT', export_image_format='AUTO')
    finally:
        bpy.context.window.scene = old_scene
        meshes = [obj.data for obj in scene.objects]
        for obj in list(scene.objects):
            bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.scenes.remove(scene)
        for mesh in meshes:
            bpy.data.meshes.remove(mesh)
        for mat in palette.values():
            images = [node.image for node in mat.node_tree.nodes if node.type == 'TEX_IMAGE']
            bpy.data.materials.remove(mat)
            for image in images:
                if not image.users:
                    bpy.data.images.remove(image)

if __name__ == '__main__':
    build()
