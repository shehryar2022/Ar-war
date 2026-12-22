const APP_VERSION = '3.0.1';

export default function handler(_req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.status(200).json({ ok: true, version: APP_VERSION, ws: false });
}
