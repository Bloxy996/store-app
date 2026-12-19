package com.bloxy996.storesparks

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.media.MediaRecorder
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import java.io.File

// ---------------------------------------------------------------------------
// Records a clip for an audio spark: the microphone, or the sound the
// phone itself is playing (Android 10+; apps can opt out of being
// recorded, and calls never are). A foreground service, so it keeps going
// while the panel is closed and another app is in front. Stop is in the
// panel and in the notification.
//
// Both sources are read as plain samples and written as AAC in an .m4a
// into filesDir/pending, then added to the draft like a picked file.
//
// "screen" mode makes a video spark instead: the screen, mirrored into an
// H.264 encoder, with the phone's sound beside it in an .mp4. It stops by
// itself shortly before the size one spark file may have.
// ---------------------------------------------------------------------------
private const val RATE = 44100
private const val MAX_MS = 30 * 60 * 1000L
private const val VIDEO_SIDE = 1280
private const val VIDEO_BITS = 2_500_000

class SparkRecordService : Service() {
    companion object {
        // When the running recording began; 0 when there is none.
        @Volatile
        var startedAt = 0L
            private set

        fun stop(context: Context) {
            if (startedAt > 0) context.startService(Intent(context, SparkRecordService::class.java).setAction("stop"))
        }
    }

    @Volatile
    private var running = false
    private var worker: Thread? = null
    private var projection: MediaProjection? = null
    private var screen = false
    private val main = Handler(Looper.getMainLooper())

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null || intent.action == "stop") {
            running = false
            if (worker == null) stopSelf()
            return START_NOT_STICKY
        }
        if (worker != null) return START_NOT_STICKY
        screen = intent.getStringExtra("mode") == DO_SCREEN && Build.VERSION.SDK_INT >= 29
        val phone = (screen || intent.getStringExtra("mode") == DO_PHONE) && Build.VERSION.SDK_INT >= 29
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(1, notification(), if (phone) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION else ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            } else {
                startForeground(1, notification())
            }
            val record = open(phone, intent)
            running = true
            startedAt = System.currentTimeMillis()
            worker = Thread { capture(record) }.also { it.start() }
        } catch (e: Exception) {
            finish()
        }
        return START_NOT_STICKY
    }

    @Suppress("DEPRECATION")
    private fun open(phone: Boolean, intent: Intent): AudioRecord {
        val format = AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(RATE).setChannelMask(AudioFormat.CHANNEL_IN_MONO).build()
        val size = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT) * 4
        val builder = AudioRecord.Builder().setAudioFormat(format).setBufferSizeInBytes(size)
        if (phone && Build.VERSION.SDK_INT >= 29) {
            val granted = getSystemService(MediaProjectionManager::class.java).getMediaProjection(intent.getIntExtra("code", 0), intent.getParcelableExtra("data")!!)
            projection = granted
            // The system's own "stop sharing" ends the recording too.
            granted.registerCallback(object : MediaProjection.Callback() {
                override fun onStop() {
                    running = false
                }
            }, main)
            builder.setAudioPlaybackCaptureConfig(
                AudioPlaybackCaptureConfiguration.Builder(granted)
                    .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                    .addMatchingUsage(AudioAttributes.USAGE_GAME)
                    .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                    .build()
            )
        } else {
            builder.setAudioSource(MediaRecorder.AudioSource.MIC)
        }
        return builder.build()
    }

    private fun capture(record: AudioRecord) {
        val file = File(SparkQueue.pendingDir(this), if (screen) "video-${System.currentTimeMillis()}.mp4" else "clip-${System.currentTimeMillis()}.m4a")
        var samples = 0L
        var written = false
        var display: VirtualDisplay? = null
        try {
            val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
            codec.configure(MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, RATE, 1).apply {
                setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
                setInteger(MediaFormat.KEY_BIT_RATE, 96000)
                setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16384)
            }, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            codec.start()
            val muxer = MediaMuxer(file.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            var track = -1
            val info = MediaCodec.BufferInfo()
            // The screen, when it is recorded too. Its frames carry the
            // system's clock, the sound counts from 0: `videoShift` moves
            // a frame's time to the sound's, from when the sound started.
            var video: MediaCodec? = null
            var videoTrack = -1
            var videoShift = Long.MIN_VALUE
            var soundStart = 0L
            var lastFrame = -1L
            var videoEnded = false
            var started = false
            var bytes = 0L
            if (screen) {
                val metrics = resources.displayMetrics
                val scale = minOf(1f, VIDEO_SIDE.toFloat() / maxOf(metrics.widthPixels, metrics.heightPixels))
                val encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
                // Sizes the encoder takes: some want more than even numbers.
                val sizes = encoder.codecInfo.getCapabilitiesForType(MediaFormat.MIMETYPE_VIDEO_AVC).videoCapabilities
                val stepW = maxOf(2, sizes.widthAlignment)
                val stepH = maxOf(2, sizes.heightAlignment)
                val width = (metrics.widthPixels * scale).toInt() / stepW * stepW
                val height = (metrics.heightPixels * scale).toInt() / stepH * stepH
                encoder.configure(MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height).apply {
                    setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
                    setInteger(MediaFormat.KEY_BIT_RATE, VIDEO_BITS)
                    setInteger(MediaFormat.KEY_FRAME_RATE, 30)
                    setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 2)
                }, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
                val surface = encoder.createInputSurface()
                encoder.start()
                display = projection!!.createVirtualDisplay("spark", width, height, metrics.densityDpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, surface, null, null)
                video = encoder
            }
            // The file takes samples only once every track is known.
            fun begin() {
                if (!started && track >= 0 && (video == null || videoTrack >= 0)) {
                    muxer.start()
                    started = true
                }
            }
            fun drainVideo(end: Boolean) {
                val encoder = video ?: return
                var waits = 0
                while (!videoEnded) {
                    if (videoTrack >= 0 && !started) return
                    val out = encoder.dequeueOutputBuffer(info, if (end) 10000 else 0)
                    if (out == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                        videoTrack = muxer.addTrack(encoder.outputFormat)
                        begin()
                    } else if (out >= 0) {
                        if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0 && info.size > 0 && started) {
                            if (videoShift == Long.MIN_VALUE) {
                                val now = samples * 1_000_000 / RATE
                                // A phone whose frames use another clock: go by when the frame came out.
                                videoShift = if (kotlin.math.abs(info.presentationTimeUs - soundStart - now) < 5_000_000) -soundStart else now - info.presentationTimeUs
                            }
                            info.presentationTimeUs = maxOf(info.presentationTimeUs + videoShift, lastFrame + 1)
                            lastFrame = info.presentationTimeUs
                            muxer.writeSampleData(videoTrack, encoder.getOutputBuffer(out)!!, info)
                            bytes += info.size
                        }
                        encoder.releaseOutputBuffer(out, false)
                        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) videoEnded = true
                    } else if (!end || ++waits > 200) {
                        return
                    }
                }
            }
            // Moves what the encoder has ready into the file. At the end it
            // waits for the encoder's last piece (at most about 2 seconds).
            fun drain(end: Boolean) {
                var waits = 0
                while (true) {
                    if (track >= 0 && !started) return
                    val out = codec.dequeueOutputBuffer(info, if (end) 10000 else 0)
                    if (out == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                        track = muxer.addTrack(codec.outputFormat)
                        begin()
                    } else if (out >= 0) {
                        if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0 && info.size > 0 && started) {
                            muxer.writeSampleData(track, codec.getOutputBuffer(out)!!, info)
                            bytes += info.size
                            written = true
                        }
                        codec.releaseOutputBuffer(out, false)
                        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return
                    } else if (!end || ++waits > 200) {
                        return
                    }
                }
            }
            val buffer = ByteArray(4096)
            record.startRecording()
            soundStart = System.nanoTime() / 1000
            while (running && System.currentTimeMillis() - startedAt < MAX_MS && bytes < SparkQueue.MAX_FILE_BYTES - 8 * 1024 * 1024) {
                val n = record.read(buffer, 0, buffer.size)
                if (n < 0) break
                if (n == 0) continue
                val slot = codec.dequeueInputBuffer(10000)
                if (slot >= 0) {
                    codec.getInputBuffer(slot)!!.apply { clear(); put(buffer, 0, n) }
                    codec.queueInputBuffer(slot, 0, n, samples * 1_000_000 / RATE, 0)
                    samples += n / 2
                }
                drain(false)
                drainVideo(false)
            }
            val slot = codec.dequeueInputBuffer(100000)
            if (slot >= 0) codec.queueInputBuffer(slot, 0, 0, samples * 1_000_000 / RATE, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
            drain(true)
            video?.signalEndOfInputStream()
            drainVideo(true)
            record.stop()
            codec.stop()
            codec.release()
            video?.stop()
            video?.release()
            if (started) muxer.stop()
            muxer.release()
        } catch (e: Exception) {
            written = false
        } finally {
            display?.release()
            record.release()
        }
        // Under half a second is a slip of the finger, not a clip.
        if (written && samples > RATE / 2) SparkQueue.addDraftFile(this, file, if (screen) "video" else "audio", if (screen) "video/mp4" else "audio/mp4") else file.delete()
        main.post { finish() }
    }

    private fun finish() {
        running = false
        worker = null
        startedAt = 0
        projection?.stop()
        projection = null
        // Tells an open panel the recording is over (it watches the draft).
        SparkQueue.prefs(this).edit().putLong("recordEnded", System.currentTimeMillis()).apply()
        @Suppress("DEPRECATION")
        stopForeground(true)
        stopSelf()
    }

    override fun onDestroy() {
        running = false
        super.onDestroy()
    }

    private fun notification(): Notification {
        val stop = PendingIntent.getService(this, 0, Intent(this, SparkRecordService::class.java).setAction("stop"), PendingIntent.FLAG_IMMUTABLE)
        val open = PendingIntent.getActivity(this, 0, panelIntent(), PendingIntent.FLAG_IMMUTABLE)
        getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel("record", getString(R.string.record_channel), NotificationManager.IMPORTANCE_LOW))
        return Notification.Builder(this, "record")
            .setSmallIcon(R.drawable.ic_spark)
            .setContentTitle(getString(R.string.record_title))
            .setOngoing(true)
            .setContentIntent(open)
            .addAction(Notification.Action.Builder(null, getString(R.string.panel_stop), stop).build())
            .build()
    }
}
