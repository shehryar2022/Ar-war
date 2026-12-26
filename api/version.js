const APP_VERSION = '4.2.0';

export default function handler(_req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.status(200).json({
    version: APP_VERSION,
    mandatory: true,
    releaseNotes: '500 HP, quicker weapon switching, mobile controls and combat effects.',
  });
}
