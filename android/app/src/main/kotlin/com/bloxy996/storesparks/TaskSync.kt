package com.bloxy996.storesparks

import android.content.Context
import android.os.Handler
import android.os.Looper
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

// Reads and mutates the shared checkbox task list through the server, which
// writes `.store/tasks.json` in Drive. The last server list is cached only as
// a read-through copy so the launcher can show it while offline or while the
// server wakes; changes themselves require the network and are never queued.
object TaskSync {
    private val io = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())

    fun cached(context: Context): JSONArray = try {
        JSONArray(SparkQueue.prefs(context).getString("tasksCache", "[]"))
    } catch (e: Exception) {
        JSONArray()
    }

    private fun saveCache(context: Context, tasks: JSONArray) {
        SparkQueue.prefs(context).edit().putString("tasksCache", tasks.toString()).apply()
        SparkWidgetProvider.renderAll(context)
    }

    fun load(context: Context, done: (JSONArray?, String?) -> Unit) {
        val app = context.applicationContext
        io.execute {
            val p = SparkQueue.prefs(app)
            val key = p.getString("key", null)
            val api = p.getString("api", null)
            if (key.isNullOrEmpty() || api.isNullOrEmpty()) {
                main.post { done(null, "Link the phone to sync tasks.") }
                return@execute
            }
            try {
                val (status, body) = SparkQueue.request(api, key, "GET", "/api/tasks", null)
                if (status == 200) {
                    val tasks = JSONObject(body).getJSONArray("tasks")
                    saveCache(app, tasks)
                    main.post { done(tasks, null) }
                } else {
                    main.post { done(null, if (status == 401) "The phone link expired. Link the phone again." else "Tasks did not sync (HTTP $status).") }
                }
            } catch (e: Exception) {
                main.post { done(null, "Tasks are offline; showing the last synced list.") }
            }
        }
    }

    fun mutate(context: Context, change: JSONObject, done: (JSONArray?, String?) -> Unit) {
        val app = context.applicationContext
        io.execute {
            val p = SparkQueue.prefs(app)
            val key = p.getString("key", null)
            val api = p.getString("api", null)
            if (key.isNullOrEmpty() || api.isNullOrEmpty()) {
                main.post { done(null, "Link the phone to sync tasks.") }
                return@execute
            }
            try {
                val (status, body) = SparkQueue.request(api, key, "POST", "/api/tasks/mutate", change.toString())
                if (status == 200) {
                    val tasks = JSONObject(body).getJSONArray("tasks")
                    saveCache(app, tasks)
                    main.post { done(tasks, null) }
                } else {
                    main.post { done(null, if (status == 401) "The phone link expired. Link the phone again." else "The task change did not sync (HTTP $status).") }
                }
            } catch (e: Exception) {
                main.post { done(null, "The task change did not sync while offline.") }
            }
        }
    }
}
