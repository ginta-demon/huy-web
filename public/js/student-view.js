import {
  listPublishedExams,
  getExamById,
  createSubmission
} from './store.js';
import { normalizeShortAnswer, sanitizeImageUrl, stripAnswerMetadata, extractPromptImage } from './parser.js';
import {
  escapeHtml,
  renderMath,
  formatDuration,
  initFormValidation,
  enableDialogBackdropClose,
  renderPromptHtml
} from './ui-helpers.js';

const DRAFT_PREFIX = 'huyquiz_draft_v1_';

export async function renderStudentPortal(container, examIdParam) {
  if (examIdParam) {
    await renderExamFlow(container, examIdParam);
    return;
  }

  container.innerHTML = `
    <div class="stack">
      <section class="card stack">
        <div>
          <h1>Cổng Làm Bài Trắc Nghiệm Trực Tuyến</h1>
          <p class="muted">Nhập mã đề bài giáo viên đã chia sẻ hoặc chọn một đề đang mở bên dưới để bắt đầu làm bài.</p>
        </div>

        <search>
          <form id="join-exam-form" class="row" novalidate>
            <div class="field" style="flex:1; min-width:220px; margin-block-end:0;">
              <label for="exam-code-input" class="visually-hidden">Mã đề bài</label>
              <input
                type="text"
                id="exam-code-input"
                name="examCode"
                placeholder="Nhập mã đề (ví dụ: demo-toan-10)"
                autocorrect="off"
                autocapitalize="none"
                spellcheck="false"
                required
                data-error="exam-code-error"
              >
              <div id="exam-code-error" class="error-msg">
                <span role="img" aria-label="Lỗi">❌</span> Vui lòng nhập mã đề bài.
              </div>
            </div>
            <button type="submit" class="btn btn-primary">Vào làm bài</button>
          </form>
        </search>
      </section>

      <section class="card stack">
        <div class="row-between">
          <h2>Đề bài đang mở</h2>
          <span id="exam-count-badge" class="badge badge-neutral">Đang tải...</span>
        </div>
        <div id="published-exams-list" class="grid-2"></div>
      </section>
    </div>
  `;

  const joinForm = document.getElementById('join-exam-form');
  initFormValidation(joinForm);
  joinForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!joinForm.checkValidity()) {
      joinForm.querySelector(':invalid')?.focus();
      return;
    }
    const raw = document.getElementById('exam-code-input').value.trim();
    const match = raw.match(/[?&]exam=([^&]+)/);
    const targetId = match ? decodeURIComponent(match[1]) : raw;
    window.history.pushState({}, '', `?exam=${encodeURIComponent(targetId)}`);
    renderExamFlow(container, targetId);
  });

  const listEl = document.getElementById('published-exams-list');
  const badgeEl = document.getElementById('exam-count-badge');
  try {
    const exams = await listPublishedExams();
    badgeEl.textContent = `${exams.length} đề`;
    if (!exams.length) {
      listEl.innerHTML = '<p class="muted">Hiện chưa có đề bài nào được công khai.</p>';
      return;
    }
    listEl.innerHTML = exams
      .map(
        (ex) => `
      <article class="card stack" style="padding:1.125rem;">
        <div>
          <h3>${escapeHtml(ex.title)}</h3>
          <p class="muted" style="margin-top:0.25rem;">${escapeHtml(ex.description || 'Không có mô tả')}</p>
        </div>
        <div class="row" style="font-size:0.875rem; color:var(--text-muted);">
          <span>📝 ${ex.questions?.length || 0} câu hỏi</span>
          <span>⏱ ${ex.timeLimitMinutes > 0 ? `${ex.timeLimitMinutes} phút` : 'Không giới hạn'}</span>
          <span>🔑 Mã: <code>${escapeHtml(ex.id)}</code></span>
        </div>
        <div>
          <a href="?exam=${encodeURIComponent(ex.id)}" class="btn btn-primary" data-exam-link="${escapeHtml(ex.id)}">
            Bắt đầu làm bài
          </a>
        </div>
      </article>
    `
      )
      .join('');

    listEl.querySelectorAll('[data-exam-link]').forEach((a) => {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        const id = a.getAttribute('data-exam-link');
        window.history.pushState({}, '', `?exam=${encodeURIComponent(id)}`);
        renderExamFlow(container, id);
      });
    });
  } catch (err) {
    badgeEl.textContent = 'Lỗi';
    listEl.innerHTML = `<div class="alert alert-danger">Không tải được danh sách đề: ${escapeHtml(err.message)}</div>`;
  }
}

async function renderExamFlow(container, examId) {
  container.innerHTML = '<div class="card"><p class="muted">Đang tải đề bài...</p></div>';

  let exam = null;
  try {
    exam = await getExamById(examId);
  } catch (err) {
    container.innerHTML = `
      <div class="card stack">
        <div class="alert alert-danger">Không thể tải đề bài: ${escapeHtml(err.message)}</div>
        <div><a href="?" class="btn">Quay lại trang chủ</a></div>
      </div>`;
    return;
  }

  if (!exam || !exam.isPublished) {
    container.innerHTML = `
      <div class="card stack">
        <h2>Không tìm thấy đề bài</h2>
        <p class="muted">Mã đề <code>${escapeHtml(examId)}</code> không tồn tại hoặc chưa được giáo viên mở công khai.</p>
        <div><a href="?" class="btn">Quay lại trang chủ</a></div>
      </div>`;
    return;
  }

  const maxScore = (exam.questions || []).reduce((acc, q) => acc + (Number(q.points) || 1), 0);
  const savedDraft = loadDraft(exam.id);

  container.innerHTML = `
    <div class="card stack" style="max-width:640px; margin-inline:auto;">
      <div>
        <span class="badge badge-neutral">Mã đề: ${escapeHtml(exam.id)}</span>
        <h1 style="margin-top:0.5rem;">${escapeHtml(exam.title)}</h1>
        <p class="muted" style="margin-top:0.35rem;">${escapeHtml(exam.description || '')}</p>
      </div>

      <div class="row" style="font-size:0.9rem; padding:0.75rem; background:var(--surface-muted); border-radius:var(--radius-sm);">
        <span>📝 <strong>${exam.questions.length}</strong> câu hỏi</span>
        <span>🎯 Tổng điểm: <strong>${maxScore}</strong></span>
        <span>⏱ Thời gian: <strong>${exam.timeLimitMinutes > 0 ? `${exam.timeLimitMinutes} phút` : 'Không giới hạn'}</strong></span>
      </div>

      <div class="alert alert-info">
        Chế độ thi nghiêm túc: Đáp án & lời giải chi tiết chỉ hiển thị sau khi nộp bài. Tiến độ được tự động lưu trên trình duyệt.
      </div>

      ${
        savedDraft
          ? `<div class="alert alert-success row-between">
              <span>Phát hiện bài làm đang dở của <strong>${escapeHtml(savedDraft.studentInfo?.studentName || '')}</strong>.</span>
              <button type="button" id="resume-draft-btn" class="btn btn-sm btn-primary">Làm tiếp ngay</button>
            </div>`
          : ''
      }

      <form id="student-info-form" novalidate>
        <div class="field">
          <label for="student-name">Họ và tên học sinh <span aria-hidden="true">*</span></label>
          <input
            type="text"
            id="student-name"
            name="studentName"
            autocomplete="name"
            required
            minlength="2"
            maxlength="120"
            data-error="student-name-error"
          >
          <div id="student-name-error" class="error-msg">
            <span role="img" aria-label="Lỗi">❌</span> Vui lòng nhập họ tên (tối thiểu 2 ký tự).
          </div>
        </div>

        <div class="grid-2">
          <div class="field">
            <label for="student-code">Mã học sinh / SBD</label>
            <input
              type="text"
              id="student-code"
              name="studentCode"
              maxlength="50"
              autocorrect="off"
              autocapitalize="none"
              spellcheck="false"
            >
          </div>
          <div class="field">
            <label for="student-class">Lớp / Nhóm</label>
            <input
              type="text"
              id="student-class"
              name="studentClass"
              maxlength="50"
              placeholder="Ví dụ: 11A1"
            >
          </div>
        </div>

        <div class="row-between">
          <a href="?" class="btn">Quay lại</a>
          <button type="submit" class="btn btn-primary">Bắt đầu làm bài</button>
        </div>
      </form>
    </div>
  `;

  document.getElementById('resume-draft-btn')?.addEventListener('click', () => {
    startQuizRunner(container, exam, savedDraft.studentInfo, maxScore, savedDraft);
  });

  const infoForm = document.getElementById('student-info-form');
  initFormValidation(infoForm);
  infoForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!infoForm.checkValidity()) {
      infoForm.querySelector(':invalid')?.focus();
      return;
    }
    const studentInfo = {
      studentName: document.getElementById('student-name').value.trim(),
      studentCode: document.getElementById('student-code').value.trim(),
      studentClass: document.getElementById('student-class').value.trim()
    };
    clearDraft(exam.id);
    startQuizRunner(container, exam, studentInfo, maxScore, null);
  });
}

function loadDraft(examId) {
  try {
    return JSON.parse(localStorage.getItem(DRAFT_PREFIX + examId) || 'null');
  } catch {
    return null;
  }
}

function saveDraft(examId, payload) {
  try {
    localStorage.setItem(DRAFT_PREFIX + examId, JSON.stringify(payload));
  } catch {
    // ignore storage quota errors
  }
}

function clearDraft(examId) {
  localStorage.removeItem(DRAFT_PREFIX + examId);
}

function shuffleArray(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function buildDisplayQuestions(exam) {
  const rawQuestions = (exam.questions || []).map((q) => {
    const indexedOpts = (q.options || []).map((text, origIdx) => ({ text, origIdx }));
    return {
      ...q,
      displayOptions: exam.shuffleOptions ? shuffleArray(indexedOpts) : indexedOpts
    };
  });

  if (exam.shuffleQuestions === false) return rawQuestions;

  // Group by section so Phần I, II, III, IV stay in order while questions inside each section shuffle
  const groups = [];
  const map = new Map();
  for (const q of rawQuestions) {
    const sec = q.section || '';
    if (!map.has(sec)) {
      const arr = [];
      map.set(sec, arr);
      groups.push(arr);
    }
    map.get(sec).push(q);
  }
  return groups.flatMap((g) => shuffleArray(g));
}

function sanitizeExamForTake(exam) {
  return {
    ...exam,
    questions: (exam.questions || []).map((q) => ({
      ...q,
      prompt: stripAnswerMetadata(q.prompt),
      correctIndex: -1,
      correctAnswer: '',
      explanation: '',
      items: (q.items || []).map((item) => ({
        text: stripAnswerMetadata(item.text),
        correct: undefined
      }))
    }))
  };
}

function isQuestionAnswered(q, val) {
  if (q.type === 'essay' || q.type === 'short_answer') {
    return Boolean(val && String(val).trim());
  }
  if (q.type === 'true_false') {
    const count = (q.items || []).length;
    if (!val || typeof val !== 'object') return false;
    return Object.keys(val).length >= count;
  }
  return val !== undefined && val !== null;
}

export function gradeQuestion(q, ans) {
  const pts = Number(q.points) || 1;
  if (q.type === 'essay') return { auto: 0, isEssay: true, isCorrect: false };

  if (q.type === 'short_answer') {
    const ok = Boolean(ans) && normalizeShortAnswer(ans) === normalizeShortAnswer(q.correctAnswer);
    return { auto: ok ? pts : 0, isEssay: false, isCorrect: ok };
  }

  if (q.type === 'true_false') {
    const items = q.items || [];
    if (!items.length || !ans || typeof ans !== 'object') {
      return { auto: 0, isEssay: false, isCorrect: false, tfCorrectCount: 0 };
    }
    let correctCount = 0;
    items.forEach((it, i) => {
      if (ans[i] === it.correct) correctCount++;
    });
    // Official THPT 2025 stepped rubric for 4-item True/False: 1->10%, 2->25%, 3->50%, 4->100%
    let ratio = 0;
    if (items.length === 4) {
      ratio = [0, 0.1, 0.25, 0.5, 1][correctCount] || 0;
    } else {
      ratio = correctCount / items.length;
    }
    const earned = Math.round(pts * ratio * 100) / 100;
    return { auto: earned, isEssay: false, isCorrect: correctCount === items.length, tfCorrectCount: correctCount };
  }

  const ok = ans === q.correctIndex;
  return { auto: ok ? pts : 0, isEssay: false, isCorrect: ok };
}

function startQuizRunner(container, exam, studentInfo, maxScore, draft) {
  const startedAt = draft?.startedAt || Date.now();
  const answers = draft?.answers ? { ...draft.answers } : {};
  let timerInterval = null;
  let remainingSeconds =
    draft?.remainingSeconds !== undefined
      ? draft.remainingSeconds
      : exam.timeLimitMinutes > 0
      ? exam.timeLimitMinutes * 60
      : null;
  let isSubmitted = false;

  const letters = ['A', 'B', 'C', 'D', 'E', 'F'];
  const subLetters = ['a', 'b', 'c', 'd'];
  const displayQuestions = buildDisplayQuestions(sanitizeExamForTake(exam));

  const persistDraft = () => {
    saveDraft(exam.id, {
      studentInfo,
      answers,
      startedAt,
      remainingSeconds,
      updatedAt: Date.now()
    });
  };

  let lastSection = null;
  const questionsHtml = displayQuestions
    .map((q, idx) => {
      const secBanner =
        q.section && q.section !== lastSection
          ? `<div class="section-banner">${escapeHtml(q.section)}</div>`
          : '';
      if (q.section) lastSection = q.section;

      const pageImage = q.pageNumber
        ? (exam.pageAssets || []).find((page) => Number(page.number) === Number(q.pageNumber))?.imageUrl
        : '';
      const safeImg = sanitizeImageUrl(q.imageUrl || pageImage || extractPromptImage(q.prompt));
      const imgHtml = safeImg
        ? `<figure class="question-figure"><img src="${escapeHtml(safeImg)}" alt="Hình minh họa câu ${idx + 1}" loading="lazy"></figure>`
        : '';

      if (q.type === 'essay') {
        const cur = answers[q.id] || '';
        return `
          ${secBanner}
          <article class="question-card" id="card-${escapeHtml(q.id)}">
            <div class="field" style="margin-block-end:0;">
              <label for="ans-${escapeHtml(q.id)}">
                Câu ${idx + 1} (${q.points} điểm - Tự luận): <span style="font-weight:500;">${renderPromptHtml(stripAnswerMetadata(q.prompt))}</span>
              </label>
              ${imgHtml}
              <textarea
                id="ans-${escapeHtml(q.id)}"
                name="${escapeHtml(q.id)}"
                placeholder="Học sinh có thể gõ nháp bài làm tự luận vào đây (không bắt buộc)..."
                data-qid="${escapeHtml(q.id)}"
              >${escapeHtml(cur)}</textarea>
            </div>
          </article>
        `;
      }

      if (q.type === 'short_answer') {
        const cur = answers[q.id] || '';
        return `
          ${secBanner}
          <article class="question-card" id="card-${escapeHtml(q.id)}">
            <div class="field" style="margin-block-end:0;">
              <label for="ans-${escapeHtml(q.id)}">
                Câu ${idx + 1} (${q.points} điểm - Trả lời ngắn): <span style="font-weight:500;">${renderPromptHtml(stripAnswerMetadata(q.prompt))}</span>
              </label>
              ${imgHtml}
              <input
                type="text"
                id="ans-${escapeHtml(q.id)}"
                name="${escapeHtml(q.id)}"
                value="${escapeHtml(cur)}"
                placeholder="Nhập kết quả (VD: 6,74 hoặc 262)"
                data-qid="${escapeHtml(q.id)}"
                style="max-width:320px;"
              >
            </div>
          </article>
        `;
      }

      if (q.type === 'true_false') {
        const curObj = answers[q.id] || {};
        return `
          ${secBanner}
          <article class="question-card" id="card-${escapeHtml(q.id)}">
            <fieldset class="question-fieldset">
              <legend class="question-legend">
                Câu ${idx + 1} (${q.points} điểm - Đúng / Sai): <span style="font-weight:500;">${renderPromptHtml(stripAnswerMetadata(q.prompt))}</span>
              </legend>
              ${imgHtml}
              <div class="tf-list">
                ${(q.items || [])
                  .map(
                    (it, itemIdx) => `
                  <div class="tf-row">
                    <span class="tf-text"><strong>${subLetters[itemIdx] || itemIdx + 1})</strong> ${renderPromptHtml(stripAnswerMetadata(it.text))}</span>
                    <div class="tf-choices">
                      <label class="tf-pill">
                        <input type="radio" name="${escapeHtml(q.id)}_${itemIdx}" value="true" data-qid="${escapeHtml(q.id)}" data-tf-idx="${itemIdx}" ${curObj[itemIdx] === true ? 'checked' : ''}>
                        <span>Đúng</span>
                      </label>
                      <label class="tf-pill">
                        <input type="radio" name="${escapeHtml(q.id)}_${itemIdx}" value="false" data-qid="${escapeHtml(q.id)}" data-tf-idx="${itemIdx}" ${curObj[itemIdx] === false ? 'checked' : ''}>
                        <span>Sai</span>
                      </label>
                    </div>
                  </div>
                `
                  )
                  .join('')}
              </div>
            </fieldset>
          </article>
        `;
      }

      const curChoice = answers[q.id];
      return `
        ${secBanner}
        <article class="question-card" id="card-${escapeHtml(q.id)}">
          <fieldset class="question-fieldset">
            <legend class="question-legend">
              Câu ${idx + 1} (${q.points} điểm): <span style="font-weight:500;">${renderPromptHtml(stripAnswerMetadata(q.prompt))}</span>
            </legend>
            ${imgHtml}
            <div class="option-list">
              ${(q.displayOptions || [])
                .map(
                  (opt, dispIdx) => `
                <label class="option-item">
                  <input
                    type="radio"
                    name="${escapeHtml(q.id)}"
                    value="${opt.origIdx}"
                    data-qid="${escapeHtml(q.id)}"
                    ${curChoice === opt.origIdx ? 'checked' : ''}
                  >
                  <span><strong>${letters[dispIdx] || dispIdx + 1}.</strong> ${renderPromptHtml(opt.text)}</span>
                </label>
              `
                )
                .join('')}
            </div>
          </fieldset>
        </article>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="quiz-layout">
      <div class="stack">
        <div class="card row-between" style="padding:1rem 1.25rem;">
          <div>
            <strong>${escapeHtml(studentInfo.studentName)}</strong>
            ${studentInfo.studentClass ? `<span class="muted">(${escapeHtml(studentInfo.studentClass)})</span>` : ''}
            <div class="muted" style="font-size:0.875rem;">${escapeHtml(exam.title)}</div>
          </div>
          ${
            remainingSeconds !== null
              ? `<span id="quiz-timer" class="timer-badge" aria-live="off">⏱ ${formatDuration(remainingSeconds)}</span>`
              : ''
          }
        </div>

        <form id="quiz-form" class="stack">
          ${questionsHtml}
          <div class="row-between" style="margin-top:0.5rem;">
            <span class="muted">Kiểm tra kỹ các câu trước khi nộp bài.</span>
            <button type="submit" class="btn btn-primary">Nộp bài & Xem đáp án</button>
          </div>
        </form>
      </div>

      <aside class="card stack quiz-sidebar" aria-label="Bảng theo dõi câu hỏi">
        <div class="row-between">
          <h2 style="font-size:1.05rem;">Bảng theo dõi</h2>
          <span id="answered-progress" class="badge badge-neutral">0 / ${displayQuestions.length}</span>
        </div>
        <div class="row" style="font-size:0.8rem; color:var(--text-muted);">
          <span>⬜ Chưa làm</span>
          <span style="color:var(--primary); font-weight:600;">🟦 Đã trả lời</span>
        </div>
        <div class="q-nav" id="q-nav">
          ${displayQuestions
            .map(
              (q, i) =>
                `<button type="button" class="q-dot" data-jump="${escapeHtml(q.id)}" aria-label="Câu ${i + 1}">${i + 1}</button>`
            )
            .join('')}
        </div>
        <button type="button" id="open-submit-dialog" class="btn btn-primary" style="width:100%;">Nộp bài & Xem đáp án</button>
      </aside>
    </div>

    <dialog id="confirm-submit-dialog" closedby="any" aria-labelledby="confirm-submit-title">
      <div class="dialog-header">
        <h1 id="confirm-submit-title" style="font-size:1.15rem;">Xác nhận nộp bài</h1>
      </div>
      <div class="dialog-body">
        <p id="confirm-submit-summary"></p>
      </div>
      <div class="dialog-footer">
        <form method="dialog" class="row">
          <button value="cancel" class="btn" autofocus>Làm tiếp</button>
          <button value="confirm" class="btn btn-primary">Chắc chắn nộp</button>
        </form>
      </div>
    </dialog>
  `;

  renderMath(container);

  const quizForm = document.getElementById('quiz-form');
  const confirmDialog = document.getElementById('confirm-submit-dialog');
  enableDialogBackdropClose(confirmDialog);

  const updateProgress = () => {
    let count = 0;
    displayQuestions.forEach((q) => {
      const answered = isQuestionAnswered(q, answers[q.id]);
      if (answered) count++;
      const dot = document.querySelector(`.q-dot[data-jump="${CSS.escape(q.id)}"]`);
      if (dot) dot.classList.toggle('is-answered', answered);
    });
    document.getElementById('answered-progress').textContent = `${count} / ${displayQuestions.length}`;
    return count;
  };

  updateProgress();

  quizForm.addEventListener('change', (e) => {
    const qid = e.target.dataset.qid;
    if (!qid) return;
    if (e.target.dataset.tfIdx !== undefined) {
      const idx = Number(e.target.dataset.tfIdx);
      answers[qid] = { ...(answers[qid] || {}), [idx]: e.target.value === 'true' };
    } else if (e.target.type === 'radio') {
      answers[qid] = Number(e.target.value);
    } else {
      answers[qid] = e.target.value;
    }
    updateProgress();
    persistDraft();
  });

  quizForm.addEventListener('input', (e) => {
    const qid = e.target.dataset.qid;
    if (!qid || e.target.type === 'radio') return;
    answers[qid] = e.target.value;
    updateProgress();
    persistDraft();
  });

  document.getElementById('q-nav').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-jump]');
    if (!btn) return;
    document.getElementById(`card-${btn.dataset.jump}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  const openConfirm = () => {
    const answeredCount = updateProgress();
    const unanswered = displayQuestions.length - answeredCount;
    document.getElementById('confirm-submit-summary').textContent =
      unanswered > 0
        ? `Em mới hoàn thành ${answeredCount}/${displayQuestions.length} câu (còn ${unanswered} câu chưa xong). Em vẫn muốn nộp bài chứ?`
        : `Em đã hoàn thành đủ ${displayQuestions.length}/${displayQuestions.length} câu. Xác nhận nộp bài ngay?`;
    confirmDialog.showModal();
  };

  document.getElementById('open-submit-dialog').addEventListener('click', openConfirm);
  quizForm.addEventListener('submit', (e) => {
    e.preventDefault();
    openConfirm();
  });

  confirmDialog.addEventListener('close', () => {
    const val = confirmDialog.returnValue;
    confirmDialog.returnValue = '';
    if (val === 'confirm') submitQuiz();
  });

  if (remainingSeconds !== null) {
    const timerEl = document.getElementById('quiz-timer');
    timerInterval = setInterval(() => {
      remainingSeconds--;
      if (remainingSeconds % 5 === 0) persistDraft();
      if (timerEl) {
        timerEl.textContent = `⏱ ${formatDuration(remainingSeconds)}`;
        if (remainingSeconds <= 60) timerEl.classList.add('is-urgent');
      }
      if (remainingSeconds <= 0) {
        clearInterval(timerInterval);
        if (!isSubmitted) submitQuiz(true);
      }
    }, 1000);
  }

  async function submitQuiz(autoExpired = false) {
    if (isSubmitted) return;
    isSubmitted = true;
    if (timerInterval) clearInterval(timerInterval);

    const durationSeconds = Math.round((Date.now() - startedAt) / 1000);
    let autoScore = 0;
    let hasEssay = false;

    exam.questions.forEach((q) => {
      const res = gradeQuestion(q, answers[q.id]);
      if (res.isEssay) hasEssay = true;
      autoScore += res.auto;
    });
    autoScore = Math.round(autoScore * 100) / 100;

    container.innerHTML = '<div class="card"><p class="muted">Đang lưu bài làm...</p></div>';

    try {
      const saved = await createSubmission({
        examId: exam.id,
        examTitle: exam.title,
        studentName: studentInfo.studentName,
        studentCode: studentInfo.studentCode,
        studentClass: studentInfo.studentClass,
        answers,
        autoScore,
        manualScore: 0,
        totalScore: autoScore,
        maxScore,
        status: hasEssay ? 'needs_review' : 'auto_graded',
        durationSeconds
      });

      clearDraft(exam.id);
      renderSubmissionResult(container, exam, saved, autoExpired, hasEssay);
    } catch (err) {
      isSubmitted = false;
      container.innerHTML = `
        <div class="card stack">
          <div class="alert alert-danger">Lỗi khi lưu bài làm: ${escapeHtml(err.message)}</div>
          <div><a href="?" class="btn">Quay lại trang chủ</a></div>
        </div>`;
    }
  }
}

function renderSubmissionResult(container, exam, sub, autoExpired, hasEssay) {
  const letters = ['A', 'B', 'C', 'D', 'E', 'F'];
  const subLetters = ['a', 'b', 'c', 'd'];

  container.innerHTML = `
    <div class="stack" style="max-width:780px; margin-inline:auto;">
      <section class="card stack">
        <div class="row-between">
          <span class="badge badge-success">Đã nộp bài thành công</span>
          ${autoExpired ? '<span class="badge badge-warning">Hết giờ - Tự động nộp</span>' : ''}
        </div>
        <h1>${escapeHtml(exam.title)}</h1>
        <p class="muted">
          Học sinh: <strong>${escapeHtml(sub.studentName)}</strong>
          ${sub.studentCode ? ` • Mã: ${escapeHtml(sub.studentCode)}` : ''}
          ${sub.studentClass ? ` • Lớp: ${escapeHtml(sub.studentClass)}` : ''}
          • Thời gian làm: ${formatDuration(sub.durationSeconds)}
        </p>

        <div class="grid-2">
          <div class="stat-card">
            <div class="muted">Điểm chấm tự động</div>
            <div class="stat-value" style="color:var(--primary);">${sub.autoScore} / ${sub.maxScore}</div>
          </div>
          <div class="stat-card">
            <div class="muted">Trạng thái</div>
            <div style="margin-top:0.5rem;">
              ${
                hasEssay
                  ? '<span class="badge badge-warning">Chờ giáo viên chấm phần tự luận</span>'
                  : '<span class="badge badge-success">Đã chấm tự động</span>'
              }
            </div>
          </div>
        </div>

        <div>
          <a href="?" class="btn btn-primary">Làm đề khác / Về trang chủ</a>
        </div>
      </section>

      <section class="card stack">
        <h2>Đáp án & Lời giải chi tiết</h2>
        ${exam.questions
          .map((q, idx) => {
            const ans = sub.answers[q.id];
            const graded = gradeQuestion(q, ans);
            const expHtml = q.explanation
              ? `<div class="explanation-box"><strong>Lời giải:</strong>\n${escapeHtml(q.explanation)}</div>`
              : '';

            if (q.type === 'essay') {
              return `
                <div class="question-card">
                  <strong>Câu ${idx + 1} (Tự luận - ${q.points}đ):</strong> ${renderPromptHtml(q.prompt)}
                  <p style="margin-top:0.5rem; white-space:pre-wrap;">Bài làm: ${escapeHtml(ans || '(Bỏ trống)')}</p>
                  ${expHtml}
                </div>
              `;
            }

            if (q.type === 'short_answer') {
              return `
                <div class="question-card" style="border-color:${graded.isCorrect ? '#a8dab5' : '#f3b5b0'};">
                  <div class="row-between">
                    <strong>Câu ${idx + 1} (Trả lời ngắn - ${q.points}đ):</strong> ${renderPromptHtml(q.prompt)}
                    <span class="badge ${graded.isCorrect ? 'badge-success' : 'badge-danger'}">${graded.auto}/${q.points}đ</span>
                  </div>
                  <p class="muted" style="margin-top:0.4rem;">
                    Em trả lời: <strong>${escapeHtml(ans || '(Bỏ trống)')}</strong>
                    ${!graded.isCorrect ? ` • Đáp án đúng: <strong>${escapeHtml(q.correctAnswer)}</strong>` : ''}
                  </p>
                  ${expHtml}
                </div>
              `;
            }

            if (q.type === 'true_false') {
              const items = q.items || [];
              return `
                <div class="question-card" style="border-color:${graded.isCorrect ? '#a8dab5' : '#f5d07a'};">
                  <div class="row-between">
                    <strong>Câu ${idx + 1} (Đúng/Sai - ${q.points}đ):</strong> ${renderPromptHtml(q.prompt)}
                    <span class="badge ${graded.isCorrect ? 'badge-success' : 'badge-warning'}">${graded.auto}/${q.points}đ</span>
                  </div>
                  <div class="stack" style="gap:0.3rem; margin-top:0.5rem; font-size:0.9rem;">
                    ${items
                      .map((it, i) => {
                        const chosen = ans?.[i];
                        const ok = chosen === it.correct;
                        return `<div>${ok ? '✅' : '❌'} <strong>${subLetters[i]})</strong> ${renderPromptHtml(stripAnswerMetadata(it.text))} — Chọn: <strong>${chosen === true ? 'Đúng' : chosen === false ? 'Sai' : 'Chưa chọn'}</strong> (Đáp án: <strong>${it.correct ? 'Đúng' : 'Sai'}</strong>)</div>`;
                      })
                      .join('')}
                  </div>
                  ${expHtml}
                </div>
              `;
            }

            return `
              <div class="question-card" style="border-color:${graded.isCorrect ? '#a8dab5' : '#f3b5b0'};">
                <div class="row-between">
                  <strong>Câu ${idx + 1} (${q.points}đ):</strong> ${renderPromptHtml(q.prompt)}
                  <span class="badge ${graded.isCorrect ? 'badge-success' : 'badge-danger'}">
                    ${graded.isCorrect ? 'Đúng' : 'Sai'}
                  </span>
                </div>
                <p class="muted" style="margin-top:0.4rem;">
                  Em chọn: <strong>${ans !== undefined ? `${letters[ans]}. ${renderPromptHtml(q.options?.[ans] || '')}` : 'Chưa chọn'}</strong>
                  ${!graded.isCorrect ? ` • Đáp án đúng: <strong>${letters[q.correctIndex]}. ${renderPromptHtml(q.options?.[q.correctIndex] || '')}</strong>` : ''}
                </p>
                ${expHtml}
              </div>
            `;
          })
          .join('')}
      </section>
    </div>
  `;

  renderMath(container);
}
