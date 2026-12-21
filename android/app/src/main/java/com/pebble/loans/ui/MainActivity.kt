package com.pebble.loans.ui

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.bottomnavigation.BottomNavigationView
import com.google.firebase.auth.FirebaseAuth
import com.pebble.loans.BuildConfig
import com.pebble.loans.R
import com.pebble.loans.data.ActivityLogStore
import com.pebble.loans.data.FirestoreSync
import com.pebble.loans.model.Loan
import com.pebble.loans.model.ParsedSms
import com.pebble.loans.sms.SmsInboxScanner
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext

class MainActivity : AppCompatActivity() {

    private lateinit var auth: FirebaseAuth

    private lateinit var loginContainer: View
    private lateinit var appContainer: View
    private lateinit var syncTab: View
    private lateinit var ledgerTab: View
    private lateinit var webView: WebView
    private lateinit var bottomNav: BottomNavigationView

    private lateinit var tvStatus: TextView
    private lateinit var tvUserEmail: TextView
    private lateinit var tvScanEmpty: TextView
    private lateinit var tvActivityLog: TextView
    private lateinit var btnGrantPermission: Button
    private lateinit var btnScan3Days: Button
    private lateinit var progressScan: ProgressBar
    private lateinit var rvSms: RecyclerView

    private var loans: List<Loan> = emptyList()
    private var scannedSms: MutableList<ParsedSms> = mutableListOf()
    private lateinit var smsAdapter: SmsAdapter

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) {
        updatePermissionUI()
        if (hasSmsPermissions() && auth.currentUser != null) {
            scanLast3Days()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        auth = FirebaseAuth.getInstance()
        bindViews()
        setupRecycler()
        setupWebView()
        setupListeners()
        renderAuthState()
    }

    override fun onResume() {
        super.onResume()
        updatePermissionUI()
        refreshActivityLog()
    }

    private fun bindViews() {
        loginContainer = findViewById(R.id.loginContainer)
        appContainer = findViewById(R.id.appContainer)
        syncTab = findViewById(R.id.syncTab)
        ledgerTab = findViewById(R.id.ledgerTab)
        webView = findViewById(R.id.webView)
        bottomNav = findViewById(R.id.bottomNav)

        tvStatus = findViewById(R.id.tvStatus)
        tvUserEmail = findViewById(R.id.tvUserEmail)
        tvScanEmpty = findViewById(R.id.tvScanEmpty)
        tvActivityLog = findViewById(R.id.tvActivityLog)
        btnGrantPermission = findViewById(R.id.btnGrantPermission)
        btnScan3Days = findViewById(R.id.btnScan3Days)
        progressScan = findViewById(R.id.progressScan)
        rvSms = findViewById(R.id.rvSms)
    }

    private fun setupRecycler() {
        smsAdapter = SmsAdapter(
            items = scannedSms,
            onAssignClick = { item, pos -> showAssignLoanDialog(item, pos) },
            onAutoLogClick = { item, pos -> autoLogMatchedItem(item, pos) },
        )
        rvSms.layoutManager = LinearLayoutManager(this)
        rvSms.adapter = smsAdapter
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            loadWithOverviewMode = true
            useWideViewPort = true
        }
        webView.webViewClient = WebViewClient()
        webView.webChromeClient = WebChromeClient()
    }

    private fun setupListeners() {
        val etEmail = findViewById<EditText>(R.id.etEmail)
        val etPassword = findViewById<EditText>(R.id.etPassword)
        val tvLoginError = findViewById<TextView>(R.id.tvLoginError)
        val btnSignIn = findViewById<Button>(R.id.btnSignIn)
        val btnSignUp = findViewById<Button>(R.id.btnSignUp)
        val btnSignOut = findViewById<Button>(R.id.btnSignOut)

        btnSignIn.setOnClickListener {
            val email = etEmail.text.toString().trim()
            val password = etPassword.text.toString()
            if (email.isEmpty() || password.length < 6) {
                tvLoginError.text = "Enter email and password (min 6 chars)."
                return@setOnClickListener
            }
            tvLoginError.text = ""
            lifecycleScope.launch {
                try {
                    auth.signInWithEmailAndPassword(email, password).await()
                    renderAuthState()
                } catch (e: Exception) {
                    tvLoginError.text = e.message ?: "Sign-in failed."
                }
            }
        }

        btnSignUp.setOnClickListener {
            val email = etEmail.text.toString().trim()
            val password = etPassword.text.toString()
            if (email.isEmpty() || password.length < 6) {
                tvLoginError.text = "Enter email and password (min 6 chars)."
                return@setOnClickListener
            }
            tvLoginError.text = ""
            lifecycleScope.launch {
                try {
                    auth.createUserWithEmailAndPassword(email, password).await()
                    renderAuthState()
                } catch (e: Exception) {
                    tvLoginError.text = e.message ?: "Account creation failed."
                }
            }
        }

        btnSignOut.setOnClickListener {
            auth.signOut()
            loans = emptyList()
            scannedSms.clear()
            smsAdapter.notifyDataSetChanged()
            renderAuthState()
        }

        btnGrantPermission.setOnClickListener {
            requestRuntimePermissions()
        }

        btnScan3Days.setOnClickListener {
            if (!hasSmsPermissions()) {
                requestRuntimePermissions()
                return@setOnClickListener
            }
            scanLast3Days()
        }

        bottomNav.setOnItemSelectedListener { item ->
            when (item.itemId) {
                R.id.nav_sync -> {
                    syncTab.visibility = View.VISIBLE
                    ledgerTab.visibility = View.GONE
                    true
                }

                R.id.nav_ledger -> {
                    syncTab.visibility = View.GONE
                    ledgerTab.visibility = View.VISIBLE
                    if (webView.url == null) {
                        webView.loadUrl(BuildConfig.WEB_APP_URL)
                    } else {
                        webView.reload()
                    }
                    true
                }

                else -> false
            }
        }
    }

    private fun renderAuthState() {
        val user = auth.currentUser
        if (user == null) {
            loginContainer.visibility = View.VISIBLE
            appContainer.visibility = View.GONE
        } else {
            loginContainer.visibility = View.GONE
            appContainer.visibility = View.VISIBLE
            tvUserEmail.text = user.email ?: user.uid
            updatePermissionUI()
            refreshActivityLog()
            if (!hasSmsPermissions()) {
                requestRuntimePermissions()
            } else if (scannedSms.isEmpty()) {
                scanLast3Days()
            }
        }
    }

    private fun hasSmsPermissions(): Boolean {
        val read = ContextCompat.checkSelfPermission(this, Manifest.permission.READ_SMS) ==
            PackageManager.PERMISSION_GRANTED
        val receive = ContextCompat.checkSelfPermission(this, Manifest.permission.RECEIVE_SMS) ==
            PackageManager.PERMISSION_GRANTED
        return read && receive
    }

    private fun requestRuntimePermissions() {
        val perms = mutableListOf(
            Manifest.permission.RECEIVE_SMS,
            Manifest.permission.READ_SMS,
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            perms.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        permissionLauncher.launch(perms.toTypedArray())
    }

    private fun updatePermissionUI() {
        if (hasSmsPermissions()) {
            tvStatus.text = "Auto-listening ON · New bank SMS alerts log automatically"
            tvStatus.setTextColor(ContextCompat.getColor(this, R.color.jade))
            btnGrantPermission.visibility = View.GONE
        } else {
            tvStatus.text = "SMS permission needed to read bank alerts automatically"
            tvStatus.setTextColor(ContextCompat.getColor(this, R.color.rose))
            btnGrantPermission.visibility = View.VISIBLE
        }
    }

    private fun refreshActivityLog() {
        val lines = ActivityLogStore.getLines(this)
        tvActivityLog.text = if (lines.isEmpty()) {
            "No background SMS events yet."
        } else {
            lines.take(8).joinToString("\n")
        }
    }

    private fun scanLast3Days() {
        progressScan.visibility = View.VISIBLE
        btnScan3Days.isEnabled = false
        lifecycleScope.launch {
            try {
                val loadedLoans = withContext(Dispatchers.IO) { FirestoreSync.fetchLoans() }
                loans = loadedLoans
                val found = withContext(Dispatchers.IO) {
                    SmsInboxScanner.scanLast3Days(this@MainActivity, loadedLoans)
                }
                scannedSms.clear()
                scannedSms.addAll(found)
                smsAdapter.notifyDataSetChanged()
                tvScanEmpty.visibility = if (found.isEmpty()) View.VISIBLE else View.GONE
                tvScanEmpty.text = if (found.isEmpty()) {
                    "No bank credit SMS alerts found in the last 3 days."
                } else {
                    ""
                }
            } catch (e: Exception) {
                Toast.makeText(this@MainActivity, "Scan error: ${e.message}", Toast.LENGTH_LONG).show()
            } finally {
                progressScan.visibility = View.GONE
                btnScan3Days.isEnabled = true
            }
        }
    }

    private fun autoLogMatchedItem(item: ParsedSms, position: Int) {
        val loan = loans.firstOrNull { it.id == item.matchedLoanId } ?: return
        lifecycleScope.launch {
            try {
                val learned = withContext(Dispatchers.IO) { FirestoreSync.assignAndLearn(loan, item) }
                val amtText = formatAmt(item.amount ?: 0.0)
                val msg = if (learned) {
                    "Logged $amtText → ${loan.borrowerName} (learned key)"
                } else {
                    "Logged $amtText → ${loan.borrowerName}"
                }
                ActivityLogStore.append(this@MainActivity, msg)
                Toast.makeText(this@MainActivity, msg, Toast.LENGTH_SHORT).show()
                if (position in scannedSms.indices) {
                    scannedSms[position] = item.copy(isDuplicate = true)
                    smsAdapter.notifyItemChanged(position)
                }
                refreshActivityLog()
            } catch (e: Exception) {
                Toast.makeText(this@MainActivity, "Save failed: ${e.message}", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun showAssignLoanDialog(item: ParsedSms, position: Int) {
        val activeLoans = loans.filter { it.status != "archived" }
        if (activeLoans.isEmpty()) {
            Toast.makeText(this, "Create a loan in the Ledger tab first.", Toast.LENGTH_SHORT).show()
            return
        }
        val labels = activeLoans.map {
            "${it.borrowerName} (${formatAmt(it.dailyInstallment)}/day)"
        }.toTypedArray()

        AlertDialog.Builder(this)
            .setTitle("Assign ${formatAmt(item.amount ?: 0.0)} & learn sender key")
            .setItems(labels) { _, which ->
                val selected = activeLoans[which]
                lifecycleScope.launch {
                    try {
                        val learned = withContext(Dispatchers.IO) {
                            FirestoreSync.assignAndLearn(selected, item)
                        }
                        val msg = if (learned) {
                            "Logged & learned key for ${selected.borrowerName}!"
                        } else {
                            "Logged for ${selected.borrowerName}!"
                        }
                        ActivityLogStore.append(this@MainActivity, msg)
                        Toast.makeText(this@MainActivity, msg, Toast.LENGTH_SHORT).show()
                        if (position in scannedSms.indices) {
                            scannedSms[position] = item.copy(
                                matchedLoanId = selected.id,
                                matchedBorrowerName = selected.borrowerName,
                                confidence = "high",
                                isDuplicate = true,
                            )
                            smsAdapter.notifyItemChanged(position)
                        }
                        refreshActivityLog()
                    } catch (e: Exception) {
                        Toast.makeText(this@MainActivity, "Save failed: ${e.message}", Toast.LENGTH_LONG).show()
                    }
                }
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun formatAmt(amount: Double): String =
        if (amount % 1.0 == 0.0) "₹${amount.toInt()}" else "₹$amount"

    private class SmsAdapter(
        private val items: List<ParsedSms>,
        private val onAssignClick: (ParsedSms, Int) -> Unit,
        private val onAutoLogClick: (ParsedSms, Int) -> Unit,
    ) : RecyclerView.Adapter<SmsAdapter.VH>() {

        class VH(view: View) : RecyclerView.ViewHolder(view) {
            val tvAmtDate: TextView = view.findViewById(R.id.tvAmtDate)
            val tvMatchInfo: TextView = view.findViewById(R.id.tvMatchInfo)
            val tvRawBody: TextView = view.findViewById(R.id.tvRawBody)
            val actionsRow: LinearLayout = view.findViewById(R.id.actionsRow)
            val btnLogNow: Button = view.findViewById(R.id.btnLogNow)
            val btnAssign: Button = view.findViewById(R.id.btnAssign)
        }

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
            val v = LayoutInflater.from(parent.context).inflate(R.layout.item_sms_row, parent, false)
            return VH(v)
        }

        override fun getItemCount(): Int = items.size

        override fun onBindViewHolder(holder: VH, position: Int) {
            val item = items[position]
            val amt = item.amount ?: 0.0
            val amtText = if (amt % 1.0 == 0.0) "₹${amt.toInt()}" else "₹$amt"
            holder.tvAmtDate.text = "$amtText  ·  ${item.date}"

            holder.tvMatchInfo.text = when {
                item.isDuplicate -> "Already logged (${item.matchedBorrowerName ?: "matched"})"
                item.matchedBorrowerName != null -> "Matched: ${item.matchedBorrowerName} (${item.reason})"
                item.extractedKeys.isNotEmpty() -> "Unmatched · Key: ${item.extractedKeys.first()}"
                else -> "Unmatched credit"
            }

            holder.tvRawBody.text = item.rawMessage

            if (item.isDuplicate) {
                holder.actionsRow.visibility = View.GONE
            } else {
                holder.actionsRow.visibility = View.VISIBLE
                holder.btnLogNow.visibility = if (item.matchedLoanId != null) View.VISIBLE else View.GONE
                holder.btnLogNow.setOnClickListener {
                    val pos = holder.bindingAdapterPosition
                    if (pos != RecyclerView.NO_POSITION) onAutoLogClick(items[pos], pos)
                }
                holder.btnAssign.text = if (item.matchedLoanId != null) "Change Loan" else "Assign & Learn Key"
                holder.btnAssign.setOnClickListener {
                    val pos = holder.bindingAdapterPosition
                    if (pos != RecyclerView.NO_POSITION) onAssignClick(items[pos], pos)
                }
            }
        }
    }
}
