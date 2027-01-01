package com.pebble.loans.sms

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import com.pebble.loans.data.ActivityLogStore
import com.pebble.loans.data.AutoLogResult
import com.pebble.loans.data.FirestoreSync
import kotlin.math.abs

/**
 * Shared background alert processor used by both SmsReceiver and SliceNotificationListener.
 * Prioritizes SMS over slice notifications and avoids duplicate unmatched alerts.
 */
object AlertProcessor {

    /**
     * Processes an incoming SMS or slice alert.
     * Returns true when the alert reached a terminal state (Logged, Duplicate, Unmatched, or Ignored)
     * and false when it should be retried later (Error or NotSignedIn).
     */
    suspend fun processAndNotify(
        context: Context,
        body: String,
        sender: String,
        timestampMs: Long,
        sourceTag: String = "SMS",
    ): Boolean {
        val isSlice = sourceTag.equals("slice", ignoreCase = true)
        return when (val result = FirestoreSync.processIncomingSms(body, sender, timestampMs, sourceTag)) {
            is AutoLogResult.Logged -> {
                val amtText = formatAmt(result.amount)
                val suffix = if (result.splitCount > 1) " (split ×${result.splitCount})" else ""
                ActivityLogStore.append(
                    context,
                    "Logged $amtText → ${result.borrowerName}$suffix ($sourceTag · ${result.date})",
                )
                NotificationHelper.showLogged(
                    context,
                    result.borrowerName,
                    result.amount,
                    result.date,
                    result.learnedNewKey,
                    result.splitCount,
                )
                PushNotifier.notifyPaymentLogged(
                    context = context,
                    borrowerName = result.borrowerName,
                    amount = result.amount,
                    date = result.date,
                    sourceTag = sourceTag,
                    splitCount = result.splitCount,
                )
                true
            }

            is AutoLogResult.Unmatched -> {
                if (isSlice && hasMatchingCreditSmsInInbox(context, result)) {
                    ActivityLogStore.append(
                        context,
                        "Skipped slice ${formatAmt(result.amount)} (SMS present)",
                    )
                    return true
                }
                val amtText = formatAmt(result.amount)
                ActivityLogStore.append(
                    context,
                    "Unmatched $sourceTag credit $amtText (${result.hint.ifBlank { result.date }})",
                )
                NotificationHelper.showUnmatched(context, result.amount, result.hint)
                true
            }

            is AutoLogResult.Duplicate -> {
                ActivityLogStore.append(
                    context,
                    "Skipped duplicate $sourceTag ${formatAmt(result.amount)} (${result.borrowerName})",
                )
                true
            }

            is AutoLogResult.Error -> {
                val reason = result.message.take(80).ifBlank { "unknown error" }
                ActivityLogStore.append(context, "Error ($sourceTag): $reason")
                false
            }

            AutoLogResult.Ignored -> {
                if (isSlice && body.contains(Regex("₹|rs\\.?|inr", RegexOption.IGNORE_CASE))) {
                    val snippet = body.replace(Regex("\\s+"), " ").trim().take(72)
                    ActivityLogStore.append(context, "Ignored slice: $snippet")
                }
                true
            }

            AutoLogResult.NotSignedIn -> {
                if (isSlice) {
                    ActivityLogStore.append(context, "Deferred slice alert (not signed in)")
                }
                false
            }
        }
    }

    private suspend fun hasMatchingCreditSmsInInbox(
        context: Context,
        unmatched: AutoLogResult.Unmatched,
    ): Boolean {
        val readOk = ContextCompat.checkSelfPermission(context, Manifest.permission.READ_SMS) ==
            PackageManager.PERMISSION_GRANTED
        if (!readOk) return false
        return try {
            val globalCutoff = FirestoreSync.fetchGlobalCutoffTime()
            val smsItems = SmsInboxScanner.scanLast3Days(context, emptyList(), globalCutoff)
            smsItems.any { sms ->
                val smsAmt = sms.amount ?: return@any false
                sms.date == unmatched.date && abs(smsAmt - unmatched.amount) < 0.01 && (
                    (unmatched.ref.length >= 6 && sms.ref.equals(unmatched.ref, ignoreCase = true)) ||
                        (unmatched.vpaHint.isNotBlank() && sms.vpaHint.equals(unmatched.vpaHint, ignoreCase = true)) ||
                        (unmatched.senderHint.length >= 3 && sms.senderHint.length >= 3 &&
                            (sms.senderHint.contains(unmatched.senderHint, ignoreCase = true) ||
                                unmatched.senderHint.contains(sms.senderHint, ignoreCase = true)))
                    )
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun formatAmt(amount: Double): String =
        if (amount % 1.0 == 0.0) "₹${amount.toInt()}" else "₹$amount"
}
