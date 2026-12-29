package com.pebble.loans.sms

import android.app.Notification
import android.content.ComponentName
import android.content.Context
import android.content.pm.ApplicationInfo
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import com.pebble.loans.data.ActivityLogStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.Locale

data class SliceAlert(
    val key: String,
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
            val alerts = getActiveSliceAlerts()
            for (alert in alerts) {
                handleAlert(alert)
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
        val pkg = sbn.packageName ?: return
        if (pkg == packageName) return
        val notification = sbn.notification ?: return
        if (!isSlicePackage(pkg, notification)) return

        // Extract immediately before waiting so swiping the notification away doesn't lose its text.
        val isSummary = (notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0
        if (isSummary && hasNonSummarySliceChild(pkg, sbn.key)) return
        val alert = extractSliceAlert(sbn, allowGroupSummary = true) ?: return

        val wakeLock = try {
            val pm = applicationContext.getSystemService(Context.POWER_SERVICE) as PowerManager
            pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "pebble:slice_alert").apply {
                setReferenceCounted(false)
                acquire(WAKE_LOCK_TIMEOUT_MS)
            }
        } catch (_: Exception) {
            null
        }

        serviceScope.launch {
            try {
                // Give carrier SMS a short head start so SMS is always prioritized over slice.
                delay(LIVE_SMS_GRACE_MS)
                handleAlert(alert)
            } finally {
                try {
                    if (wakeLock?.isHeld == true) wakeLock.release()
                } catch (_: Exception) {
                    // ignore
                }
            }
        }
    }

    fun getActiveSliceAlerts(): List<SliceAlert> {
        val current = try {
            activeNotifications ?: return emptyList()
        } catch (_: Exception) {
            return emptyList()
        }
        val sliceSbns = current.filter { sbn ->
            val pkg = sbn.packageName ?: return@filter false
            if (pkg == packageName) return@filter false
            val notif = sbn.notification ?: return@filter false
            isSlicePackage(pkg, notif)
        }
        val nonSummaryPkgs = sliceSbns
            .filter { ((it.notification?.flags ?: 0) and Notification.FLAG_GROUP_SUMMARY) == 0 }
            .mapNotNull { it.packageName }
            .toSet()

        val alerts = mutableListOf<SliceAlert>()
        for (sbn in sliceSbns) {
            val isSummary = ((sbn.notification?.flags ?: 0) and Notification.FLAG_GROUP_SUMMARY) != 0
            if (isSummary && nonSummaryPkgs.contains(sbn.packageName)) continue
            val alert = extractSliceAlert(sbn, allowGroupSummary = true) ?: continue
            alerts.add(alert)
        }
        return alerts.sortedByDescending { it.timestampMs }
    }

    private suspend fun handleAlert(alert: SliceAlert) {
        val fingerprint = "${alert.key}|${alert.body.hashCode()}"
        if (wasRecentlyProcessed(applicationContext, fingerprint)) return
        val shouldMarkDone = try {
            AlertProcessor.processAndNotify(
                context = applicationContext,
                body = alert.body,
                sender = "slice",
                timestampMs = alert.timestampMs,
                sourceTag = "slice",
            )
        } catch (e: Exception) {
            ActivityLogStore.append(
                applicationContext,
                "Error (slice): ${(e.message ?: "unexpected").take(80)}",
            )
            false
        }
        // Only suppress for 7 days once we reached a terminal outcome so transient failures retry.
        if (shouldMarkDone) {
            markProcessed(applicationContext, fingerprint)
        }
    }

    private fun hasNonSummarySliceChild(pkg: String, summaryKey: String): Boolean {
        val current = try {
            activeNotifications ?: return false
        } catch (_: Exception) {
            return false
        }
        return current.any { other ->
            other.packageName == pkg &&
                other.key != summaryKey &&
                ((other.notification?.flags ?: 0) and Notification.FLAG_GROUP_SUMMARY) == 0
        }
    }

    private fun extractSliceAlert(
        sbn: StatusBarNotification,
        allowGroupSummary: Boolean = false,
    ): SliceAlert? {
        val pkg = sbn.packageName ?: return null
        if (pkg == packageName) return null
        val notification = sbn.notification ?: return null
        if (!allowGroupSummary && (notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0) return null
        if (!isSlicePackage(pkg, notification)) return null

        val extras = notification.extras ?: Bundle.EMPTY
        val parts = mutableListOf<String>()

        fun addPart(raw: CharSequence?) {
            val clean = raw?.toString()?.replace(Regex("[\\s\\u00A0]+"), " ")?.trim().orEmpty()
            if (clean.isEmpty()) return
            if (parts.none { it.contains(clean, ignoreCase = true) }) {
                parts.add(clean)
            }
        }

        val title = extras.getCharSequence(Notification.EXTRA_TITLE)
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)
        val text = extras.getCharSequence(Notification.EXTRA_TEXT)
        val subText = extras.getCharSequence(Notification.EXTRA_SUB_TEXT)

        addPart(title)
        val bigLen = bigText?.length ?: 0
        val txtLen = text?.length ?: 0
        addPart(if (bigLen >= txtLen) bigText else text)

        // InboxStyle notifications store individual alerts in EXTRA_TEXT_LINES
        val lines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)
        if (lines != null) {
            for (line in lines) addPart(line)
        }

        // MessagingStyle notifications store bundles in EXTRA_MESSAGES
        val rawMessages = getParcelableArrayCompat(extras, Notification.EXTRA_MESSAGES)
        if (rawMessages != null) {
            for (msg in rawMessages) {
                val bundle = msg as? Bundle ?: continue
                val sender = bundle.getCharSequence("sender")?.toString()?.trim().orEmpty()
                val msgText = bundle.getCharSequence("text")?.toString()?.trim().orEmpty()
                if (msgText.isNotEmpty()) {
                    addPart(if (sender.isNotEmpty() && !msgText.contains(sender, ignoreCase = true)) "$sender: $msgText" else msgText)
                }
            }
        }

        addPart(subText)
        if (parts.isEmpty()) addPart(notification.tickerText)

        val combined = parts.joinToString(". ").trim()
        if (combined.isEmpty()) return null

        val ts = if (sbn.postTime > 0L) sbn.postTime else System.currentTimeMillis()
        return SliceAlert(key = sbn.key, body = combined, timestampMs = ts)
    }

    @Suppress("DEPRECATION")
    private fun getParcelableArrayCompat(extras: Bundle, key: String): Array<*>? {
        return try {
            extras.getParcelableArray(key)
        } catch (_: Exception) {
            null
        }
    }

    @Suppress("DEPRECATION")
    private fun isSlicePackage(pkg: String, notification: Notification? = null): Boolean {
        val lower = pkg.lowercase(Locale.ROOT)
        if (lower == "indwin.c3.shareapp" ||
            lower == "com.slice.nesfb.merchant" ||
            lower.contains("indwin") ||
            lower.contains("sliceit") ||
            lower.contains("slicebank") ||
            lower.contains(".slice.") ||
            lower.endsWith(".slice") ||
            lower.startsWith("slice.") ||
            lower.contains("nesfb")
        ) {
            return true
        }

        val extras = notification?.extras
        val substName = extras?.getCharSequence("android.substName")?.toString()?.trim()?.lowercase(Locale.ROOT)
        if (substName != null && isSliceLabel(substName)) return true

        val embeddedAppInfo = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                extras?.getParcelable("android.appInfo", ApplicationInfo::class.java)
            } else {
                extras?.getParcelable("android.appInfo") as? ApplicationInfo
            }
        } catch (_: Exception) {
            null
        }
        if (embeddedAppInfo != null) {
            val embeddedLabel = try {
                packageManager.getApplicationLabel(embeddedAppInfo).toString().trim().lowercase(Locale.ROOT)
            } catch (_: Exception) {
                ""
            }
            if (isSliceLabel(embeddedLabel)) return true
        }

        return try {
            val appInfo = packageManager.getApplicationInfo(pkg, 0)
            val label = packageManager.getApplicationLabel(appInfo).toString().trim().lowercase(Locale.ROOT)
            isSliceLabel(label)
        } catch (_: Exception) {
            false
        }
    }

    private fun isSliceLabel(label: String): Boolean {
        if (label.isEmpty()) return false
        return label == "slice" ||
            label.startsWith("slice ") ||
            label.startsWith("slice-") ||
            label.startsWith("slice:") ||
            label.contains("slice bank") ||
            label.contains("slice upi") ||
            label.contains("slice business")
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
        private const val LIVE_SMS_GRACE_MS = 5_000L
        private const val WAKE_LOCK_TIMEOUT_MS = 15_000L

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

        fun rebindIfNeeded(context: Context) {
            if (isEnabled(context) && instance == null) {
                try {
                    requestRebind(ComponentName(context, SliceNotificationListener::class.java))
                } catch (_: Exception) {
                    // ignore
                }
            }
        }
    }
}
