#!/usr/bin/env python3
"""Build-time patcher for /etc/selkies-gstreamer-entrypoint.sh in Dockerfile.egl."""

import argparse
import re
import sys
from pathlib import Path


def apply_patch(text: str, name: str, pattern: str, replacement: str, flags: int = 0) -> str:
    """Apply a regex substitution and assert at least one match was replaced."""
    new_text, count = re.subn(pattern, replacement, text, count=1, flags=flags)
    if count == 0:
        raise RuntimeError(f"Patch '{name}' failed: pattern not found in entrypoint script")
    return new_text


def patch_entrypoint(text: str) -> str:
    # a) Skip internal /etc/start-turnserver.sh & external dig @ns1.google.com
    #    if SELKIES_RTC_CONFIG_JSON is non-empty OR SELKIES_DISABLE_INTERNAL_TURN is true (case-insensitive).
    turn_guard_start = (
        'if [ -z "${SELKIES_RTC_CONFIG_JSON:-}" ] && '
        '[ "$(echo "${SELKIES_DISABLE_INTERNAL_TURN:-false}" | tr \'[:upper:]\' \'[:lower:]\')" != "true" ]; then\n'
    )
    text = apply_patch(
        text,
        "turnserver-and-dig-guard",
        r"(^[^\n]*dig\s+[^\n]*@ns1\.google\.com[^\n]*\n(?:[^\n]*\n)*?[^\n]*/etc/start-turnserver\.sh[^\n]*\n)",
        turn_guard_start + r"\1fi\n",
        flags=re.MULTILINE,
    )

    # b) Guard the entire NVRTC download block so when SELKIES_AIRGAPPED=true it skips curl
    #    completely, and otherwise runs in a subshell so network failure logs a warning.
    text = apply_patch(
        text,
        "nvrtc-curl-guard",
        r"(^if command -v nvidia-smi &> /dev/null && nvidia-smi >/dev/null 2>&1; then\n(?:[^\n]*\n)*?^fi\n)",
        'if [ "${SELKIES_AIRGAPPED:-true}" != "true" ]; then\n'
        r'(\n\1) || echo "WARNING: NVRTC download skipped or failed (air-gapped?); continuing without NVRTC"\n'
        "fi\n",
        flags=re.MULTILINE,
    )

    # c) Add GPU-presence fallback before launching selkies-gstreamer:
    #    if SELKIES_ENCODER starts with nv and nvidia-smi fails or NVIDIA_VISIBLE_DEVICES=void,
    #    automatically switch SELKIES_ENCODER=x264enc.
    gpu_fallback = (
        'case "${SELKIES_ENCODER:-}" in\n'
        "  nv*)\n"
        '    if [ "${NVIDIA_VISIBLE_DEVICES:-}" = "void" ] || ! nvidia-smi >/dev/null 2>&1; then\n'
        '      echo "WARNING: No GPU available; switching SELKIES_ENCODER from ${SELKIES_ENCODER} to x264enc"\n'
        "      export SELKIES_ENCODER=x264enc\n"
        "    fi\n"
        "    ;;\n"
        "esac\n"
    )
    text = apply_patch(
        text,
        "gpu-presence-fallback",
        r"(^(?:exec\s+)?selkies-gstreamer\s+\\$)",
        gpu_fallback + r"\1",
        flags=re.MULTILINE,
    )

    # d1) Support BASIC_AUTH_USER/BASIC_AUTH_PASSWORD as fallback if
    #     SELKIES_BASIC_AUTH_USER/SELKIES_BASIC_AUTH_PASSWORD are unset.
    auth_fallback = (
        'export SELKIES_BASIC_AUTH_USER="${SELKIES_BASIC_AUTH_USER:-${BASIC_AUTH_USER:-}}"\n'
        'export SELKIES_BASIC_AUTH_PASSWORD="${SELKIES_BASIC_AUTH_PASSWORD:-${BASIC_AUTH_PASSWORD:-}}"\n'
    )
    text = apply_patch(
        text,
        "basic-auth-fallback",
        r"(^[^\n]*SELKIES_BASIC_AUTH_USER[^\n]*\n)",
        auth_fallback + r"\1",
        flags=re.MULTILINE,
    )

    # d2) In generated nginx server {} block: add auth_basic off; to location /health
    #     AND add location = /api/health { auth_basic off; default_type text/plain; return 200 'ok'; }
    text = apply_patch(
        text,
        "nginx-health-endpoints",
        r"(location\s+/health\s*\{)",
        "location = /api/health {\n        auth_basic off;\n        default_type text/plain;\n        return 200 'ok';\n    }\n\n    \\1\n        auth_basic off;",
        flags=re.MULTILINE,
    )

    return text


def patch_desktop_entrypoint(text: str) -> str:
    """Guard the NVIDIA driver-download block in /etc/entrypoint.sh when GPU is disabled."""
    return apply_patch(
        text,
        "desktop-nvidia-driver-guard",
        r'(^if \[ -z "\$\(ldconfig [^\n]*libEGL_nvidia\.so\.0[^\n]*\n(?:[^\n]*\n)*?^fi\n)',
        'if [ "${NVIDIA_VISIBLE_DEVICES:-}" != "void" ] && [ "${NVIDIA_DRIVER_VERSION:-}" != "none" ]; then\n\\1fi\n',
        flags=re.MULTILINE,
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Patch /etc/selkies-gstreamer-entrypoint.sh")
    parser.add_argument(
        "--entrypoint",
        default="/etc/selkies-gstreamer-entrypoint.sh",
        help="Path to selkies-gstreamer-entrypoint.sh",
    )
    parser.add_argument(
        "--desktop-entrypoint",
        default="/etc/entrypoint.sh",
        help="Path to desktop entrypoint.sh",
    )
    args = parser.parse_args()

    path = Path(args.entrypoint)
    if not path.is_file():
        print(f"ERROR: {path} not found", file=sys.stderr)
        return 1

    original = path.read_text(encoding="utf-8")
    patched = patch_entrypoint(original)
    path.write_text(patched, encoding="utf-8")
    print(f"Successfully patched {path}")

    desktop_path = Path(args.desktop_entrypoint)
    if desktop_path.is_file():
        desktop_orig = desktop_path.read_text(encoding="utf-8")
        desktop_patched = patch_desktop_entrypoint(desktop_orig)
        desktop_path.write_text(desktop_patched, encoding="utf-8")
        print(f"Successfully patched {desktop_path}")

    return 0


if __name__ == "__main__":
    sys.exit(main())
