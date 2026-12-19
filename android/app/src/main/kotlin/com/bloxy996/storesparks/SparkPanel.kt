package com.bloxy996.storesparks

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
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
import android.widget.EditText
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView

// ---------------------------------------------------------------------------
// The floating capture panel: a text box, a category box with the recent
// categories as chips under it, and Save. Plain views built in code, so the
// same panel works as an accessibility overlay (the bubble) and inside
// SparkPanelActivity (widget, tile, launcher) with no layout inflation or
// AppCompat. Greys match src/styles/theme.css.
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
        status.text = note ?: when {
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
    status.setOnTouchListener { _, e ->
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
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

    // Returns false when there was nothing to save.
    fun save(): Boolean {
        val where = category.text.toString().trim()
        val count = SparkQueue.add(context, text.text.toString(), where)
        if (count == 0) return false
        SparkQueue.rememberCategory(context, where)
        text.setText("")
        showChips()
        showStatus(if (count == 1) context.getString(R.string.panel_saved) else context.getString(R.string.panel_saved_many, count))
        return true
    }

    val actions = LinearLayout(context).apply { gravity = Gravity.END or Gravity.CENTER_VERTICAL }
    if (SparkQueue.needsLink(context)) {
        actions.addView(pill(context.getString(R.string.main_link), false) {
            onClose()
            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(SparkQueue.expectLink(context))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { marginEnd = px(6) })
    }
    actions.addView(pill(context.getString(R.string.panel_save_new), false) { if (save()) text.requestFocus() },
        LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { marginEnd = px(6) })
    actions.addView(pill(context.getString(R.string.panel_save), true) { if (save()) onClose() })
    panel.addView(actions, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = px(8) })

    showStatus()
    showChips()
    SparkQueue.refreshCategories(context)
    if (SparkQueue.waiting(context) > 0) SparkQueue.flush(context)
    return panel
}
