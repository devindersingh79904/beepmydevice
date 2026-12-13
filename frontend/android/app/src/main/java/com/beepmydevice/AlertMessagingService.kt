package com.beepmydevice

import android.util.Log
import com.google.firebase.messaging.RemoteMessage
import io.invertase.firebase.messaging.ReactNativeFirebaseMessagingService

/**
 * The native fallback for a ringing alert (REL-027).
 *
 * Every alert push is data-only, and normally JS rings it: React Native Firebase's receiver starts
 * headless JS, which reaches `presentAlert` and [AlertAlarmModule.show]. If JS fails to boot, throws
 * at import, or starts too slowly, nothing would ring and the server would still report SENT. So
 * this service, which Firebase runs for the same push in parallel, waits up to
 * [JS_TAKEOVER_TIMEOUT_MS] on its own worker thread for JS to claim the alert in
 * [AlertRingLedger.shared], and rings natively if it has not. Whichever path claims first rings;
 * the other is a no-op, so an alert never rings twice.
 *
 * It replaces React Native Firebase's own service in the manifest and inherits everything else
 * from it (token refresh and the rest of the event forwarding), so JS sees no difference. The
 * receipt (POST /alerts/{id}/received) stays a JS concern: a native-only ring is not acknowledged.
 */
class AlertMessagingService : ReactNativeFirebaseMessagingService() {

  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    super.onMessageReceived(remoteMessage)
    val data = remoteMessage.data
    if (!AlertPayload.isAlert(data)) {
      return
    }
    val key = AlertPayload.dedupeKey(data, remoteMessage.messageId) ?: return
    // Blocking is safe here: Firebase calls this on its own worker thread, and the wait keeps the
    // service, and so the process, alive while JS boots.
    if (AlertRingLedger.shared.awaitOrClaim(key, JS_TAKEOVER_TIMEOUT_MS)) {
      Log.w(TAG, "JS did not ring the alert within ${JS_TAKEOVER_TIMEOUT_MS}ms; ringing natively")
      AlertAlarm.show(applicationContext, optionsOf(data))
    }
  }

  private fun optionsOf(data: Map<String, String>): AlertAlarm.Options {
    val soundKey = AlertPayload.soundKey(data)
    return AlertAlarm.Options(
        title = data[AlertPayload.KEY_TITLE] ?: getString(R.string.alert_fallback_title),
        body = data[AlertPayload.KEY_BODY] ?: getString(R.string.alert_fallback_body),
        stopLabel = getString(R.string.alert_stop),
        timeoutMs = ALERT_RING_TIMEOUT_MS,
        sound =
            AlertChannels.Sound.entries.firstOrNull { it.key == soundKey }
                ?: AlertChannels.Sound.NOTIFICATION,
        vibrate = AlertPayload.vibrate(data),
    )
  }

  companion object {
    private const val TAG = "AlertMessagingService"

    /**
     * How long JS gets to claim an alert before the native ring. Long enough for a cold headless
     * start on a slow phone; well inside the time Firebase allows onMessageReceived (about 20 s,
     * 10 s on Android 6 Marshmallow).
     */
    const val JS_TAKEOVER_TIMEOUT_MS = 5_000L

    /** Mirrors ALERT_RING_TIMEOUT_MS in src/utils/constants.ts (120 s). */
    const val ALERT_RING_TIMEOUT_MS = 120_000L
  }
}
