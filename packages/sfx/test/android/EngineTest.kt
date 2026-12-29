import android.content.res.AssetManager
import android.media.SoundPool
import android.os.Handler
import android.os.SystemClock
import com.bloxwap.sfx.SfxEngine
import java.util.concurrent.CountDownLatch
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

fun main() {
  val assets = AssetManager()
  val wav = ByteArray(44 + 48000 * 2); wav[22] = 1
  assets.files["bloxwap-sfx/tick.wav"] = wav
  val ended = mutableListOf<Int>()
  val engine = SfxEngine({ assets }) { ended.add(it) }
  engine.configure(1)
  var completed = 0
  engine.preload(listOf("tick", "tick")) { check(it); completed++ }
  val first = SoundPool.instances.last()
  first.complete(); check(completed == 1)
  val a = engine.play("tick", 2.0, 0.0, 1.0, 0.0)
  check(first.streams.values.single().left == 1f)
  engine.setVolume(0.25)
  check(first.streams.values.single().left == 0.25f)
  val b = engine.play("tick", 1.0, 0.0, 4.0, 0.0)
  check(a in ended && b !in ended && engine.activeVoices() == 1)
  check(first.streams.values.single().rate == 2f)
  check(first.streams.values.single().left == 0.125f)
  Handler.advance(499); check(b !in ended)
  Handler.advance(1); check(b in ended && engine.activeVoices() == 0)

  engine.dispose()
  val awaiting = engine.play("tick", 1.0, 0.0, 1.0, 0.0)
  val second = SoundPool.instances.last()
  Handler.advance(240); check(awaiting !in ended)
  second.complete(); Handler.advance(999); check(awaiting !in ended)
  engine.stop(awaiting); check(awaiting in ended)

  engine.dispose()
  var disposedPreload = 0
  engine.preload(listOf("tick")) { check(!it); disposedPreload++ }
  val retired = SoundPool.instances.last()
  val queuedCallback = retired.listener!!
  engine.dispose(); check(disposedPreload == 1)
  var freshPreload = 0
  engine.preload(listOf("tick")) { check(it); freshPreload++ }
  val fresh = SoundPool.instances.last()
  queuedCallback(retired, 1, 0)
  check(freshPreload == 0)
  fresh.complete(); check(freshPreload == 1)
  val delayed = engine.play("tick", 1.0, 0.0, 1.0, 1.0)
  engine.enterBackground(); Handler.advance(2000)
  check(delayed in ended && engine.activeVoices() == 0 && fresh.streams.isEmpty())
  check(!engine.unlock()); engine.enterForeground(); check(engine.unlock())
  check(engine.play("missing", 1.0, 0.0, 1.0, 0.0) == 0)
  var missing = 0
  engine.preload(listOf("missing")) { check(!it); missing++ }; check(missing == 1)
  engine.dispose()
  check(Handler.jobs.isEmpty())
  check(ended.size == ended.toSet().size)

  assets.files["bloxwap-sfx/press.wav"] = wav
  val executor = Executors.newFixedThreadPool(2)
  try {
    repeat(100) {
      val barrier = CyclicBarrier(2)
      val callbacks = CountDownLatch(2)
      val completedBatch = AtomicInteger()
      val workerError = AtomicReference<Throwable?>(null)
      SoundPool.onLoad = { pool, id ->
        executor.execute {
          try {
            barrier.await(5, TimeUnit.SECONDS)
            pool.complete(id)
          } catch (error: Throwable) {
            workerError.compareAndSet(null, error)
          } finally {
            callbacks.countDown()
          }
        }
      }
      engine.preload(listOf("tick", "press")) {
        check(it)
        completedBatch.incrementAndGet()
      }
      check(callbacks.await(5, TimeUnit.SECONDS)) { "Timed out waiting for concurrent preload callbacks" }
      workerError.get()?.let { throw it }
      check(completedBatch.get() == 1) { "Concurrent preload completion must resolve exactly once" }
      engine.dispose()
    }
  } finally {
    SoundPool.onLoad = null
    executor.shutdownNow()
    check(executor.awaitTermination(5, TimeUnit.SECONDS)) { "Preload test executor did not terminate" }
  }
  var failed = 0
  engine.preload(listOf("tick")) { check(!it); failed++ }
  SoundPool.instances.last().complete(status = 1)
  check(failed == 1)
  engine.dispose()

  // Non-finite volume/play inputs must not corrupt state or emit NaN to SoundPool; 16-bit WAV channel count must not truncate.
  assets.files["bloxwap-sfx/ch257.wav"] = ByteArray(100).also { it[22] = 1; it[23] = 1 }
  engine.setVolume(1.0)
  engine.preload(listOf("tick")) {}
  val guardPool = SoundPool.instances.last()
  guardPool.complete(1)
  engine.setVolume(Double.NaN)
  engine.setVolume(Double.POSITIVE_INFINITY)
  engine.setVolume(Double.NEGATIVE_INFINITY)
  val finiteId = engine.play("tick", 1.0, 0.0, 1.0, 0.0)
  val finiteStream = guardPool.streams.values.last()
  check(finiteId != 0 && finiteStream.left == 0.5f && finiteStream.right == 0.5f && finiteStream.rate == 1f)
  val nanId = engine.play("tick", Double.NaN, Double.NaN, Double.NaN, Double.NaN)
  val nanStream = guardPool.streams.values.last()
  check(nanId != 0 && nanStream.left == 0.5f && nanStream.right == 0.5f && nanStream.rate == 1f && engine.activeVoices() == 1)
  check(engine.play("ch257", 1.0, 0.0, 1.0, 0.0) == 0)
  check(assets.openCalls == 0) { "WAV header must be read from AssetFileDescriptor without double-opening the APK asset" }
  engine.dispose()
  check(android.os.HandlerThread.activeThreads.isEmpty()) { "Timer HandlerThread must be cleaned up on dispose()" }
  println("Android engine: lifecycle, gain, live volume, rate, decode delay, stealing, preload and pool-generation checks passed at ${SystemClock.now} ms")
}
