package com.padgrid.overlay

import android.graphics.Bitmap
import android.util.Base64
import android.util.LruCache
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * Offline UI-anchor-weighted visual fingerprinting matching src/utils/sceneMatch.ts.
 * Downscales frames to 20x12 (landscape) or 12x20 (portrait) and compares luminance
 * correlation (ZNCC), edge cosine similarity, RGB color, and direct luminance.
 */
object SceneMatcher {
    private const val GRID_LONG = 20
    private const val GRID_SHORT = 12

    private data class DecodedFingerprint(
        val luma: ByteArray,
        val edge: ByteArray,
        val r: ByteArray,
        val g: ByteArray,
        val b: ByteArray,
    )

    private val cacheLock = Any()
    private val decodeCache = LruCache<SceneFingerprint, DecodedFingerprint>(64)

    private fun decodeFingerprint(fp: SceneFingerprint): DecodedFingerprint? {
        synchronized(cacheLock) {
            decodeCache.get(fp)?.let { return it }
        }
        val expected = fp.w * fp.h
        return try {
            val luma = Base64.decode(fp.luma, Base64.DEFAULT)
            val edge = Base64.decode(fp.edge, Base64.DEFAULT)
            val r = Base64.decode(fp.r, Base64.DEFAULT)
            val g = Base64.decode(fp.g, Base64.DEFAULT)
            val b = Base64.decode(fp.b, Base64.DEFAULT)
            if (luma.size != expected || edge.size != expected || r.size != expected ||
                g.size != expected || b.size != expected
            ) {
                return null
            }
            val decoded = DecodedFingerprint(luma, edge, r, g, b)
            synchronized(cacheLock) {
                decodeCache.put(fp, decoded)
            }
            decoded
        } catch (_: IllegalArgumentException) {
            null
        }
    }

    fun extractFingerprint(bitmap: Bitmap, orientationOverride: String? = null): SceneFingerprint? {
        if (bitmap.width <= 0 || bitmap.height <= 0 || bitmap.isRecycled) return null
        val orientation = orientationOverride
            ?: if (bitmap.height > bitmap.width) "portrait" else "landscape"
        val w = if (orientation == "portrait") GRID_SHORT else GRID_LONG
        val h = if (orientation == "portrait") GRID_LONG else GRID_SHORT

        val scaled = Bitmap.createScaledBitmap(bitmap, w, h, true)
        val n = w * h
        val pixels = IntArray(n)
        try {
            scaled.getPixels(pixels, 0, w, 0, 0, w, h)
        } finally {
            if (scaled !== bitmap) {
                scaled.recycle()
            }
        }

        val luma = ByteArray(n)
        val edge = ByteArray(n)
        val r = ByteArray(n)
        val g = ByteArray(n)
        val b = ByteArray(n)

        for (i in 0 until n) {
            val px = pixels[i]
            val rv = (px ushr 16) and 0xFF
            val gv = (px ushr 8) and 0xFF
            val bv = px and 0xFF
            r[i] = rv.toByte()
            g[i] = gv.toByte()
            b[i] = bv.toByte()
            val lv = (0.299 * rv + 0.587 * gv + 0.114 * bv).roundToInt().coerceIn(0, 255)
            luma[i] = lv.toByte()
        }

        for (y in 0 until h) {
            for (x in 0 until w) {
                val idx = y * w + x
                val center = luma[idx].toInt() and 0xFF
                val left = if (x > 0) luma[idx - 1].toInt() and 0xFF else center
                val right = if (x < w - 1) luma[idx + 1].toInt() and 0xFF else center
                val up = if (y > 0) luma[idx - w].toInt() and 0xFF else center
                val down = if (y < h - 1) luma[idx + w].toInt() and 0xFF else center
                val mag = ((abs(right - left) + abs(down - up)) * 0.75).roundToInt().coerceIn(0, 255)
                edge[idx] = mag.toByte()
            }
        }

        val fp = SceneFingerprint(
            w = w,
            h = h,
            orientation = orientation,
            luma = Base64.encodeToString(luma, Base64.NO_WRAP),
            edge = Base64.encodeToString(edge, Base64.NO_WRAP),
            r = Base64.encodeToString(r, Base64.NO_WRAP),
            g = Base64.encodeToString(g, Base64.NO_WRAP),
            b = Base64.encodeToString(b, Base64.NO_WRAP),
        )
        synchronized(cacheLock) {
            decodeCache.put(fp, DecodedFingerprint(luma, edge, r, g, b))
        }
        return fp
    }

    fun computeFrameDelta(a: SceneFingerprint, b: SceneFingerprint): Double {
        if (a.w != b.w || a.h != b.h) return 1.0
        val da = decodeFingerprint(a) ?: return 1.0
        val db = decodeFingerprint(b) ?: return 1.0
        val n = da.luma.size
        if (n == 0) return 1.0
        var sum = 0.0
        for (i in 0 until n) {
            val dl = abs((da.luma[i].toInt() and 0xFF) - (db.luma[i].toInt() and 0xFF))
            val de = abs((da.edge[i].toInt() and 0xFF) - (db.edge[i].toInt() and 0xFF))
            sum += dl * 0.55 + de * 0.45
        }
        return sum / (n * 255.0)
    }

    private fun buildAnchorWeights(w: Int, h: Int, buttons: List<VirtualButton>?): DoubleArray {
        val weights = DoubleArray(w * h)
        for (y in 0 until h) {
            val ny = ((y + 0.5) / h) * 1000.0
            val isEdgeY = ny < 170.0 || ny > 830.0
            for (x in 0 until w) {
                val nx = ((x + 0.5) / w) * 1000.0
                val isEdgeX = nx < 180.0 || nx > 820.0
                var weight = if (isEdgeY || isEdgeX) 1.55 else 0.75
                if (buttons != null && buttons.isNotEmpty()) {
                    for (btn in buttons) {
                        val box = btn.box
                        if (nx >= box.xmin && nx <= box.xmax && ny >= box.ymin && ny <= box.ymax) {
                            weight = 2.8
                            break
                        }
                    }
                }
                weights[y * w + x] = weight
            }
        }
        return weights
    }

    fun compareFingerprints(
        probe: SceneFingerprint,
        target: SceneFingerprint,
        targetButtons: List<VirtualButton>? = null,
    ): Double {
        if (probe.w != target.w || probe.h != target.h) return 0.0
        val dp = decodeFingerprint(probe) ?: return 0.0
        val dt = decodeFingerprint(target) ?: return 0.0
        val n = dp.luma.size
        if (n == 0) return 0.0

        val weights = buildAnchorWeights(target.w, target.h, targetButtons)

        var wSum = 0.0
        var meanP = 0.0
        var meanT = 0.0
        var edgeDot = 0.0
        var edgeNormP = 0.0
        var edgeNormT = 0.0
        var colorErr = 0.0
        var lumaErr = 0.0

        for (i in 0 until n) {
            val wt = weights[i]
            val lp = (dp.luma[i].toInt() and 0xFF).toDouble()
            val lt = (dt.luma[i].toInt() and 0xFF).toDouble()
            wSum += wt
            meanP += wt * lp
            meanT += wt * lt

            val ep = (dp.edge[i].toInt() and 0xFF).toDouble()
            val et = (dt.edge[i].toInt() and 0xFF).toDouble()
            edgeDot += wt * ep * et
            edgeNormP += wt * ep * ep
            edgeNormT += wt * et * et

            val dr = abs((dp.r[i].toInt() and 0xFF) - (dt.r[i].toInt() and 0xFF))
            val dg = abs((dp.g[i].toInt() and 0xFF) - (dt.g[i].toInt() and 0xFF))
            val db = abs((dp.b[i].toInt() and 0xFF) - (dt.b[i].toInt() and 0xFF))
            colorErr += wt * ((dr + dg + db) / (3.0 * 255.0))
            lumaErr += wt * (abs(lp - lt) / 255.0)
        }

        if (wSum <= 0.0) return 0.0
        meanP /= wSum
        meanT /= wSum

        var cov = 0.0
        var varP = 0.0
        var varT = 0.0
        for (i in 0 until n) {
            val wt = weights[i]
            val a = (dp.luma[i].toInt() and 0xFF).toDouble() - meanP
            val b = (dt.luma[i].toInt() and 0xFF).toDouble() - meanT
            cov += wt * a * b
            varP += wt * a * a
            varT += wt * b * b
        }

        val lumaDirect = max(0.0, 1.0 - lumaErr / wSum)
        val zncc = if (varP > 25.0 && varT > 25.0) {
            max(0.0, min(1.0, (cov / sqrt(varP * varT) + 1.0) / 2.0))
        } else {
            lumaDirect
        }

        val edgeSim = if (edgeNormP > 20.0 && edgeNormT > 20.0) {
            max(0.0, min(1.0, edgeDot / sqrt(edgeNormP * edgeNormT)))
        } else {
            lumaDirect
        }

        val colorSim = max(0.0, 1.0 - colorErr / wSum)
        val combined = 0.34 * zncc + 0.30 * edgeSim + 0.20 * colorSim + 0.16 * lumaDirect
        return max(0.0, min(1.0, combined))
    }

    fun findBestSceneMatch(
        probe: SceneFingerprint,
        scenes: List<GameScene>,
        threshold: Double,
    ): MatchCandidate? {
        var best: MatchCandidate? = null
        for (scene in scenes) {
            val fp = scene.fingerprint ?: continue
            val score = compareFingerprints(probe, fp, scene.buttons)
            if (best == null || score > best.score) {
                best = MatchCandidate(
                    sceneId = scene.id,
                    sceneName = scene.name,
                    score = score,
                    matched = score >= threshold,
                )
            }
        }
        return best
    }
}
