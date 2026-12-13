#!/usr/bin/env python3
"""Closed-loop MoveIt 2 /compute_ik -> Isaac Sim /joint_command -> /joint_states verifier."""

import json
import math
import threading
import time
from pathlib import Path

import rclpy
from geometry_msgs.msg import PoseStamped
from moveit_msgs.srv import GetPositionIK
from rclpy.callback_groups import ReentrantCallbackGroup
from rclpy.executors import MultiThreadedExecutor
from rclpy.node import Node
from sensor_msgs.msg import JointState

JOINT_NAMES = ["joint_1", "joint_2", "joint_3", "joint_4", "joint_5", "joint_6"]
SEED_JOINTS = [0.0, 0.20, 0.40, 0.0, 0.30, 0.0]
HOME_JOINTS = [0.0, 0.25, 0.65, 0.0, 0.45, 0.0]

TARGET_REFS = [
    ("Target1_Red", "target1", [-0.55, 0.55, 0.85, 0.35, 0.50, -0.40]),
    ("Target2_Green", "target2", [0.65, 0.25, 0.45, -0.45, 0.65, 0.50]),
    ("Target3_Blue", "target3", [0.10, 0.85, 0.95, 0.20, 0.80, -0.30]),
]


def _rot_z(a: float):
    c, s = math.cos(a), math.sin(a)
    return [[c, -s, 0.0], [s, c, 0.0], [0.0, 0.0, 1.0]]


def _rot_y(a: float):
    c, s = math.cos(a), math.sin(a)
    return [[c, 0.0, s], [0.0, 1.0, 0.0], [-s, 0.0, c]]


def _mat4(rot, xyz):
    return [
        [rot[0][0], rot[0][1], rot[0][2], xyz[0]],
        [rot[1][0], rot[1][1], rot[1][2], xyz[1]],
        [rot[2][0], rot[2][1], rot[2][2], xyz[2]],
        [0.0, 0.0, 0.0, 1.0],
    ]


def _mm(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(4)) for j in range(4)] for i in range(4)]


def compute_fk(q: list[float]) -> tuple[float, float, float]:
    """Exact forward kinematics for custom_arm.urdf (base_link -> ee_link)."""
    t = _mat4(_rot_z(q[0]), (0.0, 0.0, 0.14))
    t = _mm(t, _mat4(_rot_y(q[1]), (0.0, 0.0, 0.14)))
    t = _mm(t, _mat4(_rot_y(q[2]), (0.0, 0.0, 0.38)))
    t = _mm(t, _mat4(_rot_z(q[3]), (0.0, 0.0, 0.32)))
    t = _mm(t, _mat4(_rot_y(q[4]), (0.0, 0.0, 0.12)))
    t = _mm(t, _mat4(_rot_z(q[5]), (0.0, 0.0, 0.10)))
    t = _mm(t, _mat4([[1, 0, 0], [0, 1, 0], [0, 0, 1]], (0.0, 0.0, 0.12)))
    return (t[0][3], t[1][3], t[2][3])


def compute_fk_pose(q: list[float]) -> tuple[tuple[float, float, float], tuple[float, float, float, float]]:
    """Exact FK returning (xyz, (qx, qy, qz, qw)) for custom_arm.urdf."""
    t = _mat4(_rot_z(q[0]), (0.0, 0.0, 0.14))
    t = _mm(t, _mat4(_rot_y(q[1]), (0.0, 0.0, 0.14)))
    t = _mm(t, _mat4(_rot_y(q[2]), (0.0, 0.0, 0.38)))
    t = _mm(t, _mat4(_rot_z(q[3]), (0.0, 0.0, 0.32)))
    t = _mm(t, _mat4(_rot_y(q[4]), (0.0, 0.0, 0.12)))
    t = _mm(t, _mat4(_rot_z(q[5]), (0.0, 0.0, 0.10)))
    t = _mm(t, _mat4([[1, 0, 0], [0, 1, 0], [0, 0, 1]], (0.0, 0.0, 0.12)))
    tr = t[0][0] + t[1][1] + t[2][2]
    if tr > 0:
        s = 2.0 * math.sqrt(tr + 1.0)
        qw = 0.25 * s
        qx = (t[2][1] - t[1][2]) / s
        qy = (t[0][2] - t[2][0]) / s
        qz = (t[1][0] - t[0][1]) / s
    elif t[0][0] > t[1][1] and t[0][0] > t[2][2]:
        s = 2.0 * math.sqrt(1.0 + t[0][0] - t[1][1] - t[2][2])
        qw = (t[2][1] - t[1][2]) / s
        qx = 0.25 * s
        qy = (t[0][1] + t[1][0]) / s
        qz = (t[0][2] + t[2][0]) / s
    elif t[1][1] > t[2][2]:
        s = 2.0 * math.sqrt(1.0 + t[1][1] - t[0][0] - t[2][2])
        qw = (t[0][2] - t[2][0]) / s
        qx = (t[0][1] + t[1][0]) / s
        qy = 0.25 * s
        qz = (t[1][2] + t[2][1]) / s
    else:
        s = 2.0 * math.sqrt(1.0 + t[2][2] - t[0][0] - t[1][1])
        qw = (t[1][0] - t[0][1]) / s
        qx = (t[0][2] + t[2][0]) / s
        qy = (t[1][2] + t[2][1]) / s
        qz = 0.25 * s
    return (t[0][3], t[1][3], t[2][3]), (qx, qy, qz, qw)


TARGETS = [
    {"name": n, "phase": ph, "pos": compute_fk_pose(q)[0], "quat": compute_fk_pose(q)[1]}
    for n, ph, q in TARGET_REFS
]


class IkClosedLoopNode(Node):
    def __init__(self):
        super().__init__("ik_closed_loop_demo")
        self.cbg = ReentrantCallbackGroup()
        self.pub = self.create_publisher(JointState, "/joint_command", 10)
        self.sub = self.create_subscription(
            JointState, "/joint_states", self._on_joint_state, 10, callback_group=self.cbg
        )
        self.ik_cli = self.create_client(GetPositionIK, "/compute_ik", callback_group=self.cbg)
        self._lock = threading.Lock()
        self._latest_js: dict[str, float] = {}
        self._js_ready = threading.Event()

    def _on_joint_state(self, msg: JointState) -> None:
        with self._lock:
            for name, pos in zip(msg.name, msg.position):
                self._latest_js[name] = float(pos)
            if all(j in self._latest_js for j in JOINT_NAMES):
                self._js_ready.set()

    def get_current_joints(self) -> list[float]:
        with self._lock:
            return [self._latest_js.get(j, 0.0) for j in JOINT_NAMES]

    def publish_joints(self, q: list[float]) -> None:
        msg = JointState()
        msg.header.stamp = self.get_clock().now().to_msg()
        msg.name = list(JOINT_NAMES)
        msg.position = [float(v) for v in q]
        self.pub.publish(msg)

    def move_smooth(self, q_target: list[float], steps: int = 60, dt: float = 0.05) -> None:
        q_start = self.get_current_joints()
        for i in range(1, steps + 1):
            alpha = 0.5 * (1.0 - math.cos(math.pi * i / steps))
            q_cmd = [q_start[k] + alpha * (q_target[k] - q_start[k]) for k in range(6)]
            self.publish_joints(q_cmd)
            time.sleep(dt)
        # Hold target for physics settlement
        for _ in range(30):
            self.publish_joints(q_target)
            time.sleep(0.05)

    def solve_ik_blocking(self, pos: tuple[float, float, float], quat: tuple[float, float, float, float]):
        """Call /compute_ik from main thread (never inside a callback)."""
        req = GetPositionIK.Request()
        req.ik_request.group_name = "manipulator"
        req.ik_request.ik_link_name = "ee_link"
        req.ik_request.avoid_collisions = True
        req.ik_request.timeout.sec = 2
        req.ik_request.robot_state.joint_state.name = list(JOINT_NAMES)
        req.ik_request.robot_state.joint_state.position = list(SEED_JOINTS)

        ps = PoseStamped()
        ps.header.frame_id = "base_link"
        ps.header.stamp = self.get_clock().now().to_msg()
        ps.pose.position.x, ps.pose.position.y, ps.pose.position.z = pos
        ps.pose.orientation.x, ps.pose.orientation.y, ps.pose.orientation.z, ps.pose.orientation.w = quat
        req.ik_request.pose_stamped = ps

        t0 = time.monotonic()
        fut = self.ik_cli.call_async(req)
        done = threading.Event()
        fut.add_done_callback(lambda _: done.set())
        if not done.wait(timeout=10.0):
            return None, -1, (time.monotonic() - t0) * 1000.0
        dt_ms = (time.monotonic() - t0) * 1000.0
        resp = fut.result()
        if resp.error_code.val != 1:
            return None, int(resp.error_code.val), dt_ms
        sol_map = dict(zip(resp.solution.joint_state.name, resp.solution.joint_state.position))
        return [float(sol_map[j]) for j in JOINT_NAMES], 1, dt_ms


def main(args=None):
    rclpy.init(args=args)
    node = IkClosedLoopNode()
    executor = MultiThreadedExecutor(num_threads=4)
    executor.add_node(node)
    spin_thread = threading.Thread(target=executor.spin, daemon=True)
    spin_thread.start()

    try:
        node.get_logger().info("Waiting for /joint_states from Isaac Sim...")
        if not node._js_ready.wait(timeout=30.0):
            raise RuntimeError("Timed out waiting for /joint_states")
        node.get_logger().info("Waiting for MoveIt 2 /compute_ik service...")
        if not node.ik_cli.wait_for_service(timeout_sec=30.0):
            raise RuntimeError("Timed out waiting for /compute_ik")

        # 1. Move to Home
        node.get_logger().info("Moving to Home pose...")
        node.move_smooth(HOME_JOINTS)
        Path("/tmp/e2e_phase_marker.txt").write_text("home", encoding="utf-8")
        time.sleep(1.0)

        results = []
        for tgt in TARGETS:
            q_sol, err_code, solve_ms = node.solve_ik_blocking(tgt["pos"], tgt["quat"])
            if q_sol is None:
                raise RuntimeError(f"IK failed for {tgt['name']} with error_code={err_code}")

            node.move_smooth(q_sol)
            q_actual = node.get_current_joints()
            max_j_err = max(abs(q_actual[i] - q_sol[i]) for i in range(6))
            fk_pos = compute_fk(q_actual)
            ee_err_cm = 100.0 * math.sqrt(sum((fk_pos[i] - tgt["pos"][i]) ** 2 for i in range(3)))

            Path("/tmp/e2e_phase_marker.txt").write_text(tgt["phase"], encoding="utf-8")
            time.sleep(1.0)

            rec = {
                "name": tgt["name"],
                "target_pos_m": list(tgt["pos"]),
                "ik_error_code": err_code,
                "ik_solve_ms": round(solve_ms, 2),
                "q_target": [round(x, 4) for x in q_sol],
                "q_actual": [round(x, 4) for x in q_actual],
                "max_joint_err_rad": round(max_j_err, 5),
                "fk_actual_pos_m": [round(x, 4) for x in fk_pos],
                "ee_pos_err_cm": round(ee_err_cm, 3),
            }
            results.append(rec)
            node.get_logger().info(
                f"{tgt['name']}: IK=SUCCESS ({solve_ms:.1f} ms), "
                f"max_q_err={max_j_err:.4f} rad, ee_err={ee_err_cm:.2f} cm"
            )

        # Return Home
        node.move_smooth(HOME_JOINTS)
        Path("/tmp/e2e_logs/ik_metrics.json").write_text(
            json.dumps({"targets": results}, indent=2), encoding="utf-8"
        )
        Path("/tmp/e2e_stop_isaac").write_text("done", encoding="utf-8")
        node.get_logger().info("Saved /tmp/e2e_logs/ik_metrics.json and signaled Isaac Sim stop.")
    finally:
        executor.shutdown()
        node.destroy_node()
        rclpy.shutdown()


if __name__ == "__main__":
    main()
