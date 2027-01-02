package com.bloxy996.storesparks

import android.content.Context
import android.os.Handler
import android.os.Looper
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

// Linked-phone access to the bookmarked/offline notes shown in the launcher.
// The server owns the Drive writes; this object is a small asynchronous HTTP
// wrapper with a read-through cache for the list.
object SpecialNoteSync {
    private val io = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())

    fun cached(context: Context): JSONArray = try {
        JSONArray(SparkQueue.prefs(context).getString("specialNotesCache", "[]"))
    } catch (e: Exception) {
        JSONArray()
    }

    private fun saveCache(context: Context, notes: JSONArray) {
        SparkQueue.prefs(context).edit().putString("specialNotesCache", notes.toString()).apply()
        SparkWidgetProvider.renderAll(context)
    }

    private fun credentials(context: Context): Pair<String, String>? {
        val p = SparkQueue.prefs(context)
        val key = p.getString("key", null)
        val api = p.getString("api", null)
        return if (key.isNullOrEmpty() || api.isNullOrEmpty()) null else api to key
    }

    private fun errorFor(status: Int, action: String) = when (status) {
        401 -> "The phone link expired. Link the phone again."
        404 -> "That note is no longer in the special list."
        else -> "$action did not sync (HTTP $status)."
    }

    fun load(context: Context, done: (JSONArray?, String?) -> Unit) {
        val app = context.applicationContext
        io.execute {
            val cred = credentials(app)
            if (cred == null) {
                main.post { done(null, "Link the phone to sync notes.") }
                return@execute
            }
            try {
                val (status, body) = SparkQueue.request(cred.first, cred.second, "GET", "/api/special-notes", null)
                if (status == 200) {
                    val notes = JSONObject(body).getJSONArray("notes")
                    saveCache(app, notes)
                    main.post { done(notes, null) }
                } else main.post { done(null, errorFor(status, "Notes")) }
            } catch (e: Exception) {
                main.post { done(null, "Notes are offline; showing the last synced list.") }
            }
        }
    }

    fun create(context: Context, name: String, done: (JSONArray?, String?) -> Unit) =
        mutateList(context, "/api/special-notes/create", JSONObject().put("name", name), "Create", done)

    fun delete(context: Context, id: String, done: (JSONArray?, String?) -> Unit) =
        mutateList(context, "/api/special-notes/delete", JSONObject().put("id", id), "Delete", done)

    fun rename(context: Context, id: String, name: String, baseModifiedTime: () -> String, updateRevision: (String) -> Unit, done: (JSONObject?, String?) -> Unit) {
        val app = context.applicationContext
        io.execute {
            val cred = credentials(app)
            if (cred == null) {
                main.post { done(null, "Link the phone to sync notes.") }
                return@execute
            }
            try {
                val (status, body) = SparkQueue.request(cred.first, cred.second, "POST", "/api/special-notes/rename", JSONObject().put("id", id).put("name", name).put("baseModifiedTime", baseModifiedTime()).toString())
                if (status == 200) {
                    val data = JSONObject(body)
                    val note = data.getJSONObject("note")
                    note.optString("modifiedTime").takeIf { it.isNotEmpty() }?.let(updateRevision)
                    data.optJSONArray("notes")?.let { saveCache(app, it) }
                    main.post { done(note, null) }
                } else main.post { done(null, errorFor(status, "Rename")) }
            } catch (e: Exception) {
                main.post { done(null, "Rename did not sync while offline.") }
            }
        }
    }

    private fun mutateList(context: Context, path: String, body: JSONObject, action: String, done: (JSONArray?, String?) -> Unit) {
        val app = context.applicationContext
        io.execute {
            val cred = credentials(app)
            if (cred == null) {
                main.post { done(null, "Link the phone to sync notes.") }
                return@execute
            }
            try {
                val (status, text) = SparkQueue.request(cred.first, cred.second, "POST", path, body.toString())
                if (status == 200) {
                    val notes = JSONObject(text).getJSONArray("notes")
                    saveCache(app, notes)
                    main.post { done(notes, null) }
                } else main.post { done(null, errorFor(status, action)) }
            } catch (e: Exception) {
                main.post { done(null, "$action did not sync while offline.") }
            }
        }
    }

    fun read(context: Context, id: String, done: (JSONObject?, String?, String?) -> Unit) {
        val app = context.applicationContext
        io.execute {
            val cred = credentials(app)
            if (cred == null) {
                main.post { done(null, null, "Link the phone to sync notes.") }
                return@execute
            }
            try {
                val (status, body) = SparkQueue.request(cred.first, cred.second, "POST", "/api/special-notes/content", JSONObject().put("id", id).toString())
                if (status == 200) {
                    val data = JSONObject(body)
                    main.post { done(data.getJSONObject("note"), data.getString("content"), null) }
                } else main.post { done(null, null, errorFor(status, "Open")) }
            } catch (e: Exception) {
                main.post { done(null, null, "The note could not be opened while offline.") }
            }
        }
    }

    fun save(context: Context, id: String, content: String, baseModifiedTime: () -> String, updateRevision: (String) -> Unit, done: (Boolean, String?, String?) -> Unit) {
        val app = context.applicationContext
        io.execute {
            val cred = credentials(app)
            if (cred == null) {
                main.post { done(false, "Link the phone to sync notes.", null) }
                return@execute
            }
            try {
                val (status, body) = SparkQueue.request(cred.first, cred.second, "POST", "/api/special-notes/save", JSONObject().put("id", id).put("content", content).put("baseModifiedTime", baseModifiedTime()).toString())
                if (status == 200) {
                    val stamp = JSONObject(body).optString("modifiedTime")
                    stamp.takeIf { it.isNotEmpty() }?.let(updateRevision)
                    main.post { done(true, null, stamp) }
                } else main.post { done(false, errorFor(status, "Save"), null) }
            } catch (e: Exception) {
                main.post { done(false, "Save did not sync while offline.", null) }
            }
        }
    }
}
