"""Procedurally build a custom 6-DOF articulated robot arm in Blender 4.5.

Generates 1024x1024 PBR textures, builds COL_Visual and COL_Collision
collections, exports per-link OBJ/MTL and STL meshes, saves .blend and .usd,
and renders 3 QA views.
"""

import math
import os
import bpy
import numpy as np


BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEX_DIR = os.path.join(BASE_DIR, "textures")
VIS_DIR = os.path.join(BASE_DIR, "meshes", "visual")
COL_DIR = os.path.join(BASE_DIR, "meshes", "collision")
REPO_ROOT = os.path.dirname(os.path.dirname(BASE_DIR))
RENDER_DIR = os.path.join(REPO_ROOT, "doc", "assets", "e2e-verification")

BLEND_PATH = "/tmp/custom_arm.blend"
USD_PATH = "/tmp/custom_arm_blender.usd"


def ensure_dirs():
    for d in (TEX_DIR, VIS_DIR, COL_DIR, RENDER_DIR):
        os.makedirs(d, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    return scene


def get_or_create_collection(name, parent=None):
    if name in bpy.data.collections:
        return bpy.data.collections[name]
    col = bpy.data.collections.new(name)
    if parent is None:
        bpy.context.scene.collection.children.link(col)
    else:
        parent.children.link(col)
    return col


def save_rgba_texture(name, rgba_array):
    """Save a (1024, 1024, 4) float32 numpy array as a PNG in TEX_DIR."""
    h, w, _ = rgba_array.shape
    img = bpy.data.images.new(name, width=w, height=h, alpha=True)
    img.pixels.foreach_set(rgba_array.ravel())
    path = os.path.join(TEX_DIR, f"{name}.png")
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    return path


def generate_textures():
    """Generate 1024x1024 procedural PBR PNG textures."""
    size = 1024
    rng = np.random.default_rng(42)

    # 1. Brushed titanium metallic
    y_idx, x_idx = np.mgrid[0:size, 0:size]
    streak = rng.normal(0.0, 0.04, (size, 1))
    fine = rng.normal(0.0, 0.015, (size, size))
    base_val = np.clip(0.56 + streak + fine, 0.38, 0.72)
    titanium = np.zeros((size, size, 4), dtype=np.float32)
    titanium[..., 0] = base_val * 0.96
    titanium[..., 1] = base_val * 0.98
    titanium[..., 2] = base_val * 1.02
    titanium[..., 3] = 1.0
    tex_titanium = save_rgba_texture("brushed_titanium", titanium)

    # 2. Carbon-fiber weave
    cell = 16
    u = (x_idx % cell) / float(cell)
    v = (y_idx % cell) / float(cell)
    diag = ((x_idx // cell) + (y_idx // cell)) % 2
    weave = np.where(diag == 0, np.sin(u * math.pi), np.sin(v * math.pi))
    cf_val = np.clip(0.07 + 0.09 * weave, 0.04, 0.20)
    carbon = np.zeros((size, size, 4), dtype=np.float32)
    carbon[..., 0] = cf_val
    carbon[..., 1] = cf_val
    carbon[..., 2] = cf_val * 1.08
    carbon[..., 3] = 1.0
    tex_carbon = save_rgba_texture("carbon_fiber", carbon)

    # 3. Panel seams
    seams = np.full((size, size, 4), 0.75, dtype=np.float32)
    seams[..., 3] = 1.0
    for pos in (128, 384, 640, 896):
        seams[pos - 3 : pos + 3, :, :3] = 0.18
        seams[:, pos - 3 : pos + 3, :3] = 0.18
    tex_seams = save_rgba_texture("panel_seams", seams)

    # 4. Safety-orange (#FF6A00) directional stripe band
    orange = np.zeros((size, size, 4), dtype=np.float32)
    stripe = ((x_idx + y_idx) // 64) % 2 == 0
    orange[..., 0] = np.where(stripe, 1.0, 0.12)
    orange[..., 1] = np.where(stripe, 0.415, 0.12)
    orange[..., 2] = np.where(stripe, 0.0, 0.13)
    orange[..., 3] = 1.0
    tex_orange = save_rgba_texture("safety_orange_band", orange)

    # 5. Electric-cyan (#00D4FF) directional stripe band
    cyan = np.zeros((size, size, 4), dtype=np.float32)
    stripe_c = ((x_idx - y_idx) // 64) % 2 == 0
    cyan[..., 0] = np.where(stripe_c, 0.0, 0.10)
    cyan[..., 1] = np.where(stripe_c, 0.831, 0.11)
    cyan[..., 2] = np.where(stripe_c, 1.0, 0.14)
    cyan[..., 3] = 1.0
    tex_cyan = save_rgba_texture("electric_cyan_band", cyan)

    return {
        "titanium": tex_titanium,
        "carbon": tex_carbon,
        "seams": tex_seams,
        "orange": tex_orange,
        "cyan": tex_cyan,
    }


def make_pbr_material(name, tex_path, metallic=0.8, roughness=0.32):
    """Create a UsdPreviewSurface-compatible Principled BSDF material."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()

    out = nodes.new("ShaderNodeOutputMaterial")
    out.location = (400, 0)

    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (100, 0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex_node = nodes.new("ShaderNodeTexImage")
    tex_node.location = (-250, 0)
    tex_node.image = bpy.data.images.load(tex_path, check_existing=True)
    links.new(tex_node.outputs["Color"], bsdf.inputs["Base Color"])

    return mat


def make_collision_material():
    mat = bpy.data.materials.new(name="CollisionProxyMat")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf is not None:
        bsdf.inputs["Base Color"].default_value = (0.15, 0.75, 0.95, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.55
        bsdf.inputs["Metallic"].default_value = 0.1
    return mat


def link_to_collection(obj, col):
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)


def apply_scale_and_uv(obj, do_uv=True):
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    if do_uv and obj.type == "MESH" and len(obj.data.polygons) > 0:
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(angle_limit=math.radians(66.0), island_margin=0.02)
        bpy.ops.object.mode_set(mode="OBJECT")
    obj.select_set(False)


def add_bevel(obj, width=0.004, segments=2):
    mod = obj.modifiers.new(name="Bevel", type="BEVEL")
    mod.width = width
    mod.segments = segments
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.modifier_apply(modifier=mod.name)
    obj.select_set(False)


def join_objects(objs, name, col):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    joined = bpy.context.active_object
    joined.name = name
    link_to_collection(joined, col)
    apply_scale_and_uv(joined, do_uv=True)
    return joined


def create_cylinder(name, radius, height, z_center, mat, segs=32):
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=segs, radius=radius, depth=height, location=(0.0, 0.0, z_center)
    )
    obj = bpy.context.active_object
    obj.name = name
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


def create_box(name, sx, sy, sz, loc, mat):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = (sx, sy, sz)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


def build_arm(mats, col_vis, col_col, col_mat):
    """Build 7 physical links + ee_link in COL_Visual and COL_Collision."""
    # Link origins in world Z (meters):
    # base_link: 0.00..0.14
    # link_1:    0.14..0.28 (h=0.14)
    # link_2:    0.28..0.66 (h=0.38)
    # link_3:    0.66..0.98 (h=0.32)
    # link_4:    0.98..1.10 (h=0.12)
    # link_5:    1.10..1.20 (h=0.10)
    # link_6:    1.20..1.32 (h=0.12)
    specs = [
        ("base_link", 0.00, 0.14, 0.11, mats["titanium"], mats["orange"]),
        ("link_1", 0.14, 0.14, 0.085, mats["carbon"], mats["cyan"]),
        ("link_2", 0.28, 0.38, 0.068, mats["titanium"], mats["orange"]),
        ("link_3", 0.66, 0.32, 0.056, mats["carbon"], mats["cyan"]),
        ("link_4", 0.98, 0.12, 0.048, mats["titanium"], mats["orange"]),
        ("link_5", 1.10, 0.10, 0.042, mats["carbon"], mats["cyan"]),
    ]

    vis_objs = {}
    col_objs = {}

    for name, z0, h, rad, body_mat, band_mat in specs:
        parts = []
        # Main body
        body = create_cylinder(f"{name}_body", rad, h * 0.86, h * 0.5, body_mat)
        add_bevel(body, width=0.003, segments=2)
        parts.append(body)

        # Joint collar / accent band
        collar = create_cylinder(
            f"{name}_collar", rad * 1.12, h * 0.18, h * 0.12, band_mat
        )
        add_bevel(collar, width=0.002, segments=2)
        parts.append(collar)

        # Cabling ring
        ring = create_cylinder(
            f"{name}_ring", rad * 1.07, 0.014, h * 0.82, mats["seams"]
        )
        parts.append(ring)

        # Motor housing on pitch/yaw links
        if name in ("link_1", "link_2", "link_3", "link_5"):
            motor = create_box(
                f"{name}_motor",
                rad * 1.1,
                rad * 1.9,
                rad * 1.1,
                (0.0, 0.0, h * 0.14),
                mats["seams"],
            )
            add_bevel(motor, width=0.003, segments=2)
            parts.append(motor)

        vis = join_objects(parts, f"{name}_vis", col_vis)
        vis.location = (0.0, 0.0, z0)
        vis_objs[name] = (vis, z0)

        # Collision proxy
        c_proxy = create_cylinder(f"{name}_col", rad * 1.08, h, h * 0.5, col_mat, segs=16)
        link_to_collection(c_proxy, col_col)
        apply_scale_and_uv(c_proxy, do_uv=False)
        c_proxy.location = (0.0, 0.0, z0)
        col_objs[name] = (c_proxy, z0)

    # link_6: flange roll Z + twin parallel gripper fingers (0..0.12m)
    l6_parts = [
        create_cylinder("l6_flange", 0.042, 0.035, 0.0175, mats["titanium"]),
        create_box("l6_palm", 0.095, 0.042, 0.025, (0.0, 0.0, 0.047), mats["carbon"]),
        create_box("l6_finger_l", 0.016, 0.024, 0.062, (-0.035, 0.0, 0.089), mats["orange"]),
        create_box("l6_finger_r", 0.016, 0.024, 0.062, (0.035, 0.0, 0.089), mats["orange"]),
    ]
    for p in l6_parts:
        add_bevel(p, width=0.002, segments=2)
    l6_vis = join_objects(l6_parts, "link_6_vis", col_vis)
    l6_vis.location = (0.0, 0.0, 1.20)
    vis_objs["link_6"] = (l6_vis, 1.20)

    l6_col = create_box("link_6_col", 0.10, 0.05, 0.12, (0.0, 0.0, 0.06), col_mat)
    link_to_collection(l6_col, col_col)
    apply_scale_and_uv(l6_col, do_uv=False)
    l6_col.location = (0.0, 0.0, 1.20)
    col_objs["link_6"] = (l6_col, 1.20)

    # ee_link Empty at gripper tip (z = 1.32m)
    bpy.ops.object.empty_add(type="PLAIN_AXES", radius=0.04, location=(0.0, 0.0, 1.32))
    ee_empty = bpy.context.active_object
    ee_empty.name = "ee_link"
    link_to_collection(ee_empty, col_vis)

    return vis_objs, col_objs


def export_meshes(vis_objs, col_objs):
    """Export per-link OBJ/MTL and STL in link-local coordinates."""
    bpy.ops.object.select_all(action="DESELECT")

    for name, (obj, z0) in vis_objs.items():
        obj.location = (0.0, 0.0, 0.0)
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        out_obj = os.path.join(VIS_DIR, f"{name}.obj")
        bpy.ops.wm.obj_export(
            filepath=out_obj,
            export_selected_objects=True,
            export_materials=True,
            forward_axis="Y",
            up_axis="Z",
        )
        obj.select_set(False)
        obj.location = (0.0, 0.0, z0)

    for name, (obj, z0) in col_objs.items():
        obj.location = (0.0, 0.0, 0.0)
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        out_stl = os.path.join(COL_DIR, f"{name}_col.stl")
        bpy.ops.wm.stl_export(
            filepath=out_stl,
            export_selected_objects=True,
            forward_axis="Y",
            up_axis="Z",
        )
        obj.select_set(False)
        obj.location = (0.0, 0.0, z0)


def setup_lighting_and_camera(scene):
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg is not None:
        bg.inputs["Color"].default_value = (0.06, 0.07, 0.09, 1.0)
        bg.inputs["Strength"].default_value = 1.2

    # Key light
    bpy.ops.object.light_add(type="AREA", location=(2.2, -2.0, 2.4))
    key = bpy.context.active_object
    key.data.energy = 280.0
    key.data.size = 1.5
    key.rotation_euler = (math.radians(52), 0.0, math.radians(42))

    # Fill light
    bpy.ops.object.light_add(type="AREA", location=(-2.0, -1.6, 1.6))
    fill = bpy.context.active_object
    fill.data.energy = 120.0
    fill.data.size = 2.0
    fill.rotation_euler = (math.radians(65), 0.0, math.radians(-50))

    # Rim light
    bpy.ops.object.light_add(type="AREA", location=(0.0, 2.2, 2.2))
    rim = bpy.context.active_object
    rim.data.energy = 180.0
    rim.data.size = 1.2
    rim.rotation_euler = (math.radians(-55), 0.0, 0.0)

    # Camera
    bpy.ops.object.camera_add(location=(1.65, -1.65, 1.05))
    cam = bpy.context.active_object
    scene.camera = cam
    return cam


def point_camera_at(cam, target):
    direction = (
        target[0] - cam.location.x,
        target[1] - cam.location.y,
        target[2] - cam.location.z,
    )
    rot_quat = bpy.data.objects[cam.name].matrix_world.to_quaternion()
    del rot_quat
    import mathutils

    vec = mathutils.Vector(direction)
    cam.rotation_euler = vec.to_track_quat("-Z", "Y").to_euler()


def render_qa_views(scene, cam, col_vis, col_col):
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.image_settings.file_format = "PNG"

    # 02a: 3/4 hero render
    col_vis.hide_render = False
    col_col.hide_render = True
    cam.location = (1.55, -1.55, 1.05)
    point_camera_at(cam, (0.0, 0.0, 0.66))
    scene.render.filepath = os.path.join(RENDER_DIR, "02a_blender_visual_hero.png")
    bpy.ops.render.render(write_still=True)

    # 02b: side profile & textured joint closeup
    cam.location = (0.95, -0.25, 0.88)
    point_camera_at(cam, (0.0, 0.0, 0.78))
    scene.render.filepath = os.path.join(RENDER_DIR, "02b_blender_side_closeup.png")
    bpy.ops.render.render(write_still=True)

    # 02c: COL_Collision proxies render
    col_vis.hide_render = True
    col_col.hide_render = False
    cam.location = (1.55, -1.55, 1.05)
    point_camera_at(cam, (0.0, 0.0, 0.66))
    scene.render.filepath = os.path.join(RENDER_DIR, "02c_blender_collision_proxies.png")
    bpy.ops.render.render(write_still=True)

    # Restore visual visibility for saved .blend
    col_vis.hide_render = False
    col_col.hide_render = True


def main():
    ensure_dirs()
    scene = clear_scene()
    tex_paths = generate_textures()

    mats = {
        "titanium": make_pbr_material("BrushedTitanium", tex_paths["titanium"], 0.88, 0.28),
        "carbon": make_pbr_material("CarbonFiber", tex_paths["carbon"], 0.25, 0.35),
        "seams": make_pbr_material("PanelSeams", tex_paths["seams"], 0.70, 0.40),
        "orange": make_pbr_material("SafetyOrangeBand", tex_paths["orange"], 0.35, 0.30),
        "cyan": make_pbr_material("ElectricCyanBand", tex_paths["cyan"], 0.35, 0.30),
    }
    col_mat = make_collision_material()

    col_vis = get_or_create_collection("COL_Visual")
    col_col = get_or_create_collection("COL_Collision")

    vis_objs, col_objs = build_arm(mats, col_vis, col_col, col_mat)
    export_meshes(vis_objs, col_objs)

    cam = setup_lighting_and_camera(scene)
    render_qa_views(scene, cam, col_vis, col_col)

    bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH)
    bpy.ops.wm.usd_export(filepath=USD_PATH, export_materials=True)


if __name__ == "__main__":
    main()
