cmake_minimum_required(VERSION 3.16)
project(custom_arm_moveit_config)

find_package(ament_cmake REQUIRED)

install(DIRECTORY config launch meshes urdf
  DESTINATION share/${PROJECT_NAME}
)

install(PROGRAMS scripts/ik_closed_loop_demo.py
  DESTINATION lib/${PROJECT_NAME}
)

ament_package()
