from __future__ import annotations

from PySide6.QtCore import Qt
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
    """Render the PadGrid amber L-bracket + D-pad icon directly with QPainter."""
    size = 64
    pm = QPixmap(size, size)
    pm.fill(QColor("#0B0E14"))
    p = QPainter(pm)
    p.setRenderHint(QPainter.RenderHint.Antialiasing, True)

    accent = QColor("#F5A524" if active else "#6E7B91")
    pen = QPen(accent, 5.0)
    pen.setCapStyle(Qt.PenCapStyle.SquareCap)
    p.setPen(pen)

    m = 12
    arm = 12
    r = size - m
    b = size - m
    p.drawLine(m, m + arm, m, m)
    p.drawLine(m, m, m + arm, m)
    p.drawLine(r - arm, m, r, m)
    p.drawLine(r, m, r, m + arm)
    p.drawLine(m, b - arm, m, b)
    p.drawLine(m, b, m + arm, b)
    p.drawLine(r - arm, b, r, b)
    p.drawLine(r, b, r, b - arm)

    p.setPen(Qt.PenStyle.NoPen)
    p.setBrush(QColor("#F1F4F9"))
    c = size // 2
    p.drawRect(c - 4, c - 13, 8, 26)
    p.drawRect(c - 13, c - 4, 26, 8)
    p.end()
    return QIcon(pm)
