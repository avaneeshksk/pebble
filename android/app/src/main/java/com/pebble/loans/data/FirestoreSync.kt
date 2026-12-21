package com.pebble.loans.data

import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.pebble.loans.model.Loan
import com.pebble.loans.model.ParsedSms
import com.pebble.loans.model.PaymentEntry
import com.pebble.loans.parser.SmsParser
import kotlinx.coroutines.tasks.await
import java.time.Instant
import java.util.UUID

sealed class AutoLogResult {
    data class Logged(val borrowerName: String, val amount: Double, val date: String, val learnedNewKey: Boolean) : AutoLogResult()
    data class Unmatched(val amount: Double, val date: String, val hint: String) : AutoLogResult()
    data class Duplicate(val borrowerName: String, val amount: Double, val date: String) : AutoLogResult()
    object Ignored : AutoLogResult()
    object NotSignedIn : AutoLogResult()
    data class Error(val message: String) : AutoLogResult()
}

object FirestoreSync {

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

    /**
     * Automatically logs a high/medium confidence incoming SMS credit to Firestore.
     * Skips debits, duplicates, and unmatched/low-confidence alerts (returns Unmatched so
     * the user gets a notification and can assign once to teach the sender key!).
     */
    suspend fun processIncomingSms(
        rawMessage: String,
        senderAddress: String,
        timestampMs: Long,
    ): AutoLogResult {
        val uid = auth.currentUser?.uid ?: return AutoLogResult.NotSignedIn
        return try {
            val loans = fetchLoans()
            val parsed = SmsParser.parse(rawMessage, senderAddress, timestampMs, loans)
            if (!SmsParser.isLikelyCreditSms(parsed)) {
                return AutoLogResult.Ignored
            }

            if (parsed.isDuplicate) {
                return AutoLogResult.Duplicate(
                    borrowerName = parsed.matchedBorrowerName ?: "existing loan",
                    amount = parsed.amount!!,
                    date = parsed.date,
                )
            }

            val shouldAutoLog = parsed.matchedLoanId != null &&
                (parsed.confidence == "high" || parsed.confidence == "medium")

            if (!shouldAutoLog) {
                val hint = parsed.vpaHint.ifBlank { parsed.senderHint.ifBlank { senderAddress } }
                return AutoLogResult.Unmatched(parsed.amount!!, parsed.date, hint)
            }

            val loan = loans.firstOrNull { it.id == parsed.matchedLoanId }
                ?: return AutoLogResult.Unmatched(parsed.amount!!, parsed.date, senderAddress)

            val learnedNew = logPaymentToLoan(uid, loan, parsed)
            AutoLogResult.Logged(
                borrowerName = loan.borrowerName,
                amount = parsed.amount!!,
                date = parsed.date,
                learnedNewKey = learnedNew,
            )
        } catch (e: Exception) {
            AutoLogResult.Error(e.message ?: "Sync failed")
        }
    }

    /** Manually assign an SMS to a specific loan and auto-learn its sender keys for the future! */
    suspend fun assignAndLearn(loan: Loan, parsed: ParsedSms): Boolean {
        val uid = auth.currentUser?.uid ?: throw IllegalStateException("Not signed in")
        // Re-fetch fresh copy of loan doc to avoid overwriting concurrent web edits
        val docSnap = db.collection("users").document(uid)
            .collection("loans").document(loan.id).get().await()
        val freshLoan = docSnap.data?.let { Loan.fromFirestore(docSnap.id, it) } ?: loan
        return logPaymentToLoan(uid, freshLoan, parsed)
    }

    private suspend fun logPaymentToLoan(uid: String, loan: Loan, parsed: ParsedSms): Boolean {
        val nowIso = Instant.now().toString()
        val entry = PaymentEntry(
            id = "sms_${System.currentTimeMillis().toString(36)}_${UUID.randomUUID().toString().take(6)}",
            date = parsed.date,
            amount = parsed.amount ?: 0.0,
            status = "paid",
            source = "sms",
            ref = parsed.ref.take(100),
            note = when {
                parsed.vpaHint.isNotBlank() -> "Auto SMS · ${parsed.vpaHint}"
                parsed.senderHint.isNotBlank() -> "Auto SMS · ${parsed.senderHint}"
                else -> "Auto SMS"
            }.take(300),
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
