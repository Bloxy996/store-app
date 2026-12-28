package com.bloxy996.storesparks

import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

// Geometry for the frozen-frame screenshot crop. Kept free of android.graphics
// so the coordinate mapping is directly testable in local JVM tests.

data class DragRect(val x: Float, val y: Float, val width: Float, val height: Float)
data class SourceCrop(val x: Int, val y: Int, val width: Int, val height: Int)

// A drag in either direction, in view pixels.
fun normalizeDragRect(startX: Float, startY: Float, endX: Float, endY: Float): DragRect {
    val left = min(startX, endX)
    val top = min(startY, endY)
    return DragRect(left, top, kotlin.math.abs(endX - startX), kotlin.math.abs(endY - startY))
}

// Where a source image sits inside a view using fit-centre scaling,
// including any letterboxing.
fun containedImageRect(viewWidth: Float, viewHeight: Float, sourceWidth: Float, sourceHeight: Float): DragRect {
    if (viewWidth <= 0f || viewHeight <= 0f || sourceWidth <= 0f || sourceHeight <= 0f) {
        return DragRect(0f, 0f, 0f, 0f)
    }
    val scale = min(viewWidth / sourceWidth, viewHeight / sourceHeight)
    val width = sourceWidth * scale
    val height = sourceHeight * scale
    return DragRect((viewWidth - width) / 2f, (viewHeight - height) / 2f, width, height)
}

private fun intersect(rect: DragRect, bounds: DragRect): DragRect? {
    val x1 = max(rect.x, bounds.x)
    val y1 = max(rect.y, bounds.y)
    val x2 = min(rect.x + rect.width, bounds.x + bounds.width)
    val y2 = min(rect.y + rect.height, bounds.y + bounds.height)
    return if (x2 > x1 && y2 > y1) DragRect(x1, y1, x2 - x1, y2 - y1) else null
}

// A view-space drag on the fit-centre frame, as integer pixels of the
// captured frame. null when the drag misses the picture entirely.
fun viewportToSourceCrop(rect: DragRect, viewWidth: Float, viewHeight: Float, sourceWidth: Float, sourceHeight: Float): SourceCrop? {
    val frame = containedImageRect(viewWidth, viewHeight, sourceWidth, sourceHeight)
    val inside = intersect(rect, frame)
    if (inside == null || frame.width <= 0f || frame.height <= 0f) return null
    val sx = (inside.x - frame.x) / frame.width * sourceWidth
    val sy = (inside.y - frame.y) / frame.height * sourceHeight
    val sx2 = (inside.x + inside.width - frame.x) / frame.width * sourceWidth
    val sy2 = (inside.y + inside.height - frame.y) / frame.height * sourceHeight
    val x = max(0, floor(sx).toInt())
    val y = max(0, floor(sy).toInt())
    val right = min(sourceWidth.toInt(), ceil(sx2).toInt())
    val bottom = min(sourceHeight.toInt(), ceil(sy2).toInt())
    return if (right > x && bottom > y) SourceCrop(x, y, right - x, bottom - y) else null
}
