package com.bloxy996.storesparks

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews
import java.util.UUID
import org.json.JSONArray

// The home-screen widget. RemoteViews cannot host a text field, so the
// widget is a live summary: the newest sparks (including ones still queued
// on the phone), quick capture, and one-tap ways into the shared tasks and
// special notes. SparkWidgetSync owns the network reads; this file only
// renders cached data, because widget updates must stay fast.
class SparkWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        renderAll(context)
        refresh(context)
    }

    override fun onAppWidgetOptionsChanged(context: Context, appWidgetManager: AppWidgetManager, appWidgetId: Int, newOptions: Bundle?) {
        renderAll(context)
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == ACTION_REFRESH && intent.getStringExtra(EXTRA_REFRESH_TOKEN) == refreshToken(context)) refresh(context)
    }

    private data class WidgetSpark(
        val id: String,
        val text: String,
        val category: String,
        val createdAt: Long,
        val untriaged: Boolean,
        val mediaKind: String,
        val mediaCount: Int,
        val sendState: String
    )

    companion object {
        const val ACTION_REFRESH = "com.bloxy996.storesparks.widget.REFRESH"
        private const val EXTRA_REFRESH_TOKEN = "refreshToken"
        private const val ROW_COUNT = 6

        // The widget receiver is exported for the launcher's system update
        // broadcasts, so its refresh action carries a phone-private token.
        // Another installed app cannot read it and therefore cannot use the
        // exported receiver to make the linked phone sync on demand.
        @Synchronized
        private fun refreshToken(context: Context): String {
            val prefs = SparkQueue.prefs(context)
            val saved = prefs.getString("widgetRefreshToken", null)
            if (!saved.isNullOrEmpty()) return saved
            val token = UUID.randomUUID().toString()
            prefs.edit().putString("widgetRefreshToken", token).apply()
            return token
        }

        fun refresh(context: Context) = SparkWidgetSync.refresh(context)

        fun renderAll(context: Context) {
            val app = context.applicationContext
            val manager = AppWidgetManager.getInstance(app)
            val ids = manager.getAppWidgetIds(ComponentName(app, SparkWidgetProvider::class.java))
            ids.forEach { render(app, manager, it) }
        }

        private fun render(context: Context, manager: AppWidgetManager, widgetId: Int) {
            val views = RemoteViews(context.packageName, R.layout.spark_widget)
            val addIntent = PendingIntent.getActivity(
                context,
                10,
                context.panelIntent(),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            views.setOnClickPendingIntent(R.id.widget_add, addIntent)

            val refreshIntent = PendingIntent.getBroadcast(
                context,
                11,
                Intent(context, SparkWidgetProvider::class.java)
                    .setAction(ACTION_REFRESH)
                    .putExtra(EXTRA_REFRESH_TOKEN, refreshToken(context)),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            views.setOnClickPendingIntent(R.id.widget_refresh, refreshIntent)

            views.setOnClickPendingIntent(R.id.widget_tasks_action, mainIntent(context, 12, "tasks"))
            views.setOnClickPendingIntent(R.id.widget_notes_action, mainIntent(context, 13, "notes"))

            val heightDp = manager.getAppWidgetOptions(widgetId).getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 180)
            val visibleRows = ((heightDp - 110) / 36).coerceIn(2, ROW_COUNT)
            val rows = sparkRows(context, visibleRows)
            val captureIntent = PendingIntent.getActivity(
                context,
                14,
                context.captureIntent("find"),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val rowIds = listOf(R.id.spark_row_1, R.id.spark_row_2, R.id.spark_row_3, R.id.spark_row_4, R.id.spark_row_5, R.id.spark_row_6)
            val textIds = listOf(R.id.spark_text_1, R.id.spark_text_2, R.id.spark_text_3, R.id.spark_text_4, R.id.spark_text_5, R.id.spark_text_6)
            val metaIds = listOf(R.id.spark_meta_1, R.id.spark_meta_2, R.id.spark_meta_3, R.id.spark_meta_4, R.id.spark_meta_5, R.id.spark_meta_6)
            for (i in 0 until ROW_COUNT) {
                val row = rows.getOrNull(i)
                if (row == null) {
                    views.setViewVisibility(rowIds[i], View.GONE)
                } else {
                    views.setViewVisibility(rowIds[i], View.VISIBLE)
                    views.setTextViewText(textIds[i], displayText(row))
                    views.setTextViewText(metaIds[i], metaText(row))
                    views.setOnClickPendingIntent(rowIds[i], captureIntent)
                }
            }

            val openTasks = openTaskCount(context)
            val noteCount = specialNoteCount(context)
            views.setTextViewText(R.id.widget_tasks_action, openTasks?.let { context.resources.getQuantityString(R.plurals.widget_tasks_count, it, it) } ?: context.getString(R.string.widget_tasks))
            views.setTextViewText(R.id.widget_notes_action, noteCount?.let { context.resources.getQuantityString(R.plurals.widget_notes_count, it, it) } ?: context.getString(R.string.widget_notes))

            val prefs = SparkQueue.prefs(context)
            val syncing = prefs.getBoolean("widgetSyncing", false)
            val error = prefs.getString("widgetError", "").orEmpty()
            val status = when {
                syncing -> context.getString(R.string.widget_syncing)
                error.isNotEmpty() -> error
                rows.isEmpty() -> context.getString(R.string.widget_empty)
                else -> ""
            }
            views.setTextViewText(R.id.widget_status, status)
            views.setViewVisibility(R.id.widget_status, if (status.isEmpty()) View.GONE else View.VISIBLE)
            manager.updateAppWidget(widgetId, views)
        }

        private fun mainIntent(context: Context, request: Int, section: String): PendingIntent {
            val intent = Intent(context, MainActivity::class.java)
                .putExtra("section", section)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            return PendingIntent.getActivity(context, request, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        }

        private fun sparkRows(context: Context, limit: Int): List<WidgetSpark> {
            val rows = mutableListOf<WidgetSpark>()
            val seen = mutableSetOf<String>()
            val queued = SparkQueue.queued(context)
            for (i in queued.length() - 1 downTo 0) {
                val spark = queued.getJSONObject(i)
                val files = spark.optJSONArray("files")
                rows += WidgetSpark(
                    id = spark.optString("id"),
                    text = spark.optString("text"),
                    category = spark.optString("category"),
                    createdAt = spark.optLong("createdAt"),
                    untriaged = true,
                    mediaKind = files?.takeIf { it.length() > 0 }?.getJSONObject(0)?.optString("kind").orEmpty(),
                    mediaCount = files?.length() ?: 0,
                    sendState = spark.optString("sendState", "waiting")
                )
            }
            val cached = cachedSparks(context)
            for (i in 0 until cached.length()) {
                val spark = cached.getJSONObject(i)
                rows += WidgetSpark(
                    id = spark.optString("id"),
                    text = spark.optString("text"),
                    category = spark.optString("category"),
                    createdAt = spark.optLong("createdAt"),
                    untriaged = spark.optBoolean("untriaged"),
                    mediaKind = spark.optString("mediaKind"),
                    mediaCount = spark.optInt("mediaCount"),
                    sendState = ""
                )
            }
            return rows.filter { it.id.isNotEmpty() && seen.add(it.id) }
                .sortedByDescending { it.createdAt }
                .take(limit)
        }

        private fun cachedSparks(context: Context): JSONArray = try {
            JSONArray(SparkQueue.prefs(context).getString("widgetSparksCache", "[]"))
        } catch (e: Exception) {
            JSONArray()
        }

        private fun openTaskCount(context: Context): Int? {
            if (!SparkQueue.prefs(context).contains("tasksCache")) return null
            return try {
                val tasks = TaskSync.cached(context)
                (0 until tasks.length()).map { tasks.getJSONObject(it) }.count { !it.optBoolean("done") && !it.optBoolean("deleted") }
            } catch (e: Exception) {
                null
            }
        }

        private fun specialNoteCount(context: Context): Int? {
            if (!SparkQueue.prefs(context).contains("specialNotesCache")) return null
            return try {
                SpecialNoteSync.cached(context).length()
            } catch (e: Exception) {
                null
            }
        }

        private fun displayText(row: WidgetSpark): String {
            if (row.text.isNotBlank()) return row.text
            return when (row.mediaKind) {
                "image" -> "Image spark"
                "audio" -> "Audio spark"
                "video" -> "Video spark"
                else -> "Spark"
            }
        }

        private fun metaText(row: WidgetSpark): String {
            val parts = mutableListOf(relativeTime(row.createdAt))
            parts += if (row.category.isBlank()) "Inbox" else row.category
            if (row.mediaCount > 0) parts += "${row.mediaCount} ${row.mediaKind.ifBlank { "file" }}${if (row.mediaCount == 1) "" else "s"}"
            when (row.sendState) {
                "waiting" -> parts += "waiting"
                "sending" -> parts += "sending"
                "failed" -> parts += "failed"
            }
            if (row.untriaged && row.sendState.isEmpty()) parts += "untriaged"
            return parts.joinToString(" · ")
        }

        private fun relativeTime(time: Long): String {
            val elapsed = (System.currentTimeMillis() - time).coerceAtLeast(0)
            val minutes = elapsed / 60000
            if (minutes < 1) return "now"
            if (minutes < 60) return "${minutes}m"
            val hours = minutes / 60
            if (hours < 24) return "${hours}h"
            return "${hours / 24}d"
        }
    }
}
