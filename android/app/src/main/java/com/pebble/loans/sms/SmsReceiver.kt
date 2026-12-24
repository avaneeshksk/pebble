package com.pebble.loans.sms

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony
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
                AlertProcessor.processAndNotify(context, body, sender, timestampMs, sourceTag = "SMS")
            } finally {
                pendingResult.finish()
            }
        }
    }
}
