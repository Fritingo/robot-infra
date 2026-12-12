"""Isaac Sim 6.2 standalone bridge for custom_arm with ROS 2 Jazzy, RTX camera, and Replicator capture."""

from __future__ import annotations

import argparse
import os
import re
import signal
import time
from pathlib import Path

from isaacsim import SimulationApp

_parser = argparse.ArgumentParser(add_help=False)
_parser.add_argument("--portable-root", default=os.environ.get("ISAAC_PORTABLE_ROOT", ""))
_args, _ = _parser.parse_known_args()
if _args.portable_root:
    os.environ["ISAAC_PORTABLE_ROOT"] = _args.portable_root

_extra_args = []
_portable_root = os.environ.get("ISAAC_KIT_PORTABLE_ROOT", "")
if _portable_root:
    _extra_args += ["--portable-root", _portable_root]

CONFIG = {
    "headless": True,
    "width": 1280,
    "height": 720,
    "renderer": "RayTracedLighting",
    "extra_args": _extra_args,
}
simulation_app = SimulationApp(CONFIG)

import carb
import numpy as np
import omni.graph.core as og
import omni.kit.commands
import omni.replicator.core as rep
import omni.timeline
import omni.usd
from isaacsim.core.api import World
from isaacsim.core.utils.extensions import enable_extension
from PIL import Image
from pxr import Gf, Sdf, Usd, UsdGeom, UsdLux, UsdShade

# Enable required extensions
enable_extension("isaacsim.ros2.bridge")
enable_extension("isaacsim.asset.importer.urdf")
enable_extension("isaacsim.code_editor.python_server")
for _ in range(4):
    simulation_app.update()

URDF_SRC = "/workspace/robot-infra/examples/e2e_custom_arm/urdf/custom_arm.urdf"
URDF_RESOLVED = "/tmp/custom_arm_isaac.urdf"
USD_OUT = "/tmp/e2e_custom_arm.usd"
TEX_DIR = "/workspace/robot-infra/examples/e2e_custom_arm/textures"
FRAMES_DIR = "/tmp/e2e_frames"
PHASE_MARKER_FILE = "/tmp/e2e_phase_marker.txt"
ASSETS_DIR = "/workspace/robot-infra/doc/assets/e2e-verification"

TARGETS = [
    ("Target1_Red", (-0.1753, 0.1078, 1.0724), (0.95, 0.15, 0.15)),
    ("Target2_Green", (-0.2738, -0.2082, 1.1322), (0.15, 0.90, 0.25)),
    ("Target3_Blue", (0.2966, 0.0298, 0.6149), (0.15, 0.45, 0.98)),
]

KEYFRAME_MAP = {
    "home": "04a_isaac_home.png",
    "target1": "04b_isaac_target1.png",
    "target2": "04c_isaac_target2.png",
    "target3": "04d_isaac_target3.png",
}


def resolve_urdf_paths(src_path: str, dst_path: str) -> str:
    """Resolve package:// mesh URIs to absolute container paths for Isaac Sim URDF importer."""
    with open(src_path, "r", encoding="utf-8") as f:
        text = f.read()
    mesh_root = "/workspace/robot-infra/examples/e2e_custom_arm/meshes"
    text = re.sub(r"package://custom_arm_moveit_config/meshes", mesh_root, text)
    with open(dst_path, "w", encoding="utf-8") as f:
        f.write(text)
    return dst_path


def configure_rtx_aces() -> None:
    """Configure ACES Filmic tonemapping and RTX lighting settings."""
    settings = carb.settings.get_settings()
    settings.set("/rtx/post/tonemapping/op", 4)
    settings.set("/rtx/post/tonemapping/enabled", True)
    settings.set("/rtx/indirectDiffuse/enabled", True)
    settings.set("/rtx/reflections/enabled", True)


def build_studio_environment(stage) -> None:
    """Create PhysicsScene, studio floor, DomeLight, DistantLight, and 3 colored target spheres."""
    from pxr import PhysxSchema, UsdPhysics

    UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.z)
    UsdGeom.SetStageMetersPerUnit(stage, 1.0)

    physics_scene = UsdPhysics.Scene.Define(stage, "/World/PhysicsScene")
    physics_scene.CreateGravityDirectionAttr().Set(Gf.Vec3f(0.0, 0.0, -1.0))
    physics_scene.CreateGravityMagnitudeAttr().Set(9.81)
    px = PhysxSchema.PhysxSceneAPI.Apply(physics_scene.GetPrim())
    px.CreateEnableCCDAttr().Set(True)
    px.CreateEnableStabilizationAttr().Set(True)
    px.CreateSolverTypeAttr().Set("TGS")

    # Studio floor
    floor_prim = UsdGeom.Mesh.Define(stage, "/World/StudioFloor")
    floor_prim.CreatePointsAttr([(-4, -4, 0), (4, -4, 0), (4, 4, 0), (-4, 4, 0)])
    floor_prim.CreateFaceVertexCountsAttr([4])
    floor_prim.CreateFaceVertexIndicesAttr([0, 1, 2, 3])
    floor_prim.CreateNormalsAttr([(0, 0, 1)] * 4)

    floor_mat = UsdShade.Material.Define(stage, "/World/Looks/StudioFloorMat")
    floor_shader = UsdShade.Shader.Define(stage, "/World/Looks/StudioFloorMat/PBRShader")
    floor_shader.CreateIdAttr("UsdPreviewSurface")
    floor_shader.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(0.14, 0.15, 0.17))
    floor_shader.CreateInput("roughness", Sdf.ValueTypeNames.Float).Set(0.75)
    floor_shader.CreateInput("metallic", Sdf.ValueTypeNames.Float).Set(0.05)
    floor_mat.CreateSurfaceOutput().ConnectToSource(floor_shader.ConnectableAPI(), "surface")
    UsdShade.MaterialBindingAPI(floor_prim.GetPrim()).Bind(floor_mat)

    # DomeLight
    dome = UsdLux.DomeLight.Define(stage, "/World/DomeLight")
    dome.CreateIntensityAttr(900.0)
    dome.CreateColorAttr(Gf.Vec3f(0.95, 0.97, 1.0))

    # Key DistantLight
    sun = UsdLux.DistantLight.Define(stage, "/World/KeyLight")
    sun.CreateIntensityAttr(2800.0)
    sun.CreateAngleAttr(2.0)
    sun.CreateColorAttr(Gf.Vec3f(1.0, 0.98, 0.94))
    sun.AddRotateXYZOp().Set(Gf.Vec3f(45.0, 25.0, 135.0))

    # 3 Colored 3D Target Spheres
    for name, pos, rgb in TARGETS:
        sphere_path = f"/World/Targets/{name}"
        sphere = UsdGeom.Sphere.Define(stage, sphere_path)
        sphere.CreateRadiusAttr(0.032)
        sphere.AddTranslateOp().Set(Gf.Vec3d(*pos))

        mat = UsdShade.Material.Define(stage, f"/World/Looks/{name}Mat")
        shader = UsdShade.Shader.Define(stage, f"/World/Looks/{name}Mat/PBRShader")
        shader.CreateIdAttr("UsdPreviewSurface")
        shader.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(*rgb))
        shader.CreateInput("emissiveColor", Sdf.ValueTypeNames.Color3f).Set(
            Gf.Vec3f(rgb[0] * 0.35, rgb[1] * 0.35, rgb[2] * 0.35)
        )
        shader.CreateInput("roughness", Sdf.ValueTypeNames.Float).Set(0.25)
        mat.CreateSurfaceOutput().ConnectToSource(shader.ConnectableAPI(), "surface")
        UsdShade.MaterialBindingAPI(sphere.GetPrim()).Bind(mat)


def import_arm_urdf(urdf_path: str) -> str:
    """Import custom_arm URDF with fix_base=True, self_collision=True, and select 'physx' variant."""
    from isaacsim.asset.importer.urdf import URDFImporter, URDFImporterConfig
    from pxr import UsdPhysics

    imported_usd = "/tmp/e2e_custom_arm_imported.usd"
    config = URDFImporterConfig(
        urdf_path=urdf_path,
        usd_path=imported_usd,
        fix_base=True,
        merge_fixed_joints=False,
    )
    if hasattr(config, "self_collision"):
        config.self_collision = True
    importer = URDFImporter(config)
    usd_out = importer.import_urdf()
    omni.usd.get_context().open_stage(usd_out)
    for _ in range(4):
        simulation_app.update()

    stage = omni.usd.get_context().get_stage()
    arm_prim = stage.GetPrimAtPath("/custom_arm")
    if arm_prim.IsValid() and arm_prim.GetVariantSets().HasVariantSet("Physics"):
        arm_prim.GetVariantSets().GetVariantSet("Physics").SetVariantSelection("physx")
        print("[E2E] Selected 'physx' Physics variant on /custom_arm", flush=True)
    for jname in ["joint_1", "joint_2", "joint_3", "joint_4", "joint_5", "joint_6"]:
        jprim = stage.GetPrimAtPath(f"/custom_arm/Physics/{jname}")
        if jprim.IsValid():
            drv = UsdPhysics.DriveAPI.Apply(jprim, "angular")
            drv.CreateStiffnessAttr(4000.0)
            drv.CreateDampingAttr(400.0)
            drv.CreateMaxForceAttr(500.0)
    for _ in range(2):
        simulation_app.update()
    return "/custom_arm"


def bind_textured_materials(stage, arm_prim_path: str) -> None:
    """Bind baked PNG textures to UsdPreviewSurface materials on the imported arm links."""
    link_tex_map = {
        "base_link": ("carbon_fiber.png", 0.35, 0.45),
        "link_1": ("brushed_titanium.png", 0.85, 0.28),
        "link_2": ("safety_orange_band.png", 0.30, 0.35),
        "link_3": ("brushed_titanium.png", 0.85, 0.28),
        "link_4": ("electric_cyan_band.png", 0.30, 0.30),
        "link_5": ("brushed_titanium.png", 0.85, 0.28),
        "link_6": ("panel_seams.png", 0.70, 0.35),
    }

    for link_name, (tex_file, metallic, roughness) in link_tex_map.items():
        tex_path = os.path.join(TEX_DIR, tex_file)
        if not os.path.exists(tex_path):
            continue
        mat_path = f"/World/Looks/{link_name}_TexMat"
        mat = UsdShade.Material.Define(stage, mat_path)
        shader = UsdShade.Shader.Define(stage, f"{mat_path}/PBRShader")
        shader.CreateIdAttr("UsdPreviewSurface")
        shader.CreateInput("metallic", Sdf.ValueTypeNames.Float).Set(metallic)
        shader.CreateInput("roughness", Sdf.ValueTypeNames.Float).Set(roughness)

        tex_reader = UsdShade.Shader.Define(stage, f"{mat_path}/DiffuseTex")
        tex_reader.CreateIdAttr("UsdUVTexture")
        tex_reader.CreateInput("file", Sdf.ValueTypeNames.Asset).Set(tex_path)
        tex_reader.CreateInput("wrapS", Sdf.ValueTypeNames.Token).Set("repeat")
        tex_reader.CreateInput("wrapT", Sdf.ValueTypeNames.Token).Set("repeat")
        tex_reader.CreateOutput("rgb", Sdf.ValueTypeNames.Float3)

        shader.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).ConnectToSource(
            tex_reader.ConnectableAPI(), "rgb"
        )
        mat.CreateSurfaceOutput().ConnectToSource(shader.ConnectableAPI(), "surface")

        link_prim = stage.GetPrimAtPath(f"{arm_prim_path}/{link_name}")
        if link_prim.IsValid():
            UsdShade.MaterialBindingAPI(link_prim).Bind(
                mat, UsdShade.Tokens.strongerThanDescendants
            )


def find_articulation_root(stage, root_path: str = "/") -> str:
    """Find the prim carrying UsdPhysics.ArticulationRootAPI on the stage."""
    from pxr import UsdPhysics

    for prim in stage.Traverse():
        if prim.HasAPI(UsdPhysics.ArticulationRootAPI):
            print(f"[E2E] Found ArticulationRootAPI: {prim.GetPath()}", flush=True)
            return str(prim.GetPath())
    base_prim = stage.GetPrimAtPath("/custom_arm/base_link")
    if base_prim.IsValid():
        UsdPhysics.ArticulationRootAPI.Apply(base_prim)
        print("[E2E] Applied ArticulationRootAPI to /custom_arm/base_link", flush=True)
        return "/custom_arm/base_link"
    default_prim = stage.GetDefaultPrim()
    if default_prim.IsValid():
        UsdPhysics.ArticulationRootAPI.Apply(default_prim)
        print(f"[E2E] Applied ArticulationRootAPI to defaultPrim: {default_prim.GetPath()}", flush=True)
        return str(default_prim.GetPath())
    prims = [str(p.GetPath()) for p in stage.Traverse()][:10]
    print(f"[E2E] WARNING: ArticulationRootAPI not found! Top prims: {prims}", flush=True)
    return "/custom_arm"


def setup_ros2_omnigraph(arm_prim_path: str) -> None:
    """Create OmniGraph ROS 2 bridge for /clock, /joint_states, /joint_command, and /tf."""
    keys = og.Controller.Keys
    og.Controller.edit(
        {"graph_path": "/World/ROS2Bridge", "evaluator_name": "execution"},
        {
            keys.CREATE_NODES: [
                ("OnPlaybackTick", "omni.graph.action.OnPlaybackTick"),
                ("ReadSimTime", "isaacsim.core.nodes.IsaacReadSimulationTime"),
                ("PublishClock", "isaacsim.ros2.bridge.ROS2PublishClock"),
                ("PublishJointState", "isaacsim.ros2.bridge.ROS2PublishJointState"),
                ("SubscribeJointState", "isaacsim.ros2.bridge.ROS2SubscribeJointState"),
                ("ArticulationController", "isaacsim.core.nodes.IsaacArticulationController"),
                ("PublishTF", "isaacsim.ros2.bridge.ROS2PublishTransformTree"),
            ],
            keys.CONNECT: [
                ("OnPlaybackTick.outputs:tick", "PublishClock.inputs:execIn"),
                ("ReadSimTime.outputs:simulationTime", "PublishClock.inputs:timeStamp"),
                ("OnPlaybackTick.outputs:tick", "PublishJointState.inputs:execIn"),
                ("ReadSimTime.outputs:simulationTime", "PublishJointState.inputs:timeStamp"),
                ("OnPlaybackTick.outputs:tick", "SubscribeJointState.inputs:execIn"),
                ("SubscribeJointState.outputs:execOut", "ArticulationController.inputs:execIn"),
                ("SubscribeJointState.outputs:jointNames", "ArticulationController.inputs:jointNames"),
                ("SubscribeJointState.outputs:positionCommand", "ArticulationController.inputs:positionCommand"),
                ("SubscribeJointState.outputs:velocityCommand", "ArticulationController.inputs:velocityCommand"),
                ("SubscribeJointState.outputs:effortCommand", "ArticulationController.inputs:effortCommand"),
                ("OnPlaybackTick.outputs:tick", "PublishTF.inputs:execIn"),
                ("ReadSimTime.outputs:simulationTime", "PublishTF.inputs:timeStamp"),
            ],
            keys.SET_VALUES: [
                ("PublishClock.inputs:topicName", "/clock"),
                ("PublishJointState.inputs:topicName", "/joint_states"),
                ("PublishJointState.inputs:targetPrim", [Sdf.Path(arm_prim_path)]),
                ("SubscribeJointState.inputs:topicName", "/joint_command"),
                ("ArticulationController.inputs:targetPrim", [Sdf.Path(arm_prim_path)]),
                ("PublishTF.inputs:topicName", "/tf"),
                ("PublishTF.inputs:targetPrims", [Sdf.Path(arm_prim_path)]),
            ],
        },
    )


def setup_hero_camera(stage):
    """Create a 1280x720 RTX hero camera + Replicator RGB annotator."""
    cam_prim = UsdGeom.Camera.Define(stage, "/World/HeroCamera")
    cam_prim.CreateFocalLengthAttr(24.0)
    xform = UsdGeom.XformCommonAPI(cam_prim)
    xform.SetTranslate(Gf.Vec3d(2.15, -2.05, 1.25))
    xform.SetRotate(Gf.Vec3f(68.0, 0.0, 42.0))

    rep.orchestrator.set_capture_on_play(False)
    rp = rep.create.render_product("/World/HeroCamera", (1280, 720))
    rgb_annot = rep.AnnotatorRegistry.get_annotator("rgb")
    rgb_annot.attach([rp])
    return rgb_annot


def save_annotator_png(rgb_annot, out_path: str) -> None:
    """Step Replicator and save RGBA/RGB frame to PNG."""
    rep.orchestrator.step(rt_subframes=1, delta_time=0.0, pause_timeline=False)
    data = rgb_annot.get_data()
    if data is None or getattr(data, "size", 0) == 0:
        return
    arr = np.asarray(data, dtype=np.uint8)
    if arr.ndim == 3 and arr.shape[2] == 4:
        arr = arr[:, :, :3]
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    Image.fromarray(arr).save(out_path)


def main() -> None:
    os.makedirs(FRAMES_DIR, exist_ok=True)
    os.makedirs(ASSETS_DIR, exist_ok=True)
    if os.path.exists(PHASE_MARKER_FILE):
        os.remove(PHASE_MARKER_FILE)

    resolved_urdf = resolve_urdf_paths(URDF_SRC, URDF_RESOLVED)
    arm_prim_path = import_arm_urdf(resolved_urdf)
    stage = omni.usd.get_context().get_stage()
    configure_rtx_aces()
    build_studio_environment(stage)
    bind_textured_materials(stage, arm_prim_path)
    art_root_path = find_articulation_root(stage, "/")
    setup_ros2_omnigraph(art_root_path)

    omni.usd.get_context().save_as_stage(USD_OUT)

    world = World(stage_units_in_meters=1.0, physics_dt=1.0 / 60.0, rendering_dt=1.0 / 60.0)
    stage = omni.usd.get_context().get_stage()
    rgb_annotator = setup_hero_camera(stage)
    world.reset()
    # Settle for 60 steps and capture Visual Proof #3
    for _ in range(60):
        world.step(render=True)
    save_annotator_png(rgb_annotator, os.path.join(ASSETS_DIR, "03_isaac_sim_imported_arm.png"))
    carb.log_info("Captured 03_isaac_sim_imported_arm.png")

    step_idx = 0
    frame_idx = 0
    captured_phases = set()
    stop_file = "/tmp/e2e_stop_isaac"
    if os.path.exists(stop_file):
        os.remove(stop_file)

    while simulation_app.is_running() and not os.path.exists(stop_file):
        world.step(render=True)
        step_idx += 1

        # Record 20 fps (every 3rd 60 Hz step)
        if step_idx % 3 == 0:
            frame_path = os.path.join(FRAMES_DIR, f"frame_{frame_idx:05d}.png")
            save_annotator_png(rgb_annotator, frame_path)
            frame_idx += 1

        # Check phase marker for keyframe PNGs
        if os.path.exists(PHASE_MARKER_FILE):
            try:
                phase = Path(PHASE_MARKER_FILE).read_text(encoding="utf-8").strip()
                if phase in KEYFRAME_MAP and phase not in captured_phases:
                    out_png = os.path.join(ASSETS_DIR, KEYFRAME_MAP[phase])
                    save_annotator_png(rgb_annotator, out_png)
                    captured_phases.add(phase)
                    carb.log_info(f"Captured keyframe {out_png}")
            except OSError:
                pass

    signal.signal(signal.SIGALRM, lambda *_: os._exit(0))
    signal.alarm(15)
    simulation_app.close()
    signal.alarm(0)


if __name__ == "__main__":
    main()
