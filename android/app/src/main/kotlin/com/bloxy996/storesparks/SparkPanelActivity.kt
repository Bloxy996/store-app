package com.bloxy996.storesparks

import android.app.Activity
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.ScrollView

// The floating panel in a see-through window of its own, for the entry
// points that can only start an activity (widget, tile, launcher screen).
// A tap outside the panel closes it; the draft is kept.
class SparkPanelActivity : Activity() {
    companion object {
        // The service waits for this to reach zero before a screenshot: an
        // activity panel finishes with an animation, unlike the overlay panel.
        @Volatile
        var openCount = 0
            private set
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        openCount++
        super.onCreate(savedInstanceState)
        mountSparkPanel()
    }

    override fun onDestroy() {
        openCount = maxOf(0, openCount - 1)
        super.onDestroy()
    }
}

fun Activity.mountSparkPanel() {
    val dp = resources.displayMetrics.density
    val width = minOf(resources.displayMetrics.widthPixels - (24 * dp).toInt(), (420 * dp).toInt())
    val panel = buildSparkPanel(this) { finish() }
    val viewport = ScrollView(this).apply {
        isVerticalScrollBarEnabled = false
        addView(panel, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
    }
    val root = FrameLayout(this).apply {
        setOnClickListener { finish() }
        panel.isClickable = true
        addView(viewport, FrameLayout.LayoutParams(width, WRAP_CONTENT, Gravity.TOP or Gravity.CENTER_HORIZONTAL).apply { topMargin = (64 * dp).toInt() })
    }
    // The root shrinks when the keyboard opens (adjustResize), so its
    // height less the viewport's is the room the panel has.
    fun move(dx: Int, dy: Int) = panelOffset(this, width, (root.height.takeIf { it > 0 } ?: resources.displayMetrics.heightPixels / 2) - viewport.height, dx, dy).also {
        viewport.translationX = it.first.toFloat()
        viewport.translationY = it.second.toFloat()
    }
    val prefs = SparkQueue.prefs(this)
    panel.place = { dx, dy -> move(dx, dy) }
    root.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> panel.place?.invoke(prefs.getInt("panelDX", 0), prefs.getInt("panelDY", 0)) }
    viewport.addOnLayoutChangeListener { _, _, top, _, bottom, _, oldTop, _, oldBottom ->
        if (bottom - top != oldBottom - oldTop) panel.place?.invoke(prefs.getInt("panelDX", 0), prefs.getInt("panelDY", 0))
    }
    setContentView(root)
    panel.focusText()
}
