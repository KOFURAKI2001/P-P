from __future__ import annotations

import json
import math
import re
import threading
import time
import uuid
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from PySide6.QtCore import QEvent, QRectF, Qt, QTimer, Signal
from PySide6.QtGui import QAction, QCloseEvent, QColor, QFont, QFontMetricsF, QImage, QPainter, QPen
from PySide6.QtWidgets import (
    QCheckBox,
    QComboBox,
    QFileDialog,
    QFrame,
    QGridLayout,
    QHBoxLayout,
    QInputDialog,
    QLabel,
    QLineEdit,
    QListWidget,
    QListWidgetItem,
    QMainWindow,
    QMenu,
    QPushButton,
    QScrollArea,
    QSlider,
    QStackedWidget,
    QSystemTrayIcon,
    QTreeWidget,
    QTreeWidgetItem,
    QVBoxLayout,
    QWidget,
)

from ai_scanner import ScanOutcome, scan_screen
from capture import (
    BackgroundMatchWorker,
    CapturedFrame,
    MatchTickResult,
    ScreenCapturer,
    encode_frame_jpeg_base64,
)
from gamepad import ALL_BUTTONS, GamepadManager, GamepadState
from models import (
    MAX_FOLDER_LEN,
    MAX_MATCH_REGIONS,
    MAX_PROFILE_BYTES,
    MAX_SCROLL_ZONES,
    AppPrefs,
    Box2D,
    GameProfile,
    GameScene,
    MatchCandidate,
    MatchRegion,
    ProfileStore,
    RegionPatch,
    SceneFingerprint,
    ScrollZone,
    NON_NONE_SHORTCUTS,
    VirtualButton,
    button_has_shortcut,
    clamp_box,
    get_button_shortcuts,
    normalize_server_url,
    parse_profile_json,
    profile_to_dict,
    set_button_shortcuts,
)
from scene_match import extract_patch_from_pil
from scene_transitions import get_scene_transition_links
from transition_dialog import TransitionDialog
from overlay import OverlayWindow
from spatial_nav import (
    HitCandidate,
    collect_hit_candidates,
    face_button_colors,
    find_next_button,
    format_glyph,
    get_button_nav_group,
    pick_default_button,
    pick_hit_candidate,
    pick_scroll_zone,
    scene_has_two_groups,
)
from theme import build_app_icon
from win32_bridge import (
    HOTKEY_SCAN_AI,
    HOTKEY_TOGGLE_MODE,
    HOTKEY_TOGGLE_OVERLAY,
    InputDispatcher,
    PhysicalRect,
    enum_windows,
    get_adb_screen_size,
    get_client_rect,
    is_valid_adb_serial,
    list_adb_devices,
    parse_hotkey_message,
    register_global_hotkeys,
    unregister_global_hotkeys,
)

EDGE_SCROLL_COOLDOWN_S = 0.34
TRIGGER_SCROLL_COOLDOWN_S = 0.28
BUMPER_SCROLL_COOLDOWN_S = 0.28
STICK_SCROLL_COOLDOWN_S = 0.22


def _make_hairline() -> QFrame:
    line = QFrame()
    line.setObjectName("Hairline")
    line.setFrameShape(QFrame.Shape.HLine)
    return line


def _set_segment_active(btn: QPushButton, active: bool) -> None:
    btn.setProperty("active", "true" if active else "false")
    btn.style().unpolish(btn)
    btn.style().polish(btn)


class ScenePreviewWidget(QWidget):
    """Live stage showing the active scene's buttons, ScrollZones, MatchRegions, and drag-to-edit controls."""

    button_selected = Signal(str)
    button_updated = Signal(str, object, bool)  # (btn_id, Box2D, commit)
    scroll_zone_created = Signal(object)  # Box2D
    scroll_zone_selected = Signal(str)
    scroll_zone_updated = Signal(str, object, bool)  # (zone_id, Box2D, commit)
    match_region_created = Signal(str, object)  # (mode, Box2D)
    match_region_selected = Signal(str)
    match_region_updated = Signal(str, object, bool)  # (region_id, Box2D, commit)
    selection_cycled = Signal(str, int, int)  # (label, index_1based, total)

    def __init__(self, parent: Optional[QWidget] = None) -> None:
        super().__init__(parent)
        self.setMinimumHeight(210)
        self.setMouseTracking(True)
        self._scene: Optional[GameScene] = None
        self._focused_id: Optional[str] = None
        self._active_nav_group: int = 1
        self._glyph_style = "xbox"
        self._thumbnail: Optional[QImage] = None
        self._thumb_raw: Optional[Tuple[bytes, int, int]] = None  # RGB888 bytes, w, h
        self._font = QFont("Segoe UI", 8, QFont.Weight.DemiBold)

        self._tool_mode = "view"  # "view" | "draw_scroll" | "draw_roi_include" | "draw_roi_ignore"
        self._selected_zone_id: Optional[str] = None
        self._selected_region_id: Optional[str] = None
        self._active_target_kind: Optional[str] = None  # "button" | "roi" | "scroll"
        self._show_scroll_zones = True
        self._show_match_regions = True

        self._drag_kind: Optional[str] = None  # "create" | "move" | "resize"
        self._drag_target: str = "scroll"  # "button" | "scroll" | "roi"
        self._drag_create_roi_mode: str = "include"
        self._drag_handle: Optional[str] = None  # "tl" | "tr" | "bl" | "br"
        self._drag_zone_id: Optional[str] = None
        self._drag_start_n: Tuple[float, float] = (0.0, 0.0)
        self._drag_cur_n: Tuple[float, float] = (0.0, 0.0)
        self._drag_orig_box: Optional[Box2D] = None
        self._drag_preview_box: Optional[Box2D] = None
        self._drag_moved = False

        self._last_click_pos_n: Optional[Tuple[float, float]] = None
        self._pending_cycle = False
        self._pending_candidates: List[HitCandidate] = []

    def set_scene(
        self,
        scene: Optional[GameScene],
        focused_id: Optional[str],
        glyph_style: str,
        active_nav_group: int = 1,
    ) -> None:
        self._scene = scene
        self._focused_id = focused_id
        self._active_nav_group = 2 if active_nav_group == 2 else 1
        self._glyph_style = glyph_style
        self.update()

    def set_scroll_ui(
        self,
        tool_mode: str,
        selected_zone_id: Optional[str],
        show_scroll_zones: bool,
        selected_region_id: Optional[str] = None,
        show_match_regions: bool = True,
    ) -> None:
        self._tool_mode = tool_mode
        self._selected_zone_id = selected_zone_id
        self._selected_region_id = selected_region_id
        self._show_scroll_zones = show_scroll_zones
        self._show_match_regions = show_match_regions
        self.setCursor(
            Qt.CursorShape.CrossCursor
            if tool_mode in ("draw_scroll", "draw_roi_include", "draw_roi_ignore")
            else Qt.CursorShape.ArrowCursor
        )
        self.update()

    def extract_patch_from_thumbnail(self, box: Box2D) -> Optional[RegionPatch]:
        if self._thumb_raw is None:
            return None
        rgb_bytes, w, h = self._thumb_raw
        if w <= 0 or h <= 0 or len(rgb_bytes) < w * h * 3:
            return None
        try:
            from PIL import Image

            img = Image.frombytes("RGB", (w, h), rgb_bytes)
            return extract_patch_from_pil(img, box)
        except Exception:
            return None

    def set_thumbnail_from_rgb(self, rgb_bytes: bytes, w: int, h: int) -> None:
        try:
            raw = bytes(rgb_bytes)
            qimg = QImage(raw, w, h, w * 3, QImage.Format.Format_RGB888).copy()
            self._thumbnail = qimg
            self._thumb_raw = (raw, w, h)
            self.update()
        except Exception:
            pass

    def set_thumbnail_from_pil(self, pil_img) -> None:
        try:
            rgb = pil_img.convert("RGB").copy()
            rgb.thumbnail((640, 360))
            w, h = rgb.size
            data = rgb.tobytes("raw", "RGB")
            qimg = QImage(data, w, h, w * 3, QImage.Format.Format_RGB888).copy()
            self._thumbnail = qimg
            self._thumb_raw = (data, w, h)
            self.update()
        except Exception:
            pass

    def clear_thumbnail(self) -> None:
        self._thumbnail = None
        self._thumb_raw = None
        self.update()

    def _stage_rect(self) -> Optional[QRectF]:
        scene = self._scene
        if scene is None:
            return None
        w = float(self.width())
        h = float(self.height())
        is_portrait = scene.orientation == "portrait"
        aspect = (9.0 / 16.0) if is_portrait else (16.0 / 9.0)
        pad = 12.0
        avail_w = max(40.0, w - pad * 2.0)
        avail_h = max(40.0, h - pad * 2.0)
        if avail_w / avail_h > aspect:
            stage_h = avail_h
            stage_w = stage_h * aspect
        else:
            stage_w = avail_w
            stage_h = stage_w / aspect
        return QRectF((w - stage_w) / 2.0, (h - stage_h) / 2.0, stage_w, stage_h)

    def _to_norm(self, px: float, py: float, stage: QRectF) -> Tuple[float, float]:
        nx = max(0.0, min(1000.0, ((px - stage.left()) / max(1.0, stage.width())) * 1000.0))
        ny = max(0.0, min(1000.0, ((py - stage.top()) / max(1.0, stage.height())) * 1000.0))
        return nx, ny

    def _hit_box_handle(
        self, px: float, py: float, stage: QRectF, box: Box2D
    ) -> Optional[str]:
        zx1 = stage.left() + (box.xmin / 1000.0) * stage.width()
        zy1 = stage.top() + (box.ymin / 1000.0) * stage.height()
        zx2 = stage.left() + (box.xmax / 1000.0) * stage.width()
        zy2 = stage.top() + (box.ymax / 1000.0) * stage.height()
        tol = 9.0
        for name, cx, cy in (
            ("tl", zx1, zy1),
            ("tr", zx2, zy1),
            ("bl", zx1, zy2),
            ("br", zx2, zy2),
        ):
            if abs(px - cx) <= tol and abs(py - cy) <= tol:
                return name
        return None

    def _current_selected_key(self) -> Optional[Tuple[str, str]]:
        if self._active_target_kind == "button" and self._focused_id:
            return ("button", self._focused_id)
        if self._active_target_kind == "roi" and self._selected_region_id:
            return ("roi", self._selected_region_id)
        if self._active_target_kind == "scroll" and self._selected_zone_id:
            return ("scroll", self._selected_zone_id)
        return None

    def _apply_hit_selection(self, cand: HitCandidate, index: int, total: int) -> None:
        self._active_target_kind = cand.kind
        if cand.kind == "button":
            self._focused_id = cand.item_id
            self.button_selected.emit(cand.item_id)
        elif cand.kind == "roi":
            self._selected_region_id = cand.item_id
            self.match_region_selected.emit(cand.item_id)
        else:
            self._selected_zone_id = cand.item_id
            self.scroll_zone_selected.emit(cand.item_id)
        if total > 1:
            self.selection_cycled.emit(cand.label, index, total)

    def _check_selected_resize_handle(
        self, scene: GameScene, px: float, py: float, stage: QRectF
    ) -> Optional[Tuple[str, str, Box2D, str]]:
        order = []
        if self._active_target_kind == "button":
            order = ["button", "roi", "scroll"]
        elif self._active_target_kind == "roi":
            order = ["roi", "button", "scroll"]
        elif self._active_target_kind == "scroll":
            order = ["scroll", "button", "roi"]
        else:
            order = ["roi", "scroll", "button"]

        for kind in order:
            if kind == "button" and self._focused_id:
                btn = next((b for b in scene.buttons if b.id == self._focused_id), None)
                if btn is not None:
                    h = self._hit_box_handle(px, py, stage, btn.box)
                    if h is not None:
                        return ("button", btn.id, btn.box, h)
            elif kind == "roi" and self._show_match_regions and self._selected_region_id:
                reg = next((r for r in scene.match_regions if r.id == self._selected_region_id), None)
                if reg is not None:
                    h = self._hit_box_handle(px, py, stage, reg.box)
                    if h is not None:
                        return ("roi", reg.id, reg.box, h)
            elif kind == "scroll" and self._show_scroll_zones and self._selected_zone_id:
                zone = next((z for z in scene.scroll_zones if z.id == self._selected_zone_id), None)
                if zone is not None:
                    h = self._hit_box_handle(px, py, stage, zone.box)
                    if h is not None:
                        return ("scroll", zone.id, zone.box, h)
        return None

    def mousePressEvent(self, event) -> None:
        if event.button() != Qt.MouseButton.LeftButton:
            return
        scene = self._scene
        stage = self._stage_rect()
        if scene is None or stage is None:
            return
        pos = event.position()
        px, py = float(pos.x()), float(pos.y())
        if not stage.adjusted(-8, -8, 8, 8).contains(pos):
            return
        nx, ny = self._to_norm(px, py, stage)

        is_roi_tool = self._tool_mode in ("draw_roi_include", "draw_roi_ignore")
        is_draw_tool = is_roi_tool or self._tool_mode == "draw_scroll"
        shift_held = bool(event.modifiers() & Qt.KeyboardModifier.ShiftModifier)

        # 1. Shift+Drag in any draw tool starts a new box directly over existing buttons/zones
        if shift_held and is_draw_tool:
            self._pending_cycle = False
            self._pending_candidates = []
            self._drag_kind = "create"
            self._drag_target = "roi" if is_roi_tool else "scroll"
            self._drag_create_roi_mode = (
                "ignore" if self._tool_mode == "draw_roi_ignore" else "include"
            )
            self._drag_start_n = (nx, ny)
            self._drag_cur_n = (nx, ny)
            self._drag_preview_box = None
            self._drag_moved = False
            self.update()
            return

        # 2. Check resize handles of the active selected box first
        hit_handle = self._check_selected_resize_handle(scene, px, py, stage)
        if hit_handle is not None:
            h_kind, h_id, h_box, h_name = hit_handle
            self._active_target_kind = h_kind
            self._pending_cycle = False
            self._pending_candidates = []
            self._drag_kind = "resize"
            self._drag_target = h_kind
            self._drag_handle = h_name
            self._drag_zone_id = h_id
            self._drag_orig_box = h_box
            self._drag_start_n = (nx, ny)
            self._drag_preview_box = h_box
            self._drag_moved = False
            return

        # 3. Unified smallest-area-first hit-test across all visible layers
        candidates = collect_hit_candidates(
            scene,
            nx,
            ny,
            show_buttons=True,
            show_scroll_zones=self._show_scroll_zones,
            show_match_regions=self._show_match_regions,
        )
        if candidates:
            cur_key = self._current_selected_key()
            same_spot = (
                self._last_click_pos_n is not None
                and math.hypot(nx - self._last_click_pos_n[0], ny - self._last_click_pos_n[1]) <= 14.0
            )
            cur_cand = (
                next((c for c in candidates if (c.kind, c.item_id) == cur_key), None)
                if cur_key is not None
                else None
            )
            if same_spot and cur_cand is not None and len(candidates) >= 2:
                # Hold current selection for dragging; cycle to the next box on click release
                chosen = cur_cand
                self._pending_cycle = True
                self._pending_candidates = candidates
            else:
                chosen = candidates[0]
                self._pending_cycle = False
                self._pending_candidates = []
                self._apply_hit_selection(chosen, 1, len(candidates))

            self._last_click_pos_n = (nx, ny)
            self._drag_kind = "move"
            self._drag_target = chosen.kind
            self._drag_zone_id = chosen.item_id
            self._drag_orig_box = chosen.box
            self._drag_start_n = (nx, ny)
            self._drag_preview_box = chosen.box
            self._drag_moved = False
            self.update()
            return

        # 4. Empty space in draw modes creates a new ROI/ScrollZone box
        self._last_click_pos_n = None
        self._pending_cycle = False
        self._pending_candidates = []
        if is_draw_tool:
            self._drag_kind = "create"
            self._drag_target = "roi" if is_roi_tool else "scroll"
            self._drag_create_roi_mode = (
                "ignore" if self._tool_mode == "draw_roi_ignore" else "include"
            )
            self._drag_start_n = (nx, ny)
            self._drag_cur_n = (nx, ny)
            self._drag_preview_box = None
            self._drag_moved = False
            self.update()

    def mouseMoveEvent(self, event) -> None:
        stage = self._stage_rect()
        if stage is None or self._drag_kind is None:
            return
        pos = event.position()
        nx, ny = self._to_norm(float(pos.x()), float(pos.y()), stage)
        if self._drag_kind == "create":
            self._drag_cur_n = (nx, ny)
            sx, sy = self._drag_start_n
            if abs(nx - sx) >= 16.0 and abs(ny - sy) >= 16.0:
                self._drag_preview_box = clamp_box(sy, sx, ny, nx)
                self._drag_moved = True
            else:
                self._drag_preview_box = None
            self.update()
        elif self._drag_kind == "move" and self._drag_orig_box is not None and self._drag_zone_id:
            orig = self._drag_orig_box
            dx = nx - self._drag_start_n[0]
            dy = ny - self._drag_start_n[1]
            if not self._drag_moved and math.hypot(dx, dy) < 4.0:
                return
            self._drag_moved = True
            bw = orig.width
            bh = orig.height
            nxmin = max(0, min(1000 - bw, round(orig.xmin + dx)))
            nymin = max(0, min(1000 - bh, round(orig.ymin + dy)))
            new_box = Box2D(ymin=nymin, xmin=nxmin, ymax=nymin + bh, xmax=nxmin + bw)
            self._drag_preview_box = new_box
            if self._drag_target == "roi":
                self.match_region_updated.emit(self._drag_zone_id, new_box, False)
            elif self._drag_target == "button":
                self.button_updated.emit(self._drag_zone_id, new_box, False)
            else:
                self.scroll_zone_updated.emit(self._drag_zone_id, new_box, False)
            self.update()
        elif self._drag_kind == "resize" and self._drag_orig_box is not None and self._drag_zone_id:
            orig = self._drag_orig_box
            self._drag_moved = True
            ymin, xmin, ymax, xmax = orig.ymin, orig.xmin, orig.ymax, orig.xmax
            if self._drag_handle in ("tl", "bl"):
                xmin = round(min(xmax - 24, nx))
            if self._drag_handle in ("tr", "br"):
                xmax = round(max(xmin + 24, nx))
            if self._drag_handle in ("tl", "tr"):
                ymin = round(min(ymax - 24, ny))
            if self._drag_handle in ("bl", "br"):
                ymax = round(max(ymin + 24, ny))
            new_box = clamp_box(ymin, xmin, ymax, xmax)
            if new_box is not None:
                self._drag_preview_box = new_box
                if self._drag_target == "roi":
                    self.match_region_updated.emit(self._drag_zone_id, new_box, False)
                elif self._drag_target == "button":
                    self.button_updated.emit(self._drag_zone_id, new_box, False)
                else:
                    self.scroll_zone_updated.emit(self._drag_zone_id, new_box, False)
                self.update()

    def mouseReleaseEvent(self, event) -> None:
        if self._drag_kind is None:
            return
        kind = self._drag_kind
        target = self._drag_target
        roi_mode = self._drag_create_roi_mode
        preview = self._drag_preview_box
        zone_id = self._drag_zone_id
        moved = self._drag_moved
        pending_cycle = self._pending_cycle
        pending_candidates = self._pending_candidates

        self._drag_kind = None
        self._drag_handle = None
        self._drag_zone_id = None
        self._drag_orig_box = None
        self._drag_preview_box = None
        self._drag_moved = False
        self._pending_cycle = False
        self._pending_candidates = []

        if kind == "create" and preview is not None:
            if preview.width >= 20 and preview.height >= 20:
                if target == "roi":
                    self._active_target_kind = "roi"
                    self.match_region_created.emit(roi_mode, preview)
                else:
                    self._active_target_kind = "scroll"
                    self.scroll_zone_created.emit(preview)
        elif kind == "move" and not moved and pending_cycle and len(pending_candidates) >= 2:
            chosen, idx = pick_hit_candidate(
                pending_candidates, self._current_selected_key(), cycle=True
            )
            if chosen is not None:
                self._apply_hit_selection(chosen, idx, len(pending_candidates))
        elif kind in ("move", "resize") and moved and zone_id and preview is not None:
            if target == "roi":
                self.match_region_updated.emit(zone_id, preview, True)
            elif target == "button":
                self.button_updated.emit(zone_id, preview, True)
            else:
                self.scroll_zone_updated.emit(zone_id, preview, True)
        self.update()

    def paintEvent(self, event) -> None:
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing, True)
        w = float(self.width())
        h = float(self.height())
        outer = QRectF(0.5, 0.5, w - 1.0, h - 1.0)
        p.setBrush(QColor("#07090E"))
        p.setPen(QPen(QColor(255, 255, 255, 22), 1.0))
        p.drawRoundedRect(outer, 9.0, 9.0)

        scene = self._scene
        stage = self._stage_rect()
        if scene is None or stage is None:
            p.setPen(QColor("#6E7B91"))
            p.drawText(outer, Qt.AlignmentFlag.AlignCenter, "ยังไม่มีโปรไฟล์ที่เลือก กดนำเข้า JSON เพื่อเริ่มต้น")
            p.end()
            return

        sx, sy, stage_w, stage_h = stage.left(), stage.top(), stage.width(), stage.height()

        p.setBrush(QColor("#0F131C"))
        p.setPen(QPen(QColor(255, 255, 255, 36), 1.0))
        p.drawRect(stage)

        if self._thumbnail is not None:
            p.setOpacity(0.62)
            p.drawImage(stage, self._thumbnail)
            p.setOpacity(1.0)
        else:
            p.setPen(QPen(QColor(255, 255, 255, 10), 1.0))
            for i in range(1, 4):
                gx = sx + stage_w * (i / 4.0)
                gy = sy + stage_h * (i / 4.0)
                p.drawLine(int(gx), int(sy), int(gx), int(sy + stage_h))
                p.drawLine(int(sx), int(gy), int(sx + stage_w), int(gy))

        p.setFont(self._font)
        fm = QFontMetricsF(self._font)

        # Draw ScrollZones beneath buttons so buttons remain clearly clickable/visible
        if self._show_scroll_zones and scene.scroll_zones:
            for z in scene.scroll_zones:
                is_sel = z.id == self._selected_zone_id
                zx = sx + (z.box.xmin / 1000.0) * stage_w
                zy = sy + (z.box.ymin / 1000.0) * stage_h
                zw = max(10.0, (z.box.width / 1000.0) * stage_w)
                zh = max(10.0, (z.box.height / 1000.0) * stage_h)
                zr = QRectF(zx, zy, zw, zh)
                p.setBrush(QColor(56, 189, 248, 42 if is_sel else 20))
                pen = QPen(
                    QColor("#38BDF8" if is_sel else "#0EA5E9"),
                    2.0 if is_sel else 1.25,
                    Qt.PenStyle.DashLine,
                )
                p.setPen(pen)
                p.drawRoundedRect(zr, 4.0, 4.0)

                arrow = "↔" if z.axis == "horizontal" else "↕"
                ztxt = f"{arrow} {z.label}"
                if zw >= 44.0 and zh >= 18.0:
                    p.setPen(QColor("#BAE6FD" if is_sel else "#7DD3FC"))
                    elided = fm.elidedText(ztxt, Qt.TextElideMode.ElideRight, zw - 10.0)
                    p.drawText(
                        QRectF(zx + 5.0, zy + 2.0, zw - 10.0, 16.0),
                        Qt.AlignmentFlag.AlignVCenter | Qt.AlignmentFlag.AlignLeft,
                        elided,
                    )

                if is_sel:
                    hs = 7.0
                    p.setBrush(QColor("#38BDF8"))
                    p.setPen(QPen(QColor("#07090E"), 1.0))
                    for hx, hy in (
                        (zx, zy),
                        (zx + zw, zy),
                        (zx, zy + zh),
                        (zx + zw, zy + zh),
                    ):
                        p.drawRect(QRectF(hx - hs / 2.0, hy - hs / 2.0, hs, hs))

        # Draw MatchRegions (include = emerald solid, ignore = rose dashed)
        if self._show_match_regions and scene.match_regions:
            for r in scene.match_regions:
                is_sel = r.id == self._selected_region_id
                is_inc = r.mode == "include"
                rx = sx + (r.box.xmin / 1000.0) * stage_w
                ry = sy + (r.box.ymin / 1000.0) * stage_h
                rw = max(10.0, (r.box.width / 1000.0) * stage_w)
                rh = max(10.0, (r.box.height / 1000.0) * stage_h)
                rr = QRectF(rx, ry, rw, rh)
                if is_inc:
                    p.setBrush(QColor(52, 211, 153, 46 if is_sel else 24))
                    pen = QPen(
                        QColor("#34D399" if is_sel else "#10B981"),
                        2.0 if is_sel else 1.4,
                        Qt.PenStyle.SolidLine,
                    )
                    tag_color = QColor("#A7F3D0" if is_sel else "#6EE7B7")
                    prefix = "◎"
                    handle_col = QColor("#34D399")
                else:
                    p.setBrush(QColor(248, 113, 113, 42 if is_sel else 20))
                    pen = QPen(
                        QColor("#F87171" if is_sel else "#EF4444"),
                        2.0 if is_sel else 1.25,
                        Qt.PenStyle.DashLine,
                    )
                    tag_color = QColor("#FECACA" if is_sel else "#FCA5A5")
                    prefix = "⊘"
                    handle_col = QColor("#F87171")
                p.setPen(pen)
                p.drawRoundedRect(rr, 3.0, 3.0)
                if rw >= 34.0 and rh >= 16.0:
                    p.setPen(tag_color)
                    elided = fm.elidedText(f"{prefix} {r.label}", Qt.TextElideMode.ElideRight, rw - 8.0)
                    p.drawText(
                        QRectF(rx + 4.0, ry + 2.0, rw - 8.0, 15.0),
                        Qt.AlignmentFlag.AlignVCenter | Qt.AlignmentFlag.AlignLeft,
                        elided,
                    )
                if is_sel:
                    hs = 7.0
                    p.setBrush(handle_col)
                    p.setPen(QPen(QColor("#07090E"), 1.0))
                    for hx, hy in (
                        (rx, ry),
                        (rx + rw, ry),
                        (rx, ry + rh),
                        (rx + rw, ry + rh),
                    ):
                        p.drawRect(QRectF(hx - hs / 2.0, hy - hs / 2.0, hs, hs))

        # Active draw-to-create preview box
        if self._drag_kind == "create" and self._drag_preview_box is not None:
            pb = self._drag_preview_box
            px = sx + (pb.xmin / 1000.0) * stage_w
            py = sy + (pb.ymin / 1000.0) * stage_h
            pw = max(6.0, (pb.width / 1000.0) * stage_w)
            ph = max(6.0, (pb.height / 1000.0) * stage_h)
            if self._drag_target == "roi":
                if self._drag_create_roi_mode == "include":
                    p.setBrush(QColor(52, 211, 153, 56))
                    p.setPen(QPen(QColor("#34D399"), 2.0, Qt.PenStyle.SolidLine))
                else:
                    p.setBrush(QColor(248, 113, 113, 56))
                    p.setPen(QPen(QColor("#F87171"), 2.0, Qt.PenStyle.DashLine))
            else:
                p.setBrush(QColor(56, 189, 248, 52))
                p.setPen(QPen(QColor("#38BDF8"), 2.0, Qt.PenStyle.DashLine))
            p.drawRoundedRect(QRectF(px, py, pw, ph), 4.0, 4.0)

        has_two_groups = scene_has_two_groups(scene.buttons)
        for btn in scene.buttons:
            is_focused = btn.id == self._focused_id
            is_locked = bool(btn.shortcut_only)
            btn_group = get_button_nav_group(btn)
            is_default = (scene.default_focus_id == btn.id) and (not is_locked)
            bx = sx + (btn.box.xmin / 1000.0) * stage_w
            by = sy + (btn.box.ymin / 1000.0) * stage_h
            bw = max(6.0, (btn.box.width / 1000.0) * stage_w)
            bh = max(6.0, (btn.box.height / 1000.0) * stage_h)
            br = QRectF(bx, by, bw, bh)
            if is_focused:
                p.setBrush(QColor(245, 165, 36, 36 if is_locked else 48))
                pen_style = Qt.PenStyle.DashLine if is_locked else Qt.PenStyle.SolidLine
                p.setPen(QPen(QColor("#F5A524"), 2.0, pen_style))
            elif is_locked:
                p.setBrush(QColor(148, 163, 184, 24))
                p.setPen(QPen(QColor(203, 213, 225, 130), 1.2, Qt.PenStyle.DashLine))
            elif has_two_groups or btn_group == 2:
                if btn_group == 2:
                    p.setBrush(QColor(56, 189, 248, 28))
                    p.setPen(QPen(QColor(56, 189, 248, 170 if self._active_nav_group == 2 else 110), 1.2))
                else:
                    p.setBrush(QColor(245, 165, 36, 18))
                    p.setPen(QPen(QColor(245, 165, 36, 150 if self._active_nav_group == 1 else 90), 1.1))
            else:
                p.setBrush(QColor(18, 22, 31, 150))
                p.setPen(QPen(QColor(241, 244, 249, 100), 1.0))
            p.drawRoundedRect(br, 3.0, 3.0)

            all_scs = get_button_shortcuts(btn)
            if bw >= 34.0 and bh >= 16.0:
                if is_locked and not all_scs:
                    p.setPen(QColor("#FCD385"))
                elif is_focused:
                    p.setPen(QColor("#FFFFFF"))
                elif is_locked:
                    p.setPen(QColor("#9AA6BA"))
                elif btn_group == 2:
                    p.setPen(QColor("#7DD3FC"))
                else:
                    p.setPen(QColor("#C6D0E0"))
                prefix = "★ " if is_default else ("ล็อก " if is_locked else (f"วง{btn_group} " if (has_two_groups or btn_group == 2) else ""))
                elided = fm.elidedText(f"{prefix}{btn.label}", Qt.TextElideMode.ElideRight, bw - 6.0)
                p.drawText(br, Qt.AlignmentFlag.AlignCenter, elided)

            if all_scs:
                right_edge = bx + bw + 2.0
                for sc_key in reversed(all_scs):
                    glyph = format_glyph(sc_key, self._glyph_style)
                    bg, fg = face_button_colors(sc_key)
                    kw = max(14.0, fm.horizontalAdvance(glyph) + 6.0)
                    kh = 14.0
                    kr = QRectF(right_edge - kw, by - kh / 2.0, kw, kh)
                    p.setBrush(QColor(bg))
                    p.setPen(Qt.PenStyle.NoPen)
                    p.drawRoundedRect(kr, 3.0, 3.0)
                    p.setPen(QColor(fg))
                    p.drawText(kr, Qt.AlignmentFlag.AlignCenter, glyph)
                    right_edge -= kw + 2.0

            if is_focused and self._active_target_kind == "button":
                hs = 7.0
                p.setBrush(QColor("#F5A524"))
                p.setPen(QPen(QColor("#07090E"), 1.0))
                for hx, hy in (
                    (bx, by),
                    (bx + bw, by),
                    (bx, by + bh),
                    (bx + bw, by + bh),
                ):
                    p.drawRect(QRectF(hx - hs / 2.0, hy - hs / 2.0, hs, hs))

        if not scene.buttons and not scene.scroll_zones:
            p.setPen(QColor("#94A0B4"))
            p.drawText(stage, Qt.AlignmentFlag.AlignCenter, "ยังไม่มีปุ่มในหน้าจอนี้ กด F9 เพื่อสแกนหรือวาดโซนเลื่อน")

        if self._tool_mode == "draw_scroll":
            p.setPen(QColor("#7DD3FC"))
            p.drawText(
                QRectF(sx, sy + stage_h - 18.0, stage_w, 16.0),
                Qt.AlignmentFlag.AlignCenter,
                "คลิกเลือกกรอบเล็กสุด (ซ้ำเพื่อสลับ) · Shift+ลากเพื่อวาดโซนเลื่อนทับปุ่ม",
            )
        elif self._tool_mode in ("draw_roi_include", "draw_roi_ignore"):
            col = "#6EE7B7" if self._tool_mode == "draw_roi_include" else "#FCA5A5"
            lbl = "จุดตรวจ" if self._tool_mode == "draw_roi_include" else "กรอบละเว้น"
            p.setPen(QColor(col))
            p.drawText(
                QRectF(sx, sy + stage_h - 18.0, stage_w, 16.0),
                Qt.AlignmentFlag.AlignCenter,
                f"คลิกเลือกกรอบเล็กสุด (ซ้ำเพื่อสลับ) · Shift+ลากเพื่อวาด{lbl}ทับปุ่ม",
            )

        p.end()


class MainWindow(QMainWindow):
    scan_finished = Signal(object, object)  # (ScanOutcome, Optional[SceneFingerprint])
    match_tick = Signal(object)  # MatchTickResult

    def __init__(self) -> None:
        super().__init__()
        self.setWindowTitle("FGOCON")
        self.resize(1000, 720)
        self.setMinimumSize(860, 620)

        self.store = ProfileStore()
        self.profiles, self.active_profile_id, self.prefs = self.store.load()
        self.active_scene_id: Optional[str] = None
        self.focused_button_id: Optional[str] = None
        self.active_nav_group: int = 1
        self._last_focus_by_group: Dict[str, Dict[int, str]] = {}
        self.selected_scroll_zone_id: Optional[str] = None
        self.selected_match_region_id: Optional[str] = None
        self.preview_tool = "view"  # "view" | "draw_scroll" | "draw_roi_include" | "draw_roi_ignore"
        self._sync_initial_scene()

        self.overlay_active = False
        self.overlay_mode = "navigate"
        self.cursor_nx = 500.0
        self.cursor_ny = 500.0
        self.is_scanning = False
        self.target_hwnd = 0
        self.target_title = ""
        self.target_rect: Optional[PhysicalRect] = None
        self.adb_size: Optional[Tuple[int, int]] = None

        self.last_match: Optional[MatchCandidate] = None
        self.last_runner_up: Optional[MatchCandidate] = None
        self._pending_scene_id: Optional[str] = None
        self._pending_count = 0

        self.gamepad_state = GamepadState()
        self._prev_buttons: Dict[str, bool] = {k: False for k in ALL_BUTTONS}
        self._prev_chord_down = False
        self._held_dir: Optional[str] = None
        self._last_dir_step_ts = 0.0
        self._last_edge_scroll_ts = 0.0
        self._last_trigger_scroll_ts = 0.0
        self._last_bumper_scroll_ts = 0.0
        self._last_stick_scroll_ts = 0.0
        self._binding = False
        self._scroll_binding = False
        self._roi_binding = False
        self._btn_binding = False
        self._scene_tree_binding = False
        self._collapsed_folders: set[str] = set()
        self._quitting = False

        self.overlay = OverlayWindow()
        self.dispatcher = InputDispatcher()
        self.gamepad = GamepadManager()
        self.capturer = ScreenCapturer()
        self.match_worker = BackgroundMatchWorker(
            on_result=lambda res: self.match_tick.emit(res)
        )

        self._build_ui()
        self._setup_tray()
        self.scan_finished.connect(self._on_scan_finished)
        self.match_tick.connect(self._on_match_tick)

        self._refresh_windows()
        if self.prefs.input_mode == "adb":
            self._refresh_adb_devices()
        self._bind_prefs_to_ui()
        self._refresh_profile_list()
        self._refresh_status_views()
        self._sync_match_worker()

        # 60 Hz gamepad poll
        self._gp_timer = QTimer(self)
        self._gp_timer.setInterval(16)
        self._gp_timer.timeout.connect(self._poll_gamepad)
        self._gp_timer.start()

        # 50 ms target window geometry tracker
        self._win_timer = QTimer(self)
        self._win_timer.setInterval(50)
        self._win_timer.timeout.connect(self._track_target_window)
        self._win_timer.start()

        failed_keys = register_global_hotkeys(int(self.winId()))
        if failed_keys:
            self._show_feedback(
                f"คีย์ลัด {', '.join(failed_keys)} ถูกโปรแกรมอื่นใช้งานอยู่ สามารถใช้ Select + Start แทนได้",
                is_error=False,
            )

    # ---------- Helpers ----------

    def _active_profile(self) -> Optional[GameProfile]:
        if not self.profiles:
            return None
        for p in self.profiles:
            if p.id == self.active_profile_id:
                return p
        return self.profiles[0]

    def _active_scene(self) -> Optional[GameScene]:
        prof = self._active_profile()
        if prof is None or not prof.scenes:
            return None
        for s in prof.scenes:
            if s.id == self.active_scene_id:
                return s
        return prof.scenes[0]

    def _remember_focus(self, scene: Optional[GameScene], btn: Optional[VirtualButton]) -> None:
        if scene is None or btn is None or btn.shortcut_only:
            return
        grp = get_button_nav_group(btn)
        self._last_focus_by_group.setdefault(scene.id, {})[grp] = btn.id

    def _switch_nav_group(self, target_group: Optional[int] = None, notify: bool = True) -> bool:
        scene = self._active_scene()
        if scene is None:
            return False
        next_grp = target_group if target_group in (1, 2) else (2 if self.active_nav_group == 1 else 1)
        if next_grp == self.active_nav_group:
            return False
        target_btns = [
            b for b in scene.buttons if not b.shortcut_only and get_button_nav_group(b) == next_grp
        ]
        if not target_btns:
            if notify:
                self._show_feedback(f"ยังไม่มีปุ่มในวงที่ {next_grp}", is_error=False)
            return False
        cur = self._focused_button(allow_locked=False)
        self._remember_focus(scene, cur)
        remembered = self._last_focus_by_group.get(scene.id, {}).get(next_grp)
        nxt = pick_default_button(scene.buttons, remembered or scene.default_focus_id, active_group=next_grp)
        self.active_nav_group = next_grp
        self.focused_button_id = nxt.id if nxt else None
        self._remember_focus(scene, nxt)
        self._refresh_button_props_ui()
        self._sync_overlay_state()
        if notify:
            label_info = f" · {nxt.label}" if nxt else ""
            if self.overlay_active:
                self.overlay.show_banner(f"สลับเป็นวง {next_grp}{label_info}")
            self._show_feedback(f"สลับเป็นวง {next_grp}{label_info}", is_error=False)
        return True

    def _focused_button(self, *, allow_locked: bool = False) -> Optional[VirtualButton]:
        scene = self._active_scene()
        if scene is None:
            return None
        for b in scene.buttons:
            if b.id == self.focused_button_id:
                if allow_locked:
                    return b
                if not b.shortcut_only and get_button_nav_group(b) == self.active_nav_group:
                    return b
                break
        if allow_locked:
            return pick_default_button(scene.buttons, scene.default_focus_id)
        grp_pick = pick_default_button(
            scene.buttons,
            self._last_focus_by_group.get(scene.id, {}).get(self.active_nav_group) or scene.default_focus_id,
            active_group=self.active_nav_group,
        )
        if grp_pick is not None:
            return grp_pick
        other_grp = 2 if self.active_nav_group == 1 else 1
        other_pick = pick_default_button(
            scene.buttons,
            self._last_focus_by_group.get(scene.id, {}).get(other_grp) or scene.default_focus_id,
            active_group=other_grp,
        )
        if other_pick is not None:
            self.active_nav_group = other_grp
            self.focused_button_id = other_pick.id
        return other_pick

    def _selected_scroll_zone(self) -> Optional[ScrollZone]:
        scene = self._active_scene()
        if scene is None or not scene.scroll_zones:
            return None
        for z in scene.scroll_zones:
            if z.id == self.selected_scroll_zone_id:
                return z
        return scene.scroll_zones[0]

    def _sync_initial_scene(self) -> None:
        prof = self._active_profile()
        if prof is None:
            self.active_profile_id = None
            self.active_scene_id = None
            self.focused_button_id = None
            self.active_nav_group = 1
            self.selected_scroll_zone_id = None
            return
        self.active_profile_id = prof.id
        scene = prof.scenes[0] if prof.scenes else None
        self.active_scene_id = scene.id if scene else None
        default_btn = pick_default_button(scene.buttons, scene.default_focus_id) if scene else None
        self.active_nav_group = get_button_nav_group(default_btn) if default_btn else 1
        self.focused_button_id = default_btn.id if default_btn else None
        self._remember_focus(scene, default_btn)
        self.selected_scroll_zone_id = (
            scene.scroll_zones[0].id if (scene and scene.scroll_zones) else None
        )

    def _save_state(self) -> None:
        try:
            self.store.save(self.profiles, self.active_profile_id, self.prefs)
        except Exception:
            pass

    def _show_feedback(self, text: str, is_error: bool = False) -> None:
        self.lbl_feedback.setText(text)
        self.lbl_feedback.setObjectName("FeedbackErr" if is_error else "FeedbackOk")
        self.lbl_feedback.style().unpolish(self.lbl_feedback)
        self.lbl_feedback.style().polish(self.lbl_feedback)

    # ---------- UI Construction ----------

    def _build_ui(self) -> None:
        root = QWidget()
        root_lay = QVBoxLayout(root)
        root_lay.setContentsMargins(0, 0, 0, 0)
        root_lay.setSpacing(0)

        # Strict 3-zone top bar
        header = QFrame()
        header.setObjectName("HeaderBar")
        header.setFixedHeight(58)
        h_lay = QHBoxLayout(header)
        h_lay.setContentsMargins(18, 0, 18, 0)
        h_lay.setSpacing(20)

        brand_row = QHBoxLayout()
        brand_row.setSpacing(8)
        brand_icon = QLabel()
        brand_icon.setPixmap(build_app_icon(active=True).pixmap(26, 26))
        brand_row.addWidget(brand_icon)
        brand = QLabel("FGOCON")
        brand.setObjectName("BrandTitle")
        brand_row.addWidget(brand)
        h_lay.addLayout(brand_row)

        self.lbl_header_status = QLabel("กำลังรอจอยคอนโทรลเลอร์")
        self.lbl_header_status.setObjectName("StatusLine")
        h_lay.addWidget(self.lbl_header_status, 1)

        self.btn_toggle_overlay = QPushButton("เริ่มโอเวอร์เลย์ (F8)")
        self.btn_toggle_overlay.setObjectName("PrimaryButton")
        self.btn_toggle_overlay.clicked.connect(self.toggle_overlay)
        h_lay.addWidget(self.btn_toggle_overlay)

        root_lay.addWidget(header)

        # Body: 2-column split
        body = QWidget()
        b_lay = QHBoxLayout(body)
        b_lay.setContentsMargins(0, 0, 0, 0)
        b_lay.setSpacing(0)

        b_lay.addWidget(self._build_sidebar())
        b_lay.addWidget(self._build_main_pane(), 1)
        root_lay.addWidget(body, 1)

        self.setCentralWidget(root)

    def _build_sidebar(self) -> QFrame:
        sb = QFrame()
        sb.setObjectName("Sidebar")
        sb.setFixedWidth(268)
        lay = QVBoxLayout(sb)
        lay.setContentsMargins(14, 14, 14, 14)
        lay.setSpacing(10)

        # Input mode toggle
        lbl_mode = QLabel("ช่องทางส่งคำสั่ง")
        lbl_mode.setObjectName("SectionHeading")
        lay.addWidget(lbl_mode)

        mode_wrap = QFrame()
        mode_wrap.setObjectName("SegmentWrap")
        mw_lay = QHBoxLayout(mode_wrap)
        mw_lay.setContentsMargins(3, 3, 3, 3)
        mw_lay.setSpacing(3)
        self.btn_mode_window = QPushButton("คลิกหน้าต่าง")
        self.btn_mode_window.setObjectName("SegmentButton")
        self.btn_mode_window.clicked.connect(lambda: self._set_input_mode("window"))
        self.btn_mode_adb = QPushButton("ADB ตรง")
        self.btn_mode_adb.setObjectName("SegmentButton")
        self.btn_mode_adb.clicked.connect(lambda: self._set_input_mode("adb"))
        mw_lay.addWidget(self.btn_mode_window)
        mw_lay.addWidget(self.btn_mode_adb)
        lay.addWidget(mode_wrap)

        # Target window picker
        lbl_win = QLabel("หน้าต่างเกม / scrcpy")
        lbl_win.setObjectName("SectionHeading")
        lay.addWidget(lbl_win)

        win_row = QHBoxLayout()
        win_row.setSpacing(6)
        self.combo_windows = QComboBox()
        self.combo_windows.setMinimumWidth(0)
        self.combo_windows.currentIndexChanged.connect(self._on_window_selected)
        btn_ref_win = QPushButton("รีเฟรช")
        btn_ref_win.clicked.connect(self._refresh_windows)
        win_row.addWidget(self.combo_windows, 1)
        win_row.addWidget(btn_ref_win)
        lay.addLayout(win_row)

        # ADB device picker (visible in ADB mode)
        self.adb_panel = QWidget()
        self.adb_panel.setStyleSheet("background: transparent;")
        adb_lay = QVBoxLayout(self.adb_panel)
        adb_lay.setContentsMargins(0, 0, 0, 0)
        adb_lay.setSpacing(6)
        lbl_adb = QLabel("อุปกรณ์ Android (ADB)")
        lbl_adb.setObjectName("SectionHeading")
        adb_lay.addWidget(lbl_adb)
        adb_row = QHBoxLayout()
        adb_row.setSpacing(6)
        self.combo_adb = QComboBox()
        self.combo_adb.currentIndexChanged.connect(self._on_adb_selected)
        btn_ref_adb = QPushButton("รีเฟรช")
        btn_ref_adb.clicked.connect(self._refresh_adb_devices)
        adb_row.addWidget(self.combo_adb, 1)
        adb_row.addWidget(btn_ref_adb)
        adb_lay.addLayout(adb_row)
        lay.addWidget(self.adb_panel)

        lay.addWidget(_make_hairline())

        # Profiles list
        prof_hdr = QHBoxLayout()
        lbl_prof = QLabel("โปรไฟล์เกม")
        lbl_prof.setObjectName("SectionHeading")
        prof_hdr.addWidget(lbl_prof, 1)
        btn_import = QPushButton("นำเข้า")
        btn_import.setToolTip("นำเข้าไฟล์ .padgrid.json")
        btn_import.clicked.connect(self._import_profile)
        btn_export = QPushButton("ส่งออก")
        btn_export.setToolTip("บันทึกโปรไฟล์เป็น .padgrid.json")
        btn_export.clicked.connect(self._export_profile)
        prof_hdr.addWidget(btn_import)
        prof_hdr.addWidget(btn_export)
        lay.addLayout(prof_hdr)

        self.list_profiles = QListWidget()
        self.list_profiles.setMaximumHeight(135)
        self.list_profiles.currentRowChanged.connect(self._on_profile_row_changed)
        lay.addWidget(self.list_profiles)

        btn_del_prof = QPushButton("ลบโปรไฟล์ที่เลือก")
        btn_del_prof.clicked.connect(self._delete_active_profile)
        lay.addWidget(btn_del_prof)

        lay.addWidget(_make_hairline())

        # Scenes list (single-level collapsible folders + search)
        scene_hdr = QHBoxLayout()
        lbl_scene = QLabel("หน้าจอในโปรไฟล์")
        lbl_scene.setObjectName("SectionHeading")
        scene_hdr.addWidget(lbl_scene, 1)
        self.btn_scan_ai = QPushButton("สแกน (F9)")
        self.btn_scan_ai.clicked.connect(self.trigger_ai_scan)
        scene_hdr.addWidget(self.btn_scan_ai)
        lay.addLayout(scene_hdr)

        self.edit_scene_search = QLineEdit()
        self.edit_scene_search.setPlaceholderText("ค้นหาหน้าจอ / โฟลเดอร์...")
        self.edit_scene_search.setClearButtonEnabled(True)
        self.edit_scene_search.textChanged.connect(lambda _t: self._refresh_scene_list())
        lay.addWidget(self.edit_scene_search)

        self.list_scenes = QTreeWidget()
        self.list_scenes.setHeaderHidden(True)
        self.list_scenes.setIndentation(14)
        self.list_scenes.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.list_scenes.currentItemChanged.connect(self._on_scene_tree_changed)
        self.list_scenes.itemExpanded.connect(lambda it: self._on_scene_folder_toggled(it, False))
        self.list_scenes.itemCollapsed.connect(lambda it: self._on_scene_folder_toggled(it, True))
        self.list_scenes.customContextMenuRequested.connect(self._on_scene_tree_context_menu)
        lay.addWidget(self.list_scenes, 1)

        sc_act_row = QHBoxLayout()
        sc_act_row.setSpacing(6)
        btn_move_folder = QPushButton("โฟลเดอร์...")
        btn_move_folder.clicked.connect(self._prompt_move_active_scene_folder)
        sc_act_row.addWidget(btn_move_folder)
        btn_del_scene = QPushButton("ลบหน้าจอที่เลือก")
        btn_del_scene.clicked.connect(self._delete_active_scene)
        sc_act_row.addWidget(btn_del_scene, 1)
        lay.addLayout(sc_act_row)

        return sb

    def _build_main_pane(self) -> QWidget:
        pane = QWidget()
        lay = QVBoxLayout(pane)
        lay.setContentsMargins(20, 16, 20, 16)
        lay.setSpacing(14)

        # Sub-navigation segmented bar
        nav_row = QHBoxLayout()
        seg = QFrame()
        seg.setObjectName("SegmentWrap")
        s_lay = QHBoxLayout(seg)
        s_lay.setContentsMargins(3, 3, 3, 3)
        s_lay.setSpacing(3)
        self.btn_tab_overview = QPushButton("ภาพรวมและสถานะสด")
        self.btn_tab_overview.setObjectName("SegmentButton")
        self.btn_tab_overview.clicked.connect(lambda: self._switch_tab(0))
        self.btn_tab_settings = QPushButton("ตั้งค่าจอยและการจับคู่")
        self.btn_tab_settings.setObjectName("SegmentButton")
        self.btn_tab_settings.clicked.connect(lambda: self._switch_tab(1))
        s_lay.addWidget(self.btn_tab_overview)
        s_lay.addWidget(self.btn_tab_settings)
        nav_row.addWidget(seg)
        nav_row.addStretch(1)

        self.btn_toggle_cursor = QPushButton("โหมด: นำทาง (F10)")
        self.btn_toggle_cursor.clicked.connect(self.toggle_cursor_mode)
        nav_row.addWidget(self.btn_toggle_cursor)
        lay.addLayout(nav_row)

        self.stack = QStackedWidget()
        self.stack.addWidget(self._build_overview_page())
        self.stack.addWidget(self._build_settings_page())
        lay.addWidget(self.stack, 1)

        self.lbl_feedback = QLabel("")
        self.lbl_feedback.setObjectName("MutedText")
        self.lbl_feedback.setWordWrap(True)
        lay.addWidget(self.lbl_feedback)

        self._switch_tab(0)
        return pane

    def _build_overview_page(self) -> QWidget:
        page = QWidget()
        lay = QVBoxLayout(page)
        lay.setContentsMargins(0, 0, 0, 0)
        lay.setSpacing(10)

        # Compact toolbar above preview stage
        tb = QHBoxLayout()
        tb.setSpacing(8)
        tool_seg = QFrame()
        tool_seg.setObjectName("SegmentWrap")
        ts_lay = QHBoxLayout(tool_seg)
        ts_lay.setContentsMargins(3, 3, 3, 3)
        ts_lay.setSpacing(3)
        self.btn_tool_view = QPushButton("ดูสด / เลือก")
        self.btn_tool_view.setObjectName("SegmentButton")
        self.btn_tool_view.clicked.connect(lambda: self._set_preview_tool("view"))
        self.btn_tool_draw_scroll = QPushButton("วาดโซนเลื่อน")
        self.btn_tool_draw_scroll.setObjectName("SegmentButton")
        self.btn_tool_draw_scroll.clicked.connect(lambda: self._set_preview_tool("draw_scroll"))
        self.btn_tool_roi_inc = QPushButton("วาดจุดตรวจ")
        self.btn_tool_roi_inc.setObjectName("SegmentButton")
        self.btn_tool_roi_inc.clicked.connect(lambda: self._set_preview_tool("draw_roi_include"))
        self.btn_tool_roi_ign = QPushButton("วาดละเว้น")
        self.btn_tool_roi_ign.setObjectName("SegmentButton")
        self.btn_tool_roi_ign.clicked.connect(lambda: self._set_preview_tool("draw_roi_ignore"))
        ts_lay.addWidget(self.btn_tool_view)
        ts_lay.addWidget(self.btn_tool_draw_scroll)
        ts_lay.addWidget(self.btn_tool_roi_inc)
        ts_lay.addWidget(self.btn_tool_roi_ign)
        tb.addWidget(tool_seg)

        btn_snap = QPushButton("จับภาพนิ่ง")
        btn_snap.clicked.connect(self._request_preview_snapshot)
        tb.addWidget(btn_snap)

        btn_add_zone = QPushButton("+ โซนเลื่อน")
        btn_add_zone.clicked.connect(self._add_default_scroll_zone)
        tb.addWidget(btn_add_zone)
        tb.addStretch(1)
        lay.addLayout(tb)

        self.preview = ScenePreviewWidget()
        self.preview.button_selected.connect(self._on_preview_button_selected)
        self.preview.button_updated.connect(self._on_preview_button_updated)
        self.preview.scroll_zone_created.connect(self._on_scroll_zone_created)
        self.preview.scroll_zone_selected.connect(self._on_scroll_zone_selected)
        self.preview.scroll_zone_updated.connect(self._on_scroll_zone_updated)
        self.preview.match_region_created.connect(self._on_match_region_created)
        self.preview.match_region_selected.connect(self._on_match_region_selected)
        self.preview.match_region_updated.connect(self._on_match_region_updated)
        self.preview.selection_cycled.connect(self._on_preview_selection_cycled)
        lay.addWidget(self.preview, 1)

        # Compact tab switcher between Scroll Zone editor and Scene Detection ROI editor
        ed_tab_row = QHBoxLayout()
        ed_tab_row.setSpacing(6)
        ed_seg = QFrame()
        ed_seg.setObjectName("SegmentWrap")
        es_lay = QHBoxLayout(ed_seg)
        es_lay.setContentsMargins(3, 3, 3, 3)
        es_lay.setSpacing(3)
        self.btn_ed_scroll = QPushButton("โซนเลื่อนเมนู")
        self.btn_ed_scroll.setObjectName("SegmentButton")
        self.btn_ed_scroll.clicked.connect(lambda: self._set_editor_tab(0))
        self.btn_ed_match = QPushButton("ตรวจจับหน้าจอ")
        self.btn_ed_match.setObjectName("SegmentButton")
        self.btn_ed_match.clicked.connect(lambda: self._set_editor_tab(1))
        self.btn_ed_button = QPushButton("ปุ่ม / โฟกัส")
        self.btn_ed_button.setObjectName("SegmentButton")
        self.btn_ed_button.clicked.connect(lambda: self._set_editor_tab(2))
        es_lay.addWidget(self.btn_ed_scroll)
        es_lay.addWidget(self.btn_ed_match)
        es_lay.addWidget(self.btn_ed_button)
        ed_tab_row.addWidget(ed_seg)
        ed_tab_row.addStretch(1)
        lay.addLayout(ed_tab_row)

        self.editor_stack = QStackedWidget()

        # Flat Scroll Zone Editor Panel
        self.scroll_panel = QFrame()
        self.scroll_panel.setObjectName("SurfacePanel")
        sp_lay = QVBoxLayout(self.scroll_panel)
        sp_lay.setContentsMargins(14, 10, 14, 10)
        sp_lay.setSpacing(8)

        zh_row = QHBoxLayout()
        zh_row.setSpacing(8)
        z_lbl = QLabel("โซนเลื่อนเมนู")
        z_lbl.setObjectName("SectionHeading")
        zh_row.addWidget(z_lbl)

        self.combo_scroll_zones = QComboBox()
        self.combo_scroll_zones.setMinimumWidth(140)
        self.combo_scroll_zones.currentIndexChanged.connect(self._on_scroll_zone_combo_changed)
        zh_row.addWidget(self.combo_scroll_zones, 1)

        self.edit_zone_label = QLineEdit()
        self.edit_zone_label.setPlaceholderText("ชื่อโซน เช่น รายการสกิล")
        self.edit_zone_label.setMaximumWidth(170)
        self.edit_zone_label.editingFinished.connect(self._on_scroll_zone_prop_changed)
        zh_row.addWidget(self.edit_zone_label)

        self.btn_test_scroll_neg = QPushButton("ทดสอบขึ้น")
        self.btn_test_scroll_neg.clicked.connect(lambda: self._test_selected_scroll(True))
        self.btn_test_scroll_pos = QPushButton("ทดสอบลง")
        self.btn_test_scroll_pos.clicked.connect(lambda: self._test_selected_scroll(False))
        self.btn_del_zone = QPushButton("ลบโซน")
        self.btn_del_zone.clicked.connect(self._delete_selected_scroll_zone)
        zh_row.addWidget(self.btn_test_scroll_neg)
        zh_row.addWidget(self.btn_test_scroll_pos)
        zh_row.addWidget(self.btn_del_zone)
        sp_lay.addLayout(zh_row)

        self.zone_controls = QWidget()
        self.zone_controls.setStyleSheet("background: transparent;")
        zc_lay = QGridLayout(self.zone_controls)
        zc_lay.setContentsMargins(0, 0, 0, 0)
        zc_lay.setHorizontalSpacing(14)
        zc_lay.setVerticalSpacing(6)

        self.combo_zone_axis = QComboBox()
        self.combo_zone_axis.addItem("แนวตั้ง (ขึ้น/ลง)", "vertical")
        self.combo_zone_axis.addItem("แนวนอน (ซ้าย/ขวา)", "horizontal")
        self.combo_zone_axis.currentIndexChanged.connect(self._on_scroll_zone_prop_changed)

        self.combo_zone_style = QComboBox()
        self.combo_zone_style.addItem("ตามตั้งค่าหลัก", "inherit")
        self.combo_zone_style.addItem("ลากปัดนิ้ว", "drag")
        self.combo_zone_style.addItem("ลูกกลิ้งเมาส์", "wheel")
        self.combo_zone_style.currentIndexChanged.connect(self._on_scroll_zone_prop_changed)

        self.chk_zone_invert = QCheckBox("กลับทิศทาง")
        self.chk_zone_invert.stateChanged.connect(self._on_scroll_zone_prop_changed)

        ax_row = QHBoxLayout()
        ax_row.setSpacing(6)
        ax_row.addWidget(QLabel("ทิศทาง:"))
        ax_row.addWidget(self.combo_zone_axis)
        ax_row.addWidget(QLabel("รูปแบบ:"))
        ax_row.addWidget(self.combo_zone_style)
        ax_row.addWidget(self.chk_zone_invert)
        ax_row.addStretch(1)
        zc_lay.addLayout(ax_row, 0, 0, 1, 3)

        def _z_slider(col: int, title: str, lo: int, hi: int) -> Tuple[QSlider, QLabel]:
            wrap = QHBoxLayout()
            wrap.setSpacing(6)
            tl = QLabel(title)
            tl.setObjectName("MutedText")
            vl = QLabel("")
            vl.setObjectName("MonoMetric")
            sld = QSlider(Qt.Orientation.Horizontal)
            sld.setRange(lo, hi)
            sld.valueChanged.connect(self._on_scroll_zone_prop_changed)
            wrap.addWidget(tl)
            wrap.addWidget(sld, 1)
            wrap.addWidget(vl)
            zc_lay.addLayout(wrap, 1, col)
            return sld, vl

        self.sld_z_dist, self.lbl_z_dist = _z_slider(0, "ระยะลาก", 20, 90)
        self.sld_z_dur, self.lbl_z_dur = _z_slider(1, "ความเร็ว", 80, 600)
        self.sld_z_steps, self.lbl_z_steps = _z_slider(2, "ลูกกลิ้ง", 1, 10)

        trig_row = QHBoxLayout()
        trig_row.setSpacing(12)
        t_lbl = QLabel("ปุ่มที่ใช้เลื่อน:")
        t_lbl.setObjectName("MutedText")
        trig_row.addWidget(t_lbl)
        self.chk_trig_rs = QCheckBox("อนาล็อกขวา")
        self.chk_trig_tr = QCheckBox("LT / RT")
        self.chk_trig_bm = QCheckBox("LB / RB")
        self.chk_trig_edge = QCheckBox("สุดขอบรายการ")
        for cb in (self.chk_trig_rs, self.chk_trig_tr, self.chk_trig_bm, self.chk_trig_edge):
            cb.stateChanged.connect(self._on_scroll_zone_prop_changed)
            trig_row.addWidget(cb)
        trig_row.addStretch(1)
        zc_lay.addLayout(trig_row, 2, 0, 1, 3)

        sp_lay.addWidget(self.zone_controls)
        self.editor_stack.addWidget(self.scroll_panel)

        # Flat Scene Detection ROI Editor Panel
        self.match_panel = QFrame()
        self.match_panel.setObjectName("SurfacePanel")
        mp_lay = QVBoxLayout(self.match_panel)
        mp_lay.setContentsMargins(14, 10, 14, 10)
        mp_lay.setSpacing(8)

        mh_row = QHBoxLayout()
        mh_row.setSpacing(8)
        self.chk_scene_auto_match = QCheckBox("เปิดตรวจจับอัตโนมัติในหน้านี้")
        self.chk_scene_auto_match.stateChanged.connect(self._on_scene_auto_match_toggled)
        mh_row.addWidget(self.chk_scene_auto_match)
        mh_row.addStretch(1)
        btn_add_roi_inc = QPushButton("+ จุดตรวจ")
        btn_add_roi_inc.clicked.connect(lambda: self._add_default_match_region("include"))
        btn_add_roi_ign = QPushButton("+ ละเว้น")
        btn_add_roi_ign.clicked.connect(lambda: self._add_default_match_region("ignore"))
        btn_recap_fp = QPushButton("เก็บลายนิ้วมือใหม่")
        btn_recap_fp.clicked.connect(self._recapture_scene_match_data)
        mh_row.addWidget(btn_add_roi_inc)
        mh_row.addWidget(btn_add_roi_ign)
        mh_row.addWidget(btn_recap_fp)
        mp_lay.addLayout(mh_row)

        mr_row = QHBoxLayout()
        mr_row.setSpacing(8)
        self.combo_match_regions = QComboBox()
        self.combo_match_regions.setMinimumWidth(140)
        self.combo_match_regions.currentIndexChanged.connect(self._on_match_region_combo_changed)
        mr_row.addWidget(self.combo_match_regions, 1)

        self.edit_region_label = QLineEdit()
        self.edit_region_label.setPlaceholderText("ชื่อกรอบ เช่น BATTLE SPEED")
        self.edit_region_label.setMaximumWidth(180)
        self.edit_region_label.editingFinished.connect(self._on_match_region_prop_changed)
        mr_row.addWidget(self.edit_region_label)

        self.combo_region_mode = QComboBox()
        self.combo_region_mode.addItem("◎ จุดตรวจ (Include)", "include")
        self.combo_region_mode.addItem("⊘ ละเว้น (Ignore)", "ignore")
        self.combo_region_mode.currentIndexChanged.connect(self._on_match_region_prop_changed)
        mr_row.addWidget(self.combo_region_mode)

        self.btn_del_region = QPushButton("ลบกรอบ")
        self.btn_del_region.clicked.connect(self._delete_selected_match_region)
        mr_row.addWidget(self.btn_del_region)
        mp_lay.addLayout(mr_row)

        roi_hint = QLabel(
            "เมื่อมีกรอบจุดตรวจ (◎) ระบบจะเทียบแพตช์ความละเอียดสูงเฉพาะในกรอบนั้น · "
            "สำหรับ FGO แนะนำวางที่มุมขวาบน (BATTLE SPEED) และมุมขวาล่าง (戻る / Attack)"
        )
        roi_hint.setObjectName("MutedText")
        roi_hint.setWordWrap(True)
        mp_lay.addWidget(roi_hint)

        tr_row = QHBoxLayout()
        tr_row.setSpacing(8)
        self.lbl_transition_summary = QLabel("หน้าที่เชื่อมไปได้: ยังไม่ได้เชื่อม (ค้นหาทั้งโปรไฟล์)")
        self.lbl_transition_summary.setObjectName("MutedText")
        self.lbl_transition_summary.setWordWrap(True)
        tr_row.addWidget(self.lbl_transition_summary, 1)

        btn_open_transitions = QPushButton("ตาราง / แผนผังเชื่อมโยง...")
        btn_open_transitions.clicked.connect(self._open_transition_dialog)
        tr_row.addWidget(btn_open_transitions)
        mp_lay.addLayout(tr_row)

        self.editor_stack.addWidget(self.match_panel)

        # Flat Button Focus & Shortcut-Only Editor Panel
        self.button_panel = QFrame()
        self.button_panel.setObjectName("SurfacePanel")
        bp_lay = QVBoxLayout(self.button_panel)
        bp_lay.setContentsMargins(14, 10, 14, 10)
        bp_lay.setSpacing(8)

        bh_row = QHBoxLayout()
        bh_row.setSpacing(8)
        b_lbl = QLabel("ปุ่มเสมือน")
        b_lbl.setObjectName("SectionHeading")
        bh_row.addWidget(b_lbl)

        self.combo_buttons = QComboBox()
        self.combo_buttons.setMinimumWidth(140)
        self.combo_buttons.currentIndexChanged.connect(self._on_button_combo_changed)
        bh_row.addWidget(self.combo_buttons, 1)

        self.btn_set_default_focus = QPushButton("ตั้งเป็นปุ่มเริ่มต้น")
        self.btn_set_default_focus.clicked.connect(self._on_set_default_focus_clicked)
        bh_row.addWidget(self.btn_set_default_focus)
        bp_lay.addLayout(bh_row)

        sc_row = QHBoxLayout()
        sc_row.setSpacing(5)
        sc_lbl = QLabel("ปุ่มลัด (เลือกได้หลายปุ่ม):")
        sc_lbl.setObjectName("MutedText")
        sc_row.addWidget(sc_lbl)

        self.btn_shortcut_toggles: Dict[str, QPushButton] = {}
        for sc_key in NON_NONE_SHORTCUTS:
            tbtn = QPushButton(sc_key)
            tbtn.setCheckable(True)
            tbtn.setMinimumWidth(36)
            tbtn.setMaximumWidth(74)
            tbtn.setCursor(Qt.CursorShape.PointingHandCursor)
            tbtn.clicked.connect(lambda _checked=False, k=sc_key: self._on_button_shortcut_toggled(k))
            self.btn_shortcut_toggles[sc_key] = tbtn
            sc_row.addWidget(tbtn)

        self.btn_shortcuts_clear = QPushButton("ล้าง")
        self.btn_shortcuts_clear.setCursor(Qt.CursorShape.PointingHandCursor)
        self.btn_shortcuts_clear.clicked.connect(self._on_button_shortcuts_clear)
        sc_row.addWidget(self.btn_shortcuts_clear)
        sc_row.addStretch(1)
        bp_lay.addLayout(sc_row)

        self.lbl_btn_shared_warn = QLabel("")
        self.lbl_btn_shared_warn.setStyleSheet("color: #BAE6FD; font-size: 11px;")
        self.lbl_btn_shared_warn.setWordWrap(True)
        self.lbl_btn_shared_warn.setVisible(False)
        bp_lay.addWidget(self.lbl_btn_shared_warn)

        grp_row = QHBoxLayout()
        grp_row.setSpacing(6)
        grp_lbl = QLabel("ชุดปุ่ม (วง):")
        grp_lbl.setObjectName("MutedText")
        grp_row.addWidget(grp_lbl)

        self.btn_nav_group_1 = QPushButton("วง 1")
        self.btn_nav_group_1.setCheckable(True)
        self.btn_nav_group_1.setCursor(Qt.CursorShape.PointingHandCursor)
        self.btn_nav_group_1.clicked.connect(lambda: self._on_button_nav_group_clicked(1))
        grp_row.addWidget(self.btn_nav_group_1)

        self.btn_nav_group_2 = QPushButton("วง 2")
        self.btn_nav_group_2.setCheckable(True)
        self.btn_nav_group_2.setCursor(Qt.CursorShape.PointingHandCursor)
        self.btn_nav_group_2.clicked.connect(lambda: self._on_button_nav_group_clicked(2))
        grp_row.addWidget(self.btn_nav_group_2)

        self.btn_test_switch_group = QPushButton("สลับวงตอนนี้")
        self.btn_test_switch_group.setCursor(Qt.CursorShape.PointingHandCursor)
        self.btn_test_switch_group.clicked.connect(lambda: self._switch_nav_group(None, True))
        grp_row.addWidget(self.btn_test_switch_group)
        grp_row.addStretch(1)
        bp_lay.addLayout(grp_row)

        gsw_row = QHBoxLayout()
        gsw_row.setSpacing(5)
        gsw_lbl = QLabel("ปุ่มสลับวง (1↔2):")
        gsw_lbl.setObjectName("MutedText")
        gsw_row.addWidget(gsw_lbl)

        self.btn_gsw_toggles: Dict[str, QPushButton] = {}
        for sc_key in NON_NONE_SHORTCUTS:
            gbtn = QPushButton(sc_key)
            gbtn.setCheckable(True)
            gbtn.setMinimumWidth(36)
            gbtn.setMaximumWidth(64)
            gbtn.setCursor(Qt.CursorShape.PointingHandCursor)
            gbtn.clicked.connect(lambda _checked=False, k=sc_key: self._on_group_switch_key_toggled(k))
            self.btn_gsw_toggles[sc_key] = gbtn
            gsw_row.addWidget(gbtn)

        self.btn_gsw_clear = QPushButton("ล้าง")
        self.btn_gsw_clear.setCursor(Qt.CursorShape.PointingHandCursor)
        self.btn_gsw_clear.clicked.connect(self._on_group_switch_keys_clear)
        gsw_row.addWidget(self.btn_gsw_clear)
        gsw_row.addStretch(1)
        bp_lay.addLayout(gsw_row)

        self.lbl_gsw_hint = QLabel("")
        self.lbl_gsw_hint.setStyleSheet("color: #94A0B4; font-size: 11px;")
        self.lbl_gsw_hint.setWordWrap(True)
        self.lbl_gsw_hint.setVisible(False)
        bp_lay.addWidget(self.lbl_gsw_hint)

        lock_row = QHBoxLayout()
        lock_row.setSpacing(10)
        self.chk_btn_shortcut_only = QCheckBox("กดได้เฉพาะปุ่มลัด (ข้ามปุ่มนี้ตอนเลื่อน D-pad / อนาล็อก และไม่เลือกอัตโนมัติ)")
        self.chk_btn_shortcut_only.stateChanged.connect(self._on_button_shortcut_only_toggled)
        lock_row.addWidget(self.chk_btn_shortcut_only, 1)
        bp_lay.addLayout(lock_row)

        self.lbl_btn_lock_warn = QLabel("⚠ ยังไม่ได้ตั้งปุ่มลัด — ปุ่มนี้จะกดไม่ได้จนกว่าจะเลือกปุ่มลัดด้านบน")
        self.lbl_btn_lock_warn.setStyleSheet("color: #FCD385; font-size: 11px;")
        self.lbl_btn_lock_warn.setWordWrap(True)
        self.lbl_btn_lock_warn.setVisible(False)
        bp_lay.addWidget(self.lbl_btn_lock_warn)

        self.editor_stack.addWidget(self.button_panel)
        lay.addWidget(self.editor_stack)
        _set_segment_active(self.btn_ed_scroll, True)
        _set_segment_active(self.btn_ed_match, False)
        _set_segment_active(self.btn_ed_button, False)

        # Single flat hairline-bordered live readout panel
        panel = QFrame()
        panel.setObjectName("SurfacePanel")
        grid = QGridLayout(panel)
        grid.setContentsMargins(14, 10, 14, 10)
        grid.setHorizontalSpacing(20)
        grid.setVerticalSpacing(4)

        def _add_row(col: int, row: int, label: str) -> QLabel:
            lbl = QLabel(label)
            lbl.setObjectName("MutedText")
            val = QLabel("-")
            val.setObjectName("MonoMetric")
            grid.addWidget(lbl, row * 2, col)
            grid.addWidget(val, row * 2 + 1, col)
            return val

        self.val_gamepad = _add_row(0, 0, "จอยคอนโทรลเลอร์")
        self.val_axes = _add_row(1, 0, "แกนอนาล็อก (L / R)")
        self.val_target = _add_row(0, 1, "เป้าหมายปัจจุบัน")
        self.val_match = _add_row(1, 1, "ผลจับคู่หน้าจอล่าสุด")
        grid.setColumnStretch(0, 1)
        grid.setColumnStretch(1, 1)
        lay.addWidget(panel)

        cheat = QLabel(
            "D-Pad / อนาล็อกซ้าย เลื่อนโฟกัส · A ตกลง · อนาล็อกขวา / LT-RT เลื่อนโซนเมนู · "
            "Select / R3 สลับเคอร์เซอร์ · F8 หรือ Select + Start พัก/เปิด · F9 สแกน AI"
        )
        cheat.setObjectName("MutedText")
        cheat.setWordWrap(True)
        lay.addWidget(cheat)

        return page

    def _build_settings_page(self) -> QWidget:
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        inner = QWidget()
        lay = QVBoxLayout(inner)
        lay.setContentsMargins(0, 0, 8, 8)
        lay.setSpacing(14)

        panel = QFrame()
        panel.setObjectName("SurfacePanel")
        p_lay = QVBoxLayout(panel)
        p_lay.setContentsMargins(18, 16, 18, 16)
        p_lay.setSpacing(12)

        # Glyph style + Scroll style side-by-side
        row_styles = QHBoxLayout()
        row_styles.setSpacing(16)

        g_col = QVBoxLayout()
        g_col.setSpacing(6)
        gl = QLabel("สัญลักษณ์ปุ่มจอย")
        gl.setObjectName("SectionHeading")
        g_col.addWidget(gl)
        g_wrap = QFrame()
        g_wrap.setObjectName("SegmentWrap")
        gw = QHBoxLayout(g_wrap)
        gw.setContentsMargins(3, 3, 3, 3)
        gw.setSpacing(3)
        self.btn_glyph_xbox = QPushButton("Xbox")
        self.btn_glyph_ps = QPushButton("PS")
        self.btn_glyph_nin = QPushButton("Switch")
        for b, key in (
            (self.btn_glyph_xbox, "xbox"),
            (self.btn_glyph_ps, "playstation"),
            (self.btn_glyph_nin, "nintendo"),
        ):
            b.setObjectName("SegmentButton")
            b.clicked.connect(lambda _c=False, k=key: self._set_glyph_style(k))
            gw.addWidget(b)
        g_col.addWidget(g_wrap)
        row_styles.addLayout(g_col, 1)

        s_col = QVBoxLayout()
        s_col.setSpacing(6)
        sl = QLabel("รูปแบบการเลื่อนหน้าจอ (LT / RT / อนาล็อกขวา)")
        sl.setObjectName("SectionHeading")
        s_col.addWidget(sl)
        s_wrap = QFrame()
        s_wrap.setObjectName("SegmentWrap")
        sw = QHBoxLayout(s_wrap)
        sw.setContentsMargins(3, 3, 3, 3)
        sw.setSpacing(3)
        self.btn_scroll_drag = QPushButton("ลากปัดนิ้ว")
        self.btn_scroll_wheel = QPushButton("ลูกกลิ้งเมาส์")
        for b, key in ((self.btn_scroll_drag, "drag"), (self.btn_scroll_wheel, "wheel")):
            b.setObjectName("SegmentButton")
            b.clicked.connect(lambda _c=False, k=key: self._set_scroll_style(k))
            sw.addWidget(b)
        s_col.addWidget(s_wrap)
        row_styles.addLayout(s_col, 1)
        p_lay.addLayout(row_styles)

        p_lay.addWidget(_make_hairline())

        # Checkboxes in 2 columns
        chk_grid = QGridLayout()
        chk_grid.setHorizontalSpacing(18)
        chk_grid.setVerticalSpacing(8)
        self.chk_wrap = QCheckBox("วนลูปเมื่อสุดขอบ (ปิดไว้เพื่อปัดเลื่อนอัตโนมัติ)")
        self.chk_frames = QCheckBox("แสดงกรอบปุ่มทั้งหมดจางๆ")
        self.chk_show_scroll_zones = QCheckBox("แสดงกรอบโซนเลื่อนบนโอเวอร์เลย์")
        self.chk_return_cursor = QCheckBox("คืนตำแหน่งเมาส์เดิมหลังคลิก")
        self.chk_rumble = QCheckBox("เปิดระบบสั่นจอยเมื่อกดยืนยัน")
        self.chk_auto_match = QCheckBox("จำหน้าจออัตโนมัติแบบออฟไลน์")
        self.chk_live_preview = QCheckBox("แสดงภาพตัวอย่างสดในหน้าต่างหลัก")
        self.chk_tray = QCheckBox("ย่อลงถาดระบบเมื่อกดปิดหน้าต่าง")
        for chk in (
            self.chk_wrap,
            self.chk_frames,
            self.chk_show_scroll_zones,
            self.chk_return_cursor,
            self.chk_rumble,
            self.chk_auto_match,
            self.chk_live_preview,
            self.chk_tray,
        ):
            chk.stateChanged.connect(self._on_pref_changed)
        chk_grid.addWidget(self.chk_wrap, 0, 0)
        chk_grid.addWidget(self.chk_frames, 0, 1)
        chk_grid.addWidget(self.chk_show_scroll_zones, 1, 0)
        chk_grid.addWidget(self.chk_return_cursor, 1, 1)
        chk_grid.addWidget(self.chk_rumble, 2, 0)
        chk_grid.addWidget(self.chk_auto_match, 2, 1)
        chk_grid.addWidget(self.chk_live_preview, 3, 0)
        chk_grid.addWidget(self.chk_tray, 3, 1)
        p_lay.addLayout(chk_grid)

        p_lay.addWidget(_make_hairline())

        # Sliders in grid
        sl_grid = QGridLayout()
        sl_grid.setHorizontalSpacing(22)
        sl_grid.setVerticalSpacing(10)

        def _add_slider(col: int, row: int, title: str, lo: int, hi: int) -> Tuple[QSlider, QLabel]:
            box = QVBoxLayout()
            box.setSpacing(4)
            hdr = QHBoxLayout()
            t = QLabel(title)
            t.setObjectName("MutedText")
            v = QLabel("")
            v.setObjectName("MonoMetric")
            hdr.addWidget(t, 1)
            hdr.addWidget(v)
            box.addLayout(hdr)
            sld = QSlider(Qt.Orientation.Horizontal)
            sld.setRange(lo, hi)
            sld.valueChanged.connect(self._on_pref_changed)
            box.addWidget(sld)
            sl_grid.addLayout(box, row, col)
            return sld, v

        self.sld_deadzone, self.lbl_deadzone_val = _add_slider(0, 0, "Deadzone อนาล็อก", 8, 55)
        self.sld_repeat, self.lbl_repeat_val = _add_slider(1, 0, "ความถี่กดซ้ำ D-Pad", 80, 400)
        self.sld_cursor, self.lbl_cursor_val = _add_slider(0, 1, "ความเร็วเคอร์เซอร์", 4, 36)
        self.sld_threshold, self.lbl_threshold_val = _add_slider(1, 1, "ความเหมือนขั้นต่ำสำหรับสลับหน้า", 60, 95)
        self.sld_match_interval, self.lbl_match_interval_val = _add_slider(
            0, 2, "ความถี่จับคู่หน้าจอ (ยิ่งมากยิ่งประหยัดเครื่อง)", 250, 2000
        )
        self.sld_match_interval.setSingleStep(50)
        self.sld_match_interval.setPageStep(100)
        p_lay.addLayout(sl_grid)

        p_lay.addWidget(_make_hairline())

        # Optional AI server URL
        lbl_url = QLabel("ลิงก์เว็บ FGOCON สำหรับสแกน AI (ไม่บังคับ)")
        lbl_url.setObjectName("SectionHeading")
        p_lay.addWidget(lbl_url)

        url_row = QHBoxLayout()
        url_row.setSpacing(8)
        self.edit_server_url = QLineEdit()
        self.edit_server_url.setPlaceholderText("https://your-padgrid-app.run.app หรือ http://127.0.0.1:3000")
        btn_save_url = QPushButton("บันทึก")
        btn_save_url.clicked.connect(self._save_server_url)
        url_row.addWidget(self.edit_server_url, 1)
        url_row.addWidget(btn_save_url)
        p_lay.addLayout(url_row)

        url_note = QLabel(
            "ส่งภาพเฉพาะตอนกด F9 หรือปุ่มสแกน รองรับ https:// (หรือ http://127.0.0.1 / localhost เฉพาะเซิร์ฟเวอร์ในเครื่องนี้) "
            "คีย์ API อยู่ฝั่งเซิร์ฟเวอร์เท่านั้น"
        )
        url_note.setObjectName("MutedText")
        url_note.setWordWrap(True)
        p_lay.addWidget(url_note)

        lay.addWidget(panel)

        win_note = QLabel(
            "ข้อควรทราบสำหรับ Windows: ตั้งเกมหรือโปรแกรมจำลองเป็นโหมด Windowed หรือ Borderless Fullscreen เพื่อให้เห็นโอเวอร์เลย์ "
            "และหากเกมรันด้วยสิทธิ์ Administrator ให้คลิกขวาเปิด FGOCON แบบ Run as administrator เพื่อให้คลิกทำงานได้"
        )
        win_note.setObjectName("MutedText")
        win_note.setWordWrap(True)
        lay.addWidget(win_note)
        lay.addStretch(1)

        scroll.setWidget(inner)
        return scroll

    def _setup_tray(self) -> None:
        if not QSystemTrayIcon.isSystemTrayAvailable():
            self.tray = None
            return
        self.tray = QSystemTrayIcon(build_app_icon(active=False), self)
        self.tray.setToolTip("FGOCON")
        self._tray_menu = QMenu(self)
        act_show = QAction("เปิดหน้าต่าง FGOCON", self)
        act_show.triggered.connect(self._restore_from_tray)
        self.act_tray_toggle = QAction("เริ่มโอเวอร์เลย์ (F8)", self)
        self.act_tray_toggle.triggered.connect(self.toggle_overlay)
        act_mode = QAction("สลับโหมดนำทาง / เคอร์เซอร์ (F10)", self)
        act_mode.triggered.connect(self.toggle_cursor_mode)
        act_scan = QAction("สแกนหน้าจอด้วย AI (F9)", self)
        act_scan.triggered.connect(self.trigger_ai_scan)
        act_quit = QAction("ออกจากโปรแกรม", self)
        act_quit.triggered.connect(self._quit_app)
        self._tray_menu.addAction(act_show)
        self._tray_menu.addSeparator()
        self._tray_menu.addAction(self.act_tray_toggle)
        self._tray_menu.addAction(act_mode)
        self._tray_menu.addAction(act_scan)
        self._tray_menu.addSeparator()
        self._tray_menu.addAction(act_quit)
        self.tray.setContextMenu(self._tray_menu)
        self.tray.activated.connect(self._on_tray_activated)
        self.tray.show()

    def _on_tray_activated(self, reason) -> None:
        if reason in (
            QSystemTrayIcon.ActivationReason.Trigger,
            QSystemTrayIcon.ActivationReason.DoubleClick,
        ):
            self._restore_from_tray()

    def _restore_from_tray(self) -> None:
        self.showNormal()
        self.raise_()
        self.activateWindow()

    def _quit_app(self) -> None:
        self._quitting = True
        self.close()

    # ---------- Window Events & Hotkeys ----------

    def nativeEvent(self, eventType, message):
        try:
            hid = parse_hotkey_message(bytes(eventType), int(message))
        except Exception:
            hid = None
        if hid == HOTKEY_TOGGLE_OVERLAY:
            self.toggle_overlay()
            return True, 0
        if hid == HOTKEY_SCAN_AI:
            self.trigger_ai_scan()
            return True, 0
        if hid == HOTKEY_TOGGLE_MODE:
            self.toggle_cursor_mode()
            return True, 0
        return super().nativeEvent(eventType, message)

    def changeEvent(self, event) -> None:
        super().changeEvent(event)
        if event.type() == QEvent.Type.WindowStateChange and hasattr(self, "match_worker"):
            self._sync_match_worker()

    def closeEvent(self, event: QCloseEvent) -> None:
        if self.prefs.minimize_to_tray and not self._quitting and self.tray is not None:
            event.ignore()
            self.hide()
            self._sync_match_worker()
            self.tray.showMessage(
                "FGOCON",
                "ยังทำงานอยู่ในถาดระบบ กด F8 เพื่อเปิดหรือพักโอเวอร์เลย์",
                QSystemTrayIcon.MessageIcon.NoIcon,
                1800,
            )
            return

        self._gp_timer.stop()
        self._win_timer.stop()
        self.match_worker.close()
        unregister_global_hotkeys(int(self.winId()))
        self.overlay.close()
        self.gamepad.close()
        self.capturer.close()
        self.dispatcher.close()
        if self.tray is not None:
            self.tray.hide()
        self._save_state()
        event.accept()

    # ---------- UI Actions ----------

    def _switch_tab(self, index: int) -> None:
        self.stack.setCurrentIndex(index)
        _set_segment_active(self.btn_tab_overview, index == 0)
        _set_segment_active(self.btn_tab_settings, index == 1)
        if hasattr(self, "match_worker"):
            self._sync_match_worker()

    def _set_editor_tab(self, idx: int) -> None:
        self.editor_stack.setCurrentIndex(idx)
        _set_segment_active(self.btn_ed_scroll, idx == 0)
        _set_segment_active(self.btn_ed_match, idx == 1)
        _set_segment_active(self.btn_ed_button, idx == 2)

    def _set_preview_tool(self, mode: str) -> None:
        valid = ("view", "draw_scroll", "draw_roi_include", "draw_roi_ignore")
        self.preview_tool = mode if mode in valid else "view"
        _set_segment_active(self.btn_tool_view, self.preview_tool == "view")
        _set_segment_active(self.btn_tool_draw_scroll, self.preview_tool == "draw_scroll")
        _set_segment_active(self.btn_tool_roi_inc, self.preview_tool == "draw_roi_include")
        _set_segment_active(self.btn_tool_roi_ign, self.preview_tool == "draw_roi_ignore")
        if self.preview_tool in ("draw_roi_include", "draw_roi_ignore"):
            self._set_editor_tab(1)
        elif self.preview_tool == "draw_scroll":
            self._set_editor_tab(0)
        self.preview.set_scroll_ui(
            self.preview_tool,
            self.selected_scroll_zone_id,
            self.prefs.show_scroll_zones,
            self.selected_match_region_id,
            True,
        )

    def _request_preview_snapshot(self) -> None:
        if self.target_rect is None:
            self._show_feedback("กรุณาเลือกหน้าต่างเกมก่อนจับภาพนิ่ง", is_error=True)
            return
        self.match_worker.request_snapshot()
        self._show_feedback("อัปเดตภาพตัวอย่างหน้าจอแล้ว", is_error=False)

    def _refresh_scroll_zone_ui(self) -> None:
        scene = self._active_scene()
        zones = scene.scroll_zones if scene else []
        if zones and not any(z.id == self.selected_scroll_zone_id for z in zones):
            self.selected_scroll_zone_id = zones[0].id
        elif not zones:
            self.selected_scroll_zone_id = None

        self._scroll_binding = True
        try:
            self.combo_scroll_zones.clear()
            if not zones:
                self.combo_scroll_zones.addItem("ยังไม่มีโซนเลื่อนในหน้านี้", "")
                self.combo_scroll_zones.setEnabled(False)
                self.edit_zone_label.setText("")
                self.edit_zone_label.setEnabled(False)
                self.btn_test_scroll_neg.setEnabled(False)
                self.btn_test_scroll_pos.setEnabled(False)
                self.btn_del_zone.setEnabled(False)
                self.zone_controls.setEnabled(False)
            else:
                self.combo_scroll_zones.setEnabled(True)
                sel_idx = 0
                for i, z in enumerate(zones):
                    arrow = "↔" if z.axis == "horizontal" else "↕"
                    self.combo_scroll_zones.addItem(f"{arrow} {z.label}", z.id)
                    if z.id == self.selected_scroll_zone_id:
                        sel_idx = i
                self.combo_scroll_zones.setCurrentIndex(sel_idx)
                z = zones[sel_idx]
                self.edit_zone_label.setEnabled(True)
                self.edit_zone_label.setText(z.label)
                self.btn_test_scroll_neg.setEnabled(True)
                self.btn_test_scroll_pos.setEnabled(True)
                self.btn_del_zone.setEnabled(True)
                self.zone_controls.setEnabled(True)

                ax_idx = self.combo_zone_axis.findData(z.axis)
                self.combo_zone_axis.setCurrentIndex(max(0, ax_idx))
                st_idx = self.combo_zone_style.findData(z.style)
                self.combo_zone_style.setCurrentIndex(max(0, st_idx))
                self.chk_zone_invert.setChecked(z.invert)
                self.sld_z_dist.setValue(z.distance_pct)
                self.lbl_z_dist.setText(f"{z.distance_pct}%")
                self.sld_z_dur.setValue(z.duration_ms)
                self.lbl_z_dur.setText(f"{z.duration_ms}ms")
                self.sld_z_steps.setValue(z.wheel_steps)
                self.lbl_z_steps.setText(f"{z.wheel_steps}")
                self.chk_trig_rs.setChecked("right_stick" in z.triggers)
                self.chk_trig_tr.setChecked("triggers" in z.triggers)
                self.chk_trig_bm.setChecked("bumpers" in z.triggers)
                self.chk_trig_edge.setChecked("edge" in z.triggers)

                if z.axis == "horizontal":
                    self.btn_test_scroll_neg.setText("ทดสอบซ้าย")
                    self.btn_test_scroll_pos.setText("ทดสอบขวา")
                else:
                    self.btn_test_scroll_neg.setText("ทดสอบขึ้น")
                    self.btn_test_scroll_pos.setText("ทดสอบลง")
        finally:
            self._scroll_binding = False

        _set_segment_active(self.btn_tool_view, self.preview_tool == "view")
        _set_segment_active(self.btn_tool_draw_scroll, self.preview_tool == "draw_scroll")
        _set_segment_active(self.btn_tool_roi_inc, self.preview_tool == "draw_roi_include")
        _set_segment_active(self.btn_tool_roi_ign, self.preview_tool == "draw_roi_ignore")
        self._refresh_match_region_ui()
        self._refresh_button_props_ui()

    def _selected_match_region(self) -> Optional[MatchRegion]:
        scene = self._active_scene()
        if scene is None or not self.selected_match_region_id:
            return None
        return next((r for r in scene.match_regions if r.id == self.selected_match_region_id), None)

    def _capture_patch_for_box(self, box: Box2D) -> Optional[RegionPatch]:
        if self.target_rect is not None:
            frame = self.capturer.capture_rect(self.target_rect)
            if frame is not None and frame.image is not None:
                patch = extract_patch_from_pil(frame.image, box)
                if patch is not None:
                    self.preview.set_thumbnail_from_pil(frame.image)
                    return patch
        return self.preview.extract_patch_from_thumbnail(box)

    def _refresh_match_region_ui(self) -> None:
        scene = self._active_scene()
        regions = scene.match_regions if scene else []
        if regions and not any(r.id == self.selected_match_region_id for r in regions):
            self.selected_match_region_id = regions[0].id
        elif not regions:
            self.selected_match_region_id = None

        self._roi_binding = True
        try:
            self.chk_scene_auto_match.setEnabled(scene is not None)
            self.chk_scene_auto_match.setChecked(bool(scene.auto_match_enabled) if scene else True)
            self.combo_match_regions.clear()
            if not regions:
                self.combo_match_regions.addItem("ยังไม่มีกรอบตรวจจับเฉพาะจุด (เทียบทั้งจอ)", "")
                self.combo_match_regions.setEnabled(False)
                self.edit_region_label.setText("")
                self.edit_region_label.setEnabled(False)
                self.combo_region_mode.setEnabled(False)
                self.btn_del_region.setEnabled(False)
            else:
                self.combo_match_regions.setEnabled(True)
                sel_idx = 0
                for i, r in enumerate(regions):
                    prefix = "◎" if r.mode == "include" else "⊘"
                    patch_tag = " · พร้อม" if (r.mode == "include" and r.patch is not None) else ""
                    self.combo_match_regions.addItem(f"{prefix} {r.label}{patch_tag}", r.id)
                    if r.id == self.selected_match_region_id:
                        sel_idx = i
                self.combo_match_regions.setCurrentIndex(sel_idx)
                r = regions[sel_idx]
                self.edit_region_label.setEnabled(True)
                self.edit_region_label.setText(r.label)
                self.combo_region_mode.setEnabled(True)
                m_idx = self.combo_region_mode.findData(r.mode)
                self.combo_region_mode.setCurrentIndex(max(0, m_idx))
                self.btn_del_region.setEnabled(True)
        finally:
            self._roi_binding = False

        self.preview.set_scroll_ui(
            self.preview_tool,
            self.selected_scroll_zone_id,
            self.prefs.show_scroll_zones,
            self.selected_match_region_id,
            True,
        )

        if hasattr(self, "lbl_transition_summary"):
            prof = self._active_profile()
            all_scenes = prof.scenes if prof is not None else []
            links = get_scene_transition_links(scene, all_scenes)
            if not links:
                self.lbl_transition_summary.setText(
                    "หน้าที่เชื่อมไปได้: ยังไม่ได้เชื่อม (ค้นหาทั้งโปรไฟล์)"
                )
            else:
                preview_names = ", ".join(lk.target_name for lk in links[:4])
                if len(links) > 4:
                    preview_names += f" +{len(links) - 4}"
                self.lbl_transition_summary.setText(
                    f"หน้าที่เชื่อมไปได้ ({len(links)}): {preview_names}"
                )

    def _open_transition_dialog(self) -> None:
        prof = self._active_profile()
        if prof is None or not prof.scenes:
            self._show_feedback("ยังไม่มีหน้าจอในโปรไฟล์", is_error=True)
            return

        def _on_changed() -> None:
            prof.updated_at = int(time.time() * 1000)
            self._save_state()
            self._refresh_match_region_ui()
            self._sync_match_worker()

        dlg = TransitionDialog(
            scenes=prof.scenes,
            active_scene_id=self.active_scene_id or "",
            on_select_scene=self._select_scene_by_id,
            on_changed=_on_changed,
            parent=self,
        )
        dlg.exec()

    def _on_scene_auto_match_toggled(self) -> None:
        if self._roi_binding:
            return
        scene = self._active_scene()
        prof = self._active_profile()
        if scene is None or prof is None:
            return
        scene.auto_match_enabled = self.chk_scene_auto_match.isChecked()
        prof.updated_at = int(time.time() * 1000)
        self._save_state()
        self._sync_match_worker()
        status = "เปิด" if scene.auto_match_enabled else "ปิด"
        self._show_feedback(f'{status}ตรวจจับอัตโนมัติในหน้า "{scene.name}" แล้ว', is_error=False)

    def _add_default_match_region(self, mode: str) -> None:
        scene = self._active_scene()
        if scene is None:
            self._show_feedback("กรุณาเลือกหรือนำเข้าโปรไฟล์ก่อนเพิ่มกรอบ", is_error=True)
            return
        if len(scene.match_regions) >= MAX_MATCH_REGIONS:
            self._show_feedback(f"เพิ่มกรอบตรวจจับได้สูงสุด {MAX_MATCH_REGIONS} กรอบต่อหน้า", is_error=True)
            return
        box = Box2D(ymin=20, xmin=770, ymax=220, xmax=990) if mode == "include" else Box2D(ymin=200, xmin=120, ymax=560, xmax=760)
        self._create_match_region(mode, box)

    def _on_match_region_created(self, mode: str, box: Box2D) -> None:
        self._create_match_region(mode, box)
        self._set_preview_tool("view")

    def _create_match_region(self, mode: str, box: Box2D) -> None:
        scene = self._active_scene()
        prof = self._active_profile()
        if scene is None or prof is None:
            return
        if len(scene.match_regions) >= MAX_MATCH_REGIONS:
            self._show_feedback(f"เพิ่มกรอบตรวจจับได้สูงสุด {MAX_MATCH_REGIONS} กรอบต่อหน้า", is_error=True)
            return
        idx = len(scene.match_regions) + 1
        label = f"จุดตรวจ {idx}" if mode == "include" else f"ละเว้น {idx}"
        patch = self._capture_patch_for_box(box) if mode == "include" else None
        reg = MatchRegion(
            id=f"roi_{uuid.uuid4().hex[:8]}",
            label=label,
            mode="ignore" if mode == "ignore" else "include",
            box=box,
            patch=patch,
        )
        scene.match_regions.append(reg)
        prof.updated_at = int(time.time() * 1000)
        self.selected_match_region_id = reg.id
        self._set_editor_tab(1)
        self._save_state()
        self._refresh_match_region_ui()
        self._sync_match_worker()
        if mode == "include" and patch is None:
            self._show_feedback(
                f'เพิ่ม "{reg.label}" แล้ว (เลือกหน้าต่างเกมแล้วกดเก็บลายนิ้วมือใหม่เพื่อเก็บแพตช์)',
                is_error=False,
            )
        else:
            self._show_feedback(f'เพิ่ม "{reg.label}" แล้ว', is_error=False)

    def _refresh_button_props_ui(self) -> None:
        if not hasattr(self, "combo_buttons"):
            return
        scene = self._active_scene()
        buttons = scene.buttons if scene else []
        self._btn_binding = True
        try:
            self.combo_buttons.clear()
            if not buttons:
                self.combo_buttons.addItem("ยังไม่มีปุ่มเสมือนในหน้านี้", "")
                self.combo_buttons.setEnabled(False)
                for tb in self.btn_shortcut_toggles.values():
                    tb.setEnabled(False)
                    tb.setChecked(False)
                    _set_segment_active(tb, False)
                self.btn_shortcuts_clear.setEnabled(False)
                self.btn_nav_group_1.setEnabled(False)
                self.btn_nav_group_2.setEnabled(False)
                self.btn_test_switch_group.setEnabled(False)
                for gb in self.btn_gsw_toggles.values():
                    gb.setEnabled(False)
                    gb.setChecked(False)
                    _set_segment_active(gb, False)
                self.btn_gsw_clear.setEnabled(False)
                self.lbl_gsw_hint.setVisible(False)
                self.lbl_btn_shared_warn.setVisible(False)
                self.chk_btn_shortcut_only.setEnabled(False)
                self.chk_btn_shortcut_only.setChecked(False)
                self.btn_set_default_focus.setEnabled(False)
                self.btn_set_default_focus.setText("ตั้งเป็นปุ่มเริ่มต้น")
                self.lbl_btn_lock_warn.setVisible(False)
                return

            has_two = scene_has_two_groups(buttons)
            self.combo_buttons.setEnabled(True)
            sel_idx = 0
            for i, b in enumerate(buttons):
                tags: List[str] = []
                if scene.default_focus_id == b.id and not b.shortcut_only:
                    tags.append("★ เริ่มต้น")
                if b.shortcut_only:
                    tags.append("ล็อก")
                elif has_two or get_button_nav_group(b) == 2:
                    tags.append(f"วง{get_button_nav_group(b)}")
                b_scs = get_button_shortcuts(b)
                if b_scs:
                    tags.append(" · ".join(b_scs))
                suffix = f" ({' | '.join(tags)})" if tags else ""
                self.combo_buttons.addItem(f"{b.label}{suffix}", b.id)
                if b.id == self.focused_button_id:
                    sel_idx = i

            self.combo_buttons.setCurrentIndex(sel_idx)
            btn = buttons[sel_idx]
            if self.focused_button_id is None and not btn.shortcut_only:
                self.focused_button_id = btn.id
            active_scs = set(get_button_shortcuts(btn))
            shared_lines: List[str] = []
            for sc_key, tb in self.btn_shortcut_toggles.items():
                is_on = sc_key in active_scs
                other_names = [
                    o.label for o in buttons if o.id != btn.id and button_has_shortcut(o, sc_key)
                ]
                tb.setEnabled(True)
                tb.setChecked(is_on)
                tb.setText(f"{sc_key}*" if other_names else sc_key)
                _set_segment_active(tb, is_on)
                if is_on and other_names:
                    shared_lines.append(
                        f"{sc_key} แชร์ร่วมกับ: {', '.join(other_names)} (กดพร้อมกัน {len(other_names) + 1} จุด)"
                    )
            self.btn_shortcuts_clear.setEnabled(len(active_scs) > 0)
            if shared_lines:
                self.lbl_btn_shared_warn.setText(" • ".join(shared_lines))
                self.lbl_btn_shared_warn.setVisible(True)
            else:
                self.lbl_btn_shared_warn.setVisible(False)

            btn_grp = get_button_nav_group(btn)
            self.btn_nav_group_1.setEnabled(not btn.shortcut_only)
            self.btn_nav_group_2.setEnabled(not btn.shortcut_only)
            self.btn_nav_group_1.setChecked(not btn.shortcut_only and btn_grp == 1)
            self.btn_nav_group_2.setChecked(not btn.shortcut_only and btn_grp == 2)
            _set_segment_active(self.btn_nav_group_1, not btn.shortcut_only and btn_grp == 1)
            _set_segment_active(self.btn_nav_group_2, not btn.shortcut_only and btn_grp == 2)
            self.btn_test_switch_group.setEnabled(has_two)
            self.btn_test_switch_group.setText(f"สลับไปวง {2 if self.active_nav_group == 1 else 1}")

            gsw_set = set(scene.group_switch_keys or ())
            for sc_key, gb in self.btn_gsw_toggles.items():
                is_on = sc_key in gsw_set
                gb.setEnabled(True)
                gb.setChecked(is_on)
                _set_segment_active(gb, is_on)
            self.btn_gsw_clear.setEnabled(len(gsw_set) > 0)
            overlapping = [
                k for k in (scene.group_switch_keys or ())
                if any(button_has_shortcut(b, k) for b in buttons)
            ]
            if overlapping:
                self.lbl_gsw_hint.setText(
                    f"คีย์ {', '.join(overlapping)} ผูกกับปุ่มบนหน้าจอด้วย — จะกดปุ่มบนจอก่อนแล้วค่อยสลับวง"
                )
                self.lbl_gsw_hint.setVisible(True)
            else:
                self.lbl_gsw_hint.setVisible(False)

            self.chk_btn_shortcut_only.setEnabled(True)
            self.chk_btn_shortcut_only.setChecked(bool(btn.shortcut_only))

            is_default = (scene.default_focus_id == btn.id) and (not btn.shortcut_only)
            if btn.shortcut_only:
                self.btn_set_default_focus.setEnabled(False)
                self.btn_set_default_focus.setText("ปุ่มที่ล็อกตั้งเริ่มต้นไม่ได้")
            elif is_default:
                self.btn_set_default_focus.setEnabled(True)
                self.btn_set_default_focus.setText("★ เป็นปุ่มเริ่มต้นแล้ว")
            else:
                self.btn_set_default_focus.setEnabled(True)
                self.btn_set_default_focus.setText("ตั้งเป็นปุ่มเริ่มต้น")

            self.lbl_btn_lock_warn.setVisible(bool(btn.shortcut_only and not active_scs))
        finally:
            self._btn_binding = False

    def _selected_button_for_editor(self) -> Optional[VirtualButton]:
        scene = self._active_scene()
        if scene is None or not scene.buttons:
            return None
        bid = str(self.combo_buttons.currentData() or "") if hasattr(self, "combo_buttons") else ""
        if bid:
            found = next((b for b in scene.buttons if b.id == bid), None)
            if found is not None:
                return found
        return self._focused_button(allow_locked=True)

    def _on_button_combo_changed(self, _idx: int) -> None:
        if self._btn_binding:
            return
        bid = str(self.combo_buttons.currentData() or "")
        if bid:
            self.focused_button_id = bid
            self._refresh_button_props_ui()
            self._sync_overlay_state()
            self._refresh_status_views()

    def _on_button_shortcut_toggled(self, sc_key: str) -> None:
        if self._btn_binding:
            return
        scene = self._active_scene()
        prof = self._active_profile()
        btn = self._selected_button_for_editor()
        if scene is None or prof is None or btn is None:
            return
        cur = get_button_shortcuts(btn)
        if sc_key in cur:
            set_button_shortcuts(btn, [k for k in cur if k != sc_key])
        else:
            # Shared shortcuts allowed: do NOT remove sc_key from other buttons
            set_button_shortcuts(btn, cur + [sc_key])
        prof.updated_at = int(time.time() * 1000)
        self._save_state()
        self._refresh_button_props_ui()
        self._sync_overlay_state()

    def _on_button_shortcuts_clear(self) -> None:
        if self._btn_binding:
            return
        scene = self._active_scene()
        prof = self._active_profile()
        btn = self._selected_button_for_editor()
        if scene is None or prof is None or btn is None:
            return
        set_button_shortcuts(btn, [])
        prof.updated_at = int(time.time() * 1000)
        self._save_state()
        self._refresh_button_props_ui()
        self._sync_overlay_state()

    def _on_button_nav_group_clicked(self, group: int) -> None:
        if self._btn_binding:
            return
        scene = self._active_scene()
        prof = self._active_profile()
        btn = self._selected_button_for_editor()
        if scene is None or prof is None or btn is None or btn.shortcut_only:
            return
        btn.nav_group = 2 if group == 2 else 1
        prof.updated_at = int(time.time() * 1000)
        self._save_state()
        self._refresh_button_props_ui()
        self._sync_overlay_state()
        self._show_feedback(f'ย้าย "{btn.label}" ไปวง {btn.nav_group} แล้ว', is_error=False)

    def _on_group_switch_key_toggled(self, sc_key: str) -> None:
        if self._btn_binding:
            return
        scene = self._active_scene()
        prof = self._active_profile()
        if scene is None or prof is None:
            return
        cur = list(scene.group_switch_keys or [])
        if sc_key in cur:
            cur = [k for k in cur if k != sc_key]
        else:
            cur.append(sc_key)
        scene.group_switch_keys = cur
        prof.updated_at = int(time.time() * 1000)
        self._save_state()
        self._refresh_button_props_ui()
        self._sync_overlay_state()

    def _on_group_switch_keys_clear(self) -> None:
        if self._btn_binding:
            return
        scene = self._active_scene()
        prof = self._active_profile()
        if scene is None or prof is None:
            return
        scene.group_switch_keys = []
        prof.updated_at = int(time.time() * 1000)
        self._save_state()
        self._refresh_button_props_ui()
        self._sync_overlay_state()

    def _on_button_shortcut_only_toggled(self) -> None:
        if self._btn_binding:
            return
        scene = self._active_scene()
        prof = self._active_profile()
        btn = self._selected_button_for_editor()
        if scene is None or prof is None or btn is None:
            return
        locked = self.chk_btn_shortcut_only.isChecked()
        btn.shortcut_only = locked
        if locked and scene.default_focus_id == btn.id:
            nxt = pick_default_button(scene.buttons)
            scene.default_focus_id = nxt.id if nxt else None
        if locked and self.overlay_active and self.focused_button_id == btn.id:
            nxt = pick_default_button(scene.buttons, scene.default_focus_id)
            self.focused_button_id = nxt.id if nxt else None
        prof.updated_at = int(time.time() * 1000)
        self._save_state()
        self._refresh_button_props_ui()
        self._sync_overlay_state()
        all_scs = get_button_shortcuts(btn)
        if locked and not all_scs:
            self._show_feedback(
                f'ล็อก "{btn.label}" แล้ว — กรุณาตั้งปุ่มลัดเพื่อให้ยังกดใช้งานได้',
                is_error=True,
            )
        elif locked:
            self._show_feedback(
                f'ล็อก "{btn.label}" แล้ว (กดได้เฉพาะปุ่มลัด {", ".join(all_scs)})',
                is_error=False,
            )
        else:
            self._show_feedback(f'ปลดล็อก "{btn.label}" กลับเป็นปุ่มปกติแล้ว', is_error=False)

    def _on_set_default_focus_clicked(self) -> None:
        scene = self._active_scene()
        prof = self._active_profile()
        btn = self._selected_button_for_editor()
        if scene is None or prof is None or btn is None:
            return
        if btn.shortcut_only:
            self._show_feedback("ปุ่มที่ล็อกตั้งเป็นปุ่มเริ่มต้นไม่ได้", is_error=True)
            return
        scene.default_focus_id = btn.id
        self.focused_button_id = btn.id
        prof.updated_at = int(time.time() * 1000)
        self._save_state()
        self._refresh_button_props_ui()
        self._sync_overlay_state()
        self._show_feedback(f'ตั้ง "{btn.label}" เป็นปุ่มเริ่มต้นของหน้านี้แล้ว', is_error=False)

    def _on_preview_button_selected(self, btn_id: str) -> None:
        self.focused_button_id = btn_id
        self._set_editor_tab(2)
        self._refresh_button_props_ui()
        self._sync_overlay_state()
        self._refresh_status_views()

    def _on_preview_button_updated(self, btn_id: str, new_box: Box2D, commit: bool) -> None:
        scene = self._active_scene()
        prof = self._active_profile()
        if scene is None or prof is None:
            return
        btn = next((b for b in scene.buttons if b.id == btn_id), None)
        if btn is None:
            return
        btn.box = new_box
        self._sync_overlay_state()
        if commit:
            prof.updated_at = int(time.time() * 1000)
            self._save_state()
            self._sync_match_worker()

    def _on_preview_selection_cycled(self, label: str, idx: int, total: int) -> None:
        self._show_feedback(f"เลือกกรอบ {idx}/{total} · {label}", is_error=False)

    def _on_match_region_selected(self, region_id: str) -> None:
        self.selected_match_region_id = region_id
        self._set_editor_tab(1)
        self._refresh_match_region_ui()

    def _on_match_region_combo_changed(self, idx: int) -> None:
        if self._roi_binding:
            return
        rid = str(self.combo_match_regions.itemData(idx) or "")
        self.selected_match_region_id = rid or None
        self._refresh_match_region_ui()

    def _on_match_region_updated(self, region_id: str, new_box: Box2D, commit: bool) -> None:
        scene = self._active_scene()
        prof = self._active_profile()
        if scene is None or prof is None:
            return
        reg = next((r for r in scene.match_regions if r.id == region_id), None)
        if reg is None:
            return
        reg.box = new_box
        if commit:
            if reg.mode == "include":
                new_patch = self._capture_patch_for_box(new_box)
                if new_patch is not None:
                    reg.patch = new_patch
            prof.updated_at = int(time.time() * 1000)
            self._save_state()
            self._refresh_match_region_ui()
            self._sync_match_worker()

    def _on_match_region_prop_changed(self) -> None:
        if self._roi_binding:
            return
        reg = self._selected_match_region()
        prof = self._active_profile()
        if reg is None or prof is None:
            return
        new_label = self.edit_region_label.text().strip()[:48]
        if new_label:
            reg.label = new_label
        new_mode = str(self.combo_region_mode.currentData() or "include")
        if new_mode != reg.mode:
            reg.mode = new_mode
            reg.patch = self._capture_patch_for_box(reg.box) if new_mode == "include" else None
        prof.updated_at = int(time.time() * 1000)
        self._save_state()
        self._refresh_match_region_ui()
        self._sync_match_worker()

    def _delete_selected_match_region(self) -> None:
        scene = self._active_scene()
        prof = self._active_profile()
        reg = self._selected_match_region()
        if scene is None or prof is None or reg is None:
            return
        scene.match_regions = [r for r in scene.match_regions if r.id != reg.id]
        self.selected_match_region_id = (
            scene.match_regions[0].id if scene.match_regions else None
        )
        prof.updated_at = int(time.time() * 1000)
        self._save_state()
        self._refresh_match_region_ui()
        self._sync_match_worker()
        self._show_feedback(f'ลบกรอบ "{reg.label}" แล้ว', is_error=False)

    def _recapture_scene_match_data(self) -> None:
        scene = self._active_scene()
        prof = self._active_profile()
        if scene is None or prof is None:
            return
        if self.target_rect is None:
            self._show_feedback("กรุณาเลือกหน้าต่างเกมก่อนเก็บลายนิ้วมือใหม่", is_error=True)
            return
        frame = self.capturer.capture_rect(self.target_rect)
        if frame is None or frame.image is None:
            self._show_feedback("จับภาพหน้าต่างเกมไม่สำเร็จ ลองใหม่อีกครั้ง", is_error=True)
            return
        scene.fingerprint = frame.fingerprint
        captured_count = 0
        for r in scene.match_regions:
            if r.mode == "include":
                patch = extract_patch_from_pil(frame.image, r.box)
                if patch is not None:
                    r.patch = patch
                    captured_count += 1
        self.preview.set_thumbnail_from_pil(frame.image)
        prof.updated_at = int(time.time() * 1000)
        self._save_state()
        self._refresh_match_region_ui()
        self._sync_match_worker()
        self._show_feedback(
            f'เก็บลายนิ้วมือ "{scene.name}" แล้ว ({captured_count} กรอบจุดตรวจ)',
            is_error=False,
        )

    def _add_default_scroll_zone(self) -> None:
        scene = self._active_scene()
        if scene is None:
            self._show_feedback("กรุณาเลือกหรือนำเข้าโปรไฟล์ก่อนเพิ่มโซนเลื่อน", is_error=True)
            return
        if len(scene.scroll_zones) >= MAX_SCROLL_ZONES:
            self._show_feedback(f"เพิ่มโซนเลื่อนได้สูงสุด {MAX_SCROLL_ZONES} โซนต่อหน้า", is_error=True)
            return
        box = Box2D(ymin=200, xmin=520, ymax=820, xmax=920)
        self._create_scroll_zone(box)

    def _on_scroll_zone_created(self, box: Box2D) -> None:
        self._create_scroll_zone(box)
        self._set_preview_tool("view")

    def _create_scroll_zone(self, box: Box2D) -> None:
        scene = self._active_scene()
        prof = self._active_profile()
        if scene is None or prof is None:
            return
        if len(scene.scroll_zones) >= MAX_SCROLL_ZONES:
            self._show_feedback(f"เพิ่มโซนเลื่อนได้สูงสุด {MAX_SCROLL_ZONES} โซนต่อหน้า", is_error=True)
            return
        axis = "horizontal" if box.width > box.height * 1.4 else "vertical"
        idx = len(scene.scroll_zones) + 1
        zone = ScrollZone(
            id=f"scroll_{uuid.uuid4().hex[:8]}",
            label=f"โซนเลื่อน {idx}",
            box=box,
            axis=axis,
            style="inherit",
            distance_pct=55,
            duration_ms=180,
            wheel_steps=3,
            invert=False,
            triggers=["right_stick", "triggers", "edge"],
        )
        scene.scroll_zones.append(zone)
        prof.updated_at = int(time.time() * 1000)
        self.selected_scroll_zone_id = zone.id
        self._save_state()
        self._refresh_scroll_zone_ui()
        self._sync_overlay_state()
        self._show_feedback(f'เพิ่ม "{zone.label}" แล้ว', is_error=False)

    def _on_scroll_zone_selected(self, zone_id: str) -> None:
        self.selected_scroll_zone_id = zone_id
        self._refresh_scroll_zone_ui()

    def _on_scroll_zone_combo_changed(self, idx: int) -> None:
        if self._scroll_binding:
            return
        zid = str(self.combo_scroll_zones.itemData(idx) or "")
        self.selected_scroll_zone_id = zid or None
        self._refresh_scroll_zone_ui()

    def _on_scroll_zone_updated(self, zone_id: str, new_box: Box2D, commit: bool) -> None:
        scene = self._active_scene()
        prof = self._active_profile()
        if scene is None or prof is None:
            return
        zone = next((z for z in scene.scroll_zones if z.id == zone_id), None)
        if zone is None:
            return
        zone.box = new_box
        if commit:
            prof.updated_at = int(time.time() * 1000)
            self._save_state()
            self._sync_overlay_state()

    def _on_scroll_zone_prop_changed(self) -> None:
        if self._scroll_binding:
            return
        zone = self._selected_scroll_zone()
        prof = self._active_profile()
        if zone is None or prof is None:
            return
        new_label = self.edit_zone_label.text().strip()[:48]
        if new_label:
            zone.label = new_label
        zone.axis = str(self.combo_zone_axis.currentData() or "vertical")
        zone.style = str(self.combo_zone_style.currentData() or "inherit")
        zone.invert = self.chk_zone_invert.isChecked()
        zone.distance_pct = self.sld_z_dist.value()
        zone.duration_ms = self.sld_z_dur.value()
        zone.wheel_steps = self.sld_z_steps.value()
        self.lbl_z_dist.setText(f"{zone.distance_pct}%")
        self.lbl_z_dur.setText(f"{zone.duration_ms}ms")
        self.lbl_z_steps.setText(f"{zone.wheel_steps}")
        trigs: List[str] = []
        if self.chk_trig_rs.isChecked():
            trigs.append("right_stick")
        if self.chk_trig_tr.isChecked():
            trigs.append("triggers")
        if self.chk_trig_bm.isChecked():
            trigs.append("bumpers")
        if self.chk_trig_edge.isChecked():
            trigs.append("edge")
        zone.triggers = trigs or ["right_stick", "triggers", "edge"]
        prof.updated_at = int(time.time() * 1000)
        self._save_state()
        self._refresh_scroll_zone_ui()
        self._sync_overlay_state()

    def _delete_selected_scroll_zone(self) -> None:
        scene = self._active_scene()
        prof = self._active_profile()
        zone = self._selected_scroll_zone()
        if scene is None or prof is None or zone is None:
            return
        scene.scroll_zones = [z for z in scene.scroll_zones if z.id != zone.id]
        self.selected_scroll_zone_id = (
            scene.scroll_zones[0].id if scene.scroll_zones else None
        )
        prof.updated_at = int(time.time() * 1000)
        self._save_state()
        self._refresh_scroll_zone_ui()
        self._sync_overlay_state()
        self._show_feedback(f'ลบโซนเลื่อน "{zone.label}" แล้ว', is_error=False)

    def _test_selected_scroll(self, scroll_up: bool) -> None:
        zone = self._selected_scroll_zone()
        if zone is None:
            return
        self._dispatch_scroll(scroll_up=scroll_up, strength=1.0, zone_override=zone)
        if zone.axis == "horizontal":
            dtxt = "ซ้าย" if scroll_up else "ขวา"
        else:
            dtxt = "ขึ้น" if scroll_up else "ลง"
        self._show_feedback(f'ทดสอบเลื่อน{dtxt}ในโซน "{zone.label}" แล้ว', is_error=False)

    def _set_input_mode(self, mode: str) -> None:
        self.prefs.input_mode = mode
        self._save_state()
        self._bind_prefs_to_ui()
        if mode == "adb":
            self._refresh_adb_devices()
        self._refresh_status_views()

    def _set_glyph_style(self, style: str) -> None:
        self.prefs.glyph_style = style
        self._save_state()
        self._bind_prefs_to_ui()
        self._sync_overlay_state()

    def _set_scroll_style(self, style: str) -> None:
        self.prefs.scroll_style = style
        self._save_state()
        self._bind_prefs_to_ui()

    def _bind_prefs_to_ui(self) -> None:
        self._binding = True
        try:
            _set_segment_active(self.btn_mode_window, self.prefs.input_mode == "window")
            _set_segment_active(self.btn_mode_adb, self.prefs.input_mode == "adb")
            self.adb_panel.setVisible(self.prefs.input_mode == "adb")

            _set_segment_active(self.btn_glyph_xbox, self.prefs.glyph_style == "xbox")
            _set_segment_active(self.btn_glyph_ps, self.prefs.glyph_style == "playstation")
            _set_segment_active(self.btn_glyph_nin, self.prefs.glyph_style == "nintendo")

            _set_segment_active(self.btn_scroll_drag, self.prefs.scroll_style == "drag")
            _set_segment_active(self.btn_scroll_wheel, self.prefs.scroll_style == "wheel")

            self.chk_wrap.setChecked(self.prefs.wrap_around)
            self.chk_frames.setChecked(self.prefs.show_all_frames)
            self.chk_show_scroll_zones.setChecked(self.prefs.show_scroll_zones)
            self.chk_return_cursor.setChecked(self.prefs.return_cursor)
            self.chk_rumble.setChecked(self.prefs.rumble_enabled)
            self.chk_auto_match.setChecked(self.prefs.auto_match_scene)
            self.chk_live_preview.setChecked(self.prefs.show_live_preview)
            self.chk_tray.setChecked(self.prefs.minimize_to_tray)

            dz_pct = round(self.prefs.deadzone * 100)
            self.sld_deadzone.setValue(dz_pct)
            self.lbl_deadzone_val.setText(f"{dz_pct}%")

            self.sld_repeat.setValue(self.prefs.repeat_ms)
            self.lbl_repeat_val.setText(f"{self.prefs.repeat_ms} ms")

            self.sld_cursor.setValue(self.prefs.cursor_speed)
            self.lbl_cursor_val.setText(str(self.prefs.cursor_speed))

            th_pct = round(self.prefs.match_threshold * 100)
            self.sld_threshold.setValue(th_pct)
            self.lbl_threshold_val.setText(f"{th_pct}%")

            self.sld_match_interval.setValue(self.prefs.match_interval_ms)
            self.lbl_match_interval_val.setText(f"{self.prefs.match_interval_ms} ms")

            if not self.edit_server_url.hasFocus():
                self.edit_server_url.setText(self.prefs.server_url)
        finally:
            self._binding = False

    def _on_pref_changed(self) -> None:
        if self._binding:
            return
        self.prefs.wrap_around = self.chk_wrap.isChecked()
        self.prefs.show_all_frames = self.chk_frames.isChecked()
        self.prefs.show_scroll_zones = self.chk_show_scroll_zones.isChecked()
        self.prefs.return_cursor = self.chk_return_cursor.isChecked()
        self.prefs.rumble_enabled = self.chk_rumble.isChecked()
        self.prefs.auto_match_scene = self.chk_auto_match.isChecked()
        self.prefs.show_live_preview = self.chk_live_preview.isChecked()
        self.prefs.minimize_to_tray = self.chk_tray.isChecked()

        dz = self.sld_deadzone.value()
        self.prefs.deadzone = dz / 100.0
        self.lbl_deadzone_val.setText(f"{dz}%")

        rep = self.sld_repeat.value()
        self.prefs.repeat_ms = rep
        self.lbl_repeat_val.setText(f"{rep} ms")

        spd = self.sld_cursor.value()
        self.prefs.cursor_speed = spd
        self.lbl_cursor_val.setText(str(spd))

        th = self.sld_threshold.value()
        self.prefs.match_threshold = th / 100.0
        self.lbl_threshold_val.setText(f"{th}%")

        mi = self.sld_match_interval.value()
        self.prefs.match_interval_ms = mi
        self.lbl_match_interval_val.setText(f"{mi} ms")

        self._save_state()
        self._refresh_scroll_zone_ui()
        self._sync_overlay_state()
        self._sync_match_worker()

    def _save_server_url(self) -> None:
        raw = self.edit_server_url.text()
        normalized = normalize_server_url(raw)
        if normalized is None:
            self._show_feedback(
                "ลิงก์ไม่ถูกต้อง กรุณาใช้ https:// หรือ http://127.0.0.1 / localhost เท่านั้น",
                is_error=True,
            )
            return
        self.prefs.server_url = normalized
        self.edit_server_url.setText(normalized)
        self._save_state()
        if normalized:
            self._show_feedback("บันทึกลิงก์เซิร์ฟเวอร์สแกน AI แล้ว", is_error=False)
        else:
            self._show_feedback("ล้างลิงก์เซิร์ฟเวอร์สแกน AI แล้ว", is_error=False)

    def _refresh_windows(self) -> None:
        prev_hwnd = self.target_hwnd
        exclude = {int(self.winId())}
        if self.overlay.winId():
            exclude.add(int(self.overlay.winId()))
        windows = enum_windows(exclude)

        self.combo_windows.blockSignals(True)
        self.combo_windows.clear()
        self.combo_windows.addItem("— เลือกหน้าต่างเกม —", 0)
        restore_idx = 0
        for i, win in enumerate(windows, start=1):
            label = f"{win.title} (ย่ออยู่)" if win.minimized else win.title
            self.combo_windows.addItem(label, win.hwnd)
            if win.hwnd == prev_hwnd:
                restore_idx = i
        self.combo_windows.setCurrentIndex(restore_idx)
        self.combo_windows.blockSignals(False)
        if restore_idx == 0:
            self.target_hwnd = 0
            self.target_title = ""
            self.target_rect = None
            self.overlay.sync_geometry(None)

    def _on_window_selected(self, idx: int) -> None:
        hwnd = int(self.combo_windows.itemData(idx) or 0)
        self.target_hwnd = hwnd
        self.target_title = self.combo_windows.itemText(idx) if hwnd else ""
        self._pending_scene_id = None
        self._pending_count = 0
        self.preview.clear_thumbnail()
        self._track_target_window()
        self._refresh_status_views()
        self._sync_match_worker()

    def _refresh_adb_devices(self) -> None:
        devices, err = list_adb_devices()
        self.combo_adb.blockSignals(True)
        self.combo_adb.clear()
        if not devices:
            self.combo_adb.addItem("— ไม่พบอุปกรณ์ ADB —", "")
        else:
            restore_idx = 0
            for i, serial in enumerate(devices):
                self.combo_adb.addItem(serial, serial)
                if serial == self.prefs.adb_serial:
                    restore_idx = i
            self.combo_adb.setCurrentIndex(restore_idx)
            self.prefs.adb_serial = devices[restore_idx]
            self.adb_size = get_adb_screen_size(self.prefs.adb_serial)
        self.combo_adb.blockSignals(False)
        if err:
            self._show_feedback(err, is_error=True)
        else:
            self._show_feedback(f"พบอุปกรณ์ ADB {len(devices)} เครื่อง", is_error=False)
        self._save_state()
        self._refresh_status_views()

    def _on_adb_selected(self, idx: int) -> None:
        serial = str(self.combo_adb.itemData(idx) or "")
        self.prefs.adb_serial = serial
        self.adb_size = get_adb_screen_size(serial) if is_valid_adb_serial(serial) else None
        self._save_state()
        self._refresh_status_views()

    def _refresh_profile_list(self) -> None:
        self.list_profiles.blockSignals(True)
        self.list_profiles.clear()
        sel_row = -1
        for i, prof in enumerate(self.profiles):
            total_btns = sum(len(s.buttons) for s in prof.scenes)
            orient = "แนวตั้ง" if prof.orientation == "portrait" else "แนวนอน"
            item = QListWidgetItem(f"{prof.name}\n{len(prof.scenes)} หน้า · {total_btns} ปุ่ม · {orient}")
            item.setData(Qt.ItemDataRole.UserRole, prof.id)
            self.list_profiles.addItem(item)
            if prof.id == self.active_profile_id:
                sel_row = i
        if sel_row >= 0:
            self.list_profiles.setCurrentRow(sel_row)
        self.list_profiles.blockSignals(False)
        self._refresh_scene_list()

    def _refresh_scene_list(self) -> None:
        self._scene_tree_binding = True
        self.list_scenes.blockSignals(True)
        self.list_scenes.clear()
        prof = self._active_profile()
        query = (
            self.edit_scene_search.text().strip().lower()
            if hasattr(self, "edit_scene_search")
            else ""
        )
        selected_item: Optional[QTreeWidgetItem] = None

        if prof is not None:
            folder_names = sorted(
                {s.folder.strip() for s in prof.scenes if s.folder.strip()},
                key=lambda x: x.lower(),
            )
            has_any_folder = len(folder_names) > 0
            grouped: Dict[str, List[GameScene]] = {fn: [] for fn in folder_names}
            ungrouped: List[GameScene] = []
            for scene in prof.scenes:
                fn = scene.folder.strip()
                if query and (query not in scene.name.lower() and query not in fn.lower()):
                    continue
                if fn and fn in grouped:
                    grouped[fn].append(scene)
                else:
                    ungrouped.append(scene)

            def _make_scene_item(scene: GameScene) -> QTreeWidgetItem:
                fp_mark = " · จำภาพแล้ว" if scene.fingerprint else ""
                item = QTreeWidgetItem([f"{scene.name} ({len(scene.buttons)} ปุ่ม{fp_mark})"])
                item.setData(0, Qt.ItemDataRole.UserRole, ("scene", scene.id))
                return item

            buckets: List[Tuple[str, str, List[GameScene]]] = []
            for fn in folder_names:
                if grouped[fn]:
                    buckets.append((fn, f"📁 {fn} ({len(grouped[fn])})", grouped[fn]))
            if ungrouped:
                buckets.append(("__ungrouped__", f"ยังไม่จัดกลุ่ม ({len(ungrouped)})", ungrouped))

            for key, label, items in buckets:
                show_header = has_any_folder or key != "__ungrouped__"
                if not show_header:
                    for sc in items:
                        it = _make_scene_item(sc)
                        self.list_scenes.addTopLevelItem(it)
                        if sc.id == self.active_scene_id:
                            selected_item = it
                    continue

                header = QTreeWidgetItem([label])
                header.setData(0, Qt.ItemDataRole.UserRole, ("folder", key))
                hdr_font = header.font(0)
                hdr_font.setBold(True)
                header.setFont(0, hdr_font)
                self.list_scenes.addTopLevelItem(header)

                contains_active = False
                for sc in items:
                    it = _make_scene_item(sc)
                    header.addChild(it)
                    if sc.id == self.active_scene_id:
                        selected_item = it
                        contains_active = True

                expanded = bool(query) or contains_active or (key not in self._collapsed_folders)
                header.setExpanded(expanded)

        if selected_item is not None:
            self.list_scenes.setCurrentItem(selected_item)
        self.list_scenes.blockSignals(False)
        self._scene_tree_binding = False
        self._refresh_scroll_zone_ui()
        self._sync_overlay_state()
        self._sync_match_worker()

    def _on_scene_folder_toggled(self, item: QTreeWidgetItem, collapsed: bool) -> None:
        if self._scene_tree_binding:
            return
        if hasattr(self, "edit_scene_search") and self.edit_scene_search.text().strip():
            return
        payload = item.data(0, Qt.ItemDataRole.UserRole)
        if not isinstance(payload, tuple) or payload[0] != "folder":
            return
        key = payload[1]
        if collapsed:
            self._collapsed_folders.add(key)
        else:
            self._collapsed_folders.discard(key)

    def _on_scene_tree_changed(
        self,
        current: Optional[QTreeWidgetItem],
        _previous: Optional[QTreeWidgetItem],
    ) -> None:
        if self._scene_tree_binding or current is None:
            return
        payload = current.data(0, Qt.ItemDataRole.UserRole)
        if not isinstance(payload, tuple) or payload[0] != "scene":
            return
        self._select_scene_by_id(payload[1])

    def _on_scene_tree_context_menu(self, pos) -> None:
        item = self.list_scenes.itemAt(pos)
        if item is None:
            return
        payload = item.data(0, Qt.ItemDataRole.UserRole)
        if not isinstance(payload, tuple):
            return
        kind, val = payload
        menu = QMenu(self)
        prof = self._active_profile()
        if prof is None:
            return

        if kind == "scene":
            scene = next((s for s in prof.scenes if s.id == val), None)
            if scene is None:
                return
            act_new = menu.addAction("ย้ายไปโฟลเดอร์ใหม่...")
            act_new.triggered.connect(lambda: self._prompt_move_scene_folder(scene.id))
            act_none = menu.addAction("นำออกจากโฟลเดอร์ (ยังไม่จัดกลุ่ม)")
            act_none.triggered.connect(lambda: self._move_scene_to_folder(scene.id, ""))
            existing = sorted({s.folder.strip() for s in prof.scenes if s.folder.strip()})
            if existing:
                sub = menu.addMenu("ย้ายไปโฟลเดอร์ที่มีอยู่")
                for fn in existing:
                    act = sub.addAction(fn)
                    act.triggered.connect(lambda _c=False, sid=scene.id, name=fn: self._move_scene_to_folder(sid, name))
        elif kind == "folder":
            target_folder = "" if val == "__ungrouped__" else val
            act_add = menu.addAction(
                "เพิ่มหน้าจอใหม่ (ยังไม่จัดกลุ่ม)"
                if not target_folder
                else f"เพิ่มหน้าจอใหม่ในโฟลเดอร์ \"{target_folder}\""
            )
            act_add.triggered.connect(
                lambda _c=False, f=target_folder: self._add_blank_scene_in_folder(f)
            )
            if val != "__ungrouped__":
                menu.addSeparator()
                act_ren = menu.addAction("เปลี่ยนชื่อโฟลเดอร์...")
                act_ren.triggered.connect(lambda: self._prompt_rename_folder(val))
                act_dis = menu.addAction("ยุบโฟลเดอร์ (ย้ายหน้ากลับยังไม่จัดกลุ่ม)")
                act_dis.triggered.connect(lambda: self._dissolve_folder(val))
        else:
            return

        menu.exec(self.list_scenes.viewport().mapToGlobal(pos))

    def _add_blank_scene_in_folder(self, folder: str) -> None:
        prof = self._active_profile()
        if prof is None:
            return
        clean_folder = folder.strip()[:MAX_FOLDER_LEN]
        default_name = f"หน้าจอ {len(prof.scenes) + 1}"
        prompt_label = (
            f"ชื่อหน้าจอใหม่ในโฟลเดอร์ \"{clean_folder}\":"
            if clean_folder
            else "ชื่อหน้าจอใหม่ (ยังไม่จัดกลุ่ม):"
        )
        name, ok = QInputDialog.getText(
            self,
            "เพิ่มหน้าจอใหม่",
            prompt_label,
            text=default_name,
        )
        if not ok:
            return
        scene_name = name.strip()[:64] or default_name
        new_scene = GameScene(
            id=f"scene_{uuid.uuid4().hex[:8]}",
            name=scene_name,
            orientation=prof.orientation,
            buttons=[],
            folder=clean_folder,
        )
        prof.scenes.append(new_scene)
        self.active_scene_id = new_scene.id
        self.focused_button_id = None
        self.selected_scroll_zone_id = None
        self.selected_match_region_id = None
        if clean_folder:
            self._collapsed_folders.discard(clean_folder)
        prof.updated_at = int(time.time() * 1000)
        self._save_state()
        self._refresh_scene_list()
        self._show_feedback(
            f'เพิ่มหน้าจอ "{scene_name}" แล้ว'
            + (f' (ในโฟลเดอร์ {clean_folder})' if clean_folder else ""),
            is_error=False,
        )

    def _move_scene_to_folder(self, scene_id: str, folder: str) -> None:
        prof = self._active_profile()
        if prof is None:
            return
        clean = folder.strip()[:MAX_FOLDER_LEN]
        scene = next((s for s in prof.scenes if s.id == scene_id), None)
        if scene is None:
            return
        scene.folder = clean
        if clean:
            self._collapsed_folders.discard(clean)
        prof.updated_at = int(time.time() * 1000)
        self._save_state()
        self._refresh_scene_list()

    def _prompt_move_active_scene_folder(self) -> None:
        if self.active_scene_id:
            self._prompt_move_scene_folder(self.active_scene_id)

    def _prompt_move_scene_folder(self, scene_id: str) -> None:
        prof = self._active_profile()
        if prof is None:
            return
        scene = next((s for s in prof.scenes if s.id == scene_id), None)
        if scene is None:
            return
        name, ok = QInputDialog.getText(
            self,
            "ย้ายหน้าจอเข้าโฟลเดอร์",
            f"ชื่อโฟลเดอร์สำหรับ \"{scene.name}\" (เว้นว่าง = ยังไม่จัดกลุ่ม):",
            text=scene.folder,
        )
        if ok:
            self._move_scene_to_folder(scene_id, name)

    def _prompt_rename_folder(self, old_name: str) -> None:
        prof = self._active_profile()
        if prof is None:
            return
        new_name, ok = QInputDialog.getText(
            self,
            "เปลี่ยนชื่อโฟลเดอร์",
            f"ชื่อใหม่สำหรับโฟลเดอร์ \"{old_name}\":",
            text=old_name,
        )
        clean = new_name.strip()[:MAX_FOLDER_LEN]
        if not ok or not clean or clean == old_name:
            return
        for s in prof.scenes:
            if s.folder.strip() == old_name:
                s.folder = clean
        if old_name in self._collapsed_folders:
            self._collapsed_folders.discard(old_name)
            self._collapsed_folders.add(clean)
        prof.updated_at = int(time.time() * 1000)
        self._save_state()
        self._refresh_scene_list()

    def _dissolve_folder(self, folder_name: str) -> None:
        prof = self._active_profile()
        if prof is None:
            return
        for s in prof.scenes:
            if s.folder.strip() == folder_name:
                s.folder = ""
        self._collapsed_folders.discard(folder_name)
        prof.updated_at = int(time.time() * 1000)
        self._save_state()
        self._refresh_scene_list()
        self._show_feedback(f'ยุบโฟลเดอร์ "{folder_name}" แล้ว', is_error=False)

    def _on_profile_row_changed(self, row: int) -> None:
        if row < 0 or row >= len(self.profiles):
            return
        prof = self.profiles[row]
        self.active_profile_id = prof.id
        scene = prof.scenes[0] if prof.scenes else None
        self.active_scene_id = scene.id if scene else None
        default_btn = pick_default_button(scene.buttons, scene.default_focus_id) if scene else None
        self.focused_button_id = default_btn.id if default_btn else None
        self.selected_scroll_zone_id = (
            scene.scroll_zones[0].id if (scene and scene.scroll_zones) else None
        )
        self.last_match = None
        self.last_runner_up = None
        self._save_state()
        self._refresh_scene_list()
        self._refresh_status_views()

    def _select_scene_by_id(self, scene_id: str) -> None:
        prof = self._active_profile()
        if prof is None:
            return
        for s in prof.scenes:
            if s.id == scene_id:
                if self.active_scene_id == s.id:
                    return
                self.active_scene_id = s.id
                default_btn = pick_default_button(s.buttons, s.default_focus_id)
                self.active_nav_group = get_button_nav_group(default_btn) if default_btn else 1
                self.focused_button_id = default_btn.id if default_btn else None
                self._remember_focus(s, default_btn)
                self.selected_scroll_zone_id = s.scroll_zones[0].id if s.scroll_zones else None
                self._scene_tree_binding = True
                self.list_scenes.blockSignals(True)
                found_it: Optional[QTreeWidgetItem] = None
                for i in range(self.list_scenes.topLevelItemCount()):
                    top = self.list_scenes.topLevelItem(i)
                    tp = top.data(0, Qt.ItemDataRole.UserRole)
                    if isinstance(tp, tuple) and tp == ("scene", scene_id):
                        found_it = top
                        break
                    for j in range(top.childCount()):
                        ch = top.child(j)
                        cp = ch.data(0, Qt.ItemDataRole.UserRole)
                        if isinstance(cp, tuple) and cp == ("scene", scene_id):
                            top.setExpanded(True)
                            found_it = ch
                            break
                    if found_it is not None:
                        break
                if found_it is not None:
                    self.list_scenes.setCurrentItem(found_it)
                self.list_scenes.blockSignals(False)
                self._scene_tree_binding = False
                self._refresh_scroll_zone_ui()
                self._sync_overlay_state()
                self._sync_match_worker()
                return

    def _import_profile(self) -> None:
        path_str, _ = QFileDialog.getOpenFileName(
            self,
            "นำเข้าโปรไฟล์ FGOCON",
            "",
            "FGOCON Profile (*.json);;All Files (*)",
        )
        if not path_str:
            return
        path = Path(path_str)
        try:
            if path.stat().st_size > MAX_PROFILE_BYTES:
                self._show_feedback("ไฟล์ใหญ่เกิน 8 MB", is_error=True)
                return
            raw = path.read_text(encoding="utf-8")
        except Exception:
            self._show_feedback("ไม่สามารถอ่านไฟล์ที่เลือกได้", is_error=True)
            return

        parsed = parse_profile_json(raw)
        if parsed is None:
            self._show_feedback(
                "รูปแบบไฟล์ไม่ถูกต้อง ต้องเป็นไฟล์ .padgrid.json (padgrid-profile/1)",
                is_error=True,
            )
            return

        self.profiles = [parsed] + [p for p in self.profiles if p.id != parsed.id]
        self.active_profile_id = parsed.id
        first_scene = parsed.scenes[0]
        self.active_scene_id = first_scene.id
        default_btn = pick_default_button(first_scene.buttons, first_scene.default_focus_id)
        self.focused_button_id = default_btn.id if default_btn else None
        self._save_state()
        self._refresh_profile_list()
        total_btns = sum(len(s.buttons) for s in parsed.scenes)
        self._show_feedback(
            f'นำเข้า "{parsed.name}" แล้ว ({len(parsed.scenes)} หน้า · {total_btns} ปุ่ม)',
            is_error=False,
        )

    def _export_profile(self) -> None:
        prof = self._active_profile()
        if prof is None:
            self._show_feedback("ยังไม่มีโปรไฟล์ให้ส่งออก", is_error=True)
            return
        slug = re.sub(r"[^\wก-๙-]+", "_", prof.name).strip("_") or "padgrid"
        path_str, _ = QFileDialog.getSaveFileName(
            self,
            "ส่งออกโปรไฟล์ FGOCON",
            f"{slug}.padgrid.json",
            "FGOCON Profile (*.json)",
        )
        if not path_str:
            return
        try:
            payload = profile_to_dict(prof, include_id=False)
            Path(path_str).write_text(
                json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
            )
            self._show_feedback(f'บันทึกไฟล์ "{Path(path_str).name}" เรียบร้อยแล้ว', is_error=False)
        except Exception:
            self._show_feedback("ไม่สามารถบันทึกไฟล์ได้", is_error=True)

    def _delete_active_profile(self) -> None:
        prof = self._active_profile()
        if prof is None:
            return
        name = prof.name
        self.profiles = [p for p in self.profiles if p.id != prof.id]
        self._sync_initial_scene()
        self._save_state()
        self._refresh_profile_list()
        self._refresh_status_views()
        self._show_feedback(f'ลบโปรไฟล์ "{name}" แล้ว', is_error=False)

    def _delete_active_scene(self) -> None:
        prof = self._active_profile()
        scene = self._active_scene()
        if prof is None or scene is None:
            return
        if len(prof.scenes) <= 1:
            self._show_feedback("ต้องเหลือหน้าจออย่างน้อย 1 หน้าในโปรไฟล์", is_error=True)
            return
        prof.scenes = [s for s in prof.scenes if s.id != scene.id]
        next_scene = prof.scenes[0]
        self.active_scene_id = next_scene.id
        default_btn = pick_default_button(next_scene.buttons, next_scene.default_focus_id)
        self.focused_button_id = default_btn.id if default_btn else None
        self._save_state()
        self._refresh_profile_list()
        self._show_feedback(f'ลบหน้าจอ "{scene.name}" แล้ว', is_error=False)

    def toggle_overlay(self) -> None:
        if not self.overlay_active:
            if not self.profiles:
                self._show_feedback("กรุณานำเข้าโปรไฟล์ JSON ก่อนเริ่มใช้งาน", is_error=True)
                return
            if self.prefs.input_mode == "window" and self.target_hwnd == 0:
                self._show_feedback("กรุณาเลือกหน้าต่างเกมหรือ scrcpy ก่อนเริ่มใช้งาน", is_error=True)
                return
            if self.prefs.input_mode == "adb" and not is_valid_adb_serial(self.prefs.adb_serial):
                self._show_feedback("กรุณาเลือกอุปกรณ์ Android (ADB) ก่อนเริ่มใช้งาน", is_error=True)
                return
        self.overlay_active = not self.overlay_active
        self._held_dir = None
        msg = "เปิดโอเวอร์เลย์แล้ว" if self.overlay_active else "พักโอเวอร์เลย์แล้ว"
        self.overlay.show_banner(msg, is_error=False)
        self._show_feedback(msg, is_error=False)
        self._refresh_status_views()
        self._sync_overlay_state()
        self._sync_match_worker()

    def toggle_cursor_mode(self) -> None:
        self.overlay_mode = "cursor" if self.overlay_mode == "navigate" else "navigate"
        label = "โหมดเคอร์เซอร์" if self.overlay_mode == "cursor" else "โหมดนำทาง"
        self.btn_toggle_cursor.setText(f"{label} (F10)")
        self.overlay.show_banner(label, is_error=False)
        self._sync_overlay_state()

    # ---------- AI Screen Scan ----------

    def trigger_ai_scan(self) -> None:
        if self.is_scanning:
            return
        if not self.prefs.server_url:
            msg = "กรุณาใส่ลิงก์เว็บ FGOCON ในแท็บตั้งค่าก่อนสแกนด้วย AI"
            self._show_feedback(msg, is_error=True)
            self.overlay.show_banner(msg, is_error=True)
            return

        frame: Optional[CapturedFrame] = None
        use_adb_cap = False
        if self.target_rect is not None:
            frame = self.capturer.capture_rect(self.target_rect)
        elif self.prefs.input_mode == "adb" and is_valid_adb_serial(self.prefs.adb_serial):
            use_adb_cap = True
        else:
            msg = "กรุณาเลือกและเปิดหน้าต่างเกมก่อนกดสแกน"
            self._show_feedback(msg, is_error=True)
            self.overlay.show_banner(msg, is_error=True)
            return

        if not use_adb_cap and frame is None:
            msg = "ไม่สามารถจับภาพหน้าต่างเกมได้ ตรวจสอบว่าหน้าต่างไม่ได้ถูกย่อ"
            self._show_feedback(msg, is_error=True)
            self.overlay.show_banner(msg, is_error=True)
            return

        self.is_scanning = True
        self.btn_scan_ai.setEnabled(False)
        self.btn_scan_ai.setText("กำลังสแกน...")
        self.overlay.show_banner("กำลังสแกนหน้าจอด้วย AI...", is_error=False)
        self._sync_overlay_state()

        server_url = self.prefs.server_url
        adb_serial = self.prefs.adb_serial
        captured = frame

        def _worker() -> None:
            try:
                local_frame = captured
                if local_frame is None and use_adb_cap:
                    local_frame = self.capturer.capture_adb(adb_serial)
                if local_frame is None:
                    self.scan_finished.emit(
                        ScanOutcome(ok=False, error="จับภาพหน้าจอจากอุปกรณ์ ADB ไม่สำเร็จ"),
                        None,
                    )
                    return
                jpeg_b64 = encode_frame_jpeg_base64(local_frame)
                outcome = scan_screen(server_url, jpeg_b64, local_frame.orientation)
                self.scan_finished.emit(outcome, local_frame.fingerprint)
            except Exception:
                self.scan_finished.emit(
                    ScanOutcome(ok=False, error="เกิดข้อผิดพลาดระหว่างสแกนหน้าจอ"),
                    None,
                )

        threading.Thread(target=_worker, name="PadGridScan", daemon=True).start()

    def _on_scan_finished(self, outcome: ScanOutcome, fp: Optional[SceneFingerprint]) -> None:
        self.is_scanning = False
        self.btn_scan_ai.setEnabled(True)
        self.btn_scan_ai.setText("สแกน (F9)")

        if not outcome.ok:
            self._show_feedback(outcome.error, is_error=True)
            self.overlay.show_banner(outcome.error, is_error=True)
            self._sync_overlay_state()
            return

        buttons = outcome.buttons or []
        if not buttons:
            msg = "ไม่พบปุ่มที่กดได้ในหน้าจอนี้"
            self._show_feedback(msg, is_error=True)
            self.overlay.show_banner(msg, is_error=True)
            self._sync_overlay_state()
            return

        orientation = fp.orientation if fp else "landscape"
        prof = self._active_profile()
        count = len(prof.scenes) if prof else 0
        title = outcome.scene_title or f"หน้าสแกน {count + 1}"
        default_btn = pick_default_button(buttons)
        new_scene = GameScene(
            id=f"scene_ai_{uuid.uuid4().hex[:8]}",
            name=title,
            orientation=orientation,
            buttons=buttons,
            default_focus_id=default_btn.id if default_btn else None,
            fingerprint=fp,
        )
        if prof is None:
            prof = GameProfile(
                id=f"prof_ai_{uuid.uuid4().hex[:8]}",
                name="โปรไฟล์ที่สแกน",
                orientation=orientation,
                target_width=1080 if orientation == "portrait" else 1920,
                target_height=1920 if orientation == "portrait" else 1080,
                scenes=[new_scene],
            )
            self.profiles.insert(0, prof)
        else:
            prof.scenes.append(new_scene)
            prof.updated_at = int(time.time() * 1000)

        self.active_profile_id = prof.id
        self.active_scene_id = new_scene.id
        self.focused_button_id = new_scene.default_focus_id
        self._save_state()
        self._refresh_profile_list()
        msg = f"พบ {len(buttons)} ปุ่ม · {title}"
        self._show_feedback(msg, is_error=False)
        self.overlay.show_banner(msg, is_error=False)
        self._sync_overlay_state()

    # ---------- Periodic Loops ----------

    def _sync_match_worker(self) -> None:
        if not hasattr(self, "match_worker"):
            return
        prof = self._active_profile()
        scenes = prof.scenes if prof is not None else []
        match_enabled = bool(
            self.overlay_active
            and self.prefs.auto_match_scene
            and not self.is_scanning
            and self.target_rect is not None
            and len(scenes) > 0
        )
        want_thumb = bool(
            self.prefs.show_live_preview
            and self.isVisible()
            and not self.isMinimized()
            and self.stack.currentIndex() == 0
            and not self.is_scanning
            and self.target_rect is not None
        )
        self.match_worker.configure(
            rect=self.target_rect,
            scenes=scenes,
            match_enabled=match_enabled,
            threshold=self.prefs.match_threshold,
            interval_ms=self.prefs.match_interval_ms,
            want_thumb=want_thumb,
            active_scene_id=self.active_scene_id,
        )

    def _track_target_window(self) -> None:
        if self.target_hwnd <= 0:
            if self.target_rect is not None:
                self.target_rect = None
                self.overlay.sync_geometry(None)
                self._sync_match_worker()
            return
        rect = get_client_rect(self.target_hwnd)
        rect_changed = rect != self.target_rect
        self.target_rect = rect
        should_show = rect is not None and (self.overlay_active or self.is_scanning)
        self.overlay.sync_geometry(rect if should_show else None)
        if rect_changed:
            self._sync_match_worker()

    def _on_match_tick(self, res: MatchTickResult) -> None:
        if res.thumb_rgb is not None and res.thumb_w > 0 and res.thumb_h > 0:
            if self.isVisible() and not self.isMinimized() and self.stack.currentIndex() == 0:
                self.preview.set_thumbnail_from_rgb(res.thumb_rgb, res.thumb_w, res.thumb_h)

        best = res.candidate
        if best is None or not (self.overlay_active and self.prefs.auto_match_scene):
            return

        self.last_match = best
        self.last_runner_up = res.runner_up
        self._refresh_match_label()

        if best.matched:
            if best.scene_id == self._pending_scene_id:
                self._pending_count += 1
            else:
                self._pending_scene_id = best.scene_id
                self._pending_count = 1
            if self._pending_count >= 2 and best.scene_id != self.active_scene_id:
                self._select_scene_by_id(best.scene_id)
                pct = round(best.score * 100)
                self.overlay.show_banner(f"สลับหน้า: {best.scene_name} · {pct}%", is_error=False)
        else:
            self._pending_scene_id = None
            self._pending_count = 0

    def _poll_gamepad(self) -> None:
        prev_connected = self.gamepad_state.connected
        prev_name = self.gamepad_state.name
        st = self.gamepad.poll()
        self.gamepad_state = st

        if st.connected != prev_connected or st.name != prev_name:
            self._refresh_status_views()

        if self.isVisible() and self.stack.currentIndex() == 0:
            if st.connected:
                self.val_axes.setText(f"L({st.lx:+.2f},{st.ly:+.2f}) · R({st.rx:+.2f},{st.ry:+.2f})")
            else:
                self.val_axes.setText("-")

        if not st.connected:
            self._prev_buttons = {k: False for k in ALL_BUTTONS}
            self._prev_chord_down = False
            self._held_dir = None
            return

        # Select + Start chord toggles overlay even while paused
        chord_down = st.buttons["SELECT"] and st.buttons["START"]
        if chord_down and not self._prev_chord_down:
            self._prev_chord_down = True
            self._prev_buttons = dict(st.buttons)
            self.toggle_overlay()
            return
        if not chord_down:
            self._prev_chord_down = False

        if not self.overlay_active:
            self._prev_buttons = dict(st.buttons)
            self._held_dir = None
            return

        now = time.monotonic()
        dz = self.prefs.deadzone
        scene = self._active_scene()

        def rising(key: str) -> bool:
            return st.buttons[key] and not self._prev_buttons[key]

        # 1. Explicit shortcut bindings (supports multiple shortcuts per button AND shared keys multi-tap)
        #    Plus action-capable group switch keys (fires screen buttons FIRST, then switches group)
        consumed_keys = set()
        triggered_btns: List[VirtualButton] = []
        triggered_btn_ids = set()
        should_switch_group = False
        if scene is not None:
            switch_key_set = set(scene.group_switch_keys or ())
            for sc in NON_NONE_SHORTCUTS:
                if rising(sc):
                    matches = [b for b in scene.buttons if button_has_shortcut(b, sc)]
                    is_sw = sc in switch_key_set
                    if matches or is_sw:
                        consumed_keys.add(sc)
                        for target in matches:
                            if target.id not in triggered_btn_ids:
                                triggered_btn_ids.add(target.id)
                                triggered_btns.append(target)
                        if is_sw:
                            should_switch_group = True

        switched_scene = False
        if triggered_btns:
            switched_scene = self._activate_buttons(triggered_btns)
        if should_switch_group and not switched_scene:
            self._switch_nav_group(None, True)

        # 2. Select / R3 toggles cursor mode when unbound
        if ("SELECT" not in consumed_keys and rising("SELECT") and not st.buttons["START"]) or rising("R3"):
            self.toggle_cursor_mode()

        # 3. LT / RT page scroll when unbound
        if "LT" not in consumed_keys and st.buttons["LT"] and now - self._last_trigger_scroll_ts >= TRIGGER_SCROLL_COOLDOWN_S:
            self._last_trigger_scroll_ts = now
            self._dispatch_scroll(scroll_up=True, strength=1.0, trigger_name="triggers")
        elif "RT" not in consumed_keys and st.buttons["RT"] and now - self._last_trigger_scroll_ts >= TRIGGER_SCROLL_COOLDOWN_S:
            self._last_trigger_scroll_ts = now
            self._dispatch_scroll(scroll_up=False, strength=1.0, trigger_name="triggers")

        # 3b. LB / RB scroll when unbound and a ScrollZone enables "bumpers"
        if scene is not None and scene.scroll_zones:
            if "LB" not in consumed_keys and st.buttons["LB"] and now - self._last_bumper_scroll_ts >= BUMPER_SCROLL_COOLDOWN_S:
                bm_zone = pick_scroll_zone(scene.scroll_zones, self._focused_button(), "bumpers")
                if bm_zone is not None:
                    self._last_bumper_scroll_ts = now
                    self._dispatch_scroll(scroll_up=True, strength=1.0, zone_override=bm_zone)
            elif "RB" not in consumed_keys and st.buttons["RB"] and now - self._last_bumper_scroll_ts >= BUMPER_SCROLL_COOLDOWN_S:
                bm_zone = pick_scroll_zone(scene.scroll_zones, self._focused_button(), "bumpers")
                if bm_zone is not None:
                    self._last_bumper_scroll_ts = now
                    self._dispatch_scroll(scroll_up=False, strength=1.0, zone_override=bm_zone)

        # 4. Directional navigation (D-Pad + Left Stick) & Right Stick
        if self.overlay_mode == "cursor":
            dx = 0.0
            dy = 0.0
            if st.buttons["LEFT"]:
                dx -= 1.0
            if st.buttons["RIGHT"]:
                dx += 1.0
            if st.buttons["UP"]:
                dy -= 1.0
            if st.buttons["DOWN"]:
                dy += 1.0
            if abs(st.lx) > dz:
                dx += st.lx
            if abs(st.ly) > dz:
                dy += st.ly
            if abs(st.rx) > dz:
                dx += st.rx
            if abs(st.ry) > dz:
                dy += st.ry
            if dx != 0.0 or dy != 0.0:
                speed = float(self.prefs.cursor_speed) * 0.9
                self.cursor_nx = max(0.0, min(1000.0, self.cursor_nx + dx * speed))
                self.cursor_ny = max(0.0, min(1000.0, self.cursor_ny + dy * speed))
                self._sync_overlay_state()
        else:
            direction: Optional[str] = None
            if st.buttons["UP"]:
                direction = "up"
            elif st.buttons["DOWN"]:
                direction = "down"
            elif st.buttons["LEFT"]:
                direction = "left"
            elif st.buttons["RIGHT"]:
                direction = "right"
            elif abs(st.lx) > dz or abs(st.ly) > dz:
                if abs(st.lx) >= abs(st.ly):
                    direction = "right" if st.lx > 0 else "left"
                else:
                    direction = "down" if st.ly > 0 else "up"

            if direction is None:
                self._held_dir = None
            else:
                repeat_s = self.prefs.repeat_ms / 1000.0
                if direction != self._held_dir or now - self._last_dir_step_ts >= repeat_s:
                    self._held_dir = direction
                    self._last_dir_step_ts = now
                    self._step_focus(direction)

            # Right stick smooth scrolling (vertical ry, or horizontal rx when matching zone exists)
            if now - self._last_stick_scroll_ts >= STICK_SCROLL_COOLDOWN_S:
                if abs(st.ry) > dz and abs(st.ry) >= abs(st.rx):
                    self._last_stick_scroll_ts = now
                    strength = max(0.4, min(1.2, (abs(st.ry) - dz) / max(0.1, 1.0 - dz)))
                    self._dispatch_scroll(
                        scroll_up=st.ry < 0,
                        strength=strength,
                        trigger_name="right_stick",
                        axis_hint="vertical",
                    )
                elif abs(st.rx) > dz and scene is not None and scene.scroll_zones:
                    hzone = pick_scroll_zone(
                        scene.scroll_zones, self._focused_button(), "right_stick", axis_hint="horizontal"
                    )
                    if hzone is not None and hzone.axis == "horizontal":
                        self._last_stick_scroll_ts = now
                        strength = max(0.4, min(1.2, (abs(st.rx) - dz) / max(0.1, 1.0 - dz)))
                        self._dispatch_scroll(
                            scroll_up=st.rx < 0,
                            strength=strength,
                            zone_override=hzone,
                        )

        # 5. Confirm (A)
        if rising("A"):
            if self.overlay_mode == "cursor":
                self._dispatch_tap(self.cursor_nx, self.cursor_ny, "tap")
            else:
                focused = self._focused_button()
                if focused is not None:
                    self._activate_button(focused)

        self._prev_buttons = dict(st.buttons)

    def _step_focus(self, direction: str) -> None:
        scene = self._active_scene()
        if scene is None or not scene.buttons:
            return
        cur = self._focused_button()
        cur_id = cur.id if cur else None
        nxt = find_next_button(
            scene.buttons,
            cur_id,
            direction,
            self.prefs.wrap_around,
            active_group=self.active_nav_group,
        )
        if nxt is not None and nxt.id != cur_id:
            self.focused_button_id = nxt.id
            self._remember_focus(scene, nxt)
            self._sync_overlay_state()
            return
        if not self.prefs.wrap_around:
            now = time.monotonic()
            if now - self._last_edge_scroll_ts >= EDGE_SCROLL_COOLDOWN_S:
                if direction in ("up", "down"):
                    self._last_edge_scroll_ts = now
                    self._dispatch_scroll(
                        scroll_up=direction == "up",
                        strength=0.85,
                        trigger_name="edge",
                        axis_hint="vertical",
                    )
                elif direction in ("left", "right") and scene.scroll_zones:
                    hzone = pick_scroll_zone(
                        scene.scroll_zones, cur, "edge", axis_hint="horizontal"
                    )
                    if hzone is not None and hzone.axis == "horizontal":
                        self._last_edge_scroll_ts = now
                        self._dispatch_scroll(
                            scroll_up=direction == "left",
                            strength=0.85,
                            zone_override=hzone,
                        )

    def _activate_button(self, btn: VirtualButton) -> None:
        self._dispatch_tap(btn.box.center_x, btn.box.center_y, btn.gesture)
        if btn.target_scene_id:
            target_id = btn.target_scene_id
            QTimer.singleShot(180, lambda: self._select_scene_by_id(target_id))

    def _activate_buttons(self, btns: List[VirtualButton]) -> bool:
        """Tap one or more virtual buttons on the same shortcut press; return True if switching scene."""
        if not btns:
            return False
        if len(btns) == 1:
            self._activate_button(btns[0])
            return bool(btns[0].target_scene_id)

        scene_target_id: Optional[str] = None
        if self.prefs.input_mode == "adb" and is_valid_adb_serial(self.prefs.adb_serial):
            prof = self._active_profile()
            w, h = self.adb_size or (
                (prof.target_width, prof.target_height) if prof else (2400, 1080)
            )
            serial = self.prefs.adb_serial
            for btn in btns:
                nx, ny, g = btn.box.center_x, btn.box.center_y, btn.gesture
                threading.Thread(
                    target=self.dispatcher.send_adb_tap,
                    args=(serial, w, h, nx, ny, g),
                    daemon=True,
                ).start()
                self.overlay.trigger_ripple(nx, ny)
                if scene_target_id is None and btn.target_scene_id:
                    scene_target_id = btn.target_scene_id
            if self.prefs.rumble_enabled:
                self.gamepad.rumble(0.25, 0.45, 45)
        else:
            for btn in btns:
                self._dispatch_tap(btn.box.center_x, btn.box.center_y, btn.gesture)
                if scene_target_id is None and btn.target_scene_id:
                    scene_target_id = btn.target_scene_id

        if self.overlay_active:
            self.overlay.show_banner(f"แตะพร้อมกัน {len(btns)} จุด")
        if scene_target_id:
            tid = scene_target_id
            QTimer.singleShot(180, lambda: self._select_scene_by_id(tid))
            return True
        return False

    def _dispatch_tap(self, nx: float, ny: float, gesture: str) -> None:
        if self.prefs.input_mode == "adb":
            if is_valid_adb_serial(self.prefs.adb_serial):
                prof = self._active_profile()
                w, h = self.adb_size or (
                    (prof.target_width, prof.target_height) if prof else (2400, 1080)
                )
                self.dispatcher.send_adb_tap(self.prefs.adb_serial, w, h, nx, ny, gesture)
        elif self.target_rect is not None:
            self.dispatcher.send_click(
                self.target_rect,
                nx,
                ny,
                gesture=gesture,
                return_cursor=self.prefs.return_cursor,
            )
        self.overlay.trigger_ripple(nx, ny)
        if self.prefs.rumble_enabled:
            self.gamepad.rumble(0.2, 0.4, 40)

    def _dispatch_scroll(
        self,
        scroll_up: bool,
        strength: float = 1.0,
        trigger_name: str = "triggers",
        axis_hint: Optional[str] = None,
        zone_override: Optional[ScrollZone] = None,
    ) -> None:
        scene = self._active_scene()
        focused = self._focused_button()
        zone = zone_override
        if zone is None and scene is not None and scene.scroll_zones:
            zone = pick_scroll_zone(scene.scroll_zones, focused, trigger_name, axis_hint=axis_hint)

        if zone is not None:
            anchor_x = zone.box.center_x
            anchor_y = zone.box.center_y
            axis = zone.axis
            style = self.prefs.scroll_style if zone.style == "inherit" else zone.style
            distance_pct = zone.distance_pct
            duration_ms = zone.duration_ms
            wheel_steps = zone.wheel_steps
            invert = zone.invert
            zone_bounds: Optional[Tuple[int, int, int, int]] = (
                zone.box.ymin,
                zone.box.xmin,
                zone.box.ymax,
                zone.box.xmax,
            )
        else:
            anchor_x = focused.box.center_x if focused else 500.0
            anchor_y = focused.box.center_y if focused else 500.0
            axis = axis_hint if axis_hint in ("vertical", "horizontal") else "vertical"
            style = self.prefs.scroll_style
            distance_pct = 55
            duration_ms = 180
            wheel_steps = 3
            invert = False
            zone_bounds = None

        trail: Optional[Tuple[float, float, float, float]] = None
        if self.prefs.input_mode == "adb":
            if is_valid_adb_serial(self.prefs.adb_serial):
                prof = self._active_profile()
                w, h = self.adb_size or (
                    (prof.target_width, prof.target_height) if prof else (2400, 1080)
                )
                trail = self.dispatcher.send_adb_scroll(
                    self.prefs.adb_serial,
                    w,
                    h,
                    anchor_x,
                    scroll_up=scroll_up,
                    anchor_ny=anchor_y,
                    axis=axis,
                    distance_pct=distance_pct,
                    duration_ms=max(120, duration_ms),
                    invert=invert,
                    zone_bounds=zone_bounds,
                )
        elif self.target_rect is not None:
            trail = self.dispatcher.send_scroll(
                self.target_rect,
                anchor_x,
                anchor_y,
                scroll_up=scroll_up,
                style=style,
                strength=strength,
                return_cursor=self.prefs.return_cursor,
                axis=axis,
                distance_pct=distance_pct,
                duration_ms=duration_ms,
                wheel_steps=wheel_steps,
                invert=invert,
                zone_bounds=zone_bounds,
            )
        if trail is not None:
            self.overlay.trigger_scroll_trail(*trail)

    # ---------- Status Sync ----------

    def _refresh_match_label(self) -> None:
        if self.last_match is None:
            self.val_match.setText("ยังไม่มีผลเทียบ")
            return
        pct = round(self.last_match.score * 100)
        tag = "ตรงเกณฑ์" if self.last_match.matched else "ต่ำกว่าเกณฑ์"
        scope_txt = ""
        if self.last_match.checked_count > 0:
            if self.last_match.scope == "linked":
                scope_txt = f" · เชื่อมโยง {self.last_match.checked_count} หน้า"
            else:
                scope_txt = f" · ทั้งโปรไฟล์ {self.last_match.checked_count} หน้า"
        text = f"{self.last_match.scene_name} · {pct}% ({tag}){scope_txt}"
        if self.last_runner_up is not None:
            rpct = round(self.last_runner_up.score * 100)
            text = f"{text}  |  รอง: {self.last_runner_up.scene_name} {rpct}%"
        self.val_match.setText(text)

    def _refresh_status_views(self) -> None:
        gp_txt = (
            f"{self.gamepad_state.name} ({self.gamepad_state.backend.upper()})"
            if self.gamepad_state.connected
            else "ยังไม่พบจอย"
        )
        if self.prefs.input_mode == "adb":
            tgt_txt = f"ADB: {self.prefs.adb_serial}" if self.prefs.adb_serial else "ยังไม่เลือก ADB"
        else:
            tgt_txt = self.target_title[:36] if self.target_hwnd else "ยังไม่เลือกหน้าต่าง"

        ov_txt = "กำลังทำงาน" if self.overlay_active else "พักไว้"
        self.lbl_header_status.setText(f"{gp_txt} · {tgt_txt} · โอเวอร์เลย์: {ov_txt}")
        self.val_gamepad.setText(gp_txt)
        if self.target_rect is not None:
            self.val_target.setText(f"{tgt_txt} ({self.target_rect.width}×{self.target_rect.height})")
        else:
            self.val_target.setText(tgt_txt)
        self._refresh_match_label()

        if self.overlay_active:
            self.btn_toggle_overlay.setText("พักโอเวอร์เลย์ (F8)")
            self.btn_toggle_overlay.setObjectName("DangerButton")
            if self.tray is not None:
                self.tray.setIcon(build_app_icon(active=True))
                self.act_tray_toggle.setText("พักโอเวอร์เลย์ (F8)")
        else:
            self.btn_toggle_overlay.setText("เริ่มโอเวอร์เลย์ (F8)")
            self.btn_toggle_overlay.setObjectName("PrimaryButton")
            if self.tray is not None:
                self.tray.setIcon(build_app_icon(active=False))
                self.act_tray_toggle.setText("เริ่มโอเวอร์เลย์ (F8)")
        self.btn_toggle_overlay.style().unpolish(self.btn_toggle_overlay)
        self.btn_toggle_overlay.style().polish(self.btn_toggle_overlay)

    def _sync_overlay_state(self) -> None:
        scene = self._active_scene()
        ov_focused = self._focused_button(allow_locked=False)
        preview_focused = self._focused_button(allow_locked=True)
        self.overlay.set_state(
            active=self.overlay_active,
            mode=self.overlay_mode,
            scene=scene,
            focused=ov_focused,
            glyph_style=self.prefs.glyph_style,
            show_all_frames=self.prefs.show_all_frames,
            cursor_nx=self.cursor_nx,
            cursor_ny=self.cursor_ny,
            is_scanning=self.is_scanning,
            show_scroll_zones=self.prefs.show_scroll_zones,
            active_nav_group=self.active_nav_group,
        )
        self.preview.set_scene(
            scene,
            preview_focused.id if preview_focused else None,
            self.prefs.glyph_style,
            active_nav_group=self.active_nav_group,
        )
        if self.target_rect is not None:
            should_show = self.overlay_active or self.is_scanning
            self.overlay.sync_geometry(self.target_rect if should_show else None)
