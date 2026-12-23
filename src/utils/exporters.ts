import type { GameProfile, GameScene } from '../types';
import { getBoxCenter, getButtonShortcuts, toPixelCoords } from './spatialNav';

export function buildProfileJson(profile: GameProfile): string {
  const payload = {
    schema: 'padgrid-profile/1',
    exportedAt: new Date().toISOString(),
    name: profile.name,
    orientation: profile.orientation,
    targetWidth: profile.targetWidth,
    targetHeight: profile.targetHeight,
    scenes: profile.scenes.map((scene) => {
      const validIds = new Set(profile.scenes.map((sc) => sc.id));
      const cleanFolder =
        typeof scene.folder === 'string' ? scene.folder.trim().slice(0, 40) : '';
      const cleanNextIds = Array.isArray(scene.nextSceneIds)
        ? Array.from(
            new Set(
              scene.nextSceneIds
                .filter((tid): tid is string => typeof tid === 'string')
                .map((tid) => tid.trim().slice(0, 64))
                .filter((tid) => tid.length > 0 && tid !== scene.id && validIds.has(tid))
            )
          ).slice(0, 128)
        : [];

      return {
        id: scene.id,
        name: scene.name,
        orientation: scene.orientation,
        ...(cleanFolder ? { folder: cleanFolder } : {}),
        ...(Array.isArray(scene.groupSwitchKeys) && scene.groupSwitchKeys.length > 0
          ? { groupSwitchKeys: Array.from(new Set(scene.groupSwitchKeys)) }
          : {}),
        defaultFocusId: scene.defaultFocusId,
        ...(scene.fingerprint ? { fingerprint: scene.fingerprint } : {}),
        ...(scene.scrollZones && scene.scrollZones.length > 0
          ? {
              scrollZones: scene.scrollZones.map((z) => ({
                id: z.id,
                label: z.label,
                axis: z.axis,
                style: z.style,
                distancePct: z.distancePct,
                durationMs: z.durationMs,
                wheelSteps: z.wheelSteps,
                invert: z.invert,
                triggers: z.triggers,
                box: z.box,
              })),
            }
          : {}),
        ...(scene.autoMatchEnabled === false ? { autoMatchEnabled: false } : {}),
        ...(scene.matchRegions && scene.matchRegions.length > 0
          ? {
              matchRegions: scene.matchRegions.map((r) => ({
                id: r.id,
                label: r.label,
                mode: r.mode,
                box: r.box,
                ...(r.mode === 'include' && r.patch ? { patch: r.patch } : {}),
              })),
            }
          : {}),
        ...(cleanNextIds.length > 0 ? { nextSceneIds: cleanNextIds } : {}),
        buttons: scene.buttons.map((btn) => {
        const center = getBoxCenter(btn.box);
        const { px, py } = toPixelCoords(
          center.x,
          center.y,
          profile.targetWidth,
          profile.targetHeight
        );
        const allShortcuts = getButtonShortcuts(btn);
        const primaryShortcut = allShortcuts[0] ?? 'NONE';
        const extraShortcuts = allShortcuts.slice(1);
        return {
          id: btn.id,
          label: btn.label,
          category: btn.category,
          shortcut: primaryShortcut,
          ...(extraShortcuts.length > 0 ? { extraShortcuts } : {}),
          gesture: btn.gesture,
          box: btn.box,
          tapPixel: { x: px, y: py },
          ...(btn.targetSceneId ? { targetSceneId: btn.targetSceneId } : {}),
          ...(btn.navOverrides && Object.keys(btn.navOverrides).length > 0
            ? { navOverrides: btn.navOverrides }
            : {}),
          ...(btn.shortcutOnly ? { shortcutOnly: true } : {}),
          ...(btn.navGroup === 2 ? { navGroup: 2 } : {}),
        };
      }),
      };
    }),
  };
  return JSON.stringify(payload, null, 2);
}

export function buildAdbScript(profile: GameProfile, scene: GameScene): string {
  const lines: string[] = [
    `# PadGrid ADB Tap Map`,
    `# โปรไฟล์: ${profile.name} | หน้าจอ: ${scene.name}`,
    `# ความละเอียดเป้าหมาย: ${profile.targetWidth}x${profile.targetHeight}`,
    `# หมายเหตุ: เปิด USB Debugging แล้วรันคำสั่งแต่ละบรรทัดผ่าน ADB หรือ Termux`,
    '',
  ];

  if (scene.buttons.length === 0) {
    lines.push('# ยังไม่มีปุ่มเสมือนในหน้าจอนี้');
    return lines.join('\n');
  }

  for (const btn of scene.buttons) {
    const c = getBoxCenter(btn.box);
    const { px, py } = toPixelCoords(c.x, c.y, profile.targetWidth, profile.targetHeight);
    const allShortcuts = getButtonShortcuts(btn);
    const shortcutNote = allShortcuts.length > 0 ? ` [ลัด: ${allShortcuts.join(', ')}]` : '';
    lines.push(`# ${btn.label}${shortcutNote}`);
    if (btn.gesture === 'hold') {
      lines.push(`adb shell input swipe ${px} ${py} ${px} ${py} 450`);
    } else if (btn.gesture === 'double_tap') {
      lines.push(`adb shell input tap ${px} ${py} && sleep 0.12 && adb shell input tap ${px} ${py}`);
    } else {
      lines.push(`adb shell input tap ${px} ${py}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

function escapeKotlin(str: string): string {
  return str.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function buildKotlinService(profile: GameProfile, scene: GameScene): string {
  const nodeEntries = scene.buttons
    .map((btn) => {
      const c = getBoxCenter(btn.box);
      const nx = (c.x / 1000).toFixed(4);
      const ny = (c.y / 1000).toFixed(4);
      const holdMs = btn.gesture === 'hold' ? 450 : 45;
      const allShortcuts = getButtonShortcuts(btn);
      const primaryShortcut = allShortcuts[0] ?? 'NONE';
      const ktList = allShortcuts.map((k) => `"${k}"`).join(', ');
      return `        VirtualNode("${escapeKotlin(btn.id)}", "${escapeKotlin(btn.label)}", ${nx}f, ${ny}f, "${primaryShortcut}", ${holdMs}L, listOf(${ktList}))`;
    })
    .join(',\n');

  return `// PadGrid Android AccessibilityService Starter
// โปรไฟล์: ${profile.name} — หน้าจอ: ${scene.name} (${profile.targetWidth}x${profile.targetHeight})
// 1) เพิ่มสิทธิ์ android:canPerformGestures="true" และ android:canRequestFilterKeyEvents="true" ใน accessibility_service_config.xml
// 2) เพิ่ม android.permission.SYSTEM_ALERT_WINDOW หากต้องการวาดกรอบโฟกัสทับหน้าจอเกมจริง

package com.padgrid.overlay

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.view.KeyEvent
import android.view.accessibility.AccessibilityEvent
import kotlin.math.abs
import kotlin.math.sqrt

data class VirtualNode(
    val id: String,
    val label: String,
    val nx: Float, // 0f..1f จากขอบซ้าย
    val ny: Float, // 0f..1f จากขอบบน
    val shortcut: String = "NONE",
    val holdMs: Long = 45L,
    val shortcuts: List<String> = if (shortcut != "NONE") listOf(shortcut) else emptyList()
)

class PadGridService : AccessibilityService() {

    private val nodes = listOf(
${nodeEntries || '        // เพิ่มปุ่มจากการสแกนหน้าจอก่อนส่งออก'}
    )

    private var focusedIndex = 0

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // จับคู่หน้าจออัตโนมัติ: ใช้ MediaProjection ย่อเฟรมเป็น 20x12 (แนวนอน) หรือ 12x20 (แนวตั้ง)
        // แล้วเทียบค่าความสว่าง (luma) และขอบ (edge) กับฟิลด์ fingerprint ในไฟล์ JSON ที่ส่งออก
        // เพื่อสลับชุดปุ่ม nodes ไปยังหน้าที่ตรงกันได้ทันทีโดยไม่ต้องเรียก AI ซ้ำ
    }

    override fun onInterrupt() {}

    override fun onKeyEvent(event: KeyEvent): Boolean {
        if (event.action != KeyEvent.ACTION_DOWN || nodes.isEmpty()) return false

        val shortcutMatch = when (event.keyCode) {
            KeyEvent.KEYCODE_BUTTON_B -> "B"
            KeyEvent.KEYCODE_BUTTON_X -> "X"
            KeyEvent.KEYCODE_BUTTON_Y -> "Y"
            KeyEvent.KEYCODE_BUTTON_L1 -> "LB"
            KeyEvent.KEYCODE_BUTTON_R1 -> "RB"
            KeyEvent.KEYCODE_BUTTON_START -> "START"
            KeyEvent.KEYCODE_BUTTON_SELECT -> "SELECT"
            else -> null
        }

        if (shortcutMatch != null) {
            val target = nodes.firstOrNull { shortcutMatch in it.shortcuts || it.shortcut == shortcutMatch }
            if (target != null) {
                dispatchTap(target)
                return true
            }
        }

        return when (event.keyCode) {
            KeyEvent.KEYCODE_DPAD_UP -> { moveFocus(0f, -1f); true }
            KeyEvent.KEYCODE_DPAD_DOWN -> { moveFocus(0f, 1f); true }
            KeyEvent.KEYCODE_DPAD_LEFT -> { moveFocus(-1f, 0f); true }
            KeyEvent.KEYCODE_DPAD_RIGHT -> { moveFocus(1f, 0f); true }
            KeyEvent.KEYCODE_BUTTON_A, KeyEvent.KEYCODE_DPAD_CENTER -> {
                dispatchTap(nodes[focusedIndex])
                true
            }
            else -> false
        }
    }

    private fun moveFocus(dxDir: Float, dyDir: Float) {
        val cur = nodes[focusedIndex]
        var bestIdx = focusedIndex
        var bestScore = Float.MAX_VALUE

        nodes.forEachIndexed { idx, cand ->
            if (idx == focusedIndex) return@forEachIndexed
            val dx = cand.nx - cur.nx
            val dy = cand.ny - cur.ny
            val primary = dx * dxDir + dy * dyDir
            if (primary <= 0.01f) return@forEachIndexed
            val cross = abs(dx * dyDir - dy * dxDir)
            val dist = sqrt(dx * dx + dy * dy)
            val score = dist + cross * 2.2f
            if (score < bestScore) {
                bestScore = score
                bestIdx = idx
            }
        }
        focusedIndex = bestIdx
        // TODO: เรียก overlayView.moveReticleTo(nodes[focusedIndex])
    }

    private fun dispatchTap(node: VirtualNode) {
        val metrics = resources.displayMetrics
        val x = node.nx * metrics.widthPixels
        val y = node.ny * metrics.heightPixels
        val path = Path().apply { moveTo(x, y) }
        val stroke = GestureDescription.StrokeDescription(path, 0L, node.holdMs)
        dispatchGesture(GestureDescription.Builder().addStroke(stroke).build(), null, null)
    }
}
`;
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
