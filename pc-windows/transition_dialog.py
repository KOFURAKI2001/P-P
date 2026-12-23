from __future__ import annotations

import math
from typing import Callable, Dict, List, Optional, Set, Tuple

from PySide6.QtCore import QPointF, QRectF, Qt, Signal
from PySide6.QtGui import (
    QColor,
    QFont,
    QMouseEvent,
    QPainter,
    QPainterPath,
    QPen,
    QPolygonF,
)
from PySide6.QtWidgets import (
    QCheckBox,
    QDialog,
    QFrame,
    QHBoxLayout,
    QHeaderView,
    QLabel,
    QLineEdit,
    QListWidget,
    QListWidgetItem,
    QPushButton,
    QScrollArea,
    QTableWidget,
    QTableWidgetItem,
    QTabWidget,
    QVBoxLayout,
    QWidget,
)

from models import GameScene
from scene_transitions import (
    SceneTransitionSummary,
    build_transition_summary,
    normalize_next_scene_ids,
)


_NODE_HALF_W = 62.0
_NODE_HALF_H = 22.0
_EDGE_HALF_W = _NODE_HALF_W + 3.0
_EDGE_HALF_H = _NODE_HALF_H + 3.0


def _rect_edge_point(cx: float, cy: float, tx: float, ty: float, hw: float, hh: float) -> QPointF:
    dx = tx - cx
    dy = ty - cy
    dist = math.hypot(dx, dy)
    if dist < 1e-3:
        return QPointF(cx, cy)
    ux, uy = dx / dist, dy / dist
    scale_x = (hw / abs(ux)) if abs(ux) > 1e-6 else float("inf")
    scale_y = (hh / abs(uy)) if abs(uy) > 1e-6 else float("inf")
    t = min(scale_x, scale_y, dist * 0.45)
    return QPointF(cx + ux * t, cy + uy * t)


class _TransitionCanvas(QWidget):
    """Interactive QPainter node-link diagram for scene transition graph."""

    node_clicked = Signal(str)

    def __init__(self, parent: Optional[QWidget] = None) -> None:
        super().__init__(parent)
        self.setMinimumSize(540, 380)
        self.setCursor(Qt.CursorShape.PointingHandCursor)
        self._summaries: List[SceneTransitionSummary] = []
        self._active_scene_id: str = ""
        self._focused_scene_id: str = ""
        self._positions: Dict[str, QPointF] = {}
        self._is_ego = False

    def set_data(
        self,
        summaries: List[SceneTransitionSummary],
        active_scene_id: str,
        focused_scene_id: str,
    ) -> None:
        self._summaries = summaries
        self._active_scene_id = active_scene_id
        self._focused_scene_id = focused_scene_id
        self._recompute_layout()
        self.update()

    def resizeEvent(self, event) -> None:  # noqa: N802
        super().resizeEvent(event)
        self._recompute_layout()

    def _recompute_layout(self) -> None:
        self._positions.clear()
        n = len(self._summaries)
        if n == 0:
            self._is_ego = False
            return

        w = max(480.0, float(self.width()))
        h = max(340.0, float(self.height()))
        cx, cy = w / 2.0, h / 2.0
        self._is_ego = n > 20

        if self._is_ego:
            focus = next(
                (s for s in self._summaries if s.scene_id == self._focused_scene_id),
                self._summaries[0],
            )
            self._positions[focus.scene_id] = QPointF(cx, cy)
            inc_ids = [i.source_id for i in focus.incoming if i.source_id != focus.scene_id]
            out_ids = [o.target_id for o in focus.outgoing if o.target_id != focus.scene_id]
            out_set = set(out_ids)
            left_ids = list(dict.fromkeys(x for x in inc_ids if x not in out_set))
            right_ids = list(dict.fromkeys(out_ids))

            def _place(ids: List[str], x_pos: float) -> None:
                cnt = len(ids)
                if cnt == 0:
                    return
                span = min(h - 90.0, max(120.0, cnt * 56.0))
                for idx, sid in enumerate(ids):
                    y_pos = cy if cnt == 1 else (cy - span / 2.0 + (idx / (cnt - 1)) * span)
                    self._positions[sid] = QPointF(x_pos, y_pos)

            _place(left_ids, 92.0)
            _place(right_ids, w - 92.0)
        else:
            rx = min(w * 0.36, max(120.0, n * 24.0))
            ry = min(h * 0.36, max(96.0, n * 16.0))
            for idx, s in enumerate(self._summaries):
                ang = (idx / n) * math.pi * 2.0 - math.pi / 2.0
                self._positions[s.scene_id] = QPointF(
                    cx + math.cos(ang) * rx,
                    cy + math.sin(ang) * ry,
                )

    def mousePressEvent(self, event: QMouseEvent) -> None:  # noqa: N802
        pos = event.position()
        for sid, pt in self._positions.items():
            rect = QRectF(pt.x() - 62, pt.y() - 22, 124, 44)
            if rect.contains(pos):
                self.node_clicked.emit(sid)
                return

    def paintEvent(self, event) -> None:  # noqa: N802
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing, True)
        p.fillRect(self.rect(), QColor("#090C12"))

        if not self._summaries:
            p.setPen(QColor("#6B768B"))
            p.drawText(self.rect(), Qt.AlignmentFlag.AlignCenter, "ยังไม่มีหน้าจอในโปรไฟล์")
            p.end()
            return

        color_map = {
            "button": QColor("#38BDF8"),
            "manual": QColor("#34D399"),
            "both": QColor("#F5A524"),
        }

        # Draw edges
        for s in self._summaries:
            if s.scene_id not in self._positions:
                continue
            p1 = self._positions[s.scene_id]
            for o in s.outgoing:
                if o.target_id not in self._positions:
                    continue
                if self._is_ego and s.scene_id != self._focused_scene_id and o.target_id != self._focused_scene_id:
                    continue
                p2 = self._positions[o.target_id]
                start = _rect_edge_point(p1.x(), p1.y(), p2.x(), p2.y(), _EDGE_HALF_W, _EDGE_HALF_H)
                end = _rect_edge_point(p2.x(), p2.y(), p1.x(), p1.y(), _EDGE_HALF_W, _EDGE_HALF_H)
                dx = end.x() - start.x()
                dy = end.y() - start.y()
                dist = math.hypot(dx, dy) or 1.0
                nx, ny = -dy / dist, dx / dist
                curve = min(20.0, dist * 0.14)
                ctrl = QPointF((start.x() + end.x()) / 2.0 + nx * curve, (start.y() + end.y()) / 2.0 + ny * curve)

                highlighted = (s.scene_id == self._focused_scene_id or o.target_id == self._focused_scene_id)
                base_col = QColor(color_map.get(o.source, QColor("#38BDF8")))
                base_col.setAlpha(242 if highlighted else 110)
                pen = QPen(base_col, 2.1 if highlighted else 1.35)
                if o.source == "manual":
                    pen.setStyle(Qt.PenStyle.CustomDashLine)
                    pen.setDashPattern([6.0, 4.0])
                p.setPen(pen)
                p.setBrush(Qt.BrushStyle.NoBrush)

                path = QPainterPath(start)
                path.quadTo(ctrl, end)
                p.drawPath(path)

                # Arrowhead tangent from ctrl -> end
                tx = end.x() - ctrl.x()
                ty = end.y() - ctrl.y()
                td = math.hypot(tx, ty) or 1.0
                tx, ty = tx / td, ty / td
                ah = 8.5
                aw = 4.4
                p_left = QPointF(end.x() - tx * ah - ty * aw, end.y() - ty * ah + tx * aw)
                p_right = QPointF(end.x() - tx * ah + ty * aw, end.y() - ty * ah - tx * aw)
                p.setBrush(base_col)
                p.setPen(Qt.PenStyle.NoPen)
                p.drawPolygon(QPolygonF([end, p_left, p_right]))

        # Draw nodes
        title_font = QFont()
        title_font.setPointSize(9)
        sub_font = QFont()
        sub_font.setPointSize(8)

        for s in self._summaries:
            if s.scene_id not in self._positions:
                continue
            pt = self._positions[s.scene_id]
            rect = QRectF(pt.x() - 62, pt.y() - 22, 124, 44)
            is_focus = s.scene_id == self._focused_scene_id
            is_active = s.scene_id == self._active_scene_id

            p.setBrush(QColor("#1B2A40") if is_focus else QColor("#141923"))
            if is_focus:
                border = QColor("#38BDF8")
                bw = 2.0
            elif is_active:
                border = QColor("#F5A524")
                bw = 1.6
            elif s.is_dead_end:
                border = QColor(248, 113, 113, 125)
                bw = 1.1
            else:
                border = QColor(255, 255, 255, 48)
                bw = 1.0
            p.setPen(QPen(border, bw))
            p.drawRoundedRect(rect, 7, 7)

            label = s.scene_name if len(s.scene_name) <= 15 else s.scene_name[:14] + "…"
            title_font.setBold(is_focus)
            p.setFont(title_font)
            p.setPen(QColor("#F1F4F9"))
            p.drawText(QRectF(rect.x() + 6, rect.y() + 4, rect.width() - 12, 20), Qt.AlignmentFlag.AlignCenter, label)

            p.setFont(sub_font)
            p.setPen(QColor("#8E99AD"))
            p.drawText(
                QRectF(rect.x() + 6, rect.y() + 23, rect.width() - 12, 16),
                Qt.AlignmentFlag.AlignCenter,
                f"เข้า {len(s.incoming)} · ออก {len(s.outgoing)}",
            )

        p.end()


class TransitionDialog(QDialog):
    """Modal dialog showing the Scene Transition Graph visual overview and editable table."""

    def __init__(
        self,
        *,
        scenes: List[GameScene],
        active_scene_id: str,
        on_select_scene: Callable[[str], None],
        on_changed: Callable[[], None],
        parent: Optional[QWidget] = None,
    ) -> None:
        super().__init__(parent)
        self.setWindowTitle("ตารางและแผนผังความเชื่อมโยงหน้าจอ — FGOCON")
        self.resize(980, 620)
        self._scenes = scenes
        self._active_scene_id = active_scene_id
        self._focused_scene_id = active_scene_id or (scenes[0].id if scenes else "")
        self._on_select_scene = on_select_scene
        self._on_changed = on_changed
        self._block_list_signal = False

        root = QVBoxLayout(self)
        root.setContentsMargins(14, 12, 14, 12)
        root.setSpacing(10)

        self.lbl_stats = QLabel("-")
        self.lbl_stats.setObjectName("MutedText")
        root.addWidget(self.lbl_stats)

        self.tabs = QTabWidget()
        root.addWidget(self.tabs, 1)

        # --- Tab 1: Visual Flow Map ---
        map_page = QWidget()
        map_lay = QHBoxLayout(map_page)
        map_lay.setContentsMargins(0, 8, 0, 0)
        map_lay.setSpacing(10)

        left_col = QVBoxLayout()
        legend = QLabel("เส้นทึบฟ้า = จากปุ่ม  ·  เส้นประเขียว = เพิ่มเอง  ·  เส้นเหลือง = ทั้งสองแบบ")
        legend.setObjectName("MutedText")
        left_col.addWidget(legend)
        self.canvas = _TransitionCanvas()
        self.canvas.node_clicked.connect(self._on_canvas_node_clicked)
        left_col.addWidget(self.canvas, 1)
        map_lay.addLayout(left_col, 1)

        side = QFrame()
        side.setObjectName("SurfacePanel")
        side.setFixedWidth(260)
        side_lay = QVBoxLayout(side)
        side_lay.setContentsMargins(12, 12, 12, 12)
        side_lay.setSpacing(8)
        self.lbl_focus_title = QLabel("-")
        self.lbl_focus_title.setWordWrap(True)
        side_lay.addWidget(self.lbl_focus_title)

        btn_jump = QPushButton("สลับไปแก้ไขหน้านี้")
        btn_jump.clicked.connect(self._jump_to_focused)
        side_lay.addWidget(btn_jump)

        side_lay.addWidget(QLabel("ไปหน้าไหนได้:"))
        self.lbl_out_list = QLabel("-")
        self.lbl_out_list.setWordWrap(True)
        self.lbl_out_list.setObjectName("MutedText")
        side_lay.addWidget(self.lbl_out_list)

        side_lay.addWidget(QLabel("มาจากหน้าไหนได้:"))
        self.lbl_in_list = QLabel("-")
        self.lbl_in_list.setWordWrap(True)
        self.lbl_in_list.setObjectName("MutedText")
        side_lay.addWidget(self.lbl_in_list)
        side_lay.addStretch(1)
        map_lay.addWidget(side)

        self.tabs.addTab(map_page, "แผนผังภาพรวม")

        # --- Tab 2: Editable Table ---
        tbl_page = QWidget()
        tbl_lay = QVBoxLayout(tbl_page)
        tbl_lay.setContentsMargins(0, 8, 0, 0)
        tbl_lay.setSpacing(8)

        self.edit_search = QLineEdit()
        self.edit_search.setPlaceholderText("ค้นหาชื่อหน้าจอ...")
        self.edit_search.textChanged.connect(self._refresh_table)
        tbl_lay.addWidget(self.edit_search)

        split = QHBoxLayout()
        split.setSpacing(10)

        self.table = QTableWidget(0, 4)
        self.table.setHorizontalHeaderLabels(["หน้าจอ", "เข้า", "ออก", "หน้าที่เชื่อมไปได้ / สถานะ"])
        hdr = self.table.horizontalHeader()
        hdr.setSectionResizeMode(0, QHeaderView.ResizeMode.Interactive)
        hdr.setSectionResizeMode(1, QHeaderView.ResizeMode.ResizeToContents)
        hdr.setSectionResizeMode(2, QHeaderView.ResizeMode.ResizeToContents)
        hdr.setSectionResizeMode(3, QHeaderView.ResizeMode.Stretch)
        self.table.setColumnWidth(0, 175)
        self.table.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        self.table.setSelectionMode(QTableWidget.SelectionMode.SingleSelection)
        self.table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.table.itemSelectionChanged.connect(self._on_table_selection_changed)
        self.table.cellDoubleClicked.connect(self._on_table_double_click)
        split.addWidget(self.table, 1)

        editor = QFrame()
        editor.setObjectName("SurfacePanel")
        editor.setFixedWidth(260)
        ed_lay = QVBoxLayout(editor)
        ed_lay.setContentsMargins(10, 10, 10, 10)
        ed_lay.setSpacing(6)
        self.lbl_edit_target = QLabel("เลือกหน้าจอทางซ้ายเพื่อแก้ลิงก์")
        self.lbl_edit_target.setWordWrap(True)
        ed_lay.addWidget(self.lbl_edit_target)

        self.edit_picker_filter = QLineEdit()
        self.edit_picker_filter.setPlaceholderText("กรองหน้าปลายทาง...")
        self.edit_picker_filter.textChanged.connect(self._refresh_link_picker)
        ed_lay.addWidget(self.edit_picker_filter)

        self.list_links = QListWidget()
        self.list_links.itemChanged.connect(self._on_picker_item_changed)
        ed_lay.addWidget(self.list_links, 1)
        split.addWidget(editor)

        tbl_lay.addLayout(split, 1)
        self.tabs.addTab(tbl_page, "ตารางความเชื่อมโยง")

        foot = QHBoxLayout()
        foot.addStretch(1)
        btn_close = QPushButton("ปิด")
        btn_close.clicked.connect(self.accept)
        foot.addWidget(btn_close)
        root.addLayout(foot)

        self._refresh_all()

    def _summaries(self) -> List[SceneTransitionSummary]:
        return build_transition_summary(self._scenes)

    def _refresh_stats(self, summaries: List[SceneTransitionSummary]) -> None:
        edges = sum(len(s.outgoing) for s in summaries)
        orphans = sum(1 for s in summaries if s.is_orphan)
        dead_ends = sum(1 for s in summaries if s.is_dead_end)
        avg = (edges / len(summaries) + 1.0) if summaries else 0.0
        extra = ""
        if orphans:
            extra += f" · ไม่มีทางเข้า {orphans}"
        if dead_ends:
            extra += f" · ไม่มีทางออก {dead_ends}"
        self.lbl_stats.setText(
            f"{len(summaries)} หน้า · {edges} เส้นเชื่อม · เฉลี่ยตรวจ ~{avg:.1f} หน้า/รอบ{extra}"
        )

    def _refresh_all(self) -> None:
        summaries = self._summaries()
        self._refresh_stats(summaries)
        self.canvas.set_data(summaries, self._active_scene_id, self._focused_scene_id)
        self._refresh_focus_sidebar(summaries)
        self._refresh_table(summaries)
        self._refresh_link_picker()

    def _refresh_focus_sidebar(self, summaries: List[SceneTransitionSummary]) -> None:
        focus = next(
            (s for s in summaries if s.scene_id == self._focused_scene_id),
            summaries[0] if summaries else None,
        )
        if focus is None:
            self.lbl_focus_title.setText("-")
            self.lbl_out_list.setText("-")
            self.lbl_in_list.setText("-")
            return
        self._focused_scene_id = focus.scene_id
        self.lbl_focus_title.setText(f"หน้าจอ: {focus.scene_name}")
        if focus.outgoing:
            tag = {"button": "ปุ่ม", "manual": "เพิ่มเอง", "both": "ปุ่ม+เอง"}
            self.lbl_out_list.setText(
                "\n".join(f"• {o.target_name} ({tag.get(o.source, o.source)})" for o in focus.outgoing)
            )
        else:
            self.lbl_out_list.setText("ยังไม่มีลิงก์ (ค้นหาทั้งโปรไฟล์)")
        if focus.incoming:
            tag = {"button": "ปุ่ม", "manual": "เพิ่มเอง", "both": "ปุ่ม+เอง"}
            self.lbl_in_list.setText(
                "\n".join(f"• {i.source_name} ({tag.get(i.source, i.source)})" for i in focus.incoming)
            )
        else:
            self.lbl_in_list.setText("ยังไม่มีหน้าไหนเชื่อมมา")

    def _refresh_table(self, summaries: Optional[List[SceneTransitionSummary]] = None) -> None:
        if summaries is None or isinstance(summaries, str):
            summaries = self._summaries()
        q = self.edit_search.text().strip().lower()
        rows = [
            s
            for s in summaries
            if not q
            or q in s.scene_name.lower()
            or any(q in o.target_name.lower() for o in s.outgoing)
        ]
        self.table.blockSignals(True)
        try:
            self.table.clearSelection()
            self.table.setRowCount(len(rows))
            sel_row = -1
            for r_idx, s in enumerate(rows):
                item_name = QTableWidgetItem(s.scene_name)
                item_name.setData(Qt.ItemDataRole.UserRole, s.scene_id)
                item_in = QTableWidgetItem(str(len(s.incoming)))
                item_in.setTextAlignment(Qt.AlignmentFlag.AlignCenter)
                item_out = QTableWidgetItem(str(len(s.outgoing)))
                item_out.setTextAlignment(Qt.AlignmentFlag.AlignCenter)

                parts = [o.target_name for o in s.outgoing]
                flags: List[str] = []
                if s.is_orphan:
                    flags.append("ไม่มีทางเข้า")
                if s.is_dead_end:
                    flags.append("ไม่มีทางออก")
                detail = ", ".join(parts) if parts else "(ค้นหาทั้งโปรไฟล์)"
                if flags:
                    detail += f"  [{' / '.join(flags)}]"
                item_detail = QTableWidgetItem(detail)

                self.table.setItem(r_idx, 0, item_name)
                self.table.setItem(r_idx, 1, item_in)
                self.table.setItem(r_idx, 2, item_out)
                self.table.setItem(r_idx, 3, item_detail)

                if s.scene_id == self._focused_scene_id:
                    sel_row = r_idx
            if sel_row >= 0:
                self.table.selectRow(sel_row)
        finally:
            self.table.blockSignals(False)

    def _refresh_link_picker(self) -> None:
        scene = next((s for s in self._scenes if s.id == self._focused_scene_id), None)
        self._block_list_signal = True
        self.list_links.clear()
        if scene is None:
            self.lbl_edit_target.setText("เลือกหน้าจอทางซ้ายเพื่อแก้ลิงก์")
            self._block_list_signal = False
            return
        self.lbl_edit_target.setText(f"เชื่อมเพิ่มเติมจาก: {scene.name}")
        q = self.edit_picker_filter.text().strip().lower()
        manual_set = set(scene.next_scene_ids)
        btn_set = {b.target_scene_id for b in scene.buttons if b.target_scene_id}
        for target in self._scenes:
            if target.id == scene.id:
                continue
            if q and q not in target.name.lower():
                continue
            suffix = " (ปุ่ม)" if target.id in btn_set else ""
            item = QListWidgetItem(f"{target.name}{suffix}")
            item.setData(Qt.ItemDataRole.UserRole, target.id)
            item.setFlags(item.flags() | Qt.ItemFlag.ItemIsUserCheckable)
            item.setCheckState(
                Qt.CheckState.Checked if target.id in manual_set else Qt.CheckState.Unchecked
            )
            self.list_links.addItem(item)
        self._block_list_signal = False

    def _on_canvas_node_clicked(self, scene_id: str) -> None:
        self._focused_scene_id = scene_id
        self._refresh_all()

    def _on_table_selection_changed(self) -> None:
        sel_model = self.table.selectionModel()
        if sel_model is None:
            return
        rows = sel_model.selectedRows()
        if not rows:
            return
        item = self.table.item(rows[0].row(), 0)
        if item is None:
            return
        sid = str(item.data(Qt.ItemDataRole.UserRole) or "")
        if sid and sid != self._focused_scene_id:
            self._focused_scene_id = sid
            summaries = self._summaries()
            self.canvas.set_data(summaries, self._active_scene_id, self._focused_scene_id)
            self._refresh_focus_sidebar(summaries)
            self._refresh_link_picker()

    def _on_table_double_click(self, row: int, _col: int) -> None:
        item = self.table.item(row, 0)
        if item is None:
            return
        sid = str(item.data(Qt.ItemDataRole.UserRole) or "")
        if sid:
            self._on_select_scene(sid)
            self.accept()

    def _on_picker_item_changed(self, item: QListWidgetItem) -> None:
        if self._block_list_signal:
            return
        scene = next((s for s in self._scenes if s.id == self._focused_scene_id), None)
        if scene is None:
            return
        tid = str(item.data(Qt.ItemDataRole.UserRole) or "")
        if not tid:
            return
        enabled = item.checkState() == Qt.CheckState.Checked
        valid_ids = {s.id for s in self._scenes}
        cur = list(scene.next_scene_ids)
        if enabled:
            cur.append(tid)
        else:
            cur = [x for x in cur if x != tid]
        scene.next_scene_ids = normalize_next_scene_ids(scene.id, cur, valid_ids)
        self._on_changed()
        summaries = self._summaries()
        self._refresh_stats(summaries)
        self.canvas.set_data(summaries, self._active_scene_id, self._focused_scene_id)
        self._refresh_focus_sidebar(summaries)
        self._refresh_table(summaries)

    def _jump_to_focused(self) -> None:
        if self._focused_scene_id:
            self._on_select_scene(self._focused_scene_id)
            self.accept()
