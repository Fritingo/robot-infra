#!/usr/bin/env python3
"""MoveIt 2 OMPL collision-free planning + FollowJointTrajectory execution demo using SSOT YAML."""

from __future__ import annotations

import json
import math
import os
import threading
import time
from pathlib import Path
from typing import Dict, List, Tuple

import rclpy
import yaml
from geometry_msgs.msg import Pose
from moveit_msgs.action import MoveGroup
from moveit_msgs.msg import (
    CollisionObject,
    Constraints,
    JointConstraint,
    MotionPlanRequest,
    PlanningOptions,
    PlanningScene,
    PositionIKRequest,
)
from moveit_msgs.srv import GetPositionIK, GetStateValidity
from rclpy.action import ActionClient
from rclpy.callback_groups import ReentrantCallbackGroup
from rclpy.executors import MultiThreadedExecutor
from rclpy.node import Node
from rclpy.parameter import Parameter
from rclpy.qos import DurabilityPolicy, QoSProfile, ReliabilityPolicy
from sensor_msgs.msg import JointState
from shape_msgs.msg import SolidPrimitive
from tf2_ros import Buffer, TransformListener
from visualization_msgs.msg import Marker, MarkerArray

JOINT_NAMES = ["joint_1", "joint_2", "joint_3", "joint_4", "joint_5", "joint_6"]
DEFAULT_SCENARIO = Path(__file__).resolve().parents[4] / "spec" / "scenario_targets.yaml"
PHASE_MARKER_FILE = "/tmp/e2e_phase_marker.txt"
METRICS_OUT = "/tmp/e2e_logs/moveit_ompl_metrics.json"


class MoveItOMPLDemo(Node):
    def __init__(self, scenario_path: Path) -> None:
        super().__init__("moveit_ompl_demo")
        self.set_parameters([Parameter("use_sim_time", Parameter.Type.BOOL, True)])
        self.cb_group = ReentrantCallbackGroup()
        self.scenario = yaml.safe_load(scenario_path.read_text(encoding="utf-8"))

        self.joint_lock = threading.Lock()
        self.latest_joints: Dict[str, float] = {}
        self.create_subscription(
            JointState, "/joint_states", self._js_cb, 10, callback_group=self.cb_group
        )

        latched_qos = QoSProfile(
            depth=1,
            reliability=ReliabilityPolicy.RELIABLE,
            durability=DurabilityPolicy.TRANSIENT_LOCAL,
        )
        self.marker_pub = self.create_publisher(MarkerArray, "/e2e/target_markers", latched_qos)
        self.scene_pub = self.create_publisher(PlanningScene, "/planning_scene", 10)

        self.ik_client = self.create_client(
            GetPositionIK, "/compute_ik", callback_group=self.cb_group
        )
        self.validity_client = self.create_client(
            GetStateValidity, "/check_state_validity", callback_group=self.cb_group
        )
        self.move_client = ActionClient(
            self, MoveGroup, "/move_action", callback_group=self.cb_group
        )
        self.tf_buffer = Buffer()
        self.tf_listener = TransformListener(self.tf_buffer, self)

    def _js_cb(self, msg: JointState) -> None:
        with self.joint_lock:
            for name, pos in zip(msg.name, msg.position):
                self.latest_joints[name] = float(pos)

    def get_current_q(self) -> List[float]:
        with self.joint_lock:
            return [self.latest_joints.get(j, 0.0) for j in JOINT_NAMES]

    def wait_for_ready(self, timeout_s: float = 30.0) -> None:
        t0 = time.monotonic()
        while time.monotonic() - t0 < timeout_s:
            with self.joint_lock:
                ready = all(j in self.latest_joints for j in JOINT_NAMES)
            if ready:
                break
            time.sleep(0.1)
        else:
            raise RuntimeError("Timed out waiting for /joint_states")
        if not self.ik_client.wait_for_service(timeout_sec=timeout_s):
            raise RuntimeError("Timed out waiting for /compute_ik")
        if not self.validity_client.wait_for_service(timeout_sec=timeout_s):
            raise RuntimeError("Timed out waiting for /check_state_validity")
        if not self.move_client.wait_for_server(timeout_sec=timeout_s):
            raise RuntimeError("Timed out waiting for /move_action")

    def publish_markers_and_obstacle(self) -> None:
        obs = self.scenario["obstacle"]
        frame_id = self.scenario.get("frame_id", "base_link")

        ma = MarkerArray()
        # Obstacle marker
        om = Marker()
        om.header.frame_id = frame_id
        om.ns = "obstacle"
        om.id = 0
        om.type = Marker.CUBE
        om.action = Marker.ADD
        om.pose.position.x, om.pose.position.y, om.pose.position.z = [float(v) for v in obs["position"]]
        om.pose.orientation.w = 1.0
        om.scale.x, om.scale.y, om.scale.z = [float(v) for v in obs["size"]]
        om.color.r, om.color.g, om.color.b = [float(v) for v in obs["color_rgb"]]
        om.color.a = 0.90
        ma.markers.append(om)

        # Target spheres
        for idx, tgt in enumerate(self.scenario["targets"], start=1):
            m = Marker()
            m.header.frame_id = frame_id
            m.ns = "targets"
            m.id = idx
            m.type = Marker.SPHERE
            m.action = Marker.ADD
            m.pose.position.x, m.pose.position.y, m.pose.position.z = [float(v) for v in tgt["position"]]
            m.pose.orientation.w = 1.0
            m.scale.x = m.scale.y = m.scale.z = 0.064
            m.color.r, m.color.g, m.color.b = [float(v) for v in tgt["color_rgb"]]
            m.color.a = 0.95
            ma.markers.append(m)
        self.marker_pub.publish(ma)

        # MoveIt PlanningScene collision object
        co = CollisionObject()
        co.header.frame_id = frame_id
        co.id = obs["name"]
        prim = SolidPrimitive()
        prim.type = SolidPrimitive.BOX
        prim.dimensions = [float(v) for v in obs["size"]]
        pose = Pose()
        pose.position.x, pose.position.y, pose.position.z = [float(v) for v in obs["position"]]
        pose.orientation.w = 1.0
        co.primitives.append(prim)
        co.primitive_poses.append(pose)
        co.operation = CollisionObject.ADD

        ps = PlanningScene()
        ps.is_diff = True
        ps.world.collision_objects.append(co)
        for _ in range(5):
            self.scene_pub.publish(ps)
            time.sleep(0.1)

    def compute_ik(self, xyz: List[float], seed: List[float], timeout_s: float = 10.0) -> Tuple[List[float], float]:
        req = GetPositionIK.Request()
        ik = PositionIKRequest()
        ik.group_name = "arm"
        ik.ik_link_name = "ee_link"
        ik.avoid_collisions = True
        ik.pose_stamped.header.frame_id = self.scenario.get("frame_id", "base_link")
        ik.pose_stamped.pose.position.x = float(xyz[0])
        ik.pose_stamped.pose.position.y = float(xyz[1])
        ik.pose_stamped.pose.position.z = float(xyz[2])
        ik.pose_stamped.pose.orientation.w = 1.0
        js = JointState()
        js.name = list(JOINT_NAMES)
        js.position = [float(v) for v in seed]
        ik.robot_state.joint_state = js
        req.ik_request = ik

        done = threading.Event()
        holder: Dict[str, object] = {}
        t0 = time.monotonic()

        def _cb(fut) -> None:
            holder["resp"] = fut.result()
            done.set()

        self.ik_client.call_async(req).add_done_callback(_cb)
        if not done.wait(timeout=timeout_s):
            raise TimeoutError(f"/compute_ik timed out for {xyz}")
        solve_ms = (time.monotonic() - t0) * 1000.0
        resp = holder["resp"]
        if resp.error_code.val != 1:
            raise RuntimeError(f"/compute_ik failed (code={resp.error_code.val}) for {xyz}")
        sol = dict(zip(resp.solution.joint_state.name, resp.solution.joint_state.position))
        return [float(sol[j]) for j in JOINT_NAMES], solve_ms

    def plan_and_execute(self, q_goal: List[float], timeout_s: float = 45.0) -> Tuple[int, float, int]:
        goal = MoveGroup.Goal()
        req = MotionPlanRequest()
        req.group_name = "arm"
        req.pipeline_id = "ompl"
        req.planner_id = "RRTConnectkConfigDefault"
        req.num_planning_attempts = 10
        req.allowed_planning_time = 8.0
        req.max_velocity_scaling_factor = 0.6
        req.max_acceleration_scaling_factor = 0.6

        c = Constraints()
        for jname, qval in zip(JOINT_NAMES, q_goal):
            jc = JointConstraint()
            jc.joint_name = jname
            jc.position = float(qval)
            jc.tolerance_above = 0.005
            jc.tolerance_below = 0.005
            jc.weight = 1.0
            c.joint_constraints.append(jc)
        req.goal_constraints.append(c)

        opts = PlanningOptions()
        opts.plan_only = False
        opts.replan = True
        opts.replan_attempts = 2
        goal.request = req
        goal.planning_options = opts

        done = threading.Event()
        holder: Dict[str, object] = {}

        def _on_goal(fut) -> None:
            gh = fut.result()
            if not gh.accepted:
                holder["err"] = "goal rejected"
                done.set()
                return
            gh.get_result_async().add_done_callback(_on_res)

        def _on_res(fut) -> None:
            holder["res"] = fut.result().result
            done.set()

        self.move_client.send_goal_async(goal).add_done_callback(_on_goal)
        if not done.wait(timeout=timeout_s):
            raise TimeoutError("MoveGroup /move_action timed out")
        if "err" in holder:
            raise RuntimeError(str(holder["err"]))
        res = holder["res"]
        traj_pts = list(res.planned_trajectory.joint_trajectory.points)
        return int(res.error_code.val), float(res.planning_time), traj_pts

    def is_state_valid(self, q: List[float], timeout_s: float = 5.0) -> bool:
        req = GetStateValidity.Request()
        req.group_name = "arm"
        req.robot_state.joint_state.name = list(JOINT_NAMES)
        req.robot_state.joint_state.position = [float(v) for v in q]
        done = threading.Event()
        holder: Dict[str, object] = {}

        def _cb(fut) -> None:
            holder["resp"] = fut.result()
            done.set()

        self.validity_client.call_async(req).add_done_callback(_cb)
        if not done.wait(timeout=timeout_s):
            return False
        return bool(holder["resp"].valid)

    def get_ee_xyz(self) -> Tuple[float, float, float]:
        tf = self.tf_buffer.lookup_transform("base_link", "ee_link", rclpy.time.Time())
        t = tf.transform.translation
        return (float(t.x), float(t.y), float(t.z))


def main() -> None:
    scenario_path = Path(os.environ.get("E2E_SCENARIO_YAML", str(DEFAULT_SCENARIO)))
    rclpy.init()
    node = MoveItOMPLDemo(scenario_path)
    executor = MultiThreadedExecutor(num_threads=4)
    executor.add_node(node)
    threading.Thread(target=executor.spin, daemon=True).start()

    try:
        node.wait_for_ready()
        node.publish_markers_and_obstacle()

        # Home pose
        code, plan_s, traj_pts = node.plan_and_execute([0.0] * 6)
        node.get_logger().info(f"[home] MoveGroup code={code}, plan={plan_s:.3f}s, pts={len(traj_pts)}")
        Path(PHASE_MARKER_FILE).write_text("home", encoding="utf-8")
        time.sleep(0.6)

        metrics = []
        q_solutions: List[List[float]] = []
        obstacle_avoidance: Dict[str, object] = {
            "pillar_height_m": float(node.scenario["obstacle"]["size"][2]),
        }

        for idx, tgt in enumerate(node.scenario["targets"]):
            name = tgt["name"]
            xyz = [float(v) for v in tgt["position"]]
            seed = [float(v) for v in tgt["seed_q"]]
            q_sol, ik_ms = node.compute_ik(xyz, seed)
            q_solutions.append(q_sol)

            # Before Target1 -> Target2 transit, check naive linear interpolation vs OMPL
            if idx == 1 and len(q_solutions) >= 2:
                q_prev = q_solutions[0]
                naive_invalid = 0
                for s in range(21):
                    a = s / 20.0
                    q_lin = [q_prev[k] + a * (q_sol[k] - q_prev[k]) for k in range(6)]
                    if not node.is_state_valid(q_lin):
                        naive_invalid += 1
                obstacle_avoidance["naive_linear_samples"] = 21
                obstacle_avoidance["naive_linear_invalid_states"] = naive_invalid

            code, plan_s, traj_pts = node.plan_and_execute(q_sol)
            if code != 1:
                raise RuntimeError(f"MoveGroup failed for {name}: error_code={code}")

            if idx == 1:
                ompl_invalid = sum(
                    1 for pt in traj_pts if not node.is_state_valid(list(pt.positions))
                )
                obstacle_avoidance["ompl_waypoints_checked"] = len(traj_pts)
                obstacle_avoidance["ompl_invalid_states"] = ompl_invalid

            time.sleep(0.4)
            q_actual = node.get_current_q()
            max_q_err = max(abs(a - b) for a, b in zip(q_actual, q_sol))
            ee_xyz = node.get_ee_xyz()
            ee_err_cm = math.sqrt(sum((a - b) ** 2 for a, b in zip(ee_xyz, xyz))) * 100.0

            Path(PHASE_MARKER_FILE).write_text(tgt["phase"], encoding="utf-8")
            time.sleep(0.6)

            entry = {
                "target": name,
                "target_xyz": xyz,
                "ee_xyz": [round(v, 5) for v in ee_xyz],
                "ee_error_cm": round(ee_err_cm, 3),
                "ik_solve_ms": round(ik_ms, 2),
                "ompl_plan_s": round(plan_s, 3),
                "trajectory_points": len(traj_pts),
                "move_group_code": code,
                "max_q_error_rad": round(max_q_err, 5),
            }
            metrics.append(entry)
            node.get_logger().info(
                f"[{name}] code={code} ompl={plan_s:.3f}s pts={len(traj_pts)} "
                f"q_err={max_q_err:.5f} rad ee_err={ee_err_cm:.3f} cm"
            )

        # Return home
        node.plan_and_execute([0.0] * 6)
        os.makedirs(os.path.dirname(METRICS_OUT), exist_ok=True)
        Path(METRICS_OUT).write_text(
            json.dumps({"targets": metrics, "obstacle_avoidance": obstacle_avoidance}, indent=2),
            encoding="utf-8",
        )
        node.get_logger().info(f"Saved metrics to {METRICS_OUT}")
    finally:
        executor.shutdown()
        node.destroy_node()
        rclpy.shutdown()


if __name__ == "__main__":
    main()
