package com.bloxy996.storesparks

import org.junit.Assert.assertEquals
import org.junit.Test

class PendingOrphansTest {
    @Test
    fun onlyOldUnreferencedPendingFilesAreCleaned() {
        val files = listOf(
            "/pending/orphan-old" to 1_000L,
            "/pending/used-old" to 1_000L,
            "/pending/orphan-new" to 9_000L
        )
        assertEquals(
            listOf("/pending/orphan-old"),
            SparkQueue.orphanedPendingPaths(files, setOf("/pending/used-old"), now = 10_000L, graceMs = 5_000L)
        )
    }
}
