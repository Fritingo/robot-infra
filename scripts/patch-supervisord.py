#!/usr/bin/env python3
"""Patch /etc/supervisor/supervisord.conf for non-root execution in egl or v5 mode."""

import argparse
import re
import sys
from pathlib import Path

V5_PROGRAMS = [
    "entrypoint",
    "dbus",
    "pipewire",
    "wireplumber",
    "pipewire-pulse",
    "kasmvnc",
]

EGL_PROGRAMS = V5_PROGRAMS + [
    "selkies-gstreamer",
    "nginx",
]


def remove_section(text: str, section_name: str) -> str:
    """Remove an INI section [section_name] up to the next section header or EOF."""
    pattern = re.compile(
        rf"^\[{re.escape(section_name)}\]\n(?:(?!^\[).*\n?)*",
        re.MULTILINE,
    )
    return pattern.sub("", text)


def patch_program_section(text: str, program_name: str) -> str:
    """Ensure user=ubuntu and log rotation settings are present in [program:<name>]."""
    section = f"program:{program_name}"
    pattern = re.compile(
        rf"(^\[{re.escape(section)}\]\n)((?:(?!^\[).*\n?)*)",
        re.MULTILINE,
    )
    match = pattern.search(text)
    if not match:
        return text

    header, body = match.group(1), match.group(2)
    lines = body.splitlines(keepends=True)

    # Filter out existing user / log rotation keys to avoid duplicates
    filtered = [
        line
        for line in lines
        if not re.match(
            r"^\s*(user|stdout_logfile_maxbytes|stdout_logfile_backups|"
            r"stderr_logfile_maxbytes|stderr_logfile_backups)\s*=",
            line,
        )
    ]

    additions = [
        "user=ubuntu\n",
        "stdout_logfile_maxbytes=10MB\n",
        "stdout_logfile_backups=2\n",
        "stderr_logfile_maxbytes=10MB\n",
        "stderr_logfile_backups=2\n",
    ]
    new_body = "".join(filtered).rstrip("\n") + "\n" + "".join(additions) + "\n"
    return text[: match.start()] + header + new_body + text[match.end() :]


def main() -> int:
    parser = argparse.ArgumentParser(description="Patch supervisord.conf for egl or v5 mode.")
    parser.add_argument("--mode", choices=["egl", "v5"], required=True)
    parser.add_argument(
        "--config",
        default="/etc/supervisor/supervisord.conf",
        help="Path to supervisord.conf",
    )
    args = parser.parse_args()

    config_path = Path(args.config)
    if not config_path.is_file():
        print(f"ERROR: {config_path} not found", file=sys.stderr)
        return 1

    text = config_path.read_text(encoding="utf-8")

    if args.mode == "v5":
        text = remove_section(text, "program:selkies-gstreamer")
        text = remove_section(text, "program:nginx")
        programs = V5_PROGRAMS
    else:
        programs = EGL_PROGRAMS

    for prog in programs:
        text = patch_program_section(text, prog)

    config_path.write_text(text, encoding="utf-8")
    print(f"Patched {config_path} in {args.mode} mode")
    return 0


if __name__ == "__main__":
    sys.exit(main())
