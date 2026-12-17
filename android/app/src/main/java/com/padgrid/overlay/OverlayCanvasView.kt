package com.padgrid.overlay

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.os.SystemClock
import android.view.View
import kotlin.math.max
import kotlin.math.min

/**
 * Full-screen touch-through overlay rendering the Signal Amber L-bracket focus reticle,
 * unfocused button outlines, controller glyph keycaps, cursor reticle, tap ripples,
 * AI scan sweep, and short status banners.
 */
class OverlayCanvasView(context: Context) : View(context) {

    private data class Ripple(val nx: Float, val ny: Float, val startMs: Long)

    private val dp = resources.displayMetrics.density
    private val sp = resources.displayMetrics.scaledDensity

    private val ripples = mutableListOf<Ripple>()
    private val tempRect = RectF()
    private val badgeRect = RectF()

    private var lastFocusedId: String? = null
    private val animFrom = RectF()
    private val animTo = RectF()
    private val animCurrent = RectF()
    private var animStartMs = 0L
    private var hasAnimRect = false

    private var lastBannerSeq = 0L
    private var bannerShownMs = 0L

    private val frameFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = Color.argb(24, 11, 14, 20)
    }

    private val frameStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1f * dp
        color = Color.argb(102, 241, 244, 249)
    }

    private val focusFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = Color.argb(30, 245, 165, 36)
    }

    private val reticleHaloPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 5.5f * dp
        strokeCap = Paint.Cap.SQUARE
        color = Color.argb(150, 0, 0, 0)
    }

    private val reticlePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 3f * dp
        strokeCap = Paint.Cap.SQUARE
        color = Color.parseColor("#F5A524")
    }

    private val reticleThinPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1f * dp
        color = Color.argb(140, 245, 165, 36)
    }

    private val badgeBgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }

    private val badgeBorderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1f * dp
        color = Color.argb(160, 255, 255, 255)
    }

    private val badgeTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = 10.5f * sp
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        textAlign = Paint.Align.CENTER
    }

    private val promptBgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = Color.argb(232, 11, 14, 20)
    }

    private val promptBorderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1f * dp
        color = Color.argb(190, 245, 165, 36)
    }

    private val promptTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = 11.5f * sp
        color = Color.parseColor("#F1F4F9")
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        textAlign = Paint.Align.LEFT
    }

    private val ripplePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 2.5f * dp
        color = Color.parseColor("#22C55E")
    }

    private val rippleDotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = Color.parseColor("#4ADE80")
    }

    private val scanLinePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = Color.argb(210, 245, 165, 36)
    }

    private val scanGlowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = Color.argb(38, 245, 165, 36)
    }

    private val bannerBgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }

    private val bannerBorderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1f * dp
    }

    private val bannerTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = 12f * sp
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        textAlign = Paint.Align.CENTER
        color = Color.parseColor("#F1F4F9")
    }

    fun syncFromState() {
        val now = SystemClock.uptimeMillis()
        val seq = PadGridState.bannerSeq
        if (seq != lastBannerSeq) {
            lastBannerSeq = seq
            bannerShownMs = now
        }

        val focused = PadGridState.focusedButton()
        if (focused == null) {
            lastFocusedId = null
            hasAnimRect = false
        } else if (focused.id != lastFocusedId || !hasAnimRect) {
            val targetL = focused.box.xmin.toFloat()
            val targetT = focused.box.ymin.toFloat()
            val targetR = focused.box.xmax.toFloat()
            val targetB = focused.box.ymax.toFloat()
            if (hasAnimRect) {
                computeInterpolatedRect(now, animFrom)
                animTo.set(targetL, targetT, targetR, targetB)
                animStartMs = now
            } else {
                animFrom.set(targetL, targetT, targetR, targetB)
                animTo.set(targetL, targetT, targetR, targetB)
                animCurrent.set(targetL, targetT, targetR, targetB)
                animStartMs = now - ANIM_DURATION_MS
                hasAnimRect = true
            }
            lastFocusedId = focused.id
        }
        postInvalidateOnAnimation()
    }

    fun triggerRipple(nx: Float, ny: Float) {
        ripples.add(Ripple(nx.coerceIn(0f, 1000f), ny.coerceIn(0f, 1000f), SystemClock.uptimeMillis()))
        postInvalidateOnAnimation()
    }

    private fun computeInterpolatedRect(now: Long, out: RectF): Boolean {
        val elapsed = now - animStartMs
        if (elapsed >= ANIM_DURATION_MS) {
            out.set(animTo)
            return false
        }
        val t = (elapsed.toFloat() / ANIM_DURATION_MS.toFloat()).coerceIn(0f, 1f)
        // Ease-out cubic for crisp handheld reticle snap
        val inv = 1f - t
        val eased = 1f - inv * inv * inv
        out.set(
            animFrom.left + (animTo.left - animFrom.left) * eased,
            animFrom.top + (animTo.top - animFrom.top) * eased,
            animFrom.right + (animTo.right - animFrom.right) * eased,
            animFrom.bottom + (animTo.bottom - animFrom.bottom) * eased,
        )
        return true
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        val now = SystemClock.uptimeMillis()
        var needsNextFrame = false

        val isActive = PadGridState.overlayActive
        val prefs = PadGridState.prefs
        val scene = PadGridState.activeScene()

        if (isActive && scene != null) {
            if (PadGridState.overlayMode == OverlayMode.NAVIGATE) {
                val focused = PadGridState.focusedButton()
                for (btn in scene.buttons) {
                    val isFocused = focused?.id == btn.id
                    toScreenRect(btn.box, w, h, tempRect)
                    if (!isFocused && prefs.showAllFrames) {
                        canvas.drawRoundRect(tempRect, 4f * dp, 4f * dp, frameFillPaint)
                        canvas.drawRoundRect(tempRect, 4f * dp, 4f * dp, frameStrokePaint)
                    }
                    if (!isFocused && btn.shortcut != "NONE") {
                        val glyph = SpatialNav.formatGlyph(btn.shortcut, prefs.glyphStyle)
                        drawKeycap(canvas, tempRect.right - 2f * dp, tempRect.top - 2f * dp, glyph, btn.shortcut, w, h)
                    }
                }

                if (focused != null && hasAnimRect) {
                    if (computeInterpolatedRect(now, animCurrent)) {
                        needsNextFrame = true
                    }
                    val pad = 3f * dp
                    val left = (animCurrent.left / 1000f) * w - pad
                    val top = (animCurrent.top / 1000f) * h - pad
                    val right = (animCurrent.right / 1000f) * w + pad
                    val bottom = (animCurrent.bottom / 1000f) * h + pad

                    tempRect.set(left, top, right, bottom)
                    canvas.drawRect(tempRect, focusFillPaint)
                    canvas.drawRect(tempRect, reticleThinPaint)
                    drawCornerBrackets(canvas, left, top, right, bottom)

                    val glyphKey = if (focused.shortcut != "NONE") focused.shortcut else "A"
                    val glyph = SpatialNav.formatGlyph(glyphKey, prefs.glyphStyle)
                    drawFocusPrompt(canvas, left, top, bottom, glyph, glyphKey, focused.label, w, h)
                }
            } else {
                drawCursorReticle(canvas, w, h, prefs.glyphStyle)
            }
        }

        if (PadGridState.isScanning) {
            drawScanSweep(canvas, w, h, now)
            needsNextFrame = true
        }

        if (ripples.isNotEmpty()) {
            val iter = ripples.iterator()
            while (iter.hasNext()) {
                val r = iter.next()
                val age = now - r.startMs
                if (age >= RIPPLE_DURATION_MS) {
                    iter.remove()
                    continue
                }
                val t = (age.toFloat() / RIPPLE_DURATION_MS.toFloat()).coerceIn(0f, 1f)
                val cx = (r.nx / 1000f) * w
                val cy = (r.ny / 1000f) * h
                val radius = (8f + t * 28f) * dp
                val alpha = ((1f - t) * 235f).toInt().coerceIn(0, 255)
                ripplePaint.alpha = alpha
                rippleDotPaint.alpha = alpha
                canvas.drawCircle(cx, cy, radius, ripplePaint)
                canvas.drawCircle(cx, cy, 4f * dp * (1f - t * 0.5f), rippleDotPaint)
                needsNextFrame = true
            }
        }

        val banner = PadGridState.bannerText
        if (banner != null) {
            val age = now - bannerShownMs
            if (age < BANNER_DURATION_MS) {
                val fade = if (age > BANNER_DURATION_MS - 300L) {
                    ((BANNER_DURATION_MS - age) / 300f).coerceIn(0f, 1f)
                } else {
                    1f
                }
                drawBanner(canvas, w, banner, PadGridState.bannerIsError, fade)
                needsNextFrame = true
            }
        }

        if (needsNextFrame) {
            postInvalidateOnAnimation()
        }
    }

    private fun toScreenRect(box: Box2D, w: Float, h: Float, out: RectF) {
        out.set(
            (box.xmin / 1000f) * w,
            (box.ymin / 1000f) * h,
            (box.xmax / 1000f) * w,
            (box.ymax / 1000f) * h,
        )
    }

    private fun drawCornerBrackets(canvas: Canvas, l: Float, t: Float, r: Float, b: Float) {
        val len = min(18f * dp, max(7f * dp, min(r - l, b - t) * 0.34f))
        val paints = arrayOf(reticleHaloPaint, reticlePaint)
        for (p in paints) {
            // Top-left
            canvas.drawLine(l, t + len, l, t, p)
            canvas.drawLine(l, t, l + len, t, p)
            // Top-right
            canvas.drawLine(r - len, t, r, t, p)
            canvas.drawLine(r, t, r, t + len, p)
            // Bottom-left
            canvas.drawLine(l, b - len, l, b, p)
            canvas.drawLine(l, b, l + len, b, p)
            // Bottom-right
            canvas.drawLine(r - len, b, r, b, p)
            canvas.drawLine(r, b, r, b - len, p)
        }
    }

    private fun drawKeycap(
        canvas: Canvas,
        anchorX: Float,
        anchorY: Float,
        glyph: String,
        key: String,
        screenW: Float,
        screenH: Float,
    ) {
        if (glyph.isEmpty()) return
        val textW = badgeTextPaint.measureText(glyph)
        val capH = 19f * dp
        val capW = max(capH, textW + 10f * dp)
        val cx = anchorX.coerceIn(capW / 2f + 4f * dp, screenW - capW / 2f - 4f * dp)
        val cy = anchorY.coerceIn(capH / 2f + 4f * dp, screenH - capH / 2f - 4f * dp)
        badgeRect.set(cx - capW / 2f, cy - capH / 2f, cx + capW / 2f, cy + capH / 2f)
        badgeBgPaint.color = SpatialNav.faceButtonBgColor(key)
        badgeTextPaint.color = SpatialNav.faceButtonTextColor(key)
        canvas.drawRoundRect(badgeRect, 5f * dp, 5f * dp, badgeBgPaint)
        canvas.drawRoundRect(badgeRect, 5f * dp, 5f * dp, badgeBorderPaint)
        val baseline = cy - (badgeTextPaint.descent() + badgeTextPaint.ascent()) / 2f
        canvas.drawText(glyph, cx, baseline, badgeTextPaint)
    }

    private fun drawFocusPrompt(
        canvas: Canvas,
        boxLeft: Float,
        boxTop: Float,
        boxBottom: Float,
        glyph: String,
        key: String,
        label: String,
        screenW: Float,
        screenH: Float,
    ) {
        val displayLabel = if (label.length > 20) "${label.take(19)}…" else label
        val capH = 18f * dp
        val capW = max(capH, badgeTextPaint.measureText(glyph) + 8f * dp)
        val labelW = promptTextPaint.measureText(displayLabel)
        val padH = 7f * dp
        val gap = 6f * dp
        val barH = 26f * dp
        val barW = padH * 2f + capW + gap + labelW

        val margin = 8f * dp
        val x = boxLeft.coerceIn(margin, max(margin, screenW - barW - margin))
        val y = if (boxTop - barH - 6f * dp >= margin) {
            boxTop - barH - 6f * dp
        } else {
            min(screenH - barH - margin, boxBottom + 6f * dp)
        }

        badgeRect.set(x, y, x + barW, y + barH)
        canvas.drawRoundRect(badgeRect, 6f * dp, 6f * dp, promptBgPaint)
        canvas.drawRoundRect(badgeRect, 6f * dp, 6f * dp, promptBorderPaint)

        val capLeft = x + padH
        val capTop = y + (barH - capH) / 2f
        badgeRect.set(capLeft, capTop, capLeft + capW, capTop + capH)
        badgeBgPaint.color = SpatialNav.faceButtonBgColor(key)
        badgeTextPaint.color = SpatialNav.faceButtonTextColor(key)
        canvas.drawRoundRect(badgeRect, 4f * dp, 4f * dp, badgeBgPaint)
        val capBaseline = capTop + capH / 2f - (badgeTextPaint.descent() + badgeTextPaint.ascent()) / 2f
        canvas.drawText(glyph, capLeft + capW / 2f, capBaseline, badgeTextPaint)

        val textBaseline = y + barH / 2f - (promptTextPaint.descent() + promptTextPaint.ascent()) / 2f
        canvas.drawText(displayLabel, capLeft + capW + gap, textBaseline, promptTextPaint)
    }

    private fun drawCursorReticle(canvas: Canvas, w: Float, h: Float, style: GlyphStyle) {
        val cx = (PadGridState.cursorX / 1000f) * w
        val cy = (PadGridState.cursorY / 1000f) * h
        val r = 16f * dp
        canvas.drawCircle(cx, cy, r, reticleHaloPaint)
        canvas.drawCircle(cx, cy, r, reticlePaint)
        canvas.drawLine(cx - r - 6f * dp, cy, cx - r + 4f * dp, cy, reticlePaint)
        canvas.drawLine(cx + r - 4f * dp, cy, cx + r + 6f * dp, cy, reticlePaint)
        canvas.drawLine(cx, cy - r - 6f * dp, cx, cy - r + 4f * dp, reticlePaint)
        canvas.drawLine(cx, cy + r - 4f * dp, cx, cy + r + 6f * dp, reticlePaint)
        canvas.drawCircle(cx, cy, 3f * dp, reticlePaint)
        val glyph = SpatialNav.formatGlyph("A", style)
        drawKeycap(canvas, cx + r + 10f * dp, cy - r - 4f * dp, glyph, "A", w, h)
    }

    private fun drawScanSweep(canvas: Canvas, w: Float, h: Float, now: Long) {
        val progress = ((now % SCAN_CYCLE_MS).toFloat() / SCAN_CYCLE_MS.toFloat())
        val y = progress * h
        canvas.drawRect(0f, max(0f, y - 34f * dp), w, y, scanGlowPaint)
        canvas.drawRect(0f, y - 1.5f * dp, w, y + 1.5f * dp, scanLinePaint)
    }

    private fun drawBanner(canvas: Canvas, w: Float, text: String, isError: Boolean, fade: Float) {
        val alpha = (fade * 240f).toInt().coerceIn(0, 255)
        val textW = bannerTextPaint.measureText(text)
        val padH = 14f * dp
        val barW = min(w - 24f * dp, textW + padH * 2f)
        val barH = 34f * dp
        val x = (w - barW) / 2f
        val y = 20f * dp

        bannerBgPaint.color = if (isError) Color.argb(alpha, 54, 18, 22) else Color.argb(alpha, 18, 22, 31)
        bannerBorderPaint.color = if (isError) Color.argb(alpha, 220, 38, 38) else Color.argb(alpha, 245, 165, 36)
        bannerTextPaint.alpha = (fade * 255f).toInt().coerceIn(0, 255)

        badgeRect.set(x, y, x + barW, y + barH)
        canvas.drawRoundRect(badgeRect, 8f * dp, 8f * dp, bannerBgPaint)
        canvas.drawRoundRect(badgeRect, 8f * dp, 8f * dp, bannerBorderPaint)
        val baseline = y + barH / 2f - (bannerTextPaint.descent() + bannerTextPaint.ascent()) / 2f
        canvas.drawText(text, w / 2f, baseline, bannerTextPaint)
    }

    companion object {
        private const val ANIM_DURATION_MS = 130L
        private const val RIPPLE_DURATION_MS = 320L
        private const val SCAN_CYCLE_MS = 1400L
        private const val BANNER_DURATION_MS = 2300L
    }
}
