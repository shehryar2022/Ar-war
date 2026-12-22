package com.strikebeam.ar

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import android.os.Bundle
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.strikebeam.ar.localhost.LocalHostBridge
import com.strikebeam.ar.localhost.NearbyConnectionsManager

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var nearbyManager: NearbyConnectionsManager
    private lateinit var localHostBridge: LocalHostBridge
    private var pendingWebPermissionRequest: PermissionRequest? = null

    private val nearbyPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        nearbyManager.onPermissionsResult(results)
    }

    private val cameraPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val req = pendingWebPermissionRequest
        pendingWebPermissionRequest = null
        if (req != null) {
            if (granted) req.grant(req.resources) else req.deny()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this)
        setContentView(webView)

        nearbyManager = NearbyConnectionsManager(this) { snapshot ->
            if (::localHostBridge.isInitialized) {
                localHostBridge.pushStateToWeb(snapshot)
            }
        }
        localHostBridge = LocalHostBridge(webView, nearbyManager)
        nearbyManager.attachPermissionRequester { permissions ->
            nearbyPermissionLauncher.launch(permissions)
        }

        configureWebView(webView)
        webView.addJavascriptInterface(localHostBridge, "StrikebeamNearbyBridge")

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    finish()
                }
            }
        })

        val targetUrl = intent?.getStringExtra(EXTRA_WEB_URL)?.takeIf {
            it.startsWith("https://") || it.startsWith("http://localhost") || it.startsWith("http://127.0.0.1")
        } ?: getString(R.string.strikebeam_web_url)

        nearbyManager.initialize()
        webView.loadUrl(targetUrl)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView(view: WebView) {
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            useWideViewPort = true
            loadWithOverviewMode = true
        }

        view.webViewClient = object : WebViewClient() {
            override fun onPageFinished(v: WebView?, url: String?) {
                super.onPageFinished(v, url)
                localHostBridge.pushStateToWeb(nearbyManager.getSnapshot())
            }
        }

        view.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    val wantsVideo = request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                    if (!wantsVideo) {
                        request.deny()
                        return@runOnUiThread
                    }
                    val hasCamera = ContextCompat.checkSelfPermission(
                        this@MainActivity,
                        Manifest.permission.CAMERA
                    ) == PackageManager.PERMISSION_GRANTED
                    if (hasCamera) {
                        request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                    } else {
                        pendingWebPermissionRequest?.deny()
                        pendingWebPermissionRequest = request
                        cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                    }
                }
            }
        }
    }

    override fun onDestroy() {
        pendingWebPermissionRequest?.deny()
        pendingWebPermissionRequest = null
        if (::nearbyManager.isInitialized) {
            nearbyManager.destroy()
        }
        if (::webView.isInitialized) {
            webView.removeJavascriptInterface("StrikebeamNearbyBridge")
            webView.destroy()
        }
        super.onDestroy()
    }

    companion object {
        const val EXTRA_WEB_URL = "strikebeam_web_url"
    }
}
