# Add project specific ProGuard rules here.
# Keep Capacitor native plugin methods and WebView JavascriptInterface callbacks intact in release builds.

-keepattributes *Annotation*
-keep class com.secondbrain.app.SecondBrainNativePlugin { *; }
-keepclassmembers class com.secondbrain.app.SecondBrainNativePlugin {
    @com.getcapacitor.PluginMethod public *;
    @com.getcapacitor.annotation.ActivityCallback *;
}
-keepclassmembers class com.secondbrain.app.InstagramSyncActivity$Bridge {
    @android.webkit.JavascriptInterface public *;
}
