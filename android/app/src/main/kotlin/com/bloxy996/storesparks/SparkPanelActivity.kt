package com.bloxy996.storesparks

import android.app.Activity
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout

// The floating panel in a see-through window of its own, for the entry
// points that can only start an activity (widget, tile, launcher screen).
// A tap outside the panel closes it; the draft is kept.
class SparkPanelActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val dp = resources.displayMetrics.density
        val width = minOf(resources.displayMetrics.widthPixels - (24 * dp).toInt(), (420 * dp).toInt())
        val panel = buildSparkPanel(this) { finish() }
        val root = FrameLayout(this).apply {
            setOnClickListener { finish() }
            panel.isClickable = true
            addView(panel, FrameLayout.LayoutParams(width, WRAP_CONTENT, Gravity.TOP or Gravity.CENTER_HORIZONTAL).apply { topMargin = (64 * dp).toInt() })
        }
        // The root shrinks when the keyboard opens (adjustResize), so its
        // height less the panel's is the room the panel has.
        fun move(dx: Int, dy: Int) = panelOffset(this, width, (root.height.takeIf { it > 0 } ?: resources.displayMetrics.heightPixels / 2) - panel.height, dx, dy).also {
            panel.translationX = it.first.toFloat()
            panel.translationY = it.second.toFloat()
        }
        val prefs = SparkQueue.prefs(this)
        panel.place = { dx, dy -> move(dx, dy) }
        root.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> panel.place?.invoke(prefs.getInt("panelDX", 0), prefs.getInt("panelDY", 0)) }
        setContentView(root)
        panel.focusText()
    }
}
