package com.bloxy996.storesparks

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.view.MotionEvent
import android.view.View

// The frozen screenshot under the drag box. Releasing a real drag finishes the
// crop immediately, matching the site's Screenshot flow; a tap just clears the
// box so another drag can start.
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
    private var selection: DragRect? = null
    private var settled = false

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (width == 0 || height == 0 || picture.isRecycled) return
        val frame = containedImageRect(width.toFloat(), height.toFloat(), picture.width.toFloat(), picture.height.toFloat())
        matrix.reset()
        matrix.setScale(frame.width / picture.width, frame.height / picture.height)
        matrix.postTranslate(frame.x, frame.y)
        canvas.drawBitmap(picture, matrix, bitmapPaint)
        canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), dimPaint)
        selection?.let { rect ->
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

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                parent?.requestDisallowInterceptTouchEvent(true)
                downX = event.x
                downY = event.y
                dragging = true
                selection = null
                invalidate()
            }
            MotionEvent.ACTION_MOVE -> if (dragging) {
                selection = normalizeDragRect(downX, downY, event.x, event.y)
                invalidate()
            }
            MotionEvent.ACTION_UP -> {
                performClick()
                if (dragging) {
                    dragging = false
                    val drag = normalizeDragRect(downX, downY, event.x, event.y)
                    if (drag.width >= 4f && drag.height >= 4f) {
                        finish(viewportToSourceCrop(drag, width.toFloat(), height.toFloat(), picture.width.toFloat(), picture.height.toFloat()))
                    } else {
                        selection = null
                        invalidate()
                    }
                }
            }
            MotionEvent.ACTION_CANCEL -> {
                dragging = false
                selection = null
                invalidate()
            }
        }
        return true
    }

    fun cancel() = finish(null)

    private fun finish(crop: SourceCrop?) {
        if (settled) return
        settled = true
        onSelected(crop)
    }
}
