package com.padgrid.overlay

import android.Manifest
import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.media.projection.MediaProjectionConfig
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.google.android.material.button.MaterialButton
import com.google.android.material.switchmaterial.SwitchMaterial
import java.io.ByteArrayOutputStream
import java.nio.charset.StandardCharsets
import java.util.concurrent.Executors
import kotlin.math.roundToInt

class MainActivity : AppCompatActivity() {

    private val ioExecutor = Executors.newSingleThreadExecutor()

    private lateinit var rootLayout: LinearLayout
    private lateinit var headerContainer: LinearLayout
    private lateinit var bottomBarContainer: LinearLayout

    private lateinit var tvHeaderStatus: TextView
    private lateinit var tvAccessibilityStatus: TextView
    private lateinit var tvCaptureStatus: TextView
    private lateinit var btnOpenAccessibility: MaterialButton
    private lateinit var btnToggleCapture: MaterialButton
    private lateinit var btnOpenAppInfo: MaterialButton
    private lateinit var btnImportJson: MaterialButton
    private lateinit var profileListContainer: LinearLayout
    private lateinit var tvProfilesEmpty: TextView

    private lateinit var btnGlyphXbox: MaterialButton
    private lateinit var btnGlyphPs: MaterialButton
    private lateinit var btnGlyphNintendo: MaterialButton
    private lateinit var switchWrapAround: SwitchMaterial
    private lateinit var switchShowFrames: SwitchMaterial
    private lateinit var switchAutoMatch: SwitchMaterial
    private lateinit var tvThresholdValue: TextView
    private lateinit var seekThreshold: SeekBar
    private lateinit var etServerUrl: EditText
    private lateinit var btnSaveUrl: MaterialButton
    private lateinit var tvFeedback: TextView
    private lateinit var btnPrimaryAction: MaterialButton

    private var isBinding = false
    private var urlDirty = false
    private var pendingCaptureAfterNotif = false
    private var pendingMinimizeAfterCapture = false

    private val stateListener: () -> Unit = {
        renderState()
    }

    private val notificationPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (pendingCaptureAfterNotif) {
            pendingCaptureAfterNotif = false
            // Still allow starting capture even if user denied notifications on API 33+,
            // Android keeps the foreground service running with a hidden notification.
            if (!granted) {
                showFeedback("ไม่ได้อนุญาตการแจ้งเตือน อาจไม่เห็นปุ่มหยุดบนแถบสถานะ", isError = false)
            }
            launchMediaProjectionPrompt()
        }
    }

    private val captureLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val data = result.data
        val shouldMinimize = pendingMinimizeAfterCapture
        pendingMinimizeAfterCapture = false

        if (result.resultCode == Activity.RESULT_OK && data != null) {
            val intent = Intent(this, ScreenCaptureService::class.java).apply {
                action = ScreenCaptureService.ACTION_START
                putExtra(ScreenCaptureService.EXTRA_RESULT_CODE, result.resultCode)
                putExtra(ScreenCaptureService.EXTRA_RESULT_DATA, data)
            }
            ContextCompat.startForegroundService(this, intent)
            showFeedback("เริ่มจับภาพหน้าจอสำหรับสลับหน้าอัตโนมัติแล้ว", isError = false)
            if (shouldMinimize) {
                moveTaskToBack(true)
            }
        } else {
            showFeedback("ข้ามการจับภาพหน้าจอ (ยังใช้ D-Pad กดปุ่มและเปลี่ยนหน้าจากปุ่มลอยได้)", isError = false)
        }
    }

    private val importJsonLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri != null) {
            importProfileFromUri(uri)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        PadGridState.ensureInitialized(this)
        setContentView(R.layout.activity_main)

        bindViews()
        applyEdgeToEdgeInsets()
        wireInteractions()
        etServerUrl.setText(PadGridState.prefs.serverUrl)
        renderState()
    }

    override fun onStart() {
        super.onStart()
        PadGridState.addListener(stateListener)
    }

    override fun onResume() {
        super.onResume()
        renderState()
    }

    override fun onStop() {
        PadGridState.removeListener(stateListener)
        super.onStop()
    }

    override fun onDestroy() {
        ioExecutor.shutdownNow()
        super.onDestroy()
    }

    private fun bindViews() {
        rootLayout = findViewById(R.id.rootLayout)
        headerContainer = findViewById(R.id.headerContainer)
        bottomBarContainer = findViewById(R.id.bottomBarContainer)

        tvHeaderStatus = findViewById(R.id.tvHeaderStatus)
        tvAccessibilityStatus = findViewById(R.id.tvAccessibilityStatus)
        tvCaptureStatus = findViewById(R.id.tvCaptureStatus)
        btnOpenAccessibility = findViewById(R.id.btnOpenAccessibility)
        btnToggleCapture = findViewById(R.id.btnToggleCapture)
        btnOpenAppInfo = findViewById(R.id.btnOpenAppInfo)
        btnImportJson = findViewById(R.id.btnImportJson)
        profileListContainer = findViewById(R.id.profileListContainer)
        tvProfilesEmpty = findViewById(R.id.tvProfilesEmpty)

        btnGlyphXbox = findViewById(R.id.btnGlyphXbox)
        btnGlyphPs = findViewById(R.id.btnGlyphPs)
        btnGlyphNintendo = findViewById(R.id.btnGlyphNintendo)
        switchWrapAround = findViewById(R.id.switchWrapAround)
        switchShowFrames = findViewById(R.id.switchShowFrames)
        switchAutoMatch = findViewById(R.id.switchAutoMatch)
        tvThresholdValue = findViewById(R.id.tvThresholdValue)
        seekThreshold = findViewById(R.id.seekThreshold)
        etServerUrl = findViewById(R.id.etServerUrl)
        btnSaveUrl = findViewById(R.id.btnSaveUrl)
        tvFeedback = findViewById(R.id.tvFeedback)
        btnPrimaryAction = findViewById(R.id.btnPrimaryAction)
    }

    private fun applyEdgeToEdgeInsets() {
        val baseHeaderTop = headerContainer.paddingTop
        val baseBottomPad = bottomBarContainer.paddingBottom
        ViewCompat.setOnApplyWindowInsetsListener(rootLayout) { _, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            headerContainer.setPadding(
                headerContainer.paddingLeft,
                baseHeaderTop + bars.top,
                headerContainer.paddingRight,
                headerContainer.paddingBottom,
            )
            bottomBarContainer.setPadding(
                bottomBarContainer.paddingLeft,
                bottomBarContainer.paddingTop,
                bottomBarContainer.paddingRight,
                baseBottomPad + bars.bottom,
            )
            insets
        }
    }

    private fun wireInteractions() {
        btnOpenAccessibility.setOnClickListener {
            try {
                startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            } catch (_: Exception) {
                showFeedback("ไม่สามารถเปิดหน้าตั้งค่าการเข้าถึงได้", isError = true)
            }
        }

        btnOpenAppInfo.setOnClickListener {
            try {
                val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.fromParts("package", packageName, null)
                }
                startActivity(intent)
            } catch (_: Exception) {
                showFeedback("ไม่สามารถเปิดหน้าข้อมูลแอปได้", isError = true)
            }
        }

        btnToggleCapture.setOnClickListener {
            if (PadGridState.isCapturing) {
                val stopIntent = Intent(this, ScreenCaptureService::class.java).apply {
                    action = ScreenCaptureService.ACTION_STOP
                }
                startService(stopIntent)
                showFeedback("หยุดการจับภาพหน้าจอแล้ว", isError = false)
            } else {
                pendingMinimizeAfterCapture = false
                requestCapturePermission()
            }
        }

        btnImportJson.setOnClickListener {
            importJsonLauncher.launch(arrayOf("application/json", "text/plain", "*/*"))
        }

        btnGlyphXbox.setOnClickListener {
            PadGridState.updatePrefs { it.copy(glyphStyle = GlyphStyle.XBOX) }
        }
        btnGlyphPs.setOnClickListener {
            PadGridState.updatePrefs { it.copy(glyphStyle = GlyphStyle.PLAYSTATION) }
        }
        btnGlyphNintendo.setOnClickListener {
            PadGridState.updatePrefs { it.copy(glyphStyle = GlyphStyle.NINTENDO) }
        }

        switchWrapAround.setOnCheckedChangeListener { _, checked ->
            if (!isBinding) PadGridState.updatePrefs { it.copy(wrapAround = checked) }
        }
        switchShowFrames.setOnCheckedChangeListener { _, checked ->
            if (!isBinding) PadGridState.updatePrefs { it.copy(showAllFrames = checked) }
        }
        switchAutoMatch.setOnCheckedChangeListener { _, checked ->
            if (!isBinding) PadGridState.updatePrefs { it.copy(autoMatchScene = checked) }
        }

        seekThreshold.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) {
                val pct = 60 + progress
                tvThresholdValue.text = "$pct%"
                if (fromUser && !isBinding) {
                    PadGridState.updatePrefs { it.copy(matchThreshold = pct / 100.0) }
                }
            }

            override fun onStartTrackingTouch(seekBar: SeekBar?) {}
            override fun onStopTrackingTouch(seekBar: SeekBar?) {}
        })

        etServerUrl.setOnFocusChangeListener { _, hasFocus ->
            if (hasFocus) urlDirty = true
        }

        btnSaveUrl.setOnClickListener {
            val raw = etServerUrl.text?.toString() ?: ""
            val normalized = ProfileParser.normalizeHttpsServerUrl(raw)
            if (normalized == null) {
                showFeedback("ลิงก์ไม่ถูกต้อง กรุณาใช้ URL ที่ขึ้นต้นด้วย https:// เท่านั้น", isError = true)
            } else {
                urlDirty = false
                etServerUrl.setText(normalized)
                PadGridState.updatePrefs { it.copy(serverUrl = normalized) }
                if (normalized.isEmpty()) {
                    showFeedback("ล้างลิงก์เซิร์ฟเวอร์สแกน AI แล้ว", isError = false)
                } else {
                    showFeedback("บันทึกลิงก์เซิร์ฟเวอร์แล้ว", isError = false)
                }
            }
        }

        btnPrimaryAction.setOnClickListener {
            handlePrimaryAction()
        }
    }

    private fun handlePrimaryAction() {
        val enabled = isAccessibilityServiceEnabled()
        if (!enabled) {
            showFeedback("กรุณาเปิดสิทธิ์บริการ PadGrid ในหน้าการเข้าถึงก่อน", isError = true)
            try {
                startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            } catch (_: Exception) {
            }
            return
        }
        if (!PadGridState.isServiceConnected) {
            showFeedback("กำลังรอระบบเชื่อมต่อบริการ ลองปิดแล้วเปิดสวิตช์การเข้าถึงอีกครั้ง", isError = true)
            return
        }

        if (PadGridState.overlayActive) {
            PadGridState.setOverlayActive(false)
            showFeedback("พักโอเวอร์เลย์แล้ว ปุ่มจอยทั้งหมดจะส่งตรงไปที่เกม", isError = false)
            return
        }

        if (PadGridState.profiles.isEmpty()) {
            showFeedback("กรุณานำเข้าโปรไฟล์ JSON อย่างน้อย 1 ไฟล์ก่อน", isError = true)
            return
        }

        PadGridState.setOverlayActive(true)
        if (PadGridState.prefs.autoMatchScene && !PadGridState.isCapturing) {
            pendingMinimizeAfterCapture = true
            requestCapturePermission()
        } else {
            showFeedback("เปิดโอเวอร์เลย์แล้ว สลับไปเปิดเกมที่ต้องการได้เลย", isError = false)
            moveTaskToBack(true)
        }
    }

    private fun requestCapturePermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                pendingCaptureAfterNotif = true
                notificationPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                return
            }
        }
        launchMediaProjectionPrompt()
    }

    private fun launchMediaProjectionPrompt() {
        val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            manager.createScreenCaptureIntent(
                MediaProjectionConfig.createConfigForDefaultDisplay()
            )
        } else {
            manager.createScreenCaptureIntent()
        }
        captureLauncher.launch(intent)
    }

    private fun isAccessibilityServiceEnabled(): Boolean {
        if (PadGridState.isServiceConnected) return true
        val expectedFull = ComponentName(this, PadGridAccessibilityService::class.java).flattenToString()
        val expectedShort = ComponentName(this, PadGridAccessibilityService::class.java).flattenToShortString()
        val enabledServices = Settings.Secure.getString(
            contentResolver,
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
        ) ?: return false
        val splitter = TextUtils.SimpleStringSplitter(':')
        splitter.setString(enabledServices)
        while (splitter.hasNext()) {
            val item = splitter.next()
            if (item.equals(expectedFull, ignoreCase = true) || item.equals(expectedShort, ignoreCase = true)) {
                return true
            }
        }
        return false
    }

    private fun importProfileFromUri(uri: Uri) {
        showFeedback("กำลังนำเข้าไฟล์โปรไฟล์...", isError = false)
        ioExecutor.execute {
            val text: String? = try {
                contentResolver.openInputStream(uri)?.use { input ->
                    val out = ByteArrayOutputStream()
                    val buf = ByteArray(8192)
                    var total = 0
                    while (true) {
                        val read = input.read(buf)
                        if (read <= 0) break
                        total += read
                        if (total > ProfileParser.MAX_PROFILE_BYTES) {
                            return@use null
                        }
                        out.write(buf, 0, read)
                    }
                    out.toString(StandardCharsets.UTF_8.name())
                }
            } catch (_: Exception) {
                null
            }

            if (text == null) {
                runOnUiThread {
                    showFeedback("อ่านไฟล์ไม่สำเร็จ หรือไฟล์ใหญ่เกิน 2 MB", isError = true)
                }
                return@execute
            }

            val parsed = ProfileParser.parseProfileJson(text)
            runOnUiThread {
                if (parsed == null) {
                    showFeedback("รูปแบบไฟล์ไม่ถูกต้อง ต้องเป็นไฟล์ .padgrid.json (padgrid-profile/1)", isError = true)
                } else {
                    val totalBtns = parsed.scenes.sumOf { it.buttons.size }
                    PadGridState.upsertProfile(parsed, selectImmediately = true)
                    showFeedback(
                        "นำเข้า \"${parsed.name}\" แล้ว (${parsed.scenes.size} หน้า · $totalBtns ปุ่ม)",
                        isError = false,
                    )
                }
            }
        }
    }

    private fun renderState() {
        isBinding = true
        try {
            val a11yEnabled = isAccessibilityServiceEnabled()
            val connected = PadGridState.isServiceConnected
            val capturing = PadGridState.isCapturing
            val active = PadGridState.overlayActive
            val prefs = PadGridState.prefs
            val activeProfile = PadGridState.activeProfile()
            val activeScene = PadGridState.activeScene()

            val a11yLabel = when {
                connected -> getString(R.string.status_service_ready)
                a11yEnabled -> "เปิดแล้ว (รอเชื่อมต่อ)"
                else -> getString(R.string.status_service_off)
            }
            val capLabel = getString(if (capturing) R.string.status_capture_on else R.string.status_capture_off)
            val overlayLabel = if (active) "โอเวอร์เลย์เปิดอยู่" else "โอเวอร์เลย์พักไว้"
            tvHeaderStatus.text = "$a11yLabel · $capLabel · $overlayLabel"

            tvAccessibilityStatus.text = a11yLabel
            tvAccessibilityStatus.setTextColor(
                ContextCompat.getColor(
                    this,
                    if (connected) R.color.pg_green_text else if (a11yEnabled) R.color.pg_accent else R.color.pg_red_text,
                )
            )

            val match = PadGridState.lastMatch
            tvCaptureStatus.text = if (capturing && match != null) {
                val pct = (match.score * 100.0).roundToInt()
                "$capLabel · ล่าสุด: ${match.sceneName} ($pct%)"
            } else {
                capLabel
            }
            tvCaptureStatus.setTextColor(
                ContextCompat.getColor(this, if (capturing) R.color.pg_green_text else R.color.pg_text_secondary)
            )
            btnToggleCapture.text = getString(if (capturing) R.string.perm_capture_stop else R.string.perm_capture_start)

            // Glyph selector highlight
            styleSegmentButton(btnGlyphXbox, prefs.glyphStyle == GlyphStyle.XBOX)
            styleSegmentButton(btnGlyphPs, prefs.glyphStyle == GlyphStyle.PLAYSTATION)
            styleSegmentButton(btnGlyphNintendo, prefs.glyphStyle == GlyphStyle.NINTENDO)

            switchWrapAround.isChecked = prefs.wrapAround
            switchShowFrames.isChecked = prefs.showAllFrames
            switchAutoMatch.isChecked = prefs.autoMatchScene
            val pct = (prefs.matchThreshold * 100.0).roundToInt().coerceIn(60, 95)
            seekThreshold.progress = pct - 60
            tvThresholdValue.text = "$pct%"

            if (!urlDirty && etServerUrl.text.toString() != prefs.serverUrl) {
                etServerUrl.setText(prefs.serverUrl)
            }

            renderProfiles(PadGridState.profiles, activeProfile?.id, activeScene?.name)

            // Primary CTA state
            when {
                !a11yEnabled -> {
                    btnPrimaryAction.text = getString(R.string.cta_enable_accessibility)
                    btnPrimaryAction.setBackgroundColor(ContextCompat.getColor(this, R.color.pg_accent))
                    btnPrimaryAction.setTextColor(ContextCompat.getColor(this, R.color.pg_on_accent))
                }
                active -> {
                    btnPrimaryAction.text = getString(R.string.cta_pause_overlay)
                    btnPrimaryAction.setBackgroundColor(ContextCompat.getColor(this, R.color.pg_red))
                    btnPrimaryAction.setTextColor(Color.WHITE)
                }
                else -> {
                    btnPrimaryAction.text = getString(R.string.cta_start_overlay)
                    btnPrimaryAction.setBackgroundColor(ContextCompat.getColor(this, R.color.pg_accent))
                    btnPrimaryAction.setTextColor(ContextCompat.getColor(this, R.color.pg_on_accent))
                }
            }
        } finally {
            isBinding = false
        }
    }

    private fun styleSegmentButton(btn: MaterialButton, selected: Boolean) {
        if (selected) {
            btn.setBackgroundColor(ContextCompat.getColor(this, R.color.pg_accent))
            btn.setTextColor(ContextCompat.getColor(this, R.color.pg_on_accent))
        } else {
            btn.setBackgroundColor(Color.TRANSPARENT)
            btn.setTextColor(ContextCompat.getColor(this, R.color.pg_text_secondary))
        }
    }

    private fun renderProfiles(list: List<GameProfile>, activeId: String?, activeSceneName: String?) {
        profileListContainer.removeAllViews()
        if (list.isEmpty()) {
            tvProfilesEmpty.visibility = View.VISIBLE
            return
        }
        tvProfilesEmpty.visibility = View.GONE
        val dp = resources.displayMetrics.density

        list.forEachIndexed { index, profile ->
            if (index > 0) {
                val divider = View(this).apply {
                    setBackgroundColor(ContextCompat.getColor(this@MainActivity, R.color.pg_border_subtle))
                    layoutParams = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        (1f * dp).toInt().coerceAtLeast(1),
                    )
                }
                profileListContainer.addView(divider)
            }

            val isSelected = profile.id == activeId
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                minimumHeight = (56f * dp).toInt()
                setPadding((12f * dp).toInt(), (10f * dp).toInt(), (8f * dp).toInt(), (10f * dp).toInt())
                setBackgroundColor(
                    if (isSelected) Color.argb(26, 245, 165, 36) else Color.TRANSPARENT
                )
                setOnClickListener {
                    PadGridState.selectProfile(profile.id)
                }
            }

            val marker = TextView(this).apply {
                text = if (isSelected) "●" else "○"
                setTextColor(
                    ContextCompat.getColor(
                        this@MainActivity,
                        if (isSelected) R.color.pg_accent else R.color.pg_text_muted,
                    )
                )
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                setPadding(0, 0, (10f * dp).toInt(), 0)
            }

            val infoCol = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            }

            val nameTv = TextView(this).apply {
                text = profile.name
                setTextColor(ContextCompat.getColor(this@MainActivity, R.color.pg_text_primary))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                typeface = Typeface.create(Typeface.DEFAULT, if (isSelected) Typeface.BOLD else Typeface.NORMAL)
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
            }

            val totalBtns = profile.scenes.sumOf { it.buttons.size }
            val fpCount = profile.scenes.count { it.fingerprint != null }
            val orientLabel = if (profile.orientation == "portrait") "แนวตั้ง" else "แนวนอน"
            val scenePart = if (isSelected && activeSceneName != null) " · $activeSceneName" else ""
            val metaTv = TextView(this).apply {
                text = "${profile.scenes.size} หน้า · $totalBtns ปุ่ม · จดจำภาพ $fpCount · $orientLabel$scenePart"
                fontFeatureSettings = "tnum"
                setTextColor(ContextCompat.getColor(this@MainActivity, R.color.pg_text_secondary))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
            }

            infoCol.addView(nameTv)
            infoCol.addView(metaTv)

            val deleteBtn = MaterialButton(this).apply {
                text = "ลบ"
                isAllCaps = false
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                setTextColor(ContextCompat.getColor(this@MainActivity, R.color.pg_text_secondary))
                setBackgroundColor(Color.TRANSPARENT)
                insetTop = 0
                insetBottom = 0
                minWidth = (48f * dp).toInt()
                minimumWidth = (48f * dp).toInt()
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    (48f * dp).toInt(),
                )
                contentDescription = getString(R.string.btn_delete_profile)
                setOnClickListener {
                    PadGridState.deleteProfile(profile.id)
                    showFeedback("ลบโปรไฟล์ \"${profile.name}\" แล้ว", isError = false)
                }
            }

            row.addView(marker)
            row.addView(infoCol)
            row.addView(deleteBtn)
            profileListContainer.addView(row)
        }
    }

    private fun showFeedback(message: String, isError: Boolean) {
        tvFeedback.text = message
        tvFeedback.setTextColor(
            ContextCompat.getColor(this, if (isError) R.color.pg_red_text else R.color.pg_green_text)
        )
        tvFeedback.visibility = View.VISIBLE
    }
}
