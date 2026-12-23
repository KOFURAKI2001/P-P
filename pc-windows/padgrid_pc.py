from __future__ import annotations

import os
import sys
import traceback
from pathlib import Path

# Ensure sibling modules resolve even if PYTHONSAFEPATH=1 is set on Windows.
if not getattr(sys, "frozen", False):
    _script_dir = str(Path(__file__).resolve().parent)
    if _script_dir not in sys.path:
        sys.path.insert(0, _script_dir)

# Must be set before importing pygame/SDL2 so controllers keep reporting while unfocused.
os.environ.setdefault("SDL_JOYSTICK_ALLOW_BACKGROUND_EVENTS", "1")
os.environ.setdefault("PYGAME_HIDE_SUPPORT_PROMPT", "1")

if sys.platform == "win32":
    import ctypes

    try:
        # Per-Monitor V2 DPI awareness using a private WinDLL handle to avoid argtypes collisions.
        _u32 = ctypes.WinDLL("user32", use_last_error=True)
        _u32.SetProcessDpiAwarenessContext.argtypes = [ctypes.c_void_p]
        _u32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
    except Exception:
        pass


def _write_crash_log(details: str) -> str:
    candidates = []
    if sys.platform == "win32":
        appdata = os.environ.get("APPDATA")
        if appdata:
            candidates.append(Path(appdata) / "PadGrid" / "crash.log")
    else:
        xdg = os.environ.get("XDG_CONFIG_HOME", str(Path.home() / ".config"))
        candidates.append(Path(xdg) / "PadGrid" / "crash.log")
    candidates.append(Path(__file__).resolve().parent / "crash.log")
    for path in candidates:
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(details, encoding="utf-8")
            return str(path)
        except Exception:
            continue
    return ""


def _show_fatal_dialog(exc: BaseException, log_path: str) -> None:
    if sys.platform != "win32":
        return
    try:
        import ctypes

        summary = f"{type(exc).__name__}: {exc}".strip()
        if len(summary) > 360:
            summary = summary[:357] + "..."
        msg = f"ไม่สามารถเปิด FGOCON ได้\n\n{summary}"
        if isinstance(exc, ImportError) and "dll" in str(exc).lower():
            msg += "\n\nหากขาดไฟล์ DLL ให้ติดตั้ง Microsoft Visual C++ Redistributable (x64)"
        if log_path:
            msg += f"\n\nรายละเอียดข้อผิดพลาดถูกบันทึกไว้ที่:\n{log_path}"
        u32 = ctypes.WinDLL("user32", use_last_error=True)
        u32.MessageBoxW.argtypes = [
            ctypes.c_void_p,
            ctypes.c_wchar_p,
            ctypes.c_wchar_p,
            ctypes.c_uint,
        ]
        u32.MessageBoxW(None, msg, "FGOCON - Error", 0x10)
    except Exception:
        pass


def main() -> int:
    from PySide6.QtWidgets import QApplication

    from main_window import MainWindow
    from theme import APP_STYLESHEET, build_app_icon

    app = QApplication(sys.argv)
    app.setApplicationName("FGOCON")
    app.setOrganizationName("FGOCON")
    app.setQuitOnLastWindowClosed(True)
    app.setStyleSheet(APP_STYLESHEET)
    app.setWindowIcon(build_app_icon(active=True))

    window = MainWindow()
    window.show()
    return app.exec()


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except SystemExit:
        raise
    except KeyboardInterrupt:
        raise SystemExit(0)
    except BaseException as exc:
        tb = traceback.format_exc()
        try:
            sys.stderr.write(tb + "\n")
        except Exception:
            pass
        log_file = _write_crash_log(tb)
        _show_fatal_dialog(exc, log_file)
        raise SystemExit(1)
