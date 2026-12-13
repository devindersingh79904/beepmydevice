package com.beepmydevice

import android.app.Notification
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap

/**
 * The ringing alert notification: one per phone, posted by the app itself in every app state (the
 * push is data-only, see notification.ts), so foreground, background and killed alerts look and
 * sound the same.
 *
 * FLAG_INSISTENT makes the system repeat the channel's sound and vibration until the notification
 * goes away: the Stop action, a tap (which opens the app), the app coming to the foreground, or
 * the timeout the caller passes. No service or player has to outlive the push, so a killed app
 * rings exactly as long as a running one.
 */
object AlertAlarm {

  /** One slot: a second alert replaces the first and rings afresh. */
  private const val NOTIFICATION_ID = 0xBEE9
  private const val REQUEST_OPEN = 1
  private const val REQUEST_STOP = 2

  data class Options(
      val title: String,
      val body: String,
      val stopLabel: String,
      val timeoutMs: Long,
      val sound: AlertChannels.Sound,
      val vibrate: Boolean,
  )

  /** False when notifications are off for the app: there is nothing to ring through. */
  fun show(context: Context, options: Options): Boolean {
    val manager = NotificationManagerCompat.from(context)
    if (!manager.areNotificationsEnabled()) {
      return false
    }
    val channel = AlertChannels.ensure(context, options.sound, options.vibrate)
    val notification = build(context, channel, options)
    notification.flags = notification.flags or Notification.FLAG_INSISTENT
    try {
      manager.notify(NOTIFICATION_ID, notification)
    } catch (denied: SecurityException) {
      // POST_NOTIFICATIONS revoked between the check and the post.
      return false
    }
    return true
  }

  fun stop(context: Context) {
    NotificationManagerCompat.from(context).cancel(NOTIFICATION_ID)
  }

  private fun build(context: Context, channel: String, options: Options): Notification {
    val builder =
        NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(ContextCompat.getColor(context, R.color.notification_color))
            .setContentTitle(options.title)
            .setContentText(options.body)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setTimeoutAfter(options.timeoutMs)
            .setContentIntent(openApp(context))
            .addAction(0, options.stopLabel, stopIntent(context))
    if (options.sound == AlertChannels.Sound.ALARM) {
      // Lets Do Not Disturb treat it as an alarm, which it allows by default.
      builder.setCategory(NotificationCompat.CATEGORY_ALARM)
    }
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      legacyStyle(context, builder, options)
    }
    return builder.build()
  }

  /** Before channels, the notification carries its own sound and vibration. */
  @Suppress("DEPRECATION")
  private fun legacyStyle(context: Context, builder: NotificationCompat.Builder, options: Options) {
    if (options.sound != AlertChannels.Sound.NONE) {
      val stream =
          if (options.sound == AlertChannels.Sound.ALARM) AudioManager.STREAM_ALARM
          else AudioManager.STREAM_NOTIFICATION
      builder.setSound(AlertChannels.soundUri(context), stream)
    }
    if (options.vibrate) {
      builder.setVibrate(AlertChannels.VIBRATION_PATTERN)
    }
  }

  private fun openApp(context: Context): PendingIntent? {
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    return PendingIntent.getActivity(context, REQUEST_OPEN, launch, PENDING_FLAGS)
  }

  private fun stopIntent(context: Context): PendingIntent =
      PendingIntent.getBroadcast(
          context, REQUEST_STOP, Intent(context, AlertStopReceiver::class.java), PENDING_FLAGS)

  private const val PENDING_FLAGS = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
}

/** The Stop action. Not exported: only this app's own PendingIntent can reach it. */
class AlertStopReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    AlertAlarm.stop(context)
  }
}

/**
 * JS: `NativeModules.AlertAlarm.show({title, body, stopLabel, timeoutMs, sound, vibration, alertKey})`,
 * where `sound` is an [AlertChannels.Sound] key ('notification' | 'alarm' | 'silent') and the
 * optional `alertKey` dedupes against the native fallback ([AlertRingLedger]), resolves true once
 * ringing (or already rung by the fallback) and false when notifications are off; `NativeModules.AlertAlarm.stop()` silences it.
 */
class AlertAlarmModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {

  override fun getName(): String = NAME

  @ReactMethod
  fun show(options: ReadableMap, promise: Promise) {
    // Claimed first, so the native fallback in AlertMessagingService stands down (REL-027). Already
    // claimed means the fallback rang it before JS got here: it is ringing, so do not ring again.
    val alertKey = if (options.hasKey("alertKey")) options.getString("alertKey") else null
    if (!alertKey.isNullOrEmpty() && !AlertRingLedger.shared.claim(alertKey)) {
      promise.resolve(true)
      return
    }
    val key = options.getString("sound")
    val sound =
        AlertChannels.Sound.entries.firstOrNull { it.key == key } ?: AlertChannels.Sound.NOTIFICATION
    val parsed =
        AlertAlarm.Options(
            title = options.getString("title").orEmpty(),
            body = options.getString("body").orEmpty(),
            stopLabel = options.getString("stopLabel").orEmpty(),
            timeoutMs = options.getDouble("timeoutMs").toLong(),
            sound = sound,
            vibrate = options.getBoolean("vibration"),
        )
    promise.resolve(AlertAlarm.show(reactApplicationContext, parsed))
  }

  @ReactMethod
  fun stop(promise: Promise) {
    AlertAlarm.stop(reactApplicationContext)
    promise.resolve(null)
  }

  companion object {
    const val NAME = "AlertAlarm"
  }
}
