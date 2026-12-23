from __future__ import annotations

import ctypes
import queue
import re
import subprocess
import sys
import threading
import time
from dataclasses import dataclass
from typing import Callable, List, Optional, Set, Tuple

IS_WINDOWS = sys.platform == "win32"
CREATE_NO_WINDOW = 0x08000000 if IS_WINDOWS else 0

ADB_SERIAL_RE = re.compile(r"^[A-Za-z0-9._:-]{1,64}$")
WM_SIZE_OVERRIDE_RE = re.compile(r"Override size:\s*(\d+)x(\d+)")
WM_SIZE_PHYSICAL_RE = re.compile(r"Physical size:\s*(\d+)x(\d+)")

WM_HOTKEY = 0x0312
MOD_NOREPEAT = 0x4000
VK_F8 = 0x77
VK_F9 = 0x78
VK_F10 = 0x79

HOTKEY_TOGGLE_OVERLAY = 1
HOTKEY_SCAN_AI = 2
HOTKEY_TOGGLE_MODE = 3


@dataclass(frozen=True)
class WindowInfo:
    hwnd: int
    title: str
    minimized: bool = False


@dataclass(frozen=True)
class PhysicalRect:
    left: int
    top: int
    width: int
    height: int

    @property
    def right(self) -> int:
        return self.left + self.width

    @property
    def bottom(self) -> int:
        return self.top + self.height


def is_valid_adb_serial(serial: str) -> bool:
    return bool(serial and ADB_SERIAL_RE.match(serial))


if IS_WINDOWS:
    from ctypes import wintypes

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    ULONG_PTR = ctypes.c_uint64 if ctypes.sizeof(ctypes.c_void_p) == 8 else ctypes.c_uint32

    GWL_EXSTYLE = -20
    WS_EX_TOPMOST = 0x00000008
    WS_EX_TRANSPARENT = 0x00000020
    WS_EX_TOOLWINDOW = 0x00000080
    WS_EX_LAYERED = 0x00080000
    WS_EX_NOACTIVATE = 0x08000000

    SWP_NOSIZE = 0x0001
    SWP_NOMOVE = 0x0002
    SWP_NOACTIVATE = 0x0010
    SWP_FRAMECHANGED = 0x0020
    SWP_SHOWWINDOW = 0x0040
    HWND_TOPMOST = ctypes.c_void_p(-1)
    MONITOR_DEFAULTTONEAREST = 2

    SM_XVIRTUALSCREEN = 76
    SM_YVIRTUALSCREEN = 77
    SM_CXVIRTUALSCREEN = 78
    SM_CYVIRTUALSCREEN = 79

    INPUT_MOUSE = 0
    MOUSEEVENTF_MOVE = 0x0001
    MOUSEEVENTF_LEFTDOWN = 0x0002
    MOUSEEVENTF_LEFTUP = 0x0004
    MOUSEEVENTF_WHEEL = 0x0800
    MOUSEEVENTF_HWHEEL = 0x1000
    MOUSEEVENTF_VIRTUALDESK = 0x4000
    MOUSEEVENTF_ABSOLUTE = 0x8000
    WHEEL_DELTA = 120
    WDA_EXCLUDEFROMCAPTURE = 0x00000011

    class _MOUSEINPUT(ctypes.Structure):
        _fields_ = [
            ("dx", wintypes.LONG),
            ("dy", wintypes.LONG),
            ("mouseData", wintypes.DWORD),
            ("dwFlags", wintypes.DWORD),
            ("time", wintypes.DWORD),
            ("dwExtraInfo", ULONG_PTR),
        ]

    class _KEYBDINPUT(ctypes.Structure):
        _fields_ = [
            ("wVk", wintypes.WORD),
            ("wScan", wintypes.WORD),
            ("dwFlags", wintypes.DWORD),
            ("time", wintypes.DWORD),
            ("dwExtraInfo", ULONG_PTR),
        ]

    class _HARDWAREINPUT(ctypes.Structure):
        _fields_ = [
            ("uMsg", wintypes.DWORD),
            ("wParamL", wintypes.WORD),
            ("wParamH", wintypes.WORD),
        ]

    class _INPUT_UNION(ctypes.Union):
        _fields_ = [
            ("mi", _MOUSEINPUT),
            ("ki", _KEYBDINPUT),
            ("hi", _HARDWAREINPUT),
        ]

    class _INPUT(ctypes.Structure):
        _fields_ = [
            ("type", wintypes.DWORD),
            ("union", _INPUT_UNION),
        ]

    class _MONITORINFO(ctypes.Structure):
        _fields_ = [
            ("cbSize", wintypes.DWORD),
            ("rcMonitor", wintypes.RECT),
            ("rcWork", wintypes.RECT),
            ("dwFlags", wintypes.DWORD),
        ]

    WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    user32.EnumWindows.argtypes = [WNDENUMPROC, wintypes.LPARAM]
    user32.EnumWindows.restype = wintypes.BOOL
    user32.IsWindow.argtypes = [wintypes.HWND]
    user32.IsWindow.restype = wintypes.BOOL
    user32.IsWindowVisible.argtypes = [wintypes.HWND]
    user32.IsWindowVisible.restype = wintypes.BOOL
    user32.IsIconic.argtypes = [wintypes.HWND]
    user32.IsIconic.restype = wintypes.BOOL
    user32.GetWindowTextLengthW.argtypes = [wintypes.HWND]
    user32.GetWindowTextLengthW.restype = ctypes.c_int
    user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    user32.GetWindowTextW.restype = ctypes.c_int
    user32.GetClientRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
    user32.GetClientRect.restype = wintypes.BOOL
    user32.ClientToScreen.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.POINT)]
    user32.ClientToScreen.restype = wintypes.BOOL
    user32.SetWindowPos.argtypes = [
        wintypes.HWND,
        ctypes.c_void_p,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        wintypes.UINT,
    ]
    user32.SetWindowPos.restype = wintypes.BOOL
    user32.GetSystemMetrics.argtypes = [ctypes.c_int]
    user32.GetSystemMetrics.restype = ctypes.c_int
    user32.GetCursorPos.argtypes = [ctypes.POINTER(wintypes.POINT)]
    user32.GetCursorPos.restype = wintypes.BOOL
    user32.SendInput.argtypes = [wintypes.UINT, ctypes.POINTER(_INPUT), ctypes.c_int]
    user32.SendInput.restype = wintypes.UINT
    user32.RegisterHotKey.argtypes = [wintypes.HWND, ctypes.c_int, wintypes.UINT, wintypes.UINT]
    user32.RegisterHotKey.restype = wintypes.BOOL
    user32.UnregisterHotKey.argtypes = [wintypes.HWND, ctypes.c_int]
    user32.UnregisterHotKey.restype = wintypes.BOOL
    if hasattr(user32, "SetWindowDisplayAffinity"):
        user32.SetWindowDisplayAffinity.argtypes = [wintypes.HWND, wintypes.DWORD]
        user32.SetWindowDisplayAffinity.restype = wintypes.BOOL
    if hasattr(user32, "MonitorFromPoint"):
        user32.MonitorFromPoint.argtypes = [wintypes.POINT, wintypes.DWORD]
        user32.MonitorFromPoint.restype = ctypes.c_void_p
    if hasattr(user32, "GetMonitorInfoW"):
        user32.GetMonitorInfoW.argtypes = [ctypes.c_void_p, ctypes.POINTER(_MONITORINFO)]
        user32.GetMonitorInfoW.restype = wintypes.BOOL
    if hasattr(user32, "GetDpiForWindow"):
        user32.GetDpiForWindow.argtypes = [wintypes.HWND]
        user32.GetDpiForWindow.restype = wintypes.UINT

    if hasattr(user32, "GetWindowLongPtrW"):
        _get_window_long = user32.GetWindowLongPtrW
        _set_window_long = user32.SetWindowLongPtrW
        _get_window_long.argtypes = [wintypes.HWND, ctypes.c_int]
        _get_window_long.restype = ctypes.c_ssize_t
        _set_window_long.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_ssize_t]
        _set_window_long.restype = ctypes.c_ssize_t
    else:
        _get_window_long = user32.GetWindowLongW
        _set_window_long = user32.SetWindowLongW
        _get_window_long.argtypes = [wintypes.HWND, ctypes.c_int]
        _get_window_long.restype = wintypes.LONG
        _set_window_long.argtypes = [wintypes.HWND, ctypes.c_int, wintypes.LONG]
        _set_window_long.restype = wintypes.LONG


def get_virtual_screen_rect() -> PhysicalRect:
    if not IS_WINDOWS:
        return PhysicalRect(0, 0, 1920, 1080)
    return PhysicalRect(
        left=int(user32.GetSystemMetrics(SM_XVIRTUALSCREEN)),
        top=int(user32.GetSystemMetrics(SM_YVIRTUALSCREEN)),
        width=max(1, int(user32.GetSystemMetrics(SM_CXVIRTUALSCREEN))),
        height=max(1, int(user32.GetSystemMetrics(SM_CYVIRTUALSCREEN))),
    )


def enum_windows(exclude_hwnds: Optional[Set[int]] = None) -> List[WindowInfo]:
    if not IS_WINDOWS:
        return []
    excluded = exclude_hwnds or set()
    results: List[WindowInfo] = []

    def _callback(hwnd: int, _lparam: int) -> bool:
        if not hwnd:
            return True
        h = int(hwnd)
        if h in excluded:
            return True
        if not user32.IsWindowVisible(h):
            return True
        length = user32.GetWindowTextLengthW(h)
        if length <= 0:
            return True
        exstyle = int(_get_window_long(h, GWL_EXSTYLE))
        if (exstyle & WS_EX_TOOLWINDOW) != 0:
            return True
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(h, buf, length + 1)
        title = buf.value.strip()
        if not title or title == "Program Manager":
            return True
        minimized = bool(user32.IsIconic(h))
        if not minimized:
            rect = get_client_rect(h)
            if rect is None or rect.width < 120 or rect.height < 120:
                return True
        results.append(WindowInfo(hwnd=h, title=title, minimized=minimized))
        return True

    user32.EnumWindows(WNDENUMPROC(_callback), 0)
    results.sort(key=lambda w: w.title.lower())
    return results


def is_window_valid(hwnd: int) -> bool:
    if not IS_WINDOWS or hwnd <= 0:
        return False
    return bool(user32.IsWindow(hwnd))


def is_window_minimized(hwnd: int) -> bool:
    if not IS_WINDOWS or hwnd <= 0:
        return False
    return bool(user32.IsIconic(hwnd))


def get_client_rect(hwnd: int) -> Optional[PhysicalRect]:
    if not IS_WINDOWS or hwnd <= 0 or not user32.IsWindow(hwnd):
        return None
    if user32.IsIconic(hwnd) or not user32.IsWindowVisible(hwnd):
        return None
    rc = wintypes.RECT()
    if not user32.GetClientRect(hwnd, ctypes.byref(rc)):
        return None
    w = int(rc.right - rc.left)
    h = int(rc.bottom - rc.top)
    if w <= 0 or h <= 0:
        return None
    pt = wintypes.POINT(0, 0)
    if not user32.ClientToScreen(hwnd, ctypes.byref(pt)):
        return None
    return PhysicalRect(left=int(pt.x), top=int(pt.y), width=w, height=h)


def compute_logical_geometry(
    target_phys: PhysicalRect,
    monitor_phys: Optional[PhysicalRect],
    screen_logical: Tuple[int, int, int, int],
    dpr: float,
) -> Tuple[int, int, int, int]:
    """Convert a physical Win32 client rect into Qt logical (x, y, w, h) for a target screen."""
    eff_dpr = max(0.5, float(dpr))
    sl, st, _sw, _sh = screen_logical
    ml = monitor_phys.left if monitor_phys is not None else 0
    mt = monitor_phys.top if monitor_phys is not None else 0
    lx = round(sl + (target_phys.left - ml) / eff_dpr)
    ly = round(st + (target_phys.top - mt) / eff_dpr)
    lw = max(1, round(target_phys.width / eff_dpr))
    lh = max(1, round(target_phys.height / eff_dpr))
    return lx, ly, lw, lh


def overlay_needs_resync(
    target: PhysicalRect,
    last_target: Optional[PhysicalRect],
    actual_phys: Optional[PhysicalRect],
    widget_w: int,
    widget_h: int,
    dpr: float,
    last_dpr: float = 0.0,
    tolerance_px: int = 2,
) -> bool:
    """Return True if overlay target changed, DPR shifted, or Qt/Win32 sizes diverged."""
    eff_dpr = max(0.5, float(dpr))
    if last_target is None or last_target != target:
        return True
    if last_dpr > 0.0 and abs(eff_dpr - last_dpr) > 0.01:
        return True
    exp_lw = max(1, round(target.width / eff_dpr))
    exp_lh = max(1, round(target.height / eff_dpr))
    if abs(int(widget_w) - exp_lw) > tolerance_px or abs(int(widget_h) - exp_lh) > tolerance_px:
        return True
    if actual_phys is not None:
        if (
            abs(actual_phys.left - target.left) > tolerance_px
            or abs(actual_phys.top - target.top) > tolerance_px
            or abs(actual_phys.width - target.width) > tolerance_px
            or abs(actual_phys.height - target.height) > tolerance_px
        ):
            return True
    return False


def get_monitor_rect_for_point(px: int, py: int) -> Optional[PhysicalRect]:
    if not IS_WINDOWS:
        return None
    try:
        if not (hasattr(user32, "MonitorFromPoint") and hasattr(user32, "GetMonitorInfoW")):
            return None
        pt = wintypes.POINT(int(px), int(py))
        hmon = user32.MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST)
        if not hmon:
            return None
        info = _MONITORINFO()
        info.cbSize = ctypes.sizeof(_MONITORINFO)
        if not user32.GetMonitorInfoW(hmon, ctypes.byref(info)):
            return None
        rc = info.rcMonitor
        w = int(rc.right - rc.left)
        h = int(rc.bottom - rc.top)
        if w <= 0 or h <= 0:
            return None
        return PhysicalRect(left=int(rc.left), top=int(rc.top), width=w, height=h)
    except Exception:
        return None


def get_window_dpi_scale(hwnd: int) -> float:
    if not IS_WINDOWS or hwnd <= 0:
        return 1.0
    try:
        if hasattr(user32, "GetDpiForWindow"):
            dpi = int(user32.GetDpiForWindow(hwnd))
            if dpi > 0:
                return max(0.5, dpi / 96.0)
    except Exception:
        pass
    return 1.0


def apply_overlay_exstyle(hwnd: int) -> None:
    if not IS_WINDOWS or hwnd <= 0:
        return
    try:
        style = int(_get_window_long(hwnd, GWL_EXSTYLE))
        new_style = (
            style
            | WS_EX_LAYERED
            | WS_EX_TRANSPARENT
            | WS_EX_NOACTIVATE
            | WS_EX_TOPMOST
            | WS_EX_TOOLWINDOW
        )
        _set_window_long(hwnd, GWL_EXSTYLE, new_style)
        user32.SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        )
    except Exception:
        pass


def exclude_from_capture(hwnd: int) -> bool:
    """Hide overlay from mss/DXGI screen capture on Windows 10 2004+ so it never pollutes matching."""
    if not IS_WINDOWS or hwnd <= 0:
        return False
    try:
        if hasattr(user32, "SetWindowDisplayAffinity"):
            return bool(user32.SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE))
    except Exception:
        pass
    return False


def ensure_overlay_topmost(hwnd: int) -> None:
    """Re-assert HWND_TOPMOST without moving/resizing or activating the overlay."""
    if not IS_WINDOWS or hwnd <= 0:
        return
    try:
        user32.SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        )
    except Exception:
        pass


def move_overlay_physical(hwnd: int, rect: PhysicalRect) -> None:
    """Position the overlay in exact physical pixels to prevent mixed-DPI drift."""
    if not IS_WINDOWS or hwnd <= 0:
        return
    try:
        user32.SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            int(rect.left),
            int(rect.top),
            max(1, int(rect.width)),
            max(1, int(rect.height)),
            SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED,
        )
    except Exception:
        pass


def register_global_hotkeys(hwnd: int) -> List[str]:
    """Register F8/F9/F10 via Win32 RegisterHotKey (no low-level keyboard hook)."""
    if not IS_WINDOWS or hwnd <= 0:
        return []
    failed: List[str] = []
    for hid, vk, label in (
        (HOTKEY_TOGGLE_OVERLAY, VK_F8, "F8"),
        (HOTKEY_SCAN_AI, VK_F9, "F9"),
        (HOTKEY_TOGGLE_MODE, VK_F10, "F10"),
    ):
        try:
            ok = user32.RegisterHotKey(hwnd, hid, MOD_NOREPEAT, vk)
            if not ok:
                failed.append(label)
        except Exception:
            failed.append(label)
    return failed


def unregister_global_hotkeys(hwnd: int) -> None:
    if not IS_WINDOWS or hwnd <= 0:
        return
    for hid in (HOTKEY_TOGGLE_OVERLAY, HOTKEY_SCAN_AI, HOTKEY_TOGGLE_MODE):
        try:
            user32.UnregisterHotKey(hwnd, hid)
        except Exception:
            pass


def parse_hotkey_message(event_type: bytes, message: int) -> Optional[int]:
    if not IS_WINDOWS:
        return None
    if event_type not in (b"windows_generic_MSG", b"windows_dispatcher_MSG"):
        return None
    try:
        msg = wintypes.MSG.from_address(int(message))
        if msg.message == WM_HOTKEY:
            return int(msg.wParam)
    except Exception:
        return None
    return None


def _send_mouse_input(dx: int, dy: int, mouse_data: int, flags: int) -> None:
    if not IS_WINDOWS:
        return
    inp = _INPUT()
    inp.type = INPUT_MOUSE
    inp.union.mi = _MOUSEINPUT(
        dx=dx,
        dy=dy,
        mouseData=mouse_data & 0xFFFFFFFF,
        dwFlags=flags,
        time=0,
        dwExtraInfo=0,
    )
    user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(_INPUT))


def _to_virtual_abs(px: int, py: int) -> Tuple[int, int]:
    vs = get_virtual_screen_rect()
    cx = max(vs.left, min(vs.right - 1, int(px)))
    cy = max(vs.top, min(vs.bottom - 1, int(py)))
    dx = round(((cx - vs.left) * 65535) / max(1, vs.width - 1))
    dy = round(((cy - vs.top) * 65535) / max(1, vs.height - 1))
    return dx, dy


def _get_cursor_pos() -> Optional[Tuple[int, int]]:
    if not IS_WINDOWS:
        return None
    pt = wintypes.POINT()
    if user32.GetCursorPos(ctypes.byref(pt)):
        return int(pt.x), int(pt.y)
    return None


class InputDispatcher:
    """Serialized background dispatcher for Win32 SendInput and optional ADB gestures."""

    def __init__(self) -> None:
        self._queue: "queue.Queue[Optional[Callable[[], None]]]" = queue.Queue(maxsize=16)
        self._worker = threading.Thread(target=self._run, name="PadGridInput", daemon=True)
        self._worker.start()

    def _run(self) -> None:
        while True:
            task = self._queue.get()
            if task is None:
                return
            try:
                task()
            except Exception:
                pass

    def close(self) -> None:
        try:
            self._queue.put_nowait(None)
        except queue.Full:
            pass

    def _enqueue(self, fn: Callable[[], None]) -> None:
        try:
            self._queue.put_nowait(fn)
        except queue.Full:
            pass

    def send_click(
        self,
        rect: PhysicalRect,
        nx: float,
        ny: float,
        gesture: str = "tap",
        return_cursor: bool = False,
    ) -> None:
        px = rect.left + round((max(0.0, min(1000.0, nx)) / 1000.0) * rect.width)
        py = rect.top + round((max(0.0, min(1000.0, ny)) / 1000.0) * rect.height)
        self._enqueue(lambda: self._do_click(px, py, gesture, return_cursor))

    def _do_click(self, px: int, py: int, gesture: str, return_cursor: bool) -> None:
        if not IS_WINDOWS:
            return
        prev = _get_cursor_pos() if return_cursor else None
        dx, dy = _to_virtual_abs(px, py)
        _send_mouse_input(dx, dy, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK)
        time.sleep(0.012)

        if gesture == "hold":
            _send_mouse_input(0, 0, 0, MOUSEEVENTF_LEFTDOWN)
            time.sleep(0.45)
            _send_mouse_input(0, 0, 0, MOUSEEVENTF_LEFTUP)
        elif gesture == "double_tap":
            _send_mouse_input(0, 0, 0, MOUSEEVENTF_LEFTDOWN)
            time.sleep(0.028)
            _send_mouse_input(0, 0, 0, MOUSEEVENTF_LEFTUP)
            time.sleep(0.11)
            _send_mouse_input(0, 0, 0, MOUSEEVENTF_LEFTDOWN)
            time.sleep(0.028)
            _send_mouse_input(0, 0, 0, MOUSEEVENTF_LEFTUP)
        else:
            _send_mouse_input(0, 0, 0, MOUSEEVENTF_LEFTDOWN)
            time.sleep(0.03)
            _send_mouse_input(0, 0, 0, MOUSEEVENTF_LEFTUP)

        if prev is not None:
            time.sleep(0.01)
            pdx, pdy = _to_virtual_abs(prev[0], prev[1])
            _send_mouse_input(
                pdx, pdy, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK
            )

    def send_scroll(
        self,
        rect: PhysicalRect,
        anchor_nx: float,
        anchor_ny: float,
        scroll_up: bool,
        style: str = "drag",
        strength: float = 1.0,
        return_cursor: bool = False,
        *,
        axis: str = "vertical",
        distance_pct: int = 55,
        duration_ms: int = 180,
        wheel_steps: int = 3,
        invert: bool = False,
        zone_bounds: Optional[Tuple[int, int, int, int]] = None,
    ) -> Tuple[float, float, float, float]:
        """
        Dispatch a configurable scroll gesture (vertical or horizontal, drag or wheel).
        Returns normalized (start_nx, start_ny, end_nx, end_ny) for overlay trail feedback.
        """
        positive_dir = (not scroll_up) if invert else scroll_up
        is_horiz = axis == "horizontal"
        dist_frac = max(0.20, min(0.90, float(distance_pct) / 100.0))
        clamped_dur = max(80, min(600, int(duration_ms)))
        clamped_steps = max(1, min(10, int(wheel_steps)))
        scaled_strength = max(0.35, min(1.3, float(strength)))

        if zone_bounds is not None:
            zymin, zxmin, zymax, zxmax = zone_bounds
            cx = (zxmin + zxmax) / 2.0
            cy = (zymin + zymax) / 2.0
            span_n = (zxmax - zxmin if is_horiz else zymax - zymin) * dist_frac * scaled_strength
            half_n = max(24.0, min((zxmax - zxmin if is_horiz else zymax - zymin) * 0.46, span_n / 2.0))
            if is_horiz:
                sx_n = max(zxmin + 6.0, cx - half_n) if positive_dir else min(zxmax - 6.0, cx + half_n)
                ex_n = min(zxmax - 6.0, cx + half_n) if positive_dir else max(zxmin + 6.0, cx - half_n)
                sy_n = cy
                ey_n = cy
            else:
                sx_n = cx
                ex_n = cx
                sy_n = max(zymin + 6.0, cy - half_n) if positive_dir else min(zymax - 6.0, cy + half_n)
                ey_n = min(zymax - 6.0, cy + half_n) if positive_dir else max(zymin + 6.0, cy - half_n)
        else:
            cx = max(100.0, min(900.0, anchor_nx))
            cy = max(180.0, min(820.0, anchor_ny))
            half_n = max(45.0, min(320.0, 260.0 * dist_frac * scaled_strength))
            if is_horiz:
                sx_n = max(40.0, cx - half_n) if positive_dir else min(960.0, cx + half_n)
                ex_n = min(960.0, cx + half_n) if positive_dir else max(40.0, cx - half_n)
                sy_n = cy
                ey_n = cy
            else:
                sx_n = cx
                ex_n = cx
                sy_n = max(40.0, cy - half_n) if positive_dir else min(960.0, cy + half_n)
                ey_n = min(960.0, cy + half_n) if positive_dir else max(40.0, cy - half_n)

        px_c = rect.left + round((cx / 1000.0) * rect.width)
        py_c = rect.top + round((cy / 1000.0) * rect.height)
        if style == "wheel":
            self._enqueue(
                lambda: self._do_wheel(
                    px_c, py_c, positive_dir, is_horiz, clamped_steps, scaled_strength, return_cursor
                )
            )
        else:
            sx = rect.left + round((sx_n / 1000.0) * rect.width)
            sy = rect.top + round((sy_n / 1000.0) * rect.height)
            ex = rect.left + round((ex_n / 1000.0) * rect.width)
            ey = rect.top + round((ey_n / 1000.0) * rect.height)
            self._enqueue(lambda: self._do_drag(sx, sy, ex, ey, clamped_dur, return_cursor))
        return sx_n, sy_n, ex_n, ey_n

    def _do_wheel(
        self,
        px: int,
        py: int,
        positive_dir: bool,
        is_horiz: bool,
        wheel_steps: int,
        strength: float,
        return_cursor: bool,
    ) -> None:
        if not IS_WINDOWS:
            return
        prev = _get_cursor_pos() if return_cursor else None
        dx, dy = _to_virtual_abs(px, py)
        _send_mouse_input(dx, dy, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK)
        time.sleep(0.008)
        notches = max(1, min(12, round(wheel_steps * strength)))
        if is_horiz:
            # Horizontal wheel: negative = scroll left, positive = scroll right
            delta = -WHEEL_DELTA * notches if positive_dir else WHEEL_DELTA * notches
            _send_mouse_input(0, 0, delta, MOUSEEVENTF_HWHEEL)
        else:
            delta = WHEEL_DELTA * notches if positive_dir else -WHEEL_DELTA * notches
            _send_mouse_input(0, 0, delta, MOUSEEVENTF_WHEEL)
        if prev is not None:
            time.sleep(0.008)
            pdx, pdy = _to_virtual_abs(prev[0], prev[1])
            _send_mouse_input(
                pdx, pdy, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK
            )

    def _do_drag(
        self,
        sx: int,
        sy: int,
        ex: int,
        ey: int,
        duration_ms: int,
        return_cursor: bool,
    ) -> None:
        if not IS_WINDOWS:
            return
        prev = _get_cursor_pos() if return_cursor else None
        sdx, sdy = _to_virtual_abs(sx, sy)
        _send_mouse_input(sdx, sdy, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK)
        time.sleep(0.01)
        _send_mouse_input(0, 0, 0, MOUSEEVENTF_LEFTDOWN)
        steps = max(5, min(20, round(duration_ms / 18.0)))
        step_sleep = max(0.008, (duration_ms / 1000.0) / steps)
        for i in range(1, steps + 1):
            t = i / steps
            ix = round(sx + (ex - sx) * t)
            iy = round(sy + (ey - sy) * t)
            idx, idy = _to_virtual_abs(ix, iy)
            _send_mouse_input(
                idx, idy, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK
            )
            time.sleep(step_sleep)
        time.sleep(0.012)
        _send_mouse_input(0, 0, 0, MOUSEEVENTF_LEFTUP)
        if prev is not None:
            time.sleep(0.01)
            pdx, pdy = _to_virtual_abs(prev[0], prev[1])
            _send_mouse_input(
                pdx, pdy, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK
            )

    def send_adb_tap(
        self,
        serial: str,
        width: int,
        height: int,
        nx: float,
        ny: float,
        gesture: str = "tap",
    ) -> None:
        if not is_valid_adb_serial(serial):
            return
        w = max(1, min(8192, int(width)))
        h = max(1, min(8192, int(height)))
        px = max(0, min(w - 1, round((max(0.0, min(1000.0, nx)) / 1000.0) * w)))
        py = max(0, min(h - 1, round((max(0.0, min(1000.0, ny)) / 1000.0) * h)))
        self._enqueue(lambda: adb_tap(serial, px, py, gesture))

    def send_adb_scroll(
        self,
        serial: str,
        width: int,
        height: int,
        anchor_nx: float,
        scroll_up: bool,
        *,
        anchor_ny: float = 500.0,
        axis: str = "vertical",
        distance_pct: int = 55,
        duration_ms: int = 240,
        invert: bool = False,
        zone_bounds: Optional[Tuple[int, int, int, int]] = None,
    ) -> Tuple[float, float, float, float]:
        positive_dir = (not scroll_up) if invert else scroll_up
        is_horiz = axis == "horizontal"
        dist_frac = max(0.20, min(0.90, float(distance_pct) / 100.0))
        clamped_dur = max(80, min(1200, int(duration_ms)))
        if zone_bounds is not None:
            zymin, zxmin, zymax, zxmax = zone_bounds
            cx = (zxmin + zxmax) / 2.0
            cy = (zymin + zymax) / 2.0
            half_n = max(24.0, (zxmax - zxmin if is_horiz else zymax - zymin) * dist_frac / 2.0)
        else:
            cx = max(100.0, min(900.0, anchor_nx))
            cy = max(180.0, min(820.0, anchor_ny))
            half_n = max(60.0, 260.0 * dist_frac)
        if is_horiz:
            sx_n = max(10.0, cx - half_n) if positive_dir else min(990.0, cx + half_n)
            ex_n = min(990.0, cx + half_n) if positive_dir else max(10.0, cx - half_n)
            sy_n = cy
            ey_n = cy
        else:
            sx_n = cx
            ex_n = cx
            sy_n = max(10.0, cy - half_n) if positive_dir else min(990.0, cy + half_n)
            ey_n = min(990.0, cy + half_n) if positive_dir else max(10.0, cy - half_n)
        if is_valid_adb_serial(serial):
            w = max(1, min(8192, int(width)))
            h = max(1, min(8192, int(height)))
            sx = max(0, min(w - 1, round((sx_n / 1000.0) * w)))
            sy = max(0, min(h - 1, round((sy_n / 1000.0) * h)))
            ex = max(0, min(w - 1, round((ex_n / 1000.0) * w)))
            ey = max(0, min(h - 1, round((ey_n / 1000.0) * h)))
            self._enqueue(lambda: adb_swipe(serial, sx, sy, ex, ey, clamped_dur))
        return sx_n, sy_n, ex_n, ey_n


def list_adb_devices() -> Tuple[List[str], Optional[str]]:
    """Return (connected_serials, optional_thai_error). Strictly shell=False."""
    try:
        proc = subprocess.run(
            ["adb", "devices"],
            capture_output=True,
            text=True,
            timeout=4,
            check=False,
            creationflags=CREATE_NO_WINDOW,
        )
    except FileNotFoundError:
        return [], "ไม่พบคำสั่ง adb ในเครื่อง (ติดตั้ง Android Platform Tools หากต้องการใช้โหมด ADB ตรง)"
    except Exception:
        return [], "ไม่สามารถตรวจสอบอุปกรณ์ ADB ได้"

    devices: List[str] = []
    for line in proc.stdout.splitlines()[1:]:
        parts = line.strip().split()
        if len(parts) >= 2 and parts[1] == "device" and is_valid_adb_serial(parts[0]):
            devices.append(parts[0])
    return devices, None


def get_adb_screen_size(serial: str) -> Optional[Tuple[int, int]]:
    if not is_valid_adb_serial(serial):
        return None
    try:
        proc = subprocess.run(
            ["adb", "-s", serial, "shell", "wm", "size"],
            capture_output=True,
            text=True,
            timeout=3,
            check=False,
            creationflags=CREATE_NO_WINDOW,
        )
    except Exception:
        return None
    out = proc.stdout or ""
    match = WM_SIZE_OVERRIDE_RE.search(out) or WM_SIZE_PHYSICAL_RE.search(out)
    if not match:
        return None
    return max(1, int(match.group(1))), max(1, int(match.group(2)))


def adb_tap(serial: str, px: int, py: int, gesture: str = "tap") -> None:
    if not is_valid_adb_serial(serial):
        return
    sx = str(max(0, min(8192, int(px))))
    sy = str(max(0, min(8192, int(py))))
    try:
        if gesture == "hold":
            subprocess.run(
                ["adb", "-s", serial, "shell", "input", "swipe", sx, sy, sx, sy, "450"],
                capture_output=True,
                timeout=4,
                check=False,
                creationflags=CREATE_NO_WINDOW,
            )
        elif gesture == "double_tap":
            subprocess.run(
                ["adb", "-s", serial, "shell", "input", "tap", sx, sy],
                capture_output=True,
                timeout=3,
                check=False,
                creationflags=CREATE_NO_WINDOW,
            )
            time.sleep(0.11)
            subprocess.run(
                ["adb", "-s", serial, "shell", "input", "tap", sx, sy],
                capture_output=True,
                timeout=3,
                check=False,
                creationflags=CREATE_NO_WINDOW,
            )
        else:
            subprocess.run(
                ["adb", "-s", serial, "shell", "input", "tap", sx, sy],
                capture_output=True,
                timeout=3,
                check=False,
                creationflags=CREATE_NO_WINDOW,
            )
    except Exception:
        pass


def adb_swipe(serial: str, sx: int, sy: int, ex: int, ey: int, duration_ms: int = 240) -> None:
    if not is_valid_adb_serial(serial):
        return
    dur = str(max(50, min(2000, int(duration_ms))))
    try:
        subprocess.run(
            [
                "adb",
                "-s",
                serial,
                "shell",
                "input",
                "swipe",
                str(max(0, min(8192, int(sx)))),
                str(max(0, min(8192, int(sy)))),
                str(max(0, min(8192, int(ex)))),
                str(max(0, min(8192, int(ey)))),
                dur,
            ],
            capture_output=True,
            timeout=4,
            check=False,
            creationflags=CREATE_NO_WINDOW,
        )
    except Exception:
        pass


def adb_screencap_png(serial: str) -> Optional[bytes]:
    if not is_valid_adb_serial(serial):
        return None
    try:
        proc = subprocess.run(
            ["adb", "-s", serial, "exec-out", "screencap", "-p"],
            capture_output=True,
            timeout=5,
            check=False,
            creationflags=CREATE_NO_WINDOW,
        )
    except Exception:
        return None
    if proc.returncode == 0 and proc.stdout and proc.stdout.startswith(b"\x89PNG"):
        return proc.stdout
    return None
