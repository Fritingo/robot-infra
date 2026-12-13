cmake_minimum_required(VERSION 3.8)
project(custom_arm_moveit_config)

find_package(ament_cmake REQUIRED)

install(DIRECTORY config launch urdf meshes
  DESTINATION share/${PROJECT_NAME}
)

install(PROGRAMS
  scripts/isaac_trajectory_controller.py
  scripts/moveit_ompl_demo.py
  DESTINATION lib/${PROJECT_NAME}
)

ament_package()
