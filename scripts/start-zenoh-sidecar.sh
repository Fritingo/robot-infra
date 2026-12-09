#!/usr/bin/env bash
set -euo pipefail

# Unified entrypoint for K8s zenoh-router sidecar (readOnlyRootFilesystem: true, HOME=/tmp)
if [ -f /opt/ros/jazzy/setup.bash ]; then
    set +u
    # shellcheck disable=SC1091
    source /opt/ros/jazzy/setup.bash
    set -u
fi

export ZENOH_ROUTER_CONFIG_URI="${ZENOH_ROUTER_CONFIG_URI:-/etc/ros/zenoh-router-pod.json5}"

# Render __ROS_DOMAIN_ID__ templates (e.g. /etc/ros/zenoh-hub.json5) into a writable dir
# (rootfs is read-only). Single source of truth: ROS_DOMAIN_ID (default 0).
ROS_DOMAIN_ID="${ROS_DOMAIN_ID:-0}"
case "$ROS_DOMAIN_ID" in ''|*[!0-9]*) echo "[start-zenoh-sidecar] invalid ROS_DOMAIN_ID=$ROS_DOMAIN_ID" >&2; exit 1 ;; esac
if [ -r "$ZENOH_ROUTER_CONFIG_URI" ] && grep -q '__ROS_DOMAIN_ID__' "$ZENOH_ROUTER_CONFIG_URI"; then
    RENDER_DIR="${XDG_RUNTIME_DIR:-/tmp}"
    [ -w "$RENDER_DIR" ] || RENDER_DIR=/tmp
    RENDERED_CFG="$RENDER_DIR/$(basename "$ZENOH_ROUTER_CONFIG_URI")"
    sed "s/__ROS_DOMAIN_ID__/${ROS_DOMAIN_ID}/g" "$ZENOH_ROUTER_CONFIG_URI" > "$RENDERED_CFG"
    export ZENOH_ROUTER_CONFIG_URI="$RENDERED_CFG"
fi

PIDS=()
TUNNEL_PID=""
WS_PROXY_PID=""
ZENOHD_PID=""

cleanup() {
    for pid in "${PIDS[@]}"; do
        if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
            kill -TERM "$pid" 2>/dev/null || true
        fi
    done
    wait 2>/dev/null || true
}
trap cleanup SIGTERM SIGINT

# Optional WSS tunnel to Zenoh Hub
HUB_WSS_URL="${ZENOH_HUB_WSS_URL:-}"
if [ -z "$HUB_WSS_URL" ] && [ "${ROS_BRIDGE_HUB_AUTO_CONNECT:-false}" = "true" ]; then
    HUB_WSS_URL="${ROS_BRIDGE_HUB_WSS_URL:-}"
fi
if [ -n "$HUB_WSS_URL" ]; then
    TUNNEL_PORT="${ZENOH_HUB_TUNNEL_PORT:-7449}"
    AUTH_VAL="${ROS_BRIDGE_AUTH:-}"
    if [ -z "$AUTH_VAL" ] && [ -n "${ROS_BRIDGE_AUTH_USER:-}" ] && [ -n "${ROS_BRIDGE_AUTH_PASSWORD:-}" ]; then
        AUTH_VAL="${ROS_BRIDGE_AUTH_USER}:${ROS_BRIDGE_AUTH_PASSWORD}"
    fi
    if [ -z "$AUTH_VAL" ] && [ -f /run/secrets/zenoh-hub-auth/username ] && [ -f /run/secrets/zenoh-hub-auth/password ]; then
        AUTH_VAL="$(tr -d '\r\n' < /run/secrets/zenoh-hub-auth/username):$(tr -d '\r\n' < /run/secrets/zenoh-hub-auth/password)"
    fi

    WEBSOCAT_ARGS=(--binary --exit-on-eof)
    if [ "${ROS_BRIDGE_INSECURE_TLS:-0}" = "1" ] || [ "${ROS_BRIDGE_INSECURE_TLS:-false}" = "true" ]; then
        WEBSOCAT_ARGS+=(-k)
    fi
    if [ -n "$AUTH_VAL" ]; then
        export WEBSOCAT_BASIC_AUTH="$AUTH_VAL"
    fi

    (
        child=""
        trap 'if [ -n "$child" ]; then kill -TERM "$child" 2>/dev/null || true; fi; exit 0' TERM INT
        while true; do
            websocat "${WEBSOCAT_ARGS[@]}" "tcp-l:127.0.0.1:${TUNNEL_PORT}" "${HUB_WSS_URL}" &
            child=$!
            wait "$child" || true
            child=""
            sleep 2
        done
    ) &
    TUNNEL_PID=$!
    PIDS+=("$TUNNEL_PID")

    export ZENOH_CONFIG_OVERRIDE='connect/endpoints=["tcp/127.0.0.1:'"${TUNNEL_PORT}"'"]'
fi

# Optional local WebSocket auth proxy
if [ "${ZENOH_WS_ENABLED:-false}" = "true" ] || [ "${ZENOH_WS_ENABLED:-0}" = "1" ]; then
    /usr/bin/python3 /usr/local/bin/zenoh-ws-auth-proxy.py &
    WS_PROXY_PID=$!
    PIDS+=("$WS_PROXY_PID")
fi

# Launch rmw_zenohd directly (avoid ros2 Python wrapper so SIGTERM terminates rmw_zenohd cleanly)
ZENOHD_BIN="/opt/ros/${ROS_DISTRO:-jazzy}/lib/rmw_zenoh_cpp/rmw_zenohd"
if [ -x "$ZENOHD_BIN" ]; then
    "$ZENOHD_BIN" &
else
    ros2 run rmw_zenoh_cpp rmw_zenohd &
fi
ZENOHD_PID=$!
PIDS+=("$ZENOHD_PID")

# Wait for either rmw_zenohd or zenoh-ws-auth-proxy.py to exit
while true; do
    if ! kill -0 "$ZENOHD_PID" 2>/dev/null; then
        wait "$ZENOHD_PID" || rc=$?
        rc="${rc:-1}"
        echo "[start-zenoh-sidecar] rmw_zenohd exited with code $rc" >&2
        cleanup
        exit "${rc:-1}"
    fi
    if [ -n "$WS_PROXY_PID" ] && ! kill -0 "$WS_PROXY_PID" 2>/dev/null; then
        wait "$WS_PROXY_PID" || rc=$?
        rc="${rc:-1}"
        echo "[start-zenoh-sidecar] zenoh-ws-auth-proxy.py exited with code $rc" >&2
        cleanup
        exit "${rc:-1}"
    fi
    sleep 1
done
