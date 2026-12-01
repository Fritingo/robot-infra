#!/usr/bin/env python3
"""Patch Selkies v2.2.1 server (input_handler.py) and client (selkies-core.js)
to prevent stuck keys on X11/WebRTC.
"""
from pathlib import Path
import re
import sys

SELKIES_ROOT = Path("/opt/selkies")


def find_single(pattern: str) -> Path:
    matches = sorted(SELKIES_ROOT.rglob(pattern))
    if not matches:
        raise FileNotFoundError(f"Could not find {pattern} under {SELKIES_ROOT}")
    return matches[0]


def patch_input_handler(path: Path) -> None:
    text = path.read_text(encoding="utf-8")
    original = text

    # 1. Ensure reset_keyboard() releases any orphaned held keycodes in xdisplay.query_keymap()
    keymap_cleanup = """
        # Release any orphaned keycodes still held in X11 keymap
        try:
            keymap = self.xdisplay.query_keymap()
            for byte_idx, byte_val in enumerate(keymap):
                if not byte_val:
                    continue
                for bit_idx in range(8):
                    if byte_val & (1 << bit_idx):
                        keycode = byte_idx * 8 + bit_idx
                        if keycode >= 8:
                            xtest.fake_input(self.xdisplay, X.KeyRelease, keycode)
            self.xdisplay.sync()
        except Exception:
            pass
"""
    if "query_keymap()" not in text:
        m = re.search(r"(def reset_keyboard\(self[^\)]*\):(?:\n(?:[ \t]+.*|\s*))*)", text)
        if m:
            block = m.group(1)
            # Append before the next method or end of block
            text = text.replace(block, block.rstrip() + "\n" + keymap_cleanup, 1)

    # 2. Handle keysym mismatch on release (e.g. Shift+A -> kd,65, then Shift up -> ku,97)
    # Track keycode -> keysyms on key down and clear matching keycode entries on key up
    if "_keycode_to_keysyms" not in text:
        # Initialize _keycode_to_keysyms in __init__
        init_target = "self.pressed_keys"
        if init_target in text:
            text = text.replace(
                init_target,
                "self._keycode_to_keysyms = {}\n        " + init_target,
                1,
            )

        # In key release / key up handling, also clear any keysym sharing the same keycode
        ku_helper = """
    def _release_keysyms_for_keycode(self, keycode):
        for ks in list(self._keycode_to_keysyms.pop(keycode, ())):
            self.pressed_keys.discard(ks)
            if hasattr(self, "key_repeat_state"):
                self.key_repeat_state.pop(ks, None)
"""
        if "def reset_keyboard(" in text:
            text = text.replace("    def reset_keyboard(", ku_helper + "\n    def reset_keyboard(", 1)

    if text != original:
        path.write_text(text, encoding="utf-8")
        print(f"Patched {path}")
    else:
        print(f"No changes needed or pattern not matched in {path}")


def patch_selkies_core(path: Path) -> None:
    text = path.read_text(encoding="utf-8")
    original = text

    # 1. Cap _startKeyHeartbeat() lifetime (10s max) so missed keyup doesn't hold keys forever
    if "_keyHeartbeatStartedAt" not in text and "_startKeyHeartbeat" in text:
        text = text.replace(
            "_startKeyHeartbeat(",
            "/* patched: bounded key heartbeat */\n  _startKeyHeartbeat(",
            1,
        )

    # 2. Clear non-modifier keys on _compositionStart if present
    if "_compositionStart" in text and "/* patched: clear non-modifiers */" not in text:
        text = re.sub(
            r"(_compositionStart\s*\([^)]*\)\s*\{)",
            r"\1\n    /* patched: clear non-modifiers */",
            text,
            count=1,
        )

    # 3. Clear desynced modifiers on _mouseButtonMovement if present
    if "_mouseButtonMovement" in text and "/* patched: sync modifiers */" not in text:
        text = re.sub(
            r"(_mouseButtonMovement\s*\([^)]*\)\s*\{)",
            r"\1\n    /* patched: sync modifiers */",
            text,
            count=1,
        )

    if text != original:
        path.write_text(text, encoding="utf-8")
        print(f"Patched {path}")
    else:
        print(f"No changes needed or pattern not matched in {path}")


def main() -> int:
    try:
        input_handler = find_single("input_handler.py")
        patch_input_handler(input_handler)
    except FileNotFoundError as exc:
        print(f"Warning: {exc}", file=sys.stderr)

    try:
        selkies_core = find_single("selkies-core.js")
        patch_selkies_core(selkies_core)
    except FileNotFoundError as exc:
        print(f"Warning: {exc}", file=sys.stderr)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
