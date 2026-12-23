package com.padgrid.overlay

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.annotation.SuppressLint
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.DisplayMetrics
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import java.util.UUID
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.min

/**
 * Core AccessibilityService that draws the touch-through focus reticle via
 * TYPE_ACCESSIBILITY_OVERLAY, provides a draggable floating handle, filters
 * digital gamepad key events, and dispatches tap/hold/double-tap/swipe gestures.
 */
class PadGridAccessibilityService : AccessibilityService() {

    private val mainHandler = Handler(Looper.getMainLooper())
    private val scanExecutor = Executors.newSingleThreadExecutor()
    private val consumedKeys = mutableSetOf<Int>()

    private lateinit var windowManager: WindowManager
    private var overlayView: OverlayCanvasView? = null
    private var overlayParams: WindowManager.LayoutParams? = null

    private var handleRoot: LinearLayout? = null
    private var handleButton: ImageView? = null
    private var menuPanel: LinearLayout? = null
    private var menuSceneLabel: TextView? = null
    private var menuToggleOverlay: TextView? = null
    private var menuToggleMode: TextView? = null
    private var menuScanAi: TextView? = null
    private var handleParams: WindowManager.LayoutParams? = null
    private var menuExpanded = false
    private var overlaysAttached = false

    private var lastScrollMs = 0L

    private val stateListener: () -> Unit = {
        if (!PadGridState.overlayActive) {
            consumedKeys.clear()
        }
        syncOverlayAttachment()
        if (overlaysAttached) {
            overlayView?.syncFromState()
            updateHandleAppearance()
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        PadGridState.ensureInitialized(this)
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
        PadGridState.addListener(stateListener)
        PadGridState.setServiceConnected(true)
        syncOverlayAttachment()
    }

    override fun onUnbind(intent: Intent?): Boolean {
        teardown()
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        teardown()
        scanExecutor.shutdownNow()
        super.onDestroy()
    }

    private fun teardown() {
        PadGridState.removeListener(stateListener)
        consumedKeys.clear()
        mainHandler.removeCallbacksAndMessages(null)
        detachOverlays()
        PadGridState.setServiceConnected(false)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (!overlaysAttached) return
        val (sw, sh) = getRealScreenSize()
        overlayParams?.let { lp ->
            lp.width = sw
            lp.height = sh
            overlayView?.let { v -> safeUpdateView(v, lp) }
        }
        clampHandlePosition()
        overlayView?.syncFromState()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // Scene transitions are detected visually by ScreenCaptureService when enabled.
    }

    override fun onInterrupt() {
        consumedKeys.clear()
    }

    private fun dp(value: Float): Int = (value * resources.displayMetrics.density).toInt()

    @Suppress("DEPRECATION")
    private fun getRealScreenSize(): Pair<Int, Int> {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val bounds = windowManager.maximumWindowMetrics.bounds
            Pair(bounds.width().coerceAtLeast(1), bounds.height().coerceAtLeast(1))
        } else {
            val metrics = DisplayMetrics()
            windowManager.defaultDisplay.getRealMetrics(metrics)
            Pair(metrics.widthPixels.coerceAtLeast(1), metrics.heightPixels.coerceAtLeast(1))
        }
    }

    private fun applyCutoutMode(lp: WindowManager.LayoutParams) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
    }

    private fun safeUpdateView(view: View, lp: WindowManager.LayoutParams) {
        try {
            if (view.isAttachedToWindow) {
                windowManager.updateViewLayout(view, lp)
            }
        } catch (_: Exception) {
        }
    }

    private fun syncOverlayAttachment() {
        val shouldShow = PadGridState.shouldShowOverlay()
        if (shouldShow && !overlaysAttached) {
            attachOverlays()
            overlayView?.syncFromState()
        } else if (!shouldShow && overlaysAttached) {
            detachOverlays()
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun attachOverlays() {
        detachOverlays()
        val (sw, sh) = getRealScreenSize()

        val canvasView = OverlayCanvasView(this)
        val canvasLp = WindowManager.LayoutParams(
            sw,
            sh,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = 0
            y = 0
            applyCutoutMode(this)
        }
        try {
            windowManager.addView(canvasView, canvasLp)
            overlayView = canvasView
            overlayParams = canvasLp
        } catch (_: Exception) {
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.START
        }

        val btnSize = dp(48f)
        val handle = ImageView(this).apply {
            layoutParams = LinearLayout.LayoutParams(btnSize, btnSize)
            setImageResource(R.drawable.ic_padgrid_handle)
            scaleType = ImageView.ScaleType.CENTER_INSIDE
            setPadding(dp(11f), dp(11f), dp(11f), dp(11f))
            setBackgroundResource(R.drawable.bg_floating_handle_paused)
            contentDescription = getString(R.string.handle_content_desc)
        }

        val menu = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundResource(R.drawable.bg_floating_menu)
            setPadding(dp(6f), dp(6f), dp(6f), dp(6f))
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(dp(196f), ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(6f)
            }
        }

        val sceneLbl = TextView(this).apply {
            setTextColor(Color.parseColor("#94A0B4"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setPadding(dp(10f), dp(6f), dp(10f), dp(6f))
            maxLines = 1
        }
        val toggleOverlayBtn = createMenuItem(getString(R.string.menu_resume)) {
            setMenuExpanded(false)
            PadGridState.toggleOverlayActive()
            val msg = if (PadGridState.overlayActive) "เปิดโอเวอร์เลย์แล้ว" else "พักโอเวอร์เลย์แล้ว"
            PadGridState.showBanner(msg)
        }
        val toggleModeBtn = createMenuItem(getString(R.string.menu_mode_cursor)) {
            setMenuExpanded(false)
            PadGridState.toggleOverlayMode()
        }
        val nextSceneBtn = createMenuItem(getString(R.string.menu_next_scene)) {
            setMenuExpanded(false)
            val count = PadGridState.activeProfile()?.scenes?.size ?: 0
            if (count <= 1) {
                PadGridState.showBanner("โปรไฟล์นี้มีเพียง 1 หน้าจอ")
            } else {
                PadGridState.cycleNextScene()
            }
        }
        val scanAiBtn = createMenuItem(getString(R.string.menu_scan_ai)) {
            setMenuExpanded(false)
            triggerAiScan()
        }
        val openAppBtn = createMenuItem(getString(R.string.menu_open_app)) {
            setMenuExpanded(false)
            val launch = Intent(this, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            startActivity(launch)
        }

        menu.addView(sceneLbl)
        menu.addView(createDivider())
        menu.addView(toggleOverlayBtn)
        menu.addView(toggleModeBtn)
        menu.addView(nextSceneBtn)
        menu.addView(scanAiBtn)
        menu.addView(createDivider())
        menu.addView(openAppBtn)

        root.addView(handle)
        root.addView(menu)

        val hLp = WindowManager.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = dp(12f)
            y = (sh * 0.28f).toInt()
        }

        var downRawX = 0f
        var downRawY = 0f
        var startX = 0
        var startY = 0
        var dragged = false
        val dragSlop = dp(10f).toFloat()

        handle.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downRawX = event.rawX
                    downRawY = event.rawY
                    startX = hLp.x
                    startY = hLp.y
                    dragged = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = event.rawX - downRawX
                    val dy = event.rawY - downRawY
                    if (!dragged && (abs(dx) > dragSlop || abs(dy) > dragSlop)) {
                        dragged = true
                        if (menuExpanded) setMenuExpanded(false)
                    }
                    if (dragged) {
                        val (curW, curH) = getRealScreenSize()
                        hLp.x = (startX + dx).toInt().coerceIn(0, (curW - btnSize).coerceAtLeast(0))
                        hLp.y = (startY + dy).toInt().coerceIn(0, (curH - btnSize).coerceAtLeast(0))
                        safeUpdateView(root, hLp)
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!dragged) {
                        setMenuExpanded(!menuExpanded)
                    }
                    true
                }
                else -> false
            }
        }

        root.setOnTouchListener { _, event ->
            if (event.actionMasked == MotionEvent.ACTION_OUTSIDE && menuExpanded) {
                setMenuExpanded(false)
            }
            false
        }

        try {
            windowManager.addView(root, hLp)
            handleRoot = root
            handleButton = handle
            menuPanel = menu
            menuSceneLabel = sceneLbl
            menuToggleOverlay = toggleOverlayBtn
            menuToggleMode = toggleModeBtn
            menuScanAi = scanAiBtn
            handleParams = hLp
            overlaysAttached = (overlayView != null || handleRoot != null)
            updateHandleAppearance()
        } catch (_: Exception) {
            overlaysAttached = (overlayView != null)
        }
    }

    private fun createMenuItem(label: String, onClick: () -> Unit): TextView {
        return TextView(this).apply {
            text = label
            setTextColor(Color.parseColor("#F1F4F9"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.NORMAL)
            gravity = Gravity.CENTER_VERTICAL
            minHeight = dp(48f)
            setPadding(dp(10f), dp(8f), dp(10f), dp(8f))
            setOnClickListener { onClick() }
        }
    }

    private fun createDivider(): View {
        return View(this).apply {
            setBackgroundColor(Color.argb(28, 255, 255, 255))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1f)).apply {
                topMargin = dp(2f)
                bottomMargin = dp(2f)
            }
        }
    }

    private fun setMenuExpanded(expanded: Boolean) {
        menuExpanded = expanded
        menuPanel?.visibility = if (expanded) View.VISIBLE else View.GONE
        val lp = handleParams
        val root = handleRoot
        if (lp != null && root != null) {
            if (expanded) {
                lp.flags = lp.flags or WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH
            } else {
                lp.flags = lp.flags and WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH.inv()
            }
            safeUpdateView(root, lp)
        }
        updateHandleAppearance()
        handleRoot?.post { clampHandlePosition() }
    }

    private fun clampHandlePosition() {
        val root = handleRoot ?: return
        val lp = handleParams ?: return
        val (sw, sh) = getRealScreenSize()
        val viewW = if (root.width > 0) root.width else dp(48f)
        val viewH = if (root.height > 0) root.height else dp(48f)
        lp.x = lp.x.coerceIn(0, (sw - viewW).coerceAtLeast(0))
        lp.y = lp.y.coerceIn(0, (sh - viewH).coerceAtLeast(0))
        safeUpdateView(root, lp)
    }

    private fun updateHandleAppearance() {
        val active = PadGridState.overlayActive
        handleButton?.setBackgroundResource(
            if (active) R.drawable.bg_floating_handle else R.drawable.bg_floating_handle_paused
        )
        handleButton?.alpha = if (active || menuExpanded) 1f else 0.72f

        val profile = PadGridState.activeProfile()
        val scene = PadGridState.activeScene()
        menuSceneLabel?.text = if (profile != null && scene != null) {
            "${profile.name} · ${scene.name}"
        } else {
            "ยังไม่มีโปรไฟล์"
        }
        menuToggleOverlay?.text = getString(if (active) R.string.menu_pause else R.string.menu_resume)
        menuToggleMode?.text = getString(
            if (PadGridState.overlayMode == OverlayMode.NAVIGATE) R.string.menu_mode_cursor
            else R.string.menu_mode_nav
        )
        val scanning = PadGridState.isScanning
        menuScanAi?.text = if (scanning) "กำลังสแกนหน้าจอ..." else getString(R.string.menu_scan_ai)
        menuScanAi?.isEnabled = !scanning
        menuScanAi?.alpha = if (scanning) 0.55f else 1f
    }

    private fun detachOverlays() {
        overlayView?.let { v ->
            try {
                if (v.isAttachedToWindow) windowManager.removeView(v)
            } catch (_: Exception) {
            }
        }
        handleRoot?.let { v ->
            try {
                if (v.isAttachedToWindow) windowManager.removeView(v)
            } catch (_: Exception) {
            }
        }
        overlayView = null
        overlayParams = null
        handleRoot = null
        handleButton = null
        menuPanel = null
        handleParams = null
        menuExpanded = false
        overlaysAttached = false
    }

    override fun onKeyEvent(event: KeyEvent): Boolean {
        if (!PadGridState.overlayActive) return false

        val keyCode = event.keyCode
        if (event.action == KeyEvent.ACTION_UP) {
            return consumedKeys.remove(keyCode)
        }
        if (event.action != KeyEvent.ACTION_DOWN) return false

        val handled = handleKeyDown(keyCode, event.repeatCount)
        if (handled) {
            consumedKeys.add(keyCode)
        }
        return handled
    }

    private fun handleKeyDown(keyCode: Int, repeatCount: Int): Boolean {
        val scene = PadGridState.activeScene()
        val prefs = PadGridState.prefs
        val isInitialPress = repeatCount == 0

        // 1. Check explicit shortcut bindings first (only on initial press)
        val shortcutCode = when (keyCode) {
            KeyEvent.KEYCODE_BUTTON_B -> "B"
            KeyEvent.KEYCODE_BUTTON_X -> "X"
            KeyEvent.KEYCODE_BUTTON_Y -> "Y"
            KeyEvent.KEYCODE_BUTTON_L1 -> "LB"
            KeyEvent.KEYCODE_BUTTON_R1 -> "RB"
            KeyEvent.KEYCODE_BUTTON_L2 -> "LT"
            KeyEvent.KEYCODE_BUTTON_R2 -> "RT"
            KeyEvent.KEYCODE_BUTTON_START -> "START"
            KeyEvent.KEYCODE_BUTTON_SELECT -> "SELECT"
            else -> null
        }

        if (shortcutCode != null && scene != null) {
            val target = scene.buttons.firstOrNull { it.shortcut == shortcutCode }
            if (target != null) {
                if (isInitialPress) {
                    activateButton(target)
                }
                return true
            }
        }

        // 2. Select toggles navigate / cursor mode when not bound to a shortcut
        if (keyCode == KeyEvent.KEYCODE_BUTTON_SELECT) {
            if (isInitialPress) {
                PadGridState.toggleOverlayMode()
            }
            return true
        }

        // 3. LT / RT page scroll gestures when not bound to a shortcut
        if (keyCode == KeyEvent.KEYCODE_BUTTON_L2) {
            if (isInitialPress) {
                val anchorX = PadGridState.focusedButton()?.box?.centerX ?: 500f
                dispatchVerticalScroll(scrollUp = true, anchorNx = anchorX)
            }
            return true
        }
        if (keyCode == KeyEvent.KEYCODE_BUTTON_R2) {
            if (isInitialPress) {
                val anchorX = PadGridState.focusedButton()?.box?.centerX ?: 500f
                dispatchVerticalScroll(scrollUp = false, anchorNx = anchorX)
            }
            return true
        }

        // 4. Directional input (D-Pad)
        val dir = when (keyCode) {
            KeyEvent.KEYCODE_DPAD_UP -> Direction.UP
            KeyEvent.KEYCODE_DPAD_DOWN -> Direction.DOWN
            KeyEvent.KEYCODE_DPAD_LEFT -> Direction.LEFT
            KeyEvent.KEYCODE_DPAD_RIGHT -> Direction.RIGHT
            else -> null
        }

        if (dir != null) {
            if (PadGridState.overlayMode == OverlayMode.CURSOR) {
                val step = min(56f, 24f + repeatCount * 4f)
                when (dir) {
                    Direction.UP -> PadGridState.moveCursor(0f, -step)
                    Direction.DOWN -> PadGridState.moveCursor(0f, step)
                    Direction.LEFT -> PadGridState.moveCursor(-step, 0f)
                    Direction.RIGHT -> PadGridState.moveCursor(step, 0f)
                }
                return true
            }

            val buttons = scene?.buttons ?: return false
            if (buttons.isEmpty()) return false
            val curId = PadGridState.focusedButton()?.id
            val next = SpatialNav.findNextButton(buttons, curId, dir, prefs.wrapAround)
            if (next != null && next.id != curId) {
                PadGridState.setFocusedButton(next.id)
                return true
            }
            // Edge auto-scroll along the focused column when wrap-around is off
            if (!prefs.wrapAround && (dir == Direction.UP || dir == Direction.DOWN)) {
                val anchorX = PadGridState.focusedButton()?.box?.centerX ?: 500f
                dispatchVerticalScroll(scrollUp = dir == Direction.UP, anchorNx = anchorX)
                return true
            }
            return true
        }

        // 5. Confirm (A / D-Pad Center)
        if (keyCode == KeyEvent.KEYCODE_BUTTON_A || keyCode == KeyEvent.KEYCODE_DPAD_CENTER) {
            if (!isInitialPress) return true
            if (PadGridState.overlayMode == OverlayMode.CURSOR) {
                val nx = PadGridState.cursorX
                val ny = PadGridState.cursorY
                dispatchTap(nx, ny, 45L)
                overlayView?.triggerRipple(nx, ny)
                return true
            }
            val focused = PadGridState.focusedButton() ?: return false
            activateButton(focused)
            return true
        }

        return false
    }

    private fun activateButton(btn: VirtualButton) {
        val nx = btn.box.centerX
        val ny = btn.box.centerY
        when (btn.gesture) {
            "hold" -> dispatchTap(nx, ny, 450L)
            "double_tap" -> {
                dispatchTap(nx, ny, 40L)
                mainHandler.postDelayed({ dispatchTap(nx, ny, 40L) }, 130L)
            }
            else -> dispatchTap(nx, ny, 45L)
        }
        overlayView?.triggerRipple(nx, ny)

        val targetScene = btn.targetSceneId
        if (!targetScene.isNullOrBlank()) {
            mainHandler.postDelayed({
                PadGridState.selectScene(targetScene)
            }, 180L)
        }
    }

    private fun dispatchTap(nx: Float, ny: Float, durationMs: Long) {
        val (sw, sh) = getRealScreenSize()
        val px = ((nx / 1000f) * sw).coerceIn(1f, (sw - 1).toFloat())
        val py = ((ny / 1000f) * sh).coerceIn(1f, (sh - 1).toFloat())
        val path = Path().apply { moveTo(px, py) }
        val stroke = GestureDescription.StrokeDescription(path, 0L, durationMs.coerceIn(15L, 2000L))
        try {
            dispatchGesture(GestureDescription.Builder().addStroke(stroke).build(), null, null)
        } catch (_: Exception) {
        }
    }

    private fun dispatchVerticalScroll(scrollUp: Boolean, anchorNx: Float) {
        val now = SystemClock.uptimeMillis()
        if (now - lastScrollMs < SCROLL_COOLDOWN_MS) return
        lastScrollMs = now

        val (sw, sh) = getRealScreenSize()
        val px = ((anchorNx.coerceIn(120f, 880f) / 1000f) * sw).coerceIn(1f, (sw - 1).toFloat())
        // Drag finger downward to reveal items above (scroll up), upward to reveal items below
        val startNy = if (scrollUp) 320f else 680f
        val endNy = if (scrollUp) 680f else 320f
        val startY = ((startNy / 1000f) * sh).coerceIn(1f, (sh - 1).toFloat())
        val endY = ((endNy / 1000f) * sh).coerceIn(1f, (sh - 1).toFloat())

        val path = Path().apply {
            moveTo(px, startY)
            lineTo(px, endY)
        }
        val stroke = GestureDescription.StrokeDescription(path, 0L, 240L)
        try {
            dispatchGesture(GestureDescription.Builder().addStroke(stroke).build(), null, null)
        } catch (_: Exception) {
        }
    }

    private fun triggerAiScan() {
        if (PadGridState.isScanning) return
        val serverUrl = PadGridState.prefs.serverUrl
        if (serverUrl.isBlank()) {
            PadGridState.showBanner("กรุณาใส่ลิงก์เว็บ FGOCON ในแอปก่อน", isError = true)
            return
        }
        val snapshot = ScreenCaptureService.captureLatestSnapshot()
        if (snapshot == null) {
            PadGridState.showBanner("กรุณาอนุญาตจับภาพหน้าจอในแอปก่อน", isError = true)
            return
        }

        PadGridState.setScanning(true)
        PadGridState.showBanner("กำลังสแกนหน้าจอด้วย AI...")

        scanExecutor.execute {
            val result = AiScannerClient.scanScreen(
                baseUrl = serverUrl,
                jpegBase64 = snapshot.jpegBase64,
                orientation = snapshot.orientation,
            )
            mainHandler.post {
                PadGridState.setScanning(false)
                when (result) {
                    is AiScannerClient.ScanResult.Success -> {
                        if (result.buttons.isEmpty()) {
                            PadGridState.showBanner("ไม่พบปุ่มที่กดได้ในหน้าจอนี้", isError = true)
                        } else {
                            val existingCount = PadGridState.activeProfile()?.scenes?.size ?: 0
                            val title = result.sceneTitle.ifBlank { "หน้าสแกน ${existingCount + 1}" }
                            val newScene = GameScene(
                                id = "scene_ai_${UUID.randomUUID().toString().take(8)}",
                                name = title,
                                orientation = snapshot.orientation,
                                buttons = result.buttons,
                                defaultFocusId = SpatialNav.pickDefaultButton(result.buttons)?.id,
                                fingerprint = snapshot.fingerprint,
                            )
                            PadGridState.addScannedSceneToActiveProfile(newScene)
                            if (!PadGridState.overlayActive) {
                                PadGridState.setOverlayActive(true)
                            }
                            PadGridState.showBanner("พบ ${result.buttons.size} ปุ่ม · $title")
                        }
                    }
                    is AiScannerClient.ScanResult.Failure -> {
                        PadGridState.showBanner(result.message, isError = true)
                    }
                }
            }
        }
    }

    companion object {
        private const val SCROLL_COOLDOWN_MS = 380L
    }
}
