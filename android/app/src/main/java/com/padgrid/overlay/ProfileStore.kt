package com.padgrid.overlay

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import java.nio.charset.StandardCharsets

class ProfileStore(context: Context) {
    private val appContext = context.applicationContext
    private val prefs: SharedPreferences =
        appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun loadProfiles(): List<GameProfile> {
        val initialized = prefs.getBoolean(KEY_INITIALIZED, false)
        if (!initialized) {
            val starter = loadBundledStarterProfile()
            val list = if (starter != null) listOf(starter) else emptyList()
            saveProfiles(list)
            prefs.edit().putBoolean(KEY_INITIALIZED, true).apply()
            return list
        }
        val raw = prefs.getString(KEY_PROFILES, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            val result = mutableListOf<GameProfile>()
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val parsed = ProfileParser.parseProfileObject(obj)
                if (parsed != null) {
                    result.add(parsed)
                }
            }
            result
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun loadBundledStarterProfile(): GameProfile? {
        return try {
            appContext.assets.open(STARTER_ASSET).use { stream ->
                val bytes = stream.readBytes()
                if (bytes.size > ProfileParser.MAX_PROFILE_BYTES) return null
                val text = String(bytes, StandardCharsets.UTF_8)
                ProfileParser.parseProfileJson(text, fallbackId = "prof_bundled_default")
            }
        } catch (_: Exception) {
            null
        }
    }

    fun saveProfiles(profiles: List<GameProfile>) {
        val arr = JSONArray()
        for (profile in profiles) {
            arr.put(ProfileParser.toJson(profile))
        }
        prefs.edit().putString(KEY_PROFILES, arr.toString()).apply()
    }

    fun loadActiveProfileId(): String? = prefs.getString(KEY_ACTIVE_PROFILE_ID, null)

    fun saveActiveProfileId(id: String?) {
        prefs.edit().putString(KEY_ACTIVE_PROFILE_ID, id).apply()
    }

    fun loadPrefs(): AppPrefs {
        val glyph = GlyphStyle.fromKey(prefs.getString(KEY_GLYPH_STYLE, GlyphStyle.XBOX.key))
        val wrap = prefs.getBoolean(KEY_WRAP_AROUND, false)
        val showFrames = prefs.getBoolean(KEY_SHOW_FRAMES, true)
        val autoMatch = prefs.getBoolean(KEY_AUTO_MATCH, true)
        val thresholdInt = prefs.getInt(KEY_THRESHOLD_PCT, 78).coerceIn(60, 95)
        val rawUrl = prefs.getString(KEY_SERVER_URL, "") ?: ""
        val safeUrl = ProfileParser.normalizeHttpsServerUrl(rawUrl) ?: ""
        return AppPrefs(
            glyphStyle = glyph,
            wrapAround = wrap,
            showAllFrames = showFrames,
            autoMatchScene = autoMatch,
            matchThreshold = thresholdInt / 100.0,
            serverUrl = safeUrl,
        )
    }

    fun savePrefs(appPrefs: AppPrefs) {
        val safeUrl = ProfileParser.normalizeHttpsServerUrl(appPrefs.serverUrl) ?: ""
        prefs.edit()
            .putString(KEY_GLYPH_STYLE, appPrefs.glyphStyle.key)
            .putBoolean(KEY_WRAP_AROUND, appPrefs.wrapAround)
            .putBoolean(KEY_SHOW_FRAMES, appPrefs.showAllFrames)
            .putBoolean(KEY_AUTO_MATCH, appPrefs.autoMatchScene)
            .putInt(KEY_THRESHOLD_PCT, Math.round(appPrefs.matchThreshold * 100).toInt().coerceIn(60, 95))
            .putString(KEY_SERVER_URL, safeUrl)
            .apply()
    }

    companion object {
        private const val PREFS_NAME = "padgrid_local_store"
        private const val STARTER_ASSET = "default_profile.json"
        private const val KEY_INITIALIZED = "initialized_v1"
        private const val KEY_PROFILES = "profiles_json"
        private const val KEY_ACTIVE_PROFILE_ID = "active_profile_id"
        private const val KEY_GLYPH_STYLE = "glyph_style"
        private const val KEY_WRAP_AROUND = "wrap_around"
        private const val KEY_SHOW_FRAMES = "show_all_frames"
        private const val KEY_AUTO_MATCH = "auto_match_scene"
        private const val KEY_THRESHOLD_PCT = "match_threshold_pct"
        private const val KEY_SERVER_URL = "server_url"
    }
}
