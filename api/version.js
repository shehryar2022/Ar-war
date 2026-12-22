const APP_VERSION = '3.0.1';

export default function handler(_req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.status(200).json({
    version: APP_VERSION,
    mandatory: true,
    releaseNotes: 'Live Firebase rooms for Solo FFA and teams through 5v5, with hit and healing sync.',
  });
}
