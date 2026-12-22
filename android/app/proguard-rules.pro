# Keep JavascriptInterface bridge methods exposed to WebView
-keepclassmembers class com.strikebeam.ar.localhost.LocalHostBridge {
    @android.webkit.JavascriptInterface <methods>;
}
