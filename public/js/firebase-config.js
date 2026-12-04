// Cấu hình Firebase (Spark Plan - Miễn phí 0đ/tháng)
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCq_c2PpDeJoH0BKQWVHdufu3b6oMvazxc",
  authDomain: "huy-27ebf.firebaseapp.com",
  projectId: "huy-27ebf",
  storageBucket: "huy-27ebf.firebasestorage.app",
  messagingSenderId: "867630928679",
  appId: "1:867630928679:web:bcc246188ec20ce9e58f02",
  measurementId: "G-ZJSMJ8EB46"
};

export function isFirebaseConfigured() {
  return Boolean(
    FIREBASE_CONFIG.apiKey &&
    FIREBASE_CONFIG.projectId &&
    FIREBASE_CONFIG.authDomain
  );
}
