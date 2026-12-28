package com.pebble.loans.sms

import android.app.Notification
import android.content.ComponentName
import android.content.Context
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.Locale

data class SliceAlert(
    val body: String,
    val timestampMs: Long,
)

/**
 * Listens for payment-received notifications from the slice app (both live as they arrive
 * and already sitting in the notification drawer when connected or when scanning manually).
 * Uses the exact same parser + duplicate checks as SmsReceiver so SMS and slice alerts
 * for the same payment never double-log.
 */
class SliceNotificationListener : NotificationListenerService() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onListenerConnected() {
        super.onListenerConnected()
        instance = this
        // Immediately check any slice notifications already sitting in the drawer.
        serviceScope.launch {
            val existing = try {
                activeNotifications ?: emptyArray()
            } catch (_: Exception) {
                emptyArray()
            }
            for (sbn in existing) {
                handleNotification(sbn)
            }
        }
    }

    override fun onListenerDisconnected() {
        if (instance === this) instance = null
        super.onListenerDisconnected()
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        serviceScope.cancel()
        super.onDestroy()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        serviceScope.launch {
            // Give carrier SMS a short head start so SMS is always prioritized over slice.
            delay(LIVE_SMS_GRACE_MS)
            handleNotification(sbn)
        }
    }

    fun getActiveSliceAlerts(): List<SliceAlert> {
        val current = try {
            activeNotifications ?: return emptyList()
        } catch (_: Exception) {
            return emptyList()
        }
        val alerts = mutableListOf<SliceAlert>()
        for (sbn in current) {
            val alert = extractSliceAlert(sbn) ?: continue
            alerts.add(alert)
        }
        return alerts.sortedByDescending { it.timestampMs }
    }

    private suspend fun handleNotification(sbn: StatusBarNotification) {
        val alert = extractSliceAlert(sbn) ?: return
        val fingerprint = "${sbn.key}|${alert.body.hashCode()}"
        if (wasRecentlyProcessed(applicationContext, fingerprint)) return
        markProcessed(applicationContext, fingerprint)
        AlertProcessor.processAndNotify(
            context = applicationContext,
            body = alert.body,
            sender = "slice",
            timestampMs = alert.timestampMs,
            sourceTag = "slice",
        )
    }

    private fun extractSliceAlert(sbn: StatusBarNotification): SliceAlert? {
        val pkg = sbn.packageName ?: return null
        if (pkg == packageName) return null
        val notification = sbn.notification ?: return null
        if ((notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0) return null
        if (!isSlicePackage(pkg)) return null

        val extras = notification.extras ?: return null
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.trim().orEmpty()
        val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim().orEmpty()
        val subText = extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString()?.trim().orEmpty()

        val parts = mutableListOf<String>()
        if (title.isNotEmpty()) parts.add(title)
        val mainBody = if (bigText.length >= text.length) bigText else text
        if (mainBody.isNotEmpty() && parts.none { it.contains(mainBody, ignoreCase = true) }) {
            parts.add(mainBody)
        }
        if (subText.isNotEmpty() && parts.none { it.contains(subText, ignoreCase = true) }) {
            parts.add(subText)
        }
        val combined = parts.joinToString(". ").trim()
        if (combined.isEmpty()) return null

        val ts = if (sbn.postTime > 0L) sbn.postTime else System.currentTimeMillis()
        return SliceAlert(body = combined, timestampMs = ts)
    }

    private fun isSlicePackage(pkg: String): Boolean {
        val lower = pkg.lowercase(Locale.ROOT)
        if (lower == "indwin.c3.shareapp" ||
            lower.contains("sliceit") ||
            lower.contains("slicebank") ||
            lower.contains(".slice.") ||
            lower.endsWith(".slice")
        ) {
            return true
        }
        return try {
            val appInfo = packageManager.getApplicationInfo(pkg, 0)
            val label = packageManager.getApplicationLabel(appInfo).toString().trim().lowercase(Locale.ROOT)
            label == "slice" || label.startsWith("slice ")
        } catch (_: Exception) {
            false
        }
    }

    private fun wasRecentlyProcessed(context: Context, fingerprint: String): Boolean {
        val prefs = context.getSharedPreferences(SEEN_PREFS, Context.MODE_PRIVATE)
        val seenAt = prefs.getLong(fingerprint, 0L)
        if (seenAt == 0L) return false
        return (System.currentTimeMillis() - seenAt) < SEEN_TTL_MS
    }

    private fun markProcessed(context: Context, fingerprint: String) {
        val prefs = context.getSharedPreferences(SEEN_PREFS, Context.MODE_PRIVATE)
        val now = System.currentTimeMillis()
        val editor = prefs.edit()
        for ((k, v) in prefs.all) {
            if (v is Long && (now - v) >= SEEN_TTL_MS) {
                editor.remove(k)
            }
        }
        editor.putLong(fingerprint, now).apply()
    }

    companion object {
        private const val SEEN_PREFS = "pebble_slice_notif_seen"
        private const val SEEN_TTL_MS = 7L * 24L * 60L * 60L * 1000L
        private const val LIVE_SMS_GRACE_MS = 10_000L

        @Volatile
        var instance: SliceNotificationListener? = null

        fun isEnabled(context: Context): Boolean {
            val flat = Settings.Secure.getString(
                context.contentResolver,
                "enabled_notification_listeners",
            ) ?: return false
            val expected = ComponentName(context, SliceNotificationListener::class.java).flattenToString()
            return flat.split(':').any { it.equals(expected, ignoreCase = true) }
        }
    }
}
