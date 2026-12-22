const APP_VERSION = process.env.APP_VERSION || '2.0.0';

export default function handler(_req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.status(200).json({
    version: APP_VERSION,
    mandatory: true,
    releaseNotes: '10-Player Live Shooting Rooms, Public & Private Nearby Rooms, Solo Drone Training, and Mobile PWA Install.',
  });
}
