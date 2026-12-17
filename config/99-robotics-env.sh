#!/usr/bin/env bash
# Robotics & ROS 2 Jazzy environment setup

if [ "${ROS_FASTDDS_PROFILE:-localhost}" = "shm" ] && [ -f /etc/ros/fastdds-shm.xml ]; then
    if [ -z "${FASTRTPS_DEFAULT_PROFILES_FILE:-}" ] || [ "${FASTRTPS_DEFAULT_PROFILES_FILE:-}" = "/etc/ros/fastdds-localhost.xml" ]; then
        export FASTRTPS_DEFAULT_PROFILES_FILE="/etc/ros/fastdds-shm.xml"
    fi
    if [ -z "${FASTDDS_DEFAULT_PROFILES_FILE:-}" ] || [ "${FASTDDS_DEFAULT_PROFILES_FILE:-}" = "/etc/ros/fastdds-localhost.xml" ]; then
        export FASTDDS_DEFAULT_PROFILES_FILE="/etc/ros/fastdds-shm.xml"
    fi
fi

if [ -n "${_ROBOTICS_ENV_LOADED:-}" ] && [ -n "${AMENT_PREFIX_PATH:-}" ]; then
    return 0 2>/dev/null || exit 0
fi
export _ROBOTICS_ENV_LOADED=1

if [ -f /tmp/pod-robotics.env ]; then
    # shellcheck disable=SC1091
    . /tmp/pod-robotics.env
fi

export HOME="${HOME:-$(getent passwd 1000 | cut -d: -f6 || echo /home/ubuntu)}"
export PATH="${HOME}/.local/bin:/opt/ros/jazzy/bin:${PATH}"
export ROS_DISTRO=jazzy
export ROS_DOMAIN_ID="${ROS_DOMAIN_ID:-0}"
# fastdds-localhost.xml enforces strict 127.0.0.1 UDPv4-only without SHM;
# set ROS_FASTDDS_PROFILE=shm to opt into fastdds-shm.xml (SHM + 127.0.0.1 UDPv4) for heavy same-Pod streams.
export ROS_AUTOMATIC_DISCOVERY_RANGE="${ROS_AUTOMATIC_DISCOVERY_RANGE:-SUBNET}"
if [ "${ROS_FASTDDS_PROFILE:-localhost}" = "shm" ] && [ -f /etc/ros/fastdds-shm.xml ]; then
    if [ -z "${FASTRTPS_DEFAULT_PROFILES_FILE:-}" ] || [ "${FASTRTPS_DEFAULT_PROFILES_FILE:-}" = "/etc/ros/fastdds-localhost.xml" ]; then
        export FASTRTPS_DEFAULT_PROFILES_FILE="/etc/ros/fastdds-shm.xml"
    fi
    if [ -z "${FASTDDS_DEFAULT_PROFILES_FILE:-}" ] || [ "${FASTDDS_DEFAULT_PROFILES_FILE:-}" = "/etc/ros/fastdds-localhost.xml" ]; then
        export FASTDDS_DEFAULT_PROFILES_FILE="/etc/ros/fastdds-shm.xml"
    fi
else
    export FASTRTPS_DEFAULT_PROFILES_FILE="${FASTRTPS_DEFAULT_PROFILES_FILE:-/etc/ros/fastdds-localhost.xml}"
    export FASTDDS_DEFAULT_PROFILES_FILE="${FASTDDS_DEFAULT_PROFILES_FILE:-/etc/ros/fastdds-localhost.xml}"
fi
export CMAKE_BUILD_PARALLEL_LEVEL="${CMAKE_BUILD_PARALLEL_LEVEL:-4}"
export MAKEFLAGS="${MAKEFLAGS:--j4}"

if [ -n "${BASH_VERSION:-}" ] && [ -f "/opt/ros/${ROS_DISTRO}/setup.bash" ]; then
    # shellcheck disable=SC1090
    case "$-" in
        *u*) set +u; . "/opt/ros/${ROS_DISTRO}/setup.bash"; set -u ;;
        *)   . "/opt/ros/${ROS_DISTRO}/setup.bash" ;;
    esac
fi

export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp/runtime-ubuntu}"
export DOCKER_HOST="${DOCKER_HOST:-unix:///run/user/$(id -u)/podman.sock}"
export ROBOT_SKILL_DIR="${ROBOT_SKILL_DIR:-/opt/robot-skill}"
export BLENDER_MCP_PORT="${BLENDER_MCP_PORT:-9876}"
export ISAAC_SIM_API_PORT="${ISAAC_SIM_API_PORT:-8226}"

if [ "${XRDP_SESSION:-0}" != "1" ] && [ "${XDG_SESSION_TYPE:-}" != "x11" ] && [ -z "${WAYLAND_DISPLAY:-}" ]; then
    for _wsock in \
        "${XDG_RUNTIME_DIR}"/selkies-session-*/wayland-0 \
        "${XDG_RUNTIME_DIR}"/selkies-session-*/wayland-* \
        "${XDG_RUNTIME_DIR}"/wayland-0 \
        "${XDG_RUNTIME_DIR}"/wayland-*; do
        case "$_wsock" in
            *.lock) continue ;;
        esac
        if [ -S "$_wsock" ]; then
            case "$_wsock" in
                */selkies-session-*/*)
                    export XDG_RUNTIME_DIR="${_wsock%/*}"
                    ;;
            esac
            export WAYLAND_DISPLAY="${_wsock##*/}"
            break
        fi
    done
    unset _wsock
fi

if [ -z "${DISPLAY:-}" ]; then
    for _xsock in /tmp/.X11-unix/X*; do
        if [ -S "$_xsock" ]; then
            export DISPLAY=":${_xsock##*/X}"
            break
        fi
    done
    unset _xsock
fi

if [ -z "${XAUTHORITY:-}" ]; then
    for _xauth_candidate in \
        "${XDG_RUNTIME_DIR}/Xauthority" \
        "${XDG_RUNTIME_DIR}"/selkies-*/Xauthority \
        /tmp/runtime-ubuntu/selkies-session-*/Xauthority \
        "${XDG_RUNTIME_DIR}"/.mutter-Xwaylandauth.* \
        /tmp/selkies-*/Xauthority; do
        if [ -f "$_xauth_candidate" ]; then
            export XAUTHORITY="$_xauth_candidate"
            break
        fi
    done
    unset _xauth_candidate
fi
