package com.bloxy996.storesparks

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle

// ---------------------------------------------------------------------------
// "Share" from any other app: pictures, audio, video, or text (selected text
// too). Invisible. What was shared goes into the panel's draft (pictures
// and clips as attachments, text after whatever was already typed) and the
// panel opens, so only the category is left to pick before Save.
//
// Kept apart from SparkMediaActivity, which is not exported: another app
// may hand things over here, but must not be able to start a recording.
// ---------------------------------------------------------------------------
class SparkShareActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) return finish()
        val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.trim().orEmpty()
        if (text.isNotEmpty()) {
            val prefs = SparkQueue.prefs(this)
            val draft = prefs.getString("draftText", "").orEmpty()
            prefs.edit().putString("draftText", if (draft.isBlank()) text else draft.trimEnd() + "\n" + text).commit()
        }
        @Suppress("DEPRECATION")
        val uris: List<Uri> = when (intent.action) {
            Intent.ACTION_SEND -> listOfNotNull(intent.getParcelableExtra(Intent.EXTRA_STREAM))
            Intent.ACTION_SEND_MULTIPLE -> intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
            else -> emptyList()
        }
        fun open() {
            startActivity(panelIntent())
            finish()
        }
        if (uris.isEmpty()) return open()
        // Copied while this activity still holds the sender's read grant.
        Thread {
            uris.forEachIndexed { n, uri -> takeIntoDraft(uri, n, intent.type) }
            runOnUiThread { open() }
        }.start()
    }
}
