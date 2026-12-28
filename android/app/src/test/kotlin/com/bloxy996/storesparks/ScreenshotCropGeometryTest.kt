package com.bloxy996.storesparks

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ScreenshotCropGeometryTest {
    @Test
    fun normalizeDragRectHandlesDragsInEitherDirection() {
        assertEquals(DragRect(10f, 20f, 30f, 40f), normalizeDragRect(10f, 20f, 40f, 60f))
        assertEquals(DragRect(10f, 20f, 30f, 40f), normalizeDragRect(40f, 60f, 10f, 20f))
    }

    @Test
    fun containedImageRectLetterboxesTheCapturedFrame() {
        assertEquals(DragRect(250f, 0f, 500f, 500f), containedImageRect(1000f, 500f, 1000f, 1000f))
        assertEquals(DragRect(0f, 250f, 500f, 500f), containedImageRect(500f, 1000f, 1000f, 1000f))
    }

    @Test
    fun viewportToSourceCropMapsASelectionIntoCapturePixels() {
        assertEquals(
            SourceCrop(0, 0, 1000, 1000),
            viewportToSourceCrop(DragRect(250f, 0f, 500f, 500f), 1000f, 500f, 1000f, 1000f),
        )
        assertEquals(
            SourceCrop(500, 200, 200, 200),
            viewportToSourceCrop(DragRect(500f, 100f, 100f, 100f), 1000f, 500f, 1000f, 1000f),
        )
    }

    @Test
    fun viewportToSourceCropClipsDragsToThePictureAndRejectsMisses() {
        assertEquals(
            SourceCrop(0, 0, 100, 200),
            viewportToSourceCrop(DragRect(0f, 0f, 300f, 100f), 1000f, 500f, 1000f, 1000f),
        )
        assertNull(viewportToSourceCrop(DragRect(0f, 0f, 200f, 100f), 1000f, 500f, 1000f, 1000f))
    }
}
