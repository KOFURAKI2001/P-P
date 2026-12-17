package com.padgrid.overlay

import android.net.Uri
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

data class Box2D(
    val ymin: Int,
    val xmin: Int,
    val ymax: Int,
    val xmax: Int,
) {
    val centerX: Float get() = (xmin + xmax) / 2f
    val centerY: Float get() = (ymin + ymax) / 2f
    val width: Int get() = xmax - xmin
    val height: Int get() = ymax - ymin
}

enum class Direction(val key: String) {
    UP("up"),
    DOWN("down"),
    LEFT("left"),
    RIGHT("right");

    companion object {
        fun fromKey(raw: String): Direction? = entries.firstOrNull { it.key == raw.lowercase() }
    }
}

enum class GlyphStyle(val key: String) {
    XBOX("xbox"),
    PLAYSTATION("playstation"),
    NINTENDO("nintendo");

    companion object {
        fun fromKey(raw: String?): GlyphStyle =
            entries.firstOrNull { it.key == raw?.lowercase() } ?: XBOX
    }
}

enum class OverlayMode {
    NAVIGATE,
    CURSOR,
}

data class SceneFingerprint(
    val w: Int,
    val h: Int,
    val orientation: String,
    val luma: String,
    val edge: String,
    val r: String,
    val g: String,
    val b: String,
)

data class VirtualButton(
    val id: String,
    val label: String,
    val category: String,
    val shortcut: String,
    val gesture: String,
    val box: Box2D,
    val targetSceneId: String? = null,
    val navOverrides: Map<Direction, String> = emptyMap(),
)

data class GameScene(
    val id: String,
    val name: String,
    val orientation: String,
    val buttons: List<VirtualButton>,
    val defaultFocusId: String? = null,
    val fingerprint: SceneFingerprint? = null,
)

data class GameProfile(
    val id: String,
    val name: String,
    val orientation: String,
    val targetWidth: Int,
    val targetHeight: Int,
    val scenes: List<GameScene>,
    val updatedAt: Long = System.currentTimeMillis(),
)

data class AppPrefs(
    val glyphStyle: GlyphStyle = GlyphStyle.XBOX,
    val wrapAround: Boolean = false,
    val showAllFrames: Boolean = true,
    val autoMatchScene: Boolean = true,
    val matchThreshold: Double = 0.78,
    val serverUrl: String = "",
)

data class MatchCandidate(
    val sceneId: String,
    val sceneName: String,
    val score: Double,
    val matched: Boolean,
)

object ProfileParser {
    const val SCHEMA_VERSION = "padgrid-profile/1"
    const val MAX_PROFILE_BYTES = 2_000_000
    private const val MAX_SCENES = 64
    private const val MAX_BUTTONS = 60

    private val validCategories = setOf("menu", "action", "back", "tab", "toggle", "slot")
    private val validShortcuts = setOf(
        "NONE", "B", "X", "Y", "LB", "RB", "LT", "RT", "START", "SELECT"
    )
    private val validGestures = setOf("tap", "hold", "double_tap")

    private fun JSONObject.optNonBlankString(key: String): String? {
        if (!has(key) || isNull(key)) return null
        return optString(key, "").trim().takeIf { it.isNotEmpty() }
    }

    fun clampBox(yminRaw: Double, xminRaw: Double, ymaxRaw: Double, xmaxRaw: Double): Box2D? {
        if (!yminRaw.isFinite() || !xminRaw.isFinite() || !ymaxRaw.isFinite() || !xmaxRaw.isFinite()) {
            return null
        }
        val ymin = max(0, min(992, min(yminRaw, ymaxRaw).roundToInt()))
        val ymax = max(ymin + 8, min(1000, max(yminRaw, ymaxRaw).roundToInt()))
        val xmin = max(0, min(992, min(xminRaw, xmaxRaw).roundToInt()))
        val xmax = max(xmin + 8, min(1000, max(xminRaw, xmaxRaw).roundToInt()))
        return Box2D(ymin = ymin, xmin = xmin, ymax = ymax, xmax = xmax)
    }

    fun parseButton(obj: JSONObject, index: Int): VirtualButton? {
        val boxObj = obj.optJSONObject("box") ?: return null
        val box = clampBox(
            yminRaw = boxObj.optDouble("ymin", Double.NaN),
            xminRaw = boxObj.optDouble("xmin", Double.NaN),
            ymaxRaw = boxObj.optDouble("ymax", Double.NaN),
            xmaxRaw = boxObj.optDouble("xmax", Double.NaN),
        ) ?: return null

        val id = (obj.optNonBlankString("id") ?: "btn_${index}_${UUID.randomUUID().toString().take(6)}")
            .take(64)
        val label = (obj.optNonBlankString("label") ?: "ปุ่ม ${index + 1}").take(48)
        val rawCat = obj.optNonBlankString("category")?.lowercase() ?: "menu"
        val category = if (rawCat in validCategories) rawCat else "menu"
        val rawShortcut = obj.optNonBlankString("shortcut")?.uppercase() ?: "NONE"
        val shortcut = if (rawShortcut in validShortcuts) rawShortcut else "NONE"
        val rawGesture = obj.optNonBlankString("gesture")?.lowercase() ?: "tap"
        val gesture = if (rawGesture in validGestures) rawGesture else "tap"
        val targetSceneId = obj.optNonBlankString("targetSceneId")?.take(64)

        val overrides = mutableMapOf<Direction, String>()
        val ovObj = obj.optJSONObject("navOverrides")
        if (ovObj != null) {
            for (dir in Direction.entries) {
                val target = ovObj.optNonBlankString(dir.key)?.take(64)
                if (target != null) {
                    overrides[dir] = target
                }
            }
        }

        return VirtualButton(
            id = id,
            label = label,
            category = category,
            shortcut = shortcut,
            gesture = gesture,
            box = box,
            targetSceneId = targetSceneId,
            navOverrides = overrides,
        )
    }

    fun parseFingerprint(obj: JSONObject?): SceneFingerprint? {
        if (obj == null) return null
        val w = obj.optInt("w", -1)
        val h = obj.optInt("h", -1)
        if (w !in 4..64 || h !in 4..64) return null
        val orientation = if (obj.optNonBlankString("orientation") == "portrait") "portrait" else "landscape"
        val luma = obj.optNonBlankString("luma") ?: return null
        val edge = obj.optNonBlankString("edge") ?: return null
        val r = obj.optNonBlankString("r") ?: return null
        val g = obj.optNonBlankString("g") ?: return null
        val b = obj.optNonBlankString("b") ?: return null
        val expected = w * h
        return try {
            if (
                Base64.decode(luma, Base64.DEFAULT).size != expected ||
                Base64.decode(edge, Base64.DEFAULT).size != expected ||
                Base64.decode(r, Base64.DEFAULT).size != expected ||
                Base64.decode(g, Base64.DEFAULT).size != expected ||
                Base64.decode(b, Base64.DEFAULT).size != expected
            ) {
                null
            } else {
                SceneFingerprint(w, h, orientation, luma, edge, r, g, b)
            }
        } catch (_: IllegalArgumentException) {
            null
        }
    }

    fun parseProfileJson(raw: String, fallbackId: String? = null): GameProfile? {
        if (raw.isBlank() || raw.length > MAX_PROFILE_BYTES) return null
        return try {
            parseProfileObject(JSONObject(raw), fallbackId)
        } catch (_: Exception) {
            null
        }
    }

    fun parseProfileObject(root: JSONObject, fallbackId: String? = null): GameProfile? {
        val schema = root.optNonBlankString("schema")
        if (schema != SCHEMA_VERSION) return null

        val name = (root.optNonBlankString("name") ?: "โปรไฟล์ที่นำเข้า").take(80)
        val orientation = if (root.optNonBlankString("orientation") == "portrait") "portrait" else "landscape"
        val defaultW = if (orientation == "portrait") 1080 else 2400
        val defaultH = if (orientation == "portrait") 2400 else 1080
        val targetWidth = root.optInt("targetWidth", defaultW).coerceIn(320, 8192)
        val targetHeight = root.optInt("targetHeight", defaultH).coerceIn(320, 8192)

        val scenesArr = root.optJSONArray("scenes") ?: return null
        if (scenesArr.length() == 0) return null

        val scenes = mutableListOf<GameScene>()
        val usedSceneIds = mutableSetOf<String>()
        val sceneLimit = min(scenesArr.length(), MAX_SCENES)

        for (i in 0 until sceneLimit) {
            val sObj = scenesArr.optJSONObject(i) ?: continue
            var sceneId = (sObj.optNonBlankString("id") ?: "scene_${i + 1}").take(64)
            while (!usedSceneIds.add(sceneId)) {
                sceneId = "${sceneId.take(56)}_${UUID.randomUUID().toString().take(4)}"
            }
            val sceneName = (sObj.optNonBlankString("name") ?: "หน้าจอ ${i + 1}").take(64)
            val sceneOrientation = when (sObj.optNonBlankString("orientation")) {
                "portrait" -> "portrait"
                "landscape" -> "landscape"
                else -> orientation
            }
            val defaultFocusId = sObj.optNonBlankString("defaultFocusId")?.take(64)
            val fingerprint = parseFingerprint(sObj.optJSONObject("fingerprint"))

            val buttonsArr = sObj.optJSONArray("buttons") ?: JSONArray()
            val buttons = mutableListOf<VirtualButton>()
            val usedBtnIds = mutableSetOf<String>()
            val btnLimit = min(buttonsArr.length(), MAX_BUTTONS)

            for (bi in 0 until btnLimit) {
                val bObj = buttonsArr.optJSONObject(bi) ?: continue
                val parsed = parseButton(bObj, bi) ?: continue
                var btnId = parsed.id
                while (!usedBtnIds.add(btnId)) {
                    btnId = "${btnId.take(56)}_${UUID.randomUUID().toString().take(4)}"
                }
                buttons.add(if (btnId == parsed.id) parsed else parsed.copy(id = btnId))
            }

            scenes.add(
                GameScene(
                    id = sceneId,
                    name = sceneName,
                    orientation = sceneOrientation,
                    buttons = buttons,
                    defaultFocusId = defaultFocusId,
                    fingerprint = fingerprint,
                )
            )
        }

        if (scenes.isEmpty()) return null

        val profileId = root.optNonBlankString("id")?.take(64)
            ?: fallbackId
            ?: "prof_${UUID.randomUUID().toString().take(10)}"
        val updatedAt = root.optLong("updatedAt", System.currentTimeMillis())

        return GameProfile(
            id = profileId,
            name = name,
            orientation = orientation,
            targetWidth = targetWidth,
            targetHeight = targetHeight,
            scenes = scenes,
            updatedAt = updatedAt,
        )
    }

    fun toJson(profile: GameProfile): JSONObject {
        val root = JSONObject()
        root.put("schema", SCHEMA_VERSION)
        root.put("id", profile.id)
        root.put("name", profile.name)
        root.put("orientation", profile.orientation)
        root.put("targetWidth", profile.targetWidth)
        root.put("targetHeight", profile.targetHeight)
        root.put("updatedAt", profile.updatedAt)

        val scenesArr = JSONArray()
        for (scene in profile.scenes) {
            val sObj = JSONObject()
            sObj.put("id", scene.id)
            sObj.put("name", scene.name)
            sObj.put("orientation", scene.orientation)
            if (scene.defaultFocusId != null) {
                sObj.put("defaultFocusId", scene.defaultFocusId)
            }
            if (scene.fingerprint != null) {
                val fpObj = JSONObject()
                fpObj.put("w", scene.fingerprint.w)
                fpObj.put("h", scene.fingerprint.h)
                fpObj.put("orientation", scene.fingerprint.orientation)
                fpObj.put("luma", scene.fingerprint.luma)
                fpObj.put("edge", scene.fingerprint.edge)
                fpObj.put("r", scene.fingerprint.r)
                fpObj.put("g", scene.fingerprint.g)
                fpObj.put("b", scene.fingerprint.b)
                sObj.put("fingerprint", fpObj)
            }
            val btnsArr = JSONArray()
            for (btn in scene.buttons) {
                val bObj = JSONObject()
                bObj.put("id", btn.id)
                bObj.put("label", btn.label)
                bObj.put("category", btn.category)
                bObj.put("shortcut", btn.shortcut)
                bObj.put("gesture", btn.gesture)
                val boxObj = JSONObject()
                boxObj.put("ymin", btn.box.ymin)
                boxObj.put("xmin", btn.box.xmin)
                boxObj.put("ymax", btn.box.ymax)
                boxObj.put("xmax", btn.box.xmax)
                bObj.put("box", boxObj)
                if (btn.targetSceneId != null) {
                    bObj.put("targetSceneId", btn.targetSceneId)
                }
                if (btn.navOverrides.isNotEmpty()) {
                    val ovObj = JSONObject()
                    for ((dir, target) in btn.navOverrides) {
                        ovObj.put(dir.key, target)
                    }
                    bObj.put("navOverrides", ovObj)
                }
                btnsArr.put(bObj)
            }
            sObj.put("buttons", btnsArr)
            scenesArr.put(sObj)
        }
        root.put("scenes", scenesArr)
        return root
    }

    /**
     * Validates and normalizes an optional server base URL.
     * Strictly permits https:// URLs with a valid host and no embedded credentials.
     */
    fun normalizeHttpsServerUrl(raw: String): String? {
        val trimmed = raw.trim().trimEnd('/')
        if (trimmed.isEmpty()) return ""
        if (trimmed.length > 512 || trimmed.any { it.isWhitespace() }) return null
        val uri = try {
            Uri.parse(trimmed)
        } catch (_: Exception) {
            return null
        }
        val scheme = uri.scheme?.lowercase() ?: return null
        if (scheme != "https") return null
        val host = uri.host?.trim() ?: return null
        if (host.isEmpty() || host.contains("..") || !host.matches(Regex("^[A-Za-z0-9.-]+$"))) {
            return null
        }
        if (uri.userInfo != null) return null
        val port = uri.port
        if (port != -1 && port !in 1..65535) return null
        return trimmed
    }
}
