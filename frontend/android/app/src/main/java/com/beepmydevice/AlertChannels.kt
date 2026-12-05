package com.beepmydevice

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build

/**
 * The alert notification channels.
 *
 * Android freezes a channel's sound, stream and vibration when it creates it, and on 8.0+ a
 * notification cannot override them. So the owner's three preferences (sound, vibration, ring on
 * silent) pick one channel per combination. Each is created on first use, so the system settings
 * list only the channels this phone actually rings on.
 *
 * Every channel is high importance and public on the lock screen. [Sound.ALARM] plays on the alarm
 * stream, which the ringer switch does not mute and Do Not Disturb lets through while alarms are
 * allowed; it also asks to bypass Do Not Disturb, which Android honours only when the user granted
 * this app Do Not Disturb access (the app asks from the Notifications screen, never silently).
 */
object AlertChannels {

  /** How an alert sounds; [key] is part of the channel id, so never rename one. */
  enum class Sound(val key: String, val nameRes: Int) {
    NOTIFICATION("notification", R.string.alert_channel_name_notification),
    ALARM("alarm", R.string.alert_channel_name_alarm),
    NONE("silent", R.string.alert_channel_name_silent),
  }

  /** Wait, buzz, wait, buzz… in milliseconds. */
  val VIBRATION_PATTERN = longArrayOf(0, 800, 400, 800, 400, 800)

  private const val NO_VIBRATION_SUFFIX = ".novibrate"

  /** Channels of the old backend-named FCM path; removed so settings show no dead entries. */
  private val LEGACY_IDS = listOf("beepmydevice.alerts.v1", "beepmydevice.alerts.critical.v1")

  fun idFor(context: Context, sound: Sound, vibrate: Boolean): String =
      "${context.getString(R.string.alert_channel_prefix)}.${sound.key}" +
          if (vibrate) "" else NO_VIBRATION_SUFFIX

  fun isAlertChannel(context: Context, id: String): Boolean =
      id.startsWith(context.getString(R.string.alert_channel_prefix))

  /**
   * At launch, before any push: creates the default channel the manifest names as Firebase's
   * fallback and deletes the v1 channels. Idempotent.
   */
  @JvmStatic
  fun register(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      return
    }
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    LEGACY_IDS.forEach(manager::deleteNotificationChannel)
    ensure(context, Sound.NOTIFICATION, vibrate = true)
  }

  /**
   * Creates the channel, or re-submits it so a Do Not Disturb grant reaches an existing alarm
   * channel (Android applies a re-submitted bypass flag only with that access). Returns its id.
   */
  fun ensure(context: Context, sound: Sound, vibrate: Boolean): String {
    val id = idFor(context, sound, vibrate)
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      return id
    }
    val manager = context.getSystemService(NotificationManager::class.java) ?: return id
    manager.createNotificationChannel(build(context, id, sound, vibrate))
    return id
  }

  /** Below Android 8 the notification itself carries these; see AlertAlarm. */
  fun soundUri(context: Context): Uri =
      Uri.parse("android.resource://${context.packageName}/${R.raw.alert}")

  fun audioUsage(sound: Sound): Int =
      if (sound == Sound.ALARM) AudioAttributes.USAGE_ALARM else AudioAttributes.USAGE_NOTIFICATION

  private fun build(context: Context, id: String, sound: Sound, vibrate: Boolean) =
      NotificationChannel(id, name(context, sound, vibrate), NotificationManager.IMPORTANCE_HIGH)
          .apply {
            description = context.getString(R.string.alert_channel_description)
            enableVibration(vibrate)
            vibrationPattern = if (vibrate) VIBRATION_PATTERN else null
            setSound(
                if (sound == Sound.NONE) null else soundUri(context),
                AudioAttributes.Builder()
                    .setUsage(audioUsage(sound))
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build(),
            )
            setBypassDnd(sound == Sound.ALARM)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
          }

  private fun name(context: Context, sound: Sound, vibrate: Boolean): String {
    val base = context.getString(sound.nameRes)
    return if (vibrate) base else context.getString(R.string.alert_channel_name_no_vibration, base)
  }
}
