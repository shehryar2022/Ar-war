const DEFAULT_FIREBASE_CONFIG = {
  apiKey: 'AIzaSyCwFfsnr68CVZd6RvZxo3VJ30MXKbyP9Qo',
  authDomain: 'caller-bf493.firebaseapp.com',
  databaseURL: 'https://caller-bf493-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'caller-bf493',
  storageBucket: 'caller-bf493.firebasestorage.app',
  messagingSenderId: '59793763212',
  appId: '1:59793763212:web:49fe6158234b50483b04a9',
  measurementId: 'G-BXN6FVBF4L',
};

export default function handler(_req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  const apiKey = process.env.FIREBASE_API_KEY || DEFAULT_FIREBASE_CONFIG.apiKey;
  if (!apiKey) {
    return res.status(200).json({ configured: false });
  }
  res.status(200).json({
    configured: true,
    apiKey,
    authDomain: process.env.FIREBASE_AUTH_DOMAIN || DEFAULT_FIREBASE_CONFIG.authDomain,
    databaseURL: process.env.FIREBASE_DATABASE_URL || DEFAULT_FIREBASE_CONFIG.databaseURL,
    projectId: process.env.FIREBASE_PROJECT_ID || DEFAULT_FIREBASE_CONFIG.projectId,
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET || DEFAULT_FIREBASE_CONFIG.storageBucket,
    messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || DEFAULT_FIREBASE_CONFIG.messagingSenderId,
    appId: process.env.FIREBASE_APP_ID || DEFAULT_FIREBASE_CONFIG.appId,
    measurementId: process.env.FIREBASE_MEASUREMENT_ID || DEFAULT_FIREBASE_CONFIG.measurementId,
  });
}
