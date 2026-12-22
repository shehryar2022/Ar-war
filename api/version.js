const APP_VERSION = '3.0.2';

export default function handler(_req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.status(200).json({
    version: APP_VERSION,
    mandatory: true,
    releaseNotes: 'Copy error reports from Settings and earn smaller, capped match and mission rewards.',
  });
}
