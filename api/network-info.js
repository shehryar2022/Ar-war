import crypto from 'node:crypto';

function normalizeIp(raw) {
  let ip = String(raw || '').split(',')[0].trim();
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1' || !ip) ip = '127.0.0.1';
  if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(ip)) ip = ip.split(':')[0];
  return ip;
}

function deriveNetId(req) {
  const raw =
    req.headers['x-vercel-forwarded-for'] ||
    req.headers['x-forwarded-for'] ||
    req.headers['x-real-ip'] ||
    req.socket?.remoteAddress ||
    '';
  const ip = normalizeIp(raw);
  let scope = ip;
  const v4 = ip.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const a = Number(v4[1]);
    const b = Number(v4[2]);
    const isPrivate =
      a === 10 ||
      a === 127 ||
      (a === 192 && b === 168) ||
      (a === 172 && b >= 16 && b <= 31);
    scope = isPrivate ? `${v4[1]}.${v4[2]}.${v4[3]}.0/24` : ip;
  } else if (ip.includes(':')) {
    scope = ip.split(':').slice(0, 4).join(':') + '::/64';
  }
  const hash = crypto
    .createHash('sha256')
    .update('strikebeam-net:' + scope)
    .digest('hex')
    .slice(0, 8)
    .toUpperCase();
  return { netId: `NET-${hash}`, scope };
}

export default function handler(req, res) {
  const { netId } = deriveNetId(req);
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.status(200).json({
    netId,
    nearbyOnly: true,
  });
}
