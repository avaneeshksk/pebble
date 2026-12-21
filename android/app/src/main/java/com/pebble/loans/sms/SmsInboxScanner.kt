package com.pebble.loans.sms

import android.content.Context
import android.net.Uri
import com.pebble.loans.model.Loan
import com.pebble.loans.model.ParsedSms
import com.pebble.loans.parser.SmsParser
import java.time.LocalDate
import java.time.ZoneId

/**
 * Reads the Android SMS inbox for the last 3 calendar days (today, yesterday, 2 days ago)
 * so the user can auto-detect & import recent installments immediately on first start.
 */
object SmsInboxScanner {

    fun scanLast3Days(
        context: Context,
        loans: List<Loan>,
        globalCutoffTime: String = "same_24",
    ): List<ParsedSms> {
        val startOfThreeDaysAgoMs = LocalDate.now()
            .minusDays(2)
            .atStartOfDay(ZoneId.systemDefault())
            .toInstant()
            .toEpochMilli()

        val uri = Uri.parse("content://sms/inbox")
        val projection = arrayOf("address", "body", "date")
        val selection = "date >= ?"
        val selectionArgs = arrayOf(startOfThreeDaysAgoMs.toString())
        val sortOrder = "date DESC"

        val results = mutableListOf<ParsedSms>()
        context.contentResolver.query(uri, projection, selection, selectionArgs, sortOrder)
            ?.use { cursor ->
                val addrIdx = cursor.getColumnIndex("address")
                val bodyIdx = cursor.getColumnIndex("body")
                val dateIdx = cursor.getColumnIndex("date")
                while (cursor.moveToNext()) {
                    val address = if (addrIdx >= 0) cursor.getString(addrIdx) ?: "" else ""
                    val body = if (bodyIdx >= 0) cursor.getString(bodyIdx) ?: "" else ""
                    val dateMs = if (dateIdx >= 0) cursor.getLong(dateIdx) else System.currentTimeMillis()
                    if (body.isBlank()) continue

                    val parsed = SmsParser.parse(body, address, dateMs, loans, globalCutoffTime)
                    if (SmsParser.isLikelyCreditSms(parsed)) {
                        results.add(parsed)
                    }
                }
            }
        return results
    }
}
