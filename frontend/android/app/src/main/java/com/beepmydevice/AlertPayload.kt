package com.beepmydevice

/**
 * Reads an alert push's data block (backend `notification_service.py`: `type`, `alert_id`,
 * `title`, `body`, `sound`, `vibration`, `alert_on_silent`; every value a string). Mirrors
 * `soundOf`/`optionsOf`/`alertKeyOf` in `src/services/alarm.ts`, so the native fallback rings
 * exactly as the JS path would. Plain Kotlin, JVM-testable.
 */
object AlertPayload {

  const val KEY_TYPE = "type"
  const val KEY_ALERT_ID = "alert_id"
  const val KEY_TITLE = "title"
  const val KEY_BODY = "body"
  const val KEY_SOUND = "sound"
  const val KEY_VIBRATION = "vibration"
  const val KEY_ON_SILENT = "alert_on_silent"

  /** Mirrors ALERT_MESSAGE_TYPE in src/utils/constants.ts. */
  const val ALERT_TYPE = "alert"

  private const val TRUE = "true"
  private const val FALSE = "false"

  fun isAlert(data: Map<String, String>): Boolean = data[KEY_TYPE] == ALERT_TYPE

  /**
   * What both paths dedupe on: the alert id, or the FCM message id when a push carries none. Null
   * when neither exists; such a push cannot be deduplicated and is left to JS alone.
   */
  fun dedupeKey(data: Map<String, String>, messageId: String?): String? =
      data[KEY_ALERT_ID]?.takeIf { it.isNotEmpty() } ?: messageId?.takeIf { it.isNotEmpty() }

  /** An [AlertChannels.Sound] key: sound off wins, then ring-on-silent, else the default. */
  fun soundKey(data: Map<String, String>): String =
      when {
        data[KEY_SOUND] == FALSE -> AlertChannels.Sound.NONE.key
        data[KEY_ON_SILENT] == TRUE -> AlertChannels.Sound.ALARM.key
        else -> AlertChannels.Sound.NOTIFICATION.key
      }

  fun vibrate(data: Map<String, String>): Boolean = data[KEY_VIBRATION] != FALSE
}
