// Cấu hình Firebase của bạn (Spark Plan - Miễn phí 0đ/tháng)
// Hướng dẫn lấy cấu hình:
// 1. Vào https://console.firebase.google.com -> Tạo Project mới (chọn gói Spark miễn phí)
// 2. Bật Firestore Database (chọn Production mode, deploy file firestore.rules)
// 3. Bật Authentication -> Sign-in method -> Email/Password
// 4. Vào Project Settings -> Your apps -> Web app (</>) -> Copy firebaseConfig dán vào bên dưới

export const FIREBASE_CONFIG = {
  apiKey: "",
  authDomain: "",
  projectId: "",
  storageBucket: "",
  messagingSenderId: "",
  appId: ""
};

export function isFirebaseConfigured() {
  return Boolean(
    FIREBASE_CONFIG.apiKey &&
    FIREBASE_CONFIG.projectId &&
    FIREBASE_CONFIG.authDomain
  );
}
