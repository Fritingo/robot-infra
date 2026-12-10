#!/usr/bin/env bash
set -e

export XRDP_SESSION=1
export XDG_SESSION_TYPE=x11
unset WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS SESSION_MANAGER
HOME="${HOME:-$(getent passwd 1000 | cut -d: -f6 || echo /home/ubuntu)}"
export HOME
if [ -f "${HOME}/.Xauthority" ]; then
    export XAUTHORITY="${HOME}/.Xauthority"
fi

export XDG_RUNTIME_DIR="/tmp/runtime-xrdp-$(id -u)"
mkdir -p "$XDG_RUNTIME_DIR"
chmod 700 "$XDG_RUNTIME_DIR"

if [ -f /etc/profile.d/99-robotics-env.sh ]; then
    # shellcheck disable=SC1091
    . /etc/profile.d/99-robotics-env.sh
fi

if [ -f /tmp/pod-robotics.env ]; then
    # shellcheck disable=SC1091
    . /tmp/pod-robotics.env
fi

if [ -n "${XRDP_SESSION_CMD:-}" ]; then
    exec bash -lc "${XRDP_SESSION_CMD}"
elif command -v startxfce4 >/dev/null 2>&1; then
    exec dbus-run-session -- startxfce4
elif command -v startplasma-x11 >/dev/null 2>&1; then
    exec dbus-run-session -- startplasma-x11
else
    exec /etc/X11/Xsession
fi
