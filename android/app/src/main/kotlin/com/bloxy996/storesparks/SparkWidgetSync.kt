package com.bloxy996.storesparks

import android.content.Context
import java.util.concurrent.Executors
import org.json.JSONObject

// Background reads behind the home-screen widget. The widget itself renders
// only SharedPreferences copies: a launcher-driven update must never wait on
// a sleeping server or Drive. A failed read leaves the last good copy in
// place and says so in the widget's status line.
object SparkWidgetSync {
    private val io = Executors.newSingleThreadExecutor()
    @Volatile private var running = false

    fun refresh(context: Context) {
        val app = context.applicationContext
        val prefs = SparkQueue.prefs(app)
        prefs.edit().putBoolean("widgetSyncing", true).apply()
        SparkWidgetProvider.renderAll(app)
        if (running) return
        running = true
        io.execute {
            var error = ""
            try {
                val key = prefs.getString("key", null)
                val api = prefs.getString("api", null)
                if (key.isNullOrEmpty() || api.isNullOrEmpty()) {
                    error = "Link the phone to sync the widget."
                } else {
                    var failures = 0
                    var relink = false
                    fun cacheArray(path: String, keyName: String, field: String) {
                        try {
                            val (status, body) = SparkQueue.request(api, key, "GET", path, null)
                            if (status == 200) {
                                prefs.edit().putString(keyName, JSONObject(body).getJSONArray(field).toString()).apply()
                            } else {
                                failures += 1
                                if (status == 401) relink = true
                            }
                        } catch (e: Exception) {
                            failures += 1
                        }
                    }
                    cacheArray("/api/sparks/recent?limit=8", "widgetSparksCache", "sparks")
                    cacheArray("/api/tasks", "tasksCache", "tasks")
                    cacheArray("/api/special-notes", "specialNotesCache", "notes")
                    error = when {
                        relink -> "The phone link expired. Link the phone again."
                        failures == 3 -> "Widget is offline; showing the last sync."
                        failures > 0 -> "Some widget data did not sync."
                        else -> ""
                    }
                }
            } catch (e: Exception) {
                error = "Widget is offline; showing the last sync."
            } finally {
                prefs.edit().putBoolean("widgetSyncing", false).putString("widgetError", error).apply()
                running = false
                SparkWidgetProvider.renderAll(app)
            }
        }
    }
}
