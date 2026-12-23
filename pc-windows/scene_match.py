from __future__ import annotations

import base64
import math
from collections import OrderedDict
from typing import Iterable, List, Optional, Tuple

from models import (
    Box2D,
    GameScene,
    MatchCandidate,
    MatchRegion,
    RegionPatch,
    SceneFingerprint,
    VirtualButton,
)

GRID_LONG = 20
GRID_SHORT = 12
PATCH_W = 16
PATCH_H = 10

_DECODE_CACHE_MAX = 1024
_WEIGHT_CACHE_MAX = 1024
_decode_cache: "OrderedDict[object, Tuple[bytes, bytes, bytes, bytes, bytes]]" = OrderedDict()
_weight_cache: "OrderedDict[Tuple, Tuple[List[float], float]]" = OrderedDict()


def _decode_channels(
    obj: SceneFingerprint | RegionPatch,
) -> Optional[Tuple[bytes, bytes, bytes, bytes, bytes]]:
    cached = _decode_cache.get(obj)
    if cached is not None:
        _decode_cache.move_to_end(obj)
        return cached
    expected = obj.w * obj.h
    try:
        luma = base64.b64decode(obj.luma, validate=False)
        edge = base64.b64decode(obj.edge, validate=False)
        r = base64.b64decode(obj.r, validate=False)
        g = base64.b64decode(obj.g, validate=False)
        b = base64.b64decode(obj.b, validate=False)
    except Exception:
        return None
    if not (len(luma) == len(edge) == len(r) == len(g) == len(b) == expected):
        return None
    decoded = (luma, edge, r, g, b)
    _decode_cache[obj] = decoded
    if len(_decode_cache) > _DECODE_CACHE_MAX:
        _decode_cache.popitem(last=False)
    return decoded


def _build_edge_bytes(w: int, h: int, luma: bytearray) -> bytes:
    edge = bytearray(w * h)
    for y in range(h):
        row = y * w
        for x in range(w):
            idx = row + x
            c = luma[idx]
            left = luma[idx - 1] if x > 0 else c
            right = luma[idx + 1] if x < w - 1 else c
            up = luma[idx - w] if y > 0 else c
            down = luma[idx + w] if y < h - 1 else c
            mag = round((abs(right - left) + abs(down - up)) * 0.75)
            edge[idx] = 255 if mag > 255 else mag
    return bytes(edge)


def extract_fingerprint_from_rgb(
    rgb_pixels: Iterable[Tuple[int, int, int]],
    w: int,
    h: int,
    orientation: str,
) -> Optional[SceneFingerprint]:
    """Build a SceneFingerprint from an already-resized w*h sequence of (r, g, b) tuples."""
    pixels = list(rgb_pixels)
    n = w * h
    if n <= 0 or len(pixels) != n:
        return None

    r_arr = bytearray(n)
    g_arr = bytearray(n)
    b_arr = bytearray(n)
    luma = bytearray(n)
    for i, (rv, gv, bv) in enumerate(pixels):
        r_arr[i] = rv & 0xFF
        g_arr[i] = gv & 0xFF
        b_arr[i] = bv & 0xFF
        lv = round(0.299 * rv + 0.587 * gv + 0.114 * bv)
        luma[i] = 0 if lv < 0 else (255 if lv > 255 else lv)

    return _finalize_fingerprint(w, h, orientation, luma, r_arr, g_arr, b_arr)


def _finalize_fingerprint(
    w: int,
    h: int,
    orientation: str,
    luma: bytearray,
    r_arr: bytearray,
    g_arr: bytearray,
    b_arr: bytearray,
) -> SceneFingerprint:
    luma_b = bytes(luma)
    edge_b = _build_edge_bytes(w, h, luma)
    r_b = bytes(r_arr)
    g_b = bytes(g_arr)
    b_b = bytes(b_arr)

    fp = SceneFingerprint(
        w=w,
        h=h,
        orientation=orientation,
        luma=base64.b64encode(luma_b).decode("ascii"),
        edge=base64.b64encode(edge_b).decode("ascii"),
        r=base64.b64encode(r_b).decode("ascii"),
        g=base64.b64encode(g_b).decode("ascii"),
        b=base64.b64encode(b_b).decode("ascii"),
    )
    _decode_cache[fp] = (luma_b, edge_b, r_b, g_b, b_b)
    if len(_decode_cache) > _DECODE_CACHE_MAX:
        _decode_cache.popitem(last=False)
    return fp


def _sample_region_bgra(
    raw_bgra: bytes | bytearray | memoryview,
    src_w: int,
    src_h: int,
    xmin_n: float,
    ymin_n: float,
    xmax_n: float,
    ymax_n: float,
    w: int,
    h: int,
) -> Optional[Tuple[bytearray, bytearray, bytearray, bytearray]]:
    if src_w <= 0 or src_h <= 0 or w <= 0 or h <= 0:
        return None
    mv = memoryview(raw_bgra)
    if len(mv) < src_w * src_h * 4:
        return None

    x_start = max(0.0, min(1.0, xmin_n / 1000.0)) * src_w
    x_end = max(x_start + 1.0, min(float(src_w), (xmax_n / 1000.0) * src_w))
    y_start = max(0.0, min(1.0, ymin_n / 1000.0)) * src_h
    y_end = max(y_start + 1.0, min(float(src_h), (ymax_n / 1000.0) * src_h))

    n = w * h
    r_arr = bytearray(n)
    g_arr = bytearray(n)
    b_arr = bytearray(n)
    luma = bytearray(n)

    row_stride = src_w * 4
    cell_w = (x_end - x_start) / float(w)
    cell_h = (y_end - y_start) / float(h)
    dx_off = max(1, int(cell_w * 0.25))
    dy_off = max(1, int(cell_h * 0.25))
    max_x = src_w - 1
    max_y = src_h - 1

    idx = 0
    for gy in range(h):
        cy = int(y_start + (gy + 0.5) * cell_h)
        if cy > max_y:
            cy = max_y
        y0 = 0 if cy - dy_off < 0 else cy - dy_off
        y2 = max_y if cy + dy_off > max_y else cy + dy_off
        r0 = y0 * row_stride
        r1 = cy * row_stride
        r2 = y2 * row_stride
        for gx in range(w):
            cx = int(x_start + (gx + 0.5) * cell_w)
            if cx > max_x:
                cx = max_x
            x0 = (0 if cx - dx_off < 0 else cx - dx_off) * 4
            x1 = cx * 4
            x2 = (max_x if cx + dx_off > max_x else cx + dx_off) * 4

            sb = (
                mv[r0 + x0] + mv[r0 + x1] + mv[r0 + x2]
                + mv[r1 + x0] + mv[r1 + x1] + mv[r1 + x2]
                + mv[r2 + x0] + mv[r2 + x1] + mv[r2 + x2]
            )
            sg = (
                mv[r0 + x0 + 1] + mv[r0 + x1 + 1] + mv[r0 + x2 + 1]
                + mv[r1 + x0 + 1] + mv[r1 + x1 + 1] + mv[r1 + x2 + 1]
                + mv[r2 + x0 + 1] + mv[r2 + x1 + 1] + mv[r2 + x2 + 1]
            )
            sr = (
                mv[r0 + x0 + 2] + mv[r0 + x1 + 2] + mv[r0 + x2 + 2]
                + mv[r1 + x0 + 2] + mv[r1 + x1 + 2] + mv[r1 + x2 + 2]
                + mv[r2 + x0 + 2] + mv[r2 + x1 + 2] + mv[r2 + x2 + 2]
            )
            bv = sb // 9
            gv = sg // 9
            rv = sr // 9
            r_arr[idx] = rv
            g_arr[idx] = gv
            b_arr[idx] = bv
            lv = (77 * rv + 150 * gv + 29 * bv + 128) >> 8
            luma[idx] = 255 if lv > 255 else lv
            idx += 1

    return luma, r_arr, g_arr, b_arr


def extract_fingerprint_from_bgra(
    raw_bgra: bytes | bytearray | memoryview,
    src_w: int,
    src_h: int,
    orientation_override: Optional[str] = None,
) -> Optional[SceneFingerprint]:
    """Zero-copy 20x12 / 12x20 SceneFingerprint directly from raw BGRA capture bytes."""
    if src_w <= 0 or src_h <= 0:
        return None
    orientation = orientation_override or ("portrait" if src_h > src_w else "landscape")
    w = GRID_SHORT if orientation == "portrait" else GRID_LONG
    h = GRID_LONG if orientation == "portrait" else GRID_SHORT
    sampled = _sample_region_bgra(raw_bgra, src_w, src_h, 0.0, 0.0, 1000.0, 1000.0, w, h)
    if sampled is None:
        return None
    luma, r_arr, g_arr, b_arr = sampled
    return _finalize_fingerprint(w, h, orientation, luma, r_arr, g_arr, b_arr)


def extract_patch_channels_from_bgra(
    raw_bgra: bytes | bytearray | memoryview,
    src_w: int,
    src_h: int,
    box: Box2D,
    pw: int = PATCH_W,
    ph: int = PATCH_H,
) -> Optional[Tuple[bytes, bytes, bytes, bytes, bytes]]:
    """Sample a mini-patch directly to raw channel bytes without base64 encoding or cache eviction."""
    sampled = _sample_region_bgra(
        raw_bgra, src_w, src_h, box.xmin, box.ymin, box.xmax, box.ymax, pw, ph
    )
    if sampled is None:
        return None
    luma, r_arr, g_arr, b_arr = sampled
    return bytes(luma), _build_edge_bytes(pw, ph, luma), bytes(r_arr), bytes(g_arr), bytes(b_arr)


def extract_patch_from_bgra(
    raw_bgra: bytes | bytearray | memoryview,
    src_w: int,
    src_h: int,
    box: Box2D,
    pw: int = PATCH_W,
    ph: int = PATCH_H,
) -> Optional[RegionPatch]:
    """Extract a high-resolution mini-patch directly from raw BGRA bytes inside box (0..1000)."""
    channels = extract_patch_channels_from_bgra(raw_bgra, src_w, src_h, box, pw, ph)
    if channels is None:
        return None
    luma_b, edge_b, r_b, g_b, b_b = channels
    patch = RegionPatch(
        w=pw,
        h=ph,
        luma=base64.b64encode(luma_b).decode("ascii"),
        edge=base64.b64encode(edge_b).decode("ascii"),
        r=base64.b64encode(r_b).decode("ascii"),
        g=base64.b64encode(g_b).decode("ascii"),
        b=base64.b64encode(b_b).decode("ascii"),
    )
    _decode_cache[patch] = channels
    if len(_decode_cache) > _DECODE_CACHE_MAX:
        _decode_cache.popitem(last=False)
    return patch


def extract_patch_from_pil(
    image,
    box: Box2D,
    pw: int = PATCH_W,
    ph: int = PATCH_H,
) -> Optional[RegionPatch]:
    """Extract a 16x10 RegionPatch from a Pillow Image inside normalized box (0..1000)."""
    from PIL import Image

    if image is None or image.width <= 0 or image.height <= 0:
        return None
    w_px, h_px = image.size
    left = max(0, min(w_px - 1, int(round((box.xmin / 1000.0) * w_px))))
    top = max(0, min(h_px - 1, int(round((box.ymin / 1000.0) * h_px))))
    right = max(left + 1, min(w_px, int(round((box.xmax / 1000.0) * w_px))))
    bottom = max(top + 1, min(h_px, int(round((box.ymax / 1000.0) * h_px))))
    crop = image.crop((left, top, right, bottom)).convert("RGB").resize((pw, ph), Image.Resampling.BILINEAR)
    pixels = list(crop.getdata())
    n = pw * ph
    r_arr = bytearray(n)
    g_arr = bytearray(n)
    b_arr = bytearray(n)
    luma = bytearray(n)
    for i, (rv, gv, bv) in enumerate(pixels):
        r_arr[i] = rv & 0xFF
        g_arr[i] = gv & 0xFF
        b_arr[i] = bv & 0xFF
        lv = round(0.299 * rv + 0.587 * gv + 0.114 * bv)
        luma[i] = 0 if lv < 0 else (255 if lv > 255 else lv)

    luma_b = bytes(luma)
    edge_b = _build_edge_bytes(pw, ph, luma)
    r_b = bytes(r_arr)
    g_b = bytes(g_arr)
    b_b = bytes(b_arr)
    patch = RegionPatch(
        w=pw,
        h=ph,
        luma=base64.b64encode(luma_b).decode("ascii"),
        edge=base64.b64encode(edge_b).decode("ascii"),
        r=base64.b64encode(r_b).decode("ascii"),
        g=base64.b64encode(g_b).decode("ascii"),
        b=base64.b64encode(b_b).decode("ascii"),
    )
    _decode_cache[patch] = (luma_b, edge_b, r_b, g_b, b_b)
    if len(_decode_cache) > _DECODE_CACHE_MAX:
        _decode_cache.popitem(last=False)
    return patch


def extract_fingerprint_from_pil(
    image, orientation_override: Optional[str] = None
) -> Optional[SceneFingerprint]:
    """Extract a 20x12 / 12x20 SceneFingerprint from a Pillow Image (no NumPy required)."""
    from PIL import Image

    if image is None or image.width <= 0 or image.height <= 0:
        return None
    orientation = orientation_override or (
        "portrait" if image.height > image.width else "landscape"
    )
    w = GRID_SHORT if orientation == "portrait" else GRID_LONG
    h = GRID_LONG if orientation == "portrait" else GRID_SHORT
    resized = image.convert("RGB").resize((w, h), Image.Resampling.BILINEAR)
    return extract_fingerprint_from_rgb(resized.getdata(), w, h, orientation)


def compute_frame_delta(a: SceneFingerprint, b: SceneFingerprint) -> float:
    if a.w != b.w or a.h != b.h:
        return 1.0
    da = _decode_channels(a)
    db = _decode_channels(b)
    if da is None or db is None:
        return 1.0
    la, ea = da[0], da[1]
    lb, eb = db[0], db[1]
    n = len(la)
    if n == 0:
        return 1.0
    total = 0.0
    for i in range(n):
        total += abs(la[i] - lb[i]) * 0.55 + abs(ea[i] - eb[i]) * 0.45
    return total / (n * 255.0)


def _get_anchor_weights(
    w: int,
    h: int,
    buttons: Optional[List[VirtualButton]],
    ignore_regions: Optional[List[MatchRegion]] = None,
) -> Tuple[List[float], float]:
    box_sig = (
        tuple((btn.box.ymin, btn.box.xmin, btn.box.ymax, btn.box.xmax) for btn in buttons)
        if buttons
        else ()
    )
    ign_sig = (
        tuple((r.box.ymin, r.box.xmin, r.box.ymax, r.box.xmax) for r in ignore_regions)
        if ignore_regions
        else ()
    )
    key = (w, h, box_sig, ign_sig)
    cached = _weight_cache.get(key)
    if cached is not None:
        _weight_cache.move_to_end(key)
        return cached

    weights = [0.75] * (w * h)
    w_sum = 0.0
    for y in range(h):
        ny = ((y + 0.5) / h) * 1000.0
        is_edge_y = ny < 170.0 or ny > 830.0
        row = y * w
        for x in range(w):
            nx = ((x + 0.5) / w) * 1000.0
            ignored = False
            if ign_sig:
                for ymin, xmin, ymax, xmax in ign_sig:
                    if xmin <= nx <= xmax and ymin <= ny <= ymax:
                        ignored = True
                        break
            if ignored:
                weights[row + x] = 0.0
                continue
            is_edge_x = nx < 180.0 or nx > 820.0
            wt = 1.55 if (is_edge_y or is_edge_x) else 0.75
            if box_sig:
                for ymin, xmin, ymax, xmax in box_sig:
                    if xmin <= nx <= xmax and ymin <= ny <= ymax:
                        wt = 2.8
                        break
            weights[row + x] = wt
            w_sum += wt

    result = (weights, w_sum)
    _weight_cache[key] = result
    if len(_weight_cache) > _WEIGHT_CACHE_MAX:
        _weight_cache.popitem(last=False)
    return result


def _score_decoded_channels(
    dp: Tuple[bytes, bytes, bytes, bytes, bytes],
    dt: Tuple[bytes, bytes, bytes, bytes, bytes],
    weights: Optional[List[float]] = None,
) -> float:
    lp_arr, ep_arr, rp_arr, gp_arr, bp_arr = dp
    lt_arr, et_arr, rt_arr, gt_arr, bt_arr = dt
    n = len(lp_arr)
    if n == 0:
        return 0.0

    w_sum = 0.0
    mean_p = 0.0
    mean_t = 0.0
    edge_dot = 0.0
    edge_norm_p = 0.0
    edge_norm_t = 0.0
    color_err = 0.0
    luma_err = 0.0

    for i in range(n):
        wt = weights[i] if weights is not None else 1.0
        if wt <= 0.0:
            continue
        lp = lp_arr[i]
        lt = lt_arr[i]
        ep = ep_arr[i]
        et = et_arr[i]
        w_sum += wt
        mean_p += wt * lp
        mean_t += wt * lt
        edge_dot += wt * ep * et
        edge_norm_p += wt * ep * ep
        edge_norm_t += wt * et * et
        color_err += wt * (
            (abs(rp_arr[i] - rt_arr[i]) + abs(gp_arr[i] - gt_arr[i]) + abs(bp_arr[i] - bt_arr[i]))
            / 765.0
        )
        luma_err += wt * (abs(lp - lt) / 255.0)

    if w_sum <= 0.0:
        return 0.0
    mean_p /= w_sum
    mean_t /= w_sum

    cov = 0.0
    var_p = 0.0
    var_t = 0.0
    for i in range(n):
        wt = weights[i] if weights is not None else 1.0
        if wt <= 0.0:
            continue
        a = lp_arr[i] - mean_p
        b = lt_arr[i] - mean_t
        cov += wt * a * b
        var_p += wt * a * a
        var_t += wt * b * b

    luma_direct = max(0.0, 1.0 - luma_err / w_sum)
    zncc = (
        max(0.0, min(1.0, (cov / math.sqrt(var_p * var_t) + 1.0) / 2.0))
        if (var_p > 25.0 and var_t > 25.0)
        else luma_direct
    )
    edge_sim = (
        max(0.0, min(1.0, edge_dot / math.sqrt(edge_norm_p * edge_norm_t)))
        if (edge_norm_p > 20.0 and edge_norm_t > 20.0)
        else luma_direct
    )
    color_sim = max(0.0, 1.0 - color_err / w_sum)

    combined = 0.34 * zncc + 0.30 * edge_sim + 0.20 * color_sim + 0.16 * luma_direct
    return max(0.0, min(1.0, combined))


def compare_patches(probe: RegionPatch, target: RegionPatch) -> float:
    if probe.w != target.w or probe.h != target.h:
        return 0.0
    dp = _decode_channels(probe)
    dt = _decode_channels(target)
    if dp is None or dt is None:
        return 0.0
    return _score_decoded_channels(dp, dt, None)


def compare_fingerprints(
    probe: SceneFingerprint,
    target: SceneFingerprint,
    target_buttons: Optional[List[VirtualButton]] = None,
    ignore_regions: Optional[List[MatchRegion]] = None,
) -> float:
    """Compare two fingerprints matching src/utils/sceneMatch.ts (0.0..1.0)."""
    if probe.w != target.w or probe.h != target.h:
        return 0.0
    dp = _decode_channels(probe)
    dt = _decode_channels(target)
    if dp is None or dt is None:
        return 0.0
    weights, w_sum = _get_anchor_weights(target.w, target.h, target_buttons, ignore_regions)
    if w_sum <= 0.0:
        return 0.0
    return _score_decoded_channels(dp, dt, weights)


def _compare_grid_region(
    probe: SceneFingerprint,
    target: SceneFingerprint,
    box: Box2D,
) -> float:
    if probe.w != target.w or probe.h != target.h:
        return 0.0
    dp = _decode_channels(probe)
    dt = _decode_channels(target)
    if dp is None or dt is None:
        return 0.0
    w, h = target.w, target.h
    weights = [0.0] * (w * h)
    active = 0
    for y in range(h):
        ny = ((y + 0.5) / h) * 1000.0
        if box.ymin <= ny <= box.ymax:
            row = y * w
            for x in range(w):
                nx = ((x + 0.5) / w) * 1000.0
                if box.xmin <= nx <= box.xmax:
                    weights[row + x] = 1.0
                    active += 1
    if active == 0:
        # Box is smaller than one grid cell -> pick cell containing center
        cx = max(0, min(w - 1, int((box.center_x / 1000.0) * w)))
        cy = max(0, min(h - 1, int((box.center_y / 1000.0) * h)))
        weights[cy * w + cx] = 1.0
    return _score_decoded_channels(dp, dt, weights)


def compare_scene(
    probe_fp: Optional[SceneFingerprint],
    scene: GameScene,
    *,
    live_bgra: Optional[bytes | bytearray | memoryview] = None,
    src_w: int = 0,
    src_h: int = 0,
    _patch_memo: Optional[dict] = None,
) -> Optional[float]:
    if not scene.auto_match_enabled:
        return None

    include_regions = [r for r in scene.match_regions if r.mode == "include"]
    ignore_regions = [r for r in scene.match_regions if r.mode == "ignore"]

    if include_regions:
        scores: List[float] = []
        for reg in include_regions:
            if reg.patch is not None and live_bgra is not None and src_w > 0 and src_h > 0:
                memo_key = (reg.box.ymin, reg.box.xmin, reg.box.ymax, reg.box.xmax, reg.patch.w, reg.patch.h)
                if _patch_memo is not None and memo_key in _patch_memo:
                    probe_ch = _patch_memo[memo_key]
                else:
                    probe_ch = extract_patch_channels_from_bgra(
                        live_bgra, src_w, src_h, reg.box, reg.patch.w, reg.patch.h
                    )
                    if _patch_memo is not None:
                        _patch_memo[memo_key] = probe_ch
                target_ch = _decode_channels(reg.patch)
                if probe_ch is not None and target_ch is not None:
                    scores.append(_score_decoded_channels(probe_ch, target_ch, None))
                    continue
            if probe_fp is not None and scene.fingerprint is not None:
                scores.append(_compare_grid_region(probe_fp, scene.fingerprint, reg.box))
        if not scores:
            return None
        mean_s = sum(scores) / len(scores)
        min_s = min(scores)
        return max(0.0, min(1.0, 0.60 * mean_s + 0.40 * min_s))

    if probe_fp is None or scene.fingerprint is None:
        return None
    return compare_fingerprints(probe_fp, scene.fingerprint, scene.buttons, ignore_regions or None)


def find_top_scene_matches(
    probe_fp: Optional[SceneFingerprint],
    scenes: List[GameScene],
    threshold: float,
    *,
    live_bgra: Optional[bytes | bytearray | memoryview] = None,
    src_w: int = 0,
    src_h: int = 0,
    scope: str = "global",
) -> Tuple[Optional[MatchCandidate], Optional[MatchCandidate]]:
    candidates: List[MatchCandidate] = []
    patch_memo: dict = {}
    checked_count = 0
    for scene in scenes:
        if not scene.auto_match_enabled:
            continue
        checked_count += 1
        score = compare_scene(
            probe_fp,
            scene,
            live_bgra=live_bgra,
            src_w=src_w,
            src_h=src_h,
            _patch_memo=patch_memo,
        )
        if score is None:
            continue
        candidates.append(
            MatchCandidate(
                scene_id=scene.id,
                scene_name=scene.name,
                score=score,
                matched=score >= threshold,
                scope=scope,
                checked_count=0,
            )
        )
    if not candidates:
        return None, None
    candidates.sort(key=lambda c: c.score, reverse=True)
    b = candidates[0]
    best = MatchCandidate(
        scene_id=b.scene_id,
        scene_name=b.scene_name,
        score=b.score,
        matched=b.matched,
        scope=scope,
        checked_count=checked_count,
    )
    runner_up: Optional[MatchCandidate] = None
    if len(candidates) > 1:
        r = candidates[1]
        runner_up = MatchCandidate(
            scene_id=r.scene_id,
            scene_name=r.scene_name,
            score=r.score,
            matched=r.matched,
            scope=scope,
            checked_count=checked_count,
        )
    return best, runner_up


def find_best_scene_match(
    probe: SceneFingerprint,
    scenes: List[GameScene],
    threshold: float,
    *,
    live_bgra: Optional[bytes | bytearray | memoryview] = None,
    src_w: int = 0,
    src_h: int = 0,
) -> Optional[MatchCandidate]:
    best, _ = find_top_scene_matches(
        probe,
        scenes,
        threshold,
        live_bgra=live_bgra,
        src_w=src_w,
        src_h=src_h,
    )
    return best
