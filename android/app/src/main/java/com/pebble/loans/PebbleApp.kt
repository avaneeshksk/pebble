package com.pebble.loans

import android.app.Application
import com.pebble.loans.sms.NotificationHelper

class PebbleApp : Application() {
    override fun onCreate() {
        super.onCreate()
        NotificationHelper.createChannels(this)
    }
}
