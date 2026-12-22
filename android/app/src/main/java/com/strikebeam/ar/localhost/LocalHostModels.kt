package com.strikebeam.ar.localhost

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

object LocalHostConstants {
    const val SERVICE_ID = "com.strikebeam.ar.local_host.v1"
    const val STRATEGY_NAME = "P2P_STAR"
    const val MAX_TOTAL_DEVICES = 10
    const val MAX_CONNECTED_CLIENTS = 9
    const val CONNECTION_TIMEOUT_MS = 15_000L
    const val ENDPOINT_PREFIX = "SB"
    const val DEFAULT_CALLSIGN = "Ranger"

    fun generateSessionId(): String =
        UUID.randomUUID().toString().replace("-", "").take(8).uppercase()

    fun sanitizeCallsign(raw: String?): String {
        val cleaned = (raw ?: "")
            .replace(Regex("[^A-Za-z0-9 _-]"), "")
            .trim()
            .take(14)
        return cleaned.ifEmpty { DEFAULT_CALLSIGN }
    }

    fun formatEndpointName(sessionToken: String, callsign: String): String =
        "$ENDPOINT_PREFIX|${sessionToken.take(8).uppercase()}|${sanitizeCallsign(callsign)}"

    fun parseEndpointName(rawName: String?): Pair<String, String> {
        val raw = rawName.orEmpty()
        val parts = raw.split("|", limit = 3)
        if (parts.size == 3 && parts[0] == ENDPOINT_PREFIX) {
            val token = parts[1].replace(Regex("[^A-Za-z0-9]"), "").take(8)
            val name = sanitizeCallsign(parts[2])
            return Pair(token, name)
        }
        return Pair("", sanitizeCallsign(raw))
    }
}

enum class SessionRole(val wire: String) {
    NONE("none"),
    HOST("host"),
    CLIENT("client")
}

data class DiscoveredHostDevice(
    val endpointId: String,
    val displayName: String,
    val sessionId: String,
    val discoveredAtMs: Long,
    val state: String = "available" // available, connecting, awaiting_approval, connected
) {
    fun toJson(): JSONObject = JSONObject()
        .put("endpointId", endpointId)
        .put("displayName", displayName)
        .put("sessionId", sessionId)
        .put("discoveredAtMs", discoveredAtMs)
        .put("state", state)
}

data class PendingConnectionRequest(
    val endpointId: String,
    val displayName: String,
    val peerToken: String,
    val authenticationDigits: String,
    val incoming: Boolean,
    val receivedAtMs: Long,
    val acceptedLocally: Boolean = false
) {
    fun toJson(): JSONObject = JSONObject()
        .put("endpointId", endpointId)
        .put("displayName", displayName)
        .put("peerToken", peerToken)
        .put("authenticationDigits", authenticationDigits)
        .put("incoming", incoming)
        .put("receivedAtMs", receivedAtMs)
        .put("acceptedLocally", acceptedLocally)
}

data class ConnectedPeerDevice(
    val endpointId: String,
    val displayName: String,
    val peerToken: String,
    val connectedAtMs: Long
) {
    fun toJson(): JSONObject = JSONObject()
        .put("endpointId", endpointId)
        .put("displayName", displayName)
        .put("peerToken", peerToken)
        .put("connectedAtMs", connectedAtMs)
}

data class NearbyDiagnosticsSnapshot(
    val bridgeAvailable: Boolean = true,
    val sdkStatus: String = "initializing",
    val permissionStatus: String = "not_requested",
    val missingPermissions: List<String> = emptyList(),
    val bluetoothEnabled: Boolean? = null,
    val wifiEnabled: Boolean? = null,
    val advertisingStatus: String = "idle",
    val discoveryStatus: String = "idle",
    val connectionStatus: String = "disconnected",
    val connectedDeviceCount: Int = 0,
    val maxTotalDevices: Int = LocalHostConstants.MAX_TOTAL_DEVICES,
    val strategy: String = LocalHostConstants.STRATEGY_NAME,
    val serviceId: String = LocalHostConstants.SERVICE_ID,
    val role: SessionRole = SessionRole.NONE,
    val sessionId: String = "",
    val callsign: String = LocalHostConstants.DEFAULT_CALLSIGN,
    val rttStatus: String = "Not measured",
    val lastError: String = "",
    val nearbyDevices: List<DiscoveredHostDevice> = emptyList(),
    val pendingRequests: List<PendingConnectionRequest> = emptyList(),
    val connectedPeers: List<ConnectedPeerDevice> = emptyList()
) {
    val connectedPlayersCount: Int
        get() = when (role) {
            SessionRole.HOST -> 1 + connectedDeviceCount
            SessionRole.CLIENT -> if (connectedDeviceCount > 0) 1 + connectedDeviceCount else 0
            SessionRole.NONE -> connectedDeviceCount
        }

    fun toJson(): JSONObject {
        val nearbyArr = JSONArray().apply { nearbyDevices.forEach { put(it.toJson()) } }
        val pendingArr = JSONArray().apply { pendingRequests.forEach { put(it.toJson()) } }
        val peersArr = JSONArray().apply { connectedPeers.forEach { put(it.toJson()) } }
        val missingArr = JSONArray().apply { missingPermissions.forEach { put(it) } }

        return JSONObject()
            .put("bridgeAvailable", bridgeAvailable)
            .put("sdkStatus", sdkStatus)
            .put("permissionStatus", permissionStatus)
            .put("missingPermissions", missingArr)
            .put("bluetoothEnabled", bluetoothEnabled ?: JSONObject.NULL)
            .put("wifiEnabled", wifiEnabled ?: JSONObject.NULL)
            .put("advertisingStatus", advertisingStatus)
            .put("discoveryStatus", discoveryStatus)
            .put("connectionStatus", connectionStatus)
            .put("connectedDeviceCount", connectedDeviceCount)
            .put("connectedPlayersCount", connectedPlayersCount)
            .put("maxTotalDevices", maxTotalDevices)
            .put("strategy", strategy)
            .put("serviceId", serviceId)
            .put("role", role.wire)
            .put("sessionId", sessionId)
            .put("callsign", callsign)
            .put("rttStatus", rttStatus)
            .put("lastError", lastError)
            .put("nearbyDevices", nearbyArr)
            .put("pendingRequests", pendingArr)
            .put("connectedPeers", peersArr)
    }
}
