# HuyQuiz — Website Thi Trắc Nghiệm & Chấm Bài (Tối ưu chi phí 0đ/tháng)

Website tĩnh siêu nhẹ chạy trên **Firebase Hosting + Cloud Firestore + Firebase Auth (gói Spark miễn phí)**.
Khi chưa cấu hình Firebase, website tự động chạy ở **Chế độ Demo cục bộ (`localStorage`)** để bạn trải nghiệm ngay lập tức.

## 1. Chạy thử ngay trên máy
```bash
python3 -m http.server 8080 -d public
```
Mở trình duyệt tại `http://localhost:8080`:
- **Học sinh:** `http://localhost:8080/?exam=demo-toan-10`
- **Admin (Demo):** `http://localhost:8080/?mode=admin` (tài khoản: `admin@demo.local` / `admin123`)

## 2. Public lên Internet miễn phí (Firebase Spark — 0đ/tháng)
1. Tạo project mới trên [Firebase Console](https://console.firebase.google.com) (chọn gói **Spark miễn phí**).
2. Bật **Authentication** → **Email/Password** → Tạo 1 tài khoản Admin cho riêng bạn (copy **User UID**).
3. Bật **Firestore Database** → Tạo collection `admins` → Tạo document có **Document ID = User UID** vừa copy (thêm field `role: "admin"`).
4. Vào **Project Settings** → **Your apps** → **Web (`</>`)** → Copy `firebaseConfig` dán vào [public/js/firebase-config.js](public/js/firebase-config.js).
5. Cài Firebase CLI và deploy:
```bash
npm install -g firebase-tools
firebase login
firebase use --add
firebase deploy
```
Sau khi `firebase deploy`, bạn sẽ nhận được link `https://<project-id>.web.app` để chia sẻ ngay cho học sinh!
