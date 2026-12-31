package com.bloxy996.storesparks

import android.app.Activity
import android.content.Intent
import android.content.SharedPreferences
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import java.text.DateFormat
import java.util.Date

private const val APP_BG = 0xFF1A1A1E.toInt()
private const val CARD_BG = 0xFF262626.toInt()
private const val FIELD_BG = 0xFF1E1E1E.toInt()
private const val BORDER = 0xFF3A3A3A.toInt()
private const val TEXT = 0xFFDCDCDC.toInt()
private const val TEXT_MUTED = 0xFF999999.toInt()
private const val PRIMARY = 0xFFE8E8E8.toInt()
private const val PRIMARY_TEXT = 0xFF171717.toInt()

// Launcher screen: one compact dashboard for capture, setup and the send
// queue. Plain views on purpose — no AppCompat/Material dependency.
class MainActivity : Activity() {
    private lateinit var status: TextView
    private lateinit var bubbleState: TextView
    private lateinit var queueCard: LinearLayout
    private lateinit var queueTitle: TextView
    private lateinit var queueSummary: TextView
    private lateinit var queueBar: ProgressBar
    private lateinit var queueList: LinearLayout
    private lateinit var retry: TextView
    private lateinit var showAll: TextView
    private var showAllQueue = false
    private var watching: SharedPreferences.OnSharedPreferenceChangeListener? = null

    private fun px(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun box(color: Int, stroke: Int? = null, radiusDp: Float = 10f) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = radiusDp * resources.displayMetrics.density
        if (stroke != null) setStroke(px(1), stroke)
    }

    private fun actionButton(label: Int, primary: Boolean = false, compact: Boolean = false, action: () -> Unit) = TextView(this).apply {
        setText(label)
        textSize = if (compact) 12.5f else 14f
        typeface = if (primary) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
        gravity = Gravity.CENTER
        minHeight = px(if (compact) 34 else if (primary) 48 else 40)
        setPadding(px(if (compact) 10 else 14), 0, px(if (compact) 10 else 14), 0)
        setTextColor(if (primary) PRIMARY_TEXT else TEXT)
        val radius = if (primary) 12f else 9f
        val fill = if (primary) PRIMARY else FIELD_BG
        val stroke = if (primary) null else BORDER
        background = RippleDrawable(
            ColorStateList.valueOf(if (primary) 0x22000000 else 0x22FFFFFF),
            box(fill, stroke, radius),
            box(fill, stroke, radius)
        )
        isClickable = true
        isFocusable = true
        setOnClickListener { action() }
    }

    private fun sectionLabel(label: String) = TextView(this).apply {
        text = label
        textSize = 12f
        typeface = Typeface.DEFAULT_BOLD
        setTextColor(TEXT_MUTED)
        letterSpacing = 0.04f
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val pad = px(20)
        val gap = px(12)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, px(18), pad, pad)
            setBackgroundColor(APP_BG)
        }

        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        header.addView(ImageView(this).apply {
            setImageResource(R.drawable.ic_spark)
            setPadding(px(8), px(8), px(8), px(8))
            background = box(CARD_BG, BORDER, 14f)
            contentDescription = getString(R.string.app_name)
        }, LinearLayout.LayoutParams(px(44), px(44)))
        val titles = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(px(12), 0, 0, 0)
        }
        titles.addView(TextView(this).apply {
            text = getString(R.string.app_name)
            textSize = 21f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(TEXT)
        })
        titles.addView(TextView(this).apply {
            text = getString(R.string.main_intro)
            textSize = 13.5f
            setTextColor(TEXT_MUTED)
            setLineSpacing(0f, 1.12f)
        })
        header.addView(titles, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(header)

        status = TextView(this).apply {
            textSize = 13f
            setTextColor(TEXT_MUTED)
        }
        root.addView(status, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = px(14) })

        root.addView(actionButton(R.string.main_add_now, primary = true) { startActivity(panelIntent()) },
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = px(10) })

        root.addView(sectionLabel(getString(R.string.main_setup)), LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = px(18) })
        val setup = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        setup.addView(actionButton(R.string.main_link, compact = true) {
            withAppUrl { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(SparkQueue.expectLink(this, it)))) }
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = px(8) })
        setup.addView(actionButton(R.string.main_accessibility, compact = true) {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(setup, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = px(8) })

        fun bubbleOn() = SparkQueue.prefs(this).getBoolean("showBubble", true)
        fun refreshBubble() {
            bubbleState.text = getString(if (bubbleOn()) R.string.main_on else R.string.main_off)
            bubbleState.setTextColor(if (bubbleOn()) TEXT else TEXT_MUTED)
        }
        val bubbleRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = box(CARD_BG, BORDER, 10f)
            setPadding(px(12), px(4), px(8), px(4))
            isClickable = true
            isFocusable = true
        }
        bubbleRow.addView(TextView(this).apply {
            setText(R.string.main_show_bubble)
            textSize = 13.5f
            setTextColor(TEXT)
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        bubbleState = TextView(this).apply {
            textSize = 12f
            gravity = Gravity.CENTER
            minHeight = px(28)
            setPadding(px(10), 0, px(10), 0)
            background = box(FIELD_BG, BORDER, 8f)
        }
        bubbleRow.addView(bubbleState)
        bubbleRow.setOnClickListener {
            SparkQueue.prefs(this).edit().putBoolean("showBubble", !bubbleOn()).apply()
            refreshBubble()
        }
        root.addView(bubbleRow, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = px(8) })
        refreshBubble()

        queueCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = box(CARD_BG, BORDER, 12f)
            setPadding(px(12), px(10), px(12), px(12))
        }
        queueTitle = TextView(this).apply {
            textSize = 14.5f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(TEXT)
        }
        queueCard.addView(queueTitle)
        queueSummary = TextView(this).apply {
            textSize = 12.5f
            setTextColor(TEXT_MUTED)
            setPadding(0, px(2), 0, px(6))
        }
        queueCard.addView(queueSummary)
        queueBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            isIndeterminate = false
            progressTintList = ColorStateList.valueOf(TEXT)
            progressBackgroundTintList = ColorStateList.valueOf(BORDER)
        }
        queueCard.addView(queueBar, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        retry = actionButton(R.string.main_retry, compact = true) { SparkQueue.flush(this@MainActivity) }
        queueCard.addView(retry, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = px(8) })
        queueList = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, px(8), 0, 0)
        }
        queueCard.addView(queueList)
        showAll = actionButton(R.string.main_queue_show_less, compact = true) {
            showAllQueue = !showAllQueue
            showQueue()
        }
        queueCard.addView(showAll, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = px(8) })
        root.addView(queueCard, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = gap })

        root.addView(sectionLabel(getString(R.string.main_more)), LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = px(16) })
        val more = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        fun moreButton(label: Int, action: () -> Unit) {
            more.addView(actionButton(label, compact = true, action = action), LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { marginEnd = px(8) })
        }
        moreButton(R.string.main_web_sheet) { startActivity(captureIntent()) }
        moreButton(R.string.main_open_app) { withAppUrl { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(it))) } }
        moreButton(R.string.main_image_utility) {
            withAppUrl { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("$it#/image-utility"))) }
        }
        root.addView(HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            addView(more)
        }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = px(8) })

        setContentView(ScrollView(this).apply {
            setBackgroundColor(APP_BG)
            addView(root)
        })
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
        queueCard.visibility = if (show) View.VISIBLE else View.GONE
        queueList.visibility = if (hasQueue) View.VISIBLE else View.GONE
        retry.visibility = if (hasQueue && !progress.flushing) View.VISIBLE else View.GONE
        if (!show) return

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
                background = box(FIELD_BG, BORDER, 8f)
                setPadding(px(10), px(8), px(10), px(8))
            }
            val caption = spark.optString("text").ifBlank { getString(R.string.main_queue_media_spark) }
            row.addView(TextView(this).apply {
                text = caption
                textSize = 13.5f
                maxLines = 2
                setTextColor(TEXT)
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
                setTextColor(if (spark.optString("sendState") == "failed") TEXT else TEXT_MUTED)
                setPadding(0, px(3), 0, 0)
            })
            val error = spark.optString("sendError")
            if (error.isNotEmpty()) row.addView(TextView(this).apply {
                text = error
                textSize = 12f
                setTextColor(TEXT_MUTED)
                setPadding(0, px(2), 0, 0)
            })
            queueList.addView(row, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(6) })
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
