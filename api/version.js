const APP_VERSION = '4.0.0';

export default function handler(_req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.status(200).json({
    version: APP_VERSION,
    mandatory: true,
    releaseNotes: 'Offline Local Wi-Fi, QR pairing, two-gun loadouts and host-validated combat.',
  });
}
