"""Closed-loop MoveIt 2 /compute_ik -> Isaac Sim /joint_command demo with TF FK verification."""

from __future__ import annotations

import json
import math
import os
import threading
import time
from pathlib import Path
from typing import Dict, List, Tuple

import rclpy
from geometry_msgs.msg import PoseStamped
from moveit_msgs.msg import PositionIKRequest
from moveit_msgs.srv import GetPositionIK
from rclpy.callback_groups import ReentrantCallbackGroup
from rclpy.executors import MultiThreadedExecutor
from rclpy.node import Node
from rclpy.parameter import Parameter
from sensor_msgs.msg import JointState
from tf2_ros import Buffer, TransformListener

JOINT_NAMES = ["joint_1", "joint_2", "joint_3", "joint_4", "joint_5", "joint_6"]
TARGETS: List[Tuple[str, Tuple[float, float, float]]] = [
    ("target1", (0.48, 0.25, 0.65)),
    ("target2", (0.35, -0.40, 0.55)),
    ("target3", (0.55, 0.00, 0.80)),
]
SEED_STATE = [0.2, -0.3, 0.5, 0.1, -0.4, 0.0]
PHASE_MARKER_FILE = "/tmp/e2e_phase_marker.txt"
METRICS_OUT = "/tmp/e2e_logs/ik_metrics.json"


class IKClosedLoopNode(Node):
    def __init__(self) -> None:
        super().__init__("ik_closed_loop_demo")
        self.set_parameters([Parameter("use_sim_time", Parameter.Type.BOOL, True)])
        self.cb_group = ReentrantCallbackGroup()

        self.joint_cmd_pub = self.create_publisher(JointState, "/joint_command", 10)
        self.joint_state_lock = threading.Lock()
        self.latest_joints: Dict[str, float] = {}
        self.create_subscription(
            JointState, "/joint_states", self._joint_state_cb, 10, callback_group=self.cb_group
        )

        self.ik_client = self.create_client(
            GetPositionIK, "/compute_ik", callback_group=self.cb_group
        )
        self.tf_buffer = Buffer()
        self.tf_listener = TransformListener(self.tf_buffer, self)

    def _joint_state_cb(self, msg: JointState) -> None:
        with self.joint_state_lock:
            for name, pos in zip(msg.name, msg.position):
                self.latest_joints[name] = float(pos)

    def get_current_q(self) -> List[float]:
        with self.joint_state_lock:
            return [self.latest_joints.get(j, 0.0) for j in JOINT_NAMES]

    def wait_for_joint_states(self, timeout_s: float = 30.0) -> bool:
        t0 = time.monotonic()
        while time.monotonic() - t0 < timeout_s:
            with self.joint_state_lock:
                if all(j in self.latest_joints for j in JOINT_NAMES):
                    return True
            time.sleep(0.1)
        return False

    def call_compute_ik_async(
        self, xyz: Tuple[float, float, float], seed: List[float], timeout_s: float = 15.0
    ) -> List[float]:
        req = GetPositionIK.Request()
        ik_req = PositionIKRequest()
        ik_req.group_name = "manipulator"
        ik_req.ik_link_name = "ee_link"
        ik_req.avoid_collisions = True

        ps = PoseStamped()
        ps.header.frame_id = "base_link"
        ps.pose.position.x = float(xyz[0])
        ps.pose.position.y = float(xyz[1])
        ps.pose.position.z = float(xyz[2])
        ps.pose.orientation.w = 1.0
        ik_req.pose_stamped = ps

        js = JointState()
        js.name = list(JOINT_NAMES)
        js.position = list(seed)
        ik_req.robot_state.joint_state = js
        req.ik_request = ik_req

        done_evt = threading.Event()
        result_holder: Dict[str, object] = {}

        def _on_done(fut) -> None:
            result_holder["resp"] = fut.result()
            done_evt.set()

        fut = self.ik_client.call_async(req)
        fut.add_done_callback(_on_done)
        if not done_evt.wait(timeout=timeout_s):
            raise TimeoutError(f"/compute_ik timed out for {xyz}")

        resp = result_holder["resp"]
        if resp.error_code.val != 1:
            raise RuntimeError(f"/compute_ik failed with error_code={resp.error_code.val} for {xyz}")

        sol_map = dict(zip(resp.solution.joint_state.name, resp.solution.joint_state.position))
        return [float(sol_map[j]) for j in JOINT_NAMES]

    def move_to(self, q_target: List[float], duration_s: float = 3.0) -> None:
        q_start = self.get_current_q()
        steps = max(1, int(duration_s * 20))
        for i in range(1, steps + 1):
            alpha = 0.5 * (1.0 - math.cos(math.pi * i / steps))
            q_cmd = [q_start[k] + alpha * (q_target[k] - q_start[k]) for k in range(6)]
            msg = JointState()
            msg.header.stamp = self.get_clock().now().to_msg()
            msg.name = list(JOINT_NAMES)
            msg.position = q_cmd
            self.joint_cmd_pub.publish(msg)
            time.sleep(0.05)

        # Hold target for settle
        for _ in range(30):
            msg = JointState()
            msg.header.stamp = self.get_clock().now().to_msg()
            msg.name = list(JOINT_NAMES)
            msg.position = list(q_target)
            self.joint_cmd_pub.publish(msg)
            time.sleep(0.05)

    def get_ee_position(self) -> Tuple[float, float, float]:
        tf = self.tf_buffer.lookup_transform("base_link", "ee_link", rclpy.time.Time())
        t = tf.transform.translation
        return (float(t.x), float(t.y), float(t.z))


def main() -> None:
    rclpy.init()
    node = IKClosedLoopNode()
    executor = MultiThreadedExecutor(num_threads=4)
    executor.add_node(node)
    spin_thread = threading.Thread(target=executor.spin, daemon=True)
    spin_thread.start()

    try:
        if not node.wait_for_joint_states(timeout_s=30.0):
            raise RuntimeError("Timed out waiting for /joint_states from Isaac Sim")
        if not node.ik_client.wait_for_service(timeout_sec=30.0):
            raise RuntimeError("Timed out waiting for /compute_ik service")

        # Home pose
        q_home = [0.0] * 6
        node.move_to(q_home, duration_s=2.0)
        Path(PHASE_MARKER_FILE).write_text("home", encoding="utf-8")
        time.sleep(0.5)

        metrics = []
        for name, xyz in TARGETS:
            q_sol = node.call_compute_ik_async(xyz, SEED_STATE)
            node.move_to(q_sol, duration_s=3.0)
            q_actual = node.get_current_q()
            max_q_err = max(abs(a - b) for a, b in zip(q_actual, q_sol))
            ee_xyz = node.get_ee_position()
            ee_err_m = math.sqrt(sum((a - b) ** 2 for a, b in zip(ee_xyz, xyz)))

            Path(PHASE_MARKER_FILE).write_text(name, encoding="utf-8")
            time.sleep(0.5)

            entry = {
                "target": name,
                "target_xyz": list(xyz),
                "ee_xyz": [round(v, 5) for v in ee_xyz],
                "ee_error_cm": round(ee_err_m * 100.0, 3),
                "q_target": [round(v, 4) for v in q_sol],
                "q_actual": [round(v, 4) for v in q_actual],
                "max_q_error_rad": round(max_q_err, 5),
            }
            metrics.append(entry)
            node.get_logger().info(
                f"[{name}] max_q_err={entry['max_q_error_rad']:.5f} rad, "
                f"ee_err={entry['ee_error_cm']:.3f} cm"
            )

        os.makedirs(os.path.dirname(METRICS_OUT), exist_ok=True)
        with open(METRICS_OUT, "w", encoding="utf-8") as f:
            json.dump({"targets": metrics}, f, indent=2)
        node.get_logger().info(f"Saved metrics to {METRICS_OUT}")
    finally:
        executor.shutdown()
        node.destroy_node()
        rclpy.shutdown()


if __name__ == "__main__":
    main()
