package com.pebble.loans.parser

import com.pebble.loans.model.Loan
import com.pebble.loans.model.ParsedSms
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs

object SmsParser {

    private val isoFmt: DateTimeFormatter = DateTimeFormatter.ISO_LOCAL_DATE

    private val monthMap = mapOf(
        "jan" to 1, "feb" to 2, "mar" to 3, "apr" to 4,
        "may" to 5, "jun" to 6, "jul" to 7, "aug" to 8,
        "sep" to 9, "sept" to 9, "oct" to 10, "nov" to 11, "dec" to 12,
    )

    private val creditRegex = Regex(
        "\\b(credited|credit|received|recvd|rcvd|deposited|paid\\s+(?:to\\s+)?you|sent\\s+(?:to\\s+)?(?:you|your)|transferred\\s+to\\s+your|(?:sent|paid|transferred)\\s+(?:rs\\.?|inr|₹|\\$)\\s*[0-9][0-9,]*(?:\\.[0-9]{1,2})?\\s+to\\s+(?:you|your)|you\\s+got|got\\s+(?:rs\\.?|inr|₹)|money\\s+added|added\\s+to\\s+(?:your|slice)|incoming|cr\\.?\\s+by|cr\\.?\\s+to|cr\\.?\\s+(?:rs\\.?|inr|₹)|(?:rs\\.?|inr|₹)\\s*[0-9][0-9,]*(?:\\.[0-9]{1,2})?\\s+cr\\.?)\\b",
        RegexOption.IGNORE_CASE,
    )
    private val debitRegex = Regex(
        "\\b(debited|debit|withdrawn|sent\\s+to(?!\\s+(?:you|your|me|my)\\b)|paid\\s+to(?!\\s+(?:you|your|me|my)\\b)|spent|purchase|dr\\.?\\s+from)\\b",
        RegexOption.IGNORE_CASE,
    )

    private val amountPatterns = listOf(
        Regex("(?:credited|received|recvd|rcvd|deposited|paid\\s+(?:to\\s+)?you|sent\\s+(?:to\\s+)?(?:you|your)|you\\s+got|got|added|transferred|for|of|by)\\s*(?:with\\s*)?(?:rs\\.?|inr|₹|\\$)\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)", RegexOption.IGNORE_CASE),
        Regex("(?:rs\\.?|inr|₹|\\$)\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)\\s*(?:has been\\s*)?(?:credited|received|deposited|added\\s+to|transferred\\s+to\\s+your|sent\\s+to\\s+your|paid\\s+to\\s+you)", RegexOption.IGNORE_CASE),
        Regex("(?:rs\\.?|inr|₹|\\$)\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)", RegexOption.IGNORE_CASE),
        Regex("(?:amount|amt)[:\\s-]*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)", RegexOption.IGNORE_CASE),
    )

    private val vpaRegex = Regex("\\b([a-zA-Z0-9._-]+@[a-zA-Z]{2,})\\b")
    private val phoneRegex = Regex("(?:\\+?91[\\s-]?)?([6-9]\\d{9})\\b")

    private val refPatterns = listOf(
        Regex("\\b(?:utr|upi\\s*ref(?:\\s*no\\.?)?|ref(?:\\s*no\\.?)?|rrn|txn(?:\\s*id)?)[:\\s/#-]*([a-zA-Z0-9]{6,22})\\b", RegexOption.IGNORE_CASE),
        Regex("\\bUPI/(?:CR|DR)?/?(\\d{9,16})\\b", RegexOption.IGNORE_CASE),
        Regex("\\bIMPS/(?:P2A|P2P)?/?(\\d{9,16})\\b", RegexOption.IGNORE_CASE),
    )

    private val senderPatterns = listOf(
        Regex("\\bfrom\\s+VPA\\s+([a-zA-Z0-9._-]+@[a-zA-Z]{2,})", RegexOption.IGNORE_CASE),
        Regex("\\blinked\\s+to\\s+VPA\\s+([a-zA-Z0-9._-]+@[a-zA-Z]{2,})", RegexOption.IGNORE_CASE),
        Regex("\\bUPI/(?:CR|DR)/\\d+/([A-Za-z][A-Za-z0-9 ._-]{2,36})(?:/|$|,|\\.)", RegexOption.IGNORE_CASE),
        Regex("\\bUPI/([A-Za-z][A-Za-z0-9 ._-]{2,36})(?:/|$|,|\\.)", RegexOption.IGNORE_CASE),
        Regex("\\bfrom\\s+([A-Za-z][A-Za-z0-9 .&'-]{2,40}?)(?:\\s+(?:on|via|ref|upi|utr|a/c|acct|account|dt|for|with|avl|credited|received|paid|sent|to|in)\\b|[.,;\\n·•|—]|$)", RegexOption.IGNORE_CASE),
        Regex("(?:^|[.!:\\n]\\s*)([A-Za-z][A-Za-z0-9 .&'-]{2,40}?)\\s+(?:has\\s+)?(?:paid|sent|transferred)\\s+(?:you|to\\s+you)\\b", RegexOption.IGNORE_CASE),
        Regex("\\bby\\s+(?:a/c\\s+linked\\s+to\\s+(?:VPA\\s+)?)?([A-Za-z][A-Za-z0-9 .@&'-]{2,40}?)(?:\\s+(?:on|via|ref|upi|utr|a/c|acct|account|dt|for|with|avl)\\b|[.,;\\n·•|—]|$)", RegexOption.IGNORE_CASE),
    )

    private val genericNoise = setOf(
        "your", "the", "a/c", "acct", "account", "bank", "upi", "imps", "neft", "rtgs",
        "ref", "utr", "rrn", "vpa", "rs", "inr", "hdfc", "icici", "sbi", "axis", "kotak",
        "pnb", "bob", "canara", "idfc", "yes", "paytm", "phonepe", "gpay", "slice", "sliceit",
        "linked", "customer", "dear", "credited", "debited", "received", "balance", "bal", "avl",
        "you", "someone", "savings", "money", "payment", "wallet",
    )

    private val genericNameNoise = setOf("the", "and", "mrs", "shri", "sri", "store", "shop", "traders")

    fun parse(
        rawMessage: String,
        senderAddress: String,
        timestampMs: Long,
        loans: List<Loan>,
        globalCutoffTime: String = "same_24",
    ): ParsedSms {
        val text = rawMessage.replace(Regex("[\\s\\u00A0]+"), " ").trim()
        val direction = extractDirection(text)
        val amount = extractAmount(text)
        val localDateTime = Instant.ofEpochMilli(timestampMs).atZone(ZoneId.systemDefault())
        val fallbackDate = localDateTime.toLocalDate().format(isoFmt)
        val rawCalendarDate = extractDate(text, fallbackDate)
        val hourFromText = extractTimeHour(text)
        val hour24 = hourFromText ?: localDateTime.hour
        val ref = extractRef(text)
        val vpaHint = vpaRegex.find(text)?.groupValues?.getOrNull(1) ?: ""
        val senderHint = extractSenderHint(text)
        val extractedKeys = extractSenderKeys(text, vpaHint, senderHint)

        val (matchedLoan, confidence, reason) = matchLoan(
            rawLower = text.lowercase(Locale.ROOT),
            amount = amount,
            vpaHint = vpaHint,
            senderHint = senderHint,
            loans = loans,
        )

        val effectiveCutoff = resolveCutoffTime(matchedLoan?.cutoffTime, globalCutoffTime)
        val date = applyCutoffToDate(rawCalendarDate, hour24, effectiveCutoff)

        val isDuplicate = detectDuplicate(matchedLoan, date, amount, ref, loans)

        return ParsedSms(
            rawMessage = text,
            senderAddress = senderAddress,
            direction = direction,
            amount = amount,
            date = date,
            ref = ref,
            vpaHint = vpaHint,
            senderHint = senderHint,
            extractedKeys = extractedKeys,
            matchedLoanId = matchedLoan?.id,
            matchedBorrowerName = matchedLoan?.borrowerName,
            confidence = confidence,
            reason = reason,
            isDuplicate = isDuplicate,
            timestampMs = timestampMs,
        )
    }

    /** Returns true if a message looks like a bank/UPI transaction credit alert worth storing or showing. */
    fun isLikelyCreditSms(parsed: ParsedSms): Boolean {
        return parsed.direction == "credit" && parsed.amount != null && parsed.amount > 0.0
    }

    fun mergeKeywords(existing: List<String>, incoming: List<String>): List<String> {
        val result = mutableListOf<String>()
        val seen = mutableSetOf<String>()
        for (raw in existing + incoming) {
            val clean = raw.trim().take(120)
            if (clean.isEmpty()) continue
            val lower = clean.lowercase(Locale.ROOT)
            if (seen.add(lower)) {
                result.add(clean)
                if (result.size >= 30) break
            }
        }
        return result
    }

    private fun firstNameToken(name: String): String =
        name.trim().lowercase(Locale.ROOT).split(Regex("[\\s,.-]+")).firstOrNull().orEmpty()

    private fun normalizePhone10(raw: String): String {
        val digits = raw.filter { it.isDigit() }
        return if (digits.length >= 10) digits.takeLast(10) else ""
    }

    private fun isStrongPayerKeyword(rawKey: String, excludedNames: Set<String>): Boolean {
        val k = rawKey.trim().lowercase(Locale.ROOT)
        if (k.length < 3 || genericNoise.contains(k)) return false
        if (k.contains('@')) return true
        val p10 = normalizePhone10(k)
        if (p10.length == 10 && Regex("^[6-9]?\\d{9,10}$").matches(k.replace(Regex("[\\s+-]"), ""))) {
            return true
        }
        val meaningful = k.split(Regex("[\\s._-]+")).filter { it.length >= 3 && !genericNoise.contains(it) }
        if (meaningful.size >= 2) return true
        if (meaningful.size == 1 && k.length >= 5 && !excludedNames.contains(k)) return true
        return false
    }

    private fun shareStrongSenderKey(anchor: Loan, cand: Loan): Boolean {
        val excludedNames = setOf(
            firstNameToken(anchor.borrowerName),
            anchor.borrowerName.trim().lowercase(Locale.ROOT),
            firstNameToken(anchor.businessName),
            anchor.businessName.trim().lowercase(Locale.ROOT),
            firstNameToken(cand.borrowerName),
            cand.borrowerName.trim().lowercase(Locale.ROOT),
            firstNameToken(cand.businessName),
            cand.businessName.trim().lowercase(Locale.ROOT),
        ).filter { it.isNotEmpty() }.toSet()

        val anchorAll = anchor.matchKeywords + listOf(anchor.phone)
        val candAll = cand.matchKeywords + listOf(cand.phone)

        val anchorPhones = anchorAll.map { normalizePhone10(it) }.filter { it.length == 10 }.toSet()
        val anchorStrong = anchorAll
            .map { it.trim().lowercase(Locale.ROOT) }
            .filter { isStrongPayerKeyword(it, excludedNames) }
            .toSet()

        for (raw in candAll) {
            val k = raw.trim().lowercase(Locale.ROOT)
            if (k.isEmpty()) continue
            val p10 = normalizePhone10(k)
            if (p10.length == 10 && anchorPhones.contains(p10)) return true
            if (anchorStrong.contains(k) && isStrongPayerKeyword(k, excludedNames)) return true
        }
        return false
    }

    /** Find all active (unpaid-balance) loans belonging to the same borrower, business, or shared payer key. */
    fun getBorrowerActiveLoans(anchor: Loan, allLoans: List<Loan>): List<Loan> {
        val nameNorm = anchor.borrowerName.trim().lowercase(Locale.ROOT)
        val bizNorm = anchor.businessName.trim().lowercase(Locale.ROOT)
        val phoneDigits = normalizePhone10(anchor.phone)

        return allLoans
            .filter { cand ->
                if (cand.status != "active") return@filter false
                val covered = cand.payments
                    .filter { it.status == "paid" || it.status == "waived" }
                    .sumOf { it.amount }
                covered < cand.totalRepayable - 0.01
            }
            .filter { cand ->
                if (cand.id == anchor.id) return@filter true
                if (nameNorm.isNotEmpty() && cand.borrowerName.trim().lowercase(Locale.ROOT) == nameNorm) return@filter true
                if (bizNorm.length >= 3 && cand.businessName.trim().lowercase(Locale.ROOT) == bizNorm) return@filter true
                val candPhone = normalizePhone10(cand.phone)
                if (phoneDigits.length == 10 && candPhone == phoneDigits) return@filter true
                shareStrongSenderKey(anchor, cand)
            }
            .sortedWith(compareBy<Loan> { it.startDate }.thenBy { it.dailyInstallment })
    }

    /**
     * Allocate a combined payment across 2+ active loans in a shared-payer/borrower group:
     * 1. Exact subset sum match first (e.g. 1600 -> 600 + 1000).
     * 2. Waterfall for partial combined payments between the first loan's daily installment
     *    and the combined daily sum (e.g. 1200 -> 600 to older loan, 600 to newer loan).
     */
    fun computeGroupAllocations(amount: Double, group: List<Loan>): List<Pair<Loan, Double>>? {
        if (group.size < 2 || amount <= 0.0) return null

        findConsolidatedSplit(amount, group)?.let { exact ->
            return exact.map { it to it.dailyInstallment }
        }

        val ordered = group.sortedWith(compareBy<Loan> { it.startDate }.thenBy { it.dailyInstallment })
        val firstDaily = ordered.first().dailyInstallment
        val totalDaily = Math.round(ordered.sumOf { it.dailyInstallment } * 100.0) / 100.0

        if (amount > firstDaily + 0.01 && amount < totalDaily - 0.01) {
            var rem = Math.round(amount * 100.0) / 100.0
            val out = mutableListOf<Pair<Loan, Double>>()
            for (loan in ordered) {
                if (rem <= 0.01) break
                val take = Math.round(minOf(rem, loan.dailyInstallment) * 100.0) / 100.0
                if (take > 0.01) {
                    out.add(loan to take)
                    rem = Math.round((rem - take) * 100.0) / 100.0
                }
            }
            return if (out.size >= 2) out else null
        }

        return null
    }

    /** Match a consolidated payment (e.g. 600 + 400 = 1000) to a subset of active loans for the same borrower. */
    fun findConsolidatedSplit(amount: Double, group: List<Loan>): List<Loan>? {
        if (group.size < 2 || amount <= 0.0) return null
        val totalAll = group.sumOf { it.dailyInstallment }
        if (abs(totalAll - amount) < 0.01) return group

        val limited = group.take(8)
        val n = limited.size
        var bestSubset: List<Loan>? = null
        for (mask in 1 until (1 shl n)) {
            val subset = mutableListOf<Loan>()
            var sum = 0.0
            for (i in 0 until n) {
                if ((mask and (1 shl i)) != 0) {
                    subset.add(limited[i])
                    sum += limited[i].dailyInstallment
                }
            }
            if (subset.size >= 2 && abs(sum - amount) < 0.01) {
                if (bestSubset == null || subset.size < bestSubset.size) {
                    bestSubset = subset
                }
            }
        }
        return bestSubset
    }

    fun isDuplicateOnLoan(loan: Loan, date: String, amount: Double, ref: String): Boolean {
        val refLower = ref.trim().lowercase(Locale.ROOT)
        if (refLower.length >= 6) {
            if (loan.payments.any { it.ref.trim().lowercase(Locale.ROOT) == refLower }) return true
        }
        return loan.payments.any {
            it.status == "paid" && it.date == date && abs(it.amount - amount) < 0.01
        }
    }

    private fun extractDirection(text: String): String {
        val cMatch = creditRegex.find(text)?.range?.first ?: -1
        val dMatch = debitRegex.find(text)?.range?.first ?: -1
        return when {
            cMatch >= 0 && dMatch < 0 -> "credit"
            dMatch >= 0 && cMatch < 0 -> "debit"
            cMatch >= 0 && dMatch >= 0 -> if (cMatch < dMatch) "credit" else "debit"
            else -> "unknown"
        }
    }

    private fun extractAmount(text: String): Double? {
        for (pattern in amountPatterns) {
            val match = pattern.find(text) ?: continue
            val cleaned = match.groupValues[1].replace(",", "")
            val value = cleaned.toDoubleOrNull()
            if (value != null && value > 0.0) {
                return Math.round(value * 100.0) / 100.0
            }
        }
        return null
    }

    private fun normalizeYear(raw: String): Int {
        val y = raw.toIntOrNull() ?: return LocalDate.now().year
        return if (raw.length == 2) (if (y >= 70) 1900 + y else 2000 + y) else y
    }

    private fun safeIso(year: Int, month: Int, day: Int): String? = try {
        LocalDate.of(year, month, day).format(isoFmt)
    } catch (_: Exception) {
        null
    }

    private fun extractDate(text: String, fallback: String): String {
        Regex("\\b(\\d{4})-(\\d{2})-(\\d{2})\\b").find(text)?.let { m ->
            safeIso(m.groupValues[1].toInt(), m.groupValues[2].toInt(), m.groupValues[3].toInt())
                ?.let { return it }
        }
        Regex("\\b(\\d{1,2})[\\s/-]([A-Za-z]{3,4})[\\s/-](\\d{2,4})\\b").find(text)?.let { m ->
            val month = monthMap[m.groupValues[2].lowercase(Locale.ROOT)]
            if (month != null) {
                safeIso(normalizeYear(m.groupValues[3]), month, m.groupValues[1].toInt())
                    ?.let { return it }
            }
        }
        Regex("\\b(\\d{1,2})[/-](\\d{1,2})[/-](\\d{2,4})\\b").find(text)?.let { m ->
            val first = m.groupValues[1].toInt()
            val second = m.groupValues[2].toInt()
            val year = normalizeYear(m.groupValues[3])
            val (day, month) = if (second > 12 && first <= 12) second to first else first to second
            safeIso(year, month, day)?.let { return it }
        }
        return fallback
    }

    private fun resolveCutoffTime(loanCutoff: String?, globalCutoff: String?): String {
        val pattern = Regex("^(same_(2[0-4])|next_([1-9]|1[0-9]|2[0-3]))$")
        if (!loanCutoff.isNullOrBlank() && pattern.matches(loanCutoff)) return loanCutoff
        if (!globalCutoff.isNullOrBlank() && pattern.matches(globalCutoff)) return globalCutoff
        return "same_24"
    }

    private fun applyCutoffToDate(calendarDateIso: String, hour24: Int, cutoffCode: String): String {
        val date = try {
            LocalDate.parse(calendarDateIso, isoFmt)
        } catch (_: Exception) {
            return calendarDateIso
        }
        Regex("^next_(\\d{1,2})$").find(cutoffCode)?.let { m ->
            val cutoffHour = m.groupValues[1].toInt()
            return (if (hour24 < cutoffHour) date.minusDays(1) else date).format(isoFmt)
        }
        Regex("^same_(\\d{1,2})$").find(cutoffCode)?.let { m ->
            val cutoffHour = m.groupValues[1].toInt()
            if (cutoffHour >= 24) return calendarDateIso
            return (if (hour24 >= cutoffHour) date.plusDays(1) else date).format(isoFmt)
        }
        return calendarDateIso
    }

    private fun extractTimeHour(text: String): Int? {
        Regex("\\b(\\d{1,2}):(\\d{2})(?::\\d{2})?\\s*(AM|PM)\\b", RegexOption.IGNORE_CASE).find(text)?.let { m ->
            var h = m.groupValues[1].toInt()
            val mer = m.groupValues[3].uppercase(Locale.ROOT)
            if (h in 1..12) {
                h = if (mer == "AM") (if (h == 12) 0 else h) else (if (h == 12) 12 else h + 12)
                return h
            }
        }
        Regex("\\b(?:at|on|time)?\\s*([01]?\\d|2[0-3]):([0-5]\\d)(?::[0-5]\\d)?\\b", RegexOption.IGNORE_CASE).find(text)?.let { m ->
            return m.groupValues[1].toInt()
        }
        return null
    }

    private fun extractRef(text: String): String {
        for (pattern in refPatterns) {
            val match = pattern.find(text) ?: continue
            val value = match.groupValues[1].trim()
            if (value.isNotEmpty()) return value
        }
        return ""
    }

    private fun extractSenderHint(text: String): String {
        for (pattern in senderPatterns) {
            val match = pattern.find(text) ?: continue
            val cleaned = match.groupValues[1].trim().replace(Regex("\\s+"), " ")
            if (cleaned.length >= 3 && !genericNoise.contains(cleaned.lowercase(Locale.ROOT))) {
                return cleaned
            }
        }
        return ""
    }

    private fun extractSenderKeys(text: String, vpaHint: String, senderHint: String): List<String> {
        val keys = mutableListOf<String>()
        val seen = mutableSetOf<String>()

        fun pushKey(raw: String) {
            val clean = raw.trim().trimEnd('.', ',', ';', ':', ')', ']').trim()
            val lower = clean.lowercase(Locale.ROOT)
            if (clean.length !in 3..60) return
            if (genericNoise.contains(lower)) return
            if (Regex("^\\d{1,5}$").matches(clean)) return
            if (seen.add(lower)) keys.add(clean)
        }

        if (vpaHint.isNotEmpty()) {
            pushKey(vpaHint.lowercase(Locale.ROOT))
            val prefix = vpaHint.substringBefore('@')
            if (prefix.length >= 5 && !Regex("^\\d+$").matches(prefix)) {
                pushKey(prefix.lowercase(Locale.ROOT))
            }
        }

        if (senderHint.isNotEmpty() && !senderHint.equals(vpaHint, ignoreCase = true)) {
            val meaningfulWords = senderHint.lowercase(Locale.ROOT)
                .split(Regex("\\s+"))
                .filter { it.length >= 3 && !genericNoise.contains(it) }
            if (meaningfulWords.isNotEmpty()) {
                pushKey(senderHint.lowercase(Locale.ROOT))
            }
        }

        phoneRegex.find(text)?.groupValues?.getOrNull(1)?.let { pushKey(it) }
        return keys.take(5)
    }

    private fun matchLoan(
        rawLower: String,
        amount: Double?,
        vpaHint: String,
        senderHint: String,
        loans: List<Loan>,
    ): Triple<Loan?, String, String> {
        val activeLoans = loans.filter { it.status != "archived" }
        if (activeLoans.isEmpty()) return Triple(null, "none", "No active loans")

        val exactAmountLoans = if (amount != null) {
            activeLoans.filter { abs(it.dailyInstallment - amount) < 0.01 }
        } else {
            emptyList()
        }

        var bestLoan: Loan? = null
        var bestScore = 0
        var bestReasons = emptyList<String>()

        val vpaLower = vpaHint.lowercase(Locale.ROOT)
        val senderLower = senderHint.lowercase(Locale.ROOT)

        for (loan in activeLoans) {
            var score = 0
            val reasons = mutableListOf<String>()

            for (kw in loan.matchKeywords) {
                val k = kw.trim().lowercase(Locale.ROOT)
                if (k.length < 3) continue
                if (rawLower.contains(k) ||
                    (vpaLower.isNotEmpty() && (vpaLower == k || vpaLower.contains(k))) ||
                    (senderLower.isNotEmpty() && senderLower.contains(k))
                ) {
                    score += if (k.contains('@')) 75 else 60
                    reasons.add("key \"$kw\"")
                    break
                }
            }

            val phoneDigits = loan.phone.filter { it.isDigit() }.takeLast(10)
            if (phoneDigits.length >= 6 && rawLower.filter { it.isDigit() }.contains(phoneDigits)) {
                score += 55
                reasons.add("phone")
            }

            val tokens = "${loan.borrowerName} ${loan.businessName}"
                .lowercase(Locale.ROOT)
                .split(Regex("[\\s,.-]+"))
                .filter { it.length >= 3 && !genericNameNoise.contains(it) }
                .distinct()
            val matchedTokens = tokens.filter { rawLower.contains(it) }
            if (matchedTokens.size >= 2) {
                score += 50
                reasons.add("name \"${matchedTokens.take(2).joinToString(" ")}\"")
            } else if (matchedTokens.size == 1) {
                score += 32
                reasons.add("name \"${matchedTokens[0]}\"")
            }

            if (amount != null) {
                if (abs(loan.dailyInstallment - amount) < 0.01) {
                    score += if (exactAmountLoans.size == 1) 30 else 12
                    reasons.add("exact daily amt")
                } else if (amount > loan.dailyInstallment &&
                    abs(amount % loan.dailyInstallment) < 0.01 &&
                    amount / loan.dailyInstallment <= 7.0
                ) {
                    score += 8
                    reasons.add("multiple amt")
                }
            }

            if (loan.status == "active") score += 1

            if (score > bestScore) {
                bestScore = score
                bestLoan = loan
                bestReasons = reasons
            }
        }

        if (bestLoan == null || bestScore < 12) {
            return Triple(null, "none", "Unmatched")
        }

        val confidence = when {
            bestScore >= 55 -> "high"
            bestScore >= 30 -> "medium"
            else -> "low"
        }
        return Triple(bestLoan, confidence, bestReasons.joinToString(" · "))
    }

    private fun detectDuplicate(
        matchedLoan: Loan?,
        date: String,
        amount: Double?,
        ref: String,
        loans: List<Loan>,
    ): Boolean {
        val refLower = ref.trim().lowercase(Locale.ROOT)
        if (refLower.length >= 6) {
            for (loan in loans) {
                if (loan.payments.any { it.ref.trim().lowercase(Locale.ROOT) == refLower }) {
                    return true
                }
            }
        }
        if (matchedLoan != null && amount != null) {
            if (matchedLoan.payments.any {
                    it.status == "paid" && it.date == date && abs(it.amount - amount) < 0.01
                }
            ) {
                return true
            }
        }
        return false
    }
}
