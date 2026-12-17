package com.padgrid.overlay

import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.SocketTimeoutException
import java.net.URL
import java.nio.charset.StandardCharsets
import javax.net.ssl.HttpsURLConnection

/**
 * Optional on-demand client that sends a JPEG screenshot to the user's hosted
 * PadGrid server (/api/scan-screen). Strictly enforces HTTPS and never stores
 * or transmits a Gemini API key from the Android device.
 */
object AiScannerClient {
    private const val CONNECT_TIMEOUT_MS = 15_000
    private const val READ_TIMEOUT_MS = 45_000
    private const val MAX_RESPONSE_BYTES = 2_000_000

    sealed class ScanResult {
        data class Success(val sceneTitle: String, val buttons: List<VirtualButton>) : ScanResult()
        data class Failure(val message: String) : ScanResult()
    }

    fun scanScreen(baseUrl: String, jpegBase64: String, orientation: String): ScanResult {
        val normalized = ProfileParser.normalizeHttpsServerUrl(baseUrl)
        if (normalized.isNullOrEmpty()) {
            return ScanResult.Failure("ลิงก์เซิร์ฟเวอร์ต้องขึ้นต้นด้วย https:// เท่านั้น")
        }

        val endpoint = "$normalized/api/scan-screen"
        var conn: HttpsURLConnection? = null
        return try {
            val opened = URL(endpoint).openConnection()
            if (opened !is HttpsURLConnection) {
                return ScanResult.Failure("รองรับการเชื่อมต่อแบบ HTTPS เท่านั้น")
            }
            conn = opened.apply {
                requestMethod = "POST"
                connectTimeout = CONNECT_TIMEOUT_MS
                readTimeout = READ_TIMEOUT_MS
                doOutput = true
                doInput = true
                useCaches = false
                instanceFollowRedirects = false
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("Accept", "application/json")
            }

            val payload = JSONObject().apply {
                put("imageBase64", jpegBase64)
                put("mimeType", "image/jpeg")
                put("precision", "fast")
                put("orientation", if (orientation == "portrait") "portrait" else "landscape")
            }
            val bodyBytes = payload.toString().toByteArray(StandardCharsets.UTF_8)
            conn.setFixedLengthStreamingMode(bodyBytes.size)
            conn.outputStream.use { it.write(bodyBytes) }

            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val responseText = if (stream != null) readBoundedUtf8(stream) else ""

            if (code in 300..399) {
                return ScanResult.Failure("เซิร์ฟเวอร์ส่งต่อลิงก์ กรุณาใช้ URL โดยตรงของเว็บ PadGrid")
            }
            if (code !in 200..299) {
                val serverErr = try {
                    JSONObject(responseText).optString("error", "").trim().take(120)
                } catch (_: Exception) {
                    ""
                }
                return ScanResult.Failure(
                    serverErr.ifEmpty { "สแกนไม่สำเร็จ (รหัส $code)" }
                )
            }

            val root = JSONObject(responseText)
            val title = if (root.isNull("sceneTitle")) "" else root.optString("sceneTitle", "").trim().take(48)
            val arr = root.optJSONArray("buttons")
            val buttons = mutableListOf<VirtualButton>()
            if (arr != null) {
                val limit = arr.length().coerceAtMost(60)
                for (i in 0 until limit) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val parsed = ProfileParser.parseButton(obj, i)
                    if (parsed != null) {
                        buttons.add(parsed)
                    }
                }
            }
            ScanResult.Success(sceneTitle = title, buttons = buttons)
        } catch (_: SocketTimeoutException) {
            ScanResult.Failure("เชื่อมต่อเซิร์ฟเวอร์หมดเวลา กรุณาลองใหม่")
        } catch (_: Exception) {
            ScanResult.Failure("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ PadGrid ได้")
        } finally {
            conn?.disconnect()
        }
    }

    private fun readBoundedUtf8(stream: InputStream): String {
        stream.use { input ->
            val out = ByteArrayOutputStream()
            val buf = ByteArray(8192)
            var total = 0
            while (true) {
                val read = input.read(buf)
                if (read <= 0) break
                total += read
                if (total > MAX_RESPONSE_BYTES) {
                    throw IllegalStateException("Response too large")
                }
                out.write(buf, 0, read)
            }
            return out.toString(StandardCharsets.UTF_8.name())
        }
    }
}
