package com.beepmydevice

import android.app.NotificationManager
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import androidx.core.content.PackageManagerCompat
import androidx.core.content.UnusedAppRestrictionsConstants
import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

/**
 * Whether an alert can actually ring, for the JS side to warn when it cannot.
 *
 * The runtime permission alone does not answer that: the user can also block the app's
 * notifications in Settings or switch off an alert channel; Android can pause the app and revoke
 * its permissions when it goes unused for months (REL-014), which a rarely opened app like this
 * one is exactly; and only Do Not Disturb access lets the alarm channel ring through Do Not
 * Disturb.
 *
 * JS: `NativeModules.NotificationStatus.getStatus()` resolves `{ notificationsEnabled,
 * alertChannelsEnabled, dndAccessGranted, unusedAppRestrictions }` (all booleans);
 * `openUnusedAppSettings()` opens the screen that exempts the app from that pausing.
 */
class NotificationStatusModule(context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {

  override fun getName(): String = NAME

  @ReactMethod
  fun getStatus(promise: Promise) {
    val context = reactApplicationContext
    val restrictions = PackageManagerCompat.getUnusedAppRestrictionsStatus(context)
    restrictions.addListener(
        {
          val code =
              runCatching { restrictions.get() }.getOrDefault(UnusedAppRestrictionsConstants.ERROR)
          val status = Arguments.createMap()
          status.putBoolean(
              "notificationsEnabled",
              NotificationManagerCompat.from(context).areNotificationsEnabled())
          status.putBoolean("alertChannelsEnabled", alertChannelsEnabled())
          status.putBoolean("dndAccessGranted", dndAccessGranted())
          status.putBoolean("unusedAppRestrictions", isRestricted(code))
          promise.resolve(status)
        },
        ContextCompat.getMainExecutor(context))
  }

  @ReactMethod
  fun openUnusedAppSettings(promise: Promise) {
    val context = reactApplicationContext
    val intent =
        IntentCompat.createManageUnusedAppRestrictionsIntent(context, context.packageName)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(intent)
    promise.resolve(null)
  }

  /** Every alert channel created so far is on. Channels predate API 26. */
  private fun alertChannelsEnabled(): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      return true
    }
    val context = reactApplicationContext
    val manager = context.getSystemService(NotificationManager::class.java) ?: return false
    val channels = manager.notificationChannels.filter { AlertChannels.isAlertChannel(context, it.id) }
    return channels.isNotEmpty() &&
        channels.all { it.importance != NotificationManager.IMPORTANCE_NONE }
  }

  private fun dndAccessGranted(): Boolean =
      reactApplicationContext
          .getSystemService(NotificationManager::class.java)
          ?.isNotificationPolicyAccessGranted == true

  /** The app can be paused and lose its permissions when unused; ERROR counts as not known. */
  private fun isRestricted(status: Int): Boolean =
      status == UnusedAppRestrictionsConstants.API_30_BACKPORT ||
          status == UnusedAppRestrictionsConstants.API_30 ||
          status == UnusedAppRestrictionsConstants.API_31

  companion object {
    const val NAME = "NotificationStatus"
  }
}

/** Registers the app's own native modules, which autolinking does not see; added in MainApplication. */
class AppNativePackage : BaseReactPackage() {

  private val modules: Map<String, (ReactApplicationContext) -> NativeModule> =
      mapOf(
          NotificationStatusModule.NAME to ::NotificationStatusModule,
          AlertAlarmModule.NAME to ::AlertAlarmModule,
          LanProbeModule.NAME to ::LanProbeModule,
      )

  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
      modules[name]?.invoke(reactContext)

  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider = ReactModuleInfoProvider {
    mapOf(
        NotificationStatusModule.NAME to info(NotificationStatusModule.NAME, NotificationStatusModule::class.java),
        AlertAlarmModule.NAME to info(AlertAlarmModule.NAME, AlertAlarmModule::class.java),
        LanProbeModule.NAME to info(LanProbeModule.NAME, LanProbeModule::class.java),
    )
  }

  private fun info(name: String, type: Class<*>) =
      ReactModuleInfo(
          name,
          type.name,
          canOverrideExistingModule = false,
          needsEagerInit = false,
          isCxxModule = false,
          isTurboModule = false,
      )
}
