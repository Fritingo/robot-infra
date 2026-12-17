#!/usr/bin/env python3
"""Namespace-scoped idle GPU reclaimer for robot-infra tenant Pods.

Queries each running tenant Pod via `kubectl exec ... -- /usr/local/bin/tenant-gpu-status`
and scales down Pods whose `idle_seconds` exceeds `IDLE_THRESHOLD_SECONDS` (default: 7200).
Defaults to `DRY_RUN=true` so no Pods are scaled down unless explicitly enabled.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from typing import Any


def run_cmd(args: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(args, capture_output=True, text=True, check=False)


def get_tenant_pods(namespace: str, label_selector: str) -> list[dict[str, Any]]:
    cmd = ["kubectl", "-n", namespace, "get", "pods", "-o", "json"]
    if label_selector:
        cmd.extend(["-l", label_selector])
    res = run_cmd(cmd)
    if res.returncode != 0:
        print(f"[reclaimer] ERROR listing pods: {res.stderr.strip()}", file=sys.stderr)
        return []
    data = json.loads(res.stdout or "{}")
    return data.get("items", [])


def get_pod_status(namespace: str, pod_name: str) -> dict[str, Any] | None:
    res = run_cmd([
        "kubectl", "-n", namespace, "exec", pod_name, "--",
        "/usr/local/bin/tenant-gpu-status",
    ])
    if res.returncode != 0:
        print(
            f"[reclaimer] WARN {pod_name}: tenant-gpu-status failed: {res.stderr.strip()}",
            file=sys.stderr,
        )
        return None
    try:
        return json.loads(res.stdout.strip())
    except json.JSONDecodeError as exc:
        print(f"[reclaimer] WARN {pod_name}: invalid JSON ({exc})", file=sys.stderr)
        return None


def scale_owner_to_zero(namespace: str, pod: dict[str, Any], dry_run: bool) -> None:
    pod_name = pod.get("metadata", {}).get("name", "unknown")
    owners = pod.get("metadata", {}).get("ownerReferences", [])
    target_kind = None
    target_name = None
    for owner in owners:
        kind = owner.get("kind", "")
        if kind in ("StatefulSet", "Deployment"):
            target_kind = kind.lower()
            target_name = owner.get("name")
            break
    if not target_kind or not target_name:
        print(f"[reclaimer] SKIP {pod_name}: no StatefulSet/Deployment ownerReference found")
        return

    if dry_run:
        print(f"[reclaimer] DRY_RUN would scale {target_kind}/{target_name} to 0 (pod={pod_name})")
        return

    res = run_cmd([
        "kubectl", "-n", namespace, "scale", f"{target_kind}/{target_name}", "--replicas=0"
    ])
    if res.returncode == 0:
        print(f"[reclaimer] SCALED {target_kind}/{target_name} to 0 (pod={pod_name})")
    else:
        print(
            f"[reclaimer] ERROR scaling {target_kind}/{target_name}: {res.stderr.strip()}",
            file=sys.stderr,
        )


def main() -> int:
    namespace = os.environ.get("NAMESPACE", "robotics")
    label_selector = os.environ.get("LABEL_SELECTOR", "app.kubernetes.io/component=tenant")
    threshold = int(os.environ.get("IDLE_THRESHOLD_SECONDS", "7200"))
    dry_run = os.environ.get("DRY_RUN", "true").lower() in ("1", "true", "yes")

    pods = get_tenant_pods(namespace, label_selector)
    if not pods:
        print(f"[reclaimer] No matching pods in namespace={namespace}")
        return 0

    for pod in pods:
        meta = pod.get("metadata", {})
        pod_name = meta.get("name", "unknown")
        phase = pod.get("status", {}).get("phase", "")
        if phase != "Running":
            continue

        annotations = meta.get("annotations", {})
        if annotations.get("robotics.io/idle-reclaim") == "false":
            print(f"[reclaimer] SKIP {pod_name}: robotics.io/idle-reclaim=false")
            continue

        status = get_pod_status(namespace, pod_name)
        if not status:
            continue

        idle_sec = int(status.get("idle_seconds", 0))
        is_active = bool(status.get("is_active", True))
        print(
            f"[reclaimer] {pod_name}: is_active={is_active} idle_seconds={idle_sec} "
            f"gpu_util={status.get('gpu_util_pct', 0)}%"
        )
        if not is_active and idle_sec >= threshold:
            scale_owner_to_zero(namespace, pod, dry_run=dry_run)

    return 0


if __name__ == "__main__":
    sys.exit(main())
