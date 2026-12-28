package com.bloxy996.storesparks

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import kotlin.math.max
import kotlin.math.min

// The frozen screenshot under the drag box. Releasing a real drag finishes the
// crop immediately, matching the site's Screenshot flow; a tap just clears the
// box so another drag can start. Arrow keys move a keyboard box, Shift+arrows
// resize it, Enter saves it and Escape or Back leaves without a picture.
class SparkScreenshotCropView(
    context: Context,
    private val picture: Bitmap,
    private val onSelected: (SourceCrop?) -> Unit,
) : View(context) {
    private val matrix = Matrix()
    private val dimPaint = Paint().apply { color = 0x68000000 }
    private val bitmapPaint = Paint(Paint.FILTER_BITMAP_FLAG)
    private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFF8875E0.toInt()
        style = Paint.Style.STROKE
        strokeWidth = 2f * resources.displayMetrics.density
    }
    private val innerBorderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0x66FFFFFF
        style = Paint.Style.STROKE
        strokeWidth = resources.displayMetrics.density
    }
    private var downX = 0f
    private var downY = 0f
    private var dragging = false
    private var dragSelection: DragRect? = null
    private var keySelection: DragRect? = null
    private var settled = false

    init {
        isFocusable = true
        isFocusableInTouchMode = true
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        requestFocus()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (width == 0 || height == 0 || picture.isRecycled) return
        val frame = containedImageRect(width.toFloat(), height.toFloat(), picture.width.toFloat(), picture.height.toFloat())
        matrix.reset()
        matrix.setScale(frame.width / picture.width, frame.height / picture.height)
        matrix.postTranslate(frame.x, frame.y)
        canvas.drawBitmap(picture, matrix, bitmapPaint)
        canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), dimPaint)
        (keySelection ?: dragSelection)?.let { rect ->
            canvas.save()
            canvas.clipRect(rect.x, rect.y, rect.x + rect.width, rect.y + rect.height)
            canvas.drawBitmap(picture, matrix, bitmapPaint)
            canvas.restore()
            canvas.drawRect(rect.x, rect.y, rect.x + rect.width, rect.y + rect.height, borderPaint)
            canvas.drawRect(rect.x + 1f, rect.y + 1f, rect.x + rect.width - 1f, rect.y + rect.height - 1f, innerBorderPaint)
        }
    }

    override fun performClick(): Boolean {
        super.performClick()
        return true
    }

    private fun touchSlop() = 4f * resources.displayMetrics.density

    private fun startDrag(x: Float, y: Float) {
        parent?.requestDisallowInterceptTouchEvent(true)
        downX = x
        downY = y
        dragging = true
        dragSelection = null
        keySelection = null
        invalidate()
    }

    private fun moveDrag(x: Float, y: Float) {
        if (!dragging) return
        dragSelection = normalizeDragRect(downX, downY, x, y)
        invalidate()
    }

    private fun endDrag(x: Float, y: Float, cancelWhenSmall: Boolean = false) {
        if (!dragging) return
        dragging = false
        val drag = normalizeDragRect(downX, downY, x, y)
        if (drag.width >= touchSlop() && drag.height >= touchSlop()) {
            finish(viewportToSourceCrop(drag, width.toFloat(), height.toFloat(), picture.width.toFloat(), picture.height.toFloat()))
        } else if (cancelWhenSmall) {
            finish(null)
        } else {
            dragSelection = null
            invalidate()
        }
    }

    fun cancelDrag() {
        dragging = false
        dragSelection = null
        invalidate()
    }

    private fun localX(rawX: Float): Float {
        val at = IntArray(2)
        getLocationOnScreen(at)
        return rawX - at[0]
    }

    private fun localY(rawY: Float): Float {
        val at = IntArray(2)
        getLocationOnScreen(at)
        return rawY - at[1]
    }

    // A control drawn over the crop view (Cancel) starts a drag itself when a
    // press there moves far enough, the same way the site's overlay does.
    fun beginDragAt(rawX: Float, rawY: Float) = startDrag(localX(rawX), localY(rawY))

    fun dragTo(rawX: Float, rawY: Float) = moveDrag(localX(rawX), localY(rawY))

    fun endDragAt(rawX: Float, rawY: Float) = endDrag(localX(rawX), localY(rawY), cancelWhenSmall = true)

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> startDrag(event.x, event.y)
            MotionEvent.ACTION_MOVE -> moveDrag(event.x, event.y)
            MotionEvent.ACTION_UP -> {
                performClick()
                endDrag(event.x, event.y)
            }
            MotionEvent.ACTION_CANCEL -> cancelDrag()
        }
        return true
    }

    private fun centeredKeyboardRect(): DragRect {
        val width0 = max(4f, width / 2f)
        val height0 = max(4f, height / 2f)
        return DragRect((width - width0) / 2f, (height - height0) / 2f, width0, height0)
    }

    private fun moveKeyboardSelection(keyCode: Int, resize: Boolean) {
        val before = keySelection ?: centeredKeyboardRect()
        var x = before.x
        var y = before.y
        var width = before.width
        var height = before.height
        val step = 10f * resources.displayMetrics.density
        if (resize) {
            if (keyCode == KeyEvent.KEYCODE_DPAD_RIGHT) width += step
            if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT) width -= step
            if (keyCode == KeyEvent.KEYCODE_DPAD_DOWN) height += step
            if (keyCode == KeyEvent.KEYCODE_DPAD_UP) height -= step
        } else {
            if (keyCode == KeyEvent.KEYCODE_DPAD_RIGHT) x += step
            if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT) x -= step
            if (keyCode == KeyEvent.KEYCODE_DPAD_DOWN) y += step
            if (keyCode == KeyEvent.KEYCODE_DPAD_UP) y -= step
        }
        width = min(this.width.toFloat(), max(4f, width))
        height = min(this.height.toFloat(), max(4f, height))
        x = min(this.width - width, max(0f, x))
        y = min(this.height - height, max(0f, y))
        keySelection = DragRect(x, y, width, height)
        dragSelection = null
        invalidate()
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        when (keyCode) {
            KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_ESCAPE -> {
                cancel()
                return true
            }
            KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN -> {
                moveKeyboardSelection(keyCode, event?.isShiftPressed == true)
                return true
            }
            KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER, KeyEvent.KEYCODE_DPAD_CENTER -> {
                val rect = keySelection ?: return super.onKeyDown(keyCode, event)
                finish(viewportToSourceCrop(rect, width.toFloat(), height.toFloat(), picture.width.toFloat(), picture.height.toFloat()))
                return true
            }
        }
        return super.onKeyDown(keyCode, event)
    }

    fun cancel() = finish(null)

    private fun finish(crop: SourceCrop?) {
        if (settled) return
        settled = true
        onSelected(crop)
    }
}
