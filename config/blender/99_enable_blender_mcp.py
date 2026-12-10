"""Blender startup script to enable and optionally autostart Blender MCP."""

import os
import traceback
import addon_utils
import bpy


def _enable_blender_mcp():
    try:
        try:
            if hasattr(bpy.context.preferences.system, "use_online_access"):
                bpy.context.preferences.system.use_online_access = False
        except Exception:
            pass
        addon_utils.enable("blender_mcp_addon", default_set=True, persistent=False)
        if os.environ.get("BLENDER_MCP_AUTOSTART", "0") == "1" and not bpy.app.background:
            port = int(os.environ.get("BLENDER_MCP_PORT", "9876"))
            bpy.context.scene.blendermcp_port = port
            bpy.ops.blendermcp.start_server()
    except Exception:
        traceback.print_exc()
    return None


def register():
    bpy.app.timers.register(_enable_blender_mcp, first_interval=0.5, persistent=True)


def unregister():
    pass
