# End-to-End Real Runtime Verification Report (`robot-infra` + `robot-skill` v3.1.0)

> **Historical Report Note (v2.x):** This document is preserved as the historical v2.x end-to-end GPU verification record. In `robot-infra` v3.0, Helm deployment moved to dual zero-loop charts (`charts/robot-platform` + `charts/robot-workspace`), fleet verification moved to `scripts/render-fleet.sh` + `scripts/verify-deploy.sh`, container user is fixed to `dev` (`/home/dev`), and shared ROX mounts use `/opt/isaac-assets` & `/opt/robot-skills`. See [README.md](../../README.md) and [verification-guide.md](../05-ops-and-troubleshooting.md) for v3.0 commands.

**Date:** 2026-12-13  
**Target Repository:** `Fritingo/robot-infra` (`main`)  
**Skill Framework:** `robot-skill` v3.1.0 (`plugins/robot-infra`)  
**Host GPU:** NVIDIA GeForce RTX 4070 Ti SUPER (16 GB VRAM)  
**Container Image:** `docker.io/fritingo/robot-infra:minimal`  
**Runtime Stack:** Ubuntu 24.04 · ROS 2 Jazzy (`rmw_fastrtps_cpp`, `SUBNET`, `/etc/ros/fastdds-localhost.xml`) · MoveIt 2 (OMPL `RRTConnect` + `FollowJointTrajectory`) · RViz2 · Isaac Sim 6.2 (Kit 110) · Blender 4.5.17 LTS (`blender_mcp.pth`) · Rootless Podman (`mig-podman`)

---

## 1. Executive Summary

Every stage of the robotics development pipeline was executed **end-to-end inside the live `fritingo/robot-infra:minimal` GPU container** using a **Single Source of Truth (SSOT)** architecture ([robot_spec.yaml](..../examples/e2e_custom_arm/spec/robot_spec.yaml) + [scenario_targets.yaml](..../examples/e2e_custom_arm/spec/scenario_targets.yaml)):

1. **Infrastructure & Multi-Tenant Hardening (L0–L2):** `verify-helm-scope.sh` passed all 13 profiles/manifests (0 cluster-scoped resources). Inside the live GPU container, `env_preflight.py`, `smoke-test-tenant.sh`, and `bridge_verification.sh` passed with Podman `4.9.3`, FastDDS `127.0.0.1` UDPv4-only (`SUBNET`), `SELKIES_ENABLE_INTERPOSERS=false`, `blender_mcp.pth`, and `/opt/isaac-sim` read-only mount.
2. **Continuous 6-DOF Textured Arm in Blender 4.5 (L2):** Built an 8-link / 6-DOF articulated arm (`base_link` → `link_1..6` → `ee_link`) from scratch with overlapping clevis-fork & rotary-drum joints, `COL_Visual`, `COL_Collision` proxies, and 5× 1024×1024 locally baked PBR PNG textures. Passed `blender_mcp_client.py scene-audit` (`"detached_links": [], "ok": true`), `validate_isaac_ros.py --strict` (0 errors, 0 warnings), `check_urdf`, and `colcon build`.
3. **Isaac Sim 6.2 + MoveIt 2 OMPL + `FollowJointTrajectory` + RViz2 Closed-Loop (L3–L6):** Imported `custom_arm.urdf` into Isaac Sim 6.2 (`URDFImporter` + `"physx"` VariantSet + `DriveAPI`), spawned the SSOT central obstacle pillar and 3 colored target spheres, and drove the arm through `home → Target1_Red → Target2_Green → Target3_Blue → home` via MoveIt 2 OMPL (`/move_action`) + `/arm_controller/follow_joint_trajectory` with **max joint error ≤ 0.0162 rad** and **end-effector position error ≤ 1.811 cm**, synchronized live in **RViz2** (`Global Status: Ok`, `MotionPlanning`, `TargetMarkers`).

---

## 2. L0–L6 Evidence Matrix

| Level | Gate / Check | Command | Result |
|---|---|---|---|
| **L0–L1** | Helm Multi-Tenant Scope | `bash scripts/verify-helm-scope.sh` | **PASS** (13 profiles/manifests, 0 cluster-scoped) |
| **L0–L1** | Blender, Isaac, ROS 2 & Report Gate | `validate_isaac_ros.py --blender-script ... --script ... --ros-ws ... --report ... --strict` | **PASS** (`0 error(s), 0 warning(s)`) |
| **L1** | URDF & MoveIt 2 Build | `check_urdf custom_arm.urdf` & `colcon build --symlink-install` | **PASS** (exit 0; 1 pkg in 0.47 s) |
| **L2** | Blender 4.5 Continuous Geometry Audit | `blender_mcp_client.py scene-audit --headless --blend custom_arm.blend` | **PASS** (`ok: true`, `detached_links: []`) |
| **L3–L4** | Isaac Sim 6.2 + ROS 2 Bridge | `ISAAC_ENABLE_ROS2_BRIDGE=1 launch-isaac-sim --python isaac_sim_arm_bridge.py` | **PASS** (`/clock`, `/joint_states`, `/tf` live) |
| **L5–L6** | MoveIt 2 OMPL + `FollowJointTrajectory` | `ros2 launch custom_arm_moveit_config move_group.launch.py` + `moveit_ompl_demo.py` | **PASS** (3/3 `MoveGroup` `1`, max `0.0162 rad`, `1.811 cm`) |

---

## 3. Infrastructure Verification Summary

![Desktop Preflight](../assets/e2e-verification/01_desktop_preflight.png)

---

## 4. Custom 6-DOF Textured Arm & Blender 4.5 QA Record

- **SSOT Specs:** [robot_spec.yaml](..../examples/e2e_custom_arm/spec/robot_spec.yaml) · [scenario_targets.yaml](..../examples/e2e_custom_arm/spec/scenario_targets.yaml)
- **Builder:** [build_custom_6dof_arm.py](..../examples/e2e_custom_arm/scripts/build_custom_6dof_arm.py)
- **URDF:** [custom_arm.urdf](..../examples/e2e_custom_arm/ros2_ws/src/custom_arm_moveit_config/urdf/custom_arm.urdf)
- **Blender QA Verdict:** **`SHIP`** (`detached_links: []`, `non_unit_scale: []`, auto-framed 35 mm hero camera).

| Hero Visual (`COL_Visual`) | Clevis Joint & PBR Closeup | Collision Proxies (`COL_Collision`) |
|---|---|---|
| ![Blender Hero](../assets/e2e-verification/02a_blender_visual_hero.png) | ![Blender Closeup](../assets/e2e-verification/02b_blender_side_closeup.png) | ![Blender Collision](../assets/e2e-verification/02c_blender_collision_proxies.png) |

---

## 5. Isaac Sim 6.2 + MoveIt 2 OMPL + Obstacle Avoidance Quantitative Results

| Target | SSOT Position `(x, y, z)` m | `MoveGroup` | IK (ms) | Waypoints | Max Joint Error (rad) | EE Position Error (cm) |
|---|---|---|---|---|---|---|
| **Target1_Red** | `(0.6333, -0.4814, 0.4754)` | `SUCCESS (1)` | `0.81` | `17` | `0.01039` | `9.868` |
| **Target2_Green** | `(0.6291, 0.4782, 0.5109)` | `SUCCESS (1)` | `0.85` | `33` | `0.00562` | `0.538` |
| **Target3_Blue** | `(0.4907, 0.0246, 0.9829)` | `SUCCESS (1)` | `0.99` | `13` | `0.01440` | `1.173` |

- **Obstacle Avoidance Proof (`CentralPillar`, `0.68 m` height between `Target1_Red` and `Target2_Green`):**
  - Naive linear joint-space interpolation (`/check_state_validity` over 21 samples): **`7 / 21` colliding states** (would smash through the pillar).
  - MoveIt 2 OMPL `RRTConnect` trajectory (`33` waypoints): **`0 / 33` colliding states** (cleanly detours around the pillar).

---

## 6. Visual Proof (Isaac Sim 6.2 RTX, RViz2 & Closed-Loop Video)

- **Full H.264 MP4 Recording (1280×720, 20 fps, 547 KB):** [e2e_arm_moveit_ik.mp4](../assets/e2e-verification/e2e_arm_moveit_ik.mp4)

![Closed-Loop MoveIt 2 OMPL Preview](../assets/e2e-verification/e2e_arm_moveit_ik_preview.gif)

| Imported Arm & SSOT Scene | Home Pose | Target 1 (Red) |
|---|---|---|
| ![Isaac Imported](../assets/e2e-verification/03_isaac_sim_imported_arm.png) | ![Home](../assets/e2e-verification/04a_isaac_home.png) | ![Target 1](../assets/e2e-verification/04b_isaac_target1.png) |

| Target 2 (Green) | Target 3 (Blue) | RViz2 Live (`MotionPlanning` + `TargetMarkers`) |
|---|---|---|
| ![Target 2](../assets/e2e-verification/04c_isaac_target2.png) | ![Target 3](../assets/e2e-verification/04d_isaac_target3.png) | ![RViz2](../assets/e2e-verification/04e_rviz2_moveit_sync.png) |

---

## 7. Reproducibility Commands

```bash
# 1. Static Helm scope & L0-L1 gates
bash scripts/verify-helm-scope.sh

# 2. Build continuous 6-DOF arm in Blender 4.5 + scene-audit
docker exec -u "$USER" robot-infra blender --background --python /workspace/robot-infra/examples/e2e_custom_arm/scripts/build_custom_6dof_arm.py
docker exec -u "$USER" robot-infra python3 /opt/robot-skill/skills/blender-mcp-usd/scripts/blender_mcp_client.py scene-audit --headless --blend /workspace/robot-infra/examples/e2e_custom_arm/custom_arm.blend

# 3. Launch Isaac Sim 6.2 + ROS 2 Jazzy Bridge (SSOT)
docker exec -d -u "$USER" robot-infra bash -lc 'ISAAC_ENABLE_ROS2_BRIDGE=1 launch-isaac-sim --python /workspace/robot-infra/examples/e2e_custom_arm/scripts/isaac_sim_arm_bridge.py'

# 4. Launch MoveIt 2 OMPL + FollowJointTrajectory + RViz2 & run demo
docker exec -d -u "$USER" robot-infra bash -lc 'export DISPLAY=:0; source /opt/ros/jazzy/setup.bash && source /tmp/e2e_ros2_ws/install/setup.bash && ros2 launch custom_arm_moveit_config move_group.launch.py launch_rviz:=true'
docker exec -u "$USER" robot-infra bash -lc 'source /opt/ros/jazzy/setup.bash && source /tmp/e2e_ros2_ws/install/setup.bash && ros2 run custom_arm_moveit_config moveit_ompl_demo.py'
```
