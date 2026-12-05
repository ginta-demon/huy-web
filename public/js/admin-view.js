import {
  isCloudMode,
  getCurrentAdmin,
  signInAdmin,
  signOutAdmin,
  listAllExams,
  saveExam,
  deleteExam,
  listSubmissions,
  updateSubmissionGrade,
  deleteSubmission,
  getUsageStats
} from './store.js';
import {
  parseQuizContent,
  serializeQuestionsAsText,
  parseExamFile
} from './parser.js';
import { gradeQuestion } from './student-view.js';
import {
  escapeHtml,
  renderMath,
  formatDuration,
  formatDateTime,
  showToast,
  initFormValidation,
  enableDialogBackdropClose,
  renderPromptHtml,
  compressImageToWebp
} from './ui-helpers.js';

const SAMPLE_QUIZ_TEXT = `PHẦN I. Trắc nghiệm nhiều phương án lựa chọn
Câu 1: Tính tổng $S = 1 + \\frac{1}{2} + \\frac{1}{4} + \\dots$
A. $\\frac{1}{2}$
B. $2$
C. $\\frac{3}{2}$
D. $\\frac{2}{3}$
Đáp án: B
Điểm: 2
Lời giải: Cấp số nhân lùi vô hạn có $u_1 = 1, q = \\frac{1}{2} \\Rightarrow S = \\frac{1}{1 - 0.5} = 2$.

PHẦN II. Trắc nghiệm Đúng / Sai
Câu 2: Cho cấp số cộng $(u_n)$ với $1; 5; 9; 13; \\dots$. Xét các mệnh đề:
a) Số $2025$ thuộc cấp số cộng trên.
b) $u_7 = 25$.
c) $S_{20} = 784$.
d) Công sai $d = 4$.
Đáp án: Đ, Đ, S, Đ
Điểm: 2
Lời giải: $u_n = 4n - 3$, $S_{20} = 780$.

PHẦN III. Câu hỏi trả lời ngắn
Câu 3: Lương năm đầu 150 triệu, mỗi năm tăng 15%. Năm thứ 5 lương là bao nhiêu triệu (làm tròn hàng đơn vị)?
Loại: short_answer
Đáp án: 262
Điểm: 2
Lời giải: $150 \\times 1.15^4 \\approx 262$.

PHẦN IV. Tự luận
Câu 4: Tính $\\lim_{n\\to+\\infty} \\frac{2n^2 + n + 1}{n^2 + 2n}$.
Loại: essay
Điểm: 2
Lời giải: Chia tử và mẫu cho $n^2$, kết quả bằng $2$.`;

export async function renderAdminPortal(container) {
  container.innerHTML = '<div class="card"><p class="muted">Đang kiểm tra quyền Admin...</p></div>';
  const admin = await getCurrentAdmin();
  if (!admin) {
    renderAdminLogin(container);
    return;
  }
  await renderAdminDashboard(container, admin);
}

function renderAdminLogin(container) {
  const cloud = isCloudMode();
  container.innerHTML = `
    <div class="card stack" style="max-width:460px; margin-inline:auto;">
      <div>
        <h1>Đăng nhập Quản trị (Admin)</h1>
        <p class="muted" style="margin-top:0.25rem;">
          ${
            cloud
              ? 'Đăng nhập bằng tài khoản Admin đã tạo trong Firebase Authentication.'
              : 'Đang chạy ở Chế độ Demo cục bộ. Dùng tài khoản mẫu bên dưới để trải nghiệm ngay.'
          }
        </p>
      </div>

      ${
        !cloud
          ? `<div class="alert alert-info">
              <strong>Tài khoản Demo:</strong> <code>admin@demo.local</code> / Mật khẩu: <code>admin123</code>
            </div>`
          : ''
      }

      <form id="admin-login-form" novalidate>
        <div class="field">
          <label for="admin-email">Email</label>
          <input
            type="email"
            id="admin-email"
            name="email"
            autocomplete="username"
            required
            value="${cloud ? '' : 'admin@demo.local'}"
            data-error="admin-email-error"
          >
          <div id="admin-email-error" class="error-msg">
            <span role="img" aria-label="Lỗi">❌</span> Vui lòng nhập email hợp lệ.
          </div>
        </div>

        <div class="field">
          <label for="admin-password">Mật khẩu</label>
          <div class="password-wrap">
            <input
              type="password"
              id="admin-password"
              name="password"
              autocomplete="current-password"
              required
              minlength="6"
              value="${cloud ? '' : 'admin123'}"
              data-error="admin-pass-error"
            >
            <button type="button" id="toggle-pw" class="password-toggle" aria-pressed="false">Hiện</button>
          </div>
          <div id="admin-pass-error" class="error-msg">
            <span role="img" aria-label="Lỗi">❌</span> Mật khẩu tối thiểu 6 ký tự.
          </div>
        </div>

        <div id="login-error-box" class="alert alert-danger" style="display:none; margin-bottom:1rem;"></div>

        <div class="row-between">
          <a href="?" class="btn">Về trang học sinh</a>
          <button type="submit" class="btn btn-primary">Đăng nhập</button>
        </div>
      </form>
    </div>
  `;

  const form = document.getElementById('admin-login-form');
  initFormValidation(form);

  const pwInput = document.getElementById('admin-password');
  const toggleBtn = document.getElementById('toggle-pw');
  toggleBtn.addEventListener('click', () => {
    const shown = pwInput.type === 'text';
    pwInput.type = shown ? 'password' : 'text';
    toggleBtn.textContent = shown ? 'Hiện' : 'Ẩn';
    toggleBtn.setAttribute('aria-pressed', String(!shown));
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.checkValidity()) {
      form.querySelector(':invalid')?.focus();
      return;
    }
    const errBox = document.getElementById('login-error-box');
    errBox.style.display = 'none';
    const email = document.getElementById('admin-email').value.trim();
    const password = pwInput.value;
    try {
      await signInAdmin(email, password);
      await renderAdminPortal(container);
    } catch (err) {
      errBox.textContent = err.message || 'Đăng nhập thất bại.';
      errBox.style.display = 'block';
    }
  });
}

async function renderAdminDashboard(container, admin) {
  let activeTab = 'exams';
  let exams = [];
  let submissions = [];

  async function refreshData() {
    [exams, submissions] = await Promise.all([listAllExams(), listSubmissions()]);
  }

  try {
    await refreshData();
  } catch (err) {
    container.innerHTML = `
      <div class="card stack">
        <div class="alert alert-danger">Lỗi tải dữ liệu Admin: ${escapeHtml(err.message)}</div>
        <p class="muted">Nếu bạn đang dùng Firebase, hãy đảm bảo UID <code>${escapeHtml(admin.uid)}</code> đã được thêm vào collection <code>admins</code> trong Firestore.</p>
        <div><button id="logout-btn" class="btn">Đăng xuất</button></div>
      </div>`;
    document.getElementById('logout-btn')?.addEventListener('click', async () => {
      await signOutAdmin();
      renderAdminPortal(container);
    });
    return;
  }

  container.innerHTML = `
    <div class="stack">
      <div class="card row-between" style="padding:1rem 1.25rem;">
        <div>
          <h1 style="font-size:1.35rem;">Bảng điều khiển Giáo viên / Admin</h1>
          <p class="muted" style="font-size:0.875rem;">Đăng nhập: <strong>${escapeHtml(admin.email)}</strong></p>
        </div>
        <div class="row">
          <a href="?" class="btn btn-sm">Xem trang Học sinh</a>
          <button type="button" id="admin-logout-btn" class="btn btn-sm">Đăng xuất</button>
        </div>
      </div>

      <div class="tabs" role="tablist" aria-label="Chức năng quản trị">
        <button type="button" role="tab" class="tab-btn" data-tab="exams" aria-selected="true">📝 Đề thi & Tải đề</button>
        <button type="button" role="tab" class="tab-btn" data-tab="grading" aria-selected="false">✅ Chấm bài & Kết quả (${submissions.length})</button>
        <button type="button" role="tab" class="tab-btn" data-tab="analytics" aria-selected="false">📊 Phân tích & Tối ưu chi phí</button>
      </div>

      <div id="admin-tab-content"></div>
    </div>
  `;

  document.getElementById('admin-logout-btn').addEventListener('click', async () => {
    await signOutAdmin();
    renderAdminPortal(container);
  });

  const tabContent = document.getElementById('admin-tab-content');
  const tabBtns = container.querySelectorAll('[data-tab]');

  const switchTab = async (tab) => {
    activeTab = tab;
    tabBtns.forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    if (tab === 'exams') renderExamsTab(tabContent, exams, async () => { await refreshData(); switchTab('exams'); });
    if (tab === 'grading') renderGradingTab(tabContent, exams, submissions, async () => { await refreshData(); switchTab('grading'); });
    if (tab === 'analytics') renderAnalyticsTab(tabContent, exams, submissions, async () => { await refreshData(); switchTab('analytics'); });
  };

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  await switchTab(activeTab);
}

// --- TAB 1: EXAMS & UPLOAD ---
function renderExamsTab(root, exams, onReload) {
  let parsedQuestions = [];
  let editingExamId = '';
  let editingExamCreatedAt = '';
  let pendingBatchImports = [];

  root.innerHTML = `
    <div class="stack">
      <section class="card stack">
        <div class="row-between">
          <div>
            <h2 id="exam-editor-heading">Tải lên / Tạo đề bài mới</h2>
            <p class="muted">Hỗ trợ tải file <code>.txt</code>, <code>.json</code>, <code>.csv</code>, <code>.pdf</code>, <code>.docx</code>, <code>.md</code> hoặc dán trực tiếp nội dung câu hỏi.</p>
          </div>
          <button type="button" id="load-sample-btn" class="btn btn-sm">Nạp mẫu đề chuẩn</button>
        </div>

        <form id="create-exam-form" class="stack" novalidate>
          <div class="grid-2">
            <div class="field" style="margin-block-end:0;">
              <label for="new-exam-title">Tiêu đề đề bài <span aria-hidden="true">*</span></label>
              <input type="text" id="new-exam-title" required maxlength="200" placeholder="Ví dụ: Kiểm tra 15 phút Tin học 10" data-error="new-title-err">
              <div id="new-title-err" class="error-msg"><span role="img" aria-label="Lỗi">❌</span> Nhập tiêu đề đề bài.</div>
            </div>
            <div class="field" style="margin-block-end:0;">
              <label for="new-exam-time">Thời gian làm bài (phút, 0 = không giới hạn)</label>
              <input type="number" id="new-exam-time" min="0" max="600" value="15">
            </div>
          </div>

          <div class="field" style="margin-block-end:0;">
            <label for="new-exam-desc">Mô tả / Hướng dẫn ngắn</label>
            <input type="text" id="new-exam-desc" maxlength="500" placeholder="Ví dụ: Học sinh điền đúng họ tên trước khi làm bài.">
          </div>

          <div class="grid-2">
            <div class="field" style="margin-block-end:0;">
              <label for="quiz-file-input">Chọn file đề (.txt, .json, .csv, .pdf, .docx)</label>
              <input type="file" id="quiz-file-input" accept=".txt,.json,.csv,.pdf,.docx,.doc,.md">
            </div>
            <div class="field" style="margin-block-end:0; justify-content:flex-end;">
              <label style="display:flex; align-items:center; gap:0.5rem; cursor:pointer; min-height:40px;">
                <input type="checkbox" id="new-exam-published" checked style="width:1.2rem; height:1.2rem; accent-color:var(--primary);">
                <span>Công khai ngay để chia sẻ cho học sinh</span>
              </label>
              <label style="display:flex; align-items:center; gap:0.5rem; cursor:pointer; min-height:40px;">
                <input type="checkbox" id="new-exam-shuffle-q" style="width:1.2rem; height:1.2rem; accent-color:var(--primary);">
                <span>🔀 Xáo trộn thứ tự câu hỏi (chống gian lận)</span>
              </label>
              <label style="display:flex; align-items:center; gap:0.5rem; cursor:pointer; min-height:40px;">
                <input type="checkbox" id="new-exam-shuffle-opt" style="width:1.2rem; height:1.2rem; accent-color:var(--primary);">
                <span>🔀 Xáo trộn thứ tự đáp án A/B/C/D</span>
              </label>
            </div>
          </div>

          <div class="field" style="margin-block-end:0;">
            <label for="quiz-raw-text">Nội dung câu hỏi</label>
            <textarea id="quiz-raw-text" placeholder="Dán đề bài vào đây hoặc tải file ở trên..."></textarea>
          </div>

          <div class="row">
            <button type="button" id="preview-parse-btn" class="btn">Xem trước câu hỏi</button>
            <button type="submit" id="save-exam-btn" class="btn btn-primary">Lưu & Tạo link chia sẻ</button>
            <button type="button" id="cancel-edit-btn" class="btn" style="display:none;">Hủy sửa</button>
          </div>
        </form>

        <div id="parse-preview-box" style="display:none;" class="stack"></div>
      </section>

      <section class="card stack">
        <div class="row-between">
          <h2>Danh sách đề bài (${exams.length})</h2>
        </div>
        <div id="admin-exams-list" class="stack"></div>
      </section>
    </div>
  `;

  const form = document.getElementById('create-exam-form');
  initFormValidation(form);

  const rawTextEl = document.getElementById('quiz-raw-text');
  const previewBox = document.getElementById('parse-preview-box');
  let lastFilename = '';
  let importedPageAssets = [];
  let parsedPageAssets = [];
  let editorDirty = true;

  function attachImportedPages(questions) {
    if (!importedPageAssets.length) return { questions, pageAssets: [] };
    const normalize = (value) => String(value || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

    const attached = questions.map((question, questionIndex) => {
      const numberMatch =
        String(question.prompt || '').match(/Câu\s*(\d+)/i) ||
        String(question.id || '').match(/q(\d+)/i);
      const questionNumber = numberMatch ? Number(numberMatch[1]) : questionIndex + 1;
      const promptWords = normalize(question.prompt).split(/\s+/).filter((word) => word.length > 3);
      let crop = null;
      let cropScore = -1;
      importedPageAssets.forEach((page) => {
        const pageWords = new Set(normalize(page.text).split(/\s+/).filter(Boolean));
        const score = promptWords.reduce((count, word) => count + (pageWords.has(word) ? 1 : 0), 0);
        const found = (page.questionCrops || []).find((candidate) => candidate.number === questionNumber);
        if (found && score > cropScore) {
          cropScore = score;
          crop = found;
        }
      });
      if (crop?.imageUrl) {
        return {
          ...question,
          imageUrl: crop.imageUrl,
          sourcePage: crop.pageNumber
        };
      }

      return question;
    });

    return { questions: attached, pageAssets: [] };
  }

  function updatePreviewImage(index) {
    const question = parsedQuestions[index];
    const slot = previewBox.querySelector(`[data-preview-image-slot="${index}"]`);
    if (!slot || !question) return;
    slot.innerHTML = question.imageUrl
      ? `<figure class="question-figure"><img src="${escapeHtml(question.imageUrl)}" alt="Hình câu ${index + 1}"></figure>`
      : '';
  }

  function syncPreviewQuestion(index) {
    if (pendingBatchImports[0]?.questions?.[index]) {
      pendingBatchImports[0].questions[index] = parsedQuestions[index];
    }
  }

  async function openPdfCropper(index) {
    const question = parsedQuestions[index];
    const pages = (importedPageAssets || []).filter((page) => page.imageUrl);
    if (!question || !pages.length) return;
    let currentPage = Math.max(1, Number(question.sourcePage) || 1);
    if (!pages.some((page) => page.number === currentPage)) currentPage = pages[0].number;

    const overlay = document.createElement('div');
    overlay.className = 'pdf-crop-overlay';
    overlay.innerHTML = `
      <section class="pdf-crop-panel">
        <div class="row-between">
          <strong>Kéo chuột khoanh vùng hình cho câu ${index + 1}</strong>
          <div class="row">
            <button type="button" class="btn btn-sm" data-crop-prev>Trang trước</button>
            <span class="badge badge-neutral" data-crop-page>Trang ${currentPage}</span>
            <button type="button" class="btn btn-sm" data-crop-next>Trang sau</button>
            <button type="button" class="btn btn-sm" data-crop-close>Đóng</button>
          </div>
        </div>
        <div class="pdf-crop-stage">
          <canvas data-crop-canvas></canvas>
        </div>
      </section>`;
    document.body.append(overlay);
    const canvas = overlay.querySelector('[data-crop-canvas]');
    const context = canvas.getContext('2d');
    const pageBadge = overlay.querySelector('[data-crop-page]');
    const pageImage = new Image();
    let start = null;
    let selection = null;

    const draw = () => {
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(pageImage, 0, 0, canvas.width, canvas.height);
      if (selection) {
        context.fillStyle = 'rgb(37 99 235 / 0.15)';
        context.strokeStyle = '#2563eb';
        context.lineWidth = Math.max(2, canvas.width / 400);
        context.fillRect(selection.x, selection.y, selection.width, selection.height);
        context.strokeRect(selection.x, selection.y, selection.width, selection.height);
      }
    };

    const loadPage = async () => {
      const page = pages.find((candidate) => candidate.number === currentPage) || pages[0];
      await new Promise((resolve, reject) => {
        pageImage.onload = resolve;
        pageImage.onerror = reject;
        pageImage.src = page.imageUrl;
      });
      canvas.width = pageImage.naturalWidth;
      canvas.height = pageImage.naturalHeight;
      selection = null;
      draw();
      pageBadge.textContent = `Trang ${currentPage}/${Math.max(...pages.map((pageItem) => pageItem.number))}`;
    };

    const point = (event) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: (event.clientX - rect.left) * canvas.width / rect.width,
        y: (event.clientY - rect.top) * canvas.height / rect.height
      };
    };

    canvas.addEventListener('pointerdown', (event) => {
      start = point(event);
      selection = null;
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!start) return;
      const current = point(event);
      selection = {
        x: Math.min(start.x, current.x),
        y: Math.min(start.y, current.y),
        width: Math.abs(current.x - start.x),
        height: Math.abs(current.y - start.y)
      };
      draw();
    });
    canvas.addEventListener('pointerup', async () => {
      if (!selection || selection.width < 20 || selection.height < 20) {
        start = null;
        selection = null;
        draw();
        return;
      }
      const cropCanvas = document.createElement('canvas');
      cropCanvas.width = Math.max(1, Math.round(selection.width));
      cropCanvas.height = Math.max(1, Math.round(selection.height));
      cropCanvas.getContext('2d', { alpha: false }).drawImage(
        pageImage,
        selection.x,
        selection.y,
        selection.width,
        selection.height,
        0,
        0,
        cropCanvas.width,
        cropCanvas.height
      );
      question.imageUrl = await compressImageToWebp(cropCanvas.toDataURL('image/png'), 1200, 0.92);
      question.sourcePage = currentPage;
      syncPreviewQuestion(index);
      updatePreviewImage(index);
      overlay.remove();
    });

    overlay.querySelector('[data-crop-prev]').addEventListener('click', async () => {
      const currentIndex = pages.findIndex((page) => page.number === currentPage);
      currentPage = pages[Math.max(0, currentIndex - 1)].number;
      await loadPage();
    });
    overlay.querySelector('[data-crop-next]').addEventListener('click', async () => {
      const currentIndex = pages.findIndex((page) => page.number === currentPage);
      currentPage = pages[Math.min(pages.length - 1, currentIndex + 1)].number;
      await loadPage();
    });
    overlay.querySelector('[data-crop-close]').addEventListener('click', () => overlay.remove());
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) overlay.remove();
    });
    await loadPage();
  }

  function bindPreviewMediaControls() {
    previewBox.querySelectorAll('[data-recrop-question]').forEach((button) => {
      button.addEventListener('click', () => openPdfCropper(Number(button.dataset.recropQuestion)));
    });
    previewBox.querySelectorAll('[data-question-image-input]').forEach((input) => {
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        if (!file) return;
        const index = Number(input.dataset.questionImageInput);
        parsedQuestions[index].imageUrl = await compressImageToWebp(file);
        syncPreviewQuestion(index);
        updatePreviewImage(index);
      });
    });
    previewBox.querySelectorAll('[data-remove-question-image]').forEach((button) => {
      button.addEventListener('click', () => {
        const index = Number(button.dataset.removeQuestionImage);
        parsedQuestions[index].imageUrl = '';
        syncPreviewQuestion(index);
        updatePreviewImage(index);
      });
    });
  }

  function resetExamEditor() {
    editingExamId = '';
    editingExamCreatedAt = '';
    pendingBatchImports = [];
    form.reset();
    document.getElementById('new-exam-time').value = '15';
    document.getElementById('new-exam-published').checked = true;
    document.getElementById('new-exam-shuffle-q').checked = false;
    document.getElementById('new-exam-shuffle-opt').checked = false;
    lastFilename = '';
    parsedQuestions = [];
    editorDirty = true;
    previewBox.style.display = 'none';
    previewBox.innerHTML = '';
    parsedPageAssets = [];
    document.getElementById('exam-editor-heading').textContent = 'Tải lên / Tạo đề bài mới';
    document.getElementById('save-exam-btn').textContent = 'Lưu & Tạo link chia sẻ';
    document.getElementById('cancel-edit-btn').style.display = 'none';
  }

  document.getElementById('cancel-edit-btn').addEventListener('click', resetExamEditor);

  document.getElementById('load-sample-btn').addEventListener('click', () => {
    rawTextEl.value = SAMPLE_QUIZ_TEXT;
    lastFilename = 'sample.txt';
    if (!document.getElementById('new-exam-title').value) {
      document.getElementById('new-exam-title').value = 'Đề kiểm tra mẫu';
    }
    previewParse();
  });

  rawTextEl.addEventListener('input', () => {
    editorDirty = true;
  });

  document.getElementById('quiz-file-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    lastFilename = file.name;
    importedPageAssets = [];
    let importResult = null;
    try {
      previewBox.style.display = 'flex';
      previewBox.innerHTML = `
        <div class="import-progress" role="status" aria-live="polite">
          <span class="loading-spinner" aria-hidden="true"></span>
          <div class="import-progress-content">
            <strong>Đang tạo đề từ ${escapeHtml(file.name)}</strong>
            <span id="import-progress-label">Đang khởi tạo bộ phân tích...</span>
          </div>
        </div>`;
      importResult = await parseExamFile(file, {
        onProgress: (message) => {
          const label = document.getElementById('import-progress-label');
          if (label) label.textContent = message;
        }
      });
      rawTextEl.value = importResult.rawText;
      importedPageAssets = importResult.pages || [];
    } catch (err) {
      previewBox.style.display = 'flex';
      previewBox.innerHTML = `<div class="alert alert-danger">${escapeHtml(`Không thể đọc file: ${err.message || 'Lỗi không xác định.'}`)}</div>`;
      return;
    }
    pendingBatchImports = [];
    if (importResult?.exams?.length > 1) {
      pendingBatchImports = importResult.exams
        .map((exam) => {
          try {
            const attached = attachImportedPages(exam.questions);
            return {
              code: exam.code,
              title: exam.title,
              text: exam.text,
              questions: attached.questions,
              pageAssets: attached.pageAssets
            };
          } catch {
            return null;
          }
        })
        .filter((item) => item && item.questions.length);

      if (pendingBatchImports.length) {
        rawTextEl.value = pendingBatchImports[0].text || rawTextEl.value;
        document.getElementById('new-exam-title').value = pendingBatchImports[0].title;
        document.getElementById('save-exam-btn').textContent = `Lưu tất cả ${pendingBatchImports.length} đề`;
        previewParse({
          questions: pendingBatchImports[0].questions,
          pageAssets: pendingBatchImports[0].pageAssets
        });
        previewBox.insertAdjacentHTML(
          'afterbegin',
          `${importResult.warnings?.map((warning) => `<div class="alert alert-warning">${escapeHtml(warning)}</div>`).join('') || ''}
          <div class="alert alert-success">Nhận diện <strong>${pendingBatchImports.length}</strong> mã đề: ${pendingBatchImports
            .map((item) => `${escapeHtml(item.code)} (${item.questions.length} câu)`)
            .join(', ')}</div>`
        );
        return;
      }
    }

    if (!document.getElementById('new-exam-title').value) {
      document.getElementById('new-exam-title').value = file.name.replace(/\.[^.]+$/, '');
    }
    document.getElementById('save-exam-btn').textContent = 'Lưu & Tạo link chia sẻ';
    const attached = attachImportedPages(importResult.questions);
    previewParse({ questions: attached.questions, pageAssets: attached.pageAssets });
    if (importResult?.warnings?.length) {
      previewBox.insertAdjacentHTML(
        'afterbegin',
        importResult.warnings.map((warning) =>
          `<div class="alert alert-warning">${escapeHtml(warning)}</div>`
        ).join('')
      );
    }
  });

  function previewParse(staged = null) {
    try {
      if (staged?.questions) {
        parsedQuestions = staged.questions;
        parsedPageAssets = staged.pageAssets || [];
      } else {
        parsedQuestions = parseQuizContent(rawTextEl.value, lastFilename);
        const attached = attachImportedPages(parsedQuestions);
        parsedQuestions = attached.questions;
        parsedPageAssets = attached.pageAssets;
      }
      editorDirty = false;
      const letters = ['A', 'B', 'C', 'D'];
      const subLetters = ['a', 'b', 'c', 'd'];
      const typeLabel = {
        mcq: 'Trắc nghiệm',
        true_false: 'Đúng/Sai',
        short_answer: 'Trả lời ngắn',
        essay: 'Tự luận'
      };
      previewBox.style.display = 'flex';
      previewBox.innerHTML = `
        <div class="alert alert-success">Nhận diện thành công <strong>${parsedQuestions.length}</strong> câu hỏi!</div>
        ${parsedQuestions
          .slice(0, 6)
          .map(
            (q, i) => `
          <div class="question-card" data-preview-question="${i}" style="padding:0.875rem;">
            ${q.section ? `<div class="muted" style="font-size:0.8rem; font-weight:700; margin-bottom:0.25rem;">${escapeHtml(q.section)}</div>` : ''}
            <strong>Câu ${i + 1} (${q.points}đ - ${typeLabel[q.type] || 'Trắc nghiệm'}):</strong> ${renderPromptHtml(q.prompt)}
            <div data-preview-image-slot="${i}">
              ${q.imageUrl ? `<figure class="question-figure"><img src="${escapeHtml(q.imageUrl)}" alt="Hình câu ${i + 1}"></figure>` : ''}
            </div>
            <div class="row" style="margin-top:0.5rem;gap:0.35rem;">
              <label class="btn btn-sm">
                Thay hình
                <input type="file" accept="image/*" data-question-image-input="${i}" hidden>
              </label>
              ${importedPageAssets.some((page) => page.imageUrl)
                ? `<button type="button" class="btn btn-sm" data-recrop-question="${i}">Cắt hình từ PDF</button>`
                : ''}
              ${q.imageUrl
                ? `<button type="button" class="btn btn-sm btn-danger" data-remove-question-image="${i}">Xóa hình</button>`
                : ''}
            </div>
            ${
              q.type === 'mcq'
                ? `<div class="muted" style="font-size:0.875rem; margin-top:0.25rem;">
                    ${q.options.map((o, oi) => `${oi === q.correctIndex ? '✅ ' : ''}${letters[oi]}. ${renderPromptHtml(o)}`).join(' • ')}
                  </div>`
                : q.type === 'true_false'
                ? `<div class="muted" style="font-size:0.875rem; margin-top:0.25rem;">
                    ${(q.items || []).map((it, ii) => `${subLetters[ii]}) ${escapeHtml(it.text)} [${it.correct ? 'Đúng' : 'Sai'}]`).join(' • ')}
                  </div>`
                : q.type === 'short_answer'
                ? `<div class="muted" style="font-size:0.875rem; margin-top:0.25rem;">✅ Đáp án đúng: <strong>${escapeHtml(q.correctAnswer)}</strong></div>`
                : ''
            }
            ${q.explanation ? `<div class="muted" style="font-size:0.82rem; margin-top:0.25rem;">💡 Có lời giải chi tiết</div>` : ''}
          </div>
        `
          )
          .join('')}
        ${parsedQuestions.length > 6 ? `<p class="muted">... và ${parsedQuestions.length - 6} câu hỏi khác.</p>` : ''}
      `;
      bindPreviewMediaControls();
      renderMath(previewBox);
      return true;
    } catch (err) {
      parsedQuestions = [];
      previewBox.style.display = 'flex';
      previewBox.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
      return false;
    }
  }

  document.getElementById('preview-parse-btn').addEventListener('click', previewParse);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.checkValidity()) {
      form.querySelector(':invalid')?.focus();
      return;
    }

    if (pendingBatchImports.length) {
      try {
        const common = {
          description: document.getElementById('new-exam-desc').value,
          timeLimitMinutes: Number(document.getElementById('new-exam-time').value) || 0,
          isPublished: document.getElementById('new-exam-published').checked,
          shuffleQuestions: document.getElementById('new-exam-shuffle-q').checked,
          shuffleOptions: document.getElementById('new-exam-shuffle-opt').checked
        };
        const saved = [];
        for (const item of pendingBatchImports) {
          saved.push(await saveExam({
            ...common,
            title: item.title,
            questions: item.questions,
            pageAssets: item.pageAssets || []
          }));
        }
        showToast(`Đã lưu ${saved.length} đề thi!`);
        pendingBatchImports = [];
        document.getElementById('save-exam-btn').textContent = 'Lưu & Tạo link chia sẻ';
        await onReload();
      } catch (err) {
        previewBox.style.display = 'flex';
        previewBox.innerHTML = `<div class="alert alert-danger">${escapeHtml(`Không thể lưu các đề: ${err.message || 'Lỗi không xác định.'}`)}</div>`;
      }
      return;
    }

    if (editorDirty && !previewParse()) return;
    if (!parsedQuestions.length) return;

    try {
      const editingExam = editingExamId ? exams.find((exam) => exam.id === editingExamId) : null;
      const saved = await saveExam({
        id: editingExamId || undefined,
        createdAt: editingExamCreatedAt || undefined,
        title: document.getElementById('new-exam-title').value,
        description: document.getElementById('new-exam-desc').value,
        timeLimitMinutes: Number(document.getElementById('new-exam-time').value) || 0,
        isPublished: document.getElementById('new-exam-published').checked,
        shuffleQuestions: document.getElementById('new-exam-shuffle-q').checked,
        shuffleOptions: document.getElementById('new-exam-shuffle-opt').checked,
        questions: parsedQuestions,
        pageAssets: parsedPageAssets.length ? parsedPageAssets : (editingExam?.pageAssets || [])
      });
      showToast(`Đã lưu đề "${saved.title}"!`);
      await onReload();
    } catch (err) {
      previewBox.style.display = 'flex';
      previewBox.innerHTML = `<div class="alert alert-danger">${escapeHtml(`Không thể lưu đề: ${err.message || 'Lỗi không xác định.'}`)}</div>`;
    }
  });

  const listEl = document.getElementById('admin-exams-list');
  if (!exams.length) {
    listEl.innerHTML = '<p class="muted">Chưa có đề bài nào.</p>';
    return;
  }

  listEl.innerHTML = exams
    .map((ex) => {
      const shareUrl = `${window.location.origin}${window.location.pathname}?exam=${encodeURIComponent(ex.id)}`;
      return `
        <article class="question-card stack" style="gap:0.65rem;">
          <div class="row-between">
            <div>
              <h3>${escapeHtml(ex.title)}</h3>
              <p class="muted" style="font-size:0.875rem;">
                Mã: <code>${escapeHtml(ex.id)}</code> • ${ex.questions?.length || 0} câu • ${ex.timeLimitMinutes > 0 ? `${ex.timeLimitMinutes} phút` : 'Không giới hạn'}
                ${ex.shuffleQuestions !== false ? ' • 🔀 Trộn câu' : ''}
                ${ex.shuffleOptions ? ' • 🔀 Trộn đáp án' : ''}
              </p>
            </div>
            <span class="badge ${ex.isPublished ? 'badge-success' : 'badge-neutral'}">
              ${ex.isPublished ? 'Đang mở' : 'Đang ẩn'}
            </span>
          </div>
          <div class="row">
            <button type="button" class="btn btn-sm btn-primary" data-copy-url="${escapeHtml(shareUrl)}">📋 Copy link cho học sinh</button>
            <a href="?exam=${encodeURIComponent(ex.id)}" target="_blank" class="btn btn-sm">Mở thử đề</a>
            <button type="button" class="btn btn-sm" data-edit-exam="${escapeHtml(ex.id)}">Sửa đề</button>
            <button type="button" class="btn btn-sm" data-toggle-pub="${escapeHtml(ex.id)}">${ex.isPublished ? 'Ẩn đề' : 'Mở công khai'}</button>
            <button type="button" class="btn btn-sm" data-toggle-shuffle="${escapeHtml(ex.id)}">${ex.shuffleQuestions !== false ? 'Tắt trộn câu' : 'Bật trộn câu'}</button>
            <button type="button" class="btn btn-sm btn-danger" data-del-exam="${escapeHtml(ex.id)}">Xóa</button>
          </div>
        </article>
      `;
    })
    .join('');

  listEl.querySelectorAll('[data-copy-url]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(btn.dataset.copyUrl);
      showToast('Đã copy link làm bài! Hãy gửi cho học sinh.');
    });
  });

  listEl.querySelectorAll('[data-edit-exam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ex = exams.find((x) => x.id === btn.dataset.editExam);
      if (!ex) return;

      editingExamId = ex.id;
      editingExamCreatedAt = ex.createdAt || '';
      document.getElementById('new-exam-title').value = ex.title || '';
      document.getElementById('new-exam-desc').value = ex.description || '';
      document.getElementById('new-exam-time').value = String(ex.timeLimitMinutes || 0);
      document.getElementById('new-exam-published').checked = ex.isPublished !== false;
      document.getElementById('new-exam-shuffle-q').checked = ex.shuffleQuestions !== false;
      document.getElementById('new-exam-shuffle-opt').checked = ex.shuffleOptions === true;
      document.getElementById('quiz-file-input').value = '';
      rawTextEl.value = serializeQuestionsAsText(ex.questions || []);
      lastFilename = 'exam-edit.txt';
      document.getElementById('exam-editor-heading').textContent = 'Sửa đề bài';
      document.getElementById('save-exam-btn').textContent = 'Lưu thay đổi';
      document.getElementById('cancel-edit-btn').style.display = 'inline-flex';
      previewParse();
      form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  listEl.querySelectorAll('[data-toggle-pub]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ex = exams.find((x) => x.id === btn.dataset.togglePub);
      if (!ex) return;
      const nextPublished = ex.isPublished !== true;
      try {
        await saveExam({ ...ex, isPublished: nextPublished });
        showToast(nextPublished ? 'Đã mở công khai đề bài.' : 'Đã ẩn đề bài.');
        await onReload();
      } catch (err) {
        showToast(`Không thể đổi trạng thái đề: ${err.message || 'Lỗi không xác định.'}`);
      }
    });
  });

  listEl.querySelectorAll('[data-toggle-shuffle]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ex = exams.find((x) => x.id === btn.dataset.toggleShuffle);
      if (!ex) return;
      const next = ex.shuffleQuestions === false;
      try {
        await saveExam({ ...ex, shuffleQuestions: next });
        showToast(next ? 'Đã bật xáo trộn thứ tự câu hỏi.' : 'Đã tắt xáo trộn thứ tự câu hỏi.');
        await onReload();
      } catch (err) {
        showToast(`Không thể đổi tùy chọn trộn câu: ${err.message || 'Lỗi không xác định.'}`);
      }
    });
  });

  listEl.querySelectorAll('[data-del-exam]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Xóa đề bài này?')) return;
      try {
        await deleteExam(btn.dataset.delExam);
        showToast('Đã xóa đề bài.');
        await onReload();
      } catch (err) {
        showToast(`Không thể xóa đề: ${err.message || 'Lỗi không xác định.'}`);
      }
    });
  });
}

// --- TAB 2: SUBMISSIONS & GRADING ---
function renderGradingTab(root, exams, submissions, onReload) {
  root.innerHTML = `
    <div class="card stack">
      <div class="row-between">
        <h2>Danh sách bài nộp (${submissions.length})</h2>
        <button type="button" id="export-csv-btn" class="btn btn-sm btn-primary">⬇ Xuất Excel (CSV)</button>
      </div>

      <search>
        <div class="grid-3">
          <div class="field" style="margin-block-end:0;">
            <label for="filter-exam">Lọc theo đề thi</label>
            <select id="filter-exam">
              <option value="">Tất cả đề thi</option>
              ${exams.map((ex) => `<option value="${escapeHtml(ex.id)}">${escapeHtml(ex.title)}</option>`).join('')}
            </select>
          </div>
          <div class="field" style="margin-block-end:0;">
            <label for="filter-status">Trạng thái chấm</label>
            <select id="filter-status">
              <option value="">Tất cả</option>
              <option value="needs_review">Chờ chấm tự luận</option>
              <option value="auto_graded">Đã chấm tự động</option>
              <option value="graded">Giáo viên đã chấm</option>
            </select>
          </div>
          <div class="field" style="margin-block-end:0;">
            <label for="filter-search">Tìm học sinh / lớp / mã</label>
            <input type="search" id="filter-search" placeholder="Nhập tên, mã HS, lớp...">
          </div>
        </div>
      </search>

      <div tabindex="0" role="region" aria-labelledby="subs-table-caption" class="table-wrapper">
        <table class="data-table">
          <caption id="subs-table-caption">Kết quả bài làm của học sinh</caption>
          <thead>
            <tr>
              <th>Học sinh</th>
              <th>Lớp / Mã</th>
              <th>Đề thi</th>
              <th>Điểm</th>
              <th>Thời gian</th>
              <th>Trạng thái</th>
              <th>Thao tác</th>
            </tr>
          </thead>
          <tbody id="subs-tbody"></tbody>
        </table>
      </div>
    </div>

    <dialog id="grade-dialog" closedby="any" aria-labelledby="grade-dialog-title">
      <div class="dialog-header">
        <h1 id="grade-dialog-title" style="font-size:1.15rem;">Chấm bài & Nhận xét</h1>
        <button type="button" id="close-grade-x" class="btn btn-sm" aria-label="Đóng">✕</button>
      </div>
      <div id="grade-dialog-body" class="dialog-body stack"></div>
      <div class="dialog-footer">
        <button type="button" id="cancel-grade-btn" class="btn">Đóng</button>
        <button type="button" id="save-grade-btn" class="btn btn-primary">Lưu điểm & Nhận xét</button>
      </div>
    </dialog>
  `;

  const filterExam = document.getElementById('filter-exam');
  const filterStatus = document.getElementById('filter-status');
  const filterSearch = document.getElementById('filter-search');
  const tbody = document.getElementById('subs-tbody');
  const gradeDialog = document.getElementById('grade-dialog');
  enableDialogBackdropClose(gradeDialog);

  let currentFiltered = submissions;
  let editingSub = null;

  function renderRows() {
    const exId = filterExam.value;
    const st = filterStatus.value;
    const q = filterSearch.value.trim().toLowerCase();

    currentFiltered = submissions.filter((s) => {
      if (exId && s.examId !== exId) return false;
      if (st && s.status !== st) return false;
      if (q) {
        const hay = `${s.studentName} ${s.studentCode} ${s.studentClass}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!currentFiltered.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="muted">Không có bài nộp nào khớp bộ lọc.</td></tr>';
      return;
    }

    const statusBadge = (status) => {
      if (status === 'needs_review') return '<span class="badge badge-warning">Chờ chấm</span>';
      if (status === 'graded') return '<span class="badge badge-success">GV đã chấm</span>';
      return '<span class="badge badge-neutral">Tự động</span>';
    };

    tbody.innerHTML = currentFiltered
      .map(
        (s) => `
      <tr>
        <th>${escapeHtml(s.studentName)}</th>
        <td data-label="Lớp / Mã">${escapeHtml([s.studentClass, s.studentCode].filter(Boolean).join(' • ') || '—')}</td>
        <td data-label="Đề thi">${escapeHtml(s.examTitle || s.examId)}</td>
        <td data-label="Điểm"><strong>${s.totalScore}</strong> / ${s.maxScore}</td>
        <td data-label="Thời gian">${formatDuration(s.durationSeconds)}<br><span class="muted" style="font-size:0.8rem;">${formatDateTime(s.submittedAt)}</span></td>
        <td data-label="Trạng thái">${statusBadge(s.status)}</td>
        <td data-label="Thao tác">
          <div class="row" style="gap:0.4rem;">
            <button type="button" class="btn btn-sm btn-primary" data-grade-id="${escapeHtml(s.id)}">Chấm / Xem</button>
            <button type="button" class="btn btn-sm btn-danger" data-del-sub="${escapeHtml(s.id)}">Xóa</button>
          </div>
        </td>
      </tr>
    `
      )
      .join('');

    tbody.querySelectorAll('[data-grade-id]').forEach((btn) => {
      btn.addEventListener('click', () => openGradeModal(btn.dataset.gradeId));
    });

    tbody.querySelectorAll('[data-del-sub]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Xóa bài nộp này?')) return;
        await deleteSubmission(btn.dataset.delSub);
        showToast('Đã xóa bài nộp.');
        await onReload();
      });
    });
  }

  function openGradeModal(subId) {
    editingSub = submissions.find((s) => s.id === subId);
    if (!editingSub) return;
    const exam = exams.find((e) => e.id === editingSub.examId);
    const letters = ['A', 'B', 'C', 'D', 'E', 'F'];

    const bodyEl = document.getElementById('grade-dialog-body');
    const questions = exam?.questions || [];

    bodyEl.innerHTML = `
      <div class="alert alert-info">
        <strong>${escapeHtml(editingSub.studentName)}</strong>
        ${editingSub.studentClass ? `(${escapeHtml(editingSub.studentClass)})` : ''}
        — Điểm trắc nghiệm tự động: <strong>${editingSub.autoScore}</strong> / ${editingSub.maxScore}
      </div>

      ${questions
        .map((q, idx) => {
          const ans = editingSub.answers?.[q.id];
          if (q.type === 'essay') {
            const curGrade = editingSub.questionGrades?.[q.id] ?? 0;
            return `
              <div class="question-card stack" style="gap:0.5rem;">
                <strong>Câu ${idx + 1} (Tự luận - tối đa ${q.points}đ): ${escapeHtml(q.prompt)}</strong>
                <p style="white-space:pre-wrap; background:var(--surface-muted); padding:0.65rem; border-radius:6px;">
                  ${escapeHtml(ans || '(Học sinh bỏ trống)')}
                </p>
                <div class="field" style="margin-block-end:0; max-width:220px;">
                  <label for="grade-q-${escapeHtml(q.id)}">Chấm điểm câu này (0 - ${q.points})</label>
                  <input type="number" id="grade-q-${escapeHtml(q.id)}" data-essay-grade="${escapeHtml(q.id)}" min="0" max="${q.points}" step="0.25" value="${curGrade}">
                </div>
              </div>
            `;
          }
          const graded = gradeQuestion(q, ans);
          if (q.type === 'short_answer') {
            return `
              <div class="question-card" style="padding:0.875rem;">
                <div class="row-between">
                  <strong>Câu ${idx + 1} (Trả lời ngắn - ${q.points}đ): ${escapeHtml(q.prompt)}</strong>
                  <span class="badge ${graded.isCorrect ? 'badge-success' : 'badge-danger'}">${graded.auto}/${q.points}đ</span>
                </div>
                <p class="muted" style="font-size:0.875rem; margin-top:0.25rem;">
                  Trả lời: ${escapeHtml(ans || 'Bỏ trống')} | Đáp án: ${escapeHtml(q.correctAnswer)}
                </p>
              </div>
            `;
          }
          if (q.type === 'true_false') {
            return `
              <div class="question-card" style="padding:0.875rem;">
                <div class="row-between">
                  <strong>Câu ${idx + 1} (Đúng/Sai - ${q.points}đ): ${escapeHtml(q.prompt)}</strong>
                  <span class="badge ${graded.isCorrect ? 'badge-success' : 'badge-warning'}">${graded.auto}/${q.points}đ</span>
                </div>
              </div>
            `;
          }
          return `
            <div class="question-card" style="padding:0.875rem;">
              <div class="row-between">
                <strong>Câu ${idx + 1} (${q.points}đ): ${escapeHtml(q.prompt)}</strong>
                <span class="badge ${graded.isCorrect ? 'badge-success' : 'badge-danger'}">${graded.isCorrect ? 'Đúng' : 'Sai'}</span>
              </div>
              <p class="muted" style="font-size:0.875rem; margin-top:0.25rem;">
                Chọn: ${ans !== undefined ? `${letters[ans]}. ${escapeHtml(q.options?.[ans] || '')}` : 'Bỏ trống'}
                ${!graded.isCorrect ? ` | Đúng: ${letters[q.correctIndex]}. ${escapeHtml(q.options?.[q.correctIndex] || '')}` : ''}
              </p>
            </div>
          `;
        })
        .join('')}

      <div class="field" style="margin-block-end:0;">
        <label for="admin-feedback-input">Nhận xét của giáo viên</label>
        <textarea id="admin-feedback-input" placeholder="Nhập lời phê hoặc góp ý cho học sinh...">${escapeHtml(editingSub.adminFeedback || '')}</textarea>
      </div>
    `;

    renderMath(bodyEl);
    gradeDialog.showModal();
  }

  document.getElementById('close-grade-x').addEventListener('click', () => gradeDialog.close());
  document.getElementById('cancel-grade-btn').addEventListener('click', () => gradeDialog.close());

  document.getElementById('save-grade-btn').addEventListener('click', async () => {
    if (!editingSub) return;
    let manualScore = 0;
    const questionGrades = {};
    gradeDialog.querySelectorAll('[data-essay-grade]').forEach((input) => {
      const val = Math.max(0, Number(input.value) || 0);
      questionGrades[input.dataset.essayGrade] = val;
      manualScore += val;
    });
    const totalScore = Number(editingSub.autoScore || 0) + manualScore;
    const adminFeedback = document.getElementById('admin-feedback-input').value;

    await updateSubmissionGrade(editingSub.id, {
      manualScore,
      totalScore,
      adminFeedback,
      questionGrades
    });
    gradeDialog.close();
    showToast(`Đã lưu điểm (${totalScore}/${editingSub.maxScore})!`);
    await onReload();
  });

  document.getElementById('export-csv-btn').addEventListener('click', () => {
    const header = ['Ho ten', 'Ma HS', 'Lop', 'De thi', 'Diem tu dong', 'Diem tu luan', 'Tong diem', 'Diem toi da', 'Thoi gian (giay)', 'Trang thai', 'Nhan xet', 'Ngay nop'];
    const rows = currentFiltered.map((s) => [
      s.studentName,
      s.studentCode || '',
      s.studentClass || '',
      s.examTitle || s.examId,
      s.autoScore,
      s.manualScore || 0,
      s.totalScore,
      s.maxScore,
      s.durationSeconds || 0,
      s.status,
      s.adminFeedback || '',
      s.submittedAt || ''
    ]);
    const csv = '\uFEFF' + [header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ket-qua-thi-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  });

  filterExam.addEventListener('change', renderRows);
  filterStatus.addEventListener('change', renderRows);
  filterSearch.addEventListener('input', renderRows);
  renderRows();
}

// --- TAB 3: ANALYTICS & COST OPTIMIZATION ---
function renderAnalyticsTab(root, exams, submissions) {
  const usage = getUsageStats();
  const readPct = Math.min(100, ((usage.reads / 50000) * 100)).toFixed(2);
  const writePct = Math.min(100, ((usage.writes / 20000) * 100)).toFixed(2);

  root.innerHTML = `
    <div class="stack">
      <section class="card stack">
        <div class="row-between">
          <h2>Phân tích kết quả theo đề thi</h2>
          <select id="analytics-exam-select" style="max-width:320px;" aria-label="Chọn đề thi để phân tích">
            <option value="">-- Tất cả đề thi --</option>
            ${exams.map((ex) => `<option value="${escapeHtml(ex.id)}">${escapeHtml(ex.title)}</option>`).join('')}
          </select>
        </div>
        <div id="analytics-content" class="stack"></div>
      </section>

      <section class="card stack">
        <div>
          <h2>Công cụ Tối ưu Chi phí (Firebase Spark Free Tier — 0đ/tháng)</h2>
          <p class="muted">Theo dõi mức sử dụng thực tế trong ngày và sao lưu dữ liệu để luôn nằm trong hạn mức miễn phí.</p>
        </div>

        <div class="grid-3">
          <div class="stat-card">
            <div class="muted">Firestore Reads hôm nay</div>
            <div class="stat-value">${usage.reads.toLocaleString()} <span class="muted" style="font-size:0.9rem;">/ 50,000</span></div>
            <div class="muted" style="font-size:0.8rem;">${readPct}% hạn mức miễn phí</div>
          </div>
          <div class="stat-card">
            <div class="muted">Firestore Writes hôm nay</div>
            <div class="stat-value">${usage.writes.toLocaleString()} <span class="muted" style="font-size:0.9rem;">/ 20,000</span></div>
            <div class="muted" style="font-size:0.8rem;">${writePct}% hạn mức miễn phí</div>
          </div>
          <div class="stat-card">
            <div class="muted">Tiết kiệm nhờ Cache</div>
            <div class="stat-value" style="color:var(--success);">${usage.cacheHits.toLocaleString()}</div>
            <div class="muted" style="font-size:0.8rem;">Lượt đọc đề không tốn phí DB</div>
          </div>
        </div>

        <div class="alert alert-info">
          <strong>4 kỹ thuật tối ưu chi phí đang bật sẵn:</strong>
          <ul style="margin:0.4rem 0 0 1.2rem; padding:0;">
            <li><strong>Gộp đề vào 1 Document:</strong> Tải cả đề 50 câu chỉ tốn <strong>1 Read</strong> thay vì 50 Reads.</li>
            <li><strong>Session Cache 5 phút:</strong> Học sinh F5 hoặc chuyển tab không đọc lại Firestore.</li>
            <li><strong>Chấm trắc nghiệm tại Client:</strong> Không cần Cloud Functions (không phải nâng cấp gói Blaze trả phí).</li>
            <li><strong>Sao lưu JSON & CSV:</strong> Tải dữ liệu về máy định kỳ để giữ dung lượng DB dưới 1 GB miễn phí vĩnh viễn.</li>
          </ul>
        </div>

        <div class="row">
          <button type="button" id="backup-json-btn" class="btn btn-primary">💾 Tải bản sao lưu toàn bộ (JSON)</button>
        </div>
      </section>
    </div>
  `;

  const selectEl = document.getElementById('analytics-exam-select');
  const contentEl = document.getElementById('analytics-content');

  function renderExamAnalytics() {
    const exId = selectEl.value;
    const filtered = exId ? submissions.filter((s) => s.examId === exId) : submissions;
    if (!filtered.length) {
      contentEl.innerHTML = '<p class="muted">Chưa có dữ liệu bài nộp để phân tích.</p>';
      return;
    }

    const ratios = filtered.map((s) => (s.maxScore > 0 ? (s.totalScore / s.maxScore) * 10 : 0));
    const avg = (ratios.reduce((a, b) => a + b, 0) / ratios.length).toFixed(2);
    const max = Math.max(...ratios).toFixed(2);
    const min = Math.min(...ratios).toFixed(2);
    const passCount = ratios.filter((r) => r >= 5).length;
    const passRate = Math.round((passCount / ratios.length) * 100);

    const buckets = [
      { label: '0 - 3.9đ', count: ratios.filter((r) => r < 4).length },
      { label: '4 - 6.4đ', count: ratios.filter((r) => r >= 4 && r < 6.5).length },
      { label: '6.5 - 7.9đ', count: ratios.filter((r) => r >= 6.5 && r < 8).length },
      { label: '8 - 10đ', count: ratios.filter((r) => r >= 8).length }
    ];

    const selectedExam = exams.find((e) => e.id === exId);
    let questionStatsHtml = '';
    if (selectedExam) {
      const mcqQuestions = (selectedExam.questions || []).filter((q) => q.type !== 'essay');
      if (mcqQuestions.length) {
        questionStatsHtml = `
          <div>
            <h3 style="margin-bottom:0.5rem;">Phân tích độ khó từng câu hỏi</h3>
            <div class="stack" style="gap:0.5rem;">
              ${mcqQuestions
                .map((q, idx) => {
                  const rightCount = filtered.filter((s) => gradeQuestion(q, s.answers?.[q.id]).isCorrect).length;
                  const pct = Math.round((rightCount / filtered.length) * 100);
                  const isHard = pct < 50;
                  return `
                    <div class="question-card" style="padding:0.75rem 1rem;">
                      <div class="row-between">
                        <span><strong>Câu ${idx + 1}:</strong> ${escapeHtml(q.prompt)}</span>
                        <span class="badge ${isHard ? 'badge-danger' : 'badge-success'}">
                          ${pct}% làm đúng (${rightCount}/${filtered.length})${isHard ? ' • Câu khó' : ''}
                        </span>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        `;
      }
    }

    contentEl.innerHTML = `
      <div class="grid-3">
        <div class="stat-card">
          <div class="muted">Tổng lượt nộp</div>
          <div class="stat-value">${filtered.length}</div>
        </div>
        <div class="stat-card">
          <div class="muted">Điểm trung bình (thang 10)</div>
          <div class="stat-value" style="color:var(--primary);">${avg}</div>
          <div class="muted" style="font-size:0.8rem;">Thấp nhất: ${min} • Cao nhất: ${max}</div>
        </div>
        <div class="stat-card">
          <div class="muted">Tỷ lệ đạt (≥ 5.0đ)</div>
          <div class="stat-value" style="color:var(--success);">${passRate}%</div>
          <div class="muted" style="font-size:0.8rem;">${passCount}/${filtered.length} học sinh</div>
        </div>
      </div>

      <div>
        <h3 style="margin-bottom:0.5rem;">Phổ điểm học sinh</h3>
        ${buckets
          .map((b) => {
            const pct = Math.round((b.count / filtered.length) * 100);
            return `
              <div class="bar-row">
                <span style="font-size:0.875rem; font-weight:600;">${b.label}</span>
                <div class="bar-track"><div class="bar-fill" style="width:${pct}%;"></div></div>
                <span style="font-size:0.875rem; text-align:right;">${b.count}</span>
              </div>
            `;
          })
          .join('')}
      </div>

      ${questionStatsHtml}
    `;
  }

  selectEl.addEventListener('change', renderExamAnalytics);
  renderExamAnalytics();

  document.getElementById('backup-json-btn').addEventListener('click', () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      exams,
      submissions
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `backup-huyquiz-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });
}
