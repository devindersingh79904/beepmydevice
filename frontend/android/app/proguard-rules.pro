# Keep rules for the release build's R8 pass (minifyEnabled, app/build.gradle).
#
# Most libraries ship their own rules inside their AARs and need nothing here:
# React Native (react-android: NativeModule, JavaScriptModule, @ReactProp,
# @DoNotStrip, native methods, com.facebook.jni for Hermes), Firebase and
# Google Play services, AndroidX, and react-native-screens (its fragment
# names). The app's own modules (AlertAlarmModule, NotificationStatusModule)
# extend ReactContextBaseJavaModule, so React Native's NativeModule rule keeps
# them and their @ReactMethod members; AlertStopReceiver and the activity are
# kept because the manifest names them.
#
# What remains is code reached by name rather than by a reference R8 can see.

# react-native-config finds the app's BuildConfig with Class.forName and reads
# its fields by reflection (RNCConfigModuleImpl). Stripped or renamed, every
# Config value is undefined and the release app has no API URL.
-keep class com.beepmydevice.BuildConfig { *; }

# New Architecture: the C++ halves of these view libraries reach their Java
# classes through JNI by name (component descriptors, state wrappers), and
# not every such class carries @DoNotStrip. Small packages, so kept whole.
-keep class com.swmansion.rnscreens.** { *; }
-keep class com.th3rdwave.safeareacontext.** { *; }

# react-native-zeroconf bundles com.github.druk's DNS-SD library, whose native
# half calls back into its Java listeners by method name. The legacy-bridge
# modules themselves (zeroconf, network-info, device-info; REL-023) need no
# rule: React Native's NativeModule rule keeps each module with every member,
# which is what the interop layer looks up by name.
-keep class com.github.druk.** { *; }

# react-native-device-info probes for these optional SDKs with Class.forName
# and catches the failure; the app ships neither.
-dontwarn com.google.android.gms.iid.**
-dontwarn com.android.installreferrer.**
