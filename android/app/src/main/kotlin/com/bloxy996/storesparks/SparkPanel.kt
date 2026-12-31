package com.bloxy996.storesparks

import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.content.SharedPreferences
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.CheckBox
import android.widget.EditText
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

// ---------------------------------------------------------------------------
// The floating capture panel: text, a category, tags, and Save.
// Plain views built in code, so the
// same panel works as an accessibility overlay (the bubble) and inside
// SparkPanelActivity (widget, tile, launcher) with no layout inflation or
// AppCompat. Greys match src/styles/theme.css.
//
// Under them: Photo, Screenshot, File, Record and Phone sound, which attach
// a picture or a clip to the draft (SparkMediaActivity, SparkRecordService,
// the accessibility service's screenshot). With something attached, Save
// makes one image or audio spark and the text is its caption.
//
// What is typed is kept as a draft, so closing the panel loses nothing.
// Dragging its top bar moves it; panelOffset keeps it on the screen.
// ---------------------------------------------------------------------------
private const val BG = 0xFF262626.toInt()
private const val BG_FIELD = 0xFF1E1E1E.toInt()
private const val BORDER = 0xFF3A3A3A.toInt()
private const val TEXT = 0xFFDCDCDC.toInt()
private const val TEXT_MUTED = 0xFF999999.toInt()
private const val ACCENT = 0xFF8875E0.toInt()
private const val MAX_CHIPS = 12
// Attachments previewed; the rest are only counted.
private const val MAX_PREVIEWS = 10

// Reports Back to its owner: an overlay window has no activity to do it.
class SparkPanelView(context: Context, private val onClose: () -> Unit) : LinearLayout(context) {
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_BACK) {
            if (event.action == KeyEvent.ACTION_UP) onClose()
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    lateinit var textBox: EditText
        internal set

    // SharedPreferences only holds its listeners weakly.
    internal var watching: SharedPreferences.OnSharedPreferenceChangeListener? = null

    // Set by the owner: moves the panel to this offset from its starting
    // spot and returns the offset it actually took (kept on screen).
    var place: ((Int, Int) -> Pair<Int, Int>)? = null
        set(value) {
            field = if (value == null) null else { dx, dy -> value(dx, dy).also { at = it } }
        }

    // Where it sits now, which the keyboard can make differ from the saved spot.
    var at: Pair<Int, Int>? = null
        private set

    fun focusText() {
        textBox.requestFocus()
        textBox.post { context.getSystemService(InputMethodManager::class.java).showSoftInput(textBox, InputMethodManager.SHOW_IMPLICIT) }
    }
}

// The offset (from top centre, 64dp down) a panel of this width may sit
// at. `room` is the height it has to stay inside: the screen above the
// keyboard, less its own height.
fun panelOffset(context: Context, width: Int, room: Int, dx: Int, dy: Int): Pair<Int, Int> {
    val m = context.resources.displayMetrics
    val side = maxOf(0, (m.widthPixels - width) / 2)
    val top = (64 * m.density).toInt()
    val high = (24 * m.density).toInt() - top
    return dx.coerceIn(-side, side) to dy.coerceIn(high, maxOf(high, room - top))
}

fun savedPanelOffset(context: Context, width: Int, room: Int): Pair<Int, Int> {
    val p = SparkQueue.prefs(context)
    return panelOffset(context, width, room, p.getInt("panelDX", 0), p.getInt("panelDY", 0))
}

// A picture small enough for an attachment chip.
private fun thumbnail(path: String, size: Int) = try {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(path, bounds)
    var sample = 1
    while (minOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= size) sample *= 2
    BitmapFactory.decodeFile(path, BitmapFactory.Options().apply { inSampleSize = sample })
} catch (e: Throwable) {
    null
}

private fun box(color: Int, stroke: Int?, radius: Float) = GradientDrawable().apply {
    setColor(color)
    cornerRadius = radius
    if (stroke != null) setStroke(1, stroke)
}

fun buildSparkPanel(base: Context, onClose: () -> Unit): SparkPanelView {
    val context = ContextThemeWrapper(base, android.R.style.Theme_DeviceDefault)
    val prefs = SparkQueue.prefs(context)
    val dp = context.resources.displayMetrics.density
    fun px(v: Int) = (v * dp).toInt()

    val panel = SparkPanelView(context, onClose).apply {
        orientation = LinearLayout.VERTICAL
        background = box(BG, BORDER, 8 * dp)
        setPadding(px(10), px(8), px(10), px(10))
        elevation = 12 * dp
    }

    fun label(text: String, color: Int = TEXT_MUTED, size: Float = 12f) = TextView(context).apply {
        this.text = text
        setTextColor(color)
        textSize = size
    }
    fun pill(text: String, filled: Boolean, onClick: () -> Unit) = TextView(context).apply {
        this.text = text
        textSize = 13f
        gravity = Gravity.CENTER
        setTextColor(if (filled) Color.WHITE else TEXT)
        background = box(if (filled) ACCENT else BG_FIELD, if (filled) null else BORDER, 5 * dp)
        setPadding(px(12), 0, px(12), 0)
        minHeight = px(36)
        isClickable = true
        setOnClickListener { onClick() }
    }
    fun field(hint: String) = EditText(context).apply {
        this.hint = hint
        setHintTextColor(TEXT_MUTED)
        setTextColor(TEXT)
        textSize = 15f
        background = box(BG_FIELD, BORDER, 5 * dp)
        setPadding(px(8), px(6), px(8), px(6))
    }

    // Header: status on the left, More (web sheet) and Close on the right.
    val status = label("")
    fun showStatus(note: String? = null) {
        val waiting = SparkQueue.waiting(context)
        val sending = SparkQueue.progress(context)
        status.text = note ?: when {
            sending.flushing && sending.percent in 0..99 -> context.getString(R.string.main_queue_uploading, sending.percent)
            SparkQueue.needsLink(context) && waiting > 0 -> context.getString(R.string.panel_status_unlinked_waiting, waiting)
            SparkQueue.needsLink(context) -> context.getString(R.string.panel_status_unlinked)
            waiting > 0 -> context.getString(R.string.panel_status_waiting, waiting)
            else -> context.getString(R.string.panel_title)
        }
    }
    val header = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }
    header.addView(status, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
    // The top bar is the handle: drag it to move the panel. The spot is kept.
    status.minHeight = px(30)
    status.gravity = Gravity.CENTER_VERTICAL
    var downX = 0f
    var downY = 0f
    var fromX = 0
    var fromY = 0
    status.setOnTouchListener { handle, e ->
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                handle.parent.requestDisallowInterceptTouchEvent(true)
                downX = e.rawX; downY = e.rawY
                fromX = panel.at?.first ?: prefs.getInt("panelDX", 0); fromY = panel.at?.second ?: prefs.getInt("panelDY", 0)
            }
            MotionEvent.ACTION_MOVE, MotionEvent.ACTION_UP -> {
                val at = panel.place?.invoke(fromX + (e.rawX - downX).toInt(), fromY + (e.rawY - downY).toInt())
                if (at != null && e.actionMasked == MotionEvent.ACTION_UP) prefs.edit().putInt("panelDX", at.first).putInt("panelDY", at.second).apply()
            }
        }
        true
    }
    header.addView(pill(context.getString(R.string.panel_more), false) {
        onClose()
        context.startActivity(context.captureIntent())
    }.apply { minHeight = px(30); textSize = 12f })
    header.addView(pill("✕", false) { onClose() }.apply { minHeight = px(30); textSize = 12f },
        LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { marginStart = px(6) })
    panel.addView(header)

    val text = field(context.getString(R.string.panel_text_hint)).apply {
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        minLines = 3
        maxLines = 8
        gravity = Gravity.TOP
        setText(prefs.getString("draftText", ""))
        setSelection(length())
    }
    panel.textBox = text
    panel.addView(text, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = px(8) })

    val category = field(context.getString(R.string.panel_category_hint)).apply {
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        isSingleLine = true
        textSize = 13f
        imeOptions = EditorInfo.IME_ACTION_DONE
        setText(prefs.getString("draftCategory", ""))
    }
    panel.addView(category, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = px(6) })

    // Recent categories, narrowed by what is typed in the category box.
    val chips = LinearLayout(context)
    val chipScroll = HorizontalScrollView(context).apply {
        isHorizontalScrollBarEnabled = false
        addView(chips)
    }
    panel.addView(chipScroll, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = px(6) })
    fun showChips() {
        chips.removeAllViews()
        val typed = category.text.toString().trim().lowercase()
        val shown = SparkQueue.categories(context).filter { it.lowercase() != typed && it.lowercase().contains(typed) }.take(MAX_CHIPS)
        shown.forEach { name ->
            chips.addView(TextView(context).apply {
                this.text = name
                textSize = 12f
                setTextColor(TEXT)
                background = box(BG_FIELD, BORDER, 4 * dp)
                setPadding(px(8), px(5), px(8), px(5))
                setOnClickListener {
                    category.setText(name)
                    category.setSelection(name.length)
                    text.requestFocus()
                }
            }, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { marginEnd = px(6) })
        }
        chipScroll.visibility = if (shown.isEmpty()) View.GONE else View.VISIBLE
    }

    val tagEntry = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }
    val tagInput = field(context.getString(R.string.panel_tags_hint)).apply {
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        isSingleLine = true
        textSize = 13f
        imeOptions = EditorInfo.IME_ACTION_DONE
        setText(prefs.getString("draftTagInput", ""))
    }
    var tags = SparkQueue.draftTags(context)
    var recentTags = SparkQueue.recentTags(context)
    val tagChips = LinearLayout(context)
    val tagScroll = HorizontalScrollView(context).apply {
        isHorizontalScrollBarEnabled = false
        addView(tagChips)
    }
    fun showTags() {
        tagChips.removeAllViews()
        fun addChip(title: String, description: String, color: Int, action: () -> Unit) {
            tagChips.addView(pill(title, false, action).apply {
                textSize = 12f
                minHeight = px(32)
                setTextColor(color)
                contentDescription = description
            }, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { marginEnd = px(6) })
        }
        tags.forEach { tag ->
            addChip("$tag ✕", context.getString(R.string.panel_remove_tag, tag), TEXT) {
                tags = tags.filterNot { it == tag }
                SparkQueue.saveDraftTags(context, tags)
                showTags()
            }
        }
        val input = tagInput.text.toString()
        if (tagInput.hasFocus() && ',' !in input) {
            val typed = SparkQueue.cleanTags(listOf(input)).firstOrNull().orEmpty()
            val selected = tags.map { it.lowercase() }.toSet()
            recentTags.filter { it.lowercase() !in selected && it.contains(typed, ignoreCase = true) }.take(MAX_CHIPS).forEach { tag ->
                addChip("+ $tag", "+ $tag", TEXT_MUTED) {
                    tags = SparkQueue.cleanTags(tags + tag)
                    SparkQueue.saveDraftTags(context, tags)
                    if (tagInput.length() == 0) showTags() else tagInput.text.clear()
                }
            }
        }
        tagScroll.visibility = if (tagChips.childCount == 0) View.GONE else View.VISIBLE
    }
    fun syncTags() {
        val nextTags = SparkQueue.draftTags(context)
        val nextRecent = SparkQueue.recentTags(context)
        val chipsChanged = nextTags != tags || nextRecent != recentTags
        tags = nextTags
        recentTags = nextRecent
        val draft = prefs.getString("draftTagInput", "").orEmpty()
        if (draft != tagInput.text.toString()) {
            tagInput.setText(draft)
            tagInput.setSelection(draft.length)
        } else if (chipsChanged) showTags()
    }
    fun addTags() {
        tags = SparkQueue.cleanTags(tags + tagInput.text.toString().split(','))
        SparkQueue.saveDraftTags(context, tags)
        tagInput.text.clear()
    }
    tagInput.setOnEditorActionListener { _, action, event ->
        when {
            action == EditorInfo.IME_ACTION_DONE -> { addTags(); true }
            event?.keyCode == KeyEvent.KEYCODE_ENTER -> { if (event.action == KeyEvent.ACTION_DOWN) addTags(); true }
            else -> false
        }
    }
    tagInput.setOnFocusChangeListener { _, _ -> showTags() }
    tagEntry.addView(tagInput, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
    tagEntry.addView(pill(context.getString(R.string.panel_add_tag), false) { addTags() },
        LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { marginStart = px(6) })
    panel.addView(tagEntry, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = px(6) })
    panel.addView(tagScroll, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = px(4) })

    // The pictures and clips attached to this spark, each with an x.
    val attached = LinearLayout(context)
    val attachedCount = label("")
    panel.addView(attachedCount, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = px(6) })
    val attachedScroll = HorizontalScrollView(context).apply {
        isHorizontalScrollBarEnabled = false
        addView(attached)
    }
    panel.addView(attachedScroll, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = px(6) })
    val separateMedia = CheckBox(context).apply {
        setText(R.string.panel_separate_media)
        setTextColor(TEXT)
        textSize = 13f
        visibility = View.GONE
        isChecked = prefs.getBoolean("draftSeparateMedia", false)
        setOnCheckedChangeListener { _, on -> prefs.edit().putBoolean("draftSeparateMedia", on).apply() }
    }
    panel.addView(separateMedia, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
    fun showAttached() {
        attached.removeAllViews()
        val files = SparkQueue.draftFiles(context)
        for (i in 0 until minOf(files.length(), MAX_PREVIEWS)) {
            val path = files.getJSONObject(i).getString("path")
            val chip = LinearLayout(context).apply {
                gravity = Gravity.CENTER_VERTICAL
                background = box(BG_FIELD, BORDER, 4 * dp)
                setPadding(px(4), px(4), px(4), px(4))
            }
            if (files.getJSONObject(i).getString("kind") == "image") {
                chip.addView(ImageView(context).apply {
                    scaleType = ImageView.ScaleType.CENTER_CROP
                    setImageBitmap(thumbnail(path, px(40)))
                }, LinearLayout.LayoutParams(px(40), px(40)))
            } else if (files.getJSONObject(i).getString("kind") == "video") {
                chip.addView(label("▶ " + context.getString(R.string.panel_video_chip), TEXT).apply { setPadding(px(6), 0, px(2), 0) })
            } else {
                chip.addView(label("♪ " + context.getString(R.string.panel_clip), TEXT).apply { setPadding(px(6), 0, px(2), 0) })
            }
            chip.addView(label("✕", TEXT_MUTED, 14f).apply {
                setPadding(px(8), px(6), px(6), px(6))
                setOnClickListener { SparkQueue.removeDraftFile(context, path) }
            })
            attached.addView(chip, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { marginEnd = px(6) })
        }
        val total = files.length()
        var summary = context.resources.getQuantityString(R.plurals.panel_file_count, total, total)
        if (total > MAX_PREVIEWS) summary += " · " + context.getString(R.string.panel_files_hidden, total - MAX_PREVIEWS)
        attachedCount.text = summary
        attachedCount.visibility = if (total == 0) View.GONE else View.VISIBLE
        attachedScroll.visibility = if (files.length() == 0) View.GONE else View.VISIBLE
        separateMedia.visibility = if (files.length() > 1) View.VISIBLE else View.GONE
        text.hint = context.getString(if (files.length() == 0) R.string.panel_text_hint else R.string.panel_caption_hint)
    }

    // What can be attached; while a recording runs, its time and Stop.
    val tools = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }
    panel.addView(HorizontalScrollView(context).apply {
        isHorizontalScrollBarEnabled = false
        addView(tools)
    }, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = px(6) })
    // The video buttons, on a row of their own so none is off the edge.
    val videoTools = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }
    panel.addView(videoTools, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = px(6) })
    fun go(what: String) {
        onClose()
        context.startActivity(context.mediaIntent(what))
    }
    var shownAt = -1L
    fun showTools() {
        val since = SparkRecordService.startedAt
        val seconds = if (since > 0) (System.currentTimeMillis() - since) / 1000 else -2
        if (seconds == shownAt) return
        shownAt = seconds
        tools.removeAllViews()
        videoTools.removeAllViews()
        videoTools.visibility = if (since > 0) View.GONE else View.VISIBLE
        var row = tools
        fun add(label: Int, filled: Boolean = false, onClick: () -> Unit) =
            row.addView(pill(context.getString(label), filled, onClick).apply { minHeight = px(30); textSize = 12f },
                LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { marginEnd = px(6) })
        if (since > 0) {
            add(R.string.panel_stop, true) { SparkRecordService.stop(context) }
            tools.addView(label(context.getString(R.string.panel_recording, "%d:%02d".format(seconds / 60, seconds % 60)), TEXT))
            return
        }
        add(R.string.panel_photo) { go(DO_PHOTO) }
        add(R.string.panel_screenshot) {
            val service = SparkAccessibilityService.instance
            if (service != null && Build.VERSION.SDK_INT >= 30) {
                onClose()
                service.screenshot()
            } else {
                showStatus(context.getString(R.string.panel_screenshot_needs_bubble))
            }
        }
        add(R.string.panel_file) { go(DO_FILE) }
        add(R.string.panel_record) { go(DO_MIC) }
        if (Build.VERSION.SDK_INT >= 29) add(R.string.panel_phone_sound) { go(DO_PHONE) }
        row = videoTools
        add(R.string.panel_video) { go(DO_VIDEO) }
        if (Build.VERSION.SDK_INT >= 29) add(R.string.panel_screen_rec) { go(DO_SCREEN) }
    }
    // While the panel is up: follow the draft's attachments (a recording
    // that ended adds one) and count a running recording's seconds.
    val tick = object : Runnable {
        override fun run() {
            showTools()
            panel.postDelayed(this, 500)
        }
    }
    panel.watching = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        if ((key == "flushSent" || key == "flushing") && SparkQueue.progress(context).percent >= 0) panel.post { showStatus() }
        if (key == "draftFiles" || key == "recordEnded") panel.post { showAttached(); showTools() }
        if (key == "draftTags" || key == "draftTagInput" || key == "recentTags") panel.post { syncTags() }
        // Text shared to the app while this panel is open (SparkShareActivity).
        if (key == "draftText") panel.post {
            val draft = prefs.getString("draftText", "").orEmpty()
            if (draft != text.text.toString()) {
                text.setText(draft)
                text.setSelection(draft.length)
            }
        }
    }
    panel.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
        override fun onViewAttachedToWindow(v: View) {
            prefs.registerOnSharedPreferenceChangeListener(panel.watching)
            SparkQueue.queuePrefs(context).registerOnSharedPreferenceChangeListener(panel.watching)
            SparkQueue.progressPrefs(context).registerOnSharedPreferenceChangeListener(panel.watching)
            showAttached()
            syncTags()
            tick.run()
        }

        override fun onViewDetachedFromWindow(v: View) {
            prefs.unregisterOnSharedPreferenceChangeListener(panel.watching)
            SparkQueue.queuePrefs(context).unregisterOnSharedPreferenceChangeListener(panel.watching)
            SparkQueue.progressPrefs(context).unregisterOnSharedPreferenceChangeListener(panel.watching)
            panel.removeCallbacks(tick)
        }
    })

    fun watch(key: String, after: () -> Unit = {}) = object : TextWatcher {
        override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
        override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
        override fun afterTextChanged(s: Editable?) {
            prefs.edit().putString(key, s.toString()).apply()
            after()
        }
    }
    text.addTextChangedListener(watch("draftText"))
    category.addTextChangedListener(watch("draftCategory") { showChips() })
    tagInput.addTextChangedListener(watch("draftTagInput") { showTags() })

    // Returns false when nothing was saved.
    fun save(): Boolean {
        // The clip being recorded belongs to this spark.
        if (SparkRecordService.startedAt > 0) {
            showStatus(context.getString(R.string.panel_stop_first))
            return false
        }
        val where = category.text.toString().trim()
        val selectedTags = SparkQueue.cleanTags(tags + tagInput.text.toString().split(','))
        val count = SparkQueue.add(context, text.text.toString(), where, selectedTags, !separateMedia.isChecked)
        if (count == 0) return false
        SparkQueue.rememberCategory(context, where)
        syncTags()
        text.setText("")
        separateMedia.isChecked = false
        showChips()
        showStatus(if (count == 1) context.getString(R.string.panel_saved) else context.getString(R.string.panel_saved_many, count))
        return true
    }

    val actions = LinearLayout(context).apply { gravity = Gravity.END or Gravity.CENTER_VERTICAL }
    if (SparkQueue.needsLink(context)) {
        actions.addView(pill(context.getString(R.string.main_link), false) {
            onClose()
            withAppUrl {
                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(SparkQueue.expectLink(context, it))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
        }, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { marginEnd = px(6) })
    }
    actions.addView(pill(context.getString(R.string.panel_save_new), false) { if (save()) text.requestFocus() },
        LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { marginEnd = px(6) })
    actions.addView(pill(context.getString(R.string.panel_save), true) { if (save()) onClose() })
    panel.addView(actions, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = px(8) })

    showStatus()
    showChips()
    showTags()
    SparkQueue.refreshCategories(context)
    if (SparkQueue.waiting(context) > 0) SparkQueue.flush(context)
    return panel
}
