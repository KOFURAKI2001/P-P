from __future__ import annotations

import math
import time
from dataclasses import dataclass
from typing import List, Optional, Tuple

from PySide6.QtCore import QPoint, QPointF, QRectF, Qt, QTimer
from PySide6.QtGui import QColor, QFont, QFontMetricsF, QGuiApplication, QPainter, QPen, QPolygonF
from PySide6.QtWidgets import QWidget

from models import GameScene, VirtualButton, get_button_shortcuts
from spatial_nav import (
    face_button_colors,
    format_glyph,
    get_button_nav_group,
    scene_has_two_groups,
)
from win32_bridge import (
    IS_WINDOWS,
    PhysicalRect,
    apply_overlay_exstyle,
    compute_logical_geometry,
    ensure_overlay_topmost,
    exclude_from_capture,
    get_client_rect,
    get_monitor_rect_for_point,
    get_window_dpi_scale,
    move_overlay_physical,
    overlay_needs_resync,
)

ANIM_DURATION_S = 0.13
RIPPLE_DURATION_S = 0.32
SCROLL_TRAIL_DURATION_S = 0.28
SCAN_CYCLE_S = 1.35
BANNER_DURATION_S = 2.2
TOPMOST_REASSERT_S = 1.0


@dataclass
class _Ripple:
    nx: float
    ny: float
    start_ts: float


@dataclass
class _ScrollTrail:
    sx_n: float
    sy_n: float
    ex_n: float
    ey_n: float
    start_ts: float


class OverlayWindow(QWidget):
    """
    Transparent, always-on-top, click-through overlay anchored over a target
    Windows game window client area. Uses Win32 SetWindowPos for exact
    physical-pixel alignment across mixed-DPI monitors.
    """

    def __init__(self) -> None:
        super().__init__(None)
        self.setWindowFlags(
            Qt.WindowType.FramelessWindowHint
            | Qt.WindowType.WindowStaysOnTopHint
            | Qt.WindowType.Tool
            | Qt.WindowType.WindowDoesNotAcceptFocus
            | Qt.WindowType.WindowTransparentForInput
        )
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)
        self.setAttribute(Qt.WidgetAttribute.WA_ShowWithoutActivating, True)
        self.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents, True)
        self.setStyleSheet("background: transparent;")
        self.setFocusPolicy(Qt.FocusPolicy.NoFocus)

        self._active = False
        self._mode = "navigate"  # "navigate" | "cursor"
        self._scene: Optional[GameScene] = None
        self._focused_id: Optional[str] = None
        self._active_nav_group: int = 1
        self._glyph_style = "xbox"
        self._show_all_frames = True
        self._show_scroll_zones = True
        self._cursor_nx = 500.0
        self._cursor_ny = 500.0
        self._is_scanning = False

        self._banner_text = ""
        self._banner_is_error = False
        self._banner_ts = 0.0

        self._last_focused_id: Optional[str] = None
        self._anim_from: Tuple[float, float, float, float] = (0.0, 0.0, 0.0, 0.0)
        self._anim_to: Tuple[float, float, float, float] = (0.0, 0.0, 0.0, 0.0)
        self._anim_start = 0.0
        self._has_anim = False

        self._ripples: List[_Ripple] = []
        self._scroll_trails: List[_ScrollTrail] = []
        self._last_rect: Optional[PhysicalRect] = None
        self._last_dpr: float = 0.0
        self._last_topmost_ts: float = 0.0
        self._screen_signal_connected = False
        self._resync_queued = False

        self._badge_font = QFont("Segoe UI", 9, QFont.Weight.Bold)
        self._prompt_font = QFont("Segoe UI", 10, QFont.Weight.DemiBold)
        self._banner_font = QFont("Segoe UI", 10, QFont.Weight.DemiBold)
        self._zone_font = QFont("Segoe UI", 8, QFont.Weight.DemiBold)

        self._anim_timer = QTimer(self)
        self._anim_timer.setInterval(16)
        self._anim_timer.timeout.connect(self._on_anim_tick)

    def _connect_screen_signal(self) -> None:
        if self._screen_signal_connected:
            return
        wh = self.windowHandle()
        if wh is not None:
            wh.screenChanged.connect(self._on_screen_changed)
            self._screen_signal_connected = True

    def _on_screen_changed(self, _screen) -> None:
        target = self._last_rect
        self._last_dpr = 0.0
        if target is not None and self.isVisible():
            self.sync_geometry(target)

    def _force_resync(self) -> None:
        self._resync_queued = False
        if self._last_rect is not None and self.isVisible():
            target = self._last_rect
            self._last_rect = None
            self.sync_geometry(target)

    def _pick_screen_for_rect(
        self, rect: PhysicalRect, mon_phys: Optional[PhysicalRect]
    ):
        screens = QGuiApplication.screens()
        if not screens:
            return None
        if len(screens) == 1:
            return screens[0]
        cx = rect.left + rect.width // 2
        cy = rect.top + rect.height // 2
        if mon_phys is not None:
            best = None
            best_err = None
            for sc in screens:
                g = sc.geometry()
                dpr = max(0.5, float(sc.devicePixelRatio()))
                est_w = round(g.width() * dpr)
                est_h = round(g.height() * dpr)
                err = abs(est_w - mon_phys.width) + abs(est_h - mon_phys.height)
                if best_err is None or err < best_err:
                    best = sc
                    best_err = err
            if best is not None and best_err is not None and best_err <= 8:
                # Prefer the screen whose logical origin best aligns when resolutions tie
                ties = []
                for sc in screens:
                    g = sc.geometry()
                    dpr = max(0.5, float(sc.devicePixelRatio()))
                    est_w = round(g.width() * dpr)
                    est_h = round(g.height() * dpr)
                    if abs(est_w - mon_phys.width) + abs(est_h - mon_phys.height) <= 8:
                        ties.append(sc)
                if len(ties) == 1:
                    return ties[0]
                return min(
                    ties,
                    key=lambda sc: abs(sc.geometry().x() - mon_phys.left)
                    + abs(sc.geometry().y() - mon_phys.top),
                )
        hit = QGuiApplication.screenAt(QPoint(cx, cy))
        if hit is not None:
            return hit
        return QGuiApplication.primaryScreen() or screens[0]

    def showEvent(self, event) -> None:
        super().showEvent(event)
        self._connect_screen_signal()
        hwnd = int(self.winId())
        apply_overlay_exstyle(hwnd)
        exclude_from_capture(hwnd)

    def resizeEvent(self, event) -> None:
        super().resizeEvent(event)
        self.update()

    def sync_geometry(self, rect: Optional[PhysicalRect]) -> None:
        if rect is None:
            if self.isVisible():
                self.hide()
            self._last_rect = None
            self._last_dpr = 0.0
            return

        now = time.monotonic()
        was_visible = self.isVisible()
        cx = rect.left + rect.width // 2
        cy = rect.top + rect.height // 2
        mon_phys = get_monitor_rect_for_point(cx, cy) if IS_WINDOWS else None
        screen = self._pick_screen_for_rect(rect, mon_phys)
        if screen is not None:
            sg = screen.geometry()
            screen_logical = (sg.x(), sg.y(), sg.width(), sg.height())
            screen_dpr = max(0.5, float(screen.devicePixelRatio()))
        else:
            screen_logical = (0, 0, rect.width, rect.height)
            screen_dpr = (
                get_window_dpi_scale(int(self.winId())) if (IS_WINDOWS and was_visible) else 1.0
            )

        current_dpr = max(0.5, float(self.devicePixelRatioF())) if was_visible else screen_dpr
        eff_dpr = screen_dpr if screen is not None else current_dpr
        hwnd = int(self.winId()) if was_visible else 0
        actual_phys = get_client_rect(hwnd) if (IS_WINDOWS and was_visible and hwnd > 0) else None

        needs_resync = (not was_visible) or overlay_needs_resync(
            target=rect,
            last_target=self._last_rect,
            actual_phys=actual_phys,
            widget_w=self.width(),
            widget_h=self.height(),
            dpr=eff_dpr,
            last_dpr=self._last_dpr,
        )

        if not needs_resync:
            if IS_WINDOWS and hwnd > 0 and (now - self._last_topmost_ts) >= TOPMOST_REASSERT_S:
                ensure_overlay_topmost(hwnd)
                self._last_topmost_ts = now
            return

        lx, ly, lw, lh = compute_logical_geometry(rect, mon_phys, screen_logical, eff_dpr)

        # 1. Sync Qt's logical screen, geometry, and backing store BEFORE showing or Win32 lock
        # so QWidget::width()/height() never stays stuck at the default 640x480 size.
        wh = self.windowHandle()
        if wh is not None and screen is not None and wh.screen() is not screen:
            wh.setScreen(screen)
        self.setGeometry(lx, ly, lw, lh)
        self.resize(lw, lh)
        if wh is not None:
            wh.setGeometry(lx, ly, lw, lh)

        # 2. Show window at full target dimensions and apply Win32 overlay flags
        if not was_visible:
            self.show()
            self._connect_screen_signal()
        hwnd = int(self.winId())
        if not was_visible:
            apply_overlay_exstyle(hwnd)
            exclude_from_capture(hwnd)

        # 3. Pin exact physical pixels and topmost flag on Windows (zero mixed-DPI drift)
        if IS_WINDOWS and hwnd > 0:
            move_overlay_physical(hwnd, rect)
            self._last_topmost_ts = now
            # Post-verify Qt logical size didn't lag behind Win32 SetWindowPos
            post_dpr = max(0.5, float(self.devicePixelRatioF()))
            exp_lw = max(1, round(rect.width / post_dpr))
            exp_lh = max(1, round(rect.height / post_dpr))
            if abs(self.width() - exp_lw) > 2 or abs(self.height() - exp_lh) > 2:
                self.resize(exp_lw, exp_lh)
                wh = self.windowHandle()
                if wh is not None:
                    wh.resize(exp_lw, exp_lh)
            eff_dpr = post_dpr

        self._last_rect = rect
        self._last_dpr = eff_dpr
        self.update()

    def set_state(
        self,
        *,
        active: bool,
        mode: str,
        scene: Optional[GameScene],
        focused: Optional[VirtualButton],
        glyph_style: str,
        show_all_frames: bool,
        cursor_nx: float,
        cursor_ny: float,
        is_scanning: bool,
        show_scroll_zones: bool = True,
        active_nav_group: int = 1,
    ) -> None:
        now = time.monotonic()
        self._active = active
        self._mode = mode
        self._scene = scene
        self._focused_id = focused.id if focused else None
        self._active_nav_group = 2 if active_nav_group == 2 else 1
        self._glyph_style = glyph_style
        self._show_all_frames = show_all_frames
        self._show_scroll_zones = show_scroll_zones
        self._cursor_nx = cursor_nx
        self._cursor_ny = cursor_ny
        self._is_scanning = is_scanning

        if focused is None:
            self._last_focused_id = None
            self._has_anim = False
        elif focused.id != self._last_focused_id or not self._has_anim:
            target = (
                float(focused.box.xmin),
                float(focused.box.ymin),
                float(focused.box.xmax),
                float(focused.box.ymax),
            )
            if self._has_anim:
                self._anim_from = self._current_anim_rect(now)[0]
                self._anim_to = target
                self._anim_start = now
            else:
                self._anim_from = target
                self._anim_to = target
                self._anim_start = now - ANIM_DURATION_S
                self._has_anim = True
            self._last_focused_id = focused.id

        self._ensure_anim_running()
        self.update()

    def trigger_ripple(self, nx: float, ny: float) -> None:
        self._ripples.append(
            _Ripple(max(0.0, min(1000.0, nx)), max(0.0, min(1000.0, ny)), time.monotonic())
        )
        self._ensure_anim_running()
        self.update()

    def trigger_scroll_trail(self, sx_n: float, sy_n: float, ex_n: float, ey_n: float) -> None:
        self._scroll_trails.append(
            _ScrollTrail(
                max(0.0, min(1000.0, sx_n)),
                max(0.0, min(1000.0, sy_n)),
                max(0.0, min(1000.0, ex_n)),
                max(0.0, min(1000.0, ey_n)),
                time.monotonic(),
            )
        )
        self._ensure_anim_running()
        self.update()

    def show_banner(self, text: str, is_error: bool = False) -> None:
        self._banner_text = text
        self._banner_is_error = is_error
        self._banner_ts = time.monotonic()
        self._ensure_anim_running()
        self.update()

    def _ensure_anim_running(self) -> None:
        if not self._anim_timer.isActive():
            self._anim_timer.start()

    def _on_anim_tick(self) -> None:
        self.update()

    def _current_anim_rect(self, now: float) -> Tuple[Tuple[float, float, float, float], bool]:
        elapsed = now - self._anim_start
        if elapsed >= ANIM_DURATION_S:
            return self._anim_to, False
        t = max(0.0, min(1.0, elapsed / ANIM_DURATION_S))
        inv = 1.0 - t
        eased = 1.0 - inv * inv * inv
        fl, ft, fr, fb = self._anim_from
        tl, tt, tr, tb = self._anim_to
        return (
            fl + (tl - fl) * eased,
            ft + (tt - ft) * eased,
            fr + (tr - fr) * eased,
            fb + (tb - fb) * eased,
        ), True

    def paintEvent(self, event) -> None:
        w = float(self.width())
        h = float(self.height())
        if w <= 1.0 or h <= 1.0:
            return

        # Guard against transient mid-transition frames where Qt still holds a stale size
        # (such as 640x480) inside a fullscreen target rect.
        if IS_WINDOWS and self._last_rect is not None:
            dpr = max(0.5, float(self.devicePixelRatioF()))
            exp_lw = self._last_rect.width / dpr
            exp_lh = self._last_rect.height / dpr
            if abs(w - exp_lw) > 6.0 or abs(h - exp_lh) > 6.0:
                if not self._resync_queued:
                    self._resync_queued = True
                    QTimer.singleShot(0, self._force_resync)
                return

        now = time.monotonic()
        needs_anim = False

        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing, True)

        if self._active and self._scene is not None:
            if self._mode == "navigate":
                if self._show_scroll_zones and self._scene.scroll_zones:
                    p.setFont(self._zone_font)
                    zfm = QFontMetricsF(self._zone_font)
                    dash_pen = QPen(QColor(56, 189, 248, 125), 1.5, Qt.PenStyle.DashLine)
                    for z in self._scene.scroll_zones:
                        zr = QRectF(
                            (z.box.xmin / 1000.0) * w,
                            (z.box.ymin / 1000.0) * h,
                            max(6.0, (z.box.width / 1000.0) * w),
                            max(6.0, (z.box.height / 1000.0) * h),
                        )
                        p.setBrush(QColor(56, 189, 248, 14))
                        p.setPen(dash_pen)
                        p.drawRoundedRect(zr, 6.0, 6.0)
                        arrow = "↔" if z.axis == "horizontal" else "↕"
                        ztxt = f"{arrow} {z.label}"
                        tw = zfm.horizontalAdvance(ztxt)
                        if zr.width() > 36.0 and zr.height() > 20.0:
                            tr = QRectF(zr.left() + 6.0, zr.top() + 3.0, min(zr.width() - 12.0, tw + 4.0), 16.0)
                            p.setPen(QColor(125, 211, 252, 185))
                            p.drawText(
                                tr,
                                Qt.AlignmentFlag.AlignVCenter | Qt.AlignmentFlag.AlignLeft,
                                zfm.elidedText(ztxt, Qt.TextElideMode.ElideRight, tr.width()),
                            )

                has_two_groups = scene_has_two_groups(self._scene.buttons)
                focused_btn: Optional[VirtualButton] = None
                for btn in self._scene.buttons:
                    is_focused = (not btn.shortcut_only) and (btn.id == self._focused_id)
                    is_inactive_group = (
                        has_two_groups
                        and (not btn.shortcut_only)
                        and get_button_nav_group(btn) != self._active_nav_group
                    )
                    if is_focused:
                        focused_btn = btn
                    rect = QRectF(
                        (btn.box.xmin / 1000.0) * w,
                        (btn.box.ymin / 1000.0) * h,
                        (btn.box.width / 1000.0) * w,
                        (btn.box.height / 1000.0) * h,
                    )
                    if btn.shortcut_only:
                        p.setBrush(QColor(148, 163, 184, 14))
                        p.setPen(QPen(QColor(203, 213, 225, 110), 1.2, Qt.PenStyle.DashLine))
                        p.drawRoundedRect(rect, 4.0, 4.0)
                    elif not is_focused and self._show_all_frames:
                        if is_inactive_group:
                            p.setBrush(QColor(11, 14, 20, 14))
                            p.setPen(QPen(QColor(241, 244, 249, 48), 1.0))
                        else:
                            p.setBrush(QColor(11, 14, 20, 28))
                            p.setPen(QPen(QColor(241, 244, 249, 105), 1.0))
                        p.drawRoundedRect(rect, 4.0, 4.0)
                    all_scs = get_button_shortcuts(btn)
                    if all_scs:
                        draw_scs = all_scs[1:] if is_focused else all_scs
                        if draw_scs:
                            p.setFont(self._badge_font)
                            bfm = QFontMetricsF(self._badge_font)
                            right_edge = rect.right() - 2.0
                            for sc_key in reversed(draw_scs):
                                glyph = format_glyph(sc_key, self._glyph_style)
                                cap_w = max(20.0, bfm.horizontalAdvance(glyph) + 10.0)
                                self._draw_keycap(
                                    p, right_edge - cap_w / 2.0, rect.top() - 2.0, glyph, sc_key, w, h
                                )
                                right_edge -= cap_w + 3.0

                if has_two_groups:
                    g_text = f"วง {self._active_nav_group}"
                    g_color = QColor("#38BDF8") if self._active_nav_group == 2 else QColor("#F5A524")
                    p.setFont(self._badge_font)
                    gfm = QFontMetricsF(self._badge_font)
                    gw = max(40.0, gfm.horizontalAdvance(g_text) + 18.0)
                    gr = QRectF(10.0, 10.0, gw, 22.0)
                    p.setBrush(QColor(11, 14, 20, 225))
                    p.setPen(QPen(g_color, 1.2))
                    p.drawRoundedRect(gr, 4.0, 4.0)
                    p.setPen(g_color)
                    p.drawText(gr, Qt.AlignmentFlag.AlignCenter, g_text)

                if focused_btn is not None and self._has_anim:
                    (al, at, ar, ab), animating = self._current_anim_rect(now)
                    if animating:
                        needs_anim = True
                    pad = 3.0
                    left = (al / 1000.0) * w - pad
                    top = (at / 1000.0) * h - pad
                    right = (ar / 1000.0) * w + pad
                    bottom = (ab / 1000.0) * h + pad

                    p.setBrush(QColor(245, 165, 36, 32))
                    p.setPen(QPen(QColor(245, 165, 36, 140), 1.0))
                    p.drawRect(QRectF(left, top, max(2.0, right - left), max(2.0, bottom - top)))
                    self._draw_brackets(p, left, top, right, bottom)

                    g_key = focused_btn.shortcut if focused_btn.shortcut != "NONE" else "A"
                    glyph = format_glyph(g_key, self._glyph_style)
                    self._draw_prompt(p, left, top, bottom, glyph, g_key, focused_btn.label, w, h)
            else:
                self._draw_cursor(p, w, h)

        if self._is_scanning:
            progress = (now % SCAN_CYCLE_S) / SCAN_CYCLE_S
            sy = progress * h
            p.setPen(Qt.PenStyle.NoPen)
            p.setBrush(QColor(245, 165, 36, 42))
            p.drawRect(QRectF(0.0, max(0.0, sy - 34.0), w, 34.0))
            p.setBrush(QColor(245, 165, 36, 220))
            p.drawRect(QRectF(0.0, sy - 1.5, w, 3.0))
            needs_anim = True

        if self._scroll_trails:
            alive_trails: List[_ScrollTrail] = []
            for tr in self._scroll_trails:
                age = now - tr.start_ts
                if age >= SCROLL_TRAIL_DURATION_S:
                    continue
                alive_trails.append(tr)
                t = max(0.0, min(1.0, age / SCROLL_TRAIL_DURATION_S))
                alpha = int((1.0 - t) * 235)
                x1 = (tr.sx_n / 1000.0) * w
                y1 = (tr.sy_n / 1000.0) * h
                x2 = (tr.ex_n / 1000.0) * w
                y2 = (tr.ey_n / 1000.0) * h
                prog = min(1.0, t * 2.2)
                cx = x1 + (x2 - x1) * prog
                cy = y1 + (y2 - y1) * prog
                pen = QPen(QColor(56, 189, 248, alpha), 3.0)
                pen.setCapStyle(Qt.PenCapStyle.RoundCap)
                p.setPen(pen)
                p.drawLine(QPointF(x1, y1), QPointF(cx, cy))
                # Arrowhead at leading tip
                dx = cx - x1
                dy = cy - y1
                length = math.hypot(dx, dy)
                if length >= 8.0:
                    ux, uy = dx / length, dy / length
                    ah = 9.0
                    aw = 5.5
                    tip = QPointF(cx, cy)
                    left_pt = QPointF(cx - ux * ah - uy * aw, cy - uy * ah + ux * aw)
                    right_pt = QPointF(cx - ux * ah + uy * aw, cy - uy * ah - ux * aw)
                    p.setPen(Qt.PenStyle.NoPen)
                    p.setBrush(QColor(125, 211, 252, alpha))
                    p.drawPolygon(QPolygonF([tip, left_pt, right_pt]))
                needs_anim = True
            self._scroll_trails = alive_trails

        if self._ripples:
            alive: List[_Ripple] = []
            for r in self._ripples:
                age = now - r.start_ts
                if age >= RIPPLE_DURATION_S:
                    continue
                alive.append(r)
                t = max(0.0, min(1.0, age / RIPPLE_DURATION_S))
                cx = (r.nx / 1000.0) * w
                cy = (r.ny / 1000.0) * h
                rad = 8.0 + t * 28.0
                alpha = int((1.0 - t) * 235)
                p.setBrush(Qt.BrushStyle.NoBrush)
                p.setPen(QPen(QColor(34, 197, 94, alpha), 2.5))
                p.drawEllipse(QRectF(cx - rad, cy - rad, rad * 2.0, rad * 2.0))
                p.setPen(Qt.PenStyle.NoPen)
                p.setBrush(QColor(74, 222, 128, alpha))
                dr = 4.0 * (1.0 - t * 0.5)
                p.drawEllipse(QRectF(cx - dr, cy - dr, dr * 2.0, dr * 2.0))
                needs_anim = True
            self._ripples = alive

        if self._banner_text:
            age = now - self._banner_ts
            if age < BANNER_DURATION_S:
                fade = (BANNER_DURATION_S - age) / 0.3 if age > BANNER_DURATION_S - 0.3 else 1.0
                self._draw_banner(p, w, self._banner_text, self._banner_is_error, max(0.0, min(1.0, fade)))
                needs_anim = True
            else:
                self._banner_text = ""

        p.end()

        if not needs_anim and self._anim_timer.isActive():
            self._anim_timer.stop()

    def _draw_brackets(self, p: QPainter, l: float, t: float, r: float, b: float) -> None:
        arm = min(18.0, max(7.0, min(r - l, b - t) * 0.34))
        for color, width in ((QColor(0, 0, 0, 155), 5.5), (QColor("#F5A524"), 3.0)):
            pen = QPen(color, width)
            pen.setCapStyle(Qt.PenCapStyle.SquareCap)
            p.setPen(pen)
            p.drawLine(int(l), int(t + arm), int(l), int(t))
            p.drawLine(int(l), int(t), int(l + arm), int(t))
            p.drawLine(int(r - arm), int(t), int(r), int(t))
            p.drawLine(int(r), int(t), int(r), int(t + arm))
            p.drawLine(int(l), int(b - arm), int(l), int(b))
            p.drawLine(int(l), int(b), int(l + arm), int(b))
            p.drawLine(int(r - arm), int(b), int(r), int(b))
            p.drawLine(int(r), int(b), int(r), int(b - arm))

    def _draw_keycap(
        self,
        p: QPainter,
        ax: float,
        ay: float,
        glyph: str,
        key: str,
        sw: float,
        sh: float,
    ) -> None:
        if not glyph:
            return
        p.setFont(self._badge_font)
        fm = QFontMetricsF(self._badge_font)
        cap_h = 20.0
        cap_w = max(cap_h, fm.horizontalAdvance(glyph) + 10.0)
        cx = max(cap_w / 2.0 + 4.0, min(sw - cap_w / 2.0 - 4.0, ax))
        cy = max(cap_h / 2.0 + 4.0, min(sh - cap_h / 2.0 - 4.0, ay))
        rect = QRectF(cx - cap_w / 2.0, cy - cap_h / 2.0, cap_w, cap_h)
        bg, fg = face_button_colors(key)
        p.setBrush(QColor(bg))
        p.setPen(QPen(QColor(255, 255, 255, 165), 1.0))
        p.drawRoundedRect(rect, 5.0, 5.0)
        p.setPen(QColor(fg))
        p.drawText(rect, Qt.AlignmentFlag.AlignCenter, glyph)

    def _draw_prompt(
        self,
        p: QPainter,
        box_left: float,
        box_top: float,
        box_bottom: float,
        glyph: str,
        key: str,
        label: str,
        sw: float,
        sh: float,
    ) -> None:
        text = f"{label[:21]}…" if len(label) > 22 else label
        bfm = QFontMetricsF(self._badge_font)
        pfm = QFontMetricsF(self._prompt_font)
        cap_h = 18.0
        cap_w = max(cap_h, bfm.horizontalAdvance(glyph) + 8.0)
        label_w = pfm.horizontalAdvance(text)
        pad_h = 7.0
        gap = 6.0
        bar_h = 27.0
        bar_w = pad_h * 2.0 + cap_w + gap + label_w
        margin = 8.0

        x = max(margin, min(max(margin, sw - bar_w - margin), box_left))
        if box_top - bar_h - 6.0 >= margin:
            y = box_top - bar_h - 6.0
        else:
            y = min(max(margin, sh - bar_h - margin), box_bottom + 6.0)

        bar = QRectF(x, y, bar_w, bar_h)
        p.setBrush(QColor(11, 14, 20, 232))
        p.setPen(QPen(QColor(245, 165, 36, 195), 1.0))
        p.drawRoundedRect(bar, 6.0, 6.0)

        cap_rect = QRectF(x + pad_h, y + (bar_h - cap_h) / 2.0, cap_w, cap_h)
        bg, fg = face_button_colors(key)
        p.setBrush(QColor(bg))
        p.setPen(Qt.PenStyle.NoPen)
        p.drawRoundedRect(cap_rect, 4.0, 4.0)
        p.setFont(self._badge_font)
        p.setPen(QColor(fg))
        p.drawText(cap_rect, Qt.AlignmentFlag.AlignCenter, glyph)

        text_rect = QRectF(cap_rect.right() + gap, y, label_w + 4.0, bar_h)
        p.setFont(self._prompt_font)
        p.setPen(QColor("#F1F4F9"))
        p.drawText(text_rect, Qt.AlignmentFlag.AlignVCenter | Qt.AlignmentFlag.AlignLeft, text)

    def _draw_cursor(self, p: QPainter, w: float, h: float) -> None:
        cx = (self._cursor_nx / 1000.0) * w
        cy = (self._cursor_ny / 1000.0) * h
        r = 16.0
        p.setBrush(Qt.BrushStyle.NoBrush)
        for color, width in ((QColor(0, 0, 0, 155), 5.0), (QColor("#F5A524"), 2.5)):
            p.setPen(QPen(color, width))
            p.drawEllipse(QRectF(cx - r, cy - r, r * 2.0, r * 2.0))
        p.setPen(QPen(QColor("#F5A524"), 2.5))
        p.drawLine(int(cx - r - 6), int(cy), int(cx - r + 4), int(cy))
        p.drawLine(int(cx + r - 4), int(cy), int(cx + r + 6), int(cy))
        p.drawLine(int(cx), int(cy - r - 6), int(cx), int(cy - r + 4))
        p.drawLine(int(cx), int(cy + r - 4), int(cx), int(cy + r + 6))
        p.setPen(Qt.PenStyle.NoPen)
        p.setBrush(QColor("#F5A524"))
        p.drawEllipse(QRectF(cx - 3.0, cy - 3.0, 6.0, 6.0))
        self._draw_keycap(p, cx + r + 10.0, cy - r - 4.0, format_glyph("A", self._glyph_style), "A", w, h)

    def _draw_banner(self, p: QPainter, w: float, text: str, is_error: bool, fade: float) -> None:
        p.setFont(self._banner_font)
        fm = QFontMetricsF(self._banner_font)
        bar_w = min(w - 24.0, fm.horizontalAdvance(text) + 28.0)
        bar_h = 34.0
        x = (w - bar_w) / 2.0
        y = 18.0
        alpha = int(fade * 240)
        bg = QColor(54, 18, 22, alpha) if is_error else QColor(18, 22, 31, alpha)
        border = QColor(220, 38, 38, alpha) if is_error else QColor(245, 165, 36, alpha)
        rect = QRectF(x, y, bar_w, bar_h)
        p.setBrush(bg)
        p.setPen(QPen(border, 1.0))
        p.drawRoundedRect(rect, 8.0, 8.0)
        p.setPen(QColor(241, 244, 249, int(fade * 255)))
        p.drawText(rect, Qt.AlignmentFlag.AlignCenter, text)
