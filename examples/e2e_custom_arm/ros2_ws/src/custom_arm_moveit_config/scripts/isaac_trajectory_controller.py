#!/usr/bin/env python3
"""FollowJointTrajectory ActionServer bridging MoveIt 2 trajectories to Isaac Sim /joint_command."""

from __future__ import annotations

import threading
import time
from typing import Dict, List

import rclpy
from control_msgs.action import FollowJointTrajectory
from rclpy.action import ActionServer, CancelResponse, GoalResponse
from rclpy.callback_groups import ReentrantCallbackGroup
from rclpy.executors import MultiThreadedExecutor
from rclpy.node import Node
from rclpy.parameter import Parameter
from sensor_msgs.msg import JointState

JOINT_NAMES = ["joint_1", "joint_2", "joint_3", "joint_4", "joint_5", "joint_6"]


class IsaacTrajectoryController(Node):
    def __init__(self) -> None:
        super().__init__("isaac_trajectory_controller")
        self.set_parameters([Parameter("use_sim_time", Parameter.Type.BOOL, True)])
        self.cb_group = ReentrantCallbackGroup()
        self.joint_lock = threading.Lock()
        self.latest_joints: Dict[str, float] = {}

        self.cmd_pub = self.create_publisher(JointState, "/joint_command", 10)
        self.create_subscription(
            JointState, "/joint_states", self._js_cb, 10, callback_group=self.cb_group
        )
        self.action_server = ActionServer(
            self,
            FollowJointTrajectory,
            "/arm_controller/follow_joint_trajectory",
            execute_callback=self.execute_cb,
            goal_callback=self.goal_cb,
            cancel_callback=self.cancel_cb,
            callback_group=self.cb_group,
        )
        self.get_logger().info("FollowJointTrajectory server ready at /arm_controller/follow_joint_trajectory")

    def _js_cb(self, msg: JointState) -> None:
        with self.joint_lock:
            for name, pos in zip(msg.name, msg.position):
                self.latest_joints[name] = float(pos)

    def _get_q(self, names: List[str]) -> List[float]:
        with self.joint_lock:
            return [self.latest_joints.get(n, 0.0) for n in names]

    def goal_cb(self, _goal_request) -> GoalResponse:
        return GoalResponse.ACCEPT

    def cancel_cb(self, _goal_handle) -> CancelResponse:
        return CancelResponse.ACCEPT

    def execute_cb(self, goal_handle):
        traj = goal_handle.request.trajectory
        names = list(traj.joint_names) or list(JOINT_NAMES)
        points = list(traj.points)
        result = FollowJointTrajectory.Result()

        if not points:
            result.error_code = FollowJointTrajectory.Result.INVALID_GOAL
            goal_handle.abort()
            return result

        t0 = time.monotonic()
        fb = FollowJointTrajectory.Feedback()
        fb.joint_names = names

        for idx, pt in enumerate(points):
            if goal_handle.is_cancel_requested:
                result.error_code = FollowJointTrajectory.Result.SUCCESSFUL
                goal_handle.canceled()
                return result

            target_t = pt.time_from_start.sec + pt.time_from_start.nanosec * 1e-9
            prev_t = 0.0 if idx == 0 else (
                points[idx - 1].time_from_start.sec + points[idx - 1].time_from_start.nanosec * 1e-9
            )
            prev_q = self._get_q(names) if idx == 0 else list(points[idx - 1].positions)
            next_q = list(pt.positions)
            dt = max(0.02, target_t - prev_t)
            steps = max(1, int(dt / 0.02))

            for s in range(1, steps + 1):
                alpha = s / steps
                q_cmd = [prev_q[k] + alpha * (next_q[k] - prev_q[k]) for k in range(len(names))]
                msg = JointState()
                msg.header.stamp = self.get_clock().now().to_msg()
                msg.name = names
                msg.position = q_cmd
                self.cmd_pub.publish(msg)
                time.sleep(0.02)

            actual = self._get_q(names)
            fb.actual.positions = actual
            fb.desired.positions = next_q
            fb.error.positions = [d - a for d, a in zip(next_q, actual)]
            goal_handle.publish_feedback(fb)

        # Hold final point briefly for Isaac Sim physics settlement
        goal_q = list(points[-1].positions)
        settle_start = time.monotonic()
        while time.monotonic() - settle_start < 1.5:
            msg = JointState()
            msg.header.stamp = self.get_clock().now().to_msg()
            msg.name = names
            msg.position = goal_q
            self.cmd_pub.publish(msg)
            actual = self._get_q(names)
            if max(abs(a - b) for a, b in zip(actual, goal_q)) < 0.015:
                break
            time.sleep(0.04)

        result.error_code = FollowJointTrajectory.Result.SUCCESSFUL
        goal_handle.succeed()
        self.get_logger().info(
            f"Executed {len(points)} trajectory points in {time.monotonic() - t0:.2f}s"
        )
        return result


def main() -> None:
    rclpy.init()
    node = IsaacTrajectoryController()
    executor = MultiThreadedExecutor(num_threads=4)
    executor.add_node(node)
    try:
        executor.spin()
    finally:
        executor.shutdown()
        node.destroy_node()
        rclpy.shutdown()


if __name__ == "__main__":
    main()
