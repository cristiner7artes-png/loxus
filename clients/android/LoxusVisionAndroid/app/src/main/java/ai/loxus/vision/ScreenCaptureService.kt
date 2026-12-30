package ai.loxus.vision

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.IBinder
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.ByteArrayOutputStream

class ScreenCaptureService : Service() {

    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null
    private var loopJob: Job? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        createNotificationChannel()
        val notification = Notification.Builder(this, CHANNEL_ID)
            .setContentTitle("LOXUS VISION — Stockity")
            .setContentText("Monitoramento visual contínuo 24h ativo (somente análise)")
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .build()
        startForeground(101, notification)

        val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
            ?: Activity.RESULT_CANCELED
        val resultData = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent?.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent?.getParcelableExtra(EXTRA_RESULT_DATA)
        }
        val baseUrl = intent?.getStringExtra(EXTRA_BASE_URL) ?: return START_NOT_STICKY
        val token = intent?.getStringExtra(EXTRA_TOKEN) ?: return START_NOT_STICKY
        val asset = intent?.getStringExtra(EXTRA_ASSET)?.ifBlank { "EUR/USD" } ?: "EUR/USD"
        val timeframe = intent?.getStringExtra(EXTRA_TIMEFRAME)?.ifBlank { "1m" } ?: "1m"

        if (resultCode != Activity.RESULT_OK || resultData == null) {
            stopSelf()
            return START_NOT_STICKY
        }

        val mgr = getSystemService(MediaProjectionManager::class.java)
        mediaProjection = mgr.getMediaProjection(resultCode, resultData)

        val metrics = resources.displayMetrics
        val width = metrics.widthPixels.coerceAtMost(1080)
        val height = metrics.heightPixels.coerceAtMost(1920)
        imageReader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)

        virtualDisplay = mediaProjection?.createVirtualDisplay(
            "LoxusVisionStockityCapture",
            width,
            height,
            metrics.densityDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            imageReader?.surface,
            null,
            null
        )

        val api = LoxusApiClient(baseUrl, token)
        loopJob?.cancel()
        loopJob = CoroutineScope(Dispatchers.IO).launch {
            runCatching { api.sendControlAction("start") }
            while (isActive) {
                val image = imageReader?.acquireLatestImage()
                if (image != null) {
                    try {
                        val plane = image.planes[0]
                        val rowStride = plane.rowStride
                        val pixelStride = plane.pixelStride
                        val rowPadding = rowStride - pixelStride * width
                        val bmp = Bitmap.createBitmap(
                            width + rowPadding / pixelStride,
                            height,
                            Bitmap.Config.ARGB_8888
                        )
                        bmp.copyPixelsFromBuffer(plane.buffer)
                        val cropped = Bitmap.createBitmap(bmp, 0, 0, width, height)
                        val baos = ByteArrayOutputStream()
                        cropped.compress(Bitmap.CompressFormat.PNG, 90, baos)
                        cropped.recycle()
                        bmp.recycle()

                        val resp = runCatching {
                            api.analyzeFramePng(baos.toByteArray(), asset, timeframe)
                        }.getOrNull()

                        val snap = resp?.optJSONObject("signalSnapshot")
                        if (snap != null) {
                            val broadcast = Intent(ACTION_SIGNAL_UPDATE).apply {
                                putExtra(EXTRA_SIGNAL_JSON, snap.toString())
                                setPackage(packageName)
                            }
                            sendBroadcast(broadcast)
                        }
                    } finally {
                        image.close()
                    }
                }
                delay(2500L)
            }
        }

        return START_STICKY
    }

    override fun onDestroy() {
        loopJob?.cancel()
        virtualDisplay?.release()
        imageReader?.close()
        mediaProjection?.stop()
        super.onDestroy()
    }

    private fun createNotificationChannel() {
        val channel = NotificationChannel(
            CHANNEL_ID,
            "LOXUS VISION Stockity Captura",
            NotificationManager.IMPORTANCE_LOW
        )
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    companion object {
        const val CHANNEL_ID = "loxus_vision_capture"
        const val EXTRA_RESULT_CODE = "result_code"
        const val EXTRA_RESULT_DATA = "result_data"
        const val EXTRA_BASE_URL = "base_url"
        const val EXTRA_TOKEN = "token"
        const val EXTRA_ASSET = "asset"
        const val EXTRA_TIMEFRAME = "timeframe"
        const val ACTION_SIGNAL_UPDATE = "ai.loxus.vision.SIGNAL_UPDATE"
        const val EXTRA_SIGNAL_JSON = "signal_json"
    }
}
