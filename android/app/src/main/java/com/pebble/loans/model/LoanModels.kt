package com.pebble.loans.model

data class PaymentEntry(
    val id: String,
    val date: String,
    val amount: Double,
    val status: String, // "paid" | "waived"
    val source: String, // "sms" | "manual" | "csv"
    val ref: String,
    val note: String,
    val rawMessage: String,
    val createdAt: String,
    val convertedTag: String = "", // "" | "C" | "L"
    val convertedInfo: String = "",
) {
    fun toFirestoreMap(): Map<String, Any> = buildMap {
        put("id", id)
        put("date", date)
        put("amount", amount)
        put("status", status)
        put("source", source)
        put("ref", ref.take(100))
        put("note", note.take(300))
        put("rawMessage", rawMessage.take(600))
        put("createdAt", createdAt)
        if (convertedTag == "C" || convertedTag == "L") {
            put("convertedTag", convertedTag)
            if (convertedInfo.isNotBlank()) {
                put("convertedInfo", convertedInfo.take(240))
            }
        }
    }

    companion object {
        fun fromMap(map: Map<*, *>): PaymentEntry = PaymentEntry(
            id = map["id"] as? String ?: "",
            date = map["date"] as? String ?: "",
            amount = (map["amount"] as? Number)?.toDouble() ?: 0.0,
            status = map["status"] as? String ?: "paid",
            source = map["source"] as? String ?: "manual",
            ref = map["ref"] as? String ?: "",
            note = map["note"] as? String ?: "",
            rawMessage = map["rawMessage"] as? String ?: "",
            createdAt = map["createdAt"] as? String ?: "",
            convertedTag = (map["convertedTag"] as? String ?: "").let { if (it == "C" || it == "L") it else "" },
            convertedInfo = map["convertedInfo"] as? String ?: "",
        )
    }
}

/**
 * Exact 18-field schema matching firestore.rules for /users/{userId}/loans/{loanId}.
 */
data class Loan(
    val id: String,
    val borrowerName: String,
    val businessName: String,
    val phone: String,
    val notes: String,
    val principal: Double,
    val totalRepayable: Double,
    val dailyInstallment: Double,
    val tenureDays: Int,
    val disbursedDate: String,
    val startDate: String,
    val allowedMissedPerMonth: Int,
    val graceBonusDays: Int,
    val matchKeywords: List<String>,
    val cutoffTime: String = "",
    val payments: List<PaymentEntry>,
    val status: String, // "active" | "completed" | "archived"
    val createdAt: String,
    val updatedAt: String,
) {
    fun toFirestoreMap(): Map<String, Any> = mapOf(
        "id" to id,
        "borrowerName" to borrowerName.take(120),
        "businessName" to businessName.take(120),
        "phone" to phone.take(32),
        "notes" to notes.take(1000),
        "principal" to principal,
        "totalRepayable" to totalRepayable,
        "dailyInstallment" to dailyInstallment,
        "tenureDays" to tenureDays,
        "disbursedDate" to disbursedDate,
        "startDate" to startDate,
        "allowedMissedPerMonth" to allowedMissedPerMonth,
        "graceBonusDays" to graceBonusDays,
        "matchKeywords" to matchKeywords.take(30).map { it.take(120) },
        "cutoffTime" to cutoffTime,
        "payments" to payments.take(2000).map { it.toFirestoreMap() },
        "status" to status,
        "createdAt" to createdAt,
        "updatedAt" to updatedAt,
    )

    companion object {
        @Suppress("UNCHECKED_CAST")
        fun fromFirestore(docId: String, data: Map<String, Any>): Loan {
            val rawKeywords = (data["matchKeywords"] as? List<*>) ?: emptyList<Any>()
            val rawPayments = (data["payments"] as? List<*>) ?: emptyList<Any>()
            return Loan(
                id = (data["id"] as? String).takeIf { !it.isNullOrBlank() } ?: docId,
                borrowerName = data["borrowerName"] as? String ?: "",
                businessName = data["businessName"] as? String ?: "",
                phone = data["phone"] as? String ?: "",
                notes = data["notes"] as? String ?: "",
                principal = (data["principal"] as? Number)?.toDouble() ?: 0.0,
                totalRepayable = (data["totalRepayable"] as? Number)?.toDouble() ?: 0.0,
                dailyInstallment = (data["dailyInstallment"] as? Number)?.toDouble() ?: 0.0,
                tenureDays = (data["tenureDays"] as? Number)?.toInt() ?: 1,
                disbursedDate = data["disbursedDate"] as? String ?: "",
                startDate = data["startDate"] as? String ?: "",
                allowedMissedPerMonth = (data["allowedMissedPerMonth"] as? Number)?.toInt() ?: 3,
                graceBonusDays = (data["graceBonusDays"] as? Number)?.toInt() ?: 0,
                matchKeywords = rawKeywords.mapNotNull { it as? String },
                cutoffTime = data["cutoffTime"] as? String ?: "",
                payments = rawPayments.mapNotNull { (it as? Map<*, *>)?.let(PaymentEntry::fromMap) },
                status = data["status"] as? String ?: "active",
                createdAt = data["createdAt"] as? String ?: "",
                updatedAt = data["updatedAt"] as? String ?: "",
            )
        }
    }
}

data class ParsedSms(
    val rawMessage: String,
    val senderAddress: String,
    val direction: String, // "credit" | "debit" | "unknown"
    val amount: Double?,
    val date: String,
    val ref: String,
    val vpaHint: String,
    val senderHint: String,
    val extractedKeys: List<String>,
    val matchedLoanId: String?,
    val matchedBorrowerName: String?,
    val confidence: String, // "high" | "medium" | "low" | "none"
    val reason: String,
    val isDuplicate: Boolean,
    val timestampMs: Long,
)
