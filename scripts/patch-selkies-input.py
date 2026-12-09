#!/usr/bin/env python3
"""Patch Selkies v2.2.1 (session.py, input_handler.py, selkies-core.js)
to disable Xvfb native auto-repeat and prevent stuck keys on X11/WebRTC.
"""
from pathlib import Path
import py_compile

SESSION_PY = Path("/opt/selkies/lib/python3.12/site-packages/selkies/session.py")
INPUT_HANDLER_PY = Path("/opt/selkies/lib/python3.12/site-packages/selkies/input_handler.py")
SELKIES_CORE_JS = Path("/opt/selkies/lib/python3.12/site-packages/selkies/selkies_web/selkies-core.js")


def replace_exact(text: str, target: str, replacement: str, label: str) -> str:
    assert target in text, f"Target not found for {label}"
    return text.replace(target, replacement, 1)


def patch_session_py() -> None:
    text = SESSION_PY.read_text(encoding="utf-8")
    target = 'XVFB_ARGS = ("-screen", "0", "8192x4096x24", "-nolisten", "tcp", "-noreset", "-s", "0", "-dpms")'
    replacement = 'XVFB_ARGS = ("-screen", "0", "8192x4096x24", "-nolisten", "tcp", "-noreset", "-s", "0", "-dpms", "-r")'
    text = replace_exact(text, target, replacement, "session.py XVFB_ARGS")
    SESSION_PY.write_text(text, encoding="utf-8")
    py_compile.compile(str(SESSION_PY), doraise=True)
    print(f"Patched and compiled {SESSION_PY}")


def patch_input_handler_py() -> None:
    text = INPUT_HANDLER_PY.read_text(encoding="utf-8")

    # Patch 2a: keysym-mismatch cleanup on ku
    target_2a = """        elif msg_type == "ku":
            keysym = int(toks[1])
            self.pressed_keys.pop(keysym, None)
            self.key_repeat_state.pop(keysym, None)"""
    replacement_2a = """        elif msg_type == "ku":
            keysym = int(toks[1])
            self.pressed_keys.pop(keysym, None)
            self.key_repeat_state.pop(keysym, None)
            if not self.is_wayland and self.xdisplay is not None:
                try:
                    rel_kc = (self.keyboard._pressed_kc.get(keysym)
                              if self.keyboard is not None else None)
                    if not rel_kc:
                        rel_kc = self.xdisplay.keysym_to_keycode(keysym)
                    if not rel_kc and self.keyboard is not None:
                        try:
                            rel_kc = self.keyboard._resolve(keysym)[0]
                        except Exception:
                            pass
                    if rel_kc:
                        siblings = []
                        if self.keyboard is not None:
                            siblings = [
                                ks for ks, kc in list(self.keyboard._pressed_kc.items())
                                if kc == rel_kc and ks != keysym
                            ]
                        for ks in list(self.pressed_keys):
                            if ks != keysym and ks not in siblings:
                                try:
                                    ks_kc = self.xdisplay.keysym_to_keycode(ks)
                                    if not ks_kc and self.keyboard is not None:
                                        ks_kc = self.keyboard._resolve(ks)[0]
                                    if ks_kc == rel_kc:
                                        siblings.append(ks)
                                except Exception:
                                    pass
                        for ks in siblings:
                            self.pressed_keys.pop(ks, None)
                            self.key_repeat_state.pop(ks, None)
                            self.key_suspended.pop(ks, None)
                            self.atomically_typed_keys.discard(ks)
                            if self.keyboard is not None:
                                self.keyboard._pressed_kc.pop(ks, None)
                                for m in reversed(self.keyboard._synth_mods.pop(ks, ())):
                                    xtest.fake_input(self.xdisplay, Xlib.X.KeyRelease, m)
                        if siblings and xtest is not None:
                            xtest.fake_input(self.xdisplay, Xlib.X.KeyRelease, rel_kc)
                            self.xdisplay.flush()
                except Exception:
                    pass"""
    text = replace_exact(text, target_2a, replacement_2a, "input_handler.py ku")

    # Patch 2b: full X11 keymap sweep in reset_keyboard()
    target_2b = """        # Every key is up, so a group lock of ours goes back at once, not after its linger.
        if self.keyboard is not None:
            self.keyboard.release_group_lock()
        # After the release loops, which consume this state.
        self.active_modifiers.clear()"""
    replacement_2b = """        if xtest is not None and self.xdisplay is not None:
            try:
                self.xdisplay.change_keyboard_control(auto_repeat_mode=Xlib.X.AutoRepeatModeOff)
                keymap = self.xdisplay.query_keymap()
                released_any = False
                for byte_idx, byte_val in enumerate(keymap):
                    if not byte_val:
                        continue
                    for bit_idx in range(8):
                        if byte_val & (1 << bit_idx):
                            kc = byte_idx * 8 + bit_idx
                            if kc >= 8:
                                xtest.fake_input(self.xdisplay, Xlib.X.KeyRelease, kc)
                                released_any = True
                if released_any:
                    self.xdisplay.flush()
                else:
                    self.xdisplay.flush()
            except Exception as e:
                logger_webrtc_input.debug(f"X11 keymap sweep skipped: {e}")
        if self.keyboard is not None:
            self.keyboard._pressed_kc.clear()
            self.keyboard._synth_mods.clear()
        # Every key is up, so a group lock of ours goes back at once, not after its linger.
        if self.keyboard is not None:
            self.keyboard.release_group_lock()
        # After the release loops, which consume this state.
        self.active_modifiers.clear()"""
    text = replace_exact(text, target_2b, replacement_2b, "input_handler.py reset_keyboard")

    # Patch 2c: force X11 auto-repeat off in _load_server_autorepeat_rate()
    target_2c = """        except Exception as e:
            logger_webrtc_input.debug(f"Could not read server autorepeat rate (using defaults): {e}")"""
    replacement_2c = """        except Exception as e:
            logger_webrtc_input.debug(f"Could not read server autorepeat rate (using defaults): {e}")
        if self.xdisplay is not None and Xlib is not None:
            try:
                self.xdisplay.change_keyboard_control(auto_repeat_mode=Xlib.X.AutoRepeatModeOff)
                self.xdisplay.flush()
            except Exception:
                pass"""
    text = replace_exact(text, target_2c, replacement_2c, "input_handler.py _load_server_autorepeat_rate")

    INPUT_HANDLER_PY.write_text(text, encoding="utf-8")
    py_compile.compile(str(INPUT_HANDLER_PY), doraise=True)
    print(f"Patched and compiled {INPUT_HANDLER_PY}")


def patch_selkies_core_js() -> None:
    text = SELKIES_CORE_JS.read_text(encoding="utf-8")

    replacements = [
        (
            "selkies-core.js #1 _keyLastActivity init",
            "this._keyDownList={},this._keyHeartbeatTimer=null,this._KEY_HEARTBEAT_INTERVAL=100,",
            "this._keyDownList={},this._keyLastActivity={},this._keyHeartbeatTimer=null,this._KEY_HEARTBEAT_INTERVAL=100,",
        ),
        (
            "selkies-core.js #2 _startKeyHeartbeat",
            "if(Object.prototype.hasOwnProperty.call(Nt,e)?r=Nt[e]:Object.prototype.hasOwnProperty.call(Pt,e)&&(r=Pt[e]),n)this._keyDownList[t]=r;else{if(!(t in this._keyDownList))return;r=this._keyDownList[t],delete this._keyDownList[t]}this.send((n?`kd,`:`ku,`)+r),n?(this._noteChordKey(r),this._startKeyHeartbeat()):Object.keys(this._keyDownList).length===0&&this._stopKeyHeartbeat()}_startKeyHeartbeat(){this._keyHeartbeatTimer===null&&(this._keyHeartbeatTimer=setInterval(()=>{let e=Object.values(this._keyDownList);e.length===0?this._stopKeyHeartbeat():this.send(`kh,`+e.join(`,`))},this._KEY_HEARTBEAT_INTERVAL))}",
            "if(Object.prototype.hasOwnProperty.call(Nt,e)?r=Nt[e]:Object.prototype.hasOwnProperty.call(Pt,e)&&(r=Pt[e]),n)this._keyDownList[t]=r,this._keyLastActivity[t]=performance.now();else{if(!(t in this._keyDownList))return;r=this._keyDownList[t],delete this._keyDownList[t],delete this._keyLastActivity[t]}this.send((n?`kd,`:`ku,`)+r),n?(this._noteChordKey(r),this._startKeyHeartbeat()):Object.keys(this._keyDownList).length===0&&this._stopKeyHeartbeat()}_startKeyHeartbeat(){this._keyHeartbeatTimer===null&&(this._keyHeartbeatTimer=setInterval(()=>{if(typeof document.hasFocus==`function`&&!document.hasFocus()){this.releaseInput();return}if(!this.gamingMode){let t=performance.now(),n=Object.keys(this._keyDownList),r=n.filter(e=>!St[e]),i=r.length>1?1500:450;for(let e of r)t-(this._keyLastActivity[e]||0)>i&&this._releaseLostKey(e)}let e=Object.values(this._keyDownList);e.length===0?this._stopKeyHeartbeat():this.send(`kh,`+e.join(`,`))},this._KEY_HEARTBEAT_INTERVAL))}",
        ),
        (
            "selkies-core.js #3 repeat activity",
            "if(n in this._keyDownList){if(t.repeat){B(t);return}this._releaseLostKey(n)}",
            "if(n in this._keyDownList){if(t.repeat){this._keyLastActivity[n]=performance.now(),B(t);return}this._releaseLostKey(n)}",
        ),
        (
            "selkies-core.js #4 resetKeyboard & releaseInput",
            "resetKeyboard(){this._stopKeyHeartbeat(),clearTimeout(this._altGrTimeout),this._altGrArmed=!1;for(let e in this._keyDownList)this._sendKeyEvent(this._keyDownList[e],e,!1);this._keyDownList={},this._altKeysymByCode.clear()}releaseInput(){this.resetKeyboard(),this._resetPointerState()}",
            "resetKeyboard(){this._stopKeyHeartbeat(),clearTimeout(this._altGrTimeout),this._altGrArmed=!1;for(let e in this._keyDownList)this._sendKeyEvent(this._keyDownList[e],e,!1);this._keyDownList={},this._keyLastActivity={},this._altKeysymByCode.clear()}releaseInput(){this.resetKeyboard(),this.send(`kr`),this._resetPointerState()}",
        ),
        (
            "selkies-core.js #5 _compositionStart",
            "_compositionStart(e){this._guac_markEvent(e)&&(this.isComposing=!0,this.compositionString=``,this._lastTextInputCommit=null,this._pendingChord=null)}",
            "_compositionStart(e){if(this._guac_markEvent(e)){for(let t of Object.keys(this._keyDownList))St[t]||this._releaseLostKey(t);this.isComposing=!0,this.compositionString=``,this._lastTextInputCommit=null,this._pendingChord=null}}",
        ),
        (
            "selkies-core.js #6 _assistCompositionStart",
            "_assistCompositionStart(e){this._guac_markEvent(e)&&(this.isComposing=!0,this._assistComposing=!0,this._lastTextInputCommit=null,this._pendingChord=null)}",
            "_assistCompositionStart(e){if(this._guac_markEvent(e)){for(let t of Object.keys(this._keyDownList))St[t]||this._releaseLostKey(t);this.isComposing=!0,this._assistComposing=!0,this._lastTextInputCommit=null,this._pendingChord=null}}",
        ),
        (
            "selkies-core.js #7 _mouseButtonMovement",
            "_mouseButtonMovement(e){let t=e.type===`pointerrawupdate`,",
            "_mouseButtonMovement(e){Object.keys(this._keyDownList).length>0&&this._releaseDesyncedModifiers(e);let t=e.type===`pointerrawupdate`,",
        ),
    ]

    for label, target, replacement in replacements:
        text = replace_exact(text, target, replacement, label)

    SELKIES_CORE_JS.write_text(text, encoding="utf-8")
    print(f"Patched {SELKIES_CORE_JS}")


def main() -> int:
    patch_session_py()
    patch_input_handler_py()
    patch_selkies_core_js()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
