from __future__ import annotations

import base64
import io
import threading
import time
from dataclasses import dataclass
from typing import Callable, List, Optional, Tuple

from models import GameScene, MatchCandidate, SceneFingerprint
from scene_match import (
    compute_frame_delta,
    extract_fingerprint_from_bgra,
    extract_fingerprint_from_pil,
    find_top_scene_matches,
)
from scene_transitions import (
    TRANSITION_FALLBACK_MISS_LIMIT,
    get_linked_candidate_scenes,
)
from win32_bridge import PhysicalRect, adb_screencap_png, get_virtual_screen_rect

MAX_SCAN_LONG_EDGE = 1280
SETTLE_DELTA_THRESHOLD = 0.028


@dataclass(frozen=True)
class CapturedFrame:
    image: object  # PIL.Image.Image
    width: int
    height: int
    orientation: str
    fingerprint: SceneFingerprint


@dataclass(frozen=True)
class MatchTickResult:
    candidate: Optional[MatchCandidate]
    runner_up: Optional[MatchCandidate] = None
    thumb_rgb: Optional[bytes] = None
    thumb_w: int = 0
    thumb_h: int = 0
    elapsed_ms: float = 0.0


def _clamp_rect_to_screen(rect: PhysicalRect) -> Optional[Tuple[int, int, int, int]]:
    if rect.width < 32 or rect.height < 32:
        return None
    vs = get_virtual_screen_rect()
    left = max(vs.left, rect.left)
    top = max(vs.top, rect.top)
    right = min(vs.right, rect.right)
    bottom = min(vs.bottom, rect.bottom)
    w = right - left
    h = bottom - top
    if w < 32 or h < 32:
        return None
    return left, top, w, h


def _downscale_bgra_to_rgb(
    raw_bgra: bytes, src_w: int, src_h: int, max_w: int = 640, max_h: int = 360
) -> Tuple[bytes, int, int]:
    """Fast stride-sampled BGRA -> RGB thumbnail on the worker thread without full-res Pillow copy."""
    scale = min(1.0, max_w / float(max(1, src_w)), max_h / float(max(1, src_h)))
    tw = max(1, int(round(src_w * scale)))
    th = max(1, int(round(src_h * scale)))
    mv = memoryview(raw_bgra)
    out = bytearray(tw * th * 3)
    row_stride = src_w * 4
    o = 0
    for ty in range(th):
        sy = int(ty * src_h / th)
        if sy >= src_h:
            sy = src_h - 1
        row_off = sy * row_stride
        for tx in range(tw):
            sx = int(tx * src_w / tw)
            if sx >= src_w:
                sx = src_w - 1
            off = row_off + sx * 4
            out[o] = mv[off + 2]
            out[o + 1] = mv[off + 1]
            out[o + 2] = mv[off]
            o += 3
    return bytes(out), tw, th


class ScreenCapturer:
    """Fast target-window capturer via mss + Pillow, with optional ADB fallback."""

    def __init__(self) -> None:
        self._sct = None

    def _get_sct(self):
        if self._sct is None:
            import mss

            self._sct = mss.mss()
        return self._sct

    def close(self) -> None:
        if self._sct is not None:
            try:
                self._sct.close()
            except Exception:
                pass
            self._sct = None

    def capture_rect(self, rect: PhysicalRect) -> Optional[CapturedFrame]:
        bounds = _clamp_rect_to_screen(rect)
        if bounds is None:
            return None
        left, top, w, h = bounds
        from PIL import Image

        try:
            sct = self._get_sct()
            shot = sct.grab({"left": left, "top": top, "width": w, "height": h})
            img = Image.frombytes("RGB", shot.size, shot.bgra, "raw", "BGRX")
        except Exception:
            return None

        orientation = "portrait" if h > w else "landscape"
        fp = extract_fingerprint_from_bgra(shot.bgra, w, h, orientation)
        if fp is None:
            fp = extract_fingerprint_from_pil(img, orientation)
        if fp is None:
            return None
        return CapturedFrame(image=img, width=w, height=h, orientation=orientation, fingerprint=fp)

    def capture_thumbnail(self, rect: PhysicalRect) -> Optional[Tuple[bytes, int, int]]:
        bounds = _clamp_rect_to_screen(rect)
        if bounds is None:
            return None
        left, top, w, h = bounds
        try:
            sct = self._get_sct()
            shot = sct.grab({"left": left, "top": top, "width": w, "height": h})
            return _downscale_bgra_to_rgb(shot.bgra, w, h, 640, 360)
        except Exception:
            return None

    def capture_adb(self, serial: str) -> Optional[CapturedFrame]:
        from PIL import Image

        png_bytes = adb_screencap_png(serial)
        if not png_bytes:
            return None
        try:
            img = Image.open(io.BytesIO(png_bytes)).convert("RGB")
        except Exception:
            return None
        w, h = img.size
        orientation = "portrait" if h > w else "landscape"
        fp = extract_fingerprint_from_pil(img, orientation)
        if fp is None:
            return None
        return CapturedFrame(image=img, width=w, height=h, orientation=orientation, fingerprint=fp)


class BackgroundMatchWorker:
    """
    Dedicated background thread for auto scene matching & preview thumbnails.
    Never blocks the Qt UI thread, 60 Hz gamepad polling, or overlay animations.
    Uses thread-local mss capture and zero-copy BGRA grid subsampling.
    """

    def __init__(self, on_result: Callable[[MatchTickResult], None]) -> None:
        self._on_result = on_result
        self._lock = threading.Lock()
        self._wake = threading.Event()
        self._stop = False
        self._rect: Optional[PhysicalRect] = None
        self._scenes: List[GameScene] = []
        self._match_enabled = False
        self._threshold = 0.78
        self._interval_s = 0.75
        self._want_thumb = False
        self._last_fp: Optional[SceneFingerprint] = None
        self._last_thumb_ts = 0.0
        self._force_thumb = False
        self._active_scene_id: Optional[str] = None
        self._active_links_sig: Tuple[str, ...] = ()
        self._miss_streak = 0
        self._thread = threading.Thread(target=self._loop, name="PadGridMatch", daemon=True)
        self._thread.start()

    def configure(
        self,
        *,
        rect: Optional[PhysicalRect],
        scenes: List[GameScene],
        match_enabled: bool,
        threshold: float,
        interval_ms: int,
        want_thumb: bool,
        active_scene_id: Optional[str] = None,
    ) -> None:
        with self._lock:
            rect_changed = rect != self._rect
            scene_changed = active_scene_id != self._active_scene_id
            cur_scene = (
                next((s for s in scenes if s.id == active_scene_id), None)
                if active_scene_id
                else None
            )
            links_sig: Tuple[str, ...] = (
                tuple(
                    sorted(
                        {
                            *(tid for tid in cur_scene.next_scene_ids if tid),
                            *(b.target_scene_id for b in cur_scene.buttons if b.target_scene_id),
                        }
                    )
                )
                if cur_scene is not None
                else ()
            )
            links_changed = links_sig != self._active_links_sig
            self._rect = rect
            self._scenes = scenes
            self._match_enabled = match_enabled
            self._threshold = max(0.60, min(0.95, float(threshold)))
            self._interval_s = max(0.25, min(2.0, float(interval_ms) / 1000.0))
            self._want_thumb = want_thumb
            self._active_scene_id = active_scene_id
            self._active_links_sig = links_sig
            if scene_changed or links_changed:
                self._miss_streak = 0
            if rect_changed:
                self._last_fp = None
                self._miss_streak = 0
                self._force_thumb = True
        if rect is not None and (match_enabled or want_thumb):
            self._wake.set()

    def request_snapshot(self) -> None:
        with self._lock:
            self._force_thumb = True
        self._wake.set()

    def close(self) -> None:
        with self._lock:
            self._stop = True
        self._wake.set()
        self._thread.join(timeout=1.5)

    def _loop(self) -> None:
        sct = None
        try:
            while True:
                with self._lock:
                    if self._stop:
                        return
                    rect = self._rect
                    scenes = self._scenes
                    match_enabled = self._match_enabled
                    threshold = self._threshold
                    interval_s = self._interval_s
                    want_thumb = self._want_thumb
                    force_thumb = self._force_thumb
                    active_scene_id = self._active_scene_id
                    if force_thumb:
                        self._force_thumb = False

                active = rect is not None and (match_enabled or want_thumb or force_thumb)
                if not active:
                    self._wake.wait(timeout=0.35)
                    self._wake.clear()
                    continue

                t0 = time.perf_counter()
                bounds = _clamp_rect_to_screen(rect)  # type: ignore[arg-type]
                if bounds is None:
                    self._wake.wait(timeout=interval_s)
                    self._wake.clear()
                    continue

                left, top, w, h = bounds
                shot = None
                try:
                    if sct is None:
                        import mss

                        sct = mss.mss()
                    shot = sct.grab({"left": left, "top": top, "width": w, "height": h})
                except Exception:
                    # Recreate mss instance cleanly if monitor topology changed
                    try:
                        if sct is not None:
                            sct.close()
                    except Exception:
                        pass
                    sct = None

                if shot is not None:
                    raw = shot.bgra
                    now = time.monotonic()
                    candidate: Optional[MatchCandidate] = None
                    runner_up: Optional[MatchCandidate] = None
                    thumb_rgb: Optional[bytes] = None
                    thumb_w = 0
                    thumb_h = 0

                    if match_enabled and scenes:
                        orientation = "portrait" if h > w else "landscape"
                        fp = extract_fingerprint_from_bgra(raw, w, h, orientation)
                        if fp is not None:
                            delta = (
                                compute_frame_delta(self._last_fp, fp)
                                if self._last_fp is not None
                                else 1.0
                            )
                            self._last_fp = fp
                            if delta < SETTLE_DELTA_THRESHOLD:
                                current_scene = next(
                                    (s for s in scenes if s.id == active_scene_id), None
                                )
                                scoped, linked_count = get_linked_candidate_scenes(
                                    current_scene, scenes
                                )
                                if linked_count > 0 and self._miss_streak < TRANSITION_FALLBACK_MISS_LIMIT:
                                    candidate, runner_up = find_top_scene_matches(
                                        fp,
                                        scoped,
                                        threshold,
                                        live_bgra=raw,
                                        src_w=w,
                                        src_h=h,
                                        scope="linked",
                                    )
                                    if candidate is not None and candidate.matched:
                                        self._miss_streak = 0
                                    else:
                                        self._miss_streak += 1
                                        if self._miss_streak >= TRANSITION_FALLBACK_MISS_LIMIT:
                                            fb_cand, fb_ru = find_top_scene_matches(
                                                fp,
                                                scenes,
                                                threshold,
                                                live_bgra=raw,
                                                src_w=w,
                                                src_h=h,
                                                scope="global",
                                            )
                                            if fb_cand is not None:
                                                candidate, runner_up = fb_cand, fb_ru
                                                if fb_cand.matched:
                                                    self._miss_streak = 0
                                else:
                                    candidate, runner_up = find_top_scene_matches(
                                        fp,
                                        scenes,
                                        threshold,
                                        live_bgra=raw,
                                        src_w=w,
                                        src_h=h,
                                        scope="global",
                                    )
                                    if candidate is not None and candidate.matched:
                                        self._miss_streak = 0

                    if force_thumb or (want_thumb and now - self._last_thumb_ts >= 1.25):
                        self._last_thumb_ts = now
                        thumb_rgb, thumb_w, thumb_h = _downscale_bgra_to_rgb(raw, w, h, 640, 360)

                    elapsed_ms = (time.perf_counter() - t0) * 1000.0
                    if candidate is not None or thumb_rgb is not None:
                        try:
                            self._on_result(
                                MatchTickResult(
                                    candidate=candidate,
                                    runner_up=runner_up,
                                    thumb_rgb=thumb_rgb,
                                    thumb_w=thumb_w,
                                    thumb_h=thumb_h,
                                    elapsed_ms=elapsed_ms,
                                )
                            )
                        except Exception:
                            pass

                    # Sleep remaining interval so CPU stays low even on huge monitors
                    spent = time.perf_counter() - t0
                    wait_s = max(0.08, interval_s - spent)
                else:
                    wait_s = max(0.5, interval_s)

                self._wake.wait(timeout=wait_s)
                self._wake.clear()
        finally:
            if sct is not None:
                try:
                    sct.close()
                except Exception:
                    pass


def encode_frame_jpeg_base64(frame: CapturedFrame, quality: int = 82) -> str:
    from PIL import Image

    img = frame.image
    w, h = img.size
    long_edge = max(w, h)
    if long_edge > MAX_SCAN_LONG_EDGE:
        scale = MAX_SCAN_LONG_EDGE / float(long_edge)
        img = img.resize(
            (max(1, round(w * scale)), max(1, round(h * scale))),
            Image.Resampling.LANCZOS,
        )
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=quality, optimize=True)
    return base64.b64encode(buf.getvalue()).decode("ascii")
