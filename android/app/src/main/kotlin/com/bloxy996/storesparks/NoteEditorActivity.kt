package com.bloxy996.storesparks

import android.app.Activity
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import java.text.DateFormat
import java.util.Date

// Native note editor for the special notes list: no PWA or browser tab. The
// body autosaves shortly after typing stops, and the title renames the Drive
// file shortly after it is edited.
class NoteEditorActivity : Activity() {
    private val ui = Handler(Looper.getMainLooper())
    private lateinit var title: EditText
    private lateinit var editor: EditText
    private lateinit var state: TextView
    private var noteId = ""
    private var loaded = false
    private var dirty = false
    private var saveGeneration = 0
    private var renameGeneration = 0
    private var originalTitle = ""
    @Volatile
    private var baseModifiedTime = ""

    private fun px(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun box(color: Int, stroke: Int? = null, radiusDp: Float = 8f) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = radiusDp * resources.displayMetrics.density
        if (stroke != null) setStroke(px(1), stroke)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        noteId = intent.getStringExtra("id") ?: ""
        originalTitle = intent.getStringExtra("name") ?: "Note"
        if (noteId.isEmpty()) {
            finish()
            return
        }
        val bg = 0xFF1A1A1E.toInt()
        val field = 0xFF1E1E1E.toInt()
        val card = 0xFF262626.toInt()
        val border = 0xFF3A3A3A.toInt()
        val text = 0xFFDCDCDC.toInt()
        val muted = 0xFF999999.toInt()

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(px(14), px(12), px(14), px(14))
            setBackgroundColor(bg)
        }
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        header.addView(TextView(this).apply {
            this.text = "‹"
            textSize = 28f
            gravity = Gravity.CENTER
            setTextColor(text)
            minWidth = px(42)
            minHeight = px(42)
            contentDescription = getString(R.string.note_back)
            setOnClickListener { finish() }
        })
        title = EditText(this).apply {
            setText(originalTitle.replace(Regex("\\.(md|markdown|txt)$", RegexOption.IGNORE_CASE), ""))
            textSize = 17f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(text)
            setHintTextColor(muted)
            hint = getString(R.string.note_title_hint)
            setSingleLine(true)
            background = box(card, border, 9f)
            setPadding(px(10), px(7), px(10), px(7))
        }
        header.addView(title, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        root.addView(header)

        state = TextView(this).apply {
            textSize = 12f
            setTextColor(muted)
            setPadding(px(4), px(5), px(4), px(5))
        }
        root.addView(state)

        editor = EditText(this).apply {
            hint = getString(R.string.note_body_hint)
            setHintTextColor(muted)
            setTextColor(text)
            textSize = 15.5f
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            gravity = Gravity.TOP
            minLines = 18
            background = box(field, border, 10f)
            setPadding(px(12), px(10), px(12), px(10))
        }
        root.addView(editor, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f).apply { topMargin = px(6) })
        setContentView(root)

        title.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
            override fun afterTextChanged(s: Editable) {
                if (!loaded) return
                renameGeneration++
                val generation = renameGeneration
                ui.postDelayed({ if (generation == renameGeneration) renameNow() }, 900)
            }
        })
        editor.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
            override fun afterTextChanged(s: Editable) {
                if (!loaded) return
                dirty = true
                saveGeneration++
                val generation = saveGeneration
                state.text = getString(R.string.note_unsaved)
                ui.postDelayed({ if (generation == saveGeneration) saveNow() }, 1100)
            }
        })

        state.text = getString(R.string.note_loading)
        SpecialNoteSync.read(this, noteId) { note, content, error ->
            if (note == null || content == null) {
                state.text = error ?: getString(R.string.note_open_failed)
                return@read
            }
            loaded = true
            originalTitle = note.optString("name", originalTitle)
            baseModifiedTime = note.optString("modifiedTime")
            val clean = originalTitle.replace(Regex("\\.(md|markdown|txt)$", RegexOption.IGNORE_CASE), "")
            if (title.text.toString() != clean) title.setText(clean)
            editor.setText(content)
            editor.setSelection(editor.length())
            dirty = false
            state.text = getString(R.string.note_ready)
        }
    }

    private fun saveNow() {
        if (!loaded || !dirty) return
        val content = editor.text.toString()
        val generation = ++saveGeneration
        state.text = getString(R.string.note_saving)
        SpecialNoteSync.save(this, noteId, content, { baseModifiedTime }, { revision -> baseModifiedTime = revision }) { ok, error, modifiedTime ->
            // A successful save advanced Drive's revision even when newer
            // typing makes its status stale; keep that revision so the next
            // save is not mistaken for an external conflict.
            if (ok && !modifiedTime.isNullOrEmpty()) baseModifiedTime = modifiedTime
            if (generation != saveGeneration) return@save
            dirty = !ok
            state.text = if (ok) getString(R.string.note_saved, DateFormat.getTimeInstance(DateFormat.SHORT).format(Date())) else error ?: getString(R.string.note_save_failed)
        }
    }

    private fun renameNow() {
        val name = title.text.toString().trim()
        if (!loaded || name.isEmpty() || name == originalTitle.replace(Regex("\\.(md|markdown|txt)$", RegexOption.IGNORE_CASE), "")) return
        val generation = ++renameGeneration
        state.text = getString(R.string.note_renaming)
        SpecialNoteSync.rename(this, noteId, name, { baseModifiedTime }, { revision -> baseModifiedTime = revision }) { note, error ->
            if (generation != renameGeneration) return@rename
            if (note != null) {
                originalTitle = note.optString("name", name)
                if (!note.optString("modifiedTime").isNullOrEmpty()) baseModifiedTime = note.optString("modifiedTime")
                state.text = getString(R.string.note_renamed)
            } else state.text = error ?: getString(R.string.note_rename_failed)
        }
    }

    override fun onPause() {
        saveNow()
        super.onPause()
    }
}
