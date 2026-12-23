from __future__ import annotations

from dataclasses import dataclass
from typing import List, Optional, Tuple

from models import Box2D, GameScene, ScrollZone, VirtualButton

_HIT_KIND_PRIORITY = {"button": 0, "roi": 1, "scroll": 2}


@dataclass(frozen=True)
class HitCandidate:
    kind: str  # "button" | "roi" | "scroll"
    item_id: str
    label: str
    box: Box2D
    area: int
    roi_mode: str = ""


def collect_hit_candidates(
    scene: GameScene,
    nx: float,
    ny: float,
    *,
    show_buttons: bool = True,
    show_scroll_zones: bool = True,
    show_match_regions: bool = True,
) -> List[HitCandidate]:
    """Return all visible scene boxes containing (nx, ny), sorted smallest-area first."""
    found: List[HitCandidate] = []
    if show_buttons:
        for b in scene.buttons:
            if b.box.xmin <= nx <= b.box.xmax and b.box.ymin <= ny <= b.box.ymax:
                found.append(
                    HitCandidate(
                        kind="button",
                        item_id=b.id,
                        label=b.label,
                        box=b.box,
                        area=max(1, b.box.width * b.box.height),
                    )
                )
    if show_match_regions:
        for r in scene.match_regions:
            if r.box.xmin <= nx <= r.box.xmax and r.box.ymin <= ny <= r.box.ymax:
                prefix = "◎" if r.mode == "include" else "⊘"
                found.append(
                    HitCandidate(
                        kind="roi",
                        item_id=r.id,
                        label=f"{prefix} {r.label}",
                        box=r.box,
                        area=max(1, r.box.width * r.box.height),
                        roi_mode=r.mode,
                    )
                )
    if show_scroll_zones:
        for z in scene.scroll_zones:
            if z.box.xmin <= nx <= z.box.xmax and z.box.ymin <= ny <= z.box.ymax:
                arrow = "↔" if z.axis == "horizontal" else "↕"
                found.append(
                    HitCandidate(
                        kind="scroll",
                        item_id=z.id,
                        label=f"{arrow} {z.label}",
                        box=z.box,
                        area=max(1, z.box.width * z.box.height),
                    )
                )
    found.sort(key=lambda c: (c.area, _HIT_KIND_PRIORITY.get(c.kind, 9)))
    return found


def pick_hit_candidate(
    candidates: List[HitCandidate],
    current_key: Optional[Tuple[str, str]],
    cycle: bool = False,
) -> Tuple[Optional[HitCandidate], int]:
    """Select the smallest candidate, or cycle to the next overlapping box on repeat click."""
    if not candidates:
        return None, 0
    if cycle and current_key is not None:
        for i, c in enumerate(candidates):
            if (c.kind, c.item_id) == current_key:
                nxt = (i + 1) % len(candidates)
                return candidates[nxt], nxt + 1
    return candidates[0], 1


def _span_overlap(a_min: int, a_max: int, b_min: int, b_max: int) -> int:
    return max(0, min(a_max, b_max) - max(a_min, b_min))


def _span_gap(a_min: int, a_max: int, b_min: int, b_max: int) -> int:
    if a_max < b_min:
        return b_min - a_max
    if b_max < a_min:
        return a_min - b_max
    return 0


def get_button_nav_group(btn: VirtualButton) -> int:
    return 2 if getattr(btn, "nav_group", 1) == 2 else 1


def scene_has_two_groups(buttons: List[VirtualButton]) -> bool:
    has1 = False
    has2 = False
    for b in buttons:
        if b.shortcut_only:
            continue
        if get_button_nav_group(b) == 2:
            has2 = True
        else:
            has1 = True
        if has1 and has2:
            return True
    return False


def pick_default_button(
    buttons: List[VirtualButton],
    preferred_id: Optional[str] = None,
    active_group: Optional[int] = None,
) -> Optional[VirtualButton]:
    navigable = [
        b
        for b in buttons
        if not b.shortcut_only
        and (active_group is None or get_button_nav_group(b) == active_group)
    ]
    if not navigable:
        return None
    if preferred_id:
        for b in navigable:
            if b.id == preferred_id:
                return b
    for b in navigable:
        if b.category == "action":
            return b
    return min(navigable, key=lambda b: b.box.ymin + b.box.xmin)


def find_next_button(
    buttons: List[VirtualButton],
    current_id: Optional[str],
    direction: str,
    wrap_around: bool,
    active_group: Optional[int] = None,
) -> Optional[VirtualButton]:
    """Spatial focus solver matching src/utils/spatialNav.ts."""
    navigable = [
        b
        for b in buttons
        if not b.shortcut_only
        and (active_group is None or get_button_nav_group(b) == active_group)
    ]
    if not navigable:
        return None
    current = next((b for b in navigable if b.id == current_id), None)
    if current is None:
        return pick_default_button(buttons, active_group=active_group)
    if len(navigable) == 1:
        return current

    override_id = current.nav_overrides.get(direction)
    if override_id:
        target = next((b for b in navigable if b.id == override_id), None)
        if target is not None:
            return target

    cur_x = current.box.center_x
    cur_y = current.box.center_y
    is_horizontal = direction in ("left", "right")
    sign = 1.0 if direction in ("right", "down") else -1.0

    best: Optional[VirtualButton] = None
    best_score = float("inf")

    for cand in navigable:
        if cand.id == current.id:
            continue
        cand_x = cand.box.center_x
        cand_y = cand.box.center_y

        delta_primary = (cand_x - cur_x) * sign if is_horizontal else (cand_y - cur_y) * sign
        if delta_primary <= 4.0:
            continue

        if is_horizontal:
            edge_gap = (
                max(0, cand.box.xmin - current.box.xmax)
                if sign > 0
                else max(0, current.box.xmin - cand.box.xmax)
            )
            cross_overlap = _span_overlap(
                current.box.ymin, current.box.ymax, cand.box.ymin, cand.box.ymax
            )
            cross_gap = _span_gap(
                current.box.ymin, current.box.ymax, cand.box.ymin, cand.box.ymax
            )
            delta_cross = abs(cand_y - cur_y)
        else:
            edge_gap = (
                max(0, cand.box.ymin - current.box.ymax)
                if sign > 0
                else max(0, current.box.ymin - cand.box.ymax)
            )
            cross_overlap = _span_overlap(
                current.box.xmin, current.box.xmax, cand.box.xmin, cand.box.xmax
            )
            cross_gap = _span_gap(
                current.box.xmin, current.box.xmax, cand.box.xmin, cand.box.xmax
            )
            delta_cross = abs(cand_x - cur_x)

        primary_metric = edge_gap * 0.65 + delta_primary * 0.35
        cross_metric = (
            delta_cross * 0.35 if cross_overlap > 4 else cross_gap * 2.6 + delta_cross * 0.45
        )
        cone_penalty = 360.0 if (cross_overlap <= 0 and delta_cross > delta_primary * 1.45) else 0.0

        score = primary_metric + cross_metric + cone_penalty
        if score < best_score:
            best_score = score
            best = cand

    if best is not None:
        return best

    if wrap_around:
        wrap_best: Optional[VirtualButton] = None
        wrap_score = float("inf")
        for cand in navigable:
            if cand.id == current.id:
                continue
            cand_x = cand.box.center_x
            cand_y = cand.box.center_y
            pos_primary = cand_x * sign if is_horizontal else cand_y * sign
            delta_cross = abs(cand_y - cur_y) if is_horizontal else abs(cand_x - cur_x)
            score = pos_primary + delta_cross * 1.8
            if score < wrap_score:
                wrap_score = score
                wrap_best = cand
        return wrap_best

    return None


def pick_scroll_zone(
    scroll_zones: List[ScrollZone],
    focused_btn: Optional[VirtualButton],
    trigger_name: str,
    axis_hint: Optional[str] = None,
) -> Optional[ScrollZone]:
    """
    Choose the best ScrollZone for a given controller trigger.
    1. Prefer a zone containing the currently focused button's center.
    2. Otherwise fall back to the first eligible zone matching the trigger
       (and axis hint if provided).
    """
    if not scroll_zones:
        return None
    candidates = [z for z in scroll_zones if trigger_name in z.triggers]
    if not candidates:
        return None

    if axis_hint in ("vertical", "horizontal"):
        axis_matches = [z for z in candidates if z.axis == axis_hint]
        if axis_matches:
            candidates = axis_matches

    if focused_btn is not None:
        fx = focused_btn.box.center_x
        fy = focused_btn.box.center_y
        containing = [
            z
            for z in candidates
            if z.box.xmin <= fx <= z.box.xmax and z.box.ymin <= fy <= z.box.ymax
        ]
        if containing:
            # Prefer smallest containing zone for nested menus
            return min(containing, key=lambda z: max(1, z.box.width * z.box.height))

    return candidates[0]


def format_glyph(key: str, style: str) -> str:
    if key == "NONE":
        return ""
    if style == "playstation":
        return {
            "A": "✕",
            "B": "○",
            "X": "□",
            "Y": "△",
            "LB": "L1",
            "RB": "R1",
            "LT": "L2",
            "RT": "R2",
            "START": "OPT",
            "SELECT": "SHR",
        }.get(key, key)
    if style == "nintendo":
        return {
            "A": "B",
            "B": "A",
            "X": "Y",
            "Y": "X",
            "LB": "L",
            "RB": "R",
            "LT": "ZL",
            "RT": "ZR",
            "START": "+",
            "SELECT": "−",
        }.get(key, key)
    return {"START": "≡", "SELECT": "⧉"}.get(key, key)


def face_button_colors(key: str) -> Tuple[str, str]:
    """Return (background_hex, text_hex) for a controller glyph keycap."""
    return {
        "A": ("#16A34A", "#F1F4F9"),
        "B": ("#DC2626", "#F1F4F9"),
        "X": ("#0284C7", "#F1F4F9"),
        "Y": ("#D97706", "#0B0E14"),
    }.get(key, ("#1F2633", "#F1F4F9"))
