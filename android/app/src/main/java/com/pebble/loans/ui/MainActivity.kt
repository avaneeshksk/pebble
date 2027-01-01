package com.pebble.loans.ui

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.ListenerRegistration
import com.pebble.loans.BuildConfig
import com.pebble.loans.R
import com.pebble.loans.data.ActivityLogStore
import com.pebble.loans.data.FirestoreSync
import com.pebble.loans.model.Loan
import com.pebble.loans.model.ParsedSms
import com.pebble.loans.parser.SmsParser
import com.pebble.loans.sms.NotificationHelper
import com.pebble.loans.sms.SliceNotificationListener
import com.pebble.loans.sms.SmsInboxScanner
import kotlin.math.abs
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant

/**
 * Single-login Android host for Pebble:
 * - Native Firebase Email/Password login (authenticates background SMS receiver forever!)
 * - Full-screen WebView showing the Pebble Ledger with ZERO second login
 * - Real-time Firestore listener bridged directly into window.PebbleNative
 * - Auto-Sync controls & 3-day SMS inbox scanner appear inside the top SMS modal!
 */
class MainActivity : AppCompatActivity() {

    private lateinit var auth: FirebaseAuth
    private lateinit var db: FirebaseFirestore

    private lateinit var loginContainer: View
    private lateinit var webView: WebView

    private var loansListener: ListenerRegistration? = null
    private var prefsListener: ListenerRegistration? = null
    private var capitalListener: ListenerRegistration? = null
    @Volatile private var cachedLoansJson: String = "[]"
    @Volatile private var hasLoadedLoans = false
    @Volatile private var lastLoansError: String? = null
    @Volatile private var cachedPrefsJson: String = ""
    @Volatile private var cachedCapitalJson: String = ""
    @Volatile private var pageReady = false
    @Volatile private var pendingOpenSmsModal = false
    @Volatile private var pendingInstallApk: File? = null
    @Volatile private var isDownloadingUpdate = false

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) {
        pushSyncStateToWeb()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        // Ensure dark icons on light status/navigation bar and pad root away from system bars
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.isAppearanceLightStatusBars = true
        controller.isAppearanceLightNavigationBars = true
        val rootContainer = findViewById<View>(R.id.rootContainer)
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
            )
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
            WindowInsetsCompat.CONSUMED
        }

        auth = FirebaseAuth.getInstance()
        db = FirebaseFirestore.getInstance()

        loginContainer = findViewById(R.id.loginContainer)
        webView = findViewById(R.id.webView)

        pendingOpenSmsModal = intent?.getBooleanExtra(NotificationHelper.EXTRA_OPEN_SMS, false) == true

        setupWebView()
        setupLoginListeners()
        setupBackNavigation()
        renderAuthState()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.getBooleanExtra(NotificationHelper.EXTRA_OPEN_SMS, false)) {
            if (pageReady && auth.currentUser != null) {
                webView.evaluateJavascript("window.__pebbleOpenSmsModal && window.__pebbleOpenSmsModal();", null)
            } else {
                pendingOpenSmsModal = true
            }
        }
    }

    override fun onResume() {
        super.onResume()
        SliceNotificationListener.rebindIfNeeded(this)
        if (pageReady && auth.currentUser != null) {
            pushSyncStateToWeb()
        }
        val pending = pendingInstallApk
        if (pending != null && pending.exists() && packageManager.canRequestPackageInstalls()) {
            pendingInstallApk = null
            launchApkInstaller(pending)
        }
    }

    override fun onDestroy() {
        stopFirestoreListeners()
        super.onDestroy()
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
        webView.addJavascriptInterface(PebbleBridge(), "PebbleNative")
        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                pageReady = true
                replayStateToWeb()
            }
        }
    }

    private fun setupLoginListeners() {
        val etEmail = findViewById<EditText>(R.id.etEmail)
        val etPassword = findViewById<EditText>(R.id.etPassword)
        val tvLoginError = findViewById<TextView>(R.id.tvLoginError)
        val btnSignIn = findViewById<Button>(R.id.btnSignIn)

        btnSignIn.setOnClickListener {
            val email = etEmail.text.toString().trim()
            val password = etPassword.text.toString()
            if (email.isEmpty() || password.length < 6) {
                tvLoginError.text = "Enter email and password (min 6 chars)."
                return@setOnClickListener
            }
            tvLoginError.text = ""
            btnSignIn.isEnabled = false
            lifecycleScope.launch {
                try {
                    auth.signInWithEmailAndPassword(email, password).await()
                    renderAuthState()
                } catch (e: Exception) {
                    tvLoginError.text = e.message ?: "Sign-in failed."
                } finally {
                    btnSignIn.isEnabled = true
                }
            }
        }
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (webView.visibility == View.VISIBLE && webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        finish()
                    }
                }
            },
        )
    }

    private fun renderAuthState() {
        val user = auth.currentUser
        if (user == null) {
            stopFirestoreListeners()
            pageReady = false
            hasLoadedLoans = false
            lastLoansError = null
            cachedLoansJson = "[]"
            cachedPrefsJson = ""
            loginContainer.visibility = View.VISIBLE
            webView.visibility = View.GONE
        } else {
            loginContainer.visibility = View.GONE
            webView.visibility = View.VISIBLE
            startFirestoreListeners(user.uid)
            // Always load fresh cache-busting shell once on login so UI updates appear cleanly
            webView.loadUrl(BuildConfig.WEB_APP_URL)
            if (!hasSmsPermissions()) {
                requestRuntimePermissions()
            }
        }
    }

    private fun replayStateToWeb() {
        val err = lastLoansError
        if (hasLoadedLoans) {
            pushLoansToWeb(cachedLoansJson)
        } else if (!err.isNullOrBlank()) {
            pushLoansErrorToWeb(err)
        }
        if (cachedPrefsJson.isNotBlank()) pushPrefsToWeb(cachedPrefsJson)
        if (cachedCapitalJson.isNotBlank()) pushCapitalToWeb(cachedCapitalJson)
        pushSyncStateToWeb()
        if (pendingOpenSmsModal) {
            pendingOpenSmsModal = false
            runOnUiThread {
                webView.evaluateJavascript("window.__pebbleOpenSmsModal && window.__pebbleOpenSmsModal();", null)
            }
        }
    }

    private fun toJsonValue(value: Any?): Any = when (value) {
        null -> JSONObject.NULL
        is Map<*, *> -> JSONObject().apply {
            for ((k, v) in value) {
                if (k != null) put(k.toString(), toJsonValue(v))
            }
        }
        is List<*> -> JSONArray().apply {
            for (item in value) put(toJsonValue(item))
        }
        is Number, is Boolean, is String -> value
        else -> value.toString()
    }

    private fun snapshotToLoansJson(snapshot: com.google.firebase.firestore.QuerySnapshot): String {
        val arr = JSONArray()
        for (doc in snapshot.documents) {
            val data = doc.data ?: continue
            val obj = toJsonValue(data) as JSONObject
            if (!obj.has("id") || obj.optString("id").isBlank()) {
                obj.put("id", doc.id)
            }
            arr.put(obj)
        }
        return arr.toString()
    }

    private fun startFirestoreListeners(uid: String) {
        stopFirestoreListeners()
        hasLoadedLoans = false
        lastLoansError = null

        loansListener = db.collection("users").document(uid).collection("loans")
            .addSnapshotListener { snapshot, error ->
                if (error != null) {
                    val msg = error.message ?: "Unable to load loans."
                    lastLoansError = msg
                    if (pageReady && !hasLoadedLoans) {
                        pushLoansErrorToWeb(msg)
                    }
                    return@addSnapshotListener
                }
                if (snapshot == null) return@addSnapshotListener
                // Avoid flashing "Add your first loan" on a cold empty local cache before the server replies.
                if (snapshot.isEmpty && snapshot.metadata.isFromCache && !hasLoadedLoans) {
                    return@addSnapshotListener
                }
                cachedLoansJson = snapshotToLoansJson(snapshot)
                hasLoadedLoans = true
                lastLoansError = null
                if (pageReady) pushLoansToWeb(cachedLoansJson)
            }

        prefsListener = db.collection("users").document(uid)
            .collection("settings").document("preferences")
            .addSnapshotListener { snap, error ->
                if (error != null || snap == null || !snap.exists()) return@addSnapshotListener
                val data = snap.data ?: return@addSnapshotListener
                cachedPrefsJson = (toJsonValue(data) as JSONObject).toString()
                if (pageReady) pushPrefsToWeb(cachedPrefsJson)
            }

        capitalListener = db.collection("users").document(uid)
            .collection("settings").document("capital")
            .addSnapshotListener { snap, error ->
                if (error != null || snap == null || !snap.exists()) return@addSnapshotListener
                val data = snap.data ?: return@addSnapshotListener
                cachedCapitalJson = (toJsonValue(data) as JSONObject).toString()
                if (pageReady) pushCapitalToWeb(cachedCapitalJson)
            }
    }

    private fun stopFirestoreListeners() {
        loansListener?.remove()
        loansListener = null
        prefsListener?.remove()
        prefsListener = null
        capitalListener?.remove()
        capitalListener = null
    }

    private fun pushLoansToWeb(json: String) {
        val escaped = JSONObject.quote(json)
        runOnUiThread {
            webView.evaluateJavascript("window.__pebbleOnLoans && window.__pebbleOnLoans($escaped);", null)
        }
    }

    private fun pushLoansErrorToWeb(message: String) {
        val escaped = JSONObject.quote(message)
        runOnUiThread {
            webView.evaluateJavascript("window.__pebbleOnLoansError && window.__pebbleOnLoansError($escaped);", null)
        }
    }

    private fun pushPrefsToWeb(json: String) {
        val escaped = JSONObject.quote(json)
        runOnUiThread {
            webView.evaluateJavascript("window.__pebbleOnPrefs && window.__pebbleOnPrefs($escaped);", null)
        }
    }

    private fun pushCapitalToWeb(json: String) {
        val escaped = JSONObject.quote(json)
        runOnUiThread {
            webView.evaluateJavascript("window.__pebbleOnCapital && window.__pebbleOnCapital($escaped);", null)
        }
    }

    private fun pushSyncStateToWeb() {
        val escaped = JSONObject.quote(buildAutoSyncStateJson())
        runOnUiThread {
            webView.evaluateJavascript("window.__pebbleOnSyncState && window.__pebbleOnSyncState($escaped);", null)
        }
    }

    private fun pushToastToWeb(message: String, tone: String = "error") {
        val m = JSONObject.quote(message)
        val t = JSONObject.quote(tone)
        runOnUiThread {
            webView.evaluateJavascript("window.__pebbleOnToast && window.__pebbleOnToast($m, $t);", null)
        }
    }

    private fun pushUpdateStatusToWeb(state: String, progress: Int = 0, message: String = "") {
        val payload = JSONObject().apply {
            put("state", state)
            put("progress", progress.coerceIn(0, 100))
            put("message", message)
        }.toString()
        val escaped = JSONObject.quote(payload)
        runOnUiThread {
            webView.evaluateJavascript("window.__pebbleOnUpdateStatus && window.__pebbleOnUpdateStatus($escaped);", null)
        }
    }

    private fun openHttpsWithRedirects(initialUrl: String): HttpURLConnection {
        var currentUrl = initialUrl
        repeat(6) {
            val parsed = URL(currentUrl)
            if (!parsed.protocol.equals("https", ignoreCase = true)) {
                throw SecurityException("Only HTTPS update downloads are allowed.")
            }
            val conn = (parsed.openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15000
                readTimeout = 30000
                setRequestProperty("User-Agent", "PebbleAndroid/${BuildConfig.VERSION_NAME}")
            }
            val code = conn.responseCode
            if (code in listOf(
                    HttpURLConnection.HTTP_MOVED_PERM,
                    HttpURLConnection.HTTP_MOVED_TEMP,
                    HttpURLConnection.HTTP_SEE_OTHER,
                    307,
                    308,
                )
            ) {
                val location = conn.getHeaderField("Location")
                conn.disconnect()
                if (location.isNullOrBlank()) throw IllegalStateException("Redirect missing Location header.")
                currentUrl = URL(parsed, location).toString()
            } else {
                if (code !in 200..299) {
                    conn.disconnect()
                    throw IllegalStateException("Download failed (HTTP $code).")
                }
                return conn
            }
        }
        throw IllegalStateException("Too many redirects while downloading update.")
    }

    private fun launchApkInstaller(apkFile: File) {
        runOnUiThread {
            if (!packageManager.canRequestPackageInstalls()) {
                pendingInstallApk = apkFile
                pushUpdateStatusToWeb(
                    state = "needs_permission",
                    progress = 100,
                    message = "Allow 'Install unknown apps' for Pebble, then return to finish updating.",
                )
                try {
                    val permIntent = Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:$packageName"),
                    )
                    startActivity(permIntent)
                } catch (_: Exception) {
                    val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                        data = Uri.fromParts("package", packageName, null)
                    }
                    startActivity(intent)
                }
                return@runOnUiThread
            }
            try {
                val apkUri = FileProvider.getUriForFile(
                    this,
                    "$packageName.fileprovider",
                    apkFile,
                )
                val installIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(apkUri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                pushUpdateStatusToWeb(state = "installing", progress = 100, message = "Opening installer...")
                startActivity(installIntent)
            } catch (e: Exception) {
                pushUpdateStatusToWeb(
                    state = "error",
                    progress = 0,
                    message = e.message ?: "Could not launch installer.",
                )
            }
        }
    }

    private fun buildAutoSyncStateJson(): String {
        val user = auth.currentUser
        val logArr = JSONArray()
        for (line in ActivityLogStore.getLines(this).take(25)) {
            logArr.put(line)
        }
        val hasNotif = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
        return JSONObject().apply {
            put("hasSmsPermission", hasSmsPermissions())
            put("hasNotificationPermission", hasNotif)
            put("hasNotificationListenerAccess", SliceNotificationListener.isEnabled(this@MainActivity))
            put("userEmail", user?.email ?: "")
            put("userUid", user?.uid ?: "")
            put("activityLog", logArr)
        }.toString()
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

    private fun jsonObjectToLoan(obj: JSONObject): Loan {
        val keywords = mutableListOf<String>()
        val kwArr = obj.optJSONArray("matchKeywords")
        if (kwArr != null) {
            for (i in 0 until kwArr.length()) {
                keywords.add(kwArr.optString(i))
            }
        }
        val payments = mutableListOf<com.pebble.loans.model.PaymentEntry>()
        val payArr = obj.optJSONArray("payments")
        if (payArr != null) {
            for (i in 0 until payArr.length()) {
                val p = payArr.optJSONObject(i) ?: continue
                payments.add(
                    com.pebble.loans.model.PaymentEntry(
                        id = p.optString("id"),
                        date = p.optString("date"),
                        amount = p.optDouble("amount", 0.0),
                        status = p.optString("status", "paid"),
                        source = p.optString("source", "manual"),
                        ref = p.optString("ref", ""),
                        note = p.optString("note", ""),
                        rawMessage = p.optString("rawMessage", ""),
                        createdAt = p.optString("createdAt", Instant.now().toString()),
                        convertedTag = p.optString("convertedTag", "").let { if (it == "C" || it == "L") it else "" },
                        convertedInfo = p.optString("convertedInfo", ""),
                    ),
                )
            }
        }
        return Loan(
            id = obj.optString("id"),
            borrowerName = obj.optString("borrowerName"),
            businessName = obj.optString("businessName"),
            phone = obj.optString("phone"),
            notes = obj.optString("notes"),
            principal = obj.optDouble("principal", 0.0),
            totalRepayable = obj.optDouble("totalRepayable", 0.0),
            dailyInstallment = obj.optDouble("dailyInstallment", 1.0),
            tenureDays = obj.optInt("tenureDays", 1),
            disbursedDate = obj.optString("disbursedDate", ""),
            startDate = obj.optString("startDate"),
            allowedMissedPerMonth = obj.optInt("allowedMissedPerMonth", 3),
            graceBonusDays = obj.optInt("graceBonusDays", 0),
            matchKeywords = keywords,
            cutoffTime = obj.optString("cutoffTime", ""),
            payments = payments,
            status = obj.optString("status", "active"),
            createdAt = obj.optString("createdAt", Instant.now().toString()),
            updatedAt = Instant.now().toString(),
        )
    }

    inner class PebbleBridge {

        @JavascriptInterface
        fun getUserJson(): String {
            val u = auth.currentUser ?: return ""
            return JSONObject().apply {
                put("uid", u.uid)
                put("email", u.email ?: u.uid)
            }.toString()
        }

        @JavascriptInterface
        fun getAutoSyncStateJson(): String = buildAutoSyncStateJson()

        @JavascriptInterface
        fun getCachedLoansJson(): String = if (hasLoadedLoans) cachedLoansJson else ""

        @JavascriptInterface
        fun getCachedPrefsJson(): String = cachedPrefsJson

        @JavascriptInterface
        fun getCachedCapitalJson(): String = cachedCapitalJson

        @JavascriptInterface
        fun onWebReady() {
            runOnUiThread {
                pageReady = true
                replayStateToWeb()
            }
        }

        @JavascriptInterface
        fun refreshLoans() {
            val uid = auth.currentUser?.uid ?: return
            lifecycleScope.launch(Dispatchers.IO) {
                try {
                    val snapshot = db.collection("users").document(uid)
                        .collection("loans").get().await()
                    cachedLoansJson = snapshotToLoansJson(snapshot)
                    hasLoadedLoans = true
                    lastLoansError = null
                    pushLoansToWeb(cachedLoansJson)
                } catch (e: Exception) {
                    val msg = e.message ?: "Unable to load loans."
                    lastLoansError = msg
                    if (!hasLoadedLoans) {
                        pushLoansErrorToWeb(msg)
                    } else {
                        pushToastToWeb("Could not refresh loans: $msg")
                    }
                }
            }
        }

        @JavascriptInterface
        fun getAppVersionJson(): String = JSONObject().apply {
            put("versionCode", BuildConfig.VERSION_CODE)
            put("versionName", BuildConfig.VERSION_NAME)
        }.toString()

        @JavascriptInterface
        fun downloadAndInstallUpdate(apkUrl: String) {
            if (!apkUrl.startsWith("https://github.com/avaneeshksk/pebble/releases/")) {
                pushUpdateStatusToWeb("error", 0, "Invalid update source URL.")
                return
            }
            if (isDownloadingUpdate) return
            isDownloadingUpdate = true
            pushUpdateStatusToWeb("downloading", 0, "Starting download...")
            lifecycleScope.launch(Dispatchers.IO) {
                var conn: HttpURLConnection? = null
                try {
                    val updatesDir = File(cacheDir, "updates").apply { mkdirs() }
                    val tmpFile = File(updatesDir, "pebble-update.apk.tmp")
                    val targetFile = File(updatesDir, "pebble-update.apk")
                    if (tmpFile.exists()) tmpFile.delete()

                    conn = openHttpsWithRedirects(apkUrl)
                    val totalBytes = conn.contentLengthLong
                    var downloaded = 0L
                    var lastReportedPct = -1

                    conn.inputStream.use { input ->
                        tmpFile.outputStream().use { output ->
                            val buffer = ByteArray(16 * 1024)
                            while (true) {
                                val read = input.read(buffer)
                                if (read <= 0) break
                                output.write(buffer, 0, read)
                                downloaded += read
                                if (totalBytes > 0) {
                                    val pct = ((downloaded * 100L) / totalBytes).toInt().coerceIn(0, 99)
                                    if (pct != lastReportedPct && (pct % 5 == 0 || pct == 99)) {
                                        lastReportedPct = pct
                                        pushUpdateStatusToWeb("downloading", pct, "Downloading... $pct%")
                                    }
                                }
                            }
                        }
                    }

                    if (tmpFile.length() < 100_000L) {
                        tmpFile.delete()
                        throw IllegalStateException("Downloaded update file is incomplete.")
                    }
                    if (targetFile.exists()) targetFile.delete()
                    if (!tmpFile.renameTo(targetFile)) {
                        tmpFile.copyTo(targetFile, overwrite = true)
                        tmpFile.delete()
                    }
                    launchApkInstaller(targetFile)
                } catch (e: Exception) {
                    pushUpdateStatusToWeb(
                        state = "error",
                        progress = 0,
                        message = e.message ?: "Update download failed.",
                    )
                } finally {
                    conn?.disconnect()
                    isDownloadingUpdate = false
                }
            }
        }

        @JavascriptInterface
        fun requestSmsPermissions() {
            runOnUiThread { this@MainActivity.requestRuntimePermissions() }
        }

        @JavascriptInterface
        fun openBatterySettings() {
            runOnUiThread {
                try {
                    startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                } catch (_: Exception) {
                    openAppSettings()
                }
            }
        }

        @JavascriptInterface
        fun openAppSettings() {
            runOnUiThread {
                val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.fromParts("package", packageName, null)
                }
                startActivity(intent)
            }
        }

        @JavascriptInterface
        fun openNotificationAccessSettings() {
            runOnUiThread {
                try {
                    startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
                } catch (_: Exception) {
                    openAppSettings()
                }
            }
        }

        @JavascriptInterface
        fun scanLast3DaysAsync() {
            val fromIso = java.time.LocalDate.now().minusDays(2).toString()
            scanFromDateAsync(fromIso)
        }

        @JavascriptInterface
        fun scanFromDateAsync(fromDateIso: String) {
            val readSmsOk = ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.READ_SMS) ==
                PackageManager.PERMISSION_GRANTED
            val notifOk = SliceNotificationListener.isEnabled(this@MainActivity)
            if (!readSmsOk && !notifOk) {
                val err = JSONObject.quote("Grant SMS or Notification Access permission first.")
                runOnUiThread {
                    webView.evaluateJavascript("window.__pebbleOnScanError && window.__pebbleOnScanError($err);", null)
                }
                return
            }
            val startOfFromMs = SmsInboxScanner.parseStartOfDayMs(fromDateIso)
            lifecycleScope.launch {
                try {
                    if (notifOk && SliceNotificationListener.instance == null) {
                        SliceNotificationListener.rebindIfNeeded(this@MainActivity)
                        delay(600L)
                    }
                    val loans = withContext(Dispatchers.IO) { FirestoreSync.fetchLoans() }
                    val globalCutoff = withContext(Dispatchers.IO) { FirestoreSync.fetchGlobalCutoffTime() }
                    val smsItems = if (readSmsOk) {
                        withContext(Dispatchers.IO) {
                            SmsInboxScanner.scanFromDate(this@MainActivity, fromDateIso, loans, globalCutoff)
                        }
                    } else {
                        emptyList()
                    }
                    val sliceItems = if (notifOk) {
                        withContext(Dispatchers.IO) {
                            val active = SliceNotificationListener.instance?.getActiveSliceAlerts().orEmpty()
                            val parsedList = mutableListOf<ParsedSms>()
                            for (alert in active) {
                                if (startOfFromMs != null && alert.timestampMs < startOfFromMs) continue
                                val parsed = SmsParser.parse(alert.body, "slice", alert.timestampMs, loans, globalCutoff)
                                if (SmsParser.isLikelyCreditSms(parsed)) {
                                    parsedList.add(parsed)
                                } else if (alert.body.contains(Regex("₹|rs\\.?|inr", RegexOption.IGNORE_CASE))) {
                                    val snippet = alert.body.replace(Regex("[\\s\\u00A0]+"), " ").trim().take(72)
                                    val existing = ActivityLogStore.getLines(this@MainActivity)
                                    if (existing.none { it.contains(snippet) }) {
                                        ActivityLogStore.append(this@MainActivity, "Unparsed slice: $snippet")
                                    }
                                }
                            }
                            parsedList
                        }
                    } else {
                        emptyList()
                    }
                    // Keep SMS results preferred; include slice drawer alerts that aren't already represented.
                    val items = mutableListOf<ParsedSms>().apply {
                        addAll(smsItems)
                        for (s in sliceItems) {
                            val amt = s.amount ?: continue
                            val alreadyInSms = smsItems.any { sms ->
                                val smsAmt = sms.amount ?: return@any false
                                sms.date == s.date &&
                                    abs(smsAmt - amt) < 0.01 &&
                                    ((sms.matchedLoanId != null && sms.matchedLoanId == s.matchedLoanId) ||
                                        (sms.ref.length >= 6 && sms.ref.equals(s.ref, ignoreCase = true)) ||
                                        (sms.vpaHint.isNotBlank() && sms.vpaHint.equals(s.vpaHint, ignoreCase = true)) ||
                                        (sms.senderHint.length >= 3 && s.senderHint.length >= 3 &&
                                            (sms.senderHint.contains(s.senderHint, ignoreCase = true) ||
                                                s.senderHint.contains(sms.senderHint, ignoreCase = true))))
                            }
                            if (!alreadyInSms) add(s)
                        }
                    }.sortedByDescending { it.timestampMs }
                    val arr = JSONArray()
                    for (it in items) {
                        val keysArr = JSONArray()
                        for (k in it.extractedKeys) keysArr.put(k)
                        arr.put(
                            JSONObject().apply {
                                put("rawMessage", it.rawMessage)
                                put("senderAddress", it.senderAddress)
                                put("direction", it.direction)
                                put("amount", it.amount ?: JSONObject.NULL)
                                put("date", it.date)
                                put("ref", it.ref)
                                put("vpaHint", it.vpaHint)
                                put("senderHint", it.senderHint)
                                put("extractedKeys", keysArr)
                                put("matchedLoanId", it.matchedLoanId ?: JSONObject.NULL)
                                put("matchedBorrowerName", it.matchedBorrowerName ?: JSONObject.NULL)
                                put("confidence", it.confidence)
                                put("reason", it.reason)
                                put("isDuplicate", it.isDuplicate)
                                put("timestampMs", it.timestampMs)
                            },
                        )
                    }
                    pushSyncStateToWeb()
                    val escaped = JSONObject.quote(arr.toString())
                    runOnUiThread {
                        webView.evaluateJavascript("window.__pebbleOnScanResult && window.__pebbleOnScanResult($escaped);", null)
                    }
                } catch (e: Exception) {
                    val err = JSONObject.quote(e.message ?: "Scan failed.")
                    runOnUiThread {
                        webView.evaluateJavascript("window.__pebbleOnScanError && window.__pebbleOnScanError($err);", null)
                    }
                }
            }
        }

        @JavascriptInterface
        fun upsertLoan(loanJson: String) {
            val uid = auth.currentUser?.uid ?: return
            lifecycleScope.launch(Dispatchers.IO) {
                try {
                    val loan = jsonObjectToLoan(JSONObject(loanJson))
                    db.collection("users").document(uid)
                        .collection("loans").document(loan.id)
                        .set(loan.toFirestoreMap())
                        .await()
                } catch (e: Exception) {
                    pushToastToWeb("Could not save changes. Please try again.")
                }
            }
        }

        @JavascriptInterface
        fun batchUpsertLoans(loansJson: String) {
            val uid = auth.currentUser?.uid ?: return
            lifecycleScope.launch(Dispatchers.IO) {
                try {
                    val arr = JSONArray(loansJson)
                    val batch = db.batch()
                    for (i in 0 until arr.length()) {
                        val loan = jsonObjectToLoan(arr.getJSONObject(i))
                        val ref = db.collection("users").document(uid).collection("loans").document(loan.id)
                        batch.set(ref, loan.toFirestoreMap())
                    }
                    batch.commit().await()
                } catch (e: Exception) {
                    pushToastToWeb("Could not save changes. Please try again.")
                }
            }
        }

        @JavascriptInterface
        fun deleteLoan(loanId: String) {
            val uid = auth.currentUser?.uid ?: return
            lifecycleScope.launch(Dispatchers.IO) {
                try {
                    db.collection("users").document(uid)
                        .collection("loans").document(loanId)
                        .delete()
                        .await()
                } catch (e: Exception) {
                    pushToastToWeb("Could not delete loan. Please try again.")
                }
            }
        }

        @JavascriptInterface
        fun savePreferences(prefsJson: String) {
            val uid = auth.currentUser?.uid ?: return
            lifecycleScope.launch(Dispatchers.IO) {
                try {
                    val obj = JSONObject(prefsJson)
                    val data = mapOf<String, Any>(
                        "currencySymbol" to obj.optString("currencySymbol", "₹").take(5),
                        "defaultAllowedMissedPerMonth" to obj.optInt("defaultAllowedMissedPerMonth", 3).coerceIn(0, 31),
                        "cutoffTime" to obj.optString("cutoffTime", "same_24").ifBlank { "same_24" },
                        "updatedAt" to Instant.now().toString(),
                    )
                    db.collection("users").document(uid)
                        .collection("settings").document("preferences")
                        .set(data)
                        .await()
                } catch (e: Exception) {
                    pushToastToWeb("Could not save settings. Please try again.")
                }
            }
        }

        private fun jsonValueToFirestore(value: Any?): Any? = when (value) {
            null, JSONObject.NULL -> null
            is JSONObject -> {
                val map = mutableMapOf<String, Any?>()
                val keys = value.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    map[k] = jsonValueToFirestore(value.opt(k))
                }
                map
            }
            is JSONArray -> {
                val list = mutableListOf<Any?>()
                for (i in 0 until value.length()) {
                    list.add(jsonValueToFirestore(value.opt(i)))
                }
                list
            }
            else -> value
        }

        @JavascriptInterface
        fun saveCapitalPool(capitalJson: String) {
            val uid = auth.currentUser?.uid ?: return
            lifecycleScope.launch(Dispatchers.IO) {
                try {
                    val obj = JSONObject(capitalJson)
                    val sourcesArr = obj.optJSONArray("sources") ?: JSONArray()
                    val expensesArr = obj.optJSONArray("expenses") ?: JSONArray()
                    val nowIso = Instant.now().toString()
                    val data = mapOf<String, Any>(
                        "sources" to (jsonValueToFirestore(sourcesArr) as List<*>),
                        "expenses" to (jsonValueToFirestore(expensesArr) as List<*>),
                        "updatedAt" to nowIso,
                    )
                    db.collection("users").document(uid)
                        .collection("settings").document("capital")
                        .set(data)
                        .await()
                    cachedCapitalJson = JSONObject().apply {
                        put("sources", sourcesArr)
                        put("expenses", expensesArr)
                        put("updatedAt", nowIso)
                    }.toString()
                } catch (e: Exception) {
                    pushToastToWeb("Could not save Capital Pool. Please try again.")
                }
            }
        }

        @JavascriptInterface
        fun setPushWorkerUrl(url: String) {
            com.pebble.loans.sms.PushNotifier.setWorkerUrl(this@MainActivity, url)
        }

        @JavascriptInterface
        fun getPushWorkerUrl(): String {
            return com.pebble.loans.sms.PushNotifier.getWorkerUrl(this@MainActivity)
        }

        @JavascriptInterface
        fun signOut() {
            runOnUiThread {
                auth.signOut()
                renderAuthState()
            }
        }
    }
}
