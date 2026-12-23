from __future__ import annotations

import base64
import json
import math
import os
import re
import sys
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlsplit

SCHEMA_VERSION = "padgrid-profile/1"
MAX_PROFILE_BYTES = 8_000_000
MAX_SCENES = 512
MAX_BUTTONS = 60
MAX_NEXT_SCENES = 128
MAX_FOLDER_LEN = 40

VALID_CATEGORIES = frozenset({"menu", "action", "back", "tab", "toggle", "slot"})
VALID_SHORTCUTS = frozenset(
    {"NONE", "B", "X", "Y", "LB", "RB", "LT", "RT", "START", "SELECT"}
)
VALID_GESTURES = frozenset({"tap", "hold", "double_tap"})
VALID_DIRECTIONS = ("up", "down", "left", "right")
VALID_GLYPHS = frozenset({"xbox", "playstation", "nintendo"})
VALID_INPUT_MODES = frozenset({"window", "adb"})
VALID_SCROLL_STYLES = frozenset({"wheel", "drag"})
VALID_SCROLL_ZONE_STYLES = frozenset({"inherit", "drag", "wheel"})
VALID_SCROLL_AXES = frozenset({"vertical", "horizontal"})
VALID_SCROLL_TRIGGERS = ("right_stick", "triggers", "bumpers", "edge")
MAX_SCROLL_ZONES = 24
VALID_MATCH_REGION_MODES = frozenset({"include", "ignore"})
MAX_MATCH_REGIONS = 16
HOST_RE = re.compile(r"^[A-Za-z0-9.-]+$")
LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})


def resource_path(relative: str) -> Path:
    """Resolve bundled asset paths for both source execution and PyInstaller onefile."""
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
    return base / relative


def app_data_dir() -> Path:
    if sys.platform == "win32":
        root = Path(os.environ.get("APPDATA", str(Path.home() / "AppData" / "Roaming")))
    else:
        root = Path(os.environ.get("XDG_CONFIG_HOME", str(Path.home() / ".config")))
    target = root / "PadGrid"
    target.mkdir(parents=True, exist_ok=True)
    return target


@dataclass(frozen=True)
class Box2D:
    ymin: int
    xmin: int
    ymax: int
    xmax: int

    @property
    def center_x(self) -> float:
        return (self.xmin + self.xmax) / 2.0

    @property
    def center_y(self) -> float:
        return (self.ymin + self.ymax) / 2.0

    @property
    def width(self) -> int:
        return self.xmax - self.xmin

    @property
    def height(self) -> int:
        return self.ymax - self.ymin


@dataclass(frozen=True)
class SceneFingerprint:
    w: int
    h: int
    orientation: str
    luma: str
    edge: str
    r: str
    g: str
    b: str


@dataclass
class VirtualButton:
    id: str
    label: str
    category: str = "menu"
    shortcut: str = "NONE"
    gesture: str = "tap"
    box: Box2D = field(default_factory=lambda: Box2D(0, 0, 100, 100))
    target_scene_id: Optional[str] = None
    nav_overrides: Dict[str, str] = field(default_factory=dict)
    shortcut_only: bool = False
    extra_shortcuts: List[str] = field(default_factory=list)
    nav_group: int = 1  # 1 or 2


NON_NONE_SHORTCUTS = ("B", "X", "Y", "LB", "RB", "LT", "RT", "START", "SELECT")


def get_button_shortcuts(btn: VirtualButton) -> List[str]:
    """Return unique valid non-NONE shortcuts bound to a button (primary first)."""
    out: List[str] = []
    if btn.shortcut in VALID_SHORTCUTS and btn.shortcut != "NONE":
        out.append(btn.shortcut)
    for raw in btn.extra_shortcuts or ():
        sc = str(raw).upper()
        if sc in VALID_SHORTCUTS and sc != "NONE" and sc not in out:
            out.append(sc)
    return out


def button_has_shortcut(btn: VirtualButton, code: str) -> bool:
    sc = str(code).upper()
    if sc == "NONE" or sc not in VALID_SHORTCUTS:
        return False
    return sc in get_button_shortcuts(btn)


def set_button_shortcuts(btn: VirtualButton, keys: List[str]) -> None:
    clean: List[str] = []
    for raw in keys:
        sc = str(raw).upper()
        if sc in VALID_SHORTCUTS and sc != "NONE" and sc not in clean:
            clean.append(sc)
    btn.shortcut = clean[0] if clean else "NONE"
    btn.extra_shortcuts = clean[1:]


@dataclass
class ScrollZone:
    id: str
    label: str
    box: Box2D = field(default_factory=lambda: Box2D(200, 550, 820, 940))
    axis: str = "vertical"  # "vertical" | "horizontal"
    style: str = "inherit"  # "inherit" | "drag" | "wheel"
    distance_pct: int = 55  # 20..90
    duration_ms: int = 180  # 80..600
    wheel_steps: int = 3  # 1..10
    invert: bool = False
    triggers: List[str] = field(default_factory=lambda: ["right_stick", "triggers", "edge"])


@dataclass(frozen=True)
class RegionPatch:
    w: int
    h: int
    luma: str
    edge: str
    r: str
    g: str
    b: str


@dataclass
class MatchRegion:
    id: str
    label: str
    mode: str = "include"  # "include" | "ignore"
    box: Box2D = field(default_factory=lambda: Box2D(20, 770, 220, 990))
    patch: Optional[RegionPatch] = None


@dataclass
class GameScene:
    id: str
    name: str
    orientation: str = "landscape"
    buttons: List[VirtualButton] = field(default_factory=list)
    scroll_zones: List[ScrollZone] = field(default_factory=list)
    default_focus_id: Optional[str] = None
    fingerprint: Optional[SceneFingerprint] = None
    auto_match_enabled: bool = True
    match_regions: List[MatchRegion] = field(default_factory=list)
    next_scene_ids: List[str] = field(default_factory=list)
    folder: str = ""
    group_switch_keys: List[str] = field(default_factory=list)


@dataclass
class GameProfile:
    id: str
    name: str
    orientation: str = "landscape"
    target_width: int = 1920
    target_height: int = 1080
    scenes: List[GameScene] = field(default_factory=list)
    updated_at: int = field(default_factory=lambda: int(time.time() * 1000))


@dataclass
class AppPrefs:
    input_mode: str = "window"  # "window" | "adb"
    adb_serial: str = ""
    scroll_style: str = "drag"  # "drag" works on scrcpy/emulators; "wheel" for PC games
    return_cursor: bool = False
    glyph_style: str = "xbox"  # "xbox" | "playstation" | "nintendo"
    deadzone: float = 0.24
    repeat_ms: int = 175
    cursor_speed: int = 14
    wrap_around: bool = False
    show_all_frames: bool = True
    show_scroll_zones: bool = True
    rumble_enabled: bool = True
    auto_match_scene: bool = True
    match_threshold: float = 0.78
    match_interval_ms: int = 750
    show_live_preview: bool = True
    server_url: str = ""
    minimize_to_tray: bool = False


@dataclass(frozen=True)
class MatchCandidate:
    scene_id: str
    scene_name: str
    score: float
    matched: bool
    scope: str = "global"  # "linked" | "global"
    checked_count: int = 0


def _opt_str(obj: Dict[str, Any], key: str) -> Optional[str]:
    val = obj.get(key)
    if not isinstance(val, str):
        return None
    stripped = val.strip()
    return stripped if stripped else None


def clamp_box(ymin_raw: Any, xmin_raw: Any, ymax_raw: Any, xmax_raw: Any) -> Optional[Box2D]:
    try:
        y1 = float(ymin_raw)
        x1 = float(xmin_raw)
        y2 = float(ymax_raw)
        x2 = float(xmax_raw)
    except (TypeError, ValueError):
        return None
    if not (math.isfinite(y1) and math.isfinite(x1) and math.isfinite(y2) and math.isfinite(x2)):
        return None
    ymin = max(0, min(992, round(min(y1, y2))))
    ymax = max(ymin + 8, min(1000, round(max(y1, y2))))
    xmin = max(0, min(992, round(min(x1, x2))))
    xmax = max(xmin + 8, min(1000, round(max(x1, x2))))
    return Box2D(ymin=ymin, xmin=xmin, ymax=ymax, xmax=xmax)


def parse_button(obj: Any, index: int) -> Optional[VirtualButton]:
    if not isinstance(obj, dict):
        return None
    box_obj = obj.get("box")
    if not isinstance(box_obj, dict):
        return None
    box = clamp_box(
        box_obj.get("ymin"),
        box_obj.get("xmin"),
        box_obj.get("ymax"),
        box_obj.get("xmax"),
    )
    if box is None:
        return None

    btn_id = (_opt_str(obj, "id") or f"btn_{index}_{uuid.uuid4().hex[:6]}")[:64]
    label = (_opt_str(obj, "label") or f"ปุ่ม {index + 1}")[:48]
    raw_cat = (_opt_str(obj, "category") or "menu").lower()
    category = raw_cat if raw_cat in VALID_CATEGORIES else "menu"
    raw_sc = (_opt_str(obj, "shortcut") or "NONE").upper()
    shortcut = raw_sc if raw_sc in VALID_SHORTCUTS else "NONE"
    raw_g = (_opt_str(obj, "gesture") or "tap").lower()
    gesture = raw_g if raw_g in VALID_GESTURES else "tap"
    target_scene_id = _opt_str(obj, "targetSceneId")
    if target_scene_id:
        target_scene_id = target_scene_id[:64]

    overrides: Dict[str, str] = {}
    ov_obj = obj.get("navOverrides")
    if isinstance(ov_obj, dict):
        for d in VALID_DIRECTIONS:
            target = _opt_str(ov_obj, d)
            if target:
                overrides[d] = target[:64]

    shortcut_only = bool(obj.get("shortcutOnly", False))

    clean_all: List[str] = []
    if shortcut != "NONE":
        clean_all.append(shortcut)
    raw_extras = obj.get("extraShortcuts")
    if isinstance(raw_extras, list):
        for item in raw_extras:
            if isinstance(item, str):
                sc_up = item.strip().upper()
                if sc_up in VALID_SHORTCUTS and sc_up != "NONE" and sc_up not in clean_all:
                    clean_all.append(sc_up)
    primary_sc = clean_all[0] if clean_all else "NONE"
    extra_shortcuts = clean_all[1:]

    raw_group = obj.get("navGroup", 1)
    nav_group = 2 if raw_group == 2 else 1

    return VirtualButton(
        id=btn_id,
        label=label,
        category=category,
        shortcut=primary_sc,
        gesture=gesture,
        box=box,
        target_scene_id=target_scene_id,
        nav_overrides=overrides,
        shortcut_only=shortcut_only,
        extra_shortcuts=extra_shortcuts,
        nav_group=nav_group,
    )


def parse_scroll_zone(obj: Any, index: int) -> Optional[ScrollZone]:
    if not isinstance(obj, dict):
        return None
    box_obj = obj.get("box")
    if not isinstance(box_obj, dict):
        return None
    box = clamp_box(
        box_obj.get("ymin"),
        box_obj.get("xmin"),
        box_obj.get("ymax"),
        box_obj.get("xmax"),
    )
    if box is None:
        return None

    zone_id = (_opt_str(obj, "id") or f"scroll_{index + 1}_{uuid.uuid4().hex[:6]}")[:64]
    label = (_opt_str(obj, "label") or f"โซนเลื่อน {index + 1}")[:48]
    raw_axis = (_opt_str(obj, "axis") or "vertical").lower()
    axis = raw_axis if raw_axis in VALID_SCROLL_AXES else "vertical"
    raw_style = (_opt_str(obj, "style") or "inherit").lower()
    style = raw_style if raw_style in VALID_SCROLL_ZONE_STYLES else "inherit"

    try:
        distance_pct = max(20, min(90, int(round(float(obj.get("distancePct", 55))))))
    except (TypeError, ValueError):
        distance_pct = 55
    try:
        duration_ms = max(80, min(600, int(round(float(obj.get("durationMs", 180))))))
    except (TypeError, ValueError):
        duration_ms = 180
    try:
        wheel_steps = max(1, min(10, int(round(float(obj.get("wheelSteps", 3))))))
    except (TypeError, ValueError):
        wheel_steps = 3

    invert = bool(obj.get("invert", False))

    triggers: List[str] = []
    raw_trigs = obj.get("triggers")
    if isinstance(raw_trigs, list):
        for item in raw_trigs:
            if isinstance(item, str) and item in VALID_SCROLL_TRIGGERS and item not in triggers:
                triggers.append(item)
    if not triggers:
        triggers = ["right_stick", "triggers", "edge"]

    return ScrollZone(
        id=zone_id,
        label=label,
        box=box,
        axis=axis,
        style=style,
        distance_pct=distance_pct,
        duration_ms=duration_ms,
        wheel_steps=wheel_steps,
        invert=invert,
        triggers=triggers,
    )


def parse_fingerprint(obj: Any) -> Optional[SceneFingerprint]:
    if not isinstance(obj, dict):
        return None
    try:
        w = int(obj.get("w", -1))
        h = int(obj.get("h", -1))
    except (TypeError, ValueError):
        return None
    if not (4 <= w <= 64 and 4 <= h <= 64):
        return None
    orientation = "portrait" if _opt_str(obj, "orientation") == "portrait" else "landscape"
    channels: Dict[str, str] = {}
    expected = w * h
    for key in ("luma", "edge", "r", "g", "b"):
        raw = _opt_str(obj, key)
        if not raw:
            return None
        try:
            decoded = base64.b64decode(raw, validate=False)
        except Exception:
            return None
        if len(decoded) != expected:
            return None
        channels[key] = raw
    return SceneFingerprint(
        w=w,
        h=h,
        orientation=orientation,
        luma=channels["luma"],
        edge=channels["edge"],
        r=channels["r"],
        g=channels["g"],
        b=channels["b"],
    )


def parse_region_patch(obj: Any) -> Optional[RegionPatch]:
    if not isinstance(obj, dict):
        return None
    try:
        w = int(obj.get("w", -1))
        h = int(obj.get("h", -1))
    except (TypeError, ValueError):
        return None
    if not (4 <= w <= 32 and 4 <= h <= 32):
        return None
    channels: Dict[str, str] = {}
    expected = w * h
    for key in ("luma", "edge", "r", "g", "b"):
        raw = _opt_str(obj, key)
        if not raw:
            return None
        try:
            decoded = base64.b64decode(raw, validate=False)
        except Exception:
            return None
        if len(decoded) != expected:
            return None
        channels[key] = raw
    return RegionPatch(
        w=w,
        h=h,
        luma=channels["luma"],
        edge=channels["edge"],
        r=channels["r"],
        g=channels["g"],
        b=channels["b"],
    )


def parse_match_region(obj: Any, index: int) -> Optional[MatchRegion]:
    if not isinstance(obj, dict):
        return None
    box_obj = obj.get("box")
    if not isinstance(box_obj, dict):
        return None
    box = clamp_box(
        box_obj.get("ymin"),
        box_obj.get("xmin"),
        box_obj.get("ymax"),
        box_obj.get("xmax"),
    )
    if box is None:
        return None
    reg_id = (_opt_str(obj, "id") or f"roi_{index + 1}_{uuid.uuid4().hex[:6]}")[:64]
    raw_mode = (_opt_str(obj, "mode") or "include").lower()
    mode = raw_mode if raw_mode in VALID_MATCH_REGION_MODES else "include"
    default_label = f"จุดตรวจ {index + 1}" if mode == "include" else f"ละเว้น {index + 1}"
    label = (_opt_str(obj, "label") or default_label)[:48]
    patch = parse_region_patch(obj.get("patch")) if mode == "include" else None
    return MatchRegion(id=reg_id, label=label, mode=mode, box=box, patch=patch)


def parse_profile_dict(root: Any, fallback_id: Optional[str] = None) -> Optional[GameProfile]:
    if not isinstance(root, dict):
        return None
    if _opt_str(root, "schema") != SCHEMA_VERSION:
        return None

    name = (_opt_str(root, "name") or "โปรไฟล์ที่นำเข้า")[:80]
    orientation = "portrait" if _opt_str(root, "orientation") == "portrait" else "landscape"
    default_w = 1080 if orientation == "portrait" else 2400
    default_h = 2400 if orientation == "portrait" else 1080
    try:
        target_w = max(320, min(8192, int(root.get("targetWidth", default_w))))
        target_h = max(320, min(8192, int(root.get("targetHeight", default_h))))
    except (TypeError, ValueError):
        target_w, target_h = default_w, default_h

    raw_scenes = root.get("scenes")
    if not isinstance(raw_scenes, list) or len(raw_scenes) == 0:
        return None

    scenes: List[GameScene] = []
    used_scene_ids = set()
    for i, s_obj in enumerate(raw_scenes[:MAX_SCENES]):
        if not isinstance(s_obj, dict):
            continue
        scene_id = (_opt_str(s_obj, "id") or f"scene_{i + 1}")[:64]
        while scene_id in used_scene_ids:
            scene_id = f"{scene_id[:56]}_{uuid.uuid4().hex[:4]}"
        used_scene_ids.add(scene_id)

        scene_name = (_opt_str(s_obj, "name") or f"หน้าจอ {i + 1}")[:64]
        raw_so = _opt_str(s_obj, "orientation")
        scene_orientation = raw_so if raw_so in ("portrait", "landscape") else orientation
        default_focus = _opt_str(s_obj, "defaultFocusId")
        if default_focus:
            default_focus = default_focus[:64]
        fp = parse_fingerprint(s_obj.get("fingerprint"))

        raw_btns = s_obj.get("buttons") if isinstance(s_obj.get("buttons"), list) else []
        buttons: List[VirtualButton] = []
        used_btn_ids = set()
        for bi, b_obj in enumerate(raw_btns[:MAX_BUTTONS]):
            parsed = parse_button(b_obj, bi)
            if parsed is None:
                continue
            bid = parsed.id
            while bid in used_btn_ids:
                bid = f"{bid[:56]}_{uuid.uuid4().hex[:4]}"
            used_btn_ids.add(bid)
            if bid != parsed.id:
                parsed.id = bid
            buttons.append(parsed)

        raw_zones = s_obj.get("scrollZones") if isinstance(s_obj.get("scrollZones"), list) else []
        scroll_zones: List[ScrollZone] = []
        used_zone_ids = set()
        for zi, z_obj in enumerate(raw_zones[:MAX_SCROLL_ZONES]):
            parsed_z = parse_scroll_zone(z_obj, zi)
            if parsed_z is None:
                continue
            zid = parsed_z.id
            while zid in used_zone_ids:
                zid = f"{zid[:56]}_{uuid.uuid4().hex[:4]}"
            used_zone_ids.add(zid)
            if zid != parsed_z.id:
                parsed_z.id = zid
            scroll_zones.append(parsed_z)

        auto_match_enabled = bool(s_obj.get("autoMatchEnabled", True))
        raw_regions = s_obj.get("matchRegions") if isinstance(s_obj.get("matchRegions"), list) else []
        match_regions: List[MatchRegion] = []
        used_region_ids = set()
        for ri, r_obj in enumerate(raw_regions[:MAX_MATCH_REGIONS]):
            parsed_r = parse_match_region(r_obj, ri)
            if parsed_r is None:
                continue
            rid = parsed_r.id
            while rid in used_region_ids:
                rid = f"{rid[:56]}_{uuid.uuid4().hex[:4]}"
            used_region_ids.add(rid)
            if rid != parsed_r.id:
                parsed_r.id = rid
            match_regions.append(parsed_r)

        raw_next = s_obj.get("nextSceneIds") if isinstance(s_obj.get("nextSceneIds"), list) else []
        next_scene_ids: List[str] = []
        seen_next = set()
        for tid_raw in raw_next:
            if not isinstance(tid_raw, str):
                continue
            tid = tid_raw.strip()[:64]
            if not tid or tid == scene_id or tid in seen_next:
                continue
            seen_next.add(tid)
            next_scene_ids.append(tid)
            if len(next_scene_ids) >= MAX_NEXT_SCENES:
                break

        raw_folder = _opt_str(s_obj, "folder") or ""
        folder = raw_folder[:MAX_FOLDER_LEN]

        raw_gsk = s_obj.get("groupSwitchKeys") if isinstance(s_obj.get("groupSwitchKeys"), list) else []
        group_switch_keys: List[str] = []
        for item in raw_gsk:
            if isinstance(item, str):
                sc_up = item.strip().upper()
                if sc_up in VALID_SHORTCUTS and sc_up != "NONE" and sc_up not in group_switch_keys:
                    group_switch_keys.append(sc_up)

        scenes.append(
            GameScene(
                id=scene_id,
                name=scene_name,
                orientation=scene_orientation,
                buttons=buttons,
                scroll_zones=scroll_zones,
                default_focus_id=default_focus,
                fingerprint=fp,
                auto_match_enabled=auto_match_enabled,
                match_regions=match_regions,
                next_scene_ids=next_scene_ids,
                folder=folder,
                group_switch_keys=group_switch_keys,
            )
        )

    if not scenes:
        return None

    prof_id = _opt_str(root, "id") or fallback_id or f"prof_{uuid.uuid4().hex[:10]}"
    try:
        updated_at = int(root.get("updatedAt", time.time() * 1000))
    except (TypeError, ValueError):
        updated_at = int(time.time() * 1000)

    return GameProfile(
        id=prof_id[:64],
        name=name,
        orientation=orientation,
        target_width=target_w,
        target_height=target_h,
        scenes=scenes,
        updated_at=updated_at,
    )


def parse_profile_json(raw: str, fallback_id: Optional[str] = None) -> Optional[GameProfile]:
    if not raw or len(raw.encode("utf-8", errors="ignore")) > MAX_PROFILE_BYTES:
        return None
    try:
        data = json.loads(raw)
    except Exception:
        return None
    return parse_profile_dict(data, fallback_id=fallback_id)


def profile_to_dict(profile: GameProfile, include_id: bool = True) -> Dict[str, Any]:
    out: Dict[str, Any] = {
        "schema": SCHEMA_VERSION,
        "name": profile.name,
        "orientation": profile.orientation,
        "targetWidth": profile.target_width,
        "targetHeight": profile.target_height,
        "scenes": [],
    }
    if include_id:
        out["id"] = profile.id
        out["updatedAt"] = profile.updated_at

    for scene in profile.scenes:
        s_dict: Dict[str, Any] = {
            "id": scene.id,
            "name": scene.name,
            "orientation": scene.orientation,
            "buttons": [],
        }
        if scene.folder:
            clean_folder = scene.folder.strip()[:MAX_FOLDER_LEN]
            if clean_folder:
                s_dict["folder"] = clean_folder
        if scene.group_switch_keys:
            clean_gsk = [
                k for k in dict.fromkeys(str(x).upper() for x in scene.group_switch_keys)
                if k in VALID_SHORTCUTS and k != "NONE"
            ]
            if clean_gsk:
                s_dict["groupSwitchKeys"] = clean_gsk
        if scene.default_focus_id:
            s_dict["defaultFocusId"] = scene.default_focus_id
        if scene.fingerprint is not None:
            fp = scene.fingerprint
            s_dict["fingerprint"] = {
                "w": fp.w,
                "h": fp.h,
                "orientation": fp.orientation,
                "luma": fp.luma,
                "edge": fp.edge,
                "r": fp.r,
                "g": fp.g,
                "b": fp.b,
            }
        for btn in scene.buttons:
            all_scs = get_button_shortcuts(btn)
            b_dict: Dict[str, Any] = {
                "id": btn.id,
                "label": btn.label,
                "category": btn.category,
                "shortcut": all_scs[0] if all_scs else "NONE",
                "gesture": btn.gesture,
                "box": {
                    "ymin": btn.box.ymin,
                    "xmin": btn.box.xmin,
                    "ymax": btn.box.ymax,
                    "xmax": btn.box.xmax,
                },
            }
            if len(all_scs) > 1:
                b_dict["extraShortcuts"] = all_scs[1:]
            if btn.target_scene_id:
                b_dict["targetSceneId"] = btn.target_scene_id
            if btn.nav_overrides:
                b_dict["navOverrides"] = dict(btn.nav_overrides)
            if btn.shortcut_only:
                b_dict["shortcutOnly"] = True
            if getattr(btn, "nav_group", 1) == 2:
                b_dict["navGroup"] = 2
            s_dict["buttons"].append(b_dict)
        if scene.scroll_zones:
            s_dict["scrollZones"] = [
                {
                    "id": z.id,
                    "label": z.label,
                    "axis": z.axis,
                    "style": z.style,
                    "distancePct": max(20, min(90, int(z.distance_pct))),
                    "durationMs": max(80, min(600, int(z.duration_ms))),
                    "wheelSteps": max(1, min(10, int(z.wheel_steps))),
                    "invert": bool(z.invert),
                    "triggers": [t for t in z.triggers if t in VALID_SCROLL_TRIGGERS] or ["right_stick", "triggers", "edge"],
                    "box": {
                        "ymin": z.box.ymin,
                        "xmin": z.box.xmin,
                        "ymax": z.box.ymax,
                        "xmax": z.box.xmax,
                    },
                }
                for z in scene.scroll_zones
            ]
        if not scene.auto_match_enabled:
            s_dict["autoMatchEnabled"] = False
        if scene.match_regions:
            serialized_regions: List[Dict[str, Any]] = []
            for r in scene.match_regions[:MAX_MATCH_REGIONS]:
                r_dict: Dict[str, Any] = {
                    "id": r.id,
                    "label": r.label,
                    "mode": r.mode if r.mode in VALID_MATCH_REGION_MODES else "include",
                    "box": {
                        "ymin": r.box.ymin,
                        "xmin": r.box.xmin,
                        "ymax": r.box.ymax,
                        "xmax": r.box.xmax,
                    },
                }
                if r.mode == "include" and r.patch is not None:
                    p = r.patch
                    r_dict["patch"] = {
                        "w": p.w,
                        "h": p.h,
                        "luma": p.luma,
                        "edge": p.edge,
                        "r": p.r,
                        "g": p.g,
                        "b": p.b,
                    }
                serialized_regions.append(r_dict)
            s_dict["matchRegions"] = serialized_regions
        if scene.next_scene_ids:
            s_dict["nextSceneIds"] = [
                tid for tid in scene.next_scene_ids[:MAX_NEXT_SCENES]
                if isinstance(tid, str) and tid and tid != scene.id
            ]
        out["scenes"].append(s_dict)
    return out


def normalize_server_url(raw: str) -> Optional[str]:
    """
    Validate an optional PadGrid server URL.
    Permits https:// for any valid host, and http:// strictly for local loopback
    (127.0.0.1 / localhost / ::1) when running the PadGrid server on the same PC.
    """
    trimmed = raw.strip().rstrip("/")
    if not trimmed:
        return ""
    if len(trimmed) > 512 or any(ch.isspace() for ch in trimmed):
        return None
    try:
        parts = urlsplit(trimmed)
    except ValueError:
        return None
    scheme = parts.scheme.lower()
    if scheme not in ("https", "http"):
        return None
    if parts.username is not None or parts.password is not None:
        return None
    host = (parts.hostname or "").strip().lower()
    if not host:
        return None
    if scheme == "http" and host not in LOOPBACK_HOSTS:
        return None
    if host != "::1" and (".." in host or not HOST_RE.match(host)):
        return None
    try:
        port = parts.port
    except ValueError:
        return None
    if port is not None and not (1 <= port <= 65535):
        return None
    return trimmed


class ProfileStore:
    def __init__(self, base_dir: Optional[Path] = None) -> None:
        self.base_dir = base_dir or app_data_dir()
        self.base_dir.mkdir(parents=True, exist_ok=True)
        self.state_file = self.base_dir / "state.json"

    def load(self) -> Tuple[List[GameProfile], Optional[str], AppPrefs]:
        if not self.state_file.exists():
            starter = self._load_bundled_starter()
            profiles = [starter] if starter else []
            active_id = starter.id if starter else None
            prefs = AppPrefs()
            self.save(profiles, active_id, prefs)
            return profiles, active_id, prefs

        try:
            raw = json.loads(self.state_file.read_text(encoding="utf-8"))
        except Exception:
            return [], None, AppPrefs()

        profiles: List[GameProfile] = []
        for item in raw.get("profiles", []) if isinstance(raw.get("profiles"), list) else []:
            parsed = parse_profile_dict(item)
            if parsed is not None:
                profiles.append(parsed)

        active_id = raw.get("activeProfileId") if isinstance(raw.get("activeProfileId"), str) else None
        if active_id and not any(p.id == active_id for p in profiles):
            active_id = profiles[0].id if profiles else None
        elif not active_id and profiles:
            active_id = profiles[0].id

        prefs = self._parse_prefs(raw.get("prefs"))
        return profiles, active_id, prefs

    def _load_bundled_starter(self) -> Optional[GameProfile]:
        path = resource_path("assets/default_profile.json")
        if not path.exists():
            return None
        try:
            data = path.read_text(encoding="utf-8")
        except Exception:
            return None
        return parse_profile_json(data, fallback_id="prof_bundled_default")

    def _parse_prefs(self, obj: Any) -> AppPrefs:
        p = AppPrefs()
        if not isinstance(obj, dict):
            return p
        im = obj.get("inputMode")
        if im in VALID_INPUT_MODES:
            p.input_mode = im
        serial = obj.get("adbSerial")
        if isinstance(serial, str):
            p.adb_serial = serial.strip()[:64]
        ss = obj.get("scrollStyle")
        if ss in VALID_SCROLL_STYLES:
            p.scroll_style = ss
        p.return_cursor = bool(obj.get("returnCursor", p.return_cursor))
        gs = obj.get("glyphStyle")
        if gs in VALID_GLYPHS:
            p.glyph_style = gs
        try:
            p.deadzone = max(0.08, min(0.55, float(obj.get("deadzone", p.deadzone))))
        except (TypeError, ValueError):
            pass
        try:
            p.repeat_ms = max(80, min(400, int(obj.get("repeatMs", p.repeat_ms))))
        except (TypeError, ValueError):
            pass
        try:
            p.cursor_speed = max(4, min(36, int(obj.get("cursorSpeed", p.cursor_speed))))
        except (TypeError, ValueError):
            pass
        p.wrap_around = bool(obj.get("wrapAround", p.wrap_around))
        p.show_all_frames = bool(obj.get("showAllFrames", p.show_all_frames))
        p.show_scroll_zones = bool(obj.get("showScrollZones", p.show_scroll_zones))
        p.rumble_enabled = bool(obj.get("rumbleEnabled", p.rumble_enabled))
        p.auto_match_scene = bool(obj.get("autoMatchScene", p.auto_match_scene))
        try:
            p.match_threshold = max(0.60, min(0.95, float(obj.get("matchThreshold", p.match_threshold))))
        except (TypeError, ValueError):
            pass
        try:
            p.match_interval_ms = max(250, min(2000, int(obj.get("matchIntervalMs", p.match_interval_ms))))
        except (TypeError, ValueError):
            pass
        p.show_live_preview = bool(obj.get("showLivePreview", p.show_live_preview))
        raw_url = obj.get("serverUrl")
        if isinstance(raw_url, str):
            safe = normalize_server_url(raw_url)
            p.server_url = safe or ""
        p.minimize_to_tray = bool(obj.get("minimizeToTray", p.minimize_to_tray))
        return p

    def save(self, profiles: List[GameProfile], active_id: Optional[str], prefs: AppPrefs) -> None:
        safe_url = normalize_server_url(prefs.server_url) or ""
        payload = {
            "version": 1,
            "activeProfileId": active_id,
            "profiles": [profile_to_dict(p, include_id=True) for p in profiles],
            "prefs": {
                "inputMode": prefs.input_mode,
                "adbSerial": prefs.adb_serial,
                "scrollStyle": prefs.scroll_style,
                "returnCursor": prefs.return_cursor,
                "glyphStyle": prefs.glyph_style,
                "deadzone": round(prefs.deadzone, 3),
                "repeatMs": prefs.repeat_ms,
                "cursorSpeed": prefs.cursor_speed,
                "wrapAround": prefs.wrap_around,
                "showAllFrames": prefs.show_all_frames,
                "showScrollZones": prefs.show_scroll_zones,
                "rumbleEnabled": prefs.rumble_enabled,
                "autoMatchScene": prefs.auto_match_scene,
                "matchThreshold": round(prefs.match_threshold, 3),
                "matchIntervalMs": max(250, min(2000, int(prefs.match_interval_ms))),
                "showLivePreview": bool(prefs.show_live_preview),
                "serverUrl": safe_url,
                "minimizeToTray": prefs.minimize_to_tray,
            },
        }
        tmp = self.state_file.with_suffix(".tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(self.state_file)
