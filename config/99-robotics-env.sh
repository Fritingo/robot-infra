#!/usr/bin/env bash
# Robotics & ROS 2 Jazzy environment setup

if [ -n "${_ROBOTICS_ENV_LOADED:-}" ]; then
    return 0 2>/dev/null || exit 0
fi
export _ROBOTICS_ENV_LOADED=1

if [ -f /tmp/pod-robotics.env ]; then
    # shellcheck disable=SC1091
    . /tmp/pod-robotics.env
fi

export PATH="${HOME}/.local/bin:/opt/ros/jazzy/bin:${PATH}"
export ROS_DISTRO=jazzy
export ROS_DOMAIN_ID="${ROS_DOMAIN_ID:-0}"
export RMW_IMPLEMENTATION="${RMW_IMPLEMENTATION:-rmw_zenoh_cpp}"
export ROS_AUTOMATIC_DISCOVERY_RANGE="${ROS_AUTOMATIC_DISCOVERY_RANGE:-LOCALHOST}"
export ZENOH_SESSION_CONFIG_URI="${ZENOH_SESSION_CONFIG_URI:-/etc/ros/zenoh-session.json5}"
export ZENOH_ROUTER_CONFIG_URI="${ZENOH_ROUTER_CONFIG_URI:-/etc/ros/zenoh-router-pod.json5}"
export ZENOH_ROUTER_CHECK_ATTEMPTS="${ZENOH_ROUTER_CHECK_ATTEMPTS:-5}"
export CMAKE_BUILD_PARALLEL_LEVEL="${CMAKE_BUILD_PARALLEL_LEVEL:-4}"
export MAKEFLAGS="${MAKEFLAGS:--j4}"

if [ -n "${BASH_VERSION:-}" ] && [ -f "/opt/ros/${ROS_DISTRO}/setup.bash" ]; then
    # shellcheck disable=SC1090
    . "/opt/ros/${ROS_DISTRO}/setup.bash"
fi

export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp/runtime-ubuntu}"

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
