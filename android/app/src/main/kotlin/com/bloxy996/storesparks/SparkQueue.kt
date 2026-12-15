package com.bloxy996.storesparks

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.SharedPreferences
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

// ---------------------------------------------------------------------------
// What the floating panel saves, and how it reaches the store.
//
// Save puts each line in an on-device queue first (SharedPreferences), so
// it never waits on the network. flush() then posts the queue to the
// server's /api/sparks/append with the key the web app handed over when the
// phone was linked (storesparks://link, see SparkCaptureActivity). A failed
// send leaves the queue alone and books a JobScheduler job that retries
// once there is a connection. The server skips ids it already has, so a
// retry never adds a spark twice.
// ---------------------------------------------------------------------------
object SparkQueue {
    private const val PREFS = "sparks"
    private const val JOB_ID = 1
    private const val BATCH = 200
    private const val LINK_WINDOW_MS = 10 * 60 * 1000L
    private val io = Executors.newSingleThreadExecutor()

    fun prefs(context: Context): SharedPreferences = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun isLinked(context: Context) = !prefs(context).getString("key", null).isNullOrEmpty()

    // The link only lands if this app asked for it moments ago, so another
    // app or page can't point the queue at a server of its own.
    // Returns the page to open: it carries a one-time code that the link
    // must bring back.
    fun expectLink(context: Context): String {
        val state = java.util.UUID.randomUUID().toString()
        prefs(context).edit().putLong("linkAskedAt", System.currentTimeMillis()).putString("linkState", state).apply()
        return "$SPARK_LINK_URL&state=$state"
    }

    fun link(context: Context, key: String?, api: String?, state: String?): Boolean {
        val p = prefs(context)
        val asked = p.getLong("linkAskedAt", 0)
        val expected = p.getString("linkState", null)
        if (key.isNullOrEmpty() || api.isNullOrEmpty() || !api.startsWith(SPARK_API_SCHEME)) return false
        if (expected.isNullOrEmpty() || state != expected) return false
        if (System.currentTimeMillis() - asked > LINK_WINDOW_MS) return false
        p.edit().putString("key", key).putString("api", api.trimEnd('/')).remove("linkAskedAt").remove("linkState").putBoolean("needsLink", false).apply()
        flush(context)
        refreshCategories(context)
        return true
    }

    fun needsLink(context: Context) = !isLinked(context) || prefs(context).getBoolean("needsLink", false)

    @Synchronized
    private fun readQueue(context: Context): JSONArray = JSONArray(prefs(context).getString("queue", "[]"))

    @Synchronized
    fun waiting(context: Context) = readQueue(context).length()

    // One spark per line, like the web form.
    @Synchronized
    fun add(context: Context, text: String, category: String): Int {
        val queue = readQueue(context)
        val now = System.currentTimeMillis()
        var count = 0
        text.split('\n').map { it.replace(Regex("[\\t\\r]+"), " ").trim() }.filter { it.isNotEmpty() }.forEach { line ->
            val id = now.toString(36) + "-" + (1..6).map { "abcdefghijklmnopqrstuvwxyz0123456789".random() }.joinToString("")
            queue.put(JSONObject().put("id", id).put("createdAt", now).put("category", category.trim().trim('/')).put("text", line))
            count += 1
        }
        if (count > 0) {
            prefs(context).edit().putString("queue", queue.toString()).commit()
            flush(context)
        }
        return count
    }

    @Synchronized
    private fun drop(context: Context, sent: JSONArray) {
        val ids = (0 until sent.length()).map { sent.getJSONObject(it).getString("id") }.toSet()
        val queue = readQueue(context)
        val rest = JSONArray()
        for (i in 0 until queue.length()) if (queue.getJSONObject(i).getString("id") !in ids) rest.put(queue.getJSONObject(i))
        prefs(context).edit().putString("queue", rest.toString()).commit()
    }

    fun flush(context: Context, done: ((Boolean) -> Unit)? = null) {
        val app = context.applicationContext
        io.execute {
            val ok = send(app)
            if (!ok && isLinked(app)) scheduleRetry(app)
            done?.invoke(ok)
        }
    }

    // true when nothing is left to send.
    private fun send(context: Context): Boolean {
        val p = prefs(context)
        val key = p.getString("key", null) ?: return waiting(context) == 0
        val api = p.getString("api", null) ?: return false
        // The server takes at most 500 per call; only what was sent is dropped.
        val queue = readQueue(context)
        if (queue.length() == 0) return true
        val batch = JSONArray()
        for (i in 0 until minOf(queue.length(), BATCH)) batch.put(queue.getJSONObject(i))
        return try {
            val status = request(api, key, "POST", "/api/sparks/append", JSONObject().put("sparks", batch).toString()).first
            when (status) {
                200 -> {
                    drop(context, batch)
                    p.edit().putBoolean("needsLink", false).apply()
                    waiting(context) == 0 || send(context)
                }
                401 -> {
                    p.edit().putBoolean("needsLink", true).apply()
                    false
                }
                else -> false
            }
        } catch (e: Exception) {
            false
        }
    }

    fun categories(context: Context): List<String> {
        val saved = JSONArray(prefs(context).getString("categories", "[]"))
        return (0 until saved.length()).map { saved.getString(it) }
    }

    // The last few categories used on this phone: the server's list does not
    // know them until the web app has taken the sparks in.
    private fun recentHere(context: Context): List<String> {
        val saved = JSONArray(prefs(context).getString("recentHere", "[]"))
        return (0 until saved.length()).map { saved.getString(it) }
    }

    // Puts a just-used category first without waiting for the server.
    fun rememberCategory(context: Context, category: String) {
        if (category.isBlank()) return
        val next = listOf(category) + categories(context).filter { it != category }
        val recent = (listOf(category) + recentHere(context).filter { it != category }).take(5)
        prefs(context).edit().putString("categories", JSONArray(next).toString()).putString("recentHere", JSONArray(recent).toString()).apply()
    }

    fun refreshCategories(context: Context) {
        val app = context.applicationContext
        io.execute {
            val p = prefs(app)
            val key = p.getString("key", null) ?: return@execute
            val api = p.getString("api", null) ?: return@execute
            try {
                val (status, body) = request(api, key, "GET", "/api/sparks/categories", null)
                if (status == 200) {
                    val server = JSONObject(body).getJSONArray("categories")
                    val list = (0 until server.length()).map { server.getString(it) }
                    p.edit().putString("categories", JSONArray((recentHere(app) + list).distinct()).toString()).apply()
                }
            } catch (e: Exception) {
                // Keep the cached list.
            }
        }
    }

    private fun request(api: String, key: String, method: String, path: String, body: String?): Pair<Int, String> {
        val conn = URL(api + path).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 15000
            conn.readTimeout = 30000
            conn.setRequestProperty("Authorization", "Bearer $key")
            if (body != null) {
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json")
                conn.outputStream.use { it.write(body.toByteArray()) }
            }
            val status = conn.responseCode
            val text = (if (status in 200..299) conn.inputStream else conn.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
            return status to text
        } finally {
            conn.disconnect()
        }
    }

    private fun scheduleRetry(context: Context) {
        val job = JobInfo.Builder(JOB_ID, ComponentName(context, SparkFlushJob::class.java))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setBackoffCriteria(30_000, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
            .setMinimumLatency(15_000)
            .setPersisted(false)
            .build()
        context.getSystemService(JobScheduler::class.java).schedule(job)
    }
}

// Retries the queue when the phone is back online.
class SparkFlushJob : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        SparkQueue.flush(this) { ok -> jobFinished(params, !ok && !SparkQueue.needsLink(this)) }
        return true
    }

    override fun onStopJob(params: JobParameters) = true
}
