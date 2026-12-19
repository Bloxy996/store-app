package com.bloxy996.storesparks

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import android.widget.Toast
import androidx.core.content.FileProvider
import java.io.File

// ---------------------------------------------------------------------------
// The panel's Photo, File, Record, Phone sound, Video and Record screen buttons. Each needs an
// activity (a camera or picker result, a permission prompt), which the
// panel as an overlay is not, so the panel closes and starts this
// invisible one with what to do. What comes back is copied into
// filesDir/pending and added to the draft (SparkQueue.addDraftFile), then
// the panel opens again with it attached.
// ---------------------------------------------------------------------------
private const val DO = "do"
const val DO_PHOTO = "photo"
const val DO_FILE = "file"
const val DO_MIC = "mic"
const val DO_PHONE = "phone"
const val DO_VIDEO = "video"
const val DO_SCREEN = "screen"

fun Context.mediaIntent(what: String): Intent =
    Intent(this, SparkMediaActivity::class.java).putExtra(DO, what).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

// Copies a picked picture, clip or video into the draft; anything else is left out.
// Its exact type is what its provider reports, or else what the sender
// shared it as (`saidType`), or else what its file name ends in; a file
// known only as "image/*" is left out rather than given a guessed format.
fun Context.takeIntoDraft(uri: Uri, n: Int, saidType: String? = null) {
    val byName = try {
        contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) it.getString(0) else null
        }
    } catch (e: Exception) {
        null
    }?.substringAfterLast('.', "")?.lowercase()?.let { MimeTypeMap.getSingleton().getMimeTypeFromExtension(it) }
    val mime = listOf(contentResolver.getType(uri), saidType, byName).firstOrNull {
        it != null && (it.startsWith("image/") || it.startsWith("audio/") || it.startsWith("video/")) && !it.endsWith("/*")
    } ?: return
    val kind = mime.substringBefore('/')
    val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime) ?: "bin"
    val file = File(SparkQueue.pendingDir(this), "$kind-${System.currentTimeMillis()}-$n.$ext")
    try {
        // Stops one byte past the limit, so a stream of any length cannot fill
        // the phone; addDraftFile then turns the file down and says so.
        contentResolver.openInputStream(uri)?.use { from ->
            file.outputStream().use { to ->
                val buffer = ByteArray(64 * 1024)
                var left = SparkQueue.MAX_FILE_BYTES + 1
                while (left > 0) {
                    val got = from.read(buffer, 0, minOf(buffer.size.toLong(), left).toInt())
                    if (got < 0) break
                    to.write(buffer, 0, got)
                    left -= got
                }
            }
        }
        if (file.length() > 0) SparkQueue.addDraftFile(this, file, kind, mime) else file.delete()
    } catch (e: Exception) {
        file.delete()
    }
}

class SparkMediaActivity : Activity() {
    private var photo: File? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) {
            // Recreated while the camera or picker was open: its result still comes.
            photo = savedInstanceState.getString("photo")?.let { File(it) }
            return
        }
        when (intent.getStringExtra(DO)) {
            DO_PHOTO -> takePhoto()
            DO_VIDEO -> takeVideo()
            DO_FILE -> pickFiles()
            DO_MIC, DO_PHONE, DO_SCREEN -> askToRecord()
            else -> done()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString("photo", photo?.path)
    }

    private fun done(reopen: Boolean = true) {
        if (reopen) startActivity(panelIntent())
        finish()
    }

    private fun say(message: Int) = Toast.makeText(this, message, Toast.LENGTH_LONG).show()

    @Suppress("DEPRECATION")
    private fun takePhoto() {
        val file = File(SparkQueue.pendingDir(this), "photo-${System.currentTimeMillis()}.jpg")
        photo = file
        val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
        val camera = Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, uri)
            .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        camera.clipData = ClipData.newRawUri("", uri)
        try {
            startActivityForResult(camera, 1)
        } catch (e: ActivityNotFoundException) {
            say(R.string.media_no_camera)
            done()
        }
    }

    // The camera app in video mode; it is asked to stop at the size limit.
    @Suppress("DEPRECATION")
    private fun takeVideo() {
        val file = File(SparkQueue.pendingDir(this), "video-${System.currentTimeMillis()}.mp4")
        photo = file
        val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
        val camera = Intent(MediaStore.ACTION_VIDEO_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, uri)
            .putExtra(MediaStore.EXTRA_SIZE_LIMIT, SparkQueue.MAX_FILE_BYTES)
            .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        camera.clipData = ClipData.newRawUri("", uri)
        try {
            startActivityForResult(camera, 5)
        } catch (e: ActivityNotFoundException) {
            say(R.string.media_no_camera)
            done()
        }
    }

    @Suppress("DEPRECATION")
    private fun pickFiles() {
        val pick = Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
            .putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("image/*", "audio/*", "video/*"))
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        try {
            startActivityForResult(pick, 2)
        } catch (e: ActivityNotFoundException) {
            done()
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        when (requestCode) {
            1 -> {
                val file = photo
                if (file != null && resultCode == RESULT_OK && file.length() > 0) SparkQueue.addDraftFile(this, file, "image", "image/jpeg") else file?.delete()
                done()
            }
            2 -> {
                val clip = data?.clipData
                val uris = if (clip != null) (0 until clip.itemCount).map { clip.getItemAt(it).uri } else listOfNotNull(data?.data)
                if (resultCode != RESULT_OK || uris.isEmpty()) return done()
                Thread {
                    uris.forEachIndexed { n, uri -> takeIntoDraft(uri, n) }
                    runOnUiThread { done() }
                }.start()
            }
            5 -> {
                val file = photo
                val saved = data?.data
                if (file != null && resultCode == RESULT_OK && file.length() > 0) {
                    SparkQueue.addDraftFile(this, file, "video", "video/mp4")
                } else {
                    file?.delete()
                    // Some camera apps save the video themselves and hand back where.
                    if (resultCode == RESULT_OK && saved != null) {
                        Thread {
                            takeIntoDraft(saved, 0, "video/mp4")
                            runOnUiThread { done() }
                        }.start()
                        return
                    }
                }
                done()
            }
            3 -> {
                if (resultCode == RESULT_OK && data != null) {
                    val screen = intent.getStringExtra(DO) == DO_SCREEN
                    record(Intent(this, SparkRecordService::class.java).putExtra("mode", if (screen) DO_SCREEN else DO_PHONE).putExtra("code", resultCode).putExtra("data", data))
                    say(if (screen) R.string.media_recording_screen else R.string.media_recording_phone)
                    // Not back to the panel: what to record is in another app.
                    done(reopen = false)
                } else {
                    done()
                }
            }
        }
    }

    private fun record(service: Intent) {
        if (Build.VERSION.SDK_INT >= 26) startForegroundService(service) else startService(service)
    }

    private fun askToRecord() {
        val wanted = mutableListOf(Manifest.permission.RECORD_AUDIO)
        // Only for the Stop button in the notification; recording works without it.
        if (Build.VERSION.SDK_INT >= 33) wanted.add(Manifest.permission.POST_NOTIFICATIONS)
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) startRecording()
        else requestPermissions(wanted.toTypedArray(), 4)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            startRecording()
        } else {
            say(R.string.media_no_mic)
            done()
        }
    }

    @Suppress("DEPRECATION")
    private fun startRecording() {
        if (intent.getStringExtra(DO) != DO_MIC && Build.VERSION.SDK_INT >= 29) {
            // Android asks each time before another app's sound may be recorded.
            startActivityForResult(getSystemService(MediaProjectionManager::class.java).createScreenCaptureIntent(), 3)
        } else {
            record(Intent(this, SparkRecordService::class.java).putExtra("mode", DO_MIC))
            done()
        }
    }
}
