package ai.loxus.vision

import android.util.Base64
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class LoxusApiClient(
    private val baseUrl: String,
    private val firebaseIdToken: String
) {
    private val http = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .build()

    private val jsonType = "application/json; charset=utf-8".toMediaType()

    fun sendControlAction(action: String) {
        val payload = JSONObject().apply {
            put("action", action)
            put("clientDevice", "android")
        }
        val req = Request.Builder()
            .url("${baseUrl.trimEnd('/')}/api/vision/session")
            .addHeader("Authorization", "Bearer $firebaseIdToken")
            .post(payload.toString().toRequestBody(jsonType))
            .build()
        http.newCall(req).execute().close()
    }

    fun analyzeFramePng(
        pngBytes: ByteArray,
        asset: String = "EUR/USD",
        timeframe: String = "1m"
    ): JSONObject? {
        val b64 = Base64.encodeToString(pngBytes, Base64.NO_WRAP)
        val cal = JSONObject().apply {
            put("platformSource", "stockity_screen")
            put("asset", asset)
            put("timeframe", timeframe)
            put("roiX", 0.04)
            put("roiY", 0.18)
            put("roiW", 0.90)
            put("roiH", 0.56)
            put("bullishHex", "#0FAF59")
            put("bearishHex", "#F6465D")
            put("colorTolerance", 58)
            put("strictMode", true)
        }
        val payload = JSONObject().apply {
            put("mode", "screen_png")
            put("imageBase64", b64)
            put("clientDevice", "android")
            put("calibration", cal)
        }
        val req = Request.Builder()
            .url("${baseUrl.trimEnd('/')}/api/vision/analyze-frame")
            .addHeader("Authorization", "Bearer $firebaseIdToken")
            .post(payload.toString().toRequestBody(jsonType))
            .build()

        http.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) return null
            val raw = resp.body?.string() ?: return null
            return JSONObject(raw)
        }
    }
}
