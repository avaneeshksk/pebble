package com.pebble.loans.sms

import android.content.Context
import com.google.firebase.auth.FirebaseAuth
import kotlinx.coroutines.tasks.await
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Triggers instant Web Push alerts on Pebble Lite via the user's Cloudflare Worker.
 * Authenticated strictly with the signed-in user's Firebase ID token (zero secrets in APK).
 */
object PushNotifier {
    private const val PREFS_NAME = "pebble_push_prefs"
    private const val KEY_WORKER_URL = "worker_url"

    fun setWorkerUrl(context: Context, url: String) {
        val clean = url.trim().trimEnd('/')
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_WORKER_URL, clean)
            .apply()
    }

    fun getWorkerUrl(context: Context): String {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_WORKER_URL, "")
            .orEmpty()
            .trim()
            .trimEnd('/')
    }

    suspend fun notifyPaymentLogged(
        context: Context,
        borrowerName: String,
        amount: Double,
        date: String,
        sourceTag: String,
        splitCount: Int = 1,
    ) {
        val workerUrl = getWorkerUrl(context)
        if (workerUrl.isEmpty() || !workerUrl.startsWith("https://")) return

        val user = FirebaseAuth.getInstance().currentUser ?: return
        try {
            val idToken = user.getIdToken(false).await().token ?: return
            val payload = JSONObject().apply {
                put("borrowerName", borrowerName)
                put("amount", amount)
                put("date", date)
                put("source", sourceTag)
                put("splitCount", splitCount)
            }
            val conn = (URL("$workerUrl/notify-payment").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 5000
                readTimeout = 5000
                doOutput = true
                setRequestProperty("Authorization", "Bearer $idToken")
                setRequestProperty("Content-Type", "application/json")
            }
            conn.outputStream.use { os ->
                os.write(payload.toString().toByteArray(Charsets.UTF_8))
            }
            conn.responseCode
            conn.disconnect()
        } catch (_: Exception) {
            // Best-effort push notification; never block or fail payment logging.
        }
    }
}
