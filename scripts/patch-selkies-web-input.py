#!/usr/bin/env python3
"""Patch Selkies 2.3.0 web/selkies-web-core/lib/input.ts to prevent stuck keys."""

import pathlib
import sys


def apply_patch(path: pathlib.Path) -> None:
    text = path.read_text(encoding="utf-8")

    replacements = [
        # 1a. Add _keyLastActivity field
        (
            "    _keyDownList!: Record<string, number>;",
            "    _keyDownList!: Record<string, number>;\n    _keyLastActivity!: Record<string, number>;",
        ),
        # 1b. Initialize _keyLastActivity
        (
            "        this._keyDownList = {};",
            "        this._keyDownList = {};\n        this._keyLastActivity = {};",
        ),
        # 2. Record/delete _keyLastActivity in _sendKeyEvent
        (
            "        if (down) {\n            this._keyDownList[code] = finalKeysymToSend;\n        } else {\n            if (!(code in this._keyDownList)) {\n                return;\n            }\n            finalKeysymToSend = this._keyDownList[code];\n            delete this._keyDownList[code];\n        }",
            "        if (down) {\n            this._keyDownList[code] = finalKeysymToSend;\n            this._keyLastActivity[code] = performance.now();\n        } else {\n            if (!(code in this._keyDownList)) {\n                return;\n            }\n            finalKeysymToSend = this._keyDownList[code];\n            delete this._keyDownList[code];\n            delete this._keyLastActivity[code];\n        }",
        ),
        # 3. Refresh _keyLastActivity on repeat in _handleKeyDown
        (
            "        if (keycode in this._keyDownList) {\n            if (event.repeat) {\n                _stopEvent(event);\n                return;\n            }\n            this._releaseLostKey(keycode);\n        }",
            "        if (keycode in this._keyDownList) {\n            if (event.repeat) {\n                this._keyLastActivity[keycode] = performance.now();\n                _stopEvent(event);\n                return;\n            }\n            this._releaseLostKey(keycode);\n        }",
        ),
        # 4. Focus check & stale non-modifier key release in _startKeyHeartbeat
        (
            "        this._keyHeartbeatTimer = setInterval((): void => {\n            const held = Object.values(this._keyDownList);\n            if (held.length === 0) { this._stopKeyHeartbeat(); return; }\n            this.send(\"kh,\" + held.join(\",\"));\n        }, this._KEY_HEARTBEAT_INTERVAL);",
            "        this._keyHeartbeatTimer = setInterval((): void => {\n"
            "            if (typeof document.hasFocus === 'function' && !document.hasFocus()) {\n"
            "                this.releaseInput();\n"
            "                return;\n"
            "            }\n"
            "            if (!this.gamingMode) {\n"
            "                const now = performance.now();\n"
            "                const nonMods = Object.keys(this._keyDownList).filter((c) => !(c in MODIFIER_STATE_BY_CODE));\n"
            "                const limit = nonMods.length > 1 ? 1200 : 450;\n"
            "                for (const code of nonMods) {\n"
            "                    if (now - (this._keyLastActivity[code] || 0) > limit) {\n"
            "                        this._releaseLostKey(code);\n"
            "                    }\n"
            "                }\n"
            "            }\n"
            "            const held = Object.values(this._keyDownList);\n"
            "            if (held.length === 0) { this._stopKeyHeartbeat(); return; }\n"
            "            this.send(\"kh,\" + held.join(\",\"));\n"
            "        }, this._KEY_HEARTBEAT_INTERVAL);",
        ),
        # 5. Release non-modifier keys when IME swallows event.code on keyup
        (
            "        const code = KeyboardUtil.getKeyCode(event);\n\n        if (code === 'CapsLock' && KeyboardUtil.getKey(event) === 'CapsLock') {",
            "        const code = KeyboardUtil.getKeyCode(event);\n\n"
            "        if (code === 'Unidentified') {\n"
            "            for (const heldCode of Object.keys(this._keyDownList)) {\n"
            "                if (!(heldCode in MODIFIER_STATE_BY_CODE)) {\n"
            "                    this._releaseLostKey(heldCode);\n"
            "                }\n"
            "            }\n"
            "            return;\n"
            "        }\n\n"
            "        if (code === 'CapsLock' && KeyboardUtil.getKey(event) === 'CapsLock') {",
        ),
        # 6. Clear _keyLastActivity in resetKeyboard
        (
            "        this._keyDownList = {};\n        this._altKeysymByCode.clear();",
            "        this._keyDownList = {};\n        this._keyLastActivity = {};\n        this._altKeysymByCode.clear();",
        ),
        # 7. Send "kr" in releaseInput
        (
            "    releaseInput(): void {\n        this.resetKeyboard();\n        this._resetPointerState();\n    }",
            "    releaseInput(): void {\n        this.resetKeyboard();\n        this.send(\"kr\");\n        this._resetPointerState();\n    }",
        ),
        # 8a. Release non-modifier keys in _compositionStart
        (
            "    _compositionStart(event: CompositionEvent): void {\n        if (!this._guac_markEvent(event)) return;\n        this.isComposing = true;",
            "    _compositionStart(event: CompositionEvent): void {\n"
            "        if (!this._guac_markEvent(event)) return;\n"
            "        for (const heldCode of Object.keys(this._keyDownList)) {\n"
            "            if (!(heldCode in MODIFIER_STATE_BY_CODE)) {\n"
            "                this._releaseLostKey(heldCode);\n"
            "            }\n"
            "        }\n"
            "        this.isComposing = true;",
        ),
        # 8b. Release non-modifier keys in _assistCompositionStart
        (
            "    _assistCompositionStart(event: CompositionEvent): void {\n        if (!this._guac_markEvent(event)) return;\n        this.isComposing = true;",
            "    _assistCompositionStart(event: CompositionEvent): void {\n"
            "        if (!this._guac_markEvent(event)) return;\n"
            "        for (const heldCode of Object.keys(this._keyDownList)) {\n"
            "            if (!(heldCode in MODIFIER_STATE_BY_CODE)) {\n"
            "                this._releaseLostKey(heldCode);\n"
            "            }\n"
            "        }\n"
            "        this.isComposing = true;",
        ),
        # 9. Heal desynced modifiers at top of _mouseButtonMovement
        (
            "    _mouseButtonMovement(event: ButtonMotionEvent): void {\n        const raw = event.type === 'pointerrawupdate';",
            "    _mouseButtonMovement(event: ButtonMotionEvent): void {\n"
            "        if (Object.keys(this._keyDownList).length > 0) this._releaseDesyncedModifiers(event);\n"
            "        const raw = event.type === 'pointerrawupdate';",
        ),
    ]

    for idx, (target, replacement) in enumerate(replacements, start=1):
        assert target in text, f"Patch #{idx} target not found in {path}"
        text = text.replace(target, replacement, 1)

    path.write_text(text, encoding="utf-8")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print(f"Usage: {sys.argv[0]} <path/to/input.ts>", file=sys.stderr)
        sys.exit(2)
    apply_patch(pathlib.Path(sys.argv[1]))
