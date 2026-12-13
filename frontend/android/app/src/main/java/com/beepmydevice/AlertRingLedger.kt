package com.beepmydevice

import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * Which alerts this process has already rung, so the JS path and the native fallback never both
 * post one (REL-027).
 *
 * An alert push reaches two places at once: React Native Firebase starts headless JS, which rings
 * through [AlertAlarmModule.show], and [AlertMessagingService] waits on [awaitOrClaim] in case JS
 * never gets that far. Whichever claims the alert's key first rings; the other finds it claimed
 * and does nothing. Plain Kotlin with no Android types, so the decision is JVM-testable.
 *
 * Memory only: both paths run in the one app process, and a process that dies loses nothing worth
 * keeping. Bounded to the [capacity] most recent keys.
 */
class AlertRingLedger(private val capacity: Int = DEFAULT_CAPACITY) {

  private val lock = ReentrantLock()
  private val claimedChanged = lock.newCondition()
  private val claimed = LinkedHashSet<String>()

  init {
    require(capacity > 0) { "capacity must be positive" }
  }

  /** True if [key] was unclaimed and this caller now owns ringing it; false if already claimed. */
  fun claim(key: String): Boolean =
      lock.withLock {
        if (!claimed.add(key)) {
          return false
        }
        trim()
        claimedChanged.signalAll()
        true
      }

  fun isClaimed(key: String): Boolean = lock.withLock { key in claimed }

  /**
   * Waits up to [timeoutMs] for another path to claim [key], then claims it if nobody has. True
   * means nobody took over in time and the caller must ring; false means someone else rang it.
   */
  fun awaitOrClaim(key: String, timeoutMs: Long): Boolean =
      lock.withLock {
        var remainingNs = TimeUnit.MILLISECONDS.toNanos(timeoutMs)
        while (key !in claimed && remainingNs > 0) {
          remainingNs = claimedChanged.awaitNanos(remainingNs)
        }
        claim(key)
      }

  /** Drops the oldest keys; insertion order is LinkedHashSet's iteration order. */
  private fun trim() {
    val excess = claimed.size - capacity
    if (excess > 0) {
      claimed.iterator().let { oldest -> repeat(excess) { oldest.next(); oldest.remove() } }
    }
  }

  companion object {
    /** Far more alerts than could ring in one process's lifetime between restarts. */
    const val DEFAULT_CAPACITY = 64

    /** The one ledger both paths share. */
    @JvmStatic val shared = AlertRingLedger()
  }
}
