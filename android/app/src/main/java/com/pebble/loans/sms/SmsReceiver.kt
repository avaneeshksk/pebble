package com.pebble.loans.sms

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony
import com.pebble.loans.data.ActivityLogStore
import com.pebble.loans.data.AutoLogResult
import com.pebble.loans.data.FirestoreSync
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * Fires silently in the background the instant a new SMS arrives on Android.
 * Matches bank credit messages against Firestore loan keywords, logs the payment
 * directly to Firebase Spark (free tier), and posts a confirmation notification.
 */
class SmsReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent)
        if (messages.isEmpty()) return

        // Concatenate multi-part SMS bodies from the same sender
        val sender = messages.firstOrNull()?.displayOriginatingAddress ?: ""
        val body = messages.joinToString(separator = "") { it.displayMessageBody ?: "" }.trim()
        val timestampMs = messages.firstOrNull()?.timestampMillis ?: System.currentTimeMillis()
        if (body.isEmpty()) return

        val pendingResult = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                when (val result = FirestoreSync.processIncomingSms(body, sender, timestampMs)) {
                    is AutoLogResult.Logged -> {
                        val amtText = formatAmt(result.amount)
                        val suffix = if (result.splitCount > 1) " (split ×${result.splitCount})" else ""
                        ActivityLogStore.append(
                            context,
                            "Logged $amtText → ${result.borrowerName}$suffix (${result.date})",
                        )
                        NotificationHelper.showLogged(
                            context,
                            result.borrowerName,
                            result.amount,
                            result.date,
                            result.learnedNewKey,
                            result.splitCount,
                        )
                    }

                    is AutoLogResult.Unmatched -> {
                        val amtText = formatAmt(result.amount)
                        ActivityLogStore.append(
                            context,
                            "Unmatched credit $amtText (${result.hint.ifBlank { result.date }})",
                        )
                        NotificationHelper.showUnmatched(context, result.amount, result.hint)
                    }

                    is AutoLogResult.Duplicate -> {
                        ActivityLogStore.append(
                            context,
                            "Skipped duplicate ${formatAmt(result.amount)} (${result.borrowerName})",
                        )
                    }

                    is AutoLogResult.Error -> {
                        ActivityLogStore.append(context, "Could not process alert")
                    }

                    AutoLogResult.Ignored, AutoLogResult.NotSignedIn -> Unit
                }
            } finally {
                pendingResult.finish()
            }
        }
    }

    private fun formatAmt(amount: Double): String =
        if (amount % 1.0 == 0.0) "₹${amount.toInt()}" else "₹$amount"
}
