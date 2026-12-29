package com.bloxwap.sfx

import android.content.res.AssetFileDescriptor
import android.content.res.AssetManager
import android.media.AudioAttributes
import android.media.SoundPool
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.system.Os
import kotlin.math.ceil

/** One pool owns decoded sounds, bounded voices, volume changes and completion notifications. */
class SfxEngine(
  private val assets: () -> AssetManager?,
  private val onVoiceEnded: (Int) -> Unit = {},
) {
  private class Voice(val gain: Double, val pan: Double) {
    var stream = 0
    var endsAt = Long.MAX_VALUE
    var job: Runnable? = null
  }
  private class Sound(val id: Int, val durationMs: Double) {
    var loaded = false
    val waiters = mutableListOf<() -> Unit>()
  }
  private class PreparedLoad(val name: String, val id: Int, val durationMs: Double)

  private val lock = Any()
  private var timerThread: HandlerThread? = null
  private var timerHandler: Handler? = null
  private var pool: SoundPool? = null
  private var maxStreams = 16
  private var volume = 1f
  private var foreground = true
  private var nextId = 1
  private var generation = 0L
  private val sounds = HashMap<String, Sound>()
  private val soundById = HashMap<Int, Sound>()
  private val completedLoads = HashMap<Int, Int>()
  private val voices = LinkedHashMap<Int, Voice>()

  fun configure(maxVoices: Int) = synchronized(lock) {
    // SoundPool fixes its stream count at creation; a change applies after dispose().
    if (pool == null) maxStreams = maxVoices.coerceIn(1, 64)
  }

  private fun Double.clamp(min: Double, max: Double, fallback: Double): Double =
    if (isFinite()) coerceIn(min, max) else fallback

  private fun handlerLocked(): Handler {
    timerHandler?.let { return it }
    val thread = HandlerThread("BloxwapSfxTimer").apply { start() }
    val created = Handler(thread.looper)
    timerThread = thread
    timerHandler = created
    return created
  }

  fun setVolume(value: Double) = synchronized(lock) {
    if (!value.isFinite()) return@synchronized
    volume = value.coerceIn(0.0, 1.0).toFloat()
    val activePool = pool ?: return@synchronized
    for (voice in voices.values) if (voice.stream != 0) {
      val level = levelFor(voice)
      val balance = voice.pan.toFloat()
      activePool.setVolume(voice.stream, level * minOf(1f, 1f - balance), level * minOf(1f, 1f + balance))
    }
  }

  // Assets are baked at 2x nominal gain; this preserves the API's 0–2 range within SoundPool's 0–1.
  private fun levelFor(voice: Voice): Float = voice.gain.toFloat() * volume / 2f

  private fun poolLocked(): SoundPool {
    pool?.let { return it }
    val attributes = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_GAME)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
    val created = SoundPool.Builder().setMaxStreams(maxStreams).setAudioAttributes(attributes).build()
    created.setOnLoadCompleteListener { source, soundId, status ->
      val ready = synchronized(lock) {
        if (pool !== source) return@synchronized emptyList<() -> Unit>()
        val sound = soundById[soundId]
        if (sound == null) {
          // Off-lock preload can complete before registration acquires the lock.
          completedLoads[soundId] = status
          return@synchronized emptyList<() -> Unit>()
        }
        if (status != 0) {
          soundById.remove(soundId)
          sounds.values.remove(sound)
        } else {
          sound.loaded = true
        }
        sound.waiters.toList().also { sound.waiters.clear() }
      }
      ready.forEach { it() }
    }
    pool = created
    return created
  }

  private fun validName(name: String): Boolean =
    name.isNotEmpty() && name.all { it.isLetterOrDigit() || it == '-' }

  private fun readDurationMs(descriptor: AssetFileDescriptor): Double? {
    if (descriptor.length <= 44) return null
    val header = ByteArray(44)
    val fd = descriptor.fileDescriptor
    val startOffset = descriptor.startOffset
    var read = 0
    while (read < header.size) {
      val count = Os.pread(fd, header, read, header.size - read, startOffset + read)
      if (count < 1) return null
      read += count
    }
    val channels = (header[22].toInt() and 0xff) or ((header[23].toInt() and 0xff) shl 8)
    if (channels !in 1..2) return null
    return (descriptor.length - 44) * 1000.0 / (48000 * channels * 2)
  }

  private fun registerLoadedLocked(name: String, id: Int, durationMs: Double): Sound? {
    sounds[name]?.let {
      completedLoads.remove(id)
      return it
    }
    if (id == 0) return null
    val earlyStatus = completedLoads.remove(id)
    if (earlyStatus != null && earlyStatus != 0) return null
    return Sound(id, durationMs).also {
      if (earlyStatus == 0) it.loaded = true
      sounds[name] = it
      soundById[id] = it
    }
  }

  private fun soundLocked(name: String): Sound? {
    sounds[name]?.let { return it }
    if (!validName(name)) return null
    val manager = assets() ?: return null
    return try {
      manager.openFd("$ASSET_DIR/$name.wav").use { descriptor ->
        val durationMs = readDurationMs(descriptor) ?: return null
        val id = poolLocked().load(descriptor, 1)
        registerLoadedLocked(name, id, durationMs)
      }
    } catch (_: Exception) { null }
  }

  fun preload(names: List<String>, done: (Boolean) -> Unit) {
    val unique = names.distinct()
    val toLoad = ArrayList<String>()
    var allValid = true
    val snapshot: Long
    var manager: AssetManager? = null
    synchronized(lock) {
      snapshot = generation
      for (name in unique) {
        if (sounds.containsKey(name)) continue
        if (validName(name)) toLoad.add(name) else allValid = false
      }
      if (toLoad.isNotEmpty()) {
        manager = assets()
        if (manager == null) {
          allValid = false
          toLoad.clear()
        }
      }
    }

    val prepared = ArrayList<PreparedLoad>(toLoad.size)
    if (toLoad.isNotEmpty() && manager != null) {
      for (name in toLoad) {
        try {
          manager!!.openFd("$ASSET_DIR/$name.wav").use { descriptor ->
            val durationMs = readDurationMs(descriptor)
            if (durationMs == null) {
              allValid = false
              return@use
            }
            var alreadyLoaded = false
            val targetPool = synchronized(lock) {
              if (generation != snapshot) null
              else if (sounds.containsKey(name)) {
                alreadyLoaded = true
                null
              } else {
                poolLocked()
              }
            }
            if (alreadyLoaded) return@use
            if (targetPool == null) {
              done(false)
              return
            }
            val id = targetPool.load(descriptor, 1)
            if (id != 0) prepared.add(PreparedLoad(name, id, durationMs))
            else allValid = false
          }
        } catch (_: Exception) {
          allValid = false
        }
      }
    }

    val finishLock = Any()
    var success: Boolean
    var remaining: Int
    val immediate = synchronized(lock) {
      if (generation != snapshot) return@synchronized false
      for (item in prepared) {
        if (registerLoadedLocked(item.name, item.id, item.durationMs) == null) allValid = false
      }
      val requested = unique.map { sounds[it] }
      success = allValid && requested.all { it != null }
      val pending = requested.filterNotNull().filter { !it.loaded }
      remaining = pending.size
      for (sound in pending) sound.waiters.add {
        val loaded = synchronized(lock) { sound.loaded && soundById[sound.id] === sound }
        val result = synchronized(finishLock) {
          success = success && loaded
          remaining -= 1
          if (remaining == 0) success else null
        }
        if (result != null) done(result)
      }
      // Capture this before releasing the lock; a callback must not turn a pending batch into immediate completion.
      if (pending.isEmpty()) success else null
    }
    if (immediate != null) done(immediate)
  }

  fun play(name: String, gain: Double, pan: Double, rate: Double, delay: Double): Int = synchronized(lock) {
    if (!foreground) return 0
    val sound = soundLocked(name) ?: return 0
    pruneLocked()
    while (voices.size >= maxStreams) finishLocked(voices.keys.first())
    val id = nextId++
    val voice = Voice(gain.clamp(0.0, 2.0, 1.0), pan.clamp(-1.0, 1.0, 0.0))
    voices[id] = voice
    val safeRate = rate.clamp(0.5, 2.0, 1.0)
    val start = Runnable { start(id, sound, safeRate, SystemClock.uptimeMillis()) }
    val delayMs = (delay.clamp(0.0, 10.0, 0.0) * 1000).toLong()
    if (delayMs > 0) {
      voice.job = start
      handlerLocked().postDelayed(start, delayMs)
    } else start.run()
    if (voices.containsKey(id)) id else 0
  }

  private fun start(id: Int, sound: Sound, rate: Double, requestedAt: Long): Unit = synchronized(lock) {
    val voice = voices[id] ?: return@synchronized
    voice.job = null
    if (!sound.loaded) {
      sound.waiters.add {
        synchronized(lock) {
          if (sound.loaded && SystemClock.uptimeMillis() - requestedAt <= STALE_MS) start(id, sound, rate, requestedAt)
          else finishLocked(id)
        }
      }
      return@synchronized
    }
    val level = levelFor(voice)
    val balance = voice.pan.toFloat()
    val left = level * minOf(1f, 1f - balance)
    val right = level * minOf(1f, 1f + balance)
    val speed = rate.toFloat()
    val stream = pool?.play(sound.id, left, right, 1, 0, speed) ?: 0
    if (stream == 0) { finishLocked(id); return@synchronized }
    voice.stream = stream
    // SoundPool has no end callback. Its native-clock deadline starts after decode and uses the actual rate.
    val duration = ceil(sound.durationMs / speed).toLong()
    voice.endsAt = SystemClock.uptimeMillis() + duration
    val end = Runnable { synchronized(lock) { finishLocked(id) } }
    voice.job = end
    handlerLocked().postDelayed(end, duration)
  }

  private fun finishLocked(id: Int) {
    val voice = voices.remove(id) ?: return
    voice.job?.let { timerHandler?.removeCallbacks(it) }
    if (voice.stream != 0) pool?.stop(voice.stream)
    onVoiceEnded(id)
  }
  private fun pruneLocked() {
    val now = SystemClock.uptimeMillis()
    var expired: MutableList<Int>? = null
    for ((id, voice) in voices) {
      if (voice.endsAt <= now) {
        if (expired == null) expired = ArrayList()
        expired.add(id)
      }
    }
    expired?.forEach(::finishLocked)
  }
  fun stop(id: Int) = synchronized(lock) { finishLocked(id) }
  fun stopAll() = synchronized(lock) { if (voices.isNotEmpty()) voices.keys.toList().forEach(::finishLocked) }
  fun activeVoices(): Int = synchronized(lock) { pruneLocked(); voices.count { it.value.stream != 0 } }
  fun unlock(): Boolean = synchronized(lock) { if (!foreground) false else { poolLocked(); true } }
  fun enterBackground() = synchronized(lock) { foreground = false; stopAll() }
  fun enterForeground() = synchronized(lock) { foreground = true }

  fun dispose() {
    val (waiters, oldThread) = synchronized(lock) {
      generation++
      stopAll()
      val waiting = sounds.values.flatMap { it.waiters.toList().also { _ -> it.waiters.clear() } }
      sounds.clear()
      soundById.clear()
      completedLoads.clear()
      val old = pool
      pool = null
      old?.setOnLoadCompleteListener(null)
      old?.release()
      val thread = timerThread
      timerThread = null
      timerHandler = null
      Pair(waiting, thread)
    }
    oldThread?.quitSafely()
    waiters.forEach { it() }
  }
  private companion object {
    const val ASSET_DIR = "bloxwap-sfx"
    const val STALE_MS = 250L
  }
}
