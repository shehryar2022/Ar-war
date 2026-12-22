const APP_VERSION = '3.0.0';

export default function handler(_req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.status(200).json({
    version: APP_VERSION,
    mandatory: true,
    releaseNotes: 'Solo FFA and team rooms through 5v5, team protection and mobile updates.',
  });
}
