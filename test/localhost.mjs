import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';

const html=readFileSync('index.html','utf8');
const mod=(k)=>html.split('data-module="'+k+'.js">')[1].split('</script>')[0];
const url=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');

const iconsUrl=url(mod('icons'));
const localHostSrc=mod('localHost').replace('./icons.js',iconsUrl);
const {normalizeSnapshot,createLocalHostController}=await import(url(localHostSrc));

// 1. Required UI labels & browser-only honesty checks
for(const label of [
 'Local Host Mode',
 'Host Local Game',
 'Discover Nearby Hosts',
 'Nearby Devices',
 'Connection Status',
 'Connected Players Count',
 'Disconnect / Close Local Session',
 'Not measured',
 'P2P_STAR'
]){
 assert(html.includes(label),`Missing Local Host UI text: ${label}`);
}

// 2. Android native Nearby Connections foundation checks
const androidFiles=[
 'android/settings.gradle.kts',
 'android/build.gradle.kts',
 'android/gradle.properties',
 'android/app/build.gradle.kts',
 'android/app/proguard-rules.pro',
 'android/app/src/main/AndroidManifest.xml',
 'android/app/src/main/res/values/strings.xml',
 'android/app/src/main/res/values/styles.xml',
 'android/app/src/main/res/xml/network_security_config.xml',
 'android/app/src/main/java/com/strikebeam/ar/MainActivity.kt',
 'android/app/src/main/java/com/strikebeam/ar/localhost/LocalHostModels.kt',
 'android/app/src/main/java/com/strikebeam/ar/localhost/NearbyPermissionHelper.kt',
 'android/app/src/main/java/com/strikebeam/ar/localhost/NearbyConnectionsManager.kt',
 'android/app/src/main/java/com/strikebeam/ar/localhost/LocalHostBridge.kt'
];
for(const f of androidFiles)assert(existsSync(f),`Missing Android file: ${f}`);

const modelsKt=readFileSync('android/app/src/main/java/com/strikebeam/ar/localhost/LocalHostModels.kt','utf8');
const managerKt=readFileSync('android/app/src/main/java/com/strikebeam/ar/localhost/NearbyConnectionsManager.kt','utf8');
const bridgeKt=readFileSync('android/app/src/main/java/com/strikebeam/ar/localhost/LocalHostBridge.kt','utf8');
const manifestXml=readFileSync('android/app/src/main/AndroidManifest.xml','utf8');
const gradleKts=readFileSync('android/app/build.gradle.kts','utf8');

assert(modelsKt.includes('com.strikebeam.ar.local_host.v1'));
assert(modelsKt.includes('rttStatus: String = "Not measured"'));
assert(modelsKt.includes('MAX_TOTAL_DEVICES = 10'));
assert(managerKt.includes('Strategy.P2P_STAR'));
assert(managerKt.includes('acceptConnection('));
assert(managerKt.includes('rejectConnection('));
assert(managerKt.includes('closeSession('));
assert(bridgeKt.includes('@JavascriptInterface'));
assert(gradleKts.includes('com.google.android.gms:play-services-nearby:19.3.0'));
assert(manifestXml.includes('android.permission.NEARBY_WIFI_DEVICES'));
assert(manifestXml.includes('android.permission.BLUETOOTH_ADVERTISE'));
assert(manifestXml.includes('android.permission.BLUETOOTH_SCAN'));
assert(manifestXml.includes('android.permission.BLUETOOTH_CONNECT'));

// 3. Browser fallback controller behavior (no Android native bridge)
delete globalThis.StrikebeamNearbyBridge;
const browserCtrl=createLocalHostController({getCallsign:()=>'Alpha'});
const browserInit=browserCtrl.initialize();
assert.equal(browserInit.bridgeAvailable,false);
assert.match(browserInit.sdkStatus,/Unavailable in browser/);
assert.equal(browserInit.rttStatus,'Not measured');
assert.equal(browserInit.callsign,'Alpha');
assert.equal(browserCtrl.hostGame(),false);
assert.equal(browserCtrl.discoverHosts(),false);
assert.equal(browserCtrl.closeSession(),false);
browserCtrl.destroy();
assert.equal(globalThis.__sbLocalHostEvent,undefined);

// 4. Native Android bridge controller lifecycle & event streaming
const calls=[];
let mockSnapshot={
 bridgeAvailable:true,
 sdkStatus:'ready',
 permissionStatus:'granted',
 missingPermissions:[],
 bluetoothEnabled:true,
 wifiEnabled:true,
 advertisingStatus:'idle',
 discoveryStatus:'idle',
 connectionStatus:'disconnected',
 connectedDeviceCount:0,
 connectedPlayersCount:0,
 maxTotalDevices:10,
 strategy:'P2P_STAR',
 serviceId:'com.strikebeam.ar.local_host.v1',
 role:'none',
 sessionId:'',
 callsign:'Bravo',
 rttStatus:'Not measured',
 lastError:'',
 nearbyDevices:[],
 pendingRequests:[],
 connectedPeers:[]
};
const mockBridge={
 initialize(){calls.push(['initialize'])},
 getState(){return JSON.stringify(mockSnapshot)},
 requestPermissions(){calls.push(['requestPermissions'])},
 startHost(name){calls.push(['startHost',name]);mockSnapshot={...mockSnapshot,role:'host',advertisingStatus:'advertising',connectionStatus:'hosting',connectedPlayersCount:1,sessionId:'SB123456'}},
 stopHost(){calls.push(['stopHost'])},
 startDiscovery(name){calls.push(['startDiscovery',name]);mockSnapshot={...mockSnapshot,role:'client',discoveryStatus:'discovering',connectionStatus:'discovering'}},
 stopDiscovery(){calls.push(['stopDiscovery']);mockSnapshot={...mockSnapshot,discoveryStatus:'idle'}},
 requestConnection(id,name){calls.push(['requestConnection',id,name])},
 acceptConnection(id){calls.push(['acceptConnection',id])},
 rejectConnection(id){calls.push(['rejectConnection',id])},
 disconnectEndpoint(id){calls.push(['disconnectEndpoint',id])},
 closeSession(){calls.push(['closeSession']);mockSnapshot={...mockSnapshot,role:'none',advertisingStatus:'idle',discoveryStatus:'idle',connectionStatus:'disconnected',connectedDeviceCount:0,connectedPlayersCount:0,sessionId:''}}
};

const updates=[];
const nativeCtrl=createLocalHostController({getBridge:()=>mockBridge,getCallsign:()=>'Bravo'});
nativeCtrl.subscribe(s=>updates.push(s));
const readyState=nativeCtrl.initialize();
assert.equal(readyState.bridgeAvailable,true);
assert.equal(readyState.sdkStatus,'ready');
assert.equal(readyState.rttStatus,'Not measured');

assert.equal(nativeCtrl.hostGame(),true);
assert.equal(nativeCtrl.getState().role,'host');
assert.equal(nativeCtrl.getState().sessionId,'SB123456');

assert.equal(nativeCtrl.discoverHosts(),true);
assert.equal(nativeCtrl.requestConnection('ep-1'),true);
assert.equal(nativeCtrl.acceptConnection('ep-1'),true);
assert.equal(nativeCtrl.rejectConnection('ep-2'),true);
assert.equal(nativeCtrl.disconnectEndpoint('ep-1'),true);

globalThis.__sbLocalHostEvent(JSON.stringify({
 ...mockSnapshot,
 connectionStatus:'connected',
 connectedDeviceCount:1,
 connectedPlayersCount:2,
 connectedPeers:[{endpointId:'ep-1',displayName:'Host-Bravo',peerToken:'SB_P1'}]
}));
assert.equal(nativeCtrl.getState().connectedDeviceCount,1);
assert.equal(nativeCtrl.getState().connectedPlayersCount,2);
assert.equal(nativeCtrl.getState().rttStatus,'Not measured');

// Malformed bridge JSON event safely captures lastError without crashing
globalThis.__sbLocalHostEvent('{bad json');
assert(nativeCtrl.getState().lastError.length>0);

assert.equal(nativeCtrl.closeSession(),true);
assert.equal(nativeCtrl.getState().connectionStatus,'disconnected');
assert.equal(nativeCtrl.getState().connectedPlayersCount,0);

nativeCtrl.destroy();
assert.equal(globalThis.__sbLocalHostEvent,undefined);
assert.deepEqual(calls.map(c=>c[0]),[
 'initialize',
 'startHost',
 'startDiscovery',
 'requestConnection',
 'acceptConnection',
 'rejectConnection',
 'disconnectEndpoint',
 'closeSession'
]);

const normalized=normalizeSnapshot({connectedDeviceCount:'3'},'TestUser');
assert.equal(normalized.connectedDeviceCount,3);
assert.equal(normalized.rttStatus,'Not measured');
assert.equal(normalized.callsign,'TestUser');

console.log('PASS Local Host Mode UI, browser fallback, native bridge contract, and Android Nearby files');
