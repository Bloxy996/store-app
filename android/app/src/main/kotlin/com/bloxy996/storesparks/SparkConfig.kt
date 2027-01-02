package com.bloxy996.storesparks

import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

// EDIT ME if you move hosts. SPARK_APP_URL is the usual site (with its server
// on the same address); SPARK_PAGES_URL is the GitHub Pages copy, used while
// the usual one is down. The stand-in server is BuildConfig.FALLBACK_API
// (build.gradle.kts).
const val SPARK_APP_URL = "https://store-app-blxy.vercel.app/"
const val SPARK_PAGES_URL = "https://bloxy996.github.io/store-app/"

// Calls `open` on the main thread with the site to show. Only an answer that
// says the usual one is down (402: paused) moves away from it, not being offline.
fun withAppUrl(open: (String) -> Unit) {
    thread {
        val down = try {
            val conn = URL(SPARK_APP_URL).openConnection() as HttpURLConnection
            conn.requestMethod = "HEAD"
            conn.connectTimeout = 4000
            conn.readTimeout = 4000
            conn.responseCode.also { conn.disconnect() }.let { it == 402 || it >= 500 }
        } catch (e: IOException) {
            false
        }
        Handler(Looper.getMainLooper()).post { open(if (down) SPARK_PAGES_URL else SPARK_APP_URL) }
    }
}

// The server a link may point the queue at must be reached over this.
const val SPARK_API_SCHEME = "https://"

// The native floating panel as its own small window: what the widget's add button, the
// tile and the launcher screen open. (The bubble shows the same panel as
// an overlay instead, see SparkAccessibilityService.)
fun Context.panelIntent(): Intent =
    Intent(this, SparkPanelActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

// The web capture sheet (Chrome).
fun Context.captureIntent(mode: String? = null): Intent =
    Intent(this, SparkCaptureActivity::class.java)
        .putExtra("sheetMode", mode)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
