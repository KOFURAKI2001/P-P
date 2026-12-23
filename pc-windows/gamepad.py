from __future__ import annotations

import ctypes
import sys
import threading
import time
from dataclasses import dataclass, field
from typing import Dict, Optional

ALL_BUTTONS = (
    "A",
    "B",
    "X",
    "Y",
    "LB",
    "RB",
    "LT",
    "RT",
    "START",
    "SELECT",
    "L3",
    "R3",
    "UP",
    "DOWN",
    "LEFT",
    "RIGHT",
)


def _empty_buttons() -> Dict[str, bool]:
    return {k: False for k in ALL_BUTTONS}


@dataclass
class GamepadState:
    connected: bool = False
    name: str = ""
    backend: str = ""
    buttons: Dict[str, bool] = field(default_factory=_empty_buttons)
    lx: float = 0.0  # -1 left .. +1 right
    ly: float = 0.0  # -1 up   .. +1 down
    rx: float = 0.0  # -1 left .. +1 right
    ry: float = 0.0  # -1 up   .. +1 down


class _XINPUT_GAMEPAD(ctypes.Structure):
    _fields_ = [
        ("wButtons", ctypes.c_uint16),
        ("bLeftTrigger", ctypes.c_ubyte),
        ("bRightTrigger", ctypes.c_ubyte),
        ("sThumbLX", ctypes.c_int16),
        ("sThumbLY", ctypes.c_int16),
        ("sThumbRX", ctypes.c_int16),
        ("sThumbRY", ctypes.c_int16),
    ]


class _XINPUT_STATE(ctypes.Structure):
    _fields_ = [
        ("dwPacketNumber", ctypes.c_uint32),
        ("Gamepad", _XINPUT_GAMEPAD),
    ]


class _XINPUT_VIBRATION(ctypes.Structure):
    _fields_ = [
        ("wLeftMotorSpeed", ctypes.c_uint16),
        ("wRightMotorSpeed", ctypes.c_uint16),
    ]


class _XInputReader:
    ERROR_SUCCESS = 0
    XINPUT_GAMEPAD_DPAD_UP = 0x0001
    XINPUT_GAMEPAD_DPAD_DOWN = 0x0002
    XINPUT_GAMEPAD_DPAD_LEFT = 0x0004
    XINPUT_GAMEPAD_DPAD_RIGHT = 0x0008
    XINPUT_GAMEPAD_START = 0x0010
    XINPUT_GAMEPAD_BACK = 0x0020
    XINPUT_GAMEPAD_LEFT_THUMB = 0x0040
    XINPUT_GAMEPAD_RIGHT_THUMB = 0x0080
    XINPUT_GAMEPAD_LEFT_SHOULDER = 0x0100
    XINPUT_GAMEPAD_RIGHT_SHOULDER = 0x0200
    XINPUT_GAMEPAD_A = 0x1000
    XINPUT_GAMEPAD_B = 0x2000
    XINPUT_GAMEPAD_X = 0x4000
    XINPUT_GAMEPAD_Y = 0x8000

    _XINPUT_GAMEPAD = _XINPUT_GAMEPAD
    _XINPUT_STATE = _XINPUT_STATE
    _XINPUT_VIBRATION = _XINPUT_VIBRATION

    def __init__(self) -> None:
        self._dll = None
        self._active_slot: Optional[int] = None
        self._rumble_timer: Optional[threading.Timer] = None
        if sys.platform != "win32":
            return
        for dll_name in ("xinput1_4.dll", "xinput1_3.dll", "xinput9_1_0.dll"):
            try:
                dll = ctypes.windll.LoadLibrary(dll_name)
                dll.XInputGetState.argtypes = [ctypes.c_uint32, ctypes.POINTER(self._XINPUT_STATE)]
                dll.XInputGetState.restype = ctypes.c_uint32
                if hasattr(dll, "XInputSetState"):
                    dll.XInputSetState.argtypes = [
                        ctypes.c_uint32,
                        ctypes.POINTER(self._XINPUT_VIBRATION),
                    ]
                    dll.XInputSetState.restype = ctypes.c_uint32
                self._dll = dll
                break
            except OSError:
                continue

    @property
    def available(self) -> bool:
        return self._dll is not None

    def poll(self) -> Optional[GamepadState]:
        if self._dll is None:
            return None
        state = self._XINPUT_STATE()
        slots = [self._active_slot] + [i for i in range(4) if i != self._active_slot] if self._active_slot is not None else list(range(4))
        for slot in slots:
            res = self._dll.XInputGetState(slot, ctypes.byref(state))
            if res == self.ERROR_SUCCESS:
                self._active_slot = slot
                gp = state.Gamepad
                w = gp.wButtons
                btns = _empty_buttons()
                btns["UP"] = bool(w & self.XINPUT_GAMEPAD_DPAD_UP)
                btns["DOWN"] = bool(w & self.XINPUT_GAMEPAD_DPAD_DOWN)
                btns["LEFT"] = bool(w & self.XINPUT_GAMEPAD_DPAD_LEFT)
                btns["RIGHT"] = bool(w & self.XINPUT_GAMEPAD_DPAD_RIGHT)
                btns["START"] = bool(w & self.XINPUT_GAMEPAD_START)
                btns["SELECT"] = bool(w & self.XINPUT_GAMEPAD_BACK)
                btns["L3"] = bool(w & self.XINPUT_GAMEPAD_LEFT_THUMB)
                btns["R3"] = bool(w & self.XINPUT_GAMEPAD_RIGHT_THUMB)
                btns["LB"] = bool(w & self.XINPUT_GAMEPAD_LEFT_SHOULDER)
                btns["RB"] = bool(w & self.XINPUT_GAMEPAD_RIGHT_SHOULDER)
                btns["A"] = bool(w & self.XINPUT_GAMEPAD_A)
                btns["B"] = bool(w & self.XINPUT_GAMEPAD_B)
                btns["X"] = bool(w & self.XINPUT_GAMEPAD_X)
                btns["Y"] = bool(w & self.XINPUT_GAMEPAD_Y)
                btns["LT"] = gp.bLeftTrigger > 120
                btns["RT"] = gp.bRightTrigger > 120
                # Invert Y because XInput thumbstick Y+ is UP; normalize to Y- is UP
                lx = max(-1.0, min(1.0, gp.sThumbLX / 32767.0))
                ly = max(-1.0, min(1.0, -gp.sThumbLY / 32767.0))
                rx = max(-1.0, min(1.0, gp.sThumbRX / 32767.0))
                ry = max(-1.0, min(1.0, -gp.sThumbRY / 32767.0))
                return GamepadState(
                    connected=True,
                    name=f"XInput Controller #{slot + 1}",
                    backend="xinput",
                    buttons=btns,
                    lx=lx,
                    ly=ly,
                    rx=rx,
                    ry=ry,
                )
        self._active_slot = None
        return None

    def rumble(self, low: float, high: float, duration_ms: int) -> None:
        if self._dll is None or self._active_slot is None or not hasattr(self._dll, "XInputSetState"):
            return
        slot = self._active_slot
        vib = self._XINPUT_VIBRATION(
            wLeftMotorSpeed=int(max(0.0, min(1.0, low)) * 65535),
            wRightMotorSpeed=int(max(0.0, min(1.0, high)) * 65535),
        )
        try:
            self._dll.XInputSetState(slot, ctypes.byref(vib))
            if self._rumble_timer is not None:
                self._rumble_timer.cancel()

            def _stop() -> None:
                try:
                    zero = self._XINPUT_VIBRATION(0, 0)
                    self._dll.XInputSetState(slot, ctypes.byref(zero))
                except Exception:
                    pass

            self._rumble_timer = threading.Timer(max(0.02, duration_ms / 1000.0), _stop)
            self._rumble_timer.daemon = True
            self._rumble_timer.start()
        except Exception:
            pass

    def close(self) -> None:
        if self._rumble_timer is not None:
            self._rumble_timer.cancel()
        if self._dll is not None and self._active_slot is not None and hasattr(self._dll, "XInputSetState"):
            try:
                self._dll.XInputSetState(self._active_slot, ctypes.byref(self._XINPUT_VIBRATION(0, 0)))
            except Exception:
                pass


class _Sdl2Reader:
    """Secondary reader via pygame-ce SDL2 GameController API (PS4/PS5/Switch/DirectInput)."""

    def __init__(self) -> None:
        self._ready = False
        self._failed = False
        self._pygame = None
        self._controller_mod = None
        self._pad = None
        self._last_scan_ts = 0.0

    def _ensure_init(self) -> bool:
        if self._ready:
            return True
        if self._failed:
            return False
        try:
            import pygame
            import pygame._sdl2.controller as sdl_ctrl

            if not pygame.display.get_init():
                pygame.display.init()
            if not pygame.joystick.get_init():
                pygame.joystick.init()
            if not sdl_ctrl.get_init():
                sdl_ctrl.init()
            self._pygame = pygame
            self._controller_mod = sdl_ctrl
            self._ready = True
            return True
        except Exception:
            self._failed = True
            return False

    def poll(self) -> Optional[GamepadState]:
        if not self._ensure_init():
            return None
        pg = self._pygame
        ctrl = self._controller_mod
        try:
            pg.event.pump()
            if self._pad is not None and not self._pad.attached():
                self._pad = None

            now = time.monotonic()
            if self._pad is None and now - self._last_scan_ts >= 0.6:
                self._last_scan_ts = now
                count = ctrl.get_count()
                for idx in range(count):
                    if ctrl.is_controller(idx):
                        self._pad = ctrl.Controller(idx)
                        break

            pad = self._pad
            if pad is None or not pad.attached():
                return None

            btns = _empty_buttons()
            btns["A"] = bool(pad.get_button(pg.CONTROLLER_BUTTON_A))
            btns["B"] = bool(pad.get_button(pg.CONTROLLER_BUTTON_B))
            btns["X"] = bool(pad.get_button(pg.CONTROLLER_BUTTON_X))
            btns["Y"] = bool(pad.get_button(pg.CONTROLLER_BUTTON_Y))
            btns["LB"] = bool(pad.get_button(pg.CONTROLLER_BUTTON_LEFTSHOULDER))
            btns["RB"] = bool(pad.get_button(pg.CONTROLLER_BUTTON_RIGHTSHOULDER))
            btns["SELECT"] = bool(pad.get_button(pg.CONTROLLER_BUTTON_BACK))
            btns["START"] = bool(pad.get_button(pg.CONTROLLER_BUTTON_START))
            btns["L3"] = bool(pad.get_button(pg.CONTROLLER_BUTTON_LEFTSTICK))
            btns["R3"] = bool(pad.get_button(pg.CONTROLLER_BUTTON_RIGHTSTICK))
            btns["UP"] = bool(pad.get_button(pg.CONTROLLER_BUTTON_DPAD_UP))
            btns["DOWN"] = bool(pad.get_button(pg.CONTROLLER_BUTTON_DPAD_DOWN))
            btns["LEFT"] = bool(pad.get_button(pg.CONTROLLER_BUTTON_DPAD_LEFT))
            btns["RIGHT"] = bool(pad.get_button(pg.CONTROLLER_BUTTON_DPAD_RIGHT))

            lt = pad.get_axis(pg.CONTROLLER_AXIS_TRIGGERLEFT)
            rt = pad.get_axis(pg.CONTROLLER_AXIS_TRIGGERRIGHT)
            btns["LT"] = lt > 15500
            btns["RT"] = rt > 15500

            lx = max(-1.0, min(1.0, pad.get_axis(pg.CONTROLLER_AXIS_LEFTX) / 32767.0))
            ly = max(-1.0, min(1.0, pad.get_axis(pg.CONTROLLER_AXIS_LEFTY) / 32767.0))
            rx = max(-1.0, min(1.0, pad.get_axis(pg.CONTROLLER_AXIS_RIGHTX) / 32767.0))
            ry = max(-1.0, min(1.0, pad.get_axis(pg.CONTROLLER_AXIS_RIGHTY) / 32767.0))

            return GamepadState(
                connected=True,
                name=(pad.name or "SDL2 Controller")[:48],
                backend="sdl2",
                buttons=btns,
                lx=lx,
                ly=ly,
                rx=rx,
                ry=ry,
            )
        except Exception:
            self._pad = None
            return None

    def rumble(self, low: float, high: float, duration_ms: int) -> None:
        if self._pad is None:
            return
        try:
            self._pad.rumble(max(0.0, min(1.0, low)), max(0.0, min(1.0, high)), int(duration_ms))
        except Exception:
            pass

    def close(self) -> None:
        if not self._ready:
            return
        try:
            self._pad = None
            self._controller_mod.quit()
            self._pygame.joystick.quit()
            self._pygame.display.quit()
        except Exception:
            pass
        self._ready = False


class GamepadManager:
    """Dual-backend reader: XInput primary (no SDL overhead) + SDL2 secondary."""

    def __init__(self) -> None:
        self._xinput = _XInputReader()
        self._sdl2 = _Sdl2Reader()
        self._active_backend = ""
        self._last_sdl_check = 0.0

    def poll(self) -> GamepadState:
        xi = self._xinput.poll()
        if xi is not None:
            self._active_backend = "xinput"
            return xi

        now = time.monotonic()
        if self._active_backend == "sdl2" or now - self._last_sdl_check >= 0.4:
            self._last_sdl_check = now
            sd = self._sdl2.poll()
            if sd is not None:
                self._active_backend = "sdl2"
                return sd

        self._active_backend = ""
        return GamepadState()

    def rumble(self, low: float, high: float, duration_ms: int = 45) -> None:
        if self._active_backend == "xinput":
            self._xinput.rumble(low, high, duration_ms)
        elif self._active_backend == "sdl2":
            self._sdl2.rumble(low, high, duration_ms)

    def close(self) -> None:
        self._xinput.close()
        self._sdl2.close()
