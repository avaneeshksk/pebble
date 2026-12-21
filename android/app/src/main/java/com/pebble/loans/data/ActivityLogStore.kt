package com.pebble.loans.data

import android.content.Context
import java.time.LocalTime
import java.time.format.DateTimeFormatter

object ActivityLogStore {
    private const val PREFS = "pebble_activity_log"
    private const val KEY_LINES = "lines"
    private val timeFmt = DateTimeFormatter.ofPattern("HH:mm")

    fun append(context: Context, message: String) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val stamp = LocalTime.now().format(timeFmt)
        val line = "$stamp · $message"
        val existing = getLines(context).toMutableList()
        existing.add(0, line)
        val trimmed = existing.take(40)
        prefs.edit().putString(KEY_LINES, trimmed.joinToString("\n")).apply()
    }

    fun getLines(context: Context): List<String> {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_LINES, "") ?: ""
        return if (raw.isBlank()) emptyList() else raw.split("\n").filter { it.isNotBlank() }
    }
}
