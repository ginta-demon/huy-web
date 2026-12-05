import { FIREBASE_CONFIG, isFirebaseConfigured } from './firebase-config.js';

const LOCAL_EXAMS_KEY = 'huyquiz_local_exams_v1';
const LOCAL_SUBS_KEY = 'huyquiz_local_subs_v1';
const LOCAL_ADMIN_KEY = 'huyquiz_local_admin_v1';
const USAGE_KEY = 'huyquiz_usage_stats_v1';
const EXAM_CACHE_PREFIX = 'huyquiz_exam_cache_';
const CACHE_TTL_MS = 5 * 60 * 1000;

let fb = null; // { app, auth, db, modAuth, modFs }

function readLocalJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function readLocalArray(key) {
  const value = readLocalJson(key, []);
  return Array.isArray(value) ? value : [];
}

function readSessionJson(key, fallback) {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

// --- Cost & Usage Tracker (Spark Free Tier: 50,000 reads/day, 20,000 writes/day) ---
function getTodayKey() {
  return new Date().toISOString().slice(0, 10);
}

export function getUsageStats() {
  const today = getTodayKey();
  const raw = readLocalJson(USAGE_KEY, {});
  if (!raw || typeof raw !== 'object' || raw.date !== today) {
    return { date: today, reads: 0, writes: 0, cacheHits: 0 };
  }
  return raw;
}

function recordUsage({ reads = 0, writes = 0, cacheHits = 0 }) {
  const stats = getUsageStats();
  stats.reads += reads;
  stats.writes += writes;
  stats.cacheHits += cacheHits;
  localStorage.setItem(USAGE_KEY, JSON.stringify(stats));
}

// --- Seed Data for Local Demo Mode ---
function ensureLocalSeed() {
  if (!localStorage.getItem(LOCAL_EXAMS_KEY)) {
    const demoExams = [
      {
        id: 'demo-toan-10',
        title: 'Đề kiểm tra thử: Kiến thức Tổng hợp (Demo)',
        description: 'Đề mẫu gồm 4 câu trắc nghiệm và 1 câu tự luận ngắn để bạn trải nghiệm ngay quy trình làm bài và chấm điểm.',
        timeLimitMinutes: 15,
        isPublished: true,
        shuffleQuestions: false,
        shuffleOptions: false,
        createdAt: new Date(Date.now() - 86400000).toISOString(),
        questions: [
          {
            id: 'q1',
            type: 'mcq',
            section: 'PHẦN I. Trắc nghiệm nhiều phương án lựa chọn',
            prompt: 'Tính tổng cấp số nhân lùi vô hạn $S = 1 + \\frac{1}{2} + \\frac{1}{4} + \\dots$',
            options: ['$S = \\frac{1}{2}$', '$S = 2$', '$S = \\frac{3}{2}$', '$S = \\frac{2}{3}$'],
            correctIndex: 1,
            points: 2,
            explanation: 'Với $u_1 = 1$ và $q = \\frac{1}{2}$ ($|q|<1$), ta có $S = \\frac{u_1}{1-q} = \\frac{1}{1-0.5} = 2$.'
          },
          {
            id: 'q2',
            type: 'mcq',
            section: 'PHẦN I. Trắc nghiệm nhiều phương án lựa chọn',
            prompt: 'Thủ đô của Việt Nam là thành phố nào?',
            options: ['TP. Hồ Chí Minh', 'Đà Nẵng', 'Hà Nội', 'Huế'],
            correctIndex: 2,
            points: 2,
            explanation: 'Hà Nội là thủ đô của nước Cộng hòa Xã hội Chủ nghĩa Việt Nam.'
          },
          {
            id: 'q3',
            type: 'true_false',
            section: 'PHẦN II. Trắc nghiệm Đúng / Sai',
            prompt: 'Cho cấp số cộng $(u_n)$ với các số hạng $1; 5; 9; 13; \\dots$. Xét tính đúng sai của các mệnh đề sau:',
            items: [
              { text: 'Số $2025$ là một số hạng của cấp số cộng trên.', correct: true },
              { text: 'Số hạng thứ 7 là $u_7 = 25$.', correct: true },
              { text: 'Tổng $20$ số hạng đầu là $S_{20} = 784$.', correct: false },
              { text: 'Công sai của cấp số cộng là $d = 4$.', correct: true }
            ],
            points: 2,
            explanation: 'Ta có $u_1 = 1, d = 4 \\Rightarrow u_n = 4n - 3$. Với $u_n = 2025 \\Rightarrow n = 507$. $S_{20} = \\frac{20(2\\cdot 1 + 19\\cdot 4)}{2} = 780$.'
          },
          {
            id: 'q4',
            type: 'short_answer',
            section: 'PHẦN III. Câu hỏi trả lời ngắn',
            prompt: 'Lương năm đầu là $150$ triệu đồng, mỗi năm tăng $15\\%$. Mức lương vào năm thứ $5$ là bao nhiêu triệu đồng (làm tròn đến hàng đơn vị)?',
            correctAnswer: '262',
            points: 2,
            explanation: 'Lương năm thứ 5: $150 \\times (1.15)^4 \\approx 262.35 \\approx 262$ triệu đồng.'
          },
          {
            id: 'q5',
            type: 'essay',
            section: 'PHẦN IV. Tự luận',
            prompt: 'Tính giới hạn $\\lim_{n\\to+\\infty} \\frac{2n^2 + n + 1}{n^2 + 2n}$ và nêu ngắn gọn mục tiêu học tập của em.',
            options: [],
            correctIndex: -1,
            points: 2,
            explanation: 'Chia cả tử và mẫu cho $n^2$, ta được $\\lim_{n\\to+\\infty} \\frac{2 + \\frac{1}{n} + \\frac{1}{n^2}}{1 + \\frac{2}{n}} = 2$.'
          }
        ]
      }
    ];
    localStorage.setItem(LOCAL_EXAMS_KEY, JSON.stringify(demoExams));
  }

  if (!localStorage.getItem(LOCAL_SUBS_KEY)) {
    const demoSubs = [
      {
        id: 'sub-demo-1',
        examId: 'demo-toan-10',
        examTitle: 'Đề kiểm tra thử: Kiến thức Tổng hợp (Demo)',
        studentName: 'Nguyễn Minh Anh',
        studentCode: 'HS001',
        studentClass: '10A1',
        answers: { q1: 1, q2: 2, q3: 2, q4: 1, q5: 'Em muốn đạt điểm giỏi môn Toán và Tin học.' },
        autoScore: 8,
        manualScore: 2,
        totalScore: 10,
        maxScore: 10,
        status: 'graded',
        durationSeconds: 185,
        submittedAt: new Date(Date.now() - 7200000).toISOString(),
        adminFeedback: 'Làm bài rất tốt, trình bày rõ ràng!',
        questionGrades: { q5: 2 }
      },
      {
        id: 'sub-demo-2',
        examId: 'demo-toan-10',
        examTitle: 'Đề kiểm tra thử: Kiến thức Tổng hợp (Demo)',
        studentName: 'Trần Quốc Bảo',
        studentCode: 'HS002',
        studentClass: '10A1',
        answers: { q1: 0, q2: 2, q3: 2, q4: 1, q5: 'Em sẽ cố gắng ôn tập kỹ hơn phần thứ tự phép tính.' },
        autoScore: 6,
        manualScore: 0,
        totalScore: 6,
        maxScore: 10,
        status: 'needs_review',
        durationSeconds: 240,
        submittedAt: new Date(Date.now() - 3600000).toISOString(),
        adminFeedback: '',
        questionGrades: {}
      }
    ];
    localStorage.setItem(LOCAL_SUBS_KEY, JSON.stringify(demoSubs));
  }
}

// --- Firebase Lazy Init ---
export async function initBackend() {
  if (!isFirebaseConfigured()) {
    ensureLocalSeed();
    return { mode: 'local' };
  }
  if (fb) return { mode: 'cloud' };

  const [modApp, modAuth, modFs] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js'),
    import('https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js')
  ]);

  const app = modApp.initializeApp(FIREBASE_CONFIG);
  const auth = modAuth.getAuth(app);
  const db = modFs.getFirestore(app);
  fb = { app, auth, db, modAuth, modFs };
  return { mode: 'cloud' };
}

export function isCloudMode() {
  return isFirebaseConfigured();
}

// --- Auth ---
export async function getCurrentAdmin() {
  await initBackend();
  if (!fb) {
    return readLocalJson(LOCAL_ADMIN_KEY, null);
  }
  return new Promise((resolve) => {
    const unsub = fb.modAuth.onAuthStateChanged(fb.auth, (user) => {
      unsub();
      resolve(user ? { uid: user.uid, email: user.email } : null);
    });
  });
}

export async function signInAdmin(email, password) {
  await initBackend();
  if (!fb) {
    if (email === 'admin@demo.local' && password === 'admin123') {
      const user = { uid: 'demo-admin', email };
      localStorage.setItem(LOCAL_ADMIN_KEY, JSON.stringify(user));
      return user;
    }
    throw new Error('Sai email hoặc mật khẩu demo (dùng admin@demo.local / admin123).');
  }
  const cred = await fb.modAuth.signInWithEmailAndPassword(fb.auth, email, password);
  return { uid: cred.user.uid, email: cred.user.email };
}

export async function signOutAdmin() {
  await initBackend();
  if (!fb) {
    localStorage.removeItem(LOCAL_ADMIN_KEY);
    return;
  }
  await fb.modAuth.signOut(fb.auth);
}

// --- Exams ---
function getCachedExam(examId) {
  const raw = readSessionJson(EXAM_CACHE_PREFIX + examId, null);
  if (raw && Date.now() - raw.cachedAt < CACHE_TTL_MS) {
    recordUsage({ cacheHits: 1 });
    return raw.data;
  }
  return null;
}

function setCachedExam(exam) {
  if (!exam?.id) return;
  try {
    sessionStorage.setItem(
      EXAM_CACHE_PREFIX + exam.id,
      JSON.stringify({ cachedAt: Date.now(), data: exam })
    );
  } catch {
    // ignore storage quota errors
  }
}

export function clearExamCache(examId) {
  if (examId) sessionStorage.removeItem(EXAM_CACHE_PREFIX + examId);
}

export async function listPublishedExams() {
  const all = await listAllExams();
  return all.filter((exam) =>
    exam.isPublished === true ||
    exam.published === true ||
    (exam.isPublished === undefined && exam.published === undefined)
  );
}

export async function listAllExams() {
  await initBackend();
  if (!fb) {
    return readLocalArray(LOCAL_EXAMS_KEY);
  }
  const { collection, getDocs } = fb.modFs;
  const snap = await getDocs(collection(fb.db, 'exams'));
  recordUsage({ reads: Math.max(1, snap.size) });
  const exams = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  return Promise.all(exams.map(loadExamQuestionChunks));
}

async function loadExamQuestionChunks(exam) {
  if (!fb) return normalizeExamFields(exam);
  if (exam.questions?.length) return normalizeExamFields(exam);
  if (!exam.questionChunkCount && !exam.isChunked && !exam.chunkCount) return normalizeExamFields(exam);
  const { collection, doc, getDocs } = fb.modFs;
  const legacySnapshot = await getDocs(collection(doc(fb.db, 'exams', exam.id), 'questionChunks'));
  const alternateSnapshot = await getDocs(collection(doc(fb.db, 'examQuestions', exam.id), 'chunks'));
  const snapshot = legacySnapshot.size ? legacySnapshot : alternateSnapshot;
  recordUsage({ reads: Math.max(1, legacySnapshot.size + alternateSnapshot.size) });
  const chunks = snapshot.docs
    .map((chunk) => ({
      index: Number(chunk.data().chunkIndex ?? chunk.id),
      questions: chunk.data().questions || []
    }))
    .sort((a, b) => a.index - b.index);
  return normalizeExamFields({ ...exam, questions: chunks.flatMap((chunk) => chunk.questions) });
}

function normalizeExamFields(exam) {
  if (!exam) return exam;
  return {
    ...exam,
    isPublished: exam.isPublished ?? exam.published,
    timeLimitMinutes: exam.timeLimitMinutes ?? exam.durationMinutes,
    shuffleOptions: exam.shuffleOptions ?? exam.shuffleAnswers ?? false,
    shuffleQuestions: exam.shuffleQuestions === true,
    showSolutionAfterSubmit: exam.showSolutionAfterSubmit
      ?? exam.showSolutionAfterSubmit
      ?? true
  };
}

export async function getExamById(examId, { bypassCache = false } = {}) {
  await initBackend();
  if (!bypassCache) {
    const cached = getCachedExam(examId);
    if (cached) return cached;
  }
  if (!fb) {
    const all = readLocalArray(LOCAL_EXAMS_KEY);
    const found = all.find((e) => e.id === examId) || null;
    if (found) setCachedExam(found);
    return found;
  }
  const { collection, doc, getDoc, getDocs } = fb.modFs;
  const snap = await getDoc(doc(fb.db, 'exams', examId));
  recordUsage({ reads: 1 });
  if (!snap.exists()) return null;
  let exam = await loadExamQuestionChunks({ id: snap.id, ...snap.data() });
  const assetsSnap = await getDocs(collection(doc(fb.db, 'examAssets', examId), 'assets'));
  recordUsage({ reads: Math.max(1, assetsSnap.size) });
  if (!assetsSnap.empty) {
    const assets = new Map(assetsSnap.docs.map((assetDoc) => [assetDoc.id, assetDoc.data().imageUrl]));
    exam = {
      ...exam,
      pageAssets: (exam.pageAssets || []).map((page) =>
        page.assetId ? { ...page, imageUrl: assets.get(page.assetId) || '' } : page
      ),
      questions: (exam.questions || []).map((question) => {
        let prompt = String(question.prompt || '');
        for (const [assetId, imageUrl] of assets) {
          prompt = prompt.replaceAll(`asset:${assetId}`, imageUrl);
        }
        return {
          ...question,
          prompt,
          imageUrl: question.assetId ? assets.get(question.assetId) || '' : question.imageUrl
        };
      })
    };
  }
  setCachedExam(exam);
  return exam;
}

async function moveEmbeddedImagesToFirestore(examId, examData) {
  if (!fb) return examData;
  const storeAsset = async (dataUrl, assetId) => {
    if (!dataUrl || !String(dataUrl).startsWith('data:image/')) return dataUrl;
    const size = new Blob([dataUrl]).size;
    if (size > 900 * 1024) throw new Error(`Hình trang/phần đề quá lớn (${Math.ceil(size / 1024)} KB). Hãy tải PDF rõ nét hơn và tách đề nhỏ hơn.`);
    const { doc, setDoc } = fb.modFs;
    await setDoc(doc(fb.db, 'examAssets', examId, 'assets', assetId), { imageUrl: dataUrl });
    recordUsage({ writes: 1 });
    return '';
  };

  const pageAssets = [];
  for (let i = 0; i < (examData.pageAssets || []).length; i++) {
    const page = examData.pageAssets[i];
    const assetId = `page-${page.number || i + 1}`;
    await storeAsset(page.imageUrl, assetId);
    pageAssets.push({
      ...page,
      imageUrl: '',
      assetId
    });
  }

  const questions = [];
  for (let i = 0; i < (examData.questions || []).length; i++) {
    const question = examData.questions[i];
    let prompt = String(question.prompt || '');
    for (const dataUrl of prompt.match(/data:image\/[^)\s"'<>]+/gi) || []) {
      const assetId = `question-${i + 1}-prompt`;
      await storeAsset(dataUrl, assetId);
      prompt = prompt.replace(dataUrl, `asset:${assetId}`);
    }
    let assetId = '';
    if (question.imageUrl && String(question.imageUrl).startsWith('data:image/')) {
      assetId = `question-${i + 1}`;
      await storeAsset(question.imageUrl, assetId);
    }
    questions.push({
      ...question,
      prompt,
      imageUrl: '',
      assetId
    });
  }
  return { ...examData, pageAssets, questions };
}

export async function saveExam(examData) {
  await initBackend();
  const id = examData.id || `exam-${Date.now().toString(36)}`;
  const storageExam = await moveEmbeddedImagesToFirestore(id, examData);
  const payload = {
    title: storageExam.title.trim(),
    description: (storageExam.description || '').trim(),
    timeLimitMinutes: Number(storageExam.timeLimitMinutes) || 0,
    durationMinutes: Number(storageExam.timeLimitMinutes ?? storageExam.durationMinutes) || 0,
    isPublished: Boolean(storageExam.isPublished),
    published: storageExam.isPublished !== false,
    shuffleQuestions: storageExam.shuffleQuestions === true,
    shuffleOptions: Boolean(storageExam.shuffleOptions),
    showSolutionAfterSubmit: storageExam.showSolutionAfterSubmit !== false,
    questions: storageExam.questions || [],
    questionCount: (storageExam.questions || []).length,
    questionChunkCount: 0,
    pageAssets: Array.isArray(storageExam.pageAssets) ? storageExam.pageAssets : [],
    createdAt: storageExam.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  if (fb) {
    const payloadSize = new Blob([JSON.stringify(payload)]).size;
    const { collection, doc, getDocs, setDoc, deleteDoc } = fb.modFs;
    const assetCollection = collection(doc(fb.db, 'examAssets', id), 'assets');
    const existingAssets = await getDocs(assetCollection);
    const referencedAssetIds = new Set([
      ...payload.pageAssets.map((page) => page.assetId).filter(Boolean),
      ...payload.questions.flatMap((question) => [
        question.assetId,
        question.imageAssetId,
        question.assetId ? question.assetId : ''
      ]).filter(Boolean)
    ]);
    await Promise.all(existingAssets.docs
      .filter((snapshot) => !referencedAssetIds.has(snapshot.id))
      .map((snapshot) => deleteDoc(snapshot.ref)));
    if (existingAssets.size) {
      recordUsage({ writes: existingAssets.docs.filter((snapshot) => !referencedAssetIds.has(snapshot.id)).length });
    }
    const chunkCollection = collection(doc(fb.db, 'examQuestions', id), 'chunks');
    const previousChunks = await getDocs(chunkCollection);
    const legacyChunkCollection = collection(doc(fb.db, 'exams', id), 'questionChunks');
    const previousLegacyChunks = await getDocs(legacyChunkCollection);
    recordUsage({ reads: Math.max(1, previousChunks.size) });
    if (payloadSize > 900 * 1024) {
      const chunks = [];
      for (let start = 0; start < payload.questions.length; start += 10) {
        chunks.push(payload.questions.slice(start, start + 10));
      }
      payload.questionCount = payload.questions.length;
      payload.questionChunkCount = chunks.length;
      payload.questions = [];
      for (const [index, questions] of chunks.entries()) {
        if (new Blob([JSON.stringify({ questions })]).size > 900 * 1024) {
          throw new Error(`Nhóm câu hỏi ${index + 1} vẫn vượt giới hạn lưu trữ. Hãy tách đề thành các file nhỏ hơn.`);
        }
      }

      const writes = [];
      previousChunks.docs.forEach((snapshot) => {
        if (Number(snapshot.id) >= chunks.length) writes.push(deleteDoc(snapshot.ref));
      });
      previousLegacyChunks.docs.forEach((snapshot) => {
        if (Number(snapshot.data().chunkIndex ?? snapshot.id) >= chunks.length) {
          writes.push(deleteDoc(snapshot.ref));
        }
      });
      chunks.forEach((questions, index) => {
        writes.push(setDoc(doc(chunkCollection, String(index)), { questions }));
        writes.push(setDoc(doc(legacyChunkCollection, String(index).padStart(4, '0')), {
          chunkIndex: index,
          questions
        }));
      });
      payload.isChunked = true;
      payload.chunkCount = chunks.length;
      await Promise.all(writes);
      recordUsage({ writes: chunks.length });
    } else if (previousChunks.size || previousLegacyChunks.size) {
      await Promise.all(previousChunks.docs.map((snapshot) => deleteDoc(snapshot.ref)));
      await Promise.all(previousLegacyChunks.docs.map((snapshot) => deleteDoc(snapshot.ref)));
      payload.isChunked = false;
      payload.chunkCount = 0;
      recordUsage({ writes: previousChunks.size + previousLegacyChunks.size });
    }
  }

  if (!fb) {
    const all = readLocalArray(LOCAL_EXAMS_KEY);
    const idx = all.findIndex((e) => e.id === id);
    const saved = { id, ...payload };
    if (idx >= 0) all[idx] = saved;
    else all.unshift(saved);
    localStorage.setItem(LOCAL_EXAMS_KEY, JSON.stringify(all));
    clearExamCache(id);
    return saved;
  }

  const { doc, setDoc } = fb.modFs;
  await setDoc(doc(fb.db, 'exams', id), payload, { merge: true });
  recordUsage({ writes: 1 });
  clearExamCache(id);
  return { id, ...payload };
}

export async function deleteExam(examId) {
  await initBackend();
  if (!fb) {
    const all = readLocalArray(LOCAL_EXAMS_KEY);
    localStorage.setItem(LOCAL_EXAMS_KEY, JSON.stringify(all.filter((e) => e.id !== examId)));
    clearExamCache(examId);
    return;
  }
  const { doc, deleteDoc } = fb.modFs;
  await deleteDoc(doc(fb.db, 'exams', examId));
  const { collection, getDocs } = fb.modFs;
  const chunkSnap = await getDocs(collection(doc(fb.db, 'examQuestions', examId), 'chunks'));
  await Promise.all(chunkSnap.docs.map((snapshot) => deleteDoc(snapshot.ref)));
  const legacyChunkSnap = await getDocs(collection(doc(fb.db, 'exams', examId), 'questionChunks'));
  await Promise.all(legacyChunkSnap.docs.map((snapshot) => deleteDoc(snapshot.ref)));
  const assetSnap = await getDocs(collection(doc(fb.db, 'examAssets', examId), 'assets'));
  await Promise.all(assetSnap.docs.map((snapshot) => deleteDoc(snapshot.ref)));
  recordUsage({ writes: 1 });
  clearExamCache(examId);
}

// --- Submissions ---
export async function createSubmission(submission) {
  await initBackend();
  const id = `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const payload = {
    examId: submission.examId,
    examTitle: submission.examTitle,
    studentName: submission.studentName.trim(),
    studentCode: (submission.studentCode || '').trim(),
    studentClass: (submission.studentClass || '').trim(),
    answers: submission.answers || {},
    autoScore: Number(submission.autoScore) || 0,
    manualScore: Number(submission.manualScore) || 0,
    totalScore: Number(submission.totalScore) || 0,
    maxScore: Number(submission.maxScore) || 1,
    status: submission.status, // 'auto_graded' | 'needs_review'
    durationSeconds: Number(submission.durationSeconds) || 0,
    submittedAt: new Date().toISOString(),
    adminFeedback: '',
    questionGrades: {}
  };

  if (!fb) {
    const all = readLocalArray(LOCAL_SUBS_KEY);
    all.unshift({ id, ...payload });
    localStorage.setItem(LOCAL_SUBS_KEY, JSON.stringify(all));
    return { id, ...payload };
  }

  const { doc, setDoc } = fb.modFs;
  await setDoc(doc(fb.db, 'submissions', id), payload);
  recordUsage({ writes: 1 });
  return { id, ...payload };
}

export async function listSubmissions(examId = '') {
  await initBackend();
  if (!fb) {
    const all = readLocalArray(LOCAL_SUBS_KEY);
    return examId ? all.filter((s) => s.examId === examId) : all;
  }
  const { collection, query, where, orderBy, getDocs } = fb.modFs;
  const col = collection(fb.db, 'submissions');
  const q = examId
    ? query(col, where('examId', '==', examId), orderBy('submittedAt', 'desc'))
    : query(col, orderBy('submittedAt', 'desc'));
  const snap = await getDocs(q);
  recordUsage({ reads: Math.max(1, snap.size) });
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function updateSubmissionGrade(subId, { manualScore, totalScore, adminFeedback, questionGrades }) {
  await initBackend();
  const patch = {
    manualScore: Number(manualScore) || 0,
    totalScore: Number(totalScore) || 0,
    adminFeedback: (adminFeedback || '').trim(),
    questionGrades: questionGrades || {},
    status: 'graded'
  };

  if (!fb) {
    const all = readLocalArray(LOCAL_SUBS_KEY);
    const idx = all.findIndex((s) => s.id === subId);
    if (idx >= 0) {
      all[idx] = { ...all[idx], ...patch };
      localStorage.setItem(LOCAL_SUBS_KEY, JSON.stringify(all));
      return all[idx];
    }
    return null;
  }

  const { doc, updateDoc } = fb.modFs;
  await updateDoc(doc(fb.db, 'submissions', subId), patch);
  recordUsage({ writes: 1 });
  return { id: subId, ...patch };
}

export async function deleteSubmission(subId) {
  await initBackend();
  if (!fb) {
    const all = readLocalArray(LOCAL_SUBS_KEY);
    localStorage.setItem(LOCAL_SUBS_KEY, JSON.stringify(all.filter((s) => s.id !== subId)));
    return;
  }
  const { doc, deleteDoc } = fb.modFs;
  await deleteDoc(doc(fb.db, 'submissions', subId));
  recordUsage({ writes: 1 });
}
