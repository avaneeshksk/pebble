package com.pebble.loans.sms

import android.content.Context
import android.net.Uri
import com.pebble.loans.data.ActivityLogStore
import com.pebble.loans.model.Loan
import com.pebble.loans.model.ParsedSms
import com.pebble.loans.parser.SmsParser
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale

/**
 * Reads the Android SMS inbox from a user-selected start date (or all messages when empty)
 * so bank & slice SMS credits can be scanned without a hard 3-day cap.
 */
object SmsInboxScanner {

    fun scanLast3Days(
        context: Context,
        loans: List<Loan>,
        globalCutoffTime: String = "same_24",
    ): List<ParsedSms> {
        val fromIso = LocalDate.now().minusDays(2).toString()
        return scanFromDate(context, fromIso, loans, globalCutoffTime)
    }

    fun parseStartOfDayMs(fromDateIso: String?): Long? {
        val clean = fromDateIso?.trim().orEmpty()
        if (clean.isEmpty()) return null
        return try {
            LocalDate.parse(clean)
                .atStartOfDay(ZoneId.systemDefault())
                .toInstant()
                .toEpochMilli()
        } catch (_: Exception) {
            null
        }
    }

    fun scanFromDate(
        context: Context,
        fromDateIso: String?,
        loans: List<Loan>,
        globalCutoffTime: String = "same_24",
        maxResults: Int = 500,
    ): List<ParsedSms> {
        val startMs = parseStartOfDayMs(fromDateIso)
        val uri = Uri.parse("content://sms/inbox")
        val projection = arrayOf("address", "body", "date")
        val selection = if (startMs != null) "date >= ?" else null
        val selectionArgs = if (startMs != null) arrayOf(startMs.toString()) else null
        val sortOrder = "date DESC"

        val results = mutableListOf<ParsedSms>()
        var loggedUnparsed = 0
        val amountHintRe = Regex("₹|rs\\.?|inr", RegexOption.IGNORE_CASE)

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
                        if (results.size >= maxResults) break
                    } else if (loggedUnparsed < 5) {
                        val addrLower = address.lowercase(Locale.ROOT)
                        val bodyLower = body.lowercase(Locale.ROOT)
                        val looksSlice = addrLower.contains("slice") ||
                            addrLower.contains("nesfb") ||
                            bodyLower.contains("slice") ||
                            bodyLower.contains("nesfb")
                        if (looksSlice && amountHintRe.containsMatchIn(body)) {
                            val snippet = body.replace(Regex("[\\s\\u00A0]+"), " ").trim().take(72)
                            val existing = ActivityLogStore.getLines(context)
                            if (existing.none { it.contains(snippet) }) {
                                ActivityLogStore.append(context, "Unparsed slice SMS: $snippet")
                                loggedUnparsed += 1
                            }
                        }
                    }
                }
            }
        return results
    }
}
