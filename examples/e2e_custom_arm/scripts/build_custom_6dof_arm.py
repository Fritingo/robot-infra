"""Build a continuous, zero-gap 6-DOF textured robot arm in Blender 4.5 from spec/robot_spec.yaml."""

from __future__ import annotations

import math
import os
from pathlib import Path

import bmesh
import bpy
import mathutils

try:
    import yaml
except ImportError:
    yaml = None

SCRIPT_DIR = Path(__file__).resolve().parent
BASE_DIR = SCRIPT_DIR.parent
SPEC_PATH = BASE_DIR / "spec" / "robot_spec.yaml"
PKG_DIR = BASE_DIR / "ros2_ws" / "src" / "custom_arm_moveit_config"
TEX_DIR = BASE_DIR / "textures"
VIS_DIR = PKG_DIR / "meshes" / "visual"
COL_DIR = PKG_DIR / "meshes" / "collision"
URDF_OUT = PKG_DIR / "urdf" / "custom_arm.urdf"
BLEND_PATH = Path("/tmp/e2e_custom_arm.blend")
USD_PATH = Path("/tmp/e2e_custom_arm.usd")
RENDER_DIR = Path(
    os.environ.get(
        "E2E_RENDER_DIR",
        str(BASE_DIR.parent.parent / "doc" / "assets" / "e2e-verification"),
    )
)


def ensure_dirs() -> None:
    for d in (TEX_DIR, VIS_DIR, COL_DIR, URDF_OUT.parent, RENDER_DIR):
        d.mkdir(parents=True, exist_ok=True)


def clear_scene() -> bpy.types.Scene:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    return scene


def get_or_create_collection(name: str) -> bpy.types.Collection:
    if name in bpy.data.collections:
        return bpy.data.collections[name]
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def link_to_collection(obj: bpy.types.Object, col: bpy.types.Collection) -> None:
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)


def _save_png(name: str, w: int, h: int, pixels: list[float]) -> str:
    img = bpy.data.images.new(name, width=w, height=h, alpha=False)
    img.pixels.foreach_set(pixels)
    out = str(TEX_DIR / f"{name}.png")
    img.filepath_raw = out
    img.file_format = "PNG"
    img.save()
    return out


def generate_textures() -> dict[str, str]:
    """Generate 1024x1024 procedural PBR PNG textures locally (zero network calls)."""
    w, h = 1024, 1024

    def make_buf(fn) -> list[float]:
        buf = [0.0] * (w * h * 4)
        for y in range(h):
            ny = y / h
            for x in range(w):
                nx = x / w
                r, g, b = fn(x, y, nx, ny)
                idx = (y * w + x) * 4
                buf[idx] = r
                buf[idx + 1] = g
                buf[idx + 2] = b
                buf[idx + 3] = 1.0
        return buf

    # Brushed titanium
    t_buf = make_buf(
        lambda x, y, nx, ny: (
            0.54 + 0.05 * math.sin(y * 0.65) + 0.02 * math.cos(x * 0.12),
            0.56 + 0.05 * math.sin(y * 0.65) + 0.02 * math.cos(x * 0.12),
            0.60 + 0.05 * math.sin(y * 0.65) + 0.02 * math.cos(x * 0.12),
        )
    )
    # Carbon fiber weave
    c_buf = make_buf(
        lambda x, y, nx, ny: (
            0.12 + (0.06 if ((x // 16 + y // 16) % 2 == 0) else 0.0),
            0.13 + (0.06 if ((x // 16 + y // 16) % 2 == 0) else 0.0),
            0.15 + (0.06 if ((x // 16 + y // 16) % 2 == 0) else 0.0),
        )
    )
    # Dark gunmetal seams
    s_buf = make_buf(
        lambda x, y, nx, ny: (
            0.22 + 0.03 * math.sin(nx * math.pi * 8.0),
            0.23 + 0.03 * math.sin(nx * math.pi * 8.0),
            0.26 + 0.03 * math.sin(nx * math.pi * 8.0),
        )
    )
    # Safety orange band
    o_buf = make_buf(
        lambda x, y, nx, ny: (
            0.94,
            0.34 if ((x // 64 + y // 64) % 2 == 0) else 0.28,
            0.05,
        )
    )
    # Electric cyan band
    cy_buf = make_buf(
        lambda x, y, nx, ny: (
            0.06,
            0.74 if ((x // 64) % 2 == 0) else 0.65,
            0.94,
        )
    )

    return {
        "titanium": _save_png("brushed_titanium", w, h, t_buf),
        "carbon": _save_png("carbon_fiber", w, h, c_buf),
        "seams": _save_png("panel_seams", w, h, s_buf),
        "orange": _save_png("safety_orange_band", w, h, o_buf),
        "cyan": _save_png("electric_cyan_band", w, h, cy_buf),
    }


def make_pbr_material(name: str, tex_path: str, metallic: float, roughness: float) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(tex_path, check_existing=True)
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def make_collision_material() -> bpy.types.Material:
    mat = bpy.data.materials.new(name="CollisionProxyMat")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.12, 0.72, 0.92, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.45
    return mat


def apply_scale_and_uv(obj: bpy.types.Object, do_uv: bool = True) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    if do_uv and obj.type == "MESH":
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.02)
        bpy.ops.object.mode_set(mode="OBJECT")
    obj.select_set(False)


def add_bevel(obj: bpy.types.Object, width: float = 0.0025, segments: int = 2) -> None:
    mod = obj.modifiers.new(name="Bevel", type="BEVEL")
    mod.width = width
    mod.segments = segments
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)
    obj.select_set(False)


def create_cylinder(
    name: str,
    radius: float,
    depth: float,
    location: tuple[float, float, float],
    mat: bpy.types.Material,
    segs: int = 32,
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> bpy.types.Object:
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=segs, radius=radius, depth=depth, location=location, rotation=rot_euler
    )
    obj = bpy.context.active_object
    obj.name = name
    obj.data.materials.append(mat)
    return obj


def create_box(
    name: str,
    sx: float,
    sy: float,
    sz: float,
    location: tuple[float, float, float],
    mat: bpy.types.Material,
) -> bpy.types.Object:
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=location)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = (sx, sy, sz)
    apply_scale_and_uv(obj, do_uv=False)
    obj.data.materials.append(mat)
    return obj


def join_objects(objs: list[bpy.types.Object], name: str, col: bpy.types.Collection) -> bpy.types.Object:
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


def build_arm(
    spec: dict,
    mats: dict[str, bpy.types.Material],
    col_vis: bpy.types.Collection,
    col_col: bpy.types.Collection,
    col_mat: bpy.types.Material,
):
    """Build continuous, overlapping clevis-joint 6-DOF arm from robot_spec.yaml."""
    lengths = {l["name"]: float(l["length"]) for l in spec["links"]}
    radii = {l["name"]: float(l["radius"]) for l in spec["links"]}

    vis_objs = {}
    col_objs = {}
    z_accum = 0.0

    # --- base_link (0 .. 0.12m, overlapping lip +0.005m) ---
    L0, R0 = lengths["base_link"], radii["base_link"]
    base_parts = [
        create_cylinder("b_flange", R0 * 1.38, 0.024, (0, 0, 0.012), mats["carbon"]),
        create_cylinder("b_body", R0, L0 - 0.018, (0, 0, 0.024 + (L0 - 0.018) * 0.5), mats["seams"]),
        create_cylinder("b_seat", R0 * 0.80, 0.016, (0, 0, L0 - 0.002), mats["orange"]),
    ]
    for k in range(8):
        ang = k * (2.0 * math.pi / 8.0)
        bx = R0 * 1.18 * math.cos(ang)
        by = R0 * 1.18 * math.sin(ang)
        base_parts.append(create_cylinder(f"b_bolt_{k}", 0.007, 0.010, (bx, by, 0.027), mats["titanium"], segs=6))
    for p in base_parts[:3]:
        add_bevel(p, width=0.0025, segments=2)
    base_vis = join_objects(base_parts, "base_link_vis", col_vis)
    vis_objs["base_link"] = (base_vis, 0.0)

    base_col = create_cylinder("base_link_col", R0 * 1.05, L0, (0, 0, L0 * 0.5), col_mat, segs=16)
    link_to_collection(base_col, col_col)
    apply_scale_and_uv(base_col, do_uv=False)
    col_objs["base_link"] = (base_col, 0.0)
    z_accum += L0

    # --- link_1 (Z-yaw turret + twin clevis cheeks cradling joint_2 at z=L1) ---
    L1, R1 = lengths["link_1"], radii["link_1"]
    l1_parts = [
        create_cylinder("l1_turret", R1 * 1.08, L1 * 0.62, (0, 0, L1 * 0.28), mats["titanium"]),
        create_cylinder("l1_collar", R1 * 1.12, 0.018, (0, 0, 0.012), mats["cyan"]),
        create_box("l1_cheek_pos", R1 * 1.35, 0.024, L1 * 0.68, (0, R1 * 0.92, L1 * 0.78), mats["seams"]),
        create_box("l1_cheek_neg", R1 * 1.35, 0.024, L1 * 0.68, (0, -R1 * 0.92, L1 * 0.78), mats["seams"]),
    ]
    for p in l1_parts:
        add_bevel(p, width=0.0025, segments=2)
    l1_vis = join_objects(l1_parts, "link_1_vis", col_vis)
    l1_vis.location = (0, 0, z_accum)
    vis_objs["link_1"] = (l1_vis, z_accum)

    l1_col = create_cylinder("link_1_col", R1 * 1.05, L1, (0, 0, L1 * 0.5), col_mat, segs=16)
    link_to_collection(l1_col, col_col)
    apply_scale_and_uv(l1_col, do_uv=False)
    l1_col.location = (0, 0, z_accum)
    col_objs["link_1"] = (l1_col, z_accum)
    z_accum += L1

    # --- link_2 (Y-pitch shoulder drum at z=0 + structural boom + elbow clevis ears at z=L2) ---
    L2, R2 = lengths["link_2"], radii["link_2"]
    l2_parts = [
        create_cylinder("l2_drum", R2 * 1.02, R1 * 1.56, (0, 0, 0.0), mats["seams"], rot_euler=(math.pi / 2, 0, 0)),
        create_cylinder("l2_cap_p", R2 * 0.75, R1 * 1.66, (0, 0, 0.0), mats["orange"], rot_euler=(math.pi / 2, 0, 0)),
        create_box("l2_boom", R2 * 1.48, R2 * 1.25, L2 - 0.04, (0, 0, L2 * 0.5), mats["titanium"]),
        create_box("l2_panel", R2 * 1.54, R2 * 0.75, L2 * 0.58, (0, 0, L2 * 0.5), mats["carbon"]),
        create_box("l2_ear_pos", R2 * 1.32, 0.020, 0.095, (0, R2 * 0.88, L2 - 0.005), mats["seams"]),
        create_box("l2_ear_neg", R2 * 1.32, 0.020, 0.095, (0, -R2 * 0.88, L2 - 0.005), mats["seams"]),
    ]
    for p in l2_parts:
        add_bevel(p, width=0.0025, segments=2)
    l2_vis = join_objects(l2_parts, "link_2_vis", col_vis)
    l2_vis.location = (0, 0, z_accum)
    vis_objs["link_2"] = (l2_vis, z_accum)

    l2_col = create_box("link_2_col", R2 * 1.6, R2 * 1.4, L2, (0, 0, L2 * 0.5), col_mat)
    link_to_collection(l2_col, col_col)
    apply_scale_and_uv(l2_col, do_uv=False)
    l2_col.location = (0, 0, z_accum)
    col_objs["link_2"] = (l2_col, z_accum)
    z_accum += L2

    # --- link_3 (Y-pitch elbow drum at z=0 + tapered forearm + wrist collar at z=L3) ---
    L3, R3 = lengths["link_3"], radii["link_3"]
    l3_parts = [
        create_cylinder("l3_drum", R3 * 1.02, R2 * 1.52, (0, 0, 0.0), mats["seams"], rot_euler=(math.pi / 2, 0, 0)),
        create_cylinder("l3_cap", R3 * 0.70, R2 * 1.62, (0, 0, 0.0), mats["cyan"], rot_euler=(math.pi / 2, 0, 0)),
        create_cylinder("l3_forearm", R3 * 0.92, L3, (0, 0, L3 * 0.5), mats["titanium"]),
        create_cylinder("l3_band", R3 * 1.00, 0.026, (0, 0, L3 * 0.72), mats["orange"]),
        create_cylinder("l3_ring", R3 * 0.98, 0.018, (0, 0, L3 - 0.005), mats["seams"]),
    ]
    for p in l3_parts:
        add_bevel(p, width=0.002, segments=2)
    l3_vis = join_objects(l3_parts, "link_3_vis", col_vis)
    l3_vis.location = (0, 0, z_accum)
    vis_objs["link_3"] = (l3_vis, z_accum)

    l3_col = create_cylinder("link_3_col", R3 * 1.04, L3, (0, 0, L3 * 0.5), col_mat, segs=16)
    link_to_collection(l3_col, col_col)
    apply_scale_and_uv(l3_col, do_uv=False)
    l3_col.location = (0, 0, z_accum)
    col_objs["link_3"] = (l3_col, z_accum)
    z_accum += L3

    # --- link_4 (Z-roll wrist turret + twin clevis ears cradling joint_5) ---
    L4, R4 = lengths["link_4"], radii["link_4"]
    l4_parts = [
        create_cylinder("l4_turret", R4 * 1.02, L4 * 0.65, (0, 0, L4 * 0.28), mats["carbon"]),
        create_cylinder("l4_ring", R4 * 1.08, 0.014, (0, 0, 0.010), mats["cyan"]),
        create_box("l4_ear_p", R4 * 1.35, 0.016, L4 * 0.72, (0, R4 * 0.88, L4 * 0.78), mats["seams"]),
        create_box("l4_ear_n", R4 * 1.35, 0.016, L4 * 0.72, (0, -R4 * 0.88, L4 * 0.78), mats["seams"]),
    ]
    for p in l4_parts:
        add_bevel(p, width=0.002, segments=2)
    l4_vis = join_objects(l4_parts, "link_4_vis", col_vis)
    l4_vis.location = (0, 0, z_accum)
    vis_objs["link_4"] = (l4_vis, z_accum)

    l4_col = create_cylinder("link_4_col", R4 * 1.04, L4, (0, 0, L4 * 0.5), col_mat, segs=16)
    link_to_collection(l4_col, col_col)
    apply_scale_and_uv(l4_col, do_uv=False)
    l4_col.location = (0, 0, z_accum)
    col_objs["link_4"] = (l4_col, z_accum)
    z_accum += L4

    # --- link_5 (Y-pitch wrist drum + compact wrist neck) ---
    L5, R5 = lengths["link_5"], radii["link_5"]
    l5_parts = [
        create_cylinder("l5_drum", R5 * 1.00, R4 * 1.50, (0, 0, 0.0), mats["seams"], rot_euler=(math.pi / 2, 0, 0)),
        create_cylinder("l5_neck", R5 * 0.90, L5, (0, 0, L5 * 0.5), mats["titanium"]),
        create_cylinder("l5_collar", R5 * 0.98, 0.016, (0, 0, L5 - 0.006), mats["orange"]),
    ]
    for p in l5_parts:
        add_bevel(p, width=0.002, segments=2)
    l5_vis = join_objects(l5_parts, "link_5_vis", col_vis)
    l5_vis.location = (0, 0, z_accum)
    vis_objs["link_5"] = (l5_vis, z_accum)

    l5_col = create_cylinder("link_5_col", R5 * 1.04, L5, (0, 0, L5 * 0.5), col_mat, segs=16)
    link_to_collection(l5_col, col_col)
    apply_scale_and_uv(l5_col, do_uv=False)
    l5_col.location = (0, 0, z_accum)
    col_objs["link_5"] = (l5_col, z_accum)
    z_accum += L5

    # --- link_6 (tool flange + twin parallel gripper fingers -> ee_link at z=L6) ---
    L6, R6 = lengths["link_6"], radii["link_6"]
    l6_parts = [
        create_cylinder("l6_flange", R6 * 1.15, 0.030, (0, 0, 0.012), mats["titanium"]),
        create_box("l6_palm", 0.092, 0.044, 0.028, (0, 0, 0.040), mats["carbon"]),
        create_box("l6_finger_l", 0.016, 0.024, 0.068, (-0.032, 0, 0.086), mats["orange"]),
        create_box("l6_finger_r", 0.016, 0.024, 0.068, (0.032, 0, 0.086), mats["orange"]),
    ]
    for p in l6_parts:
        add_bevel(p, width=0.002, segments=2)
    l6_vis = join_objects(l6_parts, "link_6_vis", col_vis)
    l6_vis.location = (0, 0, z_accum)
    vis_objs["link_6"] = (l6_vis, z_accum)

    l6_col = create_box("link_6_col", 0.095, 0.048, L6, (0, 0, L6 * 0.5), col_mat)
    link_to_collection(l6_col, col_col)
    apply_scale_and_uv(l6_col, do_uv=False)
    l6_col.location = (0, 0, z_accum)
    col_objs["link_6"] = (l6_col, z_accum)
    z_accum += L6

    bpy.ops.object.empty_add(type="PLAIN_AXES", radius=0.04, location=(0.0, 0.0, z_accum))
    ee_empty = bpy.context.active_object
    ee_empty.name = "ee_link"
    link_to_collection(ee_empty, col_vis)

    return vis_objs, col_objs


def export_meshes(vis_objs: dict, col_objs: dict) -> None:
    """Export per-link OBJ/MTL and STL in link-local coordinates (single canonical location)."""
    bpy.ops.object.select_all(action="DESELECT")
    for name, (obj, z0) in vis_objs.items():
        obj.location = (0.0, 0.0, 0.0)
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.wm.obj_export(
            filepath=str(VIS_DIR / f"{name}.obj"),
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
        bpy.ops.wm.stl_export(
            filepath=str(COL_DIR / f"{name}_col.stl"),
            export_selected_objects=True,
            forward_axis="Y",
            up_axis="Z",
        )
        obj.select_set(False)
        obj.location = (0.0, 0.0, z0)


def generate_urdf(spec: dict) -> None:
    """Generate URDF directly from spec/robot_spec.yaml."""
    lines = [f'<?xml version="1.0"?>', f'<robot name="{spec["robot_name"]}">']
    for link in spec["links"]:
        lname = link["name"]
        L, R, m = float(link["length"]), float(link["radius"]), float(link["mass"])
        ixx = iyy = round((1.0 / 12.0) * m * (3 * R * R + L * L), 5)
        izz = round(0.5 * m * R * R, 5)
        lines.extend([
            f'  <link name="{lname}">',
            "    <inertial>",
            f'      <origin xyz="0 0 {L * 0.5:.4f}" rpy="0 0 0"/>',
            f'      <mass value="{m:.3f}"/>',
            f'      <inertia ixx="{ixx}" ixy="0" ixz="0" iyy="{iyy}" iyz="0" izz="{izz}"/>',
            "    </inertial>",
            "    <visual>",
            '      <origin xyz="0 0 0" rpy="0 0 0"/>',
            "      <geometry>",
            f'        <mesh filename="package://custom_arm_moveit_config/meshes/visual/{lname}.obj"/>',
            "      </geometry>",
            "    </visual>",
            "    <collision>",
            '      <origin xyz="0 0 0" rpy="0 0 0"/>',
            "      <geometry>",
            f'        <mesh filename="package://custom_arm_moveit_config/meshes/collision/{lname}_col.stl"/>',
            "      </geometry>",
            "    </collision>",
            "  </link>",
        ])
    lines.append('  <link name="ee_link"/>')

    for j in spec["joints"]:
        ox, oy, oz = j["origin"]
        ax, ay, az = j["axis"]
        lines.extend([
            f'  <joint name="{j["name"]}" type="revolute">',
            f'    <parent link="{j["parent"]}"/>',
            f'    <child link="{j["child"]}"/>',
            f'    <origin xyz="{ox} {oy} {oz}" rpy="0 0 0"/>',
            f'    <axis xyz="{ax} {ay} {az}"/>',
            f'    <limit lower="{j["lower"]}" upper="{j["upper"]}" effort="{j["effort"]}" velocity="{j["velocity"]}"/>',
            '    <dynamics damping="0.4" friction="0.1"/>',
            "  </joint>",
        ])

    ee = spec["ee_joint"]
    eox, eoy, eoz = ee["origin"]
    lines.extend([
        f'  <joint name="{ee["name"]}" type="fixed">',
        f'    <parent link="{ee["parent"]}"/>',
        f'    <child link="{ee["child"]}"/>',
        f'    <origin xyz="{eox} {eoy} {eoz}" rpy="0 0 0"/>',
        "  </joint>",
        "</robot>",
    ])
    URDF_OUT.write_text("\n".join(lines) + "\n", encoding="utf-8")


def compute_aabb(col: bpy.types.Collection) -> tuple[mathutils.Vector, float]:
    bmin = mathutils.Vector((1e9, 1e9, 1e9))
    bmax = mathutils.Vector((-1e9, -1e9, -1e9))
    for obj in col.objects:
        if obj.type != "MESH":
            continue
        for c in obj.bound_box:
            wc = obj.matrix_world @ mathutils.Vector(c)
            bmin.x, bmin.y, bmin.z = min(bmin.x, wc.x), min(bmin.y, wc.y), min(bmin.z, wc.z)
            bmax.x, bmax.y, bmax.z = max(bmax.x, wc.x), max(bmax.y, wc.y), max(bmax.z, wc.z)
    center = (bmin + bmax) * 0.5
    radius = (bmax - bmin).length * 0.5
    return center, radius


def point_camera_at(cam: bpy.types.Object, target: mathutils.Vector) -> None:
    direction = target - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def setup_lighting_and_camera(scene: bpy.types.Scene) -> bpy.types.Object:
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.07, 0.08, 0.10, 1.0)
        bg.inputs["Strength"].default_value = 1.3

    for loc, energy, size, rot in [
        ((2.2, -2.0, 2.4), 300.0, 1.5, (52, 0, 42)),
        ((-2.0, -1.6, 1.6), 140.0, 2.0, (65, 0, -50)),
        ((0.0, 2.2, 2.2), 200.0, 1.2, (-55, 0, 0)),
    ]:
        bpy.ops.object.light_add(type="AREA", location=loc)
        lt = bpy.context.active_object
        lt.data.energy = energy
        lt.data.size = size
        lt.rotation_euler = tuple(math.radians(a) for a in rot)

    bpy.ops.object.camera_add(location=(2.0, -2.0, 1.0))
    cam = bpy.context.active_object
    cam.data.lens = 35.0
    scene.camera = cam
    return cam


def render_qa_views(scene, cam, col_vis, col_col) -> None:
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.image_settings.file_format = "PNG"

    center, radius = compute_aabb(col_vis)
    fov_v = 2.0 * math.atan(24.0 / (2.0 * 35.0))
    dist = (radius / max(math.sin(fov_v * 0.5), 1e-4)) * 1.25
    diag = mathutils.Vector((1.0, -1.0, 0.35)).normalized()

    # 02a: Auto-framed 3/4 hero render (base to gripper tip with margin)
    col_vis.hide_render = False
    col_col.hide_render = True
    cam.location = center + diag * dist
    point_camera_at(cam, center)
    scene.render.filepath = str(RENDER_DIR / "02a_blender_visual_hero.png")
    bpy.ops.render.render(write_still=True)

    # 02b: Closeup of shoulder/elbow clevis joints & PBR textures
    closeup_target = mathutils.Vector((0.0, 0.0, 0.45))
    cam.location = mathutils.Vector((0.72, -0.58, 0.52))
    point_camera_at(cam, closeup_target)
    scene.render.filepath = str(RENDER_DIR / "02b_blender_side_closeup.png")
    bpy.ops.render.render(write_still=True)

    # 02c: Auto-framed COL_Collision proxies render
    col_vis.hide_render = True
    col_col.hide_render = False
    cam.location = center + diag * dist
    point_camera_at(cam, center)
    scene.render.filepath = str(RENDER_DIR / "02c_blender_collision_proxies.png")
    bpy.ops.render.render(write_still=True)

    col_vis.hide_render = False
    col_col.hide_render = True


def _load_spec(path: Path) -> dict:
    text = path.read_text(encoding="utf-8")
    if yaml is not None:
        return yaml.safe_load(text)
    # Minimal stdlib fallback for Blender's bundled Python (no PyYAML)
    import ast
    data: dict = {"links": [], "joints": [], "ee_joint": {}}
    section = None
    cur: dict | None = None
    for raw in text.splitlines():
        line = raw.split("#", 1)[0].rstrip()
        if not line.strip():
            continue
        indent = len(line) - len(line.lstrip())
        s = line.strip()
        if indent == 0 and s.endswith(":"):
            section = s[:-1]
            cur = None
        elif indent == 0 and ":" in s:
            k, v = [x.strip() for x in s.split(":", 1)]
            data[k] = v.strip("\"'")
        elif s.startswith("- "):
            cur = {}
            data[section].append(cur)
            k, v = [x.strip() for x in s[2:].split(":", 1)]
            cur[k] = ast.literal_eval(v) if v.startswith("[") else v.strip("\"'")
        elif ":" in s:
            k, v = [x.strip() for x in s.split(":", 1)]
            val = ast.literal_eval(v) if (v.startswith("[") or v.replace(".", "", 1).replace("-", "", 1).isdigit()) else v.strip("\"'")
            if cur is not None:
                cur[k] = val
            elif section == "ee_joint":
                data["ee_joint"][k] = val
    return data


def main() -> None:
    ensure_dirs()
    spec = _load_spec(SPEC_PATH)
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

    vis_objs, col_objs = build_arm(spec, mats, col_vis, col_col, col_mat)
    export_meshes(vis_objs, col_objs)
    generate_urdf(spec)

    cam = setup_lighting_and_camera(scene)
    render_qa_views(scene, cam, col_vis, col_col)

    bpy.ops.wm.save_as_mainfile(filepath=str(BLEND_PATH))
    bpy.ops.wm.usd_export(filepath=str(USD_PATH), export_materials=True)


if __name__ == "__main__":
    main()
