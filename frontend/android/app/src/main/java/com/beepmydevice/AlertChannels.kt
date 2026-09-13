package com.beepmydevice

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build

/**
 * The two alert channels. In the background the system rings from the channel
 * alone. Ids must match ANDROID_CHANNEL_ALERT in backend/src/utils/constants.py
 * and are versioned: Android freezes a channel at creation, so a change needs a
 * new id.
 */
object AlertChannels {

  private val VIBRATION_PATTERN = longArrayOf(0, 500, 200, 500, 200, 500)

  /** Idempotent; safe on every launch. */
  @JvmStatic
  fun register(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      // Pre-Oreo, the payload carries the sound.
      return
    }

    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    val sound = Uri.parse("android.resource://${context.packageName}/${R.raw.alert}")

    manager.createNotificationChannel(
        NotificationChannel(
                context.getString(R.string.alert_channel_id),
                "Device alerts",
                NotificationManager.IMPORTANCE_HIGH,
            )
            .apply {
              description = "Someone on your WiFi is trying to find this device."
              enableVibration(true)
              vibrationPattern = VIBRATION_PATTERN
              setSound(
                  sound,
                  AudioAttributes.Builder()
                      .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                      .build(),
              )
            })

    manager.createNotificationChannel(
        NotificationChannel(
                context.getString(R.string.alert_channel_id_silent_override),
                "Device alerts (override silent)",
                NotificationManager.IMPORTANCE_HIGH,
            )
            .apply {
              description = "Alerts that stay audible when this phone is on silent."
              enableVibration(true)
              vibrationPattern = VIBRATION_PATTERN
              // USAGE_ALARM is what overrides silent: the ringer does not mute it.
              setSound(
                  sound,
                  AudioAttributes.Builder()
                      .setUsage(AudioAttributes.USAGE_ALARM)
                      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                      .build(),
              )
              // Best effort: ignored without Do Not Disturb access.
              setBypassDnd(true)
              lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
            })
  }
}
