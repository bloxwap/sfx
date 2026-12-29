package android.os
object SystemClock { var now = 0L; fun uptimeMillis() = now }
class Looper { companion object { fun getMainLooper() = Looper() } }
open class HandlerThread(val name: String) {
  var started = false
  var quit = false
  val looper: Looper = Looper()
  fun start() { started = true; activeThreads.add(this) }
  fun quitSafely(): Boolean { quit = true; activeThreads.remove(this); return true }
  companion object {
    val activeThreads = mutableListOf<HandlerThread>()
  }
}
class Handler(@Suppress("UNUSED_PARAMETER") looper: Looper) {
  fun postDelayed(job: Runnable, delay: Long) { jobs.add(Pair(SystemClock.now + delay, job)) }
  fun removeCallbacks(job: Runnable) { jobs.removeAll { it.second === job } }
  companion object {
    val jobs = mutableListOf<Pair<Long, Runnable>>()
    fun advance(ms: Long) {
      val end = SystemClock.now + ms
      while (true) {
        val next = jobs.minByOrNull { it.first } ?: break
        if (next.first > end) break
        jobs.remove(next); SystemClock.now = next.first; next.second.run()
      }
      SystemClock.now = end
    }
  }
}
