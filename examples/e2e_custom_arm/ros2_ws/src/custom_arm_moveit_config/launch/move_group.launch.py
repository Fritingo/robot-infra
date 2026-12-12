"""Launch MoveIt 2 move_group and robot_state_publisher for custom_arm."""

import os
import yaml
from ament_index_python.packages import get_package_share_directory
from launch import LaunchDescription
from launch_ros.actions import Node


def generate_launch_description():
    pkg_share = get_package_share_directory("custom_arm_moveit_config")
    urdf_path = os.path.join(pkg_share, "urdf", "custom_arm.urdf")
    srdf_path = os.path.join(pkg_share, "config", "custom_arm.srdf")
    kinematics_path = os.path.join(pkg_share, "config", "kinematics.yaml")
    joint_limits_path = os.path.join(pkg_share, "config", "joint_limits.yaml")

    with open(urdf_path, "r", encoding="utf-8") as f:
        robot_description = f.read()
    with open(srdf_path, "r", encoding="utf-8") as f:
        robot_description_semantic = f.read()
    with open(kinematics_path, "r", encoding="utf-8") as f:
        kinematics_cfg = yaml.safe_load(f)
    with open(joint_limits_path, "r", encoding="utf-8") as f:
        joint_limits_cfg = yaml.safe_load(f)

    rsp_node = Node(
        package="robot_state_publisher",
        executable="robot_state_publisher",
        output="screen",
        parameters=[{"robot_description": robot_description, "use_sim_time": True}],
    )

    move_group_node = Node(
        package="moveit_ros_move_group",
        executable="move_group",
        output="screen",
        parameters=[
            {"robot_description": robot_description},
            {"robot_description_semantic": robot_description_semantic},
            {"robot_description_kinematics": kinematics_cfg},
            {"robot_description_planning": joint_limits_cfg},
            {
                "planning_pipelines": ["ompl"],
                "default_planning_pipeline": "ompl",
                "ompl": {
                    "planning_plugins": ["ompl_interface/OMPLPlanner"],
                },
            },
            {"use_sim_time": True},
        ],
    )

    return LaunchDescription([rsp_node, move_group_node])
