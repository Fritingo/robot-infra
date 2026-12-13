"""Launch MoveIt 2 move_group (OMPL), robot_state_publisher, FollowJointTrajectory controller, and RViz2."""

import os
import yaml
from ament_index_python.packages import get_package_share_directory
from launch import LaunchDescription
from launch.actions import DeclareLaunchArgument
from launch.conditions import IfCondition
from launch.substitutions import LaunchConfiguration
from launch_ros.actions import Node


def generate_launch_description():
    launch_rviz = LaunchConfiguration("launch_rviz")
    pkg_share = get_package_share_directory("custom_arm_moveit_config")

    urdf_path = os.path.join(pkg_share, "urdf", "custom_arm.urdf")
    srdf_path = os.path.join(pkg_share, "config", "custom_arm.srdf")
    kinematics_path = os.path.join(pkg_share, "config", "kinematics.yaml")
    joint_limits_path = os.path.join(pkg_share, "config", "joint_limits.yaml")
    controllers_path = os.path.join(pkg_share, "config", "moveit_controllers.yaml")
    ompl_path = os.path.join(pkg_share, "config", "ompl_planning.yaml")
    rviz_cfg = os.path.join(pkg_share, "config", "moveit_e2e.rviz")

    with open(urdf_path, "r", encoding="utf-8") as f:
        robot_description = f.read()
    with open(srdf_path, "r", encoding="utf-8") as f:
        robot_description_semantic = f.read()
    with open(kinematics_path, "r", encoding="utf-8") as f:
        kinematics_cfg = yaml.safe_load(f)
    with open(joint_limits_path, "r", encoding="utf-8") as f:
        joint_limits_cfg = yaml.safe_load(f)
    with open(controllers_path, "r", encoding="utf-8") as f:
        controllers_cfg = yaml.safe_load(f)
    with open(ompl_path, "r", encoding="utf-8") as f:
        ompl_cfg = yaml.safe_load(f)

    rsp_node = Node(
        package="robot_state_publisher",
        executable="robot_state_publisher",
        output="screen",
        parameters=[{"robot_description": robot_description, "use_sim_time": True}],
    )

    ctrl_node = Node(
        package="custom_arm_moveit_config",
        executable="isaac_trajectory_controller.py",
        output="screen",
        parameters=[{"use_sim_time": True}],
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
            controllers_cfg,
            {
                "planning_pipelines": ["ompl"],
                "default_planning_pipeline": "ompl",
                "ompl": ompl_cfg,
                "moveit_manage_controllers": True,
                "trajectory_execution.allowed_execution_duration_scaling": 2.0,
                "trajectory_execution.allowed_goal_duration_margin": 2.0,
                "trajectory_execution.allowed_start_tolerance": 0.05,
            },
            {"use_sim_time": True},
        ],
    )

    rviz_node = Node(
        package="rviz2",
        executable="rviz2",
        output="screen",
        arguments=["-d", rviz_cfg],
        parameters=[
            {"robot_description": robot_description},
            {"robot_description_semantic": robot_description_semantic},
            {"robot_description_kinematics": kinematics_cfg},
            {"use_sim_time": True},
        ],
        condition=IfCondition(launch_rviz),
    )

    return LaunchDescription([
        DeclareLaunchArgument("launch_rviz", default_value="true"),
        rsp_node,
        ctrl_node,
        move_group_node,
        rviz_node,
    ])
