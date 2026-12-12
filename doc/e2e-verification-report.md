# End-to-End Real Runtime Verification Report (`robot-infra` + `robot-skill` v3.0.0)

**Date:** 2026-12-12  
**Target Repository:** `Fritingo/robot-infra` (`main` @ `f99a356`)  
**Skill Framework:** `robot-skill` v3.0.0 (`plugins/robot-infra`)  
**Host GPU:** NVIDIA GeForce RTX 4070 Ti SUPER (16 GB VRAM)  
**Container Image:** `docker.io/fritingo/robot-infra:minimal`  
**Runtime Stack:** Ubuntu 24.04 · ROS 2 Jazzy (`rmw_fastrtps_cpp`, `SUBNET`, `/etc/ros/fastdds-localhost.xml`) · MoveIt 2 · Isaac Sim 6.2 (Kit 110) · Blender 4.5.17 LTS (`blender_mcp.pth`) · Rootless Podman (`mig-podman`)

---

## 1. Executive Summary

Every stage of the robotics development pipeline was executed **end-to-end inside the live `fritingo/robot-infra:minimal` GPU container** with zero dry-run substitution for runtime stages:

1. **Infrastructure & Multi-Tenant Hardening (L0–L2):** `verify-helm-scope.sh` passed all 13 profiles/manifests (0 cluster-scoped resources). Inside the live GPU container, `env_preflight.py` and `smoke-test-tenant.sh` passed **36/36** checks (`PASS 36 | FAIL 0 | SKIP 0`), including FastDDS `127.0.0.1` UDPv4-only cross-container `talker`/`listener`, Rootless Podman + `docker compose`, `SELKIES_ENABLE_INTERPOSERS=false`, `blender_mcp.pth`, and `/opt/isaac-sim` read-only mount.
2. **Custom 6-DOF Textured Arm in Blender 4.5 (L2):** Procedurally constructed an 8-link / 6-DOF articulated robot arm (`base_link` → `link_1..6` → `ee_link`) from scratch with `COL_Visual`, simplified `COL_Collision` proxies, and locally baked 1024×1024 PBR PNG textures (brushed titanium, carbon-fiber, panel seams, safety-orange & electric-cyan bands). Passed `validate_isaac_ros.py --blender-script --strict`, live Blender MCP (`127.0.0.1:9876`), `check_urdf`, and `colcon build` (`custom_arm_moveit_config`).
3. **Isaac Sim 6.2 + ROS 2 Jazzy + MoveIt 2 `/compute_ik` Closed-Loop (L3–L6):** Imported `custom_arm.urdf` into Isaac Sim 6.2 (`URDFImporter` + `"physx"` VariantSet + `DriveAPI`), wired OmniGraph `isaacsim.ros2.bridge` (`/clock`, `/joint_states`, `/joint_command`, `/tf`), and drove the arm through 3 distinct 3D target poses using MoveIt 2 `/compute_ik` (`KDLKinematicsPlugin`) with **maximum joint error ≤ 0.0094 rad** and **end-effector position error ≤ 0.983 cm**.

---

## 2. L0–L6 Evidence Matrix

| Level | Gate / Check | Command | Result |
|---|---|---|---|
| **L0–L1** | Helm Multi-Tenant Scope | `bash scripts/verify-helm-scope.sh` | **PASS** (13 profiles/manifests, 0 cluster-scoped) |
| **L0–L1** | Blender Script Static Gate | `validate_isaac_ros.py --blender-script build_custom_6dof_arm.py --strict` | **PASS** (`0 error(s), 0 warning(s)`) |
| **L0–L1** | Isaac Sim Script Static Gate | `validate_isaac_ros.py --script isaac_sim_arm_bridge.py --strict` | **PASS** (`0 error(s), 0 warning(s)`) |
| **L0–L1** | ROS 2 MoveIt 2 Package Gate | `validate_isaac_ros.py --ros-ws .../custom_arm_moveit_config --strict` | **PASS** (`0 error(s), 0 warning(s)`) |
| **L1** | URDF & MoveIt 2 Build | `check_urdf custom_arm.urdf` & `colcon build --symlink-install` | **PASS** (exit 0; 1 pkg in 0.28 s) |
| **L2** | Container & Tenant Smoke | `env_preflight.py --pretty` & `smoke-test-tenant.sh` | **PASS** (36/36; 0 fail, 0 skip) |
| **L2** | Blender 4.5 Procedural + MCP | `blender --background --python build_custom_6dof_arm.py` & `blender_mcp_client.py health` | **PASS** (QA `SHIP`; port `9876` OK) |
| **L3–L4** | Isaac Sim 6.2 + ROS 2 Bridge | `ISAAC_ENABLE_ROS2_BRIDGE=1 launch-isaac-sim --python isaac_sim_arm_bridge.py` | **PASS** (`/clock` advancing; `/joint_states` live; port `8226` OK) |
| **L5–L6** | MoveIt 2 `/compute_ik` Closed-Loop | `ros2 launch custom_arm_moveit_config move_group.launch.py` + `ik_closed_loop_demo.py` | **PASS** (3/3 IK `SUCCESS`; max `0.0094 rad`, `0.983 cm`) |

---

## 3. Infrastructure Verification Summary

- **GPU & Rendering:** `nvidia-smi` detected `NVIDIA GeForce RTX 4070 Ti SUPER`; `vulkaninfo --summary` confirmed NVIDIA Vulkan ICD. `SELKIES_ENABLE_INTERPOSERS=false` verified (no Selkies `LD_PRELOAD` interposers).
- **ROS 2 Jazzy FastDDS:** `RMW_IMPLEMENTATION=rmw_fastrtps_cpp`, `ROS_AUTOMATIC_DISCOVERY_RANGE=SUBNET`, `FASTRTPS_DEFAULT_PROFILES_FILE=/etc/ros/fastdds-localhost.xml` (`127.0.0.1` UDPv4-only, no SHM). Cross-container outer ↔ inner `mig-podman` FastDDS `talker`/`listener` passed.
- **Services & Ports:** All 7 `supervisord` services (`selkies`, `sshd`, `ssh-ws`, `xrdp-sesman`, `xrdp`, `rdp-ws`, `podman`) `RUNNING`; ports `8080`, `2222`, `2223`, `3389`, `3390` listening at boot; ports `9876` (Blender MCP) and `8226` (Isaac Sim `python_server`) verified live on demand.
- **Rootless Podman & Air-Gap:** `DOCKER_HOST=unix:///run/user/1000/podman.sock`, `docker compose` smoke test passed, `~/.local` non-root ownership verified, `blender_mcp.pth` importable from system Python, `/etc/containers/registries.conf` present, `/opt/isaac-sim` mounted `:ro`.

![Desktop Preflight](assets/e2e-verification/01_desktop_preflight.png)

---

## 4. Custom 6-DOF Textured Arm & Blender 4.5 QA Record

- **Script:** [build_custom_6dof_arm.py](../../examples/e2e_custom_arm/scripts/build_custom_6dof_arm.py)
- **URDF:** [custom_arm.urdf](../../examples/e2e_custom_arm/urdf/custom_arm.urdf) (8 links, 6 revolute joints + fixed `ee_joint`, axes `Z, Y, Y, Z, Y, Z`)
- **Blender QA Verdict:** **`SHIP`** (all transforms applied `scale=(1,1,1)`, `COL_Visual` + `COL_Collision` convex proxies, 5× 1024×1024 local PBR PNG textures, zero external downloads).

| Hero Visual (`COL_Visual`) | Side & Joint Closeup | Collision Proxies (`COL_Collision`) |
|---|---|---|
| ![Blender Hero](assets/e2e-verification/02a_blender_visual_hero.png) | ![Blender Closeup](assets/e2e-verification/02b_blender_side_closeup.png) | ![Blender Collision](assets/e2e-verification/02c_blender_collision_proxies.png) |

---

## 5. Isaac Sim 6.2 + ROS 2 Jazzy + MoveIt 2 IK Quantitative Results

| Target | Target Position `(x, y, z)` m | `/compute_ik` | Solve Time (ms) | Max Joint Error (rad) | EE Position Error (cm) |
|---|---|---|---|---|---|
| **Target1_Red** | `(0.7344, -0.4079, 0.6139)` | `SUCCESS (1)` | `11.35` | `0.0012` | `0.156` |
| **Target2_Green** | `(0.4984, 0.3061, 1.0414)` | `SUCCESS (1)` | `0.88` | `0.0094` | `0.983` |
| **Target3_Blue** | `(0.8208, 0.1139, 0.2454)` | `SUCCESS (1)` | `16.11` | `0.0088` | `0.762` |

All 3 targets converged well within the `< 0.03 rad` and `< 2.0 cm` acceptance thresholds.

---

## 6. Visual Proof (Isaac Sim 6.2 RTX, RViz2 & Closed-Loop Video)

### Animated Preview & Full H.264 MP4
- **Full H.264 MP4 Recording (1280×720, 20 fps, 313 frames, 525 KB):** [e2e_arm_moveit_ik.mp4](assets/e2e-verification/e2e_arm_moveit_ik.mp4)

![Closed-Loop MoveIt 2 IK Preview](assets/e2e-verification/e2e_arm_moveit_ik_preview.gif)

### Keyframe Screenshots

| Imported Arm in Isaac Sim 6.2 | Home Pose | Target 1 (Red) |
|---|---|---|
| ![Isaac Imported](assets/e2e-verification/03_isaac_sim_imported_arm.png) | ![Home](assets/e2e-verification/04a_isaac_home.png) | ![Target 1](assets/e2e-verification/04b_isaac_target1.png) |

| Target 2 (Green) | Target 3 (Blue) | RViz2 Live Desktop |
|---|---|---|
| ![Target 2](assets/e2e-verification/04c_isaac_target2.png) | ![Target 3](assets/e2e-verification/04d_isaac_target3.png) | ![RViz2](assets/e2e-verification/04e_rviz2_moveit_sync.png) |

---

## 7. Issues Encountered & Fixes Applied

1. **Isaac Sim 6.2 `URDFImporter` Physics VariantSet:** `urdf-usd-converter v0.3.2` outputs a layered USD with `variantSet "Physics"` unselected by default, resulting in 0 joints loaded. Fixed in [isaac_sim_arm_bridge.py](../../examples/e2e_custom_arm/scripts/isaac_sim_arm_bridge.py) by selecting `"physx"` on `/custom_arm` and applying `UsdPhysics.DriveAPI` (`stiffness=4000.0`, `damping=400.0`, `maxForce=500.0`) to `joint_1..joint_6`.
2. **MoveIt 2 Jazzy `move_group` Parameters:** Plain `kinematics.yaml` / `joint_limits.yaml` files must be loaded via `yaml.safe_load` under `robot_description_kinematics` / `robot_description_planning`, and `planning_pipelines: ["ompl"]` requires `ompl.planning_plugins: ["ompl_interface/OMPLPlanner"]` in [move_group.launch.py](../../examples/e2e_custom_arm/ros2_ws/src/custom_arm_moveit_config/launch/move_group.launch.py).

---

## 8. Reproducibility Commands

```bash
# 1. Static Helm scope check
bash scripts/verify-helm-scope.sh

# 2. Build custom 6-DOF textured arm in Blender 4.5
docker exec -u dio robot-infra blender --background --python /workspace/robot-infra/examples/e2e_custom_arm/scripts/build_custom_6dof_arm.py

# 3. Launch Isaac Sim 6.2 + ROS 2 Jazzy Bridge
docker exec -d -u dio robot-infra bash -lc 'ISAAC_ENABLE_ROS2_BRIDGE=1 launch-isaac-sim --python /workspace/robot-infra/examples/e2e_custom_arm/scripts/isaac_sim_arm_bridge.py'

# 4. Launch MoveIt 2 move_group & run /compute_ik closed-loop demo
docker exec -u dio robot-infra bash -lc 'source /opt/ros/jazzy/setup.bash && source /tmp/e2e_ros2_ws/install/setup.bash && ros2 launch custom_arm_moveit_config move_group.launch.py &'
docker exec -u dio robot-infra bash -lc 'source /opt/ros/jazzy/setup.bash && source /tmp/e2e_ros2_ws/install/setup.bash && python3 /workspace/robot-infra/examples/e2e_custom_arm/ros2_ws/src/custom_arm_moveit_config/scripts/ik_closed_loop_demo.py'
```
