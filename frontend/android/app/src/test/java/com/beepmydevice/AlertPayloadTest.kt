package com.beepmydevice

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AlertPayloadTest {

  private val alert = mapOf("type" to "alert", "alert_id" to "id-1")

  @Test
  fun recognisesOnlyAlertPushes() {
    assertTrue(AlertPayload.isAlert(alert))
    assertFalse(AlertPayload.isAlert(mapOf("type" to "other")))
    assertFalse(AlertPayload.isAlert(emptyMap()))
  }

  @Test
  fun dedupesOnTheAlertIdThenTheMessageId() {
    assertEquals("id-1", AlertPayload.dedupeKey(alert, "msg-1"))
    assertEquals("msg-1", AlertPayload.dedupeKey(mapOf("type" to "alert"), "msg-1"))
    assertEquals("msg-1", AlertPayload.dedupeKey(mapOf("alert_id" to ""), "msg-1"))
    assertNull(AlertPayload.dedupeKey(mapOf("type" to "alert"), null))
  }

  @Test
  fun picksTheSoundAsTheJsPathDoes() {
    assertEquals("notification", AlertPayload.soundKey(alert))
    assertEquals("alarm", AlertPayload.soundKey(alert + ("alert_on_silent" to "true")))
    assertEquals(
        "silent", AlertPayload.soundKey(alert + mapOf("sound" to "false", "alert_on_silent" to "true")))
  }

  @Test
  fun vibratesUnlessTurnedOff() {
    assertTrue(AlertPayload.vibrate(alert))
    assertFalse(AlertPayload.vibrate(alert + ("vibration" to "false")))
  }
}
