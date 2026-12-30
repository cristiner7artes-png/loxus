package ai.loxus.vision

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private lateinit var txtSignal: TextView
    private lateinit var txtDetails: TextView
    private lateinit var edtUrl: EditText
    private lateinit var edtToken: EditText
    private lateinit var edtAsset: EditText
    private lateinit var edtTimeframe: EditText

    private val projectionLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            if (result.resultCode == Activity.RESULT_OK && result.data != null) {
                val svc = Intent(this, ScreenCaptureService::class.java).apply {
                    putExtra(ScreenCaptureService.EXTRA_RESULT_CODE, result.resultCode)
                    putExtra(ScreenCaptureService.EXTRA_RESULT_DATA, result.data)
                    putExtra(ScreenCaptureService.EXTRA_BASE_URL, edtUrl.text.toString())
                    putExtra(ScreenCaptureService.EXTRA_TOKEN, edtToken.text.toString())
                    putExtra(ScreenCaptureService.EXTRA_ASSET, edtAsset.text.toString().ifBlank { "EUR/USD" })
                    putExtra(ScreenCaptureService.EXTRA_TIMEFRAME, edtTimeframe.text.toString().ifBlank { "1m" })
                }
                startForegroundService(svc)
            }
        }

    private val signalReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val raw = intent?.getStringExtra(ScreenCaptureService.EXTRA_SIGNAL_JSON) ?: return
            val obj = JSONObject(raw)
            val sig = obj.optString("signal", "NO_ENTRY")
            val conf = obj.optString("confirmationLevel", "fraca")
            val exp = obj.optInt("suggestedExpirationMinutes", 1)
            val explanation = obj.optString("explanation", "")
            txtSignal.text = when (sig) {
                "CALL" -> "CALL — COMPRA ($conf)"
                "PUT" -> "PUT — VENDA ($conf)"
                else -> "SEM ENTRADA ($conf)"
            }
            txtDetails.text = "Exp: ${exp}m · $explanation"
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 48, 48, 48)
        }

        edtUrl = EditText(this).apply {
            setText("https://ais-dev-e32xwjnlm3llt345y75cql-641960716907.us-east1.run.app")
            hint = "URL LOXUS AI"
        }
        edtToken = EditText(this).apply {
            hint = "Firebase ID Token"
        }
        edtAsset = EditText(this).apply {
            setText("EUR/USD")
            hint = "Ativo Stockity (ex: EUR/USD)"
        }
        edtTimeframe = EditText(this).apply {
            setText("1m")
            hint = "Timeframe (1m, 5m, 15m)"
        }
        txtSignal = TextView(this).apply {
            text = "LOXUS VISION — Stockity"
            textSize = 20f
        }
        txtDetails = TextView(this).apply {
            text = "Autorize a captura de tela via MediaProjection para analisar os gráficos da Stockity continuamente (somente leitura)."
            textSize = 14f
        }
        val btnStart = Button(this).apply {
            text = "INICIAR LEITURA STOCKITY (24h)"
            setOnClickListener {
                val mgr = getSystemService(MediaProjectionManager::class.java)
                projectionLauncher.launch(mgr.createScreenCaptureIntent())
            }
        }
        val btnStop = Button(this).apply {
            text = "ENCERRAR LEITURA"
            setOnClickListener {
                stopService(Intent(this@MainActivity, ScreenCaptureService::class.java))
                txtSignal.text = "Leitura encerrada"
            }
        }

        layout.addView(edtUrl)
        layout.addView(edtToken)
        layout.addView(edtAsset)
        layout.addView(edtTimeframe)
        layout.addView(txtSignal)
        layout.addView(txtDetails)
        layout.addView(btnStart)
        layout.addView(btnStop)
        setContentView(layout)
    }

    override fun onStart() {
        super.onStart()
        val filter = IntentFilter(ScreenCaptureService.ACTION_SIGNAL_UPDATE)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(signalReceiver, filter, RECEIVER_NOT_EXPORTED)
        } else {
            registerReceiver(signalReceiver, filter)
        }
    }

    override fun onStop() {
        unregisterReceiver(signalReceiver)
        super.onStop()
    }
}
