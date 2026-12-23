from __future__ import annotations

from PySide6.QtCore import QRectF, Qt
from PySide6.QtGui import QColor, QIcon, QPainter, QPen, QPixmap

APP_STYLESHEET = """
QWidget {
    background-color: #0B0E14;
    color: #F1F4F9;
    font-family: "Segoe UI", "Leelawadee UI", "Tahoma", sans-serif;
    font-size: 13px;
}

QMainWindow, QDialog {
    background-color: #0B0E14;
}

QFrame#HeaderBar {
    background-color: #12161F;
    border-bottom: 1px solid rgba(255, 255, 255, 20);
}

QFrame#Sidebar {
    background-color: #12161F;
    border-right: 1px solid rgba(255, 255, 255, 20);
}

QFrame#SurfacePanel {
    background-color: #12161F;
    border: 1px solid rgba(255, 255, 255, 20);
    border-radius: 10px;
}

QFrame#Hairline {
    background-color: rgba(255, 255, 255, 18);
    max-height: 1px;
    min-height: 1px;
}

QLabel#BrandTitle {
    background-color: transparent;
    color: #F1F4F9;
    font-size: 17px;
    font-weight: 700;
}

QLabel#StatusLine {
    background-color: transparent;
    color: #94A0B4;
    font-size: 12px;
}

QLabel#SectionHeading {
    background-color: transparent;
    color: #94A0B4;
    font-size: 12px;
    font-weight: 600;
}

QLabel#MutedText {
    background-color: transparent;
    color: #94A0B4;
    font-size: 12px;
}

QLabel#MonoMetric {
    background-color: transparent;
    color: #F5A524;
    font-family: "Consolas", "Cascadia Mono", monospace;
    font-size: 12px;
    font-weight: 600;
}

QLabel#FeedbackOk {
    background-color: transparent;
    color: #4ADE80;
    font-size: 12px;
}

QLabel#FeedbackErr {
    background-color: transparent;
    color: #F87171;
    font-size: 12px;
}

QPushButton {
    background-color: #171C27;
    color: #F1F4F9;
    border: 1px solid rgba(255, 255, 255, 28);
    border-radius: 7px;
    padding: 7px 14px;
    font-size: 12px;
    font-weight: 600;
}

QPushButton:hover {
    background-color: #212838;
    border-color: rgba(255, 255, 255, 45);
}

QPushButton:pressed {
    background-color: #2A3245;
}

QPushButton:disabled {
    color: #6E7B91;
    background-color: #12161F;
    border-color: rgba(255, 255, 255, 14);
}

QPushButton#PrimaryButton {
    background-color: #F5A524;
    color: #0B0E14;
    border: none;
    border-radius: 8px;
    padding: 8px 18px;
    font-size: 13px;
    font-weight: 700;
}

QPushButton#PrimaryButton:hover {
    background-color: #FFB642;
}

QPushButton#PrimaryButton:pressed {
    background-color: #E09214;
}

QPushButton#DangerButton {
    background-color: #DC2626;
    color: #FFFFFF;
    border: none;
    border-radius: 8px;
    padding: 8px 18px;
    font-size: 13px;
    font-weight: 700;
}

QPushButton#DangerButton:hover {
    background-color: #EF4444;
}

QPushButton#SegmentButton {
    background-color: transparent;
    color: #94A0B4;
    border: none;
    border-radius: 6px;
    padding: 6px 10px;
    font-size: 12px;
    font-weight: 600;
}

QPushButton#SegmentButton:hover {
    color: #F1F4F9;
}

QPushButton#SegmentButton[active="true"] {
    background-color: #F5A524;
    color: #0B0E14;
}

QFrame#SegmentWrap {
    background-color: #0B0E14;
    border: 1px solid rgba(255, 255, 255, 24);
    border-radius: 8px;
}

QComboBox, QLineEdit {
    background-color: #090C12;
    color: #F1F4F9;
    border: 1px solid rgba(255, 255, 255, 28);
    border-radius: 7px;
    padding: 6px 10px;
    font-size: 12px;
}

QComboBox:focus, QLineEdit:focus {
    border-color: #F5A524;
}

QComboBox::drop-down {
    border: none;
    width: 22px;
}

QComboBox QAbstractItemView {
    background-color: #12161F;
    color: #F1F4F9;
    border: 1px solid rgba(255, 255, 255, 32);
    selection-background-color: rgba(245, 165, 36, 55);
    selection-color: #FFFFFF;
}

QListWidget {
    background-color: #090C12;
    color: #F1F4F9;
    border: 1px solid rgba(255, 255, 255, 20);
    border-radius: 8px;
    outline: none;
    padding: 3px;
}

QListWidget::item {
    border-radius: 6px;
    padding: 7px 9px;
    margin: 1px 0;
}

QListWidget::item:hover {
    background-color: rgba(255, 255, 255, 12);
}

QListWidget::item:selected {
    background-color: rgba(245, 165, 36, 44);
    color: #FFFFFF;
    border: 1px solid rgba(245, 165, 36, 110);
}

QCheckBox {
    background-color: transparent;
    spacing: 8px;
    color: #F1F4F9;
    font-size: 13px;
}

QCheckBox::indicator {
    width: 17px;
    height: 17px;
    border-radius: 4px;
    border: 1px solid rgba(255, 255, 255, 65);
    background-color: #090C12;
}

QCheckBox::indicator:checked {
    background-color: #F5A524;
    border-color: #F5A524;
}

QSlider::groove:horizontal {
    height: 5px;
    background: #1F2633;
    border-radius: 2px;
}

QSlider::sub-page:horizontal {
    background: #F5A524;
    border-radius: 2px;
}

QSlider::handle:horizontal {
    background: #F5A524;
    width: 14px;
    height: 14px;
    margin: -5px 0;
    border-radius: 7px;
}

QScrollArea {
    border: none;
    background-color: transparent;
}

QScrollBar:vertical {
    background: transparent;
    width: 8px;
    margin: 2px;
}

QScrollBar::handle:vertical {
    background: rgba(255, 255, 255, 38);
    border-radius: 4px;
    min-height: 24px;
}

QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical {
    height: 0;
}

QMenu {
    background-color: #12161F;
    color: #F1F4F9;
    border: 1px solid rgba(255, 255, 255, 32);
    padding: 4px;
}

QMenu::item {
    padding: 6px 18px;
    border-radius: 5px;
}

QMenu::item:selected {
    background-color: rgba(245, 165, 36, 48);
}
"""


def build_app_icon(active: bool = True) -> QIcon:
    """Render the FGOCON controller emblem directly with QPainter."""
    size = 64
    pm = QPixmap(size, size)
    pm.fill(Qt.GlobalColor.transparent)
    p = QPainter(pm)
    p.setRenderHint(QPainter.RenderHint.Antialiasing, True)

    accent = QColor("#F5A524" if active else "#6E7B91")
    border_outer = QColor(accent)
    border_outer.setAlpha(95 if active else 70)

    # Outer obsidian rounded badge
    p.setPen(QPen(border_outer, 2.0))
    p.setBrush(QColor("#0B0E14"))
    p.drawRoundedRect(3, 3, size - 6, size - 6, 14, 14)

    # Shoulder triggers
    trig_pen = QPen(accent, 3.4)
    trig_pen.setCapStyle(Qt.PenCapStyle.RoundCap)
    p.setPen(trig_pen)
    p.drawLine(19, 17, 27, 17)
    p.drawLine(37, 17, 45, 17)

    # Controller shell
    shell_pen = QPen(accent, 3.2)
    shell_pen.setJoinStyle(Qt.PenJoinStyle.RoundJoin)
    p.setPen(shell_pen)
    p.setBrush(QColor("#141923"))
    p.drawRoundedRect(12, 21, 40, 24, 12, 12)

    # Left D-pad
    p.setPen(Qt.PenStyle.NoPen)
    p.setBrush(QColor("#F1F4F9"))
    p.drawRect(22, 27, 4, 12)
    p.drawRect(18, 31, 12, 4)

    # Right 2x2 diamond face buttons
    p.drawEllipse(QRectF(38.0, 26.0, 4.5, 4.5))
    p.drawEllipse(QRectF(38.0, 35.5, 4.5, 4.5))
    p.drawEllipse(QRectF(33.5, 30.8, 4.5, 4.5))
    p.setBrush(accent)
    p.drawEllipse(QRectF(42.5, 30.5, 5.2, 5.2))

    p.end()
    return QIcon(pm)
