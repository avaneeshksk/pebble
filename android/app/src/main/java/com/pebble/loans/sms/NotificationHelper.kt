package com.pebble.loans.sms

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.pebble.loans.R
import com.pebble.loans.ui.MainActivity

object NotificationHelper {

    private const val CHANNEL_ID = "pebble_auto_sms"
    const val EXTRA_OPEN_SMS = "open_sms_modal"

    fun createChannels(context: Context) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Auto-Logged Installments",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "Notifications when Pebble automatically detects a bank credit SMS"
        }
        manager.createNotificationChannel(channel)
    }

    fun showLogged(
        context: Context,
        borrowerName: String,
        amount: Double,
        date: String,
        learnedNewKey: Boolean,
        splitCount: Int = 1,
    ) {
        val amtText = if (amount % 1.0 == 0.0) "₹${amount.toInt()}" else "₹$amount"
        val body = buildString {
            if (splitCount > 1) {
                append("Logged $amtText split across $splitCount loans for $borrowerName ($date)")
            } else {
                append("Logged $amtText for $borrowerName ($date)")
            }
            if (learnedNewKey) append(" · Learned sender key")
        }
        notify(context, "Installment Recorded", body, openSms = false)
    }

    fun showUnmatched(context: Context, amount: Double, hint: String) {
        val amtText = if (amount % 1.0 == 0.0) "₹${amount.toInt()}" else "₹$amount"
        val hintText = if (hint.isNotBlank()) " from $hint" else ""
        notify(
            context,
            "New Credit $amtText — Tap to Assign",
            "Credit$hintText didn't match a loan yet. Tap to assign once & teach Pebble.",
            openSms = true,
        )
    }

    private fun notify(context: Context, title: String, message: String, openSms: Boolean) {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(EXTRA_OPEN_SMS, openSms)
        }
        val pi = PendingIntent.getActivity(
            context,
            (System.currentTimeMillis() and 0xFFFF).toInt(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_pebble)
            .setColor(ContextCompat.getColor(context, R.color.jade))
            .setContentTitle(title)
            .setContentText(message)
            .setStyle(NotificationCompat.BigTextStyle().bigText(message))
            .setAutoCancel(true)
            .setContentIntent(pi)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .build()

        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        try {
            manager.notify((System.currentTimeMillis() and 0x7FFFFFFF).toInt(), notification)
        } catch (_: SecurityException) {
            // POST_NOTIFICATIONS permission not granted
        }
    }
}
