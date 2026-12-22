package com.strikebeam.ar.localhost

import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject

/**
 * Minimal WebView @JavascriptInterface bridge exposing Google Nearby Connections P2P_STAR
 * session lifecycle to the isolated Local Host Mode UI inside index.html.
 */
class LocalHostBridge(
    private val webView: WebView,
    private val manager: NearbyConnectionsManager
) {
    private val mainHandler = Handler(Looper.getMainLooper())

    fun pushStateToWeb(snapshot: NearbyDiagnosticsSnapshot) {
        val json = snapshot.toJson().toString()
        val script = "window.__sbLocalHostEvent && window.__sbLocalHostEvent(${JSONObject.quote(json)});"
        mainHandler.post {
            webView.evaluateJavascript(script, null)
        }
    }

    @JavascriptInterface
    fun getState(): String = manager.getSnapshot().toJson().toString()

    @JavascriptInterface
    fun initialize() {
        manager.initialize()
    }

    @JavascriptInterface
    fun requestPermissions() {
        manager.requestPermissions()
    }

    @JavascriptInterface
    fun startHost(callsign: String?) {
        manager.startHost(callsign)
    }

    @JavascriptInterface
    fun stopHost() {
        manager.stopHost()
    }

    @JavascriptInterface
    fun startDiscovery(callsign: String?) {
        manager.startDiscovery(callsign)
    }

    @JavascriptInterface
    fun stopDiscovery() {
        manager.stopDiscovery()
    }

    @JavascriptInterface
    fun requestConnection(endpointId: String?, callsign: String?) {
        if (!endpointId.isNullOrBlank()) {
            manager.requestConnection(endpointId, callsign)
        }
    }

    @JavascriptInterface
    fun acceptConnection(endpointId: String?) {
        if (!endpointId.isNullOrBlank()) {
            manager.acceptConnection(endpointId)
        }
    }

    @JavascriptInterface
    fun rejectConnection(endpointId: String?) {
        if (!endpointId.isNullOrBlank()) {
            manager.rejectConnection(endpointId)
        }
    }

    @JavascriptInterface
    fun disconnectEndpoint(endpointId: String?) {
        if (!endpointId.isNullOrBlank()) {
            manager.disconnectEndpoint(endpointId)
        }
    }

    @JavascriptInterface
    fun closeSession() {
        manager.closeSession()
    }
}
