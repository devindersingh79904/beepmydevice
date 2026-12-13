package com.beepmydevice

import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AlertRingLedgerTest {

  @Test
  fun firstClaimWinsAndSecondIsANoOp() {
    val ledger = AlertRingLedger()
    assertTrue(ledger.claim("a"))
    assertFalse(ledger.claim("a"))
    assertTrue(ledger.claim("b"))
  }

  @Test
  fun fallbackRingsWhenNobodyClaimsInTime() {
    val ledger = AlertRingLedger()
    assertTrue(ledger.awaitOrClaim("a", timeoutMs = 20))
    assertTrue(ledger.isClaimed("a"))
    // JS arriving late finds it rung and does not ring again.
    assertFalse(ledger.claim("a"))
  }

  @Test
  fun fallbackStandsDownWhenAlreadyClaimed() {
    val ledger = AlertRingLedger()
    ledger.claim("a")
    assertFalse(ledger.awaitOrClaim("a", timeoutMs = 10_000))
  }

  @Test
  fun fallbackWakesAsSoonAsJsClaimsDuringTheWait() {
    val ledger = AlertRingLedger()
    val pool = Executors.newSingleThreadExecutor()
    val started = CountDownLatch(1)
    val waited =
        pool.submit<Boolean> {
          started.countDown()
          ledger.awaitOrClaim("a", timeoutMs = 10_000)
        }
    started.await()
    Thread.sleep(50)
    assertTrue(ledger.claim("a"))
    // Returns well before the 10 s timeout, and without ringing.
    assertFalse(waited.get(2, TimeUnit.SECONDS))
    pool.shutdown()
  }

  @Test
  fun exactlyOneOfManyConcurrentClaimantsWins() {
    val ledger = AlertRingLedger()
    val pool = Executors.newFixedThreadPool(8)
    val wins = (1..8).map { pool.submit<Boolean> { ledger.claim("a") } }.count { it.get() }
    pool.shutdown()
    assertEquals(1, wins)
  }

  @Test
  fun forgetsTheOldestKeysPastCapacity() {
    val ledger = AlertRingLedger(capacity = 2)
    ledger.claim("a")
    ledger.claim("b")
    ledger.claim("c")
    assertFalse(ledger.isClaimed("a"))
    assertTrue(ledger.isClaimed("b"))
    assertTrue(ledger.isClaimed("c"))
  }
}
