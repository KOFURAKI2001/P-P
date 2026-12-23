from __future__ import annotations

import json
import socket
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import List, Optional

from models import VirtualButton, normalize_server_url, parse_button

CONNECT_AND_READ_TIMEOUT_S = 45.0
MAX_RESPONSE_BYTES = 2_000_000


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


@dataclass(frozen=True)
class ScanOutcome:
    ok: bool
    scene_title: str = ""
    buttons: Optional[List[VirtualButton]] = None
    error: str = ""


def scan_screen(base_url: str, jpeg_base64: str, orientation: str) -> ScanOutcome:
    """
    Send a JPEG frame to the user's PadGrid server (/api/scan-screen).
    Strictly validates https:// (or local loopback http://127.0.0.1 / localhost).
    Never reads, stores, or sends a Gemini API key from the PC client.
    """
    normalized = normalize_server_url(base_url)
    if not normalized:
        return ScanOutcome(
            ok=False,
            error="ลิงก์เซิร์ฟเวอร์ต้องขึ้นต้นด้วย https:// (หรือ http://127.0.0.1 สำหรับเครื่องนี้เท่านั้น)",
        )

    endpoint = f"{normalized}/api/scan-screen"
    body = json.dumps(
        {
            "imageBase64": jpeg_base64,
            "mimeType": "image/jpeg",
            "precision": "fast",
            "orientation": "portrait" if orientation == "portrait" else "landscape",
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        endpoint,
        data=body,
        headers={
            "Content-Type": "application/json; charset=utf-8",
            "Accept": "application/json",
            "User-Agent": "PadGrid-PC/1.0",
        },
        method="POST",
    )
    opener = urllib.request.build_opener(_NoRedirectHandler())

    try:
        with opener.open(req, timeout=CONNECT_AND_READ_TIMEOUT_S) as resp:
            raw = resp.read(MAX_RESPONSE_BYTES + 1)
            if len(raw) > MAX_RESPONSE_BYTES:
                return ScanOutcome(ok=False, error="ข้อมูลตอบกลับจากเซิร์ฟเวอร์มีขนาดใหญ่เกินไป")
            text = raw.decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        if 300 <= exc.code < 400:
            return ScanOutcome(
                ok=False,
                error="เซิร์ฟเวอร์ส่งต่อลิงก์ กรุณาใช้ URL โดยตรงของเว็บ PadGrid",
            )
        err_msg = ""
        try:
            err_body = exc.read(65536).decode("utf-8", errors="replace")
            parsed_err = json.loads(err_body)
            if isinstance(parsed_err, dict) and isinstance(parsed_err.get("error"), str):
                err_msg = parsed_err["error"].strip()[:120]
        except Exception:
            pass
        return ScanOutcome(ok=False, error=err_msg or f"สแกนไม่สำเร็จ (รหัส {exc.code})")
    except (socket.timeout, TimeoutError):
        return ScanOutcome(ok=False, error="เชื่อมต่อเซิร์ฟเวอร์หมดเวลา กรุณาลองใหม่อีกครั้ง")
    except urllib.error.URLError:
        return ScanOutcome(ok=False, error="ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ PadGrid ได้")
    except Exception:
        return ScanOutcome(ok=False, error="เกิดข้อผิดพลาดระหว่างส่งภาพไปสแกน")

    try:
        root = json.loads(text)
    except Exception:
        return ScanOutcome(ok=False, error="ไม่สามารถอ่านผลลัพธ์ JSON จากเซิร์ฟเวอร์ได้")

    if not isinstance(root, dict):
        return ScanOutcome(ok=False, error="รูปแบบผลลัพธ์จากเซิร์ฟเวอร์ไม่ถูกต้อง")

    raw_title = root.get("sceneTitle")
    title = raw_title.strip()[:48] if isinstance(raw_title, str) else ""
    raw_buttons = root.get("buttons") if isinstance(root.get("buttons"), list) else []
    buttons: List[VirtualButton] = []
    for i, item in enumerate(raw_buttons[:60]):
        parsed = parse_button(item, i)
        if parsed is not None:
            buttons.append(parsed)

    return ScanOutcome(ok=True, scene_title=title, buttons=buttons)
