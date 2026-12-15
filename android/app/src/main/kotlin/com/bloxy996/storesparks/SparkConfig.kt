package com.bloxy996.storesparks

import android.content.Context
import android.content.Intent

// EDIT ME if you move hosts. Must match where the PWA is deployed.
const val SPARK_APP_URL = "https://store-app-blxy.vercel.app/"

// `?embed=spark` renders only the web capture form (src/features/sparks/
// SparkQuickCapture.jsx): Find, edit and screenshots, in a Chrome sheet.
const val SPARK_CAPTURE_URL = "${SPARK_APP_URL}?embed=spark"

// `?link=phone` shows the one button that hands this app its key.
const val SPARK_LINK_URL = "${SPARK_APP_URL}?link=phone"

// The server a link may point the queue at must be reached over this.
const val SPARK_API_SCHEME = "https://"

// The native floating panel as its own small window: what the widget, the
// tile and the launcher screen open. (The bubble shows the same panel as
// an overlay instead, see SparkAccessibilityService.)
fun Context.panelIntent(): Intent =
    Intent(this, SparkPanelActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

// The web capture sheet (Chrome).
fun Context.captureIntent(): Intent =
    Intent(this, SparkCaptureActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
