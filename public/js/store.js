import * as fbConfigModule from './firebase-config.js';

const LOCAL_EXAMS_KEY = 'huyquiz_exams_v2';
const LOCAL_SUBMISSIONS_KEY = 'huyquiz_submissions_v2';
const LOCAL_ADMIN_SESSION_KEY = 'huyquiz_admin_session_v2';
const CHUNK_SIZE = 10;

const firebaseConfig =
  fbConfigModule.firebaseConfig ||
  fbConfigModule.FIREBASE_CONFIG ||
  fbConfigModule.config ||
  fbConfigModule.default ||
  {};

const hasValidFirebaseConfig = Boolean(
  firebaseConfig &&
    firebaseConfig.apiKey &&
    !String(firebaseConfig.apiKey).includes('YOUR_') &&
    !String(firebaseConfig.apiKey).includes('REPLACE_') &&
    firebaseConfig.projectId
);

let fbApp = null;
let fbAuth = null;
let fbDb = null;
let fbMod = null;
let cloudActive = false;
let initPromise = null;

/**
 * Khởi tạo kết nối Firebase (nếu có cấu hình hợp lệ) hoặc tự động chuyển sang LocalStorage Demo Mode.
 * Được export dưới tên initBackend để tương thích 100% với app.js.
 */
export async function initBackend() {
  if (!hasValidFirebaseConfig) {
    cloudActive = false;
    return { mode: 'local', cloud: false };
  }
  if (fbDb && fbAuth) {
    cloudActive = true;
    return { mode: 'cloud', cloud: true };
  }
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const [appPkg, authPkg, fsPkg] = await Promise.all([
        import('https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js'),
        import('https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js'),
        import('https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js')
      ]);

      fbApp = appPkg.getApps().length ? appPkg.getApp() : appPkg.initializeApp(firebaseConfig);
      fbAuth = authPkg.getAuth(fbApp);
      fbDb = fsPkg.getFirestore(fbApp);
      fbMod = { ...authPkg, ...fsPkg };
      cloudActive = true;
      return { mode: 'cloud', cloud: true };
    } catch (err) {
      console.warn('Không khởi tạo được Firebase SDK, chuyển sang LocalStorage Mode:', err);
      cloudActive = false;
      return { mode: 'local', cloud: false };
    }
  })();

  return initPromise;
}

async function ensureFirebase() {
  const res = await initBackend();
  return Boolean(res?.cloud && fbDb && fbAuth);
}

export function isCloudMode() {
  return cloudActive || hasValidFirebaseConfig;
}

/* ==================== QUẢN LÝ PHIÊN ĐĂNG NHẬP ADMIN ==================== */

export async function getCurrentAdmin() {
  if (await ensureFirebase()) {
    return new Promise((resolve) => {
      const unsub = fbMod.onAuthStateChanged(fbAuth, (user) => {
        unsub();
        resolve(user ? { uid: user.uid, email: user.email } : null);
      });
    });
  }

  try {
    const raw = sessionStorage.getItem(LOCAL_ADMIN_SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function signInAdmin(email, password) {
  if (await ensureFirebase()) {
    const cred = await fbMod.signInWithEmailAndPassword(fbAuth, email, password);
    return { uid: cred.user.uid, email: cred.user.email };
  }

  if (email === 'admin@demo.local' && password === 'admin123') {
    const demoUser = { uid: 'demo-admin', email };
    sessionStorage.setItem(LOCAL_ADMIN_SESSION_KEY, JSON.stringify(demoUser));
    return demoUser;
  }
  throw new Error('Sai email hoặc mật khẩu Demo (admin@demo.local / admin123).');
}

export async function signOutAdmin() {
  if (await ensureFirebase()) {
    await fbMod.signOut(fbAuth);
    return;
  }
  sessionStorage.removeItem(LOCAL_ADMIN_SESSION_KEY);
}

/* ==================== HELPER LOCAL STORAGE ==================== */

function readLocalArray(key) {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalArray(key, arr) {
  localStorage.setItem(key, JSON.stringify(arr));
}

/* ==================== QUẢN LÝ ĐỀ THI (HỖ TRỢ QUESTION CHUNKS CHỐNG TRÀN 1MB) ==================== */

async function hydrateExamChunks(examDoc) {
  if (!examDoc.isChunked || !(await ensureFirebase())) {
    return {
      ...examDoc,
      questions: Array.isArray(examDoc.questions) ? examDoc.questions : []
    };
  }

  const qChunks = fbMod.query(
    fbMod.collection(fbDb, 'exams', examDoc.id, 'questionChunks'),
    fbMod.orderBy('chunkIndex', 'asc')
  );
  const snap = await fbMod.getDocs(qChunks);
  const mergedQuestions = [];
  snap.forEach((docSnap) => {
    const d = docSnap.data();
    if (Array.isArray(d.questions)) mergedQuestions.push(...d.questions);
  });

  return {
    ...examDoc,
    questions: mergedQuestions
  };
}

export async function listAllExams() {
  if (await ensureFirebase()) {
    const snap = await fbMod.getDocs(fbMod.collection(fbDb, 'exams'));
    const rawExams = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const fullExams = await Promise.all(rawExams.map((ex) => hydrateExamChunks(ex)));
    return fullExams.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  return readLocalArray(LOCAL_EXAMS_KEY).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function listPublishedExams() {
  const all = await listAllExams();
  return all.filter((ex) => ex.published !== false);
}

export async function getExamById(examId) {
  if (!examId) return null;
  if (await ensureFirebase()) {
    const ref = fbMod.doc(fbDb, 'exams', examId);
    const snap = await fbMod.getDoc(ref);
    if (!snap.exists()) return null;
    return await hydrateExamChunks({ id: snap.id, ...snap.data() });
  }

  const all = readLocalArray(LOCAL_EXAMS_KEY);
  return all.find((x) => x.id === examId) || null;
}

export async function saveExam(examDraft) {
  const now = Date.now();
  const questions = (examDraft.questions || []).map((q, idx) => ({
    ...q,
    id: q.id || `q_${now}_${idx + 1}`,
    text: q.text || q.questionText || '',
    points: Number(q.points) || 1
  }));

  if (await ensureFirebase()) {
    const examRef = examDraft.id
      ? fbMod.doc(fbDb, 'exams', examDraft.id)
      : fbMod.doc(fbMod.collection(fbDb, 'exams'));

    const existingChunks = await fbMod.getDocs(
      fbMod.collection(fbDb, 'exams', examRef.id, 'questionChunks')
    );
    const cleanupBatch = fbMod.writeBatch(fbDb);
    existingChunks.forEach((chDoc) => cleanupBatch.delete(chDoc.ref));
    await cleanupBatch.commit();

    const totalChunks = Math.ceil(questions.length / CHUNK_SIZE);
    const batch = fbMod.writeBatch(fbDb);

    batch.set(
      examRef,
      {
        id: examRef.id,
        title: examDraft.title || 'Đề thi mới',
        description: examDraft.description || '',
        durationMinutes: Number(examDraft.durationMinutes) || 60,
        published: examDraft.published !== false,
        shuffleQuestions: Boolean(examDraft.shuffleQuestions),
        showSolutionAfterSubmit: examDraft.showSolutionAfterSubmit !== false,
        questionCount: questions.length,
        isChunked: true,
        chunkCount: totalChunks,
        createdAt: examDraft.createdAt || now,
        updatedAt: now
      },
      { merge: true }
    );

    for (let i = 0; i < totalChunks; i++) {
      const slice = questions.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
      const chunkRef = fbMod.doc(
        fbDb,
        'exams',
        examRef.id,
        'questionChunks',
        String(i).padStart(4, '0')
      );
      batch.set(chunkRef, {
        chunkIndex: i,
        questions: slice
      });
    }

    await batch.commit();
    return examRef.id;
  }

  const all = readLocalArray(LOCAL_EXAMS_KEY);
  const examId = examDraft.id || `exam_${now}`;
  const record = {
    ...examDraft,
    id: examId,
    questions,
    createdAt: examDraft.createdAt || now,
    updatedAt: now
  };
  const existingIdx = all.findIndex((x) => x.id === examId);
  if (existingIdx >= 0) all[existingIdx] = record;
  else all.unshift(record);
  writeLocalArray(LOCAL_EXAMS_KEY, all);
  return examId;
}

export async function deleteExam(examId) {
  if (await ensureFirebase()) {
    const chunksSnap = await fbMod.getDocs(
      fbMod.collection(fbDb, 'exams', examId, 'questionChunks')
    );
    const batch = fbMod.writeBatch(fbDb);
    chunksSnap.forEach((d) => batch.delete(d.ref));
    batch.delete(fbMod.doc(fbDb, 'exams', examId));
    await batch.commit();
    return;
  }

  const filtered = readLocalArray(LOCAL_EXAMS_KEY).filter((x) => x.id !== examId);
  writeLocalArray(LOCAL_EXAMS_KEY, filtered);
}

/* ==================== QUẢN LÝ BÀI NỘP & CHẤM ĐIỂM ==================== */

export async function listSubmissions() {
  if (await ensureFirebase()) {
    const snap = await fbMod.getDocs(fbMod.collection(fbDb, 'submissions'));
    return snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0));
  }

  return readLocalArray(LOCAL_SUBMISSIONS_KEY).sort(
    (a, b) => (b.submittedAt || 0) - (a.submittedAt || 0)
  );
}

export async function saveSubmission(submissionData) {
  const now = Date.now();
  const payload = {
    ...submissionData,
    submittedAt: now
  };

  if (await ensureFirebase()) {
    const subRef = fbMod.doc(fbMod.collection(fbDb, 'submissions'));
    await fbMod.setDoc(subRef, { ...payload, id: subRef.id });
    return subRef.id;
  }

  const all = readLocalArray(LOCAL_SUBMISSIONS_KEY);
  const subId = `sub_${now}`;
  all.unshift({ ...payload, id: subId });
  writeLocalArray(LOCAL_SUBMISSIONS_KEY, all);
  return subId;
}

export async function updateSubmissionGrade(submissionId, patch) {
  if (await ensureFirebase()) {
    const ref = fbMod.doc(fbDb, 'submissions', submissionId);
    await fbMod.setDoc(ref, { ...patch, gradedAt: Date.now() }, { merge: true });
    return;
  }

  const all = readLocalArray(LOCAL_SUBMISSIONS_KEY);
  const idx = all.findIndex((s) => s.id === submissionId);
  if (idx >= 0) {
    all[idx] = { ...all[idx], ...patch, gradedAt: Date.now() };
    writeLocalArray(LOCAL_SUBMISSIONS_KEY, all);
  }
}

export async function deleteSubmission(submissionId) {
  if (await ensureFirebase()) {
    await fbMod.deleteDoc(fbMod.doc(fbDb, 'submissions', submissionId));
    return;
  }

  const filtered = readLocalArray(LOCAL_SUBMISSIONS_KEY).filter((s) => s.id !== submissionId);
  writeLocalArray(LOCAL_SUBMISSIONS_KEY, filtered);
}

export async function getUsageStats() {
  let bytes = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      const v = localStorage.getItem(k) || '';
      bytes += (k.length + v.length) * 2;
    }
  } catch {
    bytes = 0;
  }
  const kb = bytes / 1024;
  const formattedSize = kb > 1024 ? `${(kb / 1024).toFixed(2)} MB` : `${kb.toFixed(1)} KB`;
  return { bytes, formattedSize };
}
