package com.bloxy996.storesparks

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.widget.Button
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

// Launcher screen: gives the app a normal icon (some launchers hide widgets
// of apps that have none) and a place for the one-time setup: link the
// phone to the store, turn on the bubble. Plain views on purpose — no
// AppCompat/Material dependency for a few buttons.
class MainActivity : Activity() {
    private lateinit var status: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val pad = (24 * resources.displayMetrics.density).toInt()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(pad, pad, pad, pad)
        }
        root.addView(TextView(this).apply {
            text = getString(R.string.main_intro)
            textSize = 16f
            setPadding(0, 0, 0, pad / 2)
        })
        status = TextView(this).apply {
            textSize = 14f
            setPadding(0, 0, 0, pad)
        }
        root.addView(status)
        fun button(label: Int, action: () -> Unit) = root.addView(Button(this).apply {
            setText(label)
            setOnClickListener { action() }
        })
        button(R.string.main_link) {
            SparkQueue.expectLink(this)
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(SPARK_LINK_URL)))
        }
        button(R.string.main_accessibility) { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
        button(R.string.main_add_now) { startActivity(panelIntent()) }
        button(R.string.main_web_sheet) { startActivity(captureIntent()) }
        button(R.string.main_open_app) { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(SPARK_APP_URL))) }
        root.addView(CheckBox(this).apply {
            setText(R.string.main_show_bubble)
            isChecked = SparkQueue.prefs(this@MainActivity).getBoolean("showBubble", true)
            setOnCheckedChangeListener { _, on -> SparkQueue.prefs(this@MainActivity).edit().putBoolean("showBubble", on).apply() }
        })
        setContentView(ScrollView(this).apply { addView(root) })
    }

    override fun onResume() {
        super.onResume()
        val waiting = SparkQueue.waiting(this)
        status.text = when {
            SparkQueue.needsLink(this) && waiting > 0 -> getString(R.string.panel_status_unlinked_waiting, waiting)
            SparkQueue.needsLink(this) -> getString(R.string.panel_status_unlinked)
            waiting > 0 -> getString(R.string.main_status_waiting, waiting)
            else -> getString(R.string.main_status_linked)
        }
        if (waiting > 0) SparkQueue.flush(this)
    }
}
