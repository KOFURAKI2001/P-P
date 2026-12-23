package com.padgrid.overlay

import android.content.Context
import android.os.Handler
import android.os.Looper
import java.util.concurrent.CopyOnWriteArraySet

/**
 * Shared runtime state synchronizing MainActivity, PadGridAccessibilityService,
 * and ScreenCaptureService. All listener notifications are delivered on the main thread.
 */
object PadGridState {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val listeners = CopyOnWriteArraySet<() -> Unit>()
    private val stateLock = Any()

    @Volatile
    private var store: ProfileStore? = null

    @Volatile
    var profiles: List<GameProfile> = emptyList()
        private set

    @Volatile
    var activeProfileId: String? = null
        private set

    @Volatile
    var activeSceneId: String? = null
        private set

    @Volatile
    var focusedButtonId: String? = null
        private set

    @Volatile
    var prefs: AppPrefs = AppPrefs()
        private set

    @Volatile
    var isServiceConnected: Boolean = false
        private set

    @Volatile
    var isCapturing: Boolean = false
        private set

    @Volatile
    var overlayActive: Boolean = false
        private set

    @Volatile
    var isAppVisible: Boolean = false
        private set

    @Volatile
    var overlaysSuspended: Boolean = false
        private set

    @Volatile
    var overlayMode: OverlayMode = OverlayMode.NAVIGATE
        private set

    @Volatile
    var cursorX: Float = 500f
        private set

    @Volatile
    var cursorY: Float = 500f
        private set

    @Volatile
    var isScanning: Boolean = false
        private set

    @Volatile
    var lastMatch: MatchCandidate? = null
        private set

    @Volatile
    var bannerText: String? = null
        private set

    @Volatile
    var bannerIsError: Boolean = false
        private set

    @Volatile
    var bannerSeq: Long = 0L
        private set

    fun ensureInitialized(context: Context) {
        if (store != null) return
        synchronized(stateLock) {
            if (store != null) return
            val localStore = ProfileStore(context.applicationContext)
            store = localStore
            prefs = localStore.loadPrefs()
            profiles = localStore.loadProfiles()
            val savedId = localStore.loadActiveProfileId()
            val chosen = profiles.firstOrNull { it.id == savedId } ?: profiles.firstOrNull()
            activeProfileId = chosen?.id
            val scene = chosen?.scenes?.firstOrNull()
            activeSceneId = scene?.id
            focusedButtonId = scene?.let { SpatialNav.pickDefaultButton(it.buttons, it.defaultFocusId)?.id }
        }
    }

    fun activeProfile(): GameProfile? {
        val id = activeProfileId
        return profiles.firstOrNull { it.id == id } ?: profiles.firstOrNull()
    }

    fun activeScene(): GameScene? {
        val profile = activeProfile() ?: return null
        val sid = activeSceneId
        return profile.scenes.firstOrNull { it.id == sid } ?: profile.scenes.firstOrNull()
    }

    fun focusedButton(): VirtualButton? {
        val scene = activeScene() ?: return null
        val fid = focusedButtonId
        return scene.buttons.firstOrNull { it.id == fid }
            ?: SpatialNav.pickDefaultButton(scene.buttons, scene.defaultFocusId)
    }

    fun addListener(listener: () -> Unit) {
        listeners.add(listener)
    }

    fun removeListener(listener: () -> Unit) {
        listeners.remove(listener)
    }

    private fun notifyListeners() {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            for (l in listeners) l()
        } else {
            mainHandler.post {
                for (l in listeners) l()
            }
        }
    }

    fun setServiceConnected(connected: Boolean) {
        isServiceConnected = connected
        if (!connected) {
            overlayActive = false
        }
        notifyListeners()
    }

    fun setCapturing(capturing: Boolean) {
        isCapturing = capturing
        if (!capturing) {
            lastMatch = null
        }
        notifyListeners()
    }

    fun shouldShowOverlay(): Boolean {
        return isServiceConnected && !overlaysSuspended && !isAppVisible && (overlayActive || isScanning)
    }

    fun setOverlayActive(active: Boolean) {
        overlayActive = active && isServiceConnected
        notifyListeners()
    }

    fun setAppVisible(visible: Boolean) {
        if (isAppVisible == visible) return
        isAppVisible = visible
        notifyListeners()
    }

    fun setOverlaysSuspended(suspended: Boolean) {
        if (overlaysSuspended == suspended) return
        overlaysSuspended = suspended
        notifyListeners()
    }

    fun toggleOverlayActive() {
        setOverlayActive(!overlayActive)
    }

    fun setOverlayMode(mode: OverlayMode) {
        overlayMode = mode
        notifyListeners()
    }

    fun toggleOverlayMode() {
        overlayMode = if (overlayMode == OverlayMode.NAVIGATE) OverlayMode.CURSOR else OverlayMode.NAVIGATE
        val label = if (overlayMode == OverlayMode.CURSOR) "โหมดเคอร์เซอร์" else "โหมดนำทาง"
        showBanner(label, isError = false)
    }

    fun moveCursor(dx: Float, dy: Float) {
        cursorX = (cursorX + dx).coerceIn(0f, 1000f)
        cursorY = (cursorY + dy).coerceIn(0f, 1000f)
        notifyListeners()
    }

    fun selectProfile(profileId: String) {
        synchronized(stateLock) {
            val found = profiles.firstOrNull { it.id == profileId } ?: return
            activeProfileId = found.id
            val scene = found.scenes.firstOrNull()
            activeSceneId = scene?.id
            focusedButtonId = scene?.let { SpatialNav.pickDefaultButton(it.buttons, it.defaultFocusId)?.id }
            lastMatch = null
            store?.saveActiveProfileId(found.id)
        }
        notifyListeners()
    }

    fun upsertProfile(profile: GameProfile, selectImmediately: Boolean = true) {
        synchronized(stateLock) {
            val updated = profiles.toMutableList()
            val idx = updated.indexOfFirst { it.id == profile.id }
            if (idx >= 0) {
                updated[idx] = profile
            } else {
                updated.add(0, profile)
            }
            profiles = updated
            store?.saveProfiles(updated)
            if (selectImmediately || activeProfileId == null) {
                activeProfileId = profile.id
                val scene = profile.scenes.firstOrNull()
                activeSceneId = scene?.id
                focusedButtonId = scene?.let { SpatialNav.pickDefaultButton(it.buttons, it.defaultFocusId)?.id }
                store?.saveActiveProfileId(profile.id)
            }
        }
        notifyListeners()
    }

    fun deleteProfile(profileId: String) {
        synchronized(stateLock) {
            val updated = profiles.filterNot { it.id == profileId }
            profiles = updated
            store?.saveProfiles(updated)
            if (activeProfileId == profileId) {
                val next = updated.firstOrNull()
                activeProfileId = next?.id
                val scene = next?.scenes?.firstOrNull()
                activeSceneId = scene?.id
                focusedButtonId = scene?.let { SpatialNav.pickDefaultButton(it.buttons, it.defaultFocusId)?.id }
                store?.saveActiveProfileId(next?.id)
            }
        }
        notifyListeners()
    }

    fun selectScene(sceneId: String) {
        synchronized(stateLock) {
            val profile = activeProfile() ?: return
            val scene = profile.scenes.firstOrNull { it.id == sceneId } ?: return
            if (activeSceneId == scene.id) return
            activeSceneId = scene.id
            focusedButtonId = SpatialNav.pickDefaultButton(scene.buttons, scene.defaultFocusId)?.id
        }
        notifyListeners()
    }

    fun cycleNextScene() {
        val nextName: String?
        synchronized(stateLock) {
            val profile = activeProfile() ?: return
            if (profile.scenes.size <= 1) return
            val curIdx = profile.scenes.indexOfFirst { it.id == activeSceneId }.coerceAtLeast(0)
            val next = profile.scenes[(curIdx + 1) % profile.scenes.size]
            activeSceneId = next.id
            focusedButtonId = SpatialNav.pickDefaultButton(next.buttons, next.defaultFocusId)?.id
            nextName = next.name
        }
        if (nextName != null) {
            showBanner("หน้าจอ: $nextName", isError = false)
        }
    }

    fun setFocusedButton(buttonId: String?) {
        focusedButtonId = buttonId
        notifyListeners()
    }

    fun addScannedSceneToActiveProfile(scene: GameScene) {
        synchronized(stateLock) {
            val current = activeProfile()
            val updatedProfile = if (current != null) {
                current.copy(
                    scenes = current.scenes + scene,
                    updatedAt = System.currentTimeMillis(),
                )
            } else {
                GameProfile(
                    id = "prof_scanned_${System.currentTimeMillis()}",
                    name = "โปรไฟล์ที่สแกน",
                    orientation = scene.orientation,
                    targetWidth = if (scene.orientation == "portrait") 1080 else 2400,
                    targetHeight = if (scene.orientation == "portrait") 2400 else 1080,
                    scenes = listOf(scene),
                )
            }
            val list = profiles.toMutableList()
            val idx = list.indexOfFirst { it.id == updatedProfile.id }
            if (idx >= 0) list[idx] = updatedProfile else list.add(0, updatedProfile)
            profiles = list
            activeProfileId = updatedProfile.id
            activeSceneId = scene.id
            focusedButtonId = SpatialNav.pickDefaultButton(scene.buttons, scene.defaultFocusId)?.id
            store?.saveProfiles(list)
            store?.saveActiveProfileId(updatedProfile.id)
        }
        notifyListeners()
    }

    fun updatePrefs(transform: (AppPrefs) -> AppPrefs) {
        synchronized(stateLock) {
            val next = transform(prefs)
            prefs = next
            store?.savePrefs(next)
        }
        notifyListeners()
    }

    fun setScanning(scanning: Boolean) {
        isScanning = scanning
        notifyListeners()
    }

    fun setLastMatch(candidate: MatchCandidate?) {
        lastMatch = candidate
        notifyListeners()
    }

    fun showBanner(text: String, isError: Boolean = false) {
        synchronized(stateLock) {
            bannerText = text
            bannerIsError = isError
            bannerSeq += 1L
        }
        notifyListeners()
    }
}
