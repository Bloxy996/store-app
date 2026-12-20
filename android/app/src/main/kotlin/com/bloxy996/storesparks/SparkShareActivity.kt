package com.bloxy996.storesparks

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.WindowManager

// ---------------------------------------------------------------------------
// "Share" from any other app: pictures, audio, video, or text (selected text
// too). What was shared goes into the panel's draft (pictures and clips as
// attachments, text after whatever was already typed) and the panel opens
// over the current app without switching tasks: via the accessibility overlay
// when the service is running, or floating directly inside this activity in
// the sender's task otherwise.
//
// Kept apart from SparkMediaActivity, which is not exported: another app
// may hand things over here, but must not be able to start a recording.
// ---------------------------------------------------------------------------
class SparkShareActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) {
            showPanel()
            return
        }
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
        if (uris.isEmpty()) {
            showPanel()
            return
        }
        // Copied while this activity still holds the sender's read grant.
        Thread {
            uris.forEachIndexed { n, uri -> takeIntoDraft(uri, n, intent.type) }
            runOnUiThread { if (!isFinishing && !isDestroyed) showPanel() }
        }.start()
    }

    private fun showPanel() {
        val service = SparkAccessibilityService.instance
        if (service != null) {
            finish()
            Handler(Looper.getMainLooper()).post { service.openPanel() }
            return
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
        window.setDimAmount(0.35f)
        @Suppress("DEPRECATION")
        window.setSoftInputMode(
            WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE or
                WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
        )
        mountSparkPanel()
    }
}
