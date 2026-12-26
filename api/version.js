const APP_VERSION = '4.1.0';

export default function handler(_req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.status(200).json({
    version: APP_VERSION,
    mandatory: true,
    releaseNotes: 'Wi-Fi multiplayer only. Create or join via QR, LAN directory or room code.',
  });
}
