"""Blender startup script to enable and optionally autostart Blender MCP."""

import os
import addon_utils
import bpy


def _enable_blender_mcp():
    addon_utils.enable("blender_mcp_addon", default_set=True, persistent=False)
    if os.environ.get("BLENDER_MCP_AUTOSTART", "0") == "1" and not bpy.app.background:
        port = int(os.environ.get("BLENDER_MCP_PORT", "9876"))
        bpy.context.scene.blendermcp_port = port
        bpy.ops.blendermcp.start_server()
    return None


bpy.app.timers.register(_enable_blender_mcp, first_interval=0.5, persistent=True)
