package com.bloxy996.storesparks

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.SharedPreferences
import java.io.File
import java.io.IOException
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
// send leaves the queue alone, marks what failed, and books a JobScheduler
// job that retries once there is a connection. The launcher screen reads
// the same queue plus flush progress. The server skips ids it already has,
// so a retry never adds a spark twice. Queue and progress each live in a
// preferences file of their own: Android rewrites a preferences file whole,
// so a keystroke or uploaded percent must not rewrite every queued spark.
//
// Pictures and clips (photo, screenshot, picked file, recording) wait as
// files in filesDir/pending. Until Save they are the draft's attachments
// ("draftFiles"); Save moves them into a queue entry, an image or audio
// spark whose text is the caption. Sending uploads each file straight to
// Drive through a one-time URL from /api/sparks/upload-session, keeps the
// Drive id in the queue (so a retry does not upload it twice), then names
// the ids in the append.
// ---------------------------------------------------------------------------
object SparkQueue {
    const val MAX_FILE_BYTES = 200L * 1024 * 1024
    // The server's MAX_FILES_PER_SPARK.
    private const val MAX_FILES_PER_SPARK = 20

    private const val PREFS = "sparks"
    private const val QUEUE_PREFS = "sparks_queue"
    private const val PROGRESS_PREFS = "sparks_progress"
    private const val JOB_ID = 1
    private const val PENDING_ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000L
    private const val BATCH = 200
    // The server accepts a 2 MB append. Stay well under it: files that
    // upload during this flush add their Drive ids to each spark's JSON.
    private const val MAX_APPEND_BYTES = 1500 * 1024
    private const val LINK_WINDOW_MS = 10 * 60 * 1000L
    private val io = Executors.newSingleThreadExecutor()

    fun prefs(context: Context): SharedPreferences = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    // The large queue and its draft attachments. Values left in the old
    // combined preferences file are moved here once, so upgrading the app
    // never strands queued sparks.
    @Synchronized
    fun queuePrefs(context: Context): SharedPreferences {
        val app = context.applicationContext
        val main = prefs(app)
        val queue = app.getSharedPreferences(QUEUE_PREFS, Context.MODE_PRIVATE)
        if (main.contains("queue") || main.contains("draftFiles")) {
            val edit = queue.edit()
            if (main.contains("queue")) edit.putString("queue", main.getString("queue", "[]"))
            if (main.contains("draftFiles")) edit.putString("draftFiles", main.getString("draftFiles", "[]"))
            edit.apply()
            main.edit().remove("queue").remove("draftFiles").apply()
        }
        return queue
    }

    // Small, frequently written flush progress. Kept apart for the same
    // reason: one percent update used to rewrite the whole queue.
    @Synchronized
    fun progressPrefs(context: Context): SharedPreferences {
        val app = context.applicationContext
        val main = prefs(app)
        val progress = app.getSharedPreferences(PROGRESS_PREFS, Context.MODE_PRIVATE)
        val keys = listOf("flushBytes", "flushSent", "flushDone", "flushTotal", "flushing", "lastSendError")
        if (keys.any { main.contains(it) }) {
            val edit = progress.edit()
            keys.forEach { key ->
                when (val value = main.all[key]) {
                    is Long -> edit.putLong(key, value)
                    is Int -> edit.putInt(key, value)
                    is Boolean -> edit.putBoolean(key, value)
                    is String -> edit.putString(key, value)
                }
            }
            edit.apply()
            val old = main.edit()
            keys.forEach { old.remove(it) }
            old.apply()
        }
        return progress
    }

    fun isLinked(context: Context) = !prefs(context).getString("key", null).isNullOrEmpty()

    // The link only lands if this app asked for it moments ago, so another
    // app or page can't point the queue at a server of its own.
    // Returns the page of `site` to open: it carries a one-time code that the
    // link must bring back.
    fun expectLink(context: Context, site: String): String {
        val state = java.util.UUID.randomUUID().toString()
        prefs(context).edit().putLong("linkAskedAt", System.currentTimeMillis()).putString("linkState", state).apply()
        return "$site?link=phone&state=$state"
    }

    fun link(context: Context, key: String?, api: String?, state: String?): Boolean {
        val p = prefs(context)
        val asked = p.getLong("linkAskedAt", 0)
        val expected = p.getString("linkState", null)
        if (key.isNullOrEmpty() || api.isNullOrEmpty() || !api.startsWith(SPARK_API_SCHEME)) return false
        if (expected.isNullOrEmpty() || state != expected) return false
        if (System.currentTimeMillis() - asked > LINK_WINDOW_MS) return false
        p.edit().putString("key", key).putString("api", api.trimEnd('/')).remove("linkAskedAt").remove("linkState").putBoolean("needsLink", false).apply()
        SparkWidgetProvider.refresh(context)
        flush(context)
        refreshCategories(context)
        return true
    }

    fun needsLink(context: Context) = !isLinked(context) || prefs(context).getBoolean("needsLink", false)

    @Synchronized
    private fun readQueue(context: Context): JSONArray = JSONArray(queuePrefs(context).getString("queue", "[]"))

    @Synchronized
    fun waiting(context: Context) = readQueue(context).length()

    // The queued sparks as stored on the phone, for the full app's queue
    // details. Callers read only; sending owns any writes.
    fun queued(context: Context): JSONArray = readQueue(context)

    // `percent` is how much of this flush's files has gone up, by size; -1
    // when it has no files to upload.
    data class Progress(val done: Int, val total: Int, val flushing: Boolean, val error: String, val percent: Int)

    fun progress(context: Context): Progress {
        val p = progressPrefs(context)
        val bytes = p.getLong("flushBytes", 0)
        val percent = if (bytes > 0) (p.getLong("flushSent", 0) * 100 / bytes).toInt().coerceIn(0, 100) else -1
        return Progress(p.getInt("flushDone", 0), p.getInt("flushTotal", 0), p.getBoolean("flushing", false), p.getString("lastSendError", "").orEmpty(), percent)
    }

    // Files already uploaded or permanently skipped, out of all files attached
    // to this queued spark.
    fun fileCounts(spark: JSONObject): Pair<Int, Int> {
        val attached = files(spark)
        return attached.count { it.has("id") || it.optBoolean("skip") } to attached.size
    }

    fun pendingDir(context: Context): File = File(context.filesDir, "pending").apply { mkdirs() }

    // The draft's pictures and clips: [{ path, kind: "image"|"audio"|"video", mime }].
    @Synchronized
    fun draftFiles(context: Context): JSONArray = JSONArray(queuePrefs(context).getString("draftFiles", "[]"))

    private fun readTags(context: Context, key: String): List<String> {
        val saved = JSONArray(prefs(context).getString(key, "[]"))
        return (0 until saved.length()).map { saved.getString(it) }
    }

    fun draftTags(context: Context) = readTags(context, "draftTags")
    fun recentTags(context: Context) = readTags(context, "recentTags")

    fun cleanTags(tags: List<String>): List<String> = tags.map {
        it.replace(Regex("[\\s\\p{Z}\\uFEFF;,]+"), " ").trim().trimStart('#').trimStart()
    }.filter { it.isNotEmpty() }.distinctBy { it.lowercase() }

    fun saveDraftTags(context: Context, tags: List<String>) {
        prefs(context).edit().putString("draftTags", JSONArray(tags).toString()).apply()
    }

    // A file the server would refuse (MAX_UPLOAD_BYTES in
    // server/src/routes/sparks.js) is turned down here, where it can be said.
    @Synchronized
    fun addDraftFile(context: Context, file: File, kind: String, mime: String) {
        if (file.length() > MAX_FILE_BYTES) {
            file.delete()
            android.os.Handler(android.os.Looper.getMainLooper()).post {
                android.widget.Toast.makeText(context.applicationContext, R.string.media_too_large, android.widget.Toast.LENGTH_LONG).show()
            }
            return
        }
        val files = draftFiles(context).put(JSONObject().put("path", file.path).put("kind", kind).put("mime", mime))
        queuePrefs(context).edit().putString("draftFiles", files.toString()).commit()
    }

    @Synchronized
    fun removeDraftFile(context: Context, path: String) {
        val files = draftFiles(context)
        val rest = JSONArray()
        for (i in 0 until files.length()) if (files.getJSONObject(i).getString("path") != path) rest.put(files.getJSONObject(i))
        queuePrefs(context).edit().putString("draftFiles", rest.toString()).commit()
        File(path).delete()
    }

    // One spark per line, like the web form. With pictures or clips
    // attached it is one spark and the text its caption, also like there.
    @Synchronized
    fun add(context: Context, text: String, category: String, tags: List<String>, groupMedia: Boolean = true): Int {
        val queue = readQueue(context)
        val now = System.currentTimeMillis()
        val lines = text.split('\n').map { it.replace(Regex("[\\t\\r]+"), " ").trim() }.filter { it.isNotEmpty() }
        fun entry(line: String) = JSONObject()
            .put("id", now.toString(36) + "-" + (1..6).map { "abcdefghijklmnopqrstuvwxyz0123456789".random() }.joinToString(""))
            .put("createdAt", now).put("category", category.trim().trim('/')).put("text", line)
            .put("tags", JSONArray(tags))
        val files = draftFiles(context)
        val edit = queuePrefs(context).edit()
        var count = lines.size
        if (files.length() > 0) {
            // A spark holds one kind, pictures, clips or videos (as on the
            // site): each kind attached is its own spark with the same caption.
            val kinds = (0 until files.length()).map { files.getJSONObject(it) }.groupBy { it.getString("kind") }
            // And at most 20 files each, the most the server keeps.
            val groups = if (groupMedia) kinds.values.flatMap { it.chunked(MAX_FILES_PER_SPARK) } else kinds.values.flatten().map { listOf(it) }
            groups.forEach { queue.put(entry(lines.joinToString(" ")).put("files", JSONArray(it))) }
            count = groups.size
            edit.putString("draftFiles", "[]")
        } else {
            lines.forEach { queue.put(entry(it)) }
        }
        if (count > 0) {
            val recent = (tags + recentTags(context)).distinctBy { it.lowercase() }.take(200)
            prefs(context).edit().putString("recentTags", JSONArray(recent).toString()).remove("draftTags").remove("draftTagInput").apply()
            edit.putString("queue", queue.toString()).commit()
            SparkWidgetProvider.renderAll(context)
            flush(context)
        }
        return count
    }

    // Files no draft or queued spark still references, after a day. A crash
    // between attaching and saving can otherwise leave large media in the
    // app's private storage forever. The grace period keeps a recording or
    // upload that is still being prepared safe.
    fun cleanPendingOrphans(context: Context, now: Long = System.currentTimeMillis()): Int {
        val referenced = mutableSetOf<String>()
        val drafts = draftFiles(context)
        for (i in 0 until drafts.length()) referenced.add(drafts.getJSONObject(i).getString("path"))
        val queue = readQueue(context)
        for (i in 0 until queue.length()) files(queue.getJSONObject(i)).forEach { referenced.add(it.getString("path")) }
        var removed = 0
        val files = pendingDir(context).listFiles()?.map { it.path to it.lastModified() } ?: emptyList()
        orphanedPendingPaths(files, referenced, now).forEach { path -> if (File(path).delete()) removed += 1 }
        return removed
    }

    // Pure rule, apart from Android's context: anything unreferenced but
    // younger than the grace period may still be in the middle of a capture.
    internal fun orphanedPendingPaths(files: List<Pair<String, Long>>, referenced: Set<String>, now: Long, graceMs: Long = PENDING_ORPHAN_GRACE_MS): List<String> =
        files.filter { (path, modified) -> path !in referenced && now - modified >= graceMs }.map { it.first }

    private fun files(spark: JSONObject): List<JSONObject> {
        val list = spark.optJSONArray("files") ?: return emptyList()
        return (0 until list.length()).map { list.getJSONObject(it) }
    }

    // Remembers what an upload came back with, so a retry skips that file.
    @Synchronized
    private fun markFile(context: Context, sparkId: String, path: String, key: String, value: Any) {
        val queue = readQueue(context)
        for (i in 0 until queue.length()) {
            val spark = queue.getJSONObject(i)
            if (spark.getString("id") == sparkId) files(spark).filter { it.getString("path") == path }.forEach { it.put(key, value) }
        }
        queuePrefs(context).edit().putString("queue", queue.toString()).commit()
    }

    @Synchronized
    private fun markSparks(context: Context, ids: Collection<String>, state: String, error: String = "") {
        if (ids.isEmpty()) return
        val queue = readQueue(context)
        for (i in 0 until queue.length()) {
            val spark = queue.getJSONObject(i)
            if (spark.getString("id") in ids) {
                spark.put("sendState", state)
                if (error.isEmpty()) spark.remove("sendError") else spark.put("sendError", error)
            }
        }
        queuePrefs(context).edit().putString("queue", queue.toString()).commit()
        SparkWidgetProvider.renderAll(context)
    }

    private fun progressStep(context: Context) {
        val p = progressPrefs(context)
        p.edit().putInt("flushDone", p.getInt("flushDone", 0) + 1).apply()
    }

    // Counts `n` uploaded bytes. Written only when the percentage moves:
    // every write saves the whole preferences file, queue included.
    private fun sentStep(context: Context, n: Long) {
        val p = progressPrefs(context)
        val bytes = p.getLong("flushBytes", 0)
        if (bytes <= 0) return
        unsaved += n
        val sent = p.getLong("flushSent", 0)
        if ((sent + unsaved) * 100 / bytes > sent * 100 / bytes) {
            p.edit().putLong("flushSent", sent + unsaved).apply()
            unsaved = 0
        }
    }
    private var unsaved = 0L // only touched on the io thread

    // Sends a spark's files that are not on Drive yet. Returns the status
    // that stopped it, or 200.
    private fun uploadFiles(context: Context, api: String, key: String, spark: JSONObject): Int {
        for (f in files(spark)) {
            if (f.has("id") || f.optBoolean("skip")) continue
            val file = File(f.getString("path"))
            fun mark(name: String, value: Any) {
                f.put(name, value)
                markFile(context, spark.getString("id"), file.path, name, value)
            }
            if (file.length() == 0L) {
                mark("skip", true)
                continue
            }
            val mime = f.getString("mime")
            val (status, body) = request(api, key, "POST", "/api/sparks/upload-session", JSONObject().put("name", file.name).put("mimeType", mime).put("size", file.length()).toString())
            if (status == 400) {
                // The server will never take this file: the spark goes without it.
                mark("skip", true)
                progressStep(context)
                sentStep(context, file.length())
                continue
            }
            if (status != 200) return status
            val conn = URL(JSONObject(body).getString("url")).openConnection() as HttpURLConnection
            try {
                conn.requestMethod = "PUT"
                conn.connectTimeout = 15000
                conn.readTimeout = 120000
                conn.doOutput = true
                conn.setFixedLengthStreamingMode(file.length())
                conn.setRequestProperty("Content-Type", mime)
                conn.outputStream.use { out ->
                    file.inputStream().use { input ->
                        val buffer = ByteArray(64 * 1024)
                        while (true) {
                            val n = input.read(buffer)
                            if (n < 0) break
                            out.write(buffer, 0, n)
                            sentStep(context, n.toLong())
                        }
                    }
                }
                if (conn.responseCode !in 200..299) return 502
                mark("id", JSONObject(conn.inputStream.bufferedReader().use { it.readText() }).getString("id"))
                progressStep(context)
            } finally {
                conn.disconnect()
            }
        }
        return 200
    }

    // What /api/sparks/append takes: the spark with its files' Drive ids.
    private fun forServer(spark: JSONObject): JSONObject {
        val out = JSONObject(spark.toString())
        out.remove("files")
        out.remove("sendState")
        out.remove("sendError")
        val sent = files(spark).filter { it.has("id") }
        fun ids(kind: String) = JSONArray(sent.filter { it.getString("kind") == kind }.map { it.getString("id") })
        if (sent.isNotEmpty()) out.put("imageFileIds", ids("image")).put("audioFileIds", ids("audio")).put("videoFileIds", ids("video"))
        return out
    }

    @Synchronized
    private fun drop(context: Context, sent: JSONArray) {
        val ids = (0 until sent.length()).map { sent.getJSONObject(it).getString("id") }.toSet()
        val queue = readQueue(context)
        val rest = JSONArray()
        for (i in 0 until queue.length()) {
            val spark = queue.getJSONObject(i)
            if (spark.getString("id") !in ids) rest.put(spark) else files(spark).forEach { File(it.getString("path")).delete() }
        }
        queuePrefs(context).edit().putString("queue", rest.toString()).commit()
        prefs(context).edit().putBoolean("widgetNeedsRecentSync", true).apply()
        SparkWidgetProvider.renderAll(context)
    }

    fun flush(context: Context, done: ((Boolean) -> Unit)? = null) {
        val app = context.applicationContext
        io.execute {
            cleanPendingOrphans(app)
            val ok = send(app)
            if (!ok && isLinked(app)) scheduleRetry(app)
            done?.invoke(ok)
        }
    }

    // Work units in a flush: one append per spark plus one upload per file
    // that still has to reach Drive. Already uploaded files are not counted
    // again after a retry.
    private fun workLeft(spark: JSONObject) = 1 + files(spark).count {
        !it.has("id") && !it.optBoolean("skip") && File(it.getString("path")).length() > 0L
    }

    private fun bytesLeft(spark: JSONObject) = files(spark)
        .filter { !it.has("id") && !it.optBoolean("skip") }
        .sumOf { File(it.getString("path")).length() }

    private fun failureText(status: Int) = when (status) {
        401 -> "The phone link expired. Link the phone again."
        in 400..499 -> "The server refused the send (HTTP $status)."
        else -> "The server could not be reached (HTTP $status)."
    }

    // The next batch, small enough that its append body remains below the
    // server's limit even after freshly uploaded files add their ids. One
    // oversized spark still goes alone (the server may reject its caption,
    // but cutting the text would silently change the spark).
    private fun nextBatch(queue: JSONArray): JSONArray {
        val batch = JSONArray()
        var bytes = 32
        for (i in 0 until minOf(queue.length(), BATCH)) {
            val spark = queue.getJSONObject(i)
            val sparkBytes = forServer(spark).toString().toByteArray(Charsets.UTF_8).size + 1 + MAX_FILES_PER_SPARK * 64
            if (batch.length() > 0 && bytes + sparkBytes > MAX_APPEND_BYTES) break
            bytes += sparkBytes
            batch.put(spark)
        }
        return batch
    }

    // true when nothing is left to send. Sends batches until the queue is
    // empty, so the full app can show progress across the whole flush.
    private fun send(context: Context): Boolean {
        val p = prefs(context)
        val progress = progressPrefs(context)
        val key = p.getString("key", null) ?: return waiting(context) == 0
        val api = p.getString("api", null) ?: return false
        var queue = readQueue(context)
        if (queue.length() == 0) return true
        unsaved = 0
        progress.edit()
            .putLong("flushBytes", (0 until queue.length()).sumOf { bytesLeft(queue.getJSONObject(it)) })
            .putLong("flushSent", 0)
            .putBoolean("flushing", true)
            .putInt("flushDone", 0)
            .putInt("flushTotal", (0 until queue.length()).sumOf { workLeft(queue.getJSONObject(it)) })
            .remove("lastSendError")
            .apply()
        var batchIds = emptyList<String>()
        try {
            while (true) {
                queue = readQueue(context)
                if (queue.length() == 0) return true
                val batch = nextBatch(queue)
                batchIds = (0 until batch.length()).map { batch.getJSONObject(it).getString("id") }
                markSparks(context, batchIds, "sending")
                var status = 200
                val body = JSONArray()
                for (i in 0 until batch.length()) {
                    if (status == 200) status = uploadFiles(context, api, key, batch.getJSONObject(i))
                    body.put(forServer(batch.getJSONObject(i)))
                }
                if (status == 200) status = request(api, key, "POST", "/api/sparks/append", JSONObject().put("sparks", body).toString()).first
                if (status == 200) {
                    drop(context, batch)
                    repeat(batch.length()) { progressStep(context) }
                    p.edit().putBoolean("needsLink", false).apply()
                } else {
                    val error = failureText(status)
                    markSparks(context, batchIds, "failed", error)
                    progress.edit().putString("lastSendError", error).apply()
                    if (status == 401) p.edit().putBoolean("needsLink", true).apply()
                    return false
                }
            }
        } catch (e: Exception) {
            val error = "Network or server error. The sparks stayed on this phone."
            markSparks(context, batchIds, "failed", error)
            progress.edit().putString("lastSendError", error).apply()
            return false
        } finally {
            progress.edit().putBoolean("flushing", false).apply()
            if (p.getBoolean("widgetNeedsRecentSync", false)) {
                p.edit().remove("widgetNeedsRecentSync").apply()
                SparkWidgetProvider.refresh(context)
            }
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

    // Asks the usual server, then the stand-in, then the one the phone was
    // linked to, until one answers. A key works on any that share
    // SESSION_SECRET; "not linked" only counts once all of them were reached.
    fun request(api: String, key: String, method: String, path: String, body: String?): Pair<Int, String> {
        // Apps Script phone keys are not server keys: they are answered only
        // by the linked Web App, through its single doPost endpoint.
        if (key.startsWith("as1")) return callAppsScript(api, key, method, path, body)
        val servers = listOf(SPARK_APP_URL, BuildConfig.FALLBACK_API, api)
            .map { it.trimEnd('/') }.filter { it.startsWith(SPARK_API_SCHEME) }.distinct()
        var refused: Pair<Int, String>? = null
        var down: Pair<Int, String>? = null
        var error: IOException? = null
        for (server in servers) {
            try {
                val result = call(server, key, method, path, body)
                when {
                    result.first == 401 -> refused = result
                    result.first == 402 || result.first >= 500 -> down = result
                    else -> return result
                }
            } catch (e: IOException) {
                error = e
            }
        }
        error?.let { throw it }
        return refused ?: down!!
    }

    // Apps Script exposes one URL rather than REST paths. The path and the
    // semantic method travel inside this small envelope; the script answers
    // {status, body} because its own HTTP status is always the web app's.
    private fun callAppsScript(api: String, key: String, method: String, path: String, body: String?): Pair<Int, String> {
        val payload = JSONObject()
            .put("action", "phone")
            .put("key", key)
            .put("method", method)
            .put("path", path)
        if (body != null) payload.put("body", body)
        val bytes = payload.toString().toByteArray(Charsets.UTF_8)
        var target = api.trimEnd('/')
        var requestMethod = "POST"
        repeat(3) {
            val conn = URL(target).openConnection() as HttpURLConnection
            try {
                conn.requestMethod = requestMethod
                conn.connectTimeout = 15000
                conn.readTimeout = 90000
                conn.instanceFollowRedirects = false
                conn.doOutput = requestMethod == "POST"
                conn.setRequestProperty("Content-Type", "application/json")
                if (requestMethod == "POST") conn.outputStream.use { it.write(bytes) }
                val status = conn.responseCode
                if (status in 300..399) {
                    val location = conn.getHeaderField("Location")
                    if (!location.isNullOrEmpty()) {
                        target = URL(URL(target), location).toString()
                        // Apps Script answers a POST with a redirect to the
                        // one-time ContentService result URL, which is read
                        // back with GET rather than by posting again.
                        requestMethod = "GET"
                        return@repeat
                    }
                }
                val text = (if (status in 200..299) conn.inputStream else conn.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
                if (status !in 200..299) return status to text
                return try {
                    val envelope = JSONObject(text)
                    if (!envelope.has("status")) return 502 to text
                    val responseBody = when (val value = envelope.opt("body")) {
                        is JSONObject -> value.toString()
                        is JSONArray -> value.toString()
                        null -> "{}"
                        else -> value.toString()
                    }
                    envelope.getInt("status") to responseBody
                } catch (e: Exception) {
                    502 to text
                }
            } finally {
                conn.disconnect()
            }
        }
        return 502 to ""
    }

    private fun call(api: String, key: String, method: String, path: String, body: String?): Pair<Int, String> {
        val conn = URL(api + path).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 15000
            conn.readTimeout = 90000 // a sleeping free server takes a minute to wake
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
