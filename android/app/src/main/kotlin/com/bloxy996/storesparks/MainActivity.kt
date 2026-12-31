package com.bloxy996.storesparks

import android.app.Activity
import android.content.Intent
import android.content.SharedPreferences
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import java.text.DateFormat
import java.util.Date

// Launcher screen: gives the app a normal icon (some launchers hide widgets
// of apps that have none), the one-time setup, and the send queue with its
// progress and failures. Plain views on purpose — no AppCompat/Material
// dependency for a few buttons.
class MainActivity : Activity() {
    private lateinit var status: TextView
    private lateinit var queueTitle: TextView
    private lateinit var queueSummary: TextView
    private lateinit var queueBar: ProgressBar
    private lateinit var queueList: LinearLayout
    private lateinit var retry: Button
    private lateinit var showAll: Button
    private var showAllQueue = false
    private var watching: SharedPreferences.OnSharedPreferenceChangeListener? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val pad = (24 * resources.displayMetrics.density).toInt()
        val small = (8 * resources.displayMetrics.density).toInt()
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
            setPadding(0, 0, 0, small)
        }
        root.addView(status)

        queueTitle = TextView(this).apply {
            textSize = 15f
            typeface = Typeface.DEFAULT_BOLD
        }
        root.addView(queueTitle)
        queueSummary = TextView(this).apply {
            textSize = 13f
            setPadding(0, small / 2, 0, small / 2)
        }
        root.addView(queueSummary)
        queueBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            isIndeterminate = false
        }
        root.addView(queueBar, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        retry = Button(this).apply {
            setText(R.string.main_retry)
            setOnClickListener { SparkQueue.flush(this@MainActivity) }
        }
        root.addView(retry)
        queueList = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, small, 0, pad / 2)
        }
        root.addView(queueList)
        showAll = Button(this).apply {
            setOnClickListener {
                showAllQueue = !showAllQueue
                showQueue()
            }
        }
        root.addView(showAll)

        fun button(label: Int, action: () -> Unit) = root.addView(Button(this).apply {
            setText(label)
            setOnClickListener { action() }
        })
        button(R.string.main_link) {
            withAppUrl { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(SparkQueue.expectLink(this, it)))) }
        }
        button(R.string.main_accessibility) { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
        button(R.string.main_add_now) { startActivity(panelIntent()) }
        button(R.string.main_web_sheet) { startActivity(captureIntent()) }
        button(R.string.main_open_app) { withAppUrl { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(it))) } }
        button(R.string.main_image_utility) {
            withAppUrl { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("$it#/image-utility"))) }
        }
        root.addView(CheckBox(this).apply {
            setText(R.string.main_show_bubble)
            isChecked = SparkQueue.prefs(this@MainActivity).getBoolean("showBubble", true)
            setOnCheckedChangeListener { _, on -> SparkQueue.prefs(this@MainActivity).edit().putBoolean("showBubble", on).apply() }
        })
        setContentView(ScrollView(this).apply { addView(root) })
    }

    private fun showQueue() {
        val queue = SparkQueue.queued(this)
        val waiting = queue.length()
        val progress = SparkQueue.progress(this)
        status.text = when {
            SparkQueue.needsLink(this) && waiting > 0 -> getString(R.string.panel_status_unlinked_waiting, waiting)
            SparkQueue.needsLink(this) -> getString(R.string.panel_status_unlinked)
            waiting > 0 -> getString(R.string.main_status_waiting, waiting)
            else -> getString(R.string.main_status_linked)
        }

        val hasQueue = waiting > 0
        val show = hasQueue || progress.flushing
        queueTitle.visibility = if (show) View.VISIBLE else View.GONE
        queueSummary.visibility = if (show) View.VISIBLE else View.GONE
        queueBar.visibility = if (show) View.VISIBLE else View.GONE
        queueList.visibility = if (hasQueue) View.VISIBLE else View.GONE
        retry.visibility = if (hasQueue && !progress.flushing) View.VISIBLE else View.GONE
        if (!show) {
            showAll.visibility = View.GONE
            return
        }

        queueTitle.text = getString(R.string.main_queue_title, waiting)
        queueSummary.text = when {
            progress.flushing && progress.percent in 0..99 -> getString(R.string.main_queue_uploading, progress.percent)
            progress.flushing && progress.total > 0 -> getString(R.string.main_queue_progress, progress.done, progress.total)
            progress.flushing -> getString(R.string.main_queue_sending)
            progress.error.isNotEmpty() -> progress.error
            else -> getString(R.string.main_queue_waiting)
        }
        queueBar.isIndeterminate = progress.flushing && progress.total == 0
        if (progress.flushing && progress.percent in 0..99) {
            // Files dwarf the rest, so their size is the bar while they go up.
            queueBar.max = 100
            queueBar.progress = progress.percent
        } else if (progress.total > 0) {
            queueBar.max = progress.total
            queueBar.progress = progress.done.coerceAtMost(progress.total)
        } else {
            queueBar.max = 100
            queueBar.progress = 0
        }

        if (waiting <= 12) showAllQueue = false
        queueList.removeAllViews()
        val shown = if (showAllQueue) waiting else minOf(waiting, 12)
        for (i in 0 until shown) {
            val spark = queue.getJSONObject(i)
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(0, 6, 0, 8)
            }
            val caption = spark.optString("text").ifBlank { getString(R.string.main_queue_media_spark) }
            row.addView(TextView(this).apply {
                text = caption
                textSize = 14f
                maxLines = 2
            })
            val files = spark.optJSONArray("files")
            val kinds = mutableMapOf<String, Int>()
            if (files != null) for (j in 0 until files.length()) {
                val kind = files.getJSONObject(j).optString("kind")
                kinds[kind] = (kinds[kind] ?: 0) + 1
            }
            val (uploaded, totalFiles) = SparkQueue.fileCounts(spark)
            val state = when (spark.optString("sendState")) {
                "sending" -> getString(R.string.main_queue_state_sending)
                "failed" -> getString(R.string.main_queue_state_failed)
                else -> getString(R.string.main_queue_state_waiting)
            }
            val details = mutableListOf<String>()
            details += spark.optString("category").ifBlank { getString(R.string.main_queue_inbox) }
            details += DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(spark.optLong("createdAt")))
            if (totalFiles > 0) {
                details += kinds.entries.joinToString(", ") { (kind, count) -> "$count $kind" }
                details += getString(R.string.main_queue_files, uploaded, totalFiles)
            }
            details += state
            row.addView(TextView(this).apply {
                text = details.joinToString(" · ")
                textSize = 12f
                setTextColor(if (spark.optString("sendState") == "failed") Color.rgb(180, 40, 40) else Color.rgb(95, 95, 95))
            })
            val error = spark.optString("sendError")
            if (error.isNotEmpty()) row.addView(TextView(this).apply {
                text = error
                textSize = 12f
                setTextColor(Color.rgb(180, 40, 40))
            })
            queueList.addView(row)
        }
        val hidden = waiting - shown
        showAll.visibility = if (hidden > 0 || showAllQueue) View.VISIBLE else View.GONE
        showAll.text = if (showAllQueue) getString(R.string.main_queue_show_less) else getString(R.string.main_queue_show_all, hidden)
    }

    override fun onResume() {
        super.onResume()
        val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
            if (key in setOf("queue", "flushing", "flushDone", "flushTotal", "flushSent", "lastSendError", "needsLink")) runOnUiThread { showQueue() }
        }
        watching = listener
        SparkQueue.prefs(this).registerOnSharedPreferenceChangeListener(listener)
        SparkQueue.queuePrefs(this).registerOnSharedPreferenceChangeListener(listener)
        SparkQueue.progressPrefs(this).registerOnSharedPreferenceChangeListener(listener)
        showQueue()
        if (SparkQueue.waiting(this) > 0) SparkQueue.flush(this)
    }

    override fun onPause() {
        watching?.let {
            SparkQueue.prefs(this).unregisterOnSharedPreferenceChangeListener(it)
            SparkQueue.queuePrefs(this).unregisterOnSharedPreferenceChangeListener(it)
            SparkQueue.progressPrefs(this).unregisterOnSharedPreferenceChangeListener(it)
        }
        watching = null
        super.onPause()
    }
}
