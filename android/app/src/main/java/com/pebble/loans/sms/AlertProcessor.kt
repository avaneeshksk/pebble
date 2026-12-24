package com.pebble.loans.sms

import android.content.Context
import com.pebble.loans.data.ActivityLogStore
import com.pebble.loans.data.AutoLogResult
import com.pebble.loans.data.FirestoreSync

/**
 * Shared background alert processor used by both SmsReceiver and SliceNotificationListener.
 * Runs the existing parser, duplicate check (same loan/date/amount or ref), Firestore write,
 * activity log, and confirmation notification.
 */
object AlertProcessor {

    suspend fun processAndNotify(
        context: Context,
        body: String,
        sender: String,
        timestampMs: Long,
        sourceTag: String = "SMS",
    ) {
        when (val result = FirestoreSync.processIncomingSms(body, sender, timestampMs)) {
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
            }

            is AutoLogResult.Unmatched -> {
                val amtText = formatAmt(result.amount)
                ActivityLogStore.append(
                    context,
                    "Unmatched $sourceTag credit $amtText (${result.hint.ifBlank { result.date }})",
                )
                NotificationHelper.showUnmatched(context, result.amount, result.hint)
            }

            is AutoLogResult.Duplicate -> {
                ActivityLogStore.append(
                    context,
                    "Skipped duplicate $sourceTag ${formatAmt(result.amount)} (${result.borrowerName})",
                )
            }

            is AutoLogResult.Error -> {
                ActivityLogStore.append(context, "Could not process $sourceTag alert")
            }

            AutoLogResult.Ignored, AutoLogResult.NotSignedIn -> Unit
        }
    }

    private fun formatAmt(amount: Double): String =
        if (amount % 1.0 == 0.0) "₹${amount.toInt()}" else "₹$amount"
}
