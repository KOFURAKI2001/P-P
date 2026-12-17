package com.padgrid.overlay

import android.graphics.Color
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * Spatial focus resolver matching the PadGrid web navigation algorithm.
 * Respects explicit navOverrides first, then selects the best candidate
 * along the pressed cardinal direction.
 */
object SpatialNav {

    private fun spanOverlap(aMin: Int, aMax: Int, bMin: Int, bMax: Int): Int {
        return max(0, min(aMax, bMax) - max(aMin, bMin))
    }

    private fun spanGap(aMin: Int, aMax: Int, bMin: Int, bMax: Int): Int {
        if (aMax < bMin) return bMin - aMax
        if (bMax < aMin) return aMin - bMax
        return 0
    }

    fun pickDefaultButton(buttons: List<VirtualButton>, preferredId: String? = null): VirtualButton? {
        if (buttons.isEmpty()) return null
        if (preferredId != null) {
            buttons.firstOrNull { it.id == preferredId }?.let { return it }
        }
        buttons.firstOrNull { it.category == "action" }?.let { return it }
        return buttons.minByOrNull { it.box.ymin + it.box.xmin }
    }

    fun findNextButton(
        buttons: List<VirtualButton>,
        currentId: String?,
        direction: Direction,
        wrapAround: Boolean,
    ): VirtualButton? {
        if (buttons.isEmpty()) return null
        val current = buttons.firstOrNull { it.id == currentId } ?: return pickDefaultButton(buttons)
        if (buttons.size == 1) return current

        val overrideId = current.navOverrides[direction]
        if (overrideId != null) {
            buttons.firstOrNull { it.id == overrideId }?.let { return it }
        }

        val curX = current.box.centerX.toDouble()
        val curY = current.box.centerY.toDouble()
        val isHorizontal = direction == Direction.LEFT || direction == Direction.RIGHT
        val sign = if (direction == Direction.RIGHT || direction == Direction.DOWN) 1.0 else -1.0

        var best: VirtualButton? = null
        var bestScore = Double.POSITIVE_INFINITY

        for (cand in buttons) {
            if (cand.id == current.id) continue
            val candX = cand.box.centerX.toDouble()
            val candY = cand.box.centerY.toDouble()

            val deltaPrimary = if (isHorizontal) {
                (candX - curX) * sign
            } else {
                (candY - curY) * sign
            }
            if (deltaPrimary <= 4.0) continue

            val edgeGap = if (isHorizontal) {
                if (sign > 0) max(0, cand.box.xmin - current.box.xmax)
                else max(0, current.box.xmin - cand.box.xmax)
            } else {
                if (sign > 0) max(0, cand.box.ymin - current.box.ymax)
                else max(0, current.box.ymin - cand.box.ymax)
            }.toDouble()

            val crossOverlap = if (isHorizontal) {
                spanOverlap(current.box.ymin, current.box.ymax, cand.box.ymin, cand.box.ymax)
            } else {
                spanOverlap(current.box.xmin, current.box.xmax, cand.box.xmin, cand.box.xmax)
            }

            val crossGap = if (isHorizontal) {
                spanGap(current.box.ymin, current.box.ymax, cand.box.ymin, cand.box.ymax)
            } else {
                spanGap(current.box.xmin, current.box.xmax, cand.box.xmin, cand.box.xmax)
            }.toDouble()

            val deltaCross = if (isHorizontal) abs(candY - curY) else abs(candX - curX)

            val primaryMetric = edgeGap * 0.65 + deltaPrimary * 0.35
            val crossMetric = if (crossOverlap > 4) {
                deltaCross * 0.35
            } else {
                crossGap * 2.6 + deltaCross * 0.45
            }
            val conePenalty = if (crossOverlap <= 0 && deltaCross > deltaPrimary * 1.45) 360.0 else 0.0

            val score = primaryMetric + crossMetric + conePenalty
            if (score < bestScore) {
                bestScore = score
                best = cand
            }
        }

        if (best != null) return best

        if (wrapAround) {
            var wrapBest: VirtualButton? = null
            var wrapScore = Double.POSITIVE_INFINITY
            for (cand in buttons) {
                if (cand.id == current.id) continue
                val candX = cand.box.centerX.toDouble()
                val candY = cand.box.centerY.toDouble()
                val posPrimary = if (isHorizontal) candX * sign else candY * sign
                val deltaCross = if (isHorizontal) abs(candY - curY) else abs(candX - curX)
                val score = posPrimary + deltaCross * 1.8
                if (score < wrapScore) {
                    wrapScore = score
                    wrapBest = cand
                }
            }
            return wrapBest
        }

        return null
    }

    fun formatGlyph(key: String, style: GlyphStyle): String {
        if (key == "NONE") return ""
        if (style == GlyphStyle.PLAYSTATION) {
            return when (key) {
                "A" -> "✕"
                "B" -> "○"
                "X" -> "□"
                "Y" -> "△"
                "LB" -> "L1"
                "RB" -> "R1"
                "LT" -> "L2"
                "RT" -> "R2"
                "START" -> "OPT"
                "SELECT" -> "SHR"
                else -> key
            }
        }
        if (style == GlyphStyle.NINTENDO) {
            return when (key) {
                "A" -> "B"
                "B" -> "A"
                "X" -> "Y"
                "Y" -> "X"
                "LB" -> "L"
                "RB" -> "R"
                "LT" -> "ZL"
                "RT" -> "ZR"
                "START" -> "+"
                "SELECT" -> "−"
                else -> key
            }
        }
        return when (key) {
            "START" -> "≡"
            "SELECT" -> "⧉"
            else -> key
        }
    }

    fun faceButtonBgColor(key: String): Int = when (key) {
        "A" -> Color.parseColor("#16A34A")
        "B" -> Color.parseColor("#DC2626")
        "X" -> Color.parseColor("#0284C7")
        "Y" -> Color.parseColor("#D97706")
        else -> Color.parseColor("#1F2633")
    }

    fun faceButtonTextColor(key: String): Int = when (key) {
        "Y" -> Color.parseColor("#0B0E14")
        else -> Color.parseColor("#F1F4F9")
    }
}
