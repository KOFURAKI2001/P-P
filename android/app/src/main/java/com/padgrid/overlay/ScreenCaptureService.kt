package com.padgrid.overlay

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.util.Base64
import android.util.DisplayMetrics
import android.view.WindowManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.IntentCompat
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Android 14/15 compliant mediaProjection foreground service.
 * Samples frames every ~500ms for offline scene matching (with stability and
 * 2-tick debounce) and caches the latest frame for on-demand AI scanning.
 */
class ScreenCaptureService : Service() {

    data class FrameSnapshot(
        val jpegBase64: String,
        val orientation: String,
        val fingerprint: SceneFingerprint,
    )

    private var workerThread: HandlerThread? = null
    private var workerHandler: Handler? = null

    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null

    private var captureW = 0
    private var captureH = 0
    private var captureDpi = 160
    private var lastFingerprint: SceneFingerprint? = null
    private var pendingSceneId: String? = null
    private var pendingCount = 0
    private var running = false

    private val projectionCallback = object : MediaProjection.Callback() {
        override fun onStop() {
            stopCaptureAndSelf()
        }
    }

    private val pollRunnable = object : Runnable {
        override fun run() {
            if (!running) return
            try {
                checkRotationAndResize()
                processLatestFrame()
            } catch (_: Exception) {
            }
            if (running) {
                workerHandler?.postDelayed(this, POLL_INTERVAL_MS)
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        PadGridState.ensureInitialized(this)

        if (intent?.action == ACTION_STOP) {
            stopCaptureAndSelf()
            return START_NOT_STICKY
        }

        ensureNotificationChannel()
        val notification = buildNotification()
        try {
            val serviceType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            } else {
                0
            }
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID,
                notification,
                serviceType,
            )
        } catch (_: Exception) {
            PadGridState.showBanner("ไม่สามารถเริ่มบริการจับภาพหน้าจอได้", isError = true)
            stopCaptureAndSelf()
            return START_NOT_STICKY
        }

        val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
            ?: Activity.RESULT_CANCELED
        val resultData = intent?.let {
            IntentCompat.getParcelableExtra(it, EXTRA_RESULT_DATA, Intent::class.java)
        }

        if (resultCode != Activity.RESULT_OK || resultData == null) {
            PadGridState.showBanner("ไม่ได้รับสิทธิ์จับภาพหน้าจอ", isError = true)
            stopCaptureAndSelf()
            return START_NOT_STICKY
        }

        startCapture(resultCode, resultData)
        return START_NOT_STICKY
    }

    private fun startCapture(resultCode: Int, resultData: Intent) {
        releaseProjectionResources()

        val thread = HandlerThread("PadGridCapture").apply { start() }
        val handler = Handler(thread.looper)
        workerThread = thread
        workerHandler = handler

        try {
            val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            val projection = manager.getMediaProjection(resultCode, resultData)
            if (projection == null) {
                PadGridState.showBanner("ไม่สามารถเริ่มจับภาพหน้าจอได้", isError = true)
                stopCaptureAndSelf()
                return
            }
            mediaProjection = projection
            // Required on Android 14+ before createVirtualDisplay
            projection.registerCallback(projectionCallback, handler)

            val (w, h, dpi) = computeCaptureDimensions()
            captureW = w
            captureH = h
            captureDpi = dpi

            val reader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)
            imageReader = reader

            virtualDisplay = projection.createVirtualDisplay(
                "PadGridCaptureDisplay",
                w,
                h,
                dpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                reader.surface,
                null,
                handler,
            )

            running = true
            lastFingerprint = null
            pendingSceneId = null
            pendingCount = 0
            PadGridState.setCapturing(true)
            handler.postDelayed(pollRunnable, 250L)
        } catch (_: Throwable) {
            PadGridState.showBanner("สิทธิ์จับภาพหน้าจอถูกปฏิเสธหรือหมดอายุ", isError = true)
            stopCaptureAndSelf()
        }
    }

    @Suppress("DEPRECATION")
    private fun computeCaptureDimensions(): Triple<Int, Int, Int> {
        val wm = getSystemService(WINDOW_SERVICE) as WindowManager
        val rawW: Int
        val rawH: Int
        val dpi: Int
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val bounds = wm.maximumWindowMetrics.bounds
            rawW = bounds.width().coerceAtLeast(64)
            rawH = bounds.height().coerceAtLeast(64)
            dpi = resources.displayMetrics.densityDpi.coerceAtLeast(120)
        } else {
            val dm = DisplayMetrics()
            wm.defaultDisplay.getRealMetrics(dm)
            rawW = dm.widthPixels.coerceAtLeast(64)
            rawH = dm.heightPixels.coerceAtLeast(64)
            dpi = dm.densityDpi.coerceAtLeast(120)
        }

        val longEdge = max(rawW, rawH).toFloat()
        val scale = if (longEdge > MAX_LONG_EDGE) MAX_LONG_EDGE / longEdge else 1f
        val w = max(64, ((rawW * scale).roundToInt() and 1.inv()))
        val h = max(64, ((rawH * scale).roundToInt() and 1.inv()))
        return Triple(w, h, dpi)
    }

    private fun checkRotationAndResize() {
        val vd = virtualDisplay ?: return
        val (w, h, dpi) = computeCaptureDimensions()
        if (w == captureW && h == captureH) return

        val oldReader = imageReader
        val newReader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)
        vd.resize(w, h, dpi)
        vd.surface = newReader.surface
        imageReader = newReader
        captureW = w
        captureH = h
        captureDpi = dpi
        lastFingerprint = null
        pendingSceneId = null
        pendingCount = 0
        try {
            oldReader?.close()
        } catch (_: Exception) {
        }
    }

    private fun processLatestFrame() {
        val reader = imageReader ?: return
        val image = try {
            reader.acquireLatestImage()
        } catch (_: Exception) {
            null
        }

        var settled = false
        if (image != null) {
            val bitmap: Bitmap? = try {
                val plane = image.planes[0]
                val buffer = plane.buffer
                val pixelStride = plane.pixelStride
                val rowStride = plane.rowStride
                val rowPadding = rowStride - pixelStride * captureW
                val paddedW = captureW + if (pixelStride > 0) rowPadding / pixelStride else 0
                val rawBmp = Bitmap.createBitmap(paddedW, captureH, Bitmap.Config.ARGB_8888)
                rawBmp.copyPixelsFromBuffer(buffer)
                if (paddedW != captureW) {
                    val cropped = Bitmap.createBitmap(rawBmp, 0, 0, captureW, captureH)
                    rawBmp.recycle()
                    cropped
                } else {
                    rawBmp
                }
            } catch (_: Exception) {
                null
            } finally {
                image.close()
            }

            if (bitmap != null) {
                val fp = SceneMatcher.extractFingerprint(bitmap)
                synchronized(frameLock) {
                    latestBitmap?.recycle()
                    latestBitmap = bitmap
                }
                if (fp != null) {
                    val prev = lastFingerprint
                    val delta = if (prev != null) SceneMatcher.computeFrameDelta(prev, fp) else 1.0
                    lastFingerprint = fp
                    settled = delta < SETTLE_DELTA_THRESHOLD
                }
            }
        } else if (lastFingerprint != null) {
            // No new pixels since last poll -> screen has settled
            settled = true
        }

        val probe = lastFingerprint ?: return
        if (!settled || !PadGridState.prefs.autoMatchScene || !PadGridState.overlayActive || PadGridState.isScanning) {
            return
        }

        val profile = PadGridState.activeProfile() ?: return
        val best = SceneMatcher.findBestSceneMatch(probe, profile.scenes, PadGridState.prefs.matchThreshold)
        PadGridState.setLastMatch(best)

        if (best != null && best.matched) {
            if (best.sceneId == pendingSceneId) {
                pendingCount += 1
            } else {
                pendingSceneId = best.sceneId
                pendingCount = 1
            }
            if (pendingCount >= 2 && best.sceneId != PadGridState.activeSceneId) {
                PadGridState.selectScene(best.sceneId)
                val pct = (best.score * 100.0).roundToInt()
                PadGridState.showBanner("สลับหน้า: ${best.sceneName} · $pct%")
            }
        } else {
            pendingSceneId = null
            pendingCount = 0
        }
    }

    private fun releaseProjectionResources() {
        running = false
        workerHandler?.removeCallbacksAndMessages(null)
        try {
            virtualDisplay?.release()
        } catch (_: Exception) {
        }
        virtualDisplay = null
        try {
            imageReader?.close()
        } catch (_: Exception) {
        }
        imageReader = null
        try {
            mediaProjection?.unregisterCallback(projectionCallback)
            mediaProjection?.stop()
        } catch (_: Exception) {
        }
        mediaProjection = null
        workerThread?.quitSafely()
        workerThread = null
        workerHandler = null
        synchronized(frameLock) {
            latestBitmap?.recycle()
            latestBitmap = null
        }
    }

    private fun stopCaptureAndSelf() {
        releaseProjectionResources()
        PadGridState.setCapturing(false)
        try {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        } catch (_: Exception) {
        }
        stopSelf()
    }

    override fun onDestroy() {
        releaseProjectionResources()
        PadGridState.setCapturing(false)
        super.onDestroy()
    }

    private fun ensureNotificationChannel() {
        val nm = getSystemService(NotificationManager::class.java) ?: return
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.notif_channel_name),
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = getString(R.string.notif_channel_desc)
            setShowBadge(false)
        }
        nm.createNotificationChannel(channel)
    }

    private fun buildNotification(): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        val openPending = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val stopIntent = Intent(this, ScreenCaptureService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPending = PendingIntent.getService(
            this,
            1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(getString(R.string.notif_title))
            .setContentText(getString(R.string.notif_text))
            .setOngoing(true)
            .setSilent(true)
            .setContentIntent(openPending)
            .addAction(0, getString(R.string.notif_action_stop), stopPending)
            .build()
    }

    companion object {
        const val ACTION_START = "com.padgrid.overlay.action.START_CAPTURE"
        const val ACTION_STOP = "com.padgrid.overlay.action.STOP_CAPTURE"
        const val EXTRA_RESULT_CODE = "extra_result_code"
        const val EXTRA_RESULT_DATA = "extra_result_data"

        private const val CHANNEL_ID = "padgrid_capture_channel"
        private const val NOTIFICATION_ID = 4102
        private const val POLL_INTERVAL_MS = 500L
        private const val MAX_LONG_EDGE = 960f
        private const val SETTLE_DELTA_THRESHOLD = 0.022

        private val frameLock = Any()
        private var latestBitmap: Bitmap? = null

        fun captureLatestSnapshot(): FrameSnapshot? {
            val copy: Bitmap = synchronized(frameLock) {
                val src = latestBitmap ?: return null
                if (src.isRecycled) return null
                val cfg = src.config ?: Bitmap.Config.ARGB_8888
                src.copy(cfg, false) ?: return null
            }
            return try {
                val orientation = if (copy.height > copy.width) "portrait" else "landscape"
                val fp = SceneMatcher.extractFingerprint(copy, orientation) ?: return null
                val out = ByteArrayOutputStream()
                copy.compress(Bitmap.CompressFormat.JPEG, 82, out)
                val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
                FrameSnapshot(jpegBase64 = b64, orientation = orientation, fingerprint = fp)
            } finally {
                copy.recycle()
            }
        }
    }
}
