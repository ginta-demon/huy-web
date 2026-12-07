import { listPublishedExams, getExamById, saveSubmission } from './store.js';
import { sanitizeImageUrl } from './parser.js';
import {
  escapeHtml,
  formatRichQuestionHtml,
  renderMath,
  formatDuration,
  showToast
} from './ui-helpers.js';

let studentSession = {
  view: 'list', // 'list' | 'taking' | 'result'
  activeExam: null,
  studentName: '',
  studentClass: '',
  answers: {},
  remainingSeconds: 0,
  elapsedSeconds: 0,
  timerId: null,
  resultSummary: null
};

const STUDENT_DRAFT_PREFIX = 'huyquiz_answer_draft_v1_';
const STUDENT_RESULT_PREFIX = 'huyquiz_result_v1_';

function saveStudentResult(examId, payload) {
  if (!examId) return;
  try {
    localStorage.setItem(`${STUDENT_RESULT_PREFIX}${examId}`, JSON.stringify({
      ...payload,
      savedAt: Date.now()
    }));
  } catch {
    // Không chặn nộp bài nếu localStorage đầy hoặc bị chặn.
  }
}

function loadStudentResult(examId) {
  if (!examId) return null;
  try {
    return JSON.parse(localStorage.getItem(`${STUDENT_RESULT_PREFIX}${examId}`) || 'null');
  } catch {
    return null;
  }
}

function saveStudentDraft(examId) {
  if (!examId) return;
  try {
    localStorage.setItem(`${STUDENT_DRAFT_PREFIX}${examId}`, JSON.stringify({
      answers: studentSession.answers,
      remainingSeconds: studentSession.remainingSeconds,
      elapsedSeconds: studentSession.elapsedSeconds,
      studentName: studentSession.studentName,
      studentClass: studentSession.studentClass,
      updatedAt: Date.now()
    }));
  } catch {
    // LocalStorage là tối ưu; không chặn làm bài nếu bị đầy.
  }
}

function loadStudentDraft(examId) {
  try {
    return JSON.parse(localStorage.getItem(`${STUDENT_DRAFT_PREFIX}${examId}`) || 'null');
  } catch {
    return null;
  }
}

function clearStudentDraft(examId) {
  if (examId) localStorage.removeItem(`${STUDENT_DRAFT_PREFIX}${examId}`);
}

function countAnsweredQuestions(questions, answers) {
  let answered = 0;
  (questions || []).forEach((question) => {
    const value = answers?.[question.id];
    if (question.type === 'true_false') {
      if (value && typeof value === 'object') {
        const itemCount = Array.isArray(question.subItems) ? question.subItems.length : 0;
        if (itemCount > 0 && Object.keys(value).length >= itemCount) answered++;
      }
      return;
    }
    if (value !== undefined && value !== null && String(value).trim() !== '') answered++;
  });
  return answered;
}

function updateExamProgressUi(container) {
  const exam = studentSession.activeExam;
  const questions = exam?.questions || [];
  if (!exam) return;
  const answered = countAnsweredQuestions(questions, studentSession.answers);
  const remaining = Math.max(0, questions.length - answered);
  const progressText = container.querySelector('#exam-progress-text');
  const progressBar = container.querySelector('#exam-progress-bar');
  const remainingText = container.querySelector('#exam-progress-remaining');
  if (progressText) progressText.textContent = `Đã làm: ${answered}/${questions.length} câu`;
  if (remainingText) remainingText.textContent = remaining ? `Còn ${remaining} câu` : 'Đã làm đủ';
  if (progressBar) progressBar.style.width = `${questions.length ? (answered / questions.length) * 100 : 0}%`;

  container.querySelectorAll('[data-progress-question]').forEach((dot) => {
    const index = Number(dot.dataset.progressQuestion);
    const question = questions[index];
    if (!question) return;
    const value = studentSession.answers?.[question.id];
    let isAnswered = false;
    if (question.type === 'true_false') {
      if (value && typeof value === 'object') {
        const itemCount = Array.isArray(question.subItems) ? question.subItems.length : 0;
        isAnswered = itemCount > 0 && Object.keys(value).length >= itemCount;
      }
    } else {
      isAnswered = value !== undefined && value !== null && String(value).trim() !== '';
    }
    dot.classList.toggle('is-answered', isAnswered);
  });

  container.querySelectorAll('[data-tracker-selected]').forEach((selectedEl) => {
    const questionIndex = Number(selectedEl.dataset.trackerSelected);
    const question = questions[questionIndex];
    if (!question) return;
    const value = studentSession.answers?.[question.id];
    let selectedText = 'Chưa làm';
    if (question.type === 'multiple_choice' && value) selectedText = `Đã chọn ${String(value).toUpperCase()}`;
    else if (question.type === 'true_false' && value && typeof value === 'object') {
      selectedText = Object.keys(value).length
        ? Object.entries(value).map(([key, answer]) => `${key.toUpper}:${answer ? 'Đúng' : 'Sai'}`).join(' · ')
        : 'Chưa làm';
    } else if (value !== undefined && value !== null && String(value).trim()) selectedText = `Đã nhập: ${String(value).trim()}`;
    selectedEl.textContent = selectedText;
  });

  container.querySelectorAll('[data-tracker-option]').forEach((optionEl) => {
    const questionIndex = Number(optionEl.dataset.trackerOption);
    const question = questions[questionIndex];
    if (!question) return;
    const selected = studentSession.answers?.[question.id];
    optionEl.classList.toggle('is-selected', String(selected || '').toUpperCase() === optionEl.dataset.answer);
  });
}

/**
 * Hàm chấm điểm chuẩn hóa cho từng câu hỏi (dùng chung cho cả Student & Admin)
 */
export function gradeQuestion(question, userAnswer) {
  const maxPts = Number(question.points) || 1;
  const qType = question.type || 'multiple_choice';

  if (qType === 'multiple_choice') {
    const cleanUser = String(userAnswer || '').trim().toUpperCase();
    const cleanCorrect = String(question.correctAnswer || 'A').trim().toUpperCase();
    const isCorrect = Boolean(cleanUser && cleanUser === cleanCorrect);
    return {
      isCorrect,
      earnedPoints: isCorrect ? maxPts : 0,
      maxPoints: maxPts
    };
  }

  if (qType === 'true_false') {
    const items = Array.isArray(question.subItems) ? question.subItems : [];
    if (!items.length || typeof userAnswer !== 'object' || !userAnswer) {
      return { isCorrect: false, earnedPoints: 0, maxPoints: maxPts, matchedCount: 0 };
    }
    let matched = 0;
    items.forEach((it) => {
      const uVal = userAnswer[it.key];
      if (uVal !== undefined && Boolean(uVal) === Boolean(it.correct)) {
        matched++;
      }
    });

    // Thang điểm chuẩn Bộ GD&ĐT cho câu 4 ý Đúng/Sai: 1 ý = 10%, 2 ý = 25%, 3 ý = 50%, 4 ý = 100%
    const ratioMap = { 0: 0, 1: 0.1, 2: 0.25, 3: 0.5, 4: 1.0 };
    const ratio = items.length === 4 ? (ratioMap[matched] ?? 0) : matched / items.length;
    const earned = Math.round(maxPts * ratio * 100) / 100;
    return {
      isCorrect: matched === items.length,
      earnedPoints: earned,
      maxPoints: maxPts,
      matchedCount: matched
    };
  }

  if (qType === 'short_answer') {
    const parseNumEquiv = (str) => {
      let s = String(str || '')
        .trim()
        .replace(/\$/g, '')
        .replace(/\\dfrac\{(-?\d+(?:[.,]\d+)?)\}\{(-?\d+(?:[.,]\d+)?)\}/g, '$1/$2')
        .replace(/\\frac\{(-?\d+(?:[.,]\d+)?)\}\{(-?\d+(?:[.,]\d+)?)\}/g, '$1/$2')
        .replace(/\s+/g, '')
        .replace(',', '.');
      if (!s) return null;
      if (/^-?\d+\/-?\d+$/.test(s)) {
        const [n, d] = s.split('/').map(Number);
        return d !== 0 ? n / d : null;
      }
      const num = Number(s);
      return Number.isFinite(num) ? num : null;
    };

    const userRaw = String(userAnswer || '').trim();
    if (!userRaw) return { isCorrect: false, earnedPoints: 0, maxPoints: maxPts };

    const acceptedVariants = String(question.correctAnswer || '')
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);

    const userNum = parseNumEquiv(userRaw);
    const isRight = acceptedVariants.some((ans) => {
      if (ans.replace(/\s+/g, '').replace('.', ',').toLowerCase() === userRaw.replace(/\s+/g, '').replace('.', ',').toLowerCase()) {
        return true;
      }
      const ansNum = parseNumEquiv(ans);
      return userNum !== null && ansNum !== null && Math.abs(userNum - ansNum) <= 0.011;
    });

    return {
      isCorrect: isRight,
      earnedPoints: isRight ? maxPts : 0,
      maxPoints: maxPts
    };
  }

  // Tự luận (chờ giáo viên chấm thủ công, mặc định 0 điểm tự động)
  return {
    isCorrect: null,
    earnedPoints: 0,
    maxPoints: maxPts
  };
}

export async function renderStudentPortal(container) {
  stopActiveTimer();
  const hash = window.location.hash || '';
  const takingMatch = hash.match(/^#student-exam=(.+)$/);
  const resultMatch = hash.match(/^#exam-result=(.+)$/);

  if (resultMatch) {
    const examId = decodeURIComponent(resultMatch[1]);
    const savedResult = loadStudentResult(examId);
    if (savedResult) {
      const fullExam = await getExamById(examId);
      if (fullExam) {
        studentSession = {
          view: 'result',
          activeExam: { ...fullExam, showSolutionAfterSubmit: savedResult.showSolutionAfterSubmit !== undefined
            ? savedResult.showSolutionAfterSubmit
            : fullExam.showSolutionAfterSubmit },
          studentName: savedResult.studentName || '',
          studentClass: savedResult.studentClass || '',
          answers: savedResult.answers || {},
          remainingSeconds: savedResult.remainingSeconds || 0,
          elapsedSeconds: savedResult.durationSeconds || 0,
          timerId: null,
          resultSummary: savedResult.resultSummary
        };
        renderExamResultScreen(container);
        return;
      }
    }
  }

  if (takingMatch) {
    const examId = decodeURIComponent(takingMatch[1]);
    const fullExam = await getExamById(examId);
    const draft = loadStudentDraft(examId);
    if (fullExam && draft) {
      const questions = fullExam.shuffleQuestions
        ? [...(fullExam.questions || [])].sort(() => Math.random() - 0.5)
        : [...(fullExam.questions || [])];
      studentSession = {
        view: 'taking',
        activeExam: { ...fullExam, questions },
        studentName: draft.studentName || '',
        studentClass: draft.studentClass || '',
        answers: draft.answers && typeof draft.answers === 'object' ? draft.answers : {},
        remainingSeconds: draft.remainingSeconds !== undefined
          ? draft.remainingSeconds
          : (Number(fullExam.durationMinutes) || 60) * 60,
        elapsedSeconds: draft.elapsedSeconds || 0,
        timerId: null,
        resultSummary: null
      };
      renderExamTakingScreen(container);
      return;
    }
  }

  if (studentSession.view === 'taking' && studentSession.activeExam) {
    renderExamTakingScreen(container);
    return;
  }
  if (studentSession.view === 'result' && studentSession.activeExam && studentSession.resultSummary) {
    renderExamResultScreen(container);
    return;
  }
  await renderExamListScreen(container);
}

function stopActiveTimer() {
  if (studentSession.timerId) {
    clearInterval(studentSession.timerId);
    studentSession.timerId = null;
  }
}

async function renderExamListScreen(container) {
  container.innerHTML = '<div class="card"><p class="muted">Đang tải danh sách đề thi...</p></div>';
  const exams = await listPublishedExams();

  if (!exams.length) {
    container.innerHTML = `
      <div class="card" style="text-align:center; padding:3rem 1.5rem;">
        <h2>Hiện chưa có đề thi nào đang mở</h2>
        <p class="muted">Giáo viên có thể vào mục <strong>Quản trị đề thi</strong> để tạo hoặc import đề mới từ DOCX, PDF, JSON, CSV.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = `
    <div class="stack">
      <div class="card" style="background:linear-gradient(135deg, #1e40af, #2563eb); color:#ffffff; border:none;">
        <h1 style="margin:0; font-size:1.5rem; color:#ffffff;">Danh Sách Đề Luyện Thi Đang Mở</h1>
        <p style="margin:0.4rem 0 0; opacity:0.9; font-size:0.95rem;">
          Chọn một đề thi bên dưới, nhập họ tên và bắt đầu tính giờ làm bài trực tuyến.
        </p>
      </div>

      <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(310px, 1fr)); gap:1rem;">
        ${exams
          .map(
            (ex) => `
            <div class="card stack" style="justify-content:space-between;">
              <div>
                <h3 style="margin:0; font-size:1.15rem; color:#0f172a;">${escapeHtml(ex.title || 'Đề thi')}</h3>
                <p class="muted" style="margin:0.4rem 0 0; font-size:0.9rem; line-height:1.5;">
                  ${escapeHtml(ex.description || 'Đề thi hỗ trợ công thức Toán học và hình vẽ trực quan.')}
                </p>
              </div>
              <div>
                <div class="row" style="gap:0.75rem; font-size:0.85rem; color:#475569; margin:0.75rem 0;">
                  <span>📋 <strong>${(ex.questions || []).length}</strong> câu hỏi</span>
                  <span>⏱️ <strong>${ex.durationMinutes || 60}</strong> phút</span>
                </div>
                ${loadStudentResult(ex.id)
                  ? `<button type="button" class="btn btn-outline" style="width:100%; margin-bottom:0.5rem;" data-view-result="${escapeHtml(ex.id)}">📊 Xem lại kết quả đã lưu</button>
                     <button type="button" class="btn btn-primary" style="width:100%;" data-start-exam="${escapeHtml(ex.id)}">Làm lại đề thi →</button>`
                  : `<button type="button" class="btn btn-primary" style="width:100%;" data-start-exam="${escapeHtml(ex.id)}">Bắt đầu làm bài →</button>`
                }
              </div>
            </div>
          `
          )
          .join('')}
      </div>
    </div>

    <dialog id="start-exam-dialog" class="modal" style="max-width:440px; width:92%; border-radius:12px; border:1px solid #cbd5e1; padding:1.5rem;">
      <form id="start-exam-form" class="stack">
        <h3 style="margin:0;" id="dialog-exam-title">Thông tin thí sinh</h3>
        <div class="field">
          <label for="stu-name-input">Họ và tên học sinh *</label>
          <input type="text" id="stu-name-input" required placeholder="VD: Nguyễn Văn An" value="${escapeHtml(studentSession.studentName)}">
        </div>
        <div class="field">
          <label for="stu-class-input">Lớp / Trường (Tùy chọn)</label>
          <input type="text" id="stu-class-input" placeholder="VD: 12A1" value="${escapeHtml(studentSession.studentClass)}">
        </div>
        <div class="row" style="justify-content:flex-end; gap:0.5rem; margin-top:0.5rem;">
          <button type="button" class="btn btn-outline" id="btn-cancel-start">Hủy</button>
          <button type="submit" class="btn btn-primary">Vào phòng thi</button>
        </div>
      </form>
    </dialog>
  `;

  let pendingExamId = null;
  const startDialog = container.querySelector('#start-exam-dialog');

  container.querySelectorAll('[data-view-result]').forEach((btn) => {
    btn.addEventListener('click', () => {
      window.location.hash = `exam-result=${encodeURIComponent(btn.dataset.viewResult)}`;
      renderStudentPortal(container);
    });
  });

  container.querySelectorAll('[data-start-exam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      pendingExamId = btn.dataset.startExam;
      const found = exams.find((x) => x.id === pendingExamId);
      container.querySelector('#dialog-exam-title').textContent = found?.title || 'Vào phòng thi';
      startDialog.showModal();
    });
  });

  container.querySelector('#btn-cancel-start').addEventListener('click', () => startDialog.close());

  container.querySelector('#start-exam-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const sName = container.querySelector('#stu-name-input').value.trim();
    const sClass = container.querySelector('#stu-class-input').value.trim();
    if (!sName || !pendingExamId) return;

    startDialog.close();
    const fullExam = await getExamById(pendingExamId);
    if (!fullExam || !(fullExam.questions || []).length) {
      showToast('Không tải được câu hỏi của đề thi này.', 'error');
      return;
    }

    const questionsList = fullExam.shuffleQuestions
      ? [...fullExam.questions].sort(() => Math.random() - 0.5)
      : [...fullExam.questions];
    const draft = loadStudentDraft(pendingExamId);
    const restoredAnswers = draft?.answers && typeof draft.answers === 'object'
      ? draft.answers
      : {};
    const remainingSeconds =
      draft && draft.remainingSeconds !== undefined
        ? draft.remainingSeconds
        : (Number(fullExam.durationMinutes) || 60) * 60;
    const elapsedSeconds = draft?.elapsedSeconds || 0;

    studentSession = {
      view: 'taking',
      activeExam: { ...fullExam, questions: questionsList },
      studentName: sName,
      studentClass: sClass,
      answers: restoredAnswers,
      remainingSeconds,
      elapsedSeconds,
      timerId: null,
      resultSummary: null
    };

    window.location.hash = `student-exam=${encodeURIComponent(pendingExamId)}`;
    renderExamTakingScreen(container);
  });
}

function renderExamTrackerOptions(questions) {
  return questions.map((question, index) => {
    if (question.type !== 'multiple_choice' || !Array.isArray(question.options)) {
      return `
        <div class="exam-tracker-question" data-tracker-question="${index}">
          <button type="button" class="exam-tracker-jump" data-jump-question="${index}">
            Câu ${index + 1}
          </button>
          <span class="exam-tracker-selected" data-tracker-selected="${index}">Chưa làm</span>
        </div>
      `;
    }

    const options = ['A', 'B', 'C', 'D'].map((letter, optionIndex) => {
      const text = String(question.options?.[optionIndex] || '').trim();
      const isLong = text.replace(/\$[^$]+\$/g, '').length > 20;
      return `
        <button type="button"
          class="exam-tracker-option${isLong ? ' is-long' : ''}"
          data-tracker-option="${index}"
          data-answer="${letter}"
          title="${escapeHtml(text)}">
          <strong>${letter}</strong>
          <span>${formatRichQuestionHtml(text)}</span>
        </button>
      `;
    }).join('');

    return `
      <div class="exam-tracker-question" data-tracker-question="${index}">
        <button type="button" class="exam-tracker-jump" data-jump-question="${index}">
          Câu ${index + 1}
        </button>
        <span class="exam-tracker-selected" data-tracker-selected="${index}">Chưa làm</span>
        <div class="exam-tracker-options">${options}</div>
      </div>
    `;
  }).join('');
}

function renderExamTakingScreen(container) {
  const exam = studentSession.activeExam;
  const questions = exam.questions || [];

  container.innerHTML = `
    <div class="stack">
      <div class="card row-between" style="position:sticky; top:64px; z-index:30; background:#ffffff; border:2px solid #bfdbfe; flex-wrap:wrap; gap:0.75rem;">
        <div>
          <h2 style="margin:0; font-size:1.15rem;">${escapeHtml(exam.title)}</h2>
          <div class="muted" style="font-size:0.85rem;">
            Thí sinh: <strong>${escapeHtml(studentSession.studentName)}</strong>
            ${studentSession.studentClass ? `(${escapeHtml(studentSession.studentClass)})` : ''}
          </div>
        </div>
        <div class="row" style="gap:0.75rem; align-items:center;">
          <div style="padding:0.4rem 0.85rem; border-radius:8px; background:#eff6ff; border:1px solid #93c5fd; font-weight:800; font-size:1.1rem; color:#1d4ed8; font-variant-numeric:tabular-nums;" id="student-timer">
            ⏱️ ${formatDuration(studentSession.remainingSeconds)}
          </div>
          <button type="button" class="btn btn-primary" id="btn-submit-exam">Nộp bài</button>
        </div>
      </div>

      <div class="exam-taking-layout">
        <div class="stack" id="student-questions-list">
          ${questions.map((q, idx) => renderSingleStudentQuestionHtml(q, idx)).join('')}
        </div>
        <aside class="exam-progress-sidebar">
          <div class="card exam-progress-card" id="exam-progress-card">
            <strong id="exam-progress-text">Đã làm: 0/${questions.length} câu</strong>
            <div class="muted" id="exam-progress-remaining" style="font-size:0.82rem;">Còn ${questions.length} câu</div>
            <div class="exam-progress-track" aria-hidden="true" style="margin-top:0.55rem;">
              <div id="exam-progress-bar" class="exam-progress-bar"></div>
            </div>
            <div class="exam-question-nav" aria-label="Bảng điều hướng câu hỏi">
              ${questions.map((_, index) => `
                <button type="button" class="exam-progress-dot" data-progress-question="${index}" data-jump-question="${index}">
                  ${index + 1}
                </button>
              `).join('')}
            </div>
            <div class="exam-tracker-list" aria-label="Danh sách đáp án">
              ${renderExamTrackerOptions(questions)}
            </div>
          </div>
        </aside>
      </div>

      <div class="card row-between" style="flex-wrap:wrap; gap:0.75rem;">
        <button type="button" class="btn btn-outline" id="btn-exit-exam">Thoát phòng thi</button>
        <button type="button" class="btn btn-primary" id="btn-submit-exam-bottom">✅ Hoàn thành & Nộp bài</button>
      </div>
    </div>
  `;

  const qListEl = container.querySelector('#student-questions-list');
  renderMath(qListEl);
  updateExamProgressUi(container);

  container.querySelectorAll('[data-jump-question]').forEach((button) => {
    button.addEventListener('click', () => {
      const index = Number(button.dataset.jumpQuestion);
      const card = qListEl.querySelectorAll('.card')[index];
      card?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  container.querySelectorAll('[data-tracker-option]').forEach((optionEl) => {
    optionEl.addEventListener('click', () => {
      const questionIndex = Number(optionEl.dataset.trackerOption);
      const question = questions[questionIndex];
      if (!question) return;
      const radio = [...qListEl.querySelectorAll('.stu-mc-radio')]
        .find((item) => item.dataset.qid === question.id && item.value === optionEl.dataset.answer);
      if (radio) {
        radio.checked = true;
        radio.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
  });

  // Lắng nghe câu trả lời của học sinh
  qListEl.querySelectorAll('.stu-mc-radio').forEach((radio) => {
    radio.addEventListener('change', () => {
      if (radio.checked) {
        studentSession.answers[radio.dataset.qid] = radio.value;
        saveStudentDraft(exam.id);
        updateExamProgressUi(container);
      }
    });
  });

  qListEl.querySelectorAll('.stu-tf-radio').forEach((radio) => {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      const qid = radio.dataset.qid;
      const subKey = radio.dataset.subkey;
      if (!studentSession.answers[qid] || typeof studentSession.answers[qid] !== 'object') {
        studentSession.answers[qid] = {};
      }
      studentSession.answers[qid][subKey] = radio.value === 'true';
      saveStudentDraft(exam.id);
      updateExamProgressUi(container);
    });
  });

  qListEl.querySelectorAll('.stu-short-input, .stu-essay-input').forEach((inp) => {
    inp.addEventListener('input', () => {
      studentSession.answers[inp.dataset.qid] = inp.value;
      saveStudentDraft(exam.id);
      updateExamProgressUi(container);
    });
  });

  // Đồng hồ đếm ngược
  const timerEl = container.querySelector('#student-timer');
  stopActiveTimer();
  studentSession.timerId = setInterval(() => {
    studentSession.remainingSeconds--;
    studentSession.elapsedSeconds++;
    if (studentSession.elapsedSeconds % 5 === 0) {
      saveStudentDraft(exam.id);
    }
    if (timerEl) {
      timerEl.textContent = `⏱️ ${formatDuration(studentSession.remainingSeconds)}`;
      if (studentSession.remainingSeconds <= 300) {
        timerEl.style.color = '#dc2626';
        timerEl.style.background = '#fef2f2';
      }
    }
    if (studentSession.remainingSeconds <= 0) {
      stopActiveTimer();
      showToast('Đã hết thời gian làm bài! Hệ thống tự động nộp bài.', 'info');
      finalizeExamSubmission(container);
    }
  }, 1000);

  const handleConfirmSubmit = () => {
    const answeredCount = countAnsweredQuestions(questions, studentSession.answers);
    updateExamProgressUi(container);

    const msg =
      answeredCount < questions.length
        ? `Bạn mới làm ${answeredCount}/${questions.length} câu. Còn ${questions.length - answeredCount} câu chưa hoàn thành. Bạn có chắc chắn muốn nộp bài ngay không?`
        : 'Bạn đã trả lời tất cả câu hỏi. Xác nhận nộp bài ngay?';

    if (confirm(msg)) finalizeExamSubmission(container);
  };

  container.querySelector('#btn-submit-exam').addEventListener('click', handleConfirmSubmit);
  container.querySelector('#btn-submit-exam-bottom').addEventListener('click', handleConfirmSubmit);
  container.querySelector('#btn-exit-exam').addEventListener('click', () => {
    if (!confirm('Thoát bây giờ sẽ hủy kết quả đang làm. Bạn có chắc không?')) return;
    stopActiveTimer();
    saveStudentDraft(exam.id);
    studentSession.view = 'list';
    studentSession.activeExam = null;
    window.location.hash = 'student';
    renderStudentPortal(container);
  });
}

function renderSingleStudentQuestionHtml(q, idx) {
  const qType = q.type || 'multiple_choice';
  const safeImg = sanitizeImageUrl(q.imageUrl || '');

  let inputAreaHtml = '';
  if (qType === 'multiple_choice') {
    inputAreaHtml = `
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(240px, 1fr)); gap:0.65rem; margin-top:0.75rem;">
        ${['A', 'B', 'C', 'D']
          .map((letter, optIdx) => {
            const optText = q.options?.[optIdx] ?? '';
            return `
              <label style="display:flex; align-items:flex-start; gap:0.55rem; padding:0.75rem; border:1px solid #cbd5e1; border-radius:8px; cursor:pointer; background:#ffffff;">
                <input type="radio" class="stu-mc-radio" name="stu_q_${escapeHtml(q.id)}" data-qid="${escapeHtml(q.id)}" value="${letter}" style="margin-top:0.25rem;">
                <div><strong>${letter}.</strong> ${formatRichQuestionHtml(optText)}</div>
              </label>
            `;
          })
          .join('')}
      </div>
    `;
  } else if (qType === 'true_false') {
    const items = Array.isArray(q.subItems) ? q.subItems : [];
    inputAreaHtml = `
      <div style="overflow-x:auto; margin-top:0.75rem;">
        <table class="math-table">
          <thead>
            <tr>
              <th style="text-align:left;">Mệnh đề</th>
              <th style="width:80px;">Đúng</th>
              <th style="width:80px;">Sai</th>
            </tr>
          </thead>
          <tbody>
            ${items
              .map(
                (it) => `
                <tr>
                  <td style="text-align:left;"><strong>${escapeHtml(it.key)})</strong> ${formatRichQuestionHtml(it.text)}</td>
                  <td><input type="radio" class="stu-tf-radio" name="stu_tf_${escapeHtml(q.id)}_${escapeHtml(it.key)}" data-qid="${escapeHtml(q.id)}" data-subkey="${escapeHtml(it.key)}" value="true"></td>
                  <td><input type="radio" class="stu-tf-radio" name="stu_tf_${escapeHtml(q.id)}_${escapeHtml(it.key)}" data-qid="${escapeHtml(q.id)}" data-subkey="${escapeHtml(it.key)}" value="false"></td>
                </tr>
              `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  } else if (qType === 'short_answer') {
    inputAreaHtml = `
      <div class="field" style="margin-top:0.75rem; max-width:320px;">
        <label style="font-size:0.85rem; font-weight:600;">Nhập đáp số của bạn:</label>
        <input type="text" class="stu-short-input" data-qid="${escapeHtml(q.id)}" placeholder="VD: -12 hoặc 5,42">
      </div>
    `;
  } else {
    inputAreaHtml = `
      <div class="field" style="margin-top:0.75rem;">
        <label style="font-size:0.85rem; font-weight:600;">Bài giải tự luận:</label>
        <textarea class="stu-essay-input" data-qid="${escapeHtml(q.id)}" rows="4" placeholder="Trình bày lời giải của bạn tại đây..."></textarea>
      </div>
    `;
  }

  return `
    <div class="card stack">
      <div class="row-between">
        <strong style="color:#1e40af;">Câu ${idx + 1} (${Number(q.points) || 1} điểm)</strong>
      </div>
      <div class="question-rich-content" style="line-height:1.65; font-size:1rem;">
        ${formatRichQuestionHtml(q.text || q.questionText || '')}
      </div>
      ${
        safeImg
          ? `<div class="question-figure">
              <img src="${safeImg}" alt="Hình minh họa câu ${idx + 1}" loading="lazy">
            </div>`
          : ''
      }
      ${inputAreaHtml}
    </div>
  `;
}

async function finalizeExamSubmission(container) {
  stopActiveTimer();
  const exam = studentSession.activeExam;
  const questions = exam.questions || [];
  clearStudentDraft(exam.id);

  let totalScore = 0;
  let maxScore = 0;
  const perQuestionResults = questions.map((q) => {
    const uAns = studentSession.answers[q.id];
    const res = gradeQuestion(q, uAns);
    totalScore += res.earnedPoints;
    maxScore += res.maxPoints;
    return { question: q, userAnswer: uAns, ...res };
  });

  totalScore = Math.round(totalScore * 100) / 100;
  maxScore = Math.round(maxScore * 100) / 100;

  try {
    await saveSubmission({
      examId: exam.id,
      examTitle: exam.title,
      studentName: studentSession.studentName,
      studentClass: studentSession.studentClass,
      answers: studentSession.answers,
      totalScore,
      score: totalScore,
      maxScore,
      durationSeconds: studentSession.elapsedSeconds
    });
    showToast('Đã nộp bài và lưu kết quả thành công!', 'success');
  } catch (err) {
    console.error(err);
    showToast('Đã chấm điểm cục bộ (lưu Cloud gặp gián đoạn).', 'info');
  }

  studentSession.resultSummary = {
    totalScore,
    maxScore,
    durationSeconds: studentSession.elapsedSeconds,
    perQuestionResults
  };
  saveStudentResult(exam.id, {
    studentName: studentSession.studentName,
    studentClass: studentSession.studentClass,
    answers: studentSession.answers,
    remainingSeconds: studentSession.remainingSeconds,
    durationSeconds: studentSession.elapsedSeconds,
    showSolutionAfterSubmit: exam.showSolutionAfterSubmit !== false,
    resultSummary: studentSession.resultSummary
  });
  studentSession.view = 'result';
  window.location.hash = `exam-result=${encodeURIComponent(exam.id)}`;
  renderExamResultScreen(container);
}

function formatUserAnswerHtml(question, userAnswer) {
  if (question.type === 'multiple_choice') {
    const letter = String(userAnswer || '').trim().toUpperCase();
    const indexMap = { A: 0, B: 1, C: 2, D: 3 };
    const index = indexMap[letter];
    const optionText = index !== undefined ? question.options?.[index] : '';
    return optionText
      ? `<strong>${escapeHtml(letter)}.</strong> ${formatRichQuestionHtml(optionText)}`
      : escapeHtml(letter || '(Bỏ trống)');
  }
  if (question.type === 'true_false' && userAnswer && typeof userAnswer === 'object') {
    return (question.subItems || [])
      .map((item) =>
        `${escapeHtml(item.key)}) ${
          userAnswer[item.key] === true
            ? 'Đúng'
            : userAnswer[item.key] === false
            ? 'Sai'
            : '—'
        }`
      )
      .join(' · ');
  }
  return formatRichQuestionHtml(String(userAnswer || '(Bỏ trống)'));
}

function formatCorrectAnswerHtml(question) {
  if (question.type === 'multiple_choice') {
    const letter = String(question.correctAnswer || 'A').trim().toUpperCase();
    const indexMap = { A: 0, B: 1, C: 2, D: 3 };
    const optionText = question.options?.[indexMap[letter]] || '';
    return optionText
      ? `<strong>${escapeHtml(letter)}.</strong> ${formatRichQuestionHtml(optionText)}`
      : escapeHtml(letter);
  }
  if (question.type === 'true_false') {
    return (question.subItems || [])
      .map((item) => `${escapeHtml(item.key)}) ${item.correct ? 'Đúng' : 'Sai'}`)
      .join(' · ');
  }
  return formatRichQuestionHtml(String(question.correctAnswer || ''));
}

function renderExamResultScreen(container) {
  const exam = studentSession.activeExam;
  const summary = studentSession.resultSummary;
  const showSolutions = exam.showSolutionAfterSubmit !== false;

  container.innerHTML = `
    <div class="stack">
      <div class="card stack" style="border:2px solid #16a34a; background:#f0fdf4;">
        <div class="row-between" style="flex-wrap:wrap; gap:1rem;">
          <div>
            <span style="background:#16a34a; color:#fff; padding:0.2rem 0.6rem; border-radius:999px; font-size:0.78rem; font-weight:700;">ĐÃ HOÀN THÀNH BÀI THI</span>
            <h2 style="margin:0.4rem 0 0;">Kết quả: ${escapeHtml(studentSession.studentName)}</h2>
            <p class="muted" style="margin:0.25rem 0 0;">
              Đề thi: <strong>${escapeHtml(exam.title)}</strong> · Thời gian làm: <strong>${formatDuration(summary.durationSeconds)}</strong>
            </p>
          </div>
          <div style="text-align:right;">
            <div style="font-size:0.85rem; color:#15803d; font-weight:700;">TỔNG ĐIỂM ĐẠT ĐƯỢC</div>
            <div style="font-size:2rem; font-weight:800; color:#15803d;">
              ${summary.totalScore.toFixed(2)} <span style="font-size:1.1rem; font-weight:500;">/ ${summary.maxScore.toFixed(2)} đ</span>
            </div>
          </div>
        </div>
        <div>
          <button type="button" class="btn btn-primary" id="btn-back-exam-list">← Quay về danh sách đề thi</button>
        </div>
      </div>

      ${
        showSolutions
          ? `<div class="stack" id="result-review-list">
              ${summary.perQuestionResults
                .map((item, idx) => {
                  const q = item.question;
                  const safeImg = sanitizeImageUrl(q.imageUrl || '');
                  const safeExpImg = sanitizeImageUrl(q.explanationImageUrl || '');
                  const badgeColor =
                    item.isCorrect === true
                      ? '#16a34a'
                      : item.isCorrect === null
                      ? '#ca8a04'
                      : '#dc2626';
                  const badgeText =
                    item.isCorrect === true
                      ? `✓ Đúng (+${item.earnedPoints}đ)`
                      : item.isCorrect === null
                      ? 'Chờ chấm tự luận'
                      : `✗ Chưa đúng (+${item.earnedPoints}/${item.maxPoints}đ)`;

                  return `
                    <div class="card stack" style="border-left:4px solid ${badgeColor};">
                      <div class="row-between" style="flex-wrap:wrap; gap:0.5rem;">
                        <strong>Câu ${idx + 1}</strong>
                        <span style="font-weight:700; color:${badgeColor}; font-size:0.9rem;">${badgeText}</span>
                      </div>
                      <div class="question-rich-content">${formatRichQuestionHtml(q.text || q.questionText || '')}</div>
                      ${safeImg ? `<div class="question-figure"><img src="${safeImg}" alt="Hình câu ${idx + 1}"></div>` : ''}
                      <div style="font-size:0.92rem; padding:0.6rem 0.8rem; border-radius:8px; background:#f8fafc; border:1px solid #e2e8f0;">
                        <div><strong>Bài làm của bạn:</strong> ${formatUserAnswerHtml(q, item.userAnswer)}</div>
                        ${
                          q.type !== 'essay'
                            ? `<div style="margin-top:0.25rem; color:#15803d;"><strong>Đáp án chuẩn:</strong> ${formatCorrectAnswerHtml(q)}</div>`
                            : ''
                        }
                      </div>
                      ${
                        q.explanation || safeExpImg
                          ? `<div style="padding:0.75rem; border-radius:8px; background:#ecfdf5; border:1px solid #a7f3d0; font-size:0.92rem; line-height:1.6;">
                              <strong style="color:#065f46;">💡 Lời giải chi tiết:</strong>
                              ${q.explanation ? `<div style="margin-top:0.25rem;">${formatRichQuestionHtml(q.explanation)}</div>` : ''}
                              ${
                                safeExpImg
                                  ? `<div class="question-figure" style="margin-top:0.5rem;">
                                      <img src="${safeExpImg}" alt="Hình minh họa lời giải câu ${idx + 1}" loading="lazy">
                                    </div>`
                                  : ''
                              }
                            </div>`
                          : ''
                      }
                    </div>
                  `;
                })
                .join('')}
            </div>`
          : ''
      }
    </div>
  `;

  renderMath(container);

  container.querySelector('#btn-back-exam-list').addEventListener('click', () => {
    studentSession.view = 'list';
    studentSession.activeExam = null;
    studentSession.resultSummary = null;
    window.location.hash = 'student';
    renderStudentPortal(container);
  });
}
