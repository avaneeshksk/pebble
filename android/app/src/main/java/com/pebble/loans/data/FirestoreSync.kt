package com.pebble.loans.data

import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.pebble.loans.model.Loan
import com.pebble.loans.model.ParsedSms
import com.pebble.loans.model.PaymentEntry
import com.pebble.loans.parser.SmsParser
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.tasks.await
import java.time.Instant
import java.util.UUID
import kotlin.math.abs

sealed class AutoLogResult {
    data class Logged(val borrowerName: String, val amount: Double, val date: String, val learnedNewKey: Boolean, val splitCount: Int = 1) : AutoLogResult()
    data class Unmatched(val amount: Double, val date: String, val hint: String, val vpaHint: String = "", val senderHint: String = "", val ref: String = "") : AutoLogResult()
    data class Duplicate(val borrowerName: String, val amount: Double, val date: String) : AutoLogResult()
    object Ignored : AutoLogResult()
    object NotSignedIn : AutoLogResult()
    data class Error(val message: String) : AutoLogResult()
}

object FirestoreSync {

    private val processMutex = Mutex()

    private val auth: FirebaseAuth
        get() = FirebaseAuth.getInstance()

    private val db: FirebaseFirestore
        get() = FirebaseFirestore.getInstance()

    suspend fun fetchLoans(): List<Loan> {
        val uid = auth.currentUser?.uid ?: return emptyList()
        val snap = db.collection("users").document(uid).collection("loans").get().await()
        return snap.documents.mapNotNull { doc ->
            doc.data?.let { Loan.fromFirestore(doc.id, it) }
        }
    }

    suspend fun fetchGlobalCutoffTime(): String {
        val uid = auth.currentUser?.uid ?: return "same_24"
        return try {
            val snap = db.collection("users").document(uid)
                .collection("settings").document("preferences").get().await()
            snap.getString("cutoffTime") ?: "same_24"
        } catch (_: Exception) {
            "same_24"
        }
    }

    /**
     * Automatically logs a high/medium confidence incoming SMS or slice credit to Firestore.
     * Serialized with a Mutex so concurrent SMS + slice alerts cannot race and double-log.
     * SMS is prioritized: if a slice alert logged first and the matching SMS arrives later,
     * the existing slice entry is upgraded in-place to SMS metadata (keeping a single entry).
     */
    suspend fun processIncomingSms(
        rawMessage: String,
        senderAddress: String,
        timestampMs: Long,
        sourceTag: String = "SMS",
    ): AutoLogResult = processMutex.withLock {
        val uid = auth.currentUser?.uid ?: return@withLock AutoLogResult.NotSignedIn
        val isSlice = sourceTag.equals("slice", ignoreCase = true)
        return@withLock try {
            val loans = fetchLoans()
            val globalCutoff = fetchGlobalCutoffTime()
            val parsed = SmsParser.parse(rawMessage, senderAddress, timestampMs, loans, globalCutoff)
            if (!SmsParser.isLikelyCreditSms(parsed)) {
                return@withLock AutoLogResult.Ignored
            }

            val shouldAutoLog = parsed.matchedLoanId != null &&
                (parsed.confidence == "high" || parsed.confidence == "medium")

            val loan = if (parsed.matchedLoanId != null) {
                loans.firstOrNull { it.id == parsed.matchedLoanId }
            } else {
                null
            }

            if (parsed.isDuplicate) {
                // If SMS arrives after a slice alert already logged this exact payment, upgrade that single entry in-place.
                if (!isSlice && loan != null) {
                    val upgraded = upgradeSliceEntryToSms(uid, loan, parsed)
                    if (upgraded) {
                        return@withLock AutoLogResult.Duplicate(
                            borrowerName = loan.borrowerName,
                            amount = parsed.amount!!,
                            date = parsed.date,
                        )
                    }
                }
                return@withLock AutoLogResult.Duplicate(
                    borrowerName = parsed.matchedBorrowerName ?: "existing loan",
                    amount = parsed.amount!!,
                    date = parsed.date,
                )
            }

            if (!shouldAutoLog || loan == null) {
                val hint = parsed.vpaHint.ifBlank { parsed.senderHint.ifBlank { senderAddress } }
                return@withLock AutoLogResult.Unmatched(
                    amount = parsed.amount!!,
                    date = parsed.date,
                    hint = hint,
                    vpaHint = parsed.vpaHint,
                    senderHint = parsed.senderHint,
                    ref = parsed.ref,
                )
            }

            // Check if this borrower/payer group matches an exact or partial waterfall split
            // (e.g. 1600 -> 600 + 1000, or 1200 -> 600 + 600 filling older loan first)
            val borrowerGroup = SmsParser.getBorrowerActiveLoans(loan, loans)
            val splitAllocations = SmsParser.computeGroupAllocations(parsed.amount!!, borrowerGroup)
            if (splitAllocations != null) {
                var loggedCount = 0
                var learnedAny = false
                val totalAmtText = if (parsed.amount % 1.0 == 0.0) "₹${parsed.amount.toInt()}" else "₹${parsed.amount}"
                for ((splitLoan, allocAmt) in splitAllocations) {
                    val splitParsed = parsed.copy(amount = allocAmt)
                    if (SmsParser.isDuplicateOnLoan(splitLoan, parsed.date, allocAmt, parsed.ref)) {
                        if (!isSlice) {
                            upgradeSliceEntryToSms(uid, splitLoan, splitParsed, "Split from $totalAmtText SMS")
                        }
                        continue
                    }
                    val splitNote = if (isSlice) "Split from $totalAmtText slice" else "Split from $totalAmtText SMS"
                    val learned = logPaymentToLoan(uid, splitLoan, splitParsed, splitNote, isSlice)
                    if (learned) learnedAny = true
                    loggedCount += 1
                }
                if (loggedCount == 0) {
                    return@withLock AutoLogResult.Duplicate(loan.borrowerName, parsed.amount, parsed.date)
                }
                return@withLock AutoLogResult.Logged(
                    borrowerName = loan.borrowerName,
                    amount = parsed.amount,
                    date = parsed.date,
                    learnedNewKey = learnedAny,
                    splitCount = loggedCount,
                )
            }

            val learnedNew = logPaymentToLoan(uid, loan, parsed, isSlice = isSlice)
            AutoLogResult.Logged(
                borrowerName = loan.borrowerName,
                amount = parsed.amount!!,
                date = parsed.date,
                learnedNewKey = learnedNew,
                splitCount = 1,
            )
        } catch (e: Exception) {
            AutoLogResult.Error(e.message ?: "Sync failed")
        }
    }

    /** Manually assign an SMS to a specific loan and auto-learn its sender keys for the future! */
    suspend fun assignAndLearn(loan: Loan, parsed: ParsedSms): Boolean = processMutex.withLock {
        val uid = auth.currentUser?.uid ?: throw IllegalStateException("Not signed in")
        // Re-fetch fresh copy of loan doc to avoid overwriting concurrent web edits
        val docSnap = db.collection("users").document(uid)
            .collection("loans").document(loan.id).get().await()
        val freshLoan = docSnap.data?.let { Loan.fromFirestore(docSnap.id, it) } ?: loan
        logPaymentToLoan(uid, freshLoan, parsed)
    }

    private suspend fun upgradeSliceEntryToSms(
        uid: String,
        loan: Loan,
        parsed: ParsedSms,
        customNote: String? = null,
    ): Boolean {
        val amount = parsed.amount ?: return false
        val idx = loan.payments.indexOfFirst { entry ->
            val isSliceNote = entry.note.startsWith("Auto slice", ignoreCase = true) ||
                entry.note.contains("slice", ignoreCase = true)
            val sameRef = parsed.ref.length >= 6 && entry.ref.equals(parsed.ref, ignoreCase = true)
            val sameDayAmt = entry.status == "paid" && entry.date == parsed.date && abs(entry.amount - amount) < 0.01
            isSliceNote && (sameRef || sameDayAmt)
        }
        if (idx < 0) return false

        val nowIso = Instant.now().toString()
        val old = loan.payments[idx]
        val upgraded = old.copy(
            ref = parsed.ref.ifBlank { old.ref }.take(100),
            note = (customNote ?: when {
                parsed.vpaHint.isNotBlank() -> "Auto SMS · ${parsed.vpaHint}"
                parsed.senderHint.isNotBlank() -> "Auto SMS · ${parsed.senderHint}"
                else -> "Auto SMS"
            }).take(300),
            rawMessage = parsed.rawMessage.take(600),
        )
        val mergedKeywords = SmsParser.mergeKeywords(loan.matchKeywords, parsed.extractedKeys)
        val nextPayments = loan.payments.toMutableList().apply { this[idx] = upgraded }
        val updated = loan.copy(
            matchKeywords = mergedKeywords,
            payments = nextPayments,
            updatedAt = nowIso,
        )
        db.collection("users").document(uid)
            .collection("loans").document(updated.id)
            .set(updated.toFirestoreMap())
            .await()
        return true
    }

    private suspend fun logPaymentToLoan(
        uid: String,
        loan: Loan,
        parsed: ParsedSms,
        customNote: String? = null,
        isSlice: Boolean = false,
    ): Boolean {
        val nowIso = Instant.now().toString()
        val prefix = if (isSlice) "Auto slice" else "Auto SMS"
        val entry = PaymentEntry(
            id = "sms_${System.currentTimeMillis().toString(36)}_${UUID.randomUUID().toString().take(6)}",
            date = parsed.date,
            amount = parsed.amount ?: 0.0,
            status = "paid",
            source = "sms",
            ref = parsed.ref.take(100),
            note = (customNote ?: when {
                parsed.vpaHint.isNotBlank() -> "$prefix · ${parsed.vpaHint}"
                parsed.senderHint.isNotBlank() -> "$prefix · ${parsed.senderHint}"
                else -> prefix
            }).take(300),
            rawMessage = parsed.rawMessage.take(600),
            createdAt = nowIso,
        )

        val mergedKeywords = SmsParser.mergeKeywords(loan.matchKeywords, parsed.extractedKeys)
        val learnedNew = mergedKeywords.size > loan.matchKeywords.size
        val nextPayments = (loan.payments + entry).take(2000)

        val totalPaid = nextPayments.filter { it.status == "paid" }.sumOf { it.amount }
        val nextStatus = if (loan.status == "active" && totalPaid >= loan.totalRepayable - 0.01) {
            "completed"
        } else {
            loan.status
        }

        val updated = loan.copy(
            matchKeywords = mergedKeywords,
            payments = nextPayments,
            status = nextStatus,
            updatedAt = nowIso,
        )

        db.collection("users").document(uid)
            .collection("loans").document(updated.id)
            .set(updated.toFirestoreMap())
            .await()

        return learnedNew
    }
}
