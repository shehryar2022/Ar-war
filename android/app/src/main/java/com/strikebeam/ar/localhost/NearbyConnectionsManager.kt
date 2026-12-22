package com.strikebeam.ar.localhost

import android.bluetooth.BluetoothManager
import android.content.Context
import android.net.wifi.WifiManager
import android.os.Handler
import android.os.Looper
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.nearby.Nearby
import com.google.android.gms.nearby.connection.AdvertisingOptions
import com.google.android.gms.nearby.connection.ConnectionInfo
import com.google.android.gms.nearby.connection.ConnectionLifecycleCallback
import com.google.android.gms.nearby.connection.ConnectionResolution
import com.google.android.gms.nearby.connection.ConnectionsClient
import com.google.android.gms.nearby.connection.ConnectionsStatusCodes
import com.google.android.gms.nearby.connection.DiscoveredEndpointInfo
import com.google.android.gms.nearby.connection.DiscoveryOptions
import com.google.android.gms.nearby.connection.EndpointDiscoveryCallback
import com.google.android.gms.nearby.connection.Payload
import com.google.android.gms.nearby.connection.PayloadCallback
import com.google.android.gms.nearby.connection.PayloadTransferUpdate
import com.google.android.gms.nearby.connection.Strategy

/**
 * Isolated Google Nearby Connections (Strategy.P2P_STAR) session foundation.
 *
 * Strictly manages discovery, advertising, pending connection approvals, and clean lifecycle
 * termination without transmitting gameplay packets or camera/video frames.
 */
class NearbyConnectionsManager(
    context: Context,
    private val onStateChanged: (NearbyDiagnosticsSnapshot) -> Unit
) {
    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())

    private var connectionsClient: ConnectionsClient? = null
    private var permissionRequester: ((Array<String>) -> Unit)? = null
    private var permissionEverRequested = false

    private var sdkStatus = "uninitialized"
    private var permissionStatus = "not_requested"
    private var advertisingStatus = "idle"
    private var discoveryStatus = "idle"
    private var connectionStatus = "disconnected"
    private var role = SessionRole.NONE
    private var sessionId = ""
    private var localToken = LocalHostConstants.generateSessionId()
    private var callsign = LocalHostConstants.DEFAULT_CALLSIGN
    private var lastError = ""

    private val discoveredHosts = linkedMapOf<String, DiscoveredHostDevice>()
    private val pendingRequests = linkedMapOf<String, PendingConnectionRequest>()
    private val connectedPeers = linkedMapOf<String, ConnectedPeerDevice>()
    private val pendingTimers = mutableMapOf<String, Runnable>()

    fun attachPermissionRequester(requester: (Array<String>) -> Unit) {
        mainHandler.post {
            permissionRequester = requester
            syncPermissionState(wasRequested = false)
            emitSnapshot()
        }
    }

    fun initialize() {
        mainHandler.post {
            initInternal()
            emitSnapshot()
        }
    }

    fun requestPermissions() {
        mainHandler.post {
            val missing = NearbyPermissionHelper.missingPermissions(appContext)
            if (missing.isEmpty()) {
                permissionStatus = "granted"
                lastError = ""
                initInternal()
                emitSnapshot()
                return@post
            }
            val requester = permissionRequester
            if (requester == null) {
                lastError = "Permission launcher unavailable in current activity state."
                emitSnapshot()
                return@post
            }
            permissionEverRequested = true
            requester.invoke(missing.toTypedArray())
        }
    }

    fun onPermissionsResult(grantResults: Map<String, Boolean>) {
        mainHandler.post {
            permissionEverRequested = true
            val missing = NearbyPermissionHelper.missingPermissions(appContext)
            if (missing.isEmpty()) {
                permissionStatus = "granted"
                lastError = ""
                initInternal()
            } else {
                permissionStatus = "denied"
                val deniedNames = NearbyPermissionHelper.shortNames(
                    grantResults.filterValues { !it }.keys.toList().ifEmpty { missing }
                )
                lastError = "Nearby permissions denied: ${deniedNames.joinToString(", ")}"
            }
            emitSnapshot()
        }
    }

    fun startHost(rawCallsign: String?) {
        mainHandler.post {
            callsign = LocalHostConstants.sanitizeCallsign(rawCallsign)
            if (!ensureReadyForRadio()) {
                emitSnapshot()
                return@post
            }

            // Clean any prior session cleanly before starting a fresh P2P_STAR Host session.
            stopDiscoveryInternal()
            disconnectAllInternal()

            val client = connectionsClient ?: return@post
            role = SessionRole.HOST
            sessionId = LocalHostConstants.generateSessionId()
            localToken = sessionId
            advertisingStatus = "starting"
            connectionStatus = "hosting"
            lastError = ""
            emitSnapshot()

            val endpointLabel = LocalHostConstants.formatEndpointName(sessionId, callsign)
            val options = AdvertisingOptions.Builder()
                .setStrategy(Strategy.P2P_STAR)
                .build()

            client.startAdvertising(
                endpointLabel,
                LocalHostConstants.SERVICE_ID,
                connectionLifecycleCallback,
                options
            ).addOnSuccessListener {
                if (role == SessionRole.HOST) {
                    advertisingStatus = "advertising"
                    connectionStatus = if (connectedPeers.isNotEmpty()) "connected" else "hosting"
                    lastError = ""
                    emitSnapshot()
                }
            }.addOnFailureListener { error ->
                advertisingStatus = "error"
                connectionStatus = "error"
                lastError = describeError("Advertising failed", error)
                role = SessionRole.NONE
                sessionId = ""
                emitSnapshot()
            }
        }
    }

    fun stopHost() {
        mainHandler.post {
            closeSessionInternal()
            emitSnapshot()
        }
    }

    fun startDiscovery(rawCallsign: String?) {
        mainHandler.post {
            callsign = LocalHostConstants.sanitizeCallsign(rawCallsign)
            if (!ensureReadyForRadio()) {
                emitSnapshot()
                return@post
            }

            stopAdvertisingInternal()
            disconnectAllInternal()
            discoveredHosts.clear()

            val client = connectionsClient ?: return@post
            role = SessionRole.CLIENT
            sessionId = ""
            localToken = LocalHostConstants.generateSessionId()
            discoveryStatus = "starting"
            connectionStatus = "discovering"
            lastError = ""
            emitSnapshot()

            val options = DiscoveryOptions.Builder()
                .setStrategy(Strategy.P2P_STAR)
                .build()

            client.startDiscovery(
                LocalHostConstants.SERVICE_ID,
                endpointDiscoveryCallback,
                options
            ).addOnSuccessListener {
                if (role == SessionRole.CLIENT) {
                    discoveryStatus = "discovering"
                    connectionStatus = if (connectedPeers.isNotEmpty()) "connected" else "discovering"
                    lastError = ""
                    emitSnapshot()
                }
            }.addOnFailureListener { error ->
                discoveryStatus = "error"
                connectionStatus = "error"
                lastError = describeError("Discovery failed", error)
                emitSnapshot()
            }
        }
    }

    fun stopDiscovery() {
        mainHandler.post {
            stopDiscoveryInternal()
            if (connectedPeers.isEmpty() && pendingRequests.isEmpty()) {
                connectionStatus = "disconnected"
                if (role == SessionRole.CLIENT) role = SessionRole.NONE
            }
            emitSnapshot()
        }
    }

    fun requestConnection(endpointId: String, rawCallsign: String?) {
        mainHandler.post {
            callsign = LocalHostConstants.sanitizeCallsign(rawCallsign)
            if (!ensureReadyForRadio()) {
                emitSnapshot()
                return@post
            }
            if (connectedPeers.containsKey(endpointId) || pendingRequests.containsKey(endpointId)) {
                lastError = "Already connected or pending approval with this device."
                emitSnapshot()
                return@post
            }
            if (role == SessionRole.CLIENT && connectedPeers.isNotEmpty()) {
                lastError = "Already connected to a Local Host. Disconnect first."
                emitSnapshot()
                return@post
            }
            val host = discoveredHosts[endpointId]
            if (host == null) {
                lastError = "Nearby Host is no longer available."
                emitSnapshot()
                return@post
            }
            if (host.state == "connecting" || host.state == "awaiting_approval") {
                lastError = "Connection request already in progress."
                emitSnapshot()
                return@post
            }

            val client = connectionsClient ?: return@post
            discoveredHosts[endpointId] = host.copy(state = "connecting")
            connectionStatus = "connecting"
            lastError = ""
            scheduleTimeout(endpointId, "Connection request to ${host.displayName} timed out.")
            emitSnapshot()

            val localLabel = LocalHostConstants.formatEndpointName(localToken, callsign)
            client.requestConnection(localLabel, endpointId, connectionLifecycleCallback)
                .addOnFailureListener { error ->
                    cancelTimeout(endpointId)
                    discoveredHosts[endpointId]?.let { current ->
                        discoveredHosts[endpointId] = current.copy(state = "available")
                    }
                    connectionStatus = if (discoveryStatus == "discovering") "discovering" else "error"
                    lastError = describeError("Connection request failed", error)
                    emitSnapshot()
                }
        }
    }

    fun acceptConnection(endpointId: String) {
        mainHandler.post {
            val pending = pendingRequests[endpointId]
            if (pending == null) {
                lastError = "No pending request for that device."
                emitSnapshot()
                return@post
            }
            if (pending.acceptedLocally) {
                return@post
            }
            if (connectedPeers.containsKey(endpointId) || isDuplicatePeerToken(pending.peerToken, endpointId)) {
                rejectConnectionInternal(endpointId, "Duplicate player connection blocked.")
                emitSnapshot()
                return@post
            }
            if (role == SessionRole.HOST && connectedPeers.size >= LocalHostConstants.MAX_CONNECTED_CLIENTS) {
                rejectConnectionInternal(
                    endpointId,
                    "Host session is full (${LocalHostConstants.MAX_TOTAL_DEVICES} players max)."
                )
                emitSnapshot()
                return@post
            }

            val client = connectionsClient ?: return@post
            pendingRequests[endpointId] = pending.copy(acceptedLocally = true)
            emitSnapshot()
            client.acceptConnection(endpointId, payloadCallback)
                .addOnFailureListener { error ->
                    cancelTimeout(endpointId)
                    pendingRequests.remove(endpointId)
                    lastError = describeError("Accept connection failed", error)
                    recomputeConnectionStatus()
                    emitSnapshot()
                }
        }
    }

    fun rejectConnection(endpointId: String) {
        mainHandler.post {
            rejectConnectionInternal(endpointId, "")
            emitSnapshot()
        }
    }

    fun disconnectEndpoint(endpointId: String) {
        mainHandler.post {
            cancelTimeout(endpointId)
            connectionsClient?.disconnectFromEndpoint(endpointId)
            pendingRequests.remove(endpointId)
            connectedPeers.remove(endpointId)
            discoveredHosts[endpointId]?.let { host ->
                discoveredHosts[endpointId] = host.copy(state = "available")
            }
            recomputeConnectionStatus()
            emitSnapshot()
        }
    }

    fun closeSession() {
        mainHandler.post {
            closeSessionInternal()
            emitSnapshot()
        }
    }

    fun getSnapshot(): NearbyDiagnosticsSnapshot = buildSnapshot()

    fun destroy() {
        mainHandler.post {
            closeSessionInternal()
            permissionRequester = null
        }
    }

    private fun initInternal() {
        val availability = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(appContext)
        if (availability != ConnectionResult.SUCCESS) {
            sdkStatus = "unavailable"
            connectionsClient = null
            lastError = "Google Play Services unavailable (code $availability)."
        } else {
            if (connectionsClient == null) {
                connectionsClient = Nearby.getConnectionsClient(appContext)
            }
            sdkStatus = "ready"
        }
        syncPermissionState(wasRequested = permissionEverRequested)
    }

    private fun syncPermissionState(wasRequested: Boolean) {
        val missing = NearbyPermissionHelper.missingPermissions(appContext)
        permissionStatus = when {
            missing.isEmpty() -> "granted"
            wasRequested -> "denied"
            else -> "not_requested"
        }
    }

    private fun ensureReadyForRadio(): Boolean {
        initInternal()
        if (sdkStatus != "ready" || connectionsClient == null) {
            lastError = "Nearby Connections SDK is not initialized on this device."
            return false
        }
        val missing = NearbyPermissionHelper.missingPermissions(appContext)
        if (missing.isNotEmpty()) {
            permissionStatus = if (permissionEverRequested) "denied" else "not_requested"
            lastError = "Missing permissions: ${NearbyPermissionHelper.shortNames(missing).joinToString(", ")}"
            return false
        }
        val bt = isBluetoothEnabled()
        val wifi = isWifiEnabled()
        if (bt == false && wifi == false) {
            lastError = "Enable Bluetooth or Wi-Fi so Google Nearby Connections can discover nearby devices."
            return false
        }
        return true
    }

    private fun isDuplicatePeerToken(token: String, incomingEndpointId: String): Boolean {
        if (token.isEmpty()) return false
        return connectedPeers.values.any { it.peerToken == token && it.endpointId != incomingEndpointId }
    }

    private fun rejectConnectionInternal(endpointId: String, reason: String) {
        cancelTimeout(endpointId)
        connectionsClient?.rejectConnection(endpointId)
        pendingRequests.remove(endpointId)
        discoveredHosts[endpointId]?.let { host ->
            discoveredHosts[endpointId] = host.copy(state = "available")
        }
        if (reason.isNotEmpty()) {
            lastError = reason
        }
        recomputeConnectionStatus()
    }

    private fun stopAdvertisingInternal() {
        if (advertisingStatus == "advertising" || advertisingStatus == "starting") {
            connectionsClient?.stopAdvertising()
        }
        advertisingStatus = "idle"
    }

    private fun stopDiscoveryInternal() {
        if (discoveryStatus == "discovering" || discoveryStatus == "starting") {
            connectionsClient?.stopDiscovery()
        }
        discoveryStatus = "idle"
    }

    private fun disconnectAllInternal() {
        cancelAllTimeouts()
        connectionsClient?.stopAllEndpoints()
        pendingRequests.clear()
        connectedPeers.clear()
        discoveredHosts.replaceAll { _, host -> host.copy(state = "available") }
    }

    private fun closeSessionInternal() {
        stopAdvertisingInternal()
        stopDiscoveryInternal()
        disconnectAllInternal()
        discoveredHosts.clear()
        role = SessionRole.NONE
        sessionId = ""
        connectionStatus = "disconnected"
        lastError = ""
    }

    private fun scheduleTimeout(endpointId: String, message: String) {
        cancelTimeout(endpointId)
        val task = Runnable {
            pendingTimers.remove(endpointId)
            if (connectedPeers.containsKey(endpointId)) return@Runnable
            val wasPending = pendingRequests.containsKey(endpointId) ||
                discoveredHosts[endpointId]?.state in setOf("connecting", "awaiting_approval")
            if (!wasPending) return@Runnable
            if (pendingRequests.containsKey(endpointId)) {
                connectionsClient?.rejectConnection(endpointId)
                pendingRequests.remove(endpointId)
            } else {
                connectionsClient?.disconnectFromEndpoint(endpointId)
            }
            discoveredHosts[endpointId]?.let { host ->
                discoveredHosts[endpointId] = host.copy(state = "available")
            }
            lastError = message
            recomputeConnectionStatus()
            emitSnapshot()
        }
        pendingTimers[endpointId] = task
        mainHandler.postDelayed(task, LocalHostConstants.CONNECTION_TIMEOUT_MS)
    }

    private fun cancelTimeout(endpointId: String) {
        pendingTimers.remove(endpointId)?.let { mainHandler.removeCallbacks(it) }
    }

    private fun cancelAllTimeouts() {
        pendingTimers.values.forEach { mainHandler.removeCallbacks(it) }
        pendingTimers.clear()
    }

    private fun recomputeConnectionStatus() {
        connectionStatus = when {
            pendingRequests.isNotEmpty() -> "awaiting_approval"
            connectedPeers.isNotEmpty() -> "connected"
            discoveredHosts.values.any { it.state == "connecting" } -> "connecting"
            advertisingStatus == "advertising" || advertisingStatus == "starting" -> "hosting"
            discoveryStatus == "discovering" || discoveryStatus == "starting" -> "discovering"
            else -> "disconnected"
        }
    }

    private val endpointDiscoveryCallback = object : EndpointDiscoveryCallback() {
        override fun onEndpointFound(endpointId: String, info: DiscoveredEndpointInfo) {
            if (info.serviceId != LocalHostConstants.SERVICE_ID) return
            val (hostSessionId, displayName) = LocalHostConstants.parseEndpointName(info.endpointName)
            if (hostSessionId.isNotEmpty() && hostSessionId == sessionId) return
            val existingState = when {
                connectedPeers.containsKey(endpointId) -> "connected"
                pendingRequests.containsKey(endpointId) -> "awaiting_approval"
                else -> discoveredHosts[endpointId]?.state ?: "available"
            }
            discoveredHosts[endpointId] = DiscoveredHostDevice(
                endpointId = endpointId,
                displayName = displayName,
                sessionId = hostSessionId,
                discoveredAtMs = System.currentTimeMillis(),
                state = existingState
            )
            emitSnapshot()
        }

        override fun onEndpointLost(endpointId: String) {
            discoveredHosts.remove(endpointId)
            emitSnapshot()
        }
    }

    private val connectionLifecycleCallback = object : ConnectionLifecycleCallback() {
        override fun onConnectionInitiated(endpointId: String, connectionInfo: ConnectionInfo) {
            val (peerToken, displayName) = LocalHostConstants.parseEndpointName(connectionInfo.endpointName)

            if (connectedPeers.containsKey(endpointId) || isDuplicatePeerToken(peerToken, endpointId)) {
                connectionsClient?.rejectConnection(endpointId)
                lastError = "Rejected duplicate connection from $displayName."
                emitSnapshot()
                return
            }

            if (role == SessionRole.HOST &&
                connectedPeers.size + pendingRequests.size >= LocalHostConstants.MAX_CONNECTED_CLIENTS
            ) {
                connectionsClient?.rejectConnection(endpointId)
                lastError = "Rejected $displayName: max ${LocalHostConstants.MAX_TOTAL_DEVICES} players reached."
                emitSnapshot()
                return
            }

            pendingRequests[endpointId] = PendingConnectionRequest(
                endpointId = endpointId,
                displayName = displayName,
                peerToken = peerToken,
                authenticationDigits = connectionInfo.authenticationDigits,
                incoming = connectionInfo.isIncomingConnection,
                receivedAtMs = System.currentTimeMillis()
            )
            discoveredHosts[endpointId]?.let { host ->
                discoveredHosts[endpointId] = host.copy(state = "awaiting_approval")
            }
            scheduleTimeout(endpointId, "Approval for $displayName timed out.")
            recomputeConnectionStatus()
            emitSnapshot()
        }

        override fun onConnectionResult(endpointId: String, result: ConnectionResolution) {
            cancelTimeout(endpointId)
            val pending = pendingRequests.remove(endpointId)

            when (result.status.statusCode) {
                ConnectionsStatusCodes.STATUS_OK -> {
                    val displayName = pending?.displayName
                        ?: discoveredHosts[endpointId]?.displayName
                        ?: "Player"
                    val token = pending?.peerToken
                        ?: discoveredHosts[endpointId]?.sessionId
                        ?: ""
                    connectedPeers[endpointId] = ConnectedPeerDevice(
                        endpointId = endpointId,
                        displayName = displayName,
                        peerToken = token,
                        connectedAtMs = System.currentTimeMillis()
                    )
                    discoveredHosts[endpointId]?.let { host ->
                        discoveredHosts[endpointId] = host.copy(state = "connected")
                        if (role == SessionRole.CLIENT && host.sessionId.isNotEmpty()) {
                            sessionId = host.sessionId
                        }
                    }
                    // Client only connects to one Local Host in P2P_STAR. Stop background scan once joined.
                    if (role == SessionRole.CLIENT) {
                        stopDiscoveryInternal()
                    }
                    lastError = ""
                }

                ConnectionsStatusCodes.STATUS_CONNECTION_REJECTED -> {
                    discoveredHosts[endpointId]?.let { host ->
                        discoveredHosts[endpointId] = host.copy(state = "available")
                    }
                    lastError = "Connection rejected by peer."
                }

                else -> {
                    discoveredHosts[endpointId]?.let { host ->
                        discoveredHosts[endpointId] = host.copy(state = "available")
                    }
                    lastError = "Connection failed (${ConnectionsStatusCodes.getStatusCodeString(result.status.statusCode)})."
                }
            }
            recomputeConnectionStatus()
            emitSnapshot()
        }

        override fun onDisconnected(endpointId: String) {
            cancelTimeout(endpointId)
            pendingRequests.remove(endpointId)
            val removed = connectedPeers.remove(endpointId)
            discoveredHosts[endpointId]?.let { host ->
                discoveredHosts[endpointId] = host.copy(state = "available")
            }
            if (removed != null && role == SessionRole.CLIENT && connectedPeers.isEmpty()) {
                sessionId = ""
                lastError = "Disconnected from Host (${removed.displayName})."
            }
            recomputeConnectionStatus()
            emitSnapshot()
        }
    }

    // Foundation only: intentionally ignores/drops any unexpected payload without transmitting
    // camera frames, video streams, or gameplay data.
    private val payloadCallback = object : PayloadCallback() {
        override fun onPayloadReceived(endpointId: String, payload: Payload) {
            // No gameplay payload exchange implemented in initial foundation phase.
        }

        override fun onPayloadTransferUpdate(endpointId: String, update: PayloadTransferUpdate) {
            // No gameplay payload exchange implemented in initial foundation phase.
        }
    }

    private fun isBluetoothEnabled(): Boolean? = try {
        val manager = appContext.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
        manager?.adapter?.isEnabled
    } catch (_: SecurityException) {
        null
    }

    private fun isWifiEnabled(): Boolean? = try {
        val manager = appContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        manager?.isWifiEnabled
    } catch (_: SecurityException) {
        null
    }

    private fun describeError(prefix: String, error: Exception): String {
        val statusCode = (error as? ApiException)?.statusCode
        val detail = if (statusCode != null) {
            "${ConnectionsStatusCodes.getStatusCodeString(statusCode)} ($statusCode)"
        } else {
            error.localizedMessage ?: "Unknown error"
        }
        return "$prefix: $detail"
    }

    private fun buildSnapshot(): NearbyDiagnosticsSnapshot {
        val missing = NearbyPermissionHelper.missingPermissions(appContext)
        return NearbyDiagnosticsSnapshot(
            bridgeAvailable = true,
            sdkStatus = sdkStatus,
            permissionStatus = permissionStatus,
            missingPermissions = NearbyPermissionHelper.shortNames(missing),
            bluetoothEnabled = isBluetoothEnabled(),
            wifiEnabled = isWifiEnabled(),
            advertisingStatus = advertisingStatus,
            discoveryStatus = discoveryStatus,
            connectionStatus = connectionStatus,
            connectedDeviceCount = connectedPeers.size,
            role = role,
            sessionId = sessionId,
            callsign = callsign,
            rttStatus = "Not measured",
            lastError = lastError,
            nearbyDevices = discoveredHosts.values.toList(),
            pendingRequests = pendingRequests.values.toList(),
            connectedPeers = connectedPeers.values.toList()
        )
    }

    private fun emitSnapshot() {
        onStateChanged(buildSnapshot())
    }
}
