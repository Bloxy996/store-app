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
        setContentView(root)
        panel.focusText()
    }
}
