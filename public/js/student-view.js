import {
  listPublishedExams,
  getExamById,
  createSubmission
} from './store.js';
import {
  escapeHtml,
  formatDuration,
  initFormValidation,
  enableDialogBackdropClose
} from './ui-helpers.js';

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

  // Step 1: Student Info Form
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
              placeholder="Ví dụ: 10A1"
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
    startQuizRunner(container, exam, studentInfo, maxScore);
  });
}

function shuffleArray(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function startQuizRunner(container, exam, studentInfo, maxScore) {
  const startedAt = Date.now();
  const answers = {};
  let timerInterval = null;
  let remainingSeconds = exam.timeLimitMinutes > 0 ? exam.timeLimitMinutes * 60 : null;
  let isSubmitted = false;

  const letters = ['A', 'B', 'C', 'D', 'E', 'F'];

  const rawQuestions = (exam.questions || []).map((q) => {
    const indexedOpts = (q.options || []).map((text, origIdx) => ({ text, origIdx }));
    return {
      ...q,
      displayOptions: exam.shuffleOptions ? shuffleArray(indexedOpts) : indexedOpts
    };
  });
  const displayQuestions = exam.shuffleQuestions !== false ? shuffleArray(rawQuestions) : rawQuestions;

  container.innerHTML = `
    <div class="quiz-topbar">
      <div>
        <strong>${escapeHtml(studentInfo.studentName)}</strong>
        ${studentInfo.studentClass ? `<span class="muted">(${escapeHtml(studentInfo.studentClass)})</span>` : ''}
        <div class="muted" style="font-size:0.85rem;">${escapeHtml(exam.title)}</div>
      </div>
      <div class="row">
        ${
          remainingSeconds !== null
            ? `<span id="quiz-timer" class="timer-badge" aria-live="off">⏱ ${formatDuration(remainingSeconds)}</span>`
            : ''
        }
        <button type="button" id="open-submit-dialog" class="btn btn-primary">Nộp bài</button>
      </div>
    </div>

    <div class="card" style="margin-bottom:1rem; padding:0.875rem 1rem;">
      <div class="row-between" style="margin-bottom:0.5rem;">
        <span style="font-weight:600; font-size:0.9rem;">Danh sách câu hỏi</span>
        <span id="answered-progress" class="muted" style="font-size:0.85rem;">Đã trả lời 0 / ${exam.questions.length}</span>
      </div>
      <div class="q-nav" id="q-nav">
        ${displayQuestions
          .map(
            (q, i) =>
              `<button type="button" class="q-dot" data-jump="${escapeHtml(q.id)}" aria-label="Câu ${i + 1}">${i + 1}</button>`
          )
          .join('')}
      </div>
    </div>

    <form id="quiz-form" class="stack">
      ${displayQuestions
        .map((q, idx) => {
          if (q.type === 'essay') {
            return `
              <article class="question-card" id="card-${escapeHtml(q.id)}">
                <div class="field" style="margin-block-end:0;">
                  <label for="ans-${escapeHtml(q.id)}">
                    Câu ${idx + 1} (${q.points} điểm - Tự luận): ${escapeHtml(q.prompt)}
                  </label>
                  <textarea
                    id="ans-${escapeHtml(q.id)}"
                    name="${escapeHtml(q.id)}"
                    placeholder="Nhập câu trả lời của em..."
                    data-qid="${escapeHtml(q.id)}"
                  ></textarea>
                </div>
              </article>
            `;
          }
          return `
            <article class="question-card" id="card-${escapeHtml(q.id)}">
              <fieldset class="question-fieldset">
                <legend class="question-legend">
                  Câu ${idx + 1} (${q.points} điểm): ${escapeHtml(q.prompt)}
                </legend>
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
                      >
                      <span><strong>${letters[dispIdx] || dispIdx + 1}.</strong> ${escapeHtml(opt.text)}</span>
                    </label>
                  `
                    )
                    .join('')}
                </div>
              </fieldset>
            </article>
          `;
        })
        .join('')}

      <div class="row-between" style="margin-top:0.5rem;">
        <span class="muted">Kiểm tra kỹ các câu trước khi nộp bài.</span>
        <button type="submit" class="btn btn-primary">Nộp bài</button>
      </div>
    </form>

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

  const quizForm = document.getElementById('quiz-form');
  const confirmDialog = document.getElementById('confirm-submit-dialog');
  enableDialogBackdropClose(confirmDialog);

  const updateProgress = () => {
    let count = 0;
    exam.questions.forEach((q) => {
      const val = answers[q.id];
      const hasVal = q.type === 'essay' ? Boolean(val && String(val).trim()) : val !== undefined;
      if (hasVal) count++;
      const dot = document.querySelector(`.q-dot[data-jump="${CSS.escape(q.id)}"]`);
      if (dot) dot.classList.toggle('is-answered', hasVal);
    });
    document.getElementById('answered-progress').textContent = `Đã trả lời ${count} / ${exam.questions.length}`;
    return count;
  };

  quizForm.addEventListener('change', (e) => {
    const qid = e.target.dataset.qid;
    if (!qid) return;
    answers[qid] = e.target.type === 'radio' ? Number(e.target.value) : e.target.value;
    updateProgress();
  });

  quizForm.addEventListener('input', (e) => {
    const qid = e.target.dataset.qid;
    if (!qid || e.target.type === 'radio') return;
    answers[qid] = e.target.value;
    updateProgress();
  });

  document.getElementById('q-nav').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-jump]');
    if (!btn) return;
    const target = document.getElementById(`card-${btn.dataset.jump}`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  const openConfirm = () => {
    const answeredCount = updateProgress();
    const unanswered = exam.questions.length - answeredCount;
    document.getElementById('confirm-submit-summary').textContent =
      unanswered > 0
        ? `Em mới trả lời ${answeredCount}/${exam.questions.length} câu (còn ${unanswered} câu chưa làm). Em vẫn muốn nộp bài chứ?`
        : `Em đã trả lời đủ ${exam.questions.length}/${exam.questions.length} câu. Xác nhận nộp bài ngay?`;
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
    if (val === 'confirm') {
      submitQuiz();
    }
  });

  if (remainingSeconds !== null) {
    const timerEl = document.getElementById('quiz-timer');
    timerInterval = setInterval(() => {
      remainingSeconds--;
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
      const pts = Number(q.points) || 1;
      if (q.type === 'essay') {
        hasEssay = true;
      } else if (answers[q.id] === q.correctIndex) {
        autoScore += pts;
      }
    });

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
  container.innerHTML = `
    <div class="stack" style="max-width:760px; margin-inline:auto;">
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
            <div class="muted">Điểm trắc nghiệm tự động</div>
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
        <h2>Chi tiết bài làm</h2>
        ${exam.questions
          .map((q, idx) => {
            const ans = sub.answers[q.id];
            if (q.type === 'essay') {
              return `
                <div class="question-card">
                  <strong>Câu ${idx + 1} (Tự luận - ${q.points}đ): ${escapeHtml(q.prompt)}</strong>
                  <p style="margin-top:0.5rem; white-space:pre-wrap;">Bài làm: ${escapeHtml(ans || '(Bỏ trống)')}</p>
                </div>
              `;
            }
            const isRight = ans === q.correctIndex;
            return `
              <div class="question-card" style="border-color:${isRight ? '#a8dab5' : '#f3b5b0'};">
                <div class="row-between">
                  <strong>Câu ${idx + 1} (${q.points}đ): ${escapeHtml(q.prompt)}</strong>
                  <span class="badge ${isRight ? 'badge-success' : 'badge-danger'}">
                    ${isRight ? 'Đúng' : 'Sai'}
                  </span>
                </div>
                <p class="muted" style="margin-top:0.4rem;">
                  Em chọn: <strong>${ans !== undefined ? `${letters[ans]}. ${escapeHtml(q.options[ans])}` : 'Chưa chọn'}</strong>
                  ${!isRight ? ` • Đáp án đúng: <strong>${letters[q.correctIndex]}. ${escapeHtml(q.options[q.correctIndex])}</strong>` : ''}
                </p>
              </div>
            `;
          })
          .join('')}
      </section>
    </div>
  `;
}
