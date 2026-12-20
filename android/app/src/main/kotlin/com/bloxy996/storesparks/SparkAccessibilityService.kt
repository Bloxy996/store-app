package com.bloxy996.storesparks

import android.accessibilityservice.AccessibilityService
import android.content.SharedPreferences
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.os.Build
import android.os.Handler
import android.view.Display
import java.io.File
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.widget.ImageView
import kotlin.math.abs

// ---------------------------------------------------------------------------
// The floating bubble and its panel.
//
// Turned on in Settings → Accessibility → Store Sparks. The service draws a
// small bubble over every app as an accessibility overlay
// (TYPE_ACCESSIBILITY_OVERLAY), which needs no "draw over other apps"
// permission, no foreground service and no notification. Drag the bubble
// anywhere (it settles on the nearer screen edge and remembers the spot);
// tap it and the capture panel (SparkPanel.kt) opens right there, over the
// app you are in, with the keyboard up.
//
// canRetrieveWindowContent is false in accessibility_service_config.xml and
// onAccessibilityEvent is empty: this service never reads the screen. It
// takes a screenshot (canTakeScreenshot, Android 11+) only when the panel's
// Screenshot button asks: screenshot() below.
// ---------------------------------------------------------------------------
class SparkAccessibilityService : AccessibilityService() {
    companion object {
        // The running service, for the panel's Screenshot button.
        @Volatile
        var instance: SparkAccessibilityService? = null
            private set
    }

    // A picture of the screen without the panel and the bubble, attached
    // to the draft; then the panel opens again.
    fun screenshot() {
        if (Build.VERSION.SDK_INT < 30) return
        closePanel()
        bubble?.visibility = View.INVISIBLE
        // Long enough for the panel (or its activity) to be off the screen.
        Handler(mainLooper).postDelayed({
            fun back() {
                bubble?.visibility = View.VISIBLE
                openPanel()
            }
            takeScreenshot(Display.DEFAULT_DISPLAY, mainExecutor, object : TakeScreenshotCallback {
                override fun onSuccess(shot: ScreenshotResult) {
                    Thread {
                        try {
                            val picture = Bitmap.wrapHardwareBuffer(shot.hardwareBuffer, shot.colorSpace)?.copy(Bitmap.Config.ARGB_8888, false)
                            shot.hardwareBuffer.close()
                            if (picture != null) {
                                val file = File(SparkQueue.pendingDir(this@SparkAccessibilityService), "screenshot-${System.currentTimeMillis()}.jpg")
                                file.outputStream().use { picture.compress(Bitmap.CompressFormat.JPEG, 90, it) }
                                SparkQueue.addDraftFile(this@SparkAccessibilityService, file, "image", "image/jpeg")
                            }
                        } catch (e: Throwable) {
                            // No picture this time; the panel still comes back.
                        }
                        Handler(mainLooper).post { back() }
                    }.start()
                }

                override fun onFailure(errorCode: Int) = back()
            })
        }, 450)
    }

    private val windows by lazy { getSystemService(WindowManager::class.java) }
    private var bubble: View? = null
    private var panel: SparkPanelView? = null
    private var closedAt = 0L
    private val prefListener = SharedPreferences.OnSharedPreferenceChangeListener { _, key -> if (key == "showBubble") syncBubble() }

    private fun px(v: Int) = (v * resources.displayMetrics.density).toInt()

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        SparkQueue.prefs(this).registerOnSharedPreferenceChangeListener(prefListener)
        syncBubble()
        SparkQueue.flush(this)
    }

    override fun onUnbind(intent: android.content.Intent?): Boolean {
        SparkQueue.prefs(this).unregisterOnSharedPreferenceChangeListener(prefListener)
        instance = null
        closePanel()
        removeBubble()
        return super.onUnbind(intent)
    }

    private fun syncBubble() {
        if (SparkQueue.prefs(this).getBoolean("showBubble", true)) addBubble() else removeBubble()
    }

    private fun removeBubble() {
        bubble?.let { windows.removeView(it) }
        bubble = null
    }

    private fun addBubble() {
        if (bubble != null) return
        val prefs = SparkQueue.prefs(this)
        val size = px(44)
        val screen = resources.displayMetrics
        val params = WindowManager.LayoutParams(
            size,
            size,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = prefs.getInt("bubbleX", screen.widthPixels - size - px(4))
            y = prefs.getInt("bubbleY", screen.heightPixels / 3)
        }
        val view = ImageView(this).apply {
            setImageResource(R.drawable.ic_spark)
            setPadding(px(11), px(11), px(11), px(11))
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(0xE6262626.toInt())
                setStroke(px(1), 0xFF8875E0.toInt())
            }
            contentDescription = getString(R.string.panel_title)
        }
        val slop = ViewConfiguration.get(this).scaledTouchSlop
        var downX = 0f
        var downY = 0f
        var startX = 0
        var startY = 0
        var dragging = false
        view.setOnTouchListener { v, e ->
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = e.rawX; downY = e.rawY; startX = params.x; startY = params.y; dragging = false
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = e.rawX - downX
                    val dy = e.rawY - downY
                    if (dragging || abs(dx) > slop || abs(dy) > slop) {
                        dragging = true
                        params.x = startX + dx.toInt()
                        params.y = startY + dy.toInt()
                        windows.updateViewLayout(v, params)
                    }
                }
                MotionEvent.ACTION_UP -> {
                    if (dragging) {
                        // Settle on the nearer side edge, inside the screen.
                        val m = resources.displayMetrics
                        params.x = if (params.x + size / 2 < m.widthPixels / 2) px(4) else m.widthPixels - size - px(4)
                        params.y = params.y.coerceIn(px(24), m.heightPixels - size - px(48))
                        windows.updateViewLayout(v, params)
                        prefs.edit().putInt("bubbleX", params.x).putInt("bubbleY", params.y).apply()
                    } else {
                        v.performClick()
                    }
                }
            }
            true
        }
        // A tap on the bubble with the panel open first closes it as an
        // outside touch; that tap must not open it again.
        view.setOnClickListener { if (panel != null) closePanel() else if (System.currentTimeMillis() - closedAt > 400) openPanel() }
        windows.addView(view, params)
        bubble = view
    }

    fun openPanel() {
        panel?.let {
            it.focusText()
            return
        }
        val screen = resources.displayMetrics
        val view = buildSparkPanel(this) { closePanel() }
        val width = minOf(screen.widthPixels - px(24), px(420))
        // Above the keyboard. An accessibility overlay is not told the
        // keyboard's height (its insets say 0), so unless it is, the
        // keyboard is taken to fill 45% of the screen.
        fun room(v: View? = null): Int {
            val ime = if (android.os.Build.VERSION.SDK_INT >= 30) v?.rootWindowInsets?.getInsets(android.view.WindowInsets.Type.ime())?.bottom ?: 0 else 0
            val keyboard = if (ime > 0) ime else screen.heightPixels * 45 / 100
            return screen.heightPixels - keyboard - (v?.height?.takeIf { it > 0 } ?: px(220))
        }
        val at = savedPanelOffset(this, width, room())
        val params = WindowManager.LayoutParams(
            width,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            // Focusable, so the keyboard works; taps outside still reach the
            // app underneath and are reported here as ACTION_OUTSIDE.
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
            x = at.first
            y = px(64) + at.second
            softInputMode = WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE
        }
        view.setOnTouchListener { _, e ->
            if (e.actionMasked == MotionEvent.ACTION_OUTSIDE) closePanel()
            false
        }
        view.place = { dx, dy ->
            panelOffset(this, width, room(view), dx, dy).also {
                val moved = params.x != it.first || params.y != px(64) + it.second
                params.x = it.first
                params.y = px(64) + it.second
                if (moved && panel === view) windows.updateViewLayout(view, params)
            }
        }
        windows.addView(view, params)
        panel = view
        // The keyboard came or went, or the panel changed height: put it
        // back at its saved spot, as far as it now fits.
        fun settle() = view.post { if (panel === view) view.place?.invoke(SparkQueue.prefs(this).getInt("panelDX", 0), SparkQueue.prefs(this).getInt("panelDY", 0)) }
        view.addOnLayoutChangeListener { _, _, top, _, bottom, _, oldTop, _, oldBottom -> if (bottom - top != oldBottom - oldTop) settle() }
        view.setOnApplyWindowInsetsListener { _, insets -> settle(); insets }
        view.focusText()
    }

    private fun closePanel() {
        panel?.let {
            windows.removeView(it)
            closedAt = System.currentTimeMillis()
        }
        panel = null
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // No-op on purpose — see file header.
    }

    override fun onInterrupt() {
        // No-op.
    }
}
