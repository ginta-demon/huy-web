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
  parseQuizFile,
  parseGoogleDocsUrl,
  cropCanvasRegion,
  sanitizeImageUrl
} from './parser.js';
import { gradeQuestion } from './student-view.js';
import {
  escapeHtml,
  formatRichQuestionHtml,
  renderMath,
  compressImageToWebp,
  formatDuration,
  formatDateTime,
  showToast,
  initFormValidation,
  enableDialogBackdropClose
} from './ui-helpers.js';

const GEMINI_KEY_STORAGE = 'huyquiz_gemini_api_key_v1';

let activeImportGuard = null;

function addImportLeaveWarning(container, fileName) {
  if (activeImportGuard) return activeImportGuard;
  const warning = document.createElement('div');
  warning.id = 'active-import-warning';
  warning.setAttribute('role', 'status');
  warning.setAttribute('aria-live', 'polite');
  warning.className = 'active-import-warning';
  warning.innerHTML = `
    <div class="active-import-warning-dot"></div>
    <div>
      <strong>Đang xử lý đề thi${fileName ? `: ${escapeHtml(fileName)}` : ''}</strong>
      <div>Có thể chuyển tab; import vẫn tiếp tục. Không đóng hoặc reload trang.</div>
    </div>
  `;
  document.body.append(warning);

  const originalTitle = document.title;
  const beforeUnload = (event) => {
    event.preventDefault();
    event.returnValue = 'Đề thi đang được import. Bạn có chắc muốn rời trang?';
  };
  const onVisibility = () => {
    if (document.hidden) {
      document.title = `⏳ ${fileName || 'Đang import đề thi'} - HuyQuiz`;
    } else {
      document.title = originalTitle;
      if (typeof showToast === 'function') {
        showToast('Quá trình import vẫn đang tiếp tục. Vui lòng không đóng trang.', 'info');
      }
    }
  };

  window.addEventListener('beforeunload', beforeUnload);
  document.addEventListener('visibilitychange', onVisibility);

  let wakeLock = null;
  if (navigator.wakeLock?.request) {
    navigator.wakeLock.request('screen').then((lock) => {
      wakeLock = lock;
    }).catch(() => {});
  }

  activeImportGuard = {
    warning,
    beforeUnload,
    onVisibility,
    originalTitle,
    get wakeLock() {
      return wakeLock;
    }
  };
  onVisibility();
  return activeImportGuard;
}

function removeImportLeaveWarning() {
  if (!activeImportGuard) return;
  window.removeEventListener('beforeunload', activeImportGuard.beforeUnload);
  document.removeEventListener('visibilitychange', activeImportGuard.onVisibility);
  document.title = activeImportGuard.originalTitle;
  activeImportGuard.warning?.remove();
  if (activeImportGuard.wakeLock?.release) {
    activeImportGuard.wakeLock.release().catch(() => {});
  }
  activeImportGuard = null;
}

const SAMPLE_QUIZ_TEXT = `PHẦN I. Trắc nghiệm nhiều phương án lựa chọn
Câu 1: Số điểm cực trị của hàm số $y = x^4 - 2x^2 + 3$ là
A. $1$
B. $2$
C. $3$
D. $0$
Đáp án: C
Điểm: 1
Lời giải: Ta có $y' = 4x^3 - 4x = 4x(x - 1)(x + 1)$ đổi dấu qua 3 nghiệm phân biệt $x = -1, x = 0, x = 1$.

PHẦN II. Trắc nghiệm Đúng / Sai
Câu 2: Cho cấp số cộng $(u_n)$ với $1; 5; 9; 13; \\dots$. Xét tính đúng sai của các mệnh đề:
a) Số $2025$ là một số hạng của cấp số cộng trên.
b) $u_7 = 25$.
c) Tổng $S_{20} = 784$.
d) Cấp số cộng có $u_1 = 1$ và công sai $d = 4$.
Đáp án: Đ, Đ, S, Đ
Điểm: 1
Lời giải: Số hạng tổng quát $u_n = 4n - 3$, tổng 20 số hạng đầu $S_{20} = 780$.

PHẦN III. Điền đáp án ngắn
Câu 3: Với $a > 0, a \\neq 1$, tính giá trị của $\\log_a(a^2\\sqrt[3]{a})$ (làm tròn đến hàng phần trăm nếu lẻ).
Loại: short_answer
Đáp án: 7/3 | 2,33
Điểm: 1
Lời giải: $\\log_a(a^{2 + 1/3}) = \\frac{7}{3} \\approx 2,33$.

PHẦN IV. Tự luận
Câu 4: Tính giới hạn $\\lim_{n \\to +\\infty} \\frac{2n^2 + n + 1}{n^2 + 2n}$.
Loại: essay
Điểm: 2
Lời giải: Chia cả tử và mẫu cho $n^2$, giới hạn bằng $2$.`;

let adminState = {
  activeTab: 'exams',
  editingExam: null,
  pdfPages: [],
  submissionFilterExamId: 'all'
};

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
              ? 'Đăng nhập bằng tài khoản Admin đã cấu hình trên Firebase Authentication.'
              : 'Đang chạy Chế độ Demo cục bộ. Dùng tài khoản mẫu bên dưới để quản trị đề thi.'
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

      <form id="admin-login-form" class="stack" novalidate>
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
          <div id="admin-email-error" class="error-msg">Vui lòng nhập địa chỉ email hợp lệ.</div>
        </div>

        <div class="field">
          <label for="admin-password">Mật khẩu</label>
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
          <div id="admin-pass-error" class="error-msg">Mật khẩu tối thiểu 6 ký tự.</div>
        </div>

        <button type="submit" class="btn btn-primary" id="btn-admin-login">Đăng nhập</button>
      </form>
    </div>
  `;

  const form = container.querySelector('#admin-login-form');
  initFormValidation(form);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.checkValidity()) return;
    const btn = form.querySelector('#btn-admin-login');
    btn.disabled = true;
    btn.textContent = 'Đang xác thực...';
    try {
      const email = form.email.value.trim();
      const pass = form.password.value;
      await signInAdmin(email, pass);
      showToast('Đăng nhập thành công!', 'success');
      await renderAdminPortal(container);
    } catch (err) {
      showToast(err.message || 'Đăng nhập thất bại.', 'error');
      btn.disabled = false;
      btn.textContent = 'Đăng nhập';
    }
  });
}

async function renderAdminDashboard(container, admin) {
  const [exams, submissions, usage] = await Promise.all([
    listAllExams(),
    listSubmissions(),
    getUsageStats()
  ]);

  const savedApiKey = localStorage.getItem(GEMINI_KEY_STORAGE) || '';

  container.innerHTML = `
    <div class="stack">
      <div class="card row-between" style="flex-wrap:wrap; gap:1rem;">
        <div>
          <h1 style="margin:0; font-size:1.35rem;">Bảng điều khiển Giáo viên / Admin</h1>
          <p class="muted" style="margin:0.25rem 0 0; font-size:0.9rem;">
            Xin chào <strong>${escapeHtml(admin.email || 'Admin')}</strong> ·
            Chế độ: <strong>${isCloudMode() ? 'Firebase Cloud' : 'Local Storage'}</strong> ·
            Dung lượng cục bộ: <strong>${usage.formattedSize || '0 KB'}</strong>
          </p>
        </div>
        <div class="row" style="gap:0.5rem; flex-wrap:wrap;">
          <button type="button" class="btn btn-outline" id="btn-ai-settings">
            ⚙️ Cấu hình AI OCR ${savedApiKey ? '✅' : ''}
          </button>
          <button type="button" class="btn btn-primary" id="btn-create-new-exam">
            + Tạo / Import Đề Mới
          </button>
          <button type="button" class="btn btn-outline" id="btn-admin-logout">Đăng xuất</button>
        </div>
      </div>

      <div class="tabs" role="tablist" style="display:flex; gap:0.5rem; border-bottom:1px solid var(--border, #e2e8f0); padding-bottom:0.5rem; flex-wrap:wrap;">
        <button type="button" class="btn ${adminState.activeTab === 'exams' ? 'btn-primary' : 'btn-outline'}" data-tab="exams">
          📚 Danh sách đề thi (${exams.length})
        </button>
        <button type="button" class="btn ${adminState.activeTab === 'editor' ? 'btn-primary' : 'btn-outline'}" data-tab="editor">
          ✏️ Soạn thảo & Bàn duyệt Import
        </button>
        <button type="button" class="btn ${adminState.activeTab === 'submissions' ? 'btn-primary' : 'btn-outline'}" data-tab="submissions">
          📝 Bài nộp & Chấm tự luận (${submissions.length})
        </button>
      </div>

      <div id="admin-tab-content"></div>
    </div>

    <dialog id="ai-key-dialog" class="modal" style="max-width:520px; width:92%; border-radius:12px; border:1px solid #cbd5e1; padding:1.5rem;">
      <form method="dialog" class="stack" id="ai-key-form">
        <h2 style="margin:0; font-size:1.2rem;">Cấu hình Gemini Flash Vision (Import PDF Toán)</h2>
        <p class="muted" style="font-size:0.9rem; line-height:1.5;">
          Khi nhập Gemini API Key, hệ thống dùng AI Vision đọc chuẩn 99% công thức LaTeX, tách riêng Lời giải và <strong>tự động khoanh vùng cắt đồ thị TikZ / bảng biến thiên</strong> sang ảnh WebP sắc nét. Nếu để trống, hệ thống dùng bộ đọc PDF cục bộ (Spatial Masking).
        </p>
        <div class="field">
          <label for="gemini-api-key-input">Gemini API Key (Chỉ lưu cục bộ trên trình duyệt của bạn)</label>
          <input type="password" id="gemini-api-key-input" placeholder="AIzaSy..." value="${escapeHtml(savedApiKey)}">
        </div>
        <div class="row-between" style="margin-top:0.75rem;">
          <button type="button" class="btn btn-outline" id="btn-clear-ai-key">Xóa Key</button>
          <div class="row" style="gap:0.5rem;">
            <button type="button" class="btn btn-outline" id="btn-close-ai-dialog">Đóng</button>
            <button type="submit" class="btn btn-primary">Lưu cấu hình</button>
          </div>
        </div>
      </form>
    </dialog>

    <dialog id="pdf-crop-dialog" class="modal" style="max-width:900px; width:96%; border-radius:12px; border:1px solid #cbd5e1; padding:1.25rem;">
      <div class="stack">
        <div class="row-between" style="flex-wrap:wrap; gap:0.5rem;">
          <div>
            <h3 style="margin:0;">✂️ Khoanh vùng cắt đồ thị / bảng biến thiên từ PDF</h3>
            <p class="muted" style="margin:0.2rem 0 0; font-size:0.85rem;">Nhấn giữ và kéo chuột trên trang đề thi bên dưới để cắt hình gắn vào câu hỏi.</p>
          </div>
          <div class="row" style="gap:0.5rem; align-items:center;">
            <label for="pdf-crop-page-select" style="font-size:0.9rem; font-weight:600;">Trang:</label>
            <select id="pdf-crop-page-select" style="padding:0.35rem 0.6rem; border-radius:6px; border:1px solid #cbd5e1;"></select>
            <button type="button" class="btn btn-outline" id="btn-cancel-crop">Hủy</button>
            <button type="button" class="btn btn-primary" id="btn-confirm-crop" disabled>Gắn vùng đã chọn</button>
          </div>
        </div>
        <div id="pdf-crop-stage" style="max-height:68vh; overflow:auto; background:#334155; padding:1rem; border-radius:8px; text-align:center;">
          <div id="pdf-crop-wrapper" style="position:relative; display:inline-block; cursor:crosshair; user-select:none;">
            <canvas id="pdf-crop-canvas" style="max-width:100%; height:auto; display:block; background:#fff; border-radius:4px;"></canvas>
            <div id="pdf-crop-box" style="display:none; position:absolute; border:2px dashed #2563eb; background:rgba(37,99,235,0.16); pointer-events:none;"></div>
          </div>
        </div>
      </div>
    </dialog>
  `;

  container.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      adminState.activeTab = btn.dataset.tab;
      if (adminState.activeTab === 'editor' && !adminState.editingExam) {
        adminState.editingExam = createEmptyExamDraft();
      }
      renderAdminDashboard(container, admin);
    });
  });

  container.querySelector('#btn-create-new-exam').addEventListener('click', () => {
    adminState.editingExam = createEmptyExamDraft();
    adminState.pdfPages = [];
    adminState.activeTab = 'editor';
    renderAdminDashboard(container, admin);
  });

  container.querySelector('#btn-admin-logout').addEventListener('click', async () => {
    await signOutAdmin();
    showToast('Đã đăng xuất.', 'info');
    renderAdminPortal(container);
  });

  const aiDialog = container.querySelector('#ai-key-dialog');
  enableDialogBackdropClose(aiDialog);
  container.querySelector('#btn-ai-settings').addEventListener('click', () => aiDialog.showModal());
  container.querySelector('#btn-close-ai-dialog').addEventListener('click', () => aiDialog.close());
  container.querySelector('#btn-clear-ai-key').addEventListener('click', () => {
    localStorage.removeItem(GEMINI_KEY_STORAGE);
    container.querySelector('#gemini-api-key-input').value = '';
    aiDialog.close();
    showToast('Đã xóa Gemini API Key.', 'info');
    renderAdminDashboard(container, admin);
  });
  container.querySelector('#ai-key-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = container.querySelector('#gemini-api-key-input').value.trim();
    if (val) localStorage.setItem(GEMINI_KEY_STORAGE, val);
    else localStorage.removeItem(GEMINI_KEY_STORAGE);
    aiDialog.close();
    showToast('Đã lưu cấu hình AI OCR!', 'success');
    renderAdminDashboard(container, admin);
  });

  const tabContainer = container.querySelector('#admin-tab-content');
  if (adminState.activeTab === 'exams') {
    renderExamsTab(tabContainer, exams, container, admin);
  } else if (adminState.activeTab === 'editor') {
    if (!adminState.editingExam) adminState.editingExam = createEmptyExamDraft();
    renderEditorTab(tabContainer, container, admin);
  } else {
    renderSubmissionsTab(tabContainer, exams, submissions, container, admin);
  }
}

function createEmptyExamDraft() {
  return {
    id: '',
    title: '',
    description: '',
    durationMinutes: 60,
    published: true,
    shuffleQuestions: false,
    showSolutionAfterSubmit: true,
    questions: []
  };
}

function renderExamsTab(tabContainer, exams, rootContainer, admin) {
  if (!exams.length) {
    tabContainer.innerHTML = `
      <div class="card" style="text-align:center; padding:2.5rem 1rem;">
        <h3>Chưa có đề thi nào</h3>
        <p class="muted">Hãy nhấn "+ Tạo / Import Đề Mới" để nhập đề từ file DOCX, PDF, JSON, CSV hoặc văn bản.</p>
      </div>
    `;
    return;
  }

  tabContainer.innerHTML = `
    <div class="stack">
      ${exams
        .map(
          (exam) => `
          <div class="card row-between" style="flex-wrap:wrap; gap:1rem;">
            <div style="flex:1; min-width:240px;">
              <div class="row" style="gap:0.5rem; align-items:center; flex-wrap:wrap;">
                <h3 style="margin:0;">${escapeHtml(exam.title || 'Đề chưa đặt tên')}</h3>
                <span class="badge" style="padding:0.15rem 0.55rem; border-radius:999px; font-size:0.75rem; background:${exam.published !== false ? '#dcfce7' : '#f1f5f9'}; color:${exam.published !== false ? '#166534' : '#475569'};">
                  ${exam.published !== false ? 'Đang mở thi' : 'Bản nháp'}
                </span>
              </div>
              <p class="muted" style="margin:0.35rem 0 0; font-size:0.9rem;">
                Số câu: <strong>${(exam.questions || []).length}</strong> ·
                Thời gian: <strong>${exam.durationMinutes || 60} phút</strong> ·
                Cập nhật: ${formatDateTime(exam.updatedAt || exam.createdAt)}
              </p>
            </div>
            <div class="row" style="gap:0.5rem; flex-wrap:wrap;">
              <button type="button" class="btn btn-outline" data-edit-exam="${escapeHtml(exam.id)}">✏️ Sửa / Duyệt câu hỏi</button>
              <button type="button" class="btn btn-outline" data-delete-exam="${escapeHtml(exam.id)}" style="color:#dc2626;">🗑️ Xóa</button>
            </div>
          </div>
        `
        )
        .join('')}
    </div>
  `;

  tabContainer.querySelectorAll('[data-edit-exam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const found = exams.find((x) => x.id === btn.dataset.editExam);
      if (found) {
        adminState.editingExam = structuredClone(found);
        adminState.pdfPages = [];
        adminState.activeTab = 'editor';
        renderAdminDashboard(rootContainer, admin);
      }
    });
  });

  tabContainer.querySelectorAll('[data-delete-exam]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.deleteExam;
      if (!confirm('Bạn có chắc chắn muốn xóa đề thi này không?')) return;
      try {
        await deleteExam(id);
        showToast('Đã xóa đề thi.', 'success');
        renderAdminDashboard(rootContainer, admin);
      } catch (err) {
        showToast(err.message || 'Lỗi khi xóa đề thi.', 'error');
      }
    });
  });
}

function renderEditorTab(tabContainer, rootContainer, admin) {
  const draft = adminState.editingExam;
  const hasApiKey = Boolean(localStorage.getItem(GEMINI_KEY_STORAGE));

  tabContainer.innerHTML = `
    <div class="stack">
      <div class="card stack">
        <div class="row-between" style="flex-wrap:wrap; gap:0.75rem;">
          <h2 style="margin:0; font-size:1.2rem;">${draft.id ? 'Chỉnh sửa Đề thi' : 'Tạo & Import Đề thi Mới'}</h2>
          <div class="row" style="gap:0.5rem;">
            <button type="button" class="btn btn-outline" id="btn-cancel-edit">Quay lại danh sách</button>
            <button type="button" class="btn btn-primary" id="btn-save-exam">💾 Lưu Đề Thi (${draft.questions.length} câu)</button>
          </div>
        </div>

        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:1rem;">
          <div class="field">
            <label for="exam-title">Tên đề thi *</label>
            <input type="text" id="exam-title" placeholder="VD: Đề luyện thi HSA Toán - Đề số 01" value="${escapeHtml(draft.title || '')}" required>
          </div>
          <div class="field">
            <label for="exam-duration">Thời gian làm bài (phút)</label>
            <input type="number" id="exam-duration" min="5" max="300" value="${Number(draft.durationMinutes) || 75}">
          </div>
          <div class="field">
            <label for="exam-status">Trạng thái</label>
            <select id="exam-status">
              <option value="true" ${draft.published !== false ? 'selected' : ''}>Công khai (Học sinh thấy ngay)</option>
              <option value="false" ${draft.published === false ? 'selected' : ''}>Bản nháp (Ẩn)</option>
            </select>
          </div>
          <div class="field">
            <label for="exam-show-solutions">Hiển thị đáp án sau nộp bài</label>
            <select id="exam-show-solutions">
              <option value="true" ${draft.showSolutionAfterSubmit !== false ? 'selected' : ''}>Hiện ngay sau khi nộp bài</option>
              <option value="false" ${draft.showSolutionAfterSubmit === false ? 'selected' : ''}>Chỉ Admin được phép xem</option>
            </select>
          </div>
        </div>

        <div class="field">
          <label for="exam-desc">Mô tả / Hướng dẫn làm bài</label>
          <input type="text" id="exam-desc" placeholder="VD: 50 câu (35 trắc nghiệm + 15 điền đáp án), hỗ trợ công thức LaTeX..." value="${escapeHtml(draft.description || '')}">
        </div>
      </div>

      <div class="card stack" style="background:#f8fafc; border:1px dashed #94a3b8;">
        <div class="row-between" style="flex-wrap:wrap; gap:0.5rem;">
          <div>
            <h3 style="margin:0; font-size:1.05rem;">📥 Import tự động từ File (DOCX, PDF, TXT, JSON, CSV) hoặc Google Docs</h3>
            <p class="muted" style="margin:0.2rem 0 0; font-size:0.85rem;">
              Chuyển đổi trực tiếp cây công thức Word OMML sang LaTeX <code>$...$</code>, lọc sạch chữ rác đồ thị TikZ và nén hình sang WebP.
            </p>
          </div>
          <span style="font-size:0.8rem; padding:0.25rem 0.6rem; border-radius:6px; background:${hasApiKey ? '#dbeafe' : '#fef3c7'}; color:${hasApiKey ? '#1e40af' : '#92400e'}; font-weight:600;">
            Chế độ PDF: ${hasApiKey ? '✨ AI Vision + Auto-Crop (Độ chính xác cao)' : '⚡ Local Spatial Masking (Chưa nhập API Key)'}
          </span>
        </div>

        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(260px, 1fr)); gap:1rem; align-items:end;">
          <div class="field" style="margin:0;">
            <label for="import-file-input">Chọn file đề thi (.docx, .pdf, .txt, .json, .csv)</label>
            <input type="file" id="import-file-input" accept=".docx,.pdf,.txt,.json,.csv">
          </div>

          <div class="row" style="gap:1.25rem; flex-wrap:wrap; font-size:0.86rem; color:#334155;">
            <label style="display:flex; align-items:center; gap:0.4rem; cursor:pointer;">
              <input type="checkbox" id="import-fast-mode" checked>
              <span>🧠 <strong>AI Vision toàn trang</strong> (Toán LaTeX + cắt đồ thị chính xác)</span>
            </label>
            <label style="display:flex; align-items:center; gap:0.4rem; cursor:pointer;">
              <input type="checkbox" id="import-skip-solution">
              <span>⏩ <strong>Bỏ qua Lời giải chi tiết</strong> (Tăng tốc ~2x khi chỉ cần lấy Đề & Đáp án)</span>
            </label>
          </div>
          <div class="field" style="margin:0;">
            <label for="import-gdoc-url">Hoặc dán link Google Docs (Bật quyền Xem công khai)</label>
            <div class="row" style="gap:0.4rem;">
              <input type="url" id="import-gdoc-url" placeholder="https://docs.google.com/document/d/...">
              <button type="button" class="btn btn-outline" id="btn-import-gdoc">Nạp Docs</button>
            </div>
          </div>
        </div>

        <div id="import-progress-box" style="display:none; padding:0.9rem 1rem; border-radius:10px; background:#ffffff; border:1px solid #bfdbfe; box-shadow:0 2px 8px rgba(37,99,235,0.08);">
          <div class="row-between" style="margin-bottom:0.45rem; gap:0.5rem;">
            <span id="import-progress-label" style="font-weight:600; font-size:0.9rem; color:#1e40af;">⏳ Đang chuẩn bị xử lý...</span>
            <span id="import-progress-pct" style="font-weight:800; font-size:0.9rem; color:#1d4ed8; font-variant-numeric:tabular-nums;">0%</span>
          </div>
          <div style="width:100%; height:10px; background:#e2e8f0; border-radius:999px; overflow:hidden;">
            <div id="import-progress-fill" style="width:0%; height:100%; background:#2563eb; border-radius:999px; transition:width 0.25s ease, background-color 0.25s ease;"></div>
          </div>
        </div>

        <details>
          <summary style="cursor:pointer; font-weight:600; font-size:0.9rem; color:#2563eb;">
            📋 Hoặc dán trực tiếp văn bản đề thi / Xem mẫu định dạng chuẩn
          </summary>
          <div class="stack" style="margin-top:0.75rem;">
            <textarea id="import-raw-textarea" rows="6" placeholder="Dán nội dung câu hỏi có chứa LaTeX $...$ vào đây..."></textarea>
            <div class="row" style="gap:0.5rem; flex-wrap:wrap;">
              <button type="button" class="btn btn-outline" id="btn-fill-sample">Điền đề mẫu 4 phần</button>
              <button type="button" class="btn btn-primary" id="btn-parse-raw-text">Phân tích văn bản</button>
            </div>
          </div>
        </details>
      </div>

      <div class="row-between" style="flex-wrap:wrap; gap:0.5rem;">
        <h3 style="margin:0;">Danh sách câu hỏi (${draft.questions.length} câu)</h3>
        <div class="row" style="gap:0.5rem; flex-wrap:wrap;">
          ${
            adminState.pdfPages.length
              ? `<span style="font-size:0.85rem; color:#059669; font-weight:600;">📄 Đã giữ ${adminState.pdfPages.length} trang PDF trong bộ nhớ để cắt hình</span>`
              : ''
          }
          <button type="button" class="btn btn-outline" id="btn-add-question">+ Thêm câu hỏi thủ công</button>
          ${
            draft.questions.length
              ? `<button type="button" class="btn btn-outline" id="btn-clear-questions" style="color:#dc2626;">Xóa hết câu hỏi</button>`
              : ''
          }
        </div>
      </div>

      <div id="staging-questions-list" class="stack"></div>
      ${
        draft.questions.length
          ? `<div class="card row-between" style="position:sticky; bottom:0.75rem; z-index:25; background:#ffffff; border:2px solid #bfdbfe; flex-wrap:wrap; gap:0.75rem;">
              <span class="muted" style="font-size:0.88rem;">Hoàn tất kiểm tra ${draft.questions.length} câu?</span>
              <button type="button" class="btn btn-primary" id="btn-save-exam-bottom">💾 Lưu Đề Thi (${draft.questions.length} câu)</button>
            </div>`
          : ''
      }
    </div>
  `;

  const syncHeaderFields = () => {
    draft.title = tabContainer.querySelector('#exam-title').value.trim();
    draft.durationMinutes = Math.max(1, Number(tabContainer.querySelector('#exam-duration').value) || 60);
    draft.published = tabContainer.querySelector('#exam-status').value === 'true';
    draft.showSolutionAfterSubmit = tabContainer.querySelector('#exam-show-solutions')?.value !== 'false';
    draft.description = tabContainer.querySelector('#exam-desc').value.trim();
  };

  ['#exam-title', '#exam-duration', '#exam-status', '#exam-show-solutions', '#exam-desc'].forEach((sel) => {
    tabContainer.querySelector(sel).addEventListener('change', syncHeaderFields);
  });

  tabContainer.querySelector('#btn-cancel-edit').addEventListener('click', () => {
    adminState.activeTab = 'exams';
    renderAdminDashboard(rootContainer, admin);
  });

  const progressBox = tabContainer.querySelector('#import-progress-box');
  const progressLabel = tabContainer.querySelector('#import-progress-label');
  const progressPct = tabContainer.querySelector('#import-progress-pct');
  const progressFill = tabContainer.querySelector('#import-progress-fill');

  const updateProgressBar = (msg, pct = 0) => {
    if (!msg) {
      progressBox.style.display = 'none';
      return;
    }
    const clamped = Math.min(100, Math.max(0, Math.round(Number(pct) || 0)));
    progressBox.style.display = 'block';
    progressLabel.textContent = clamped >= 100 ? `✅ ${msg}` : `⏳ ${msg}`;
    progressPct.textContent = `${clamped}%`;
    progressFill.style.width = `${clamped}%`;
    progressFill.style.backgroundColor = clamped >= 100 ? '#16a34a' : '#2563eb';
    progressLabel.style.color = clamped >= 100 ? '#15803d' : '#1e40af';
  };

  tabContainer.querySelector('#import-file-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    syncHeaderFields();
    e.target.disabled = true;
    addImportLeaveWarning(tabContainer, file.name);

    try {
      updateProgressBar(`Bắt đầu đọc file "${file.name}"...`, 3);
      const apiKey = localStorage.getItem(GEMINI_KEY_STORAGE) || '';
      const result = await parseQuizFile(file, {
        geminiApiKey: apiKey,
        fastMode: tabContainer.querySelector('#import-fast-mode')?.checked ?? true,
        skipExplanation: tabContainer.querySelector('#import-skip-solution')?.checked ?? false,
        onProgress: (statusText, pct) => updateProgressBar(statusText, pct)
      });

      if (Array.isArray(result?.warnings)) {
        result.warnings.forEach((warning) => showToast(warning, 'info'));
      }

      const importedQuestions = Array.isArray(result) ? result : result.questions || [];
      if (result?.pdfPages?.length) {
        adminState.pdfPages = result.pdfPages;
      }

      if (!importedQuestions.length) {
        showToast('Không tìm thấy câu hỏi hợp lệ trong file này.', 'error');
        updateProgressBar('', 0);
      } else {
        if (!draft.title) {
          draft.title = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
        }
        draft.questions.push(...importedQuestions);
        const meta = result?.meta || {};
        const missingNumbers = Array.isArray(meta.missingNumbers) ? meta.missingNumbers : [];
        if (missingNumbers.length) {
          updateProgressBar(
            `Đã nạp ${importedQuestions.length}/${meta.expectedCount || importedQuestions.length} câu. Còn thiếu: Câu ${missingNumbers.join(', ')}.`,
            100
          );
          showToast(
            `Đã import ${importedQuestions.length} câu. Còn thiếu Câu ${missingNumbers.join(', ')}; có thể kiểm tra/thêm tay.`,
            'info'
          );
        } else {
          updateProgressBar(`Hoàn tất 100%! Đã nạp xong ${importedQuestions.length} câu hỏi.`, 100);
          showToast(`Đã import xong ${importedQuestions.length} câu hỏi!`, 'success');
        }
        await new Promise((r) => setTimeout(r, 650));
        renderEditorTab(tabContainer, rootContainer, admin);
      }
    } catch (err) {
      console.error(err);
      showToast(err.message || 'Lỗi khi phân tích file đề thi.', 'error');
      updateProgressBar('', 0);
    } finally {
      removeImportLeaveWarning();
      e.target.disabled = false;
      e.target.value = '';
    }
  });

  tabContainer.querySelector('#btn-import-gdoc').addEventListener('click', async () => {
    const url = tabContainer.querySelector('#import-gdoc-url').value.trim();
    if (!url) return showToast('Vui lòng dán link Google Docs.', 'error');
    syncHeaderFields();
    addImportLeaveWarning(tabContainer, 'Google Docs');
    try {
      updateProgressBar('Đang kết nối tới Google Docs...', 15);
      const result = await parseGoogleDocsUrl(url, {
        geminiApiKey: localStorage.getItem(GEMINI_KEY_STORAGE) || '',
        skipExplanation: tabContainer.querySelector('#import-skip-solution')?.checked ?? false,
        onProgress: (msg, pct) => updateProgressBar(msg, pct)
      });
      const qs = Array.isArray(result) ? result : result.questions || [];
      if (!qs.length) {
        showToast('Không trích xuất được câu hỏi. Hãy kiểm tra quyền chia sẻ Công khai.', 'error');
        updateProgressBar('', 0);
      } else {
        draft.questions.push(...qs);
        updateProgressBar(`Hoàn tất 100%! Đã nạp ${qs.length} câu hỏi từ Google Docs.`, 100);
        showToast(`Đã nạp ${qs.length} câu hỏi từ Google Docs!`, 'success');
        await new Promise((r) => setTimeout(r, 600));
        renderEditorTab(tabContainer, rootContainer, admin);
      }
    } catch (err) {
      showToast(err.message || 'Không thể tải Google Docs.', 'error');
      updateProgressBar('', 0);
    } finally {
      removeImportLeaveWarning();
    }
  });

  tabContainer.querySelector('#btn-fill-sample').addEventListener('click', () => {
    tabContainer.querySelector('#import-raw-textarea').value = SAMPLE_QUIZ_TEXT;
  });

  tabContainer.querySelector('#btn-parse-raw-text').addEventListener('click', () => {
    const raw = tabContainer.querySelector('#import-raw-textarea').value.trim();
    if (!raw) return showToast('Vui lòng dán nội dung văn bản đề thi.', 'error');
    syncHeaderFields();
    const qs = parseQuizContent(raw, 'txt');
    if (!qs.length) {
      showToast('Không nhận diện được câu hỏi nào từ văn bản.', 'error');
      return;
    }
    draft.questions.push(...qs);
    showToast(`Đã thêm ${qs.length} câu hỏi từ văn bản!`, 'success');
    renderEditorTab(tabContainer, rootContainer, admin);
  });

  tabContainer.querySelector('#btn-add-question').addEventListener('click', () => {
    syncHeaderFields();
    draft.questions.push({
      id: `q_${Date.now()}`,
      type: 'multiple_choice',
      points: 1,
      text: 'Nhập nội dung câu hỏi (hỗ trợ công thức như $y = x^2$)...',
      options: ['$1$', '$2$', '$3$', '$4$'],
      correctAnswer: 'A',
      explanation: '',
      imageUrl: '',
      explanationImageUrl: ''
    });
    renderEditorTab(tabContainer, rootContainer, admin);
  });

  const clearBtn = tabContainer.querySelector('#btn-clear-questions');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      if (!confirm('Xóa toàn bộ câu hỏi đang có trong bản nháp này?')) return;
      syncHeaderFields();
      draft.questions = [];
      renderEditorTab(tabContainer, rootContainer, admin);
    });
  }

  tabContainer.querySelector('#btn-save-exam').addEventListener('click', async (e) => {
    syncHeaderFields();
    if (!draft.title) {
      showToast('Vui lòng nhập Tên đề thi trước khi lưu.', 'error');
      tabContainer.querySelector('#exam-title').focus();
      return;
    }
    if (!draft.questions.length) {
      showToast('Đề thi cần có ít nhất 1 câu hỏi.', 'error');
      return;
    }
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Đang lưu...';
    try {
      await saveExam(draft);
      showToast('Đã lưu đề thi thành công!', 'success');
      adminState.activeTab = 'exams';
      adminState.editingExam = null;
      adminState.pdfPages = [];
      await renderAdminDashboard(rootContainer, admin);
    } catch (err) {
      console.error(err);
      showToast(err.message || 'Lỗi khi lưu đề thi.', 'error');
      btn.disabled = false;
      btn.textContent = `💾 Lưu Đề Thi (${draft.questions.length} câu)`;
    }
  });

  const bottomSaveBtn = tabContainer.querySelector('#btn-save-exam-bottom');
  if (bottomSaveBtn) {
    bottomSaveBtn.addEventListener('click', () => {
      tabContainer.querySelector('#btn-save-exam').click();
    });
  }

  renderStagingQuestionCards(
    tabContainer.querySelector('#staging-questions-list'),
    draft,
    rootContainer,
    tabContainer,
    admin
  );
}

function renderStagingQuestionCards(listEl, draft, rootContainer, tabContainer, admin) {
  if (!draft.questions.length) {
    listEl.innerHTML = `
      <div class="card muted" style="text-align:center; padding:2rem;">
        Chưa có câu hỏi nào. Hãy tải lên file DOCX/PDF/JSON/CSV ở khung trên hoặc bấm "+ Thêm câu hỏi thủ công".
      </div>
    `;
    return;
  }

  const canCropPdf = adminState.pdfPages.length > 0;

  listEl.innerHTML = draft.questions
    .map((q, idx) => {
      const qType = q.type || 'multiple_choice';
      const safeImg = sanitizeImageUrl(q.imageUrl || '');
      const safeExpImg = sanitizeImageUrl(q.explanationImageUrl || '');
      const subItems =
        Array.isArray(q.subItems) && q.subItems.length === 4
          ? q.subItems
          : [
              { key: 'a', text: q.options?.[0] || '', correct: true },
              { key: 'b', text: q.options?.[1] || '', correct: false },
              { key: 'c', text: q.options?.[2] || '', correct: true },
              { key: 'd', text: q.options?.[3] || '', correct: false }
            ];

      return `
        <div class="card stack" data-q-index="${idx}" style="border-left:4px solid #2563eb;">
          <div class="row-between" style="flex-wrap:wrap; gap:0.5rem;">
            <div class="row" style="gap:0.5rem; align-items:center; flex-wrap:wrap;">
              <strong>Câu ${idx + 1}</strong>
              <select class="q-type-select" style="padding:0.25rem 0.5rem; border-radius:6px; border:1px solid #cbd5e1;">
                <option value="multiple_choice" ${qType === 'multiple_choice' ? 'selected' : ''}>Trắc nghiệm 4 lựa chọn (A/B/C/D)</option>
                <option value="true_false" ${qType === 'true_false' ? 'selected' : ''}>Đúng / Sai (a, b, c, d)</option>
                <option value="short_answer" ${qType === 'short_answer' ? 'selected' : ''}>Điền đáp án ngắn (HSA / THPT)</option>
                <option value="essay" ${qType === 'essay' ? 'selected' : ''}>Tự luận</option>
              </select>
              <label style="font-size:0.85rem;">Điểm:
                <input type="number" class="q-points-input" step="0.25" min="0.25" style="width:70px; padding:0.2rem 0.4rem;" value="${Number(q.points) || 1}">
              </label>
            </div>
            <div class="row" style="gap:0.4rem; flex-wrap:wrap;">
              ${
                canCropPdf
                  ? `<button type="button" class="btn btn-outline btn-crop-pdf" data-page="${q.sourcePage || 1}" style="font-size:0.82rem;">✂️ Cắt hình từ PDF</button>`
                  : ''
              }
              <label class="btn btn-outline" style="font-size:0.82rem; cursor:pointer; margin:0;">
                🖼️ Tải ảnh
                <input type="file" class="q-image-upload" accept="image/*" style="display:none;">
              </label>
              <button type="button" class="btn btn-outline btn-remove-q" style="color:#dc2626; font-size:0.82rem;">Xóa câu</button>
            </div>
          </div>

          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(280px, 1fr)); gap:1rem;">
            <div class="field" style="margin:0;">
              <label style="font-size:0.82rem;">Mã nguồn câu hỏi (LaTeX trong <code>$...$</code>, hỗ trợ Ctrl+V dán ảnh)</label>
              <textarea class="q-text-input" rows="4">${escapeHtml(q.text || q.questionText || '')}</textarea>
            </div>
            <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:0.75rem; overflow-x:auto;">
              <div style="font-size:0.75rem; font-weight:700; color:#64748b; text-transform:uppercase; margin-bottom:0.4rem;">Xem trước hiển thị Toán học</div>
              <div class="q-math-preview" style="line-height:1.6;"></div>
              ${
                safeImg
                  ? `<div style="margin-top:0.6rem; text-align:center;">
                      <img src="${safeImg}" alt="Hình câu ${idx + 1}" style="max-height:210px; max-width:100%; border-radius:6px; border:1px solid #cbd5e1; background:#fff; padding:4px;">
                      <div style="margin-top:0.25rem;">
                        <button type="button" class="btn btn-outline btn-clear-img" style="font-size:0.75rem; padding:0.15rem 0.5rem; color:#dc2626;">Gỡ hình ảnh</button>
                      </div>
                    </div>`
                  : ''
              }
            </div>
          </div>

          ${
            qType === 'multiple_choice'
              ? `<div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:0.6rem;">
                  ${['A', 'B', 'C', 'D']
                    .map((letter, optIdx) => {
                      const optVal = q.options?.[optIdx] ?? '';
                      const isCorrect = String(q.correctAnswer || 'A').toUpperCase() === letter;
                      return `
                        <div class="row" style="gap:0.4rem; align-items:center;">
                          <input type="radio" name="correct_${idx}" value="${letter}" class="q-mc-correct" ${isCorrect ? 'checked' : ''} title="Đáp án đúng">
                          <strong>${letter}.</strong>
                          <input type="text" class="q-mc-opt" data-opt-idx="${optIdx}" value="${escapeHtml(optVal)}" placeholder="Phương án ${letter} ($...$)" style="flex:1;">
                        </div>
                      `;
                    })
                    .join('')}
                </div>`
              : qType === 'true_false'
              ? `<div class="stack" style="gap:0.45rem;">
                  ${subItems
                    .map(
                      (item, sIdx) => `
                      <div class="row" style="gap:0.5rem; align-items:center;">
                        <strong>${item.key})</strong>
                        <input type="text" class="q-tf-text" data-sub-idx="${sIdx}" value="${escapeHtml(item.text)}" placeholder="Mệnh đề ${item.key}" style="flex:1;">
                        <select class="q-tf-correct" data-sub-idx="${sIdx}" style="width:95px; padding:0.25rem;">
                          <option value="true" ${item.correct ? 'selected' : ''}>Đúng</option>
                          <option value="false" ${!item.correct ? 'selected' : ''}>Sai</option>
                        </select>
                      </div>
                    `
                    )
                    .join('')}
                </div>`
              : qType === 'short_answer'
              ? `<div class="field" style="margin:0;">
                  <label style="font-size:0.85rem;">Đáp số chuẩn (ngăn cách cách viết tương đương bằng <code>|</code>, VD: <code>7/3 | 2,33</code>)</label>
                  <input type="text" class="q-short-correct" value="${escapeHtml(q.correctAnswer || '')}" placeholder="VD: -12">
                </div>`
              : `<p class="muted" style="margin:0; font-size:0.85rem;">Câu hỏi Tự luận: Học sinh trình bày lời giải, Giáo viên chấm điểm ở tab Bài nộp.</p>`
          }

          <details ${q.explanation || safeExpImg ? 'open' : ''} style="border-top:1px solid #e2e8f0; padding-top:0.65rem;">
            <summary style="cursor:pointer; font-size:0.88rem; color:#0f766e; font-weight:600;">💡 Lời giải chi tiết / Hướng dẫn chấm</summary>
            <div class="stack" style="margin-top:0.65rem;">
              <div class="row" style="gap:0.4rem; flex-wrap:wrap; justify-content:flex-end;">
                ${
                  canCropPdf
                    ? `<button type="button" class="btn btn-outline btn-crop-exp-pdf" data-page="${q.sourcePage || 1}" style="font-size:0.82rem;">✂️ Cắt hình lời giải từ PDF</button>`
                    : ''
                }
                <label class="btn btn-outline" style="font-size:0.82rem; cursor:pointer; margin:0;">
                  🖼️ Tải ảnh lời giải
                  <input type="file" class="q-exp-image-upload" accept="image/*" style="display:none;">
                </label>
              </div>
              <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(280px, 1fr)); gap:1rem;">
                <div class="field" style="margin:0;">
                  <label style="font-size:0.82rem;">Mã nguồn lời giải (LaTeX trong <code>$...$</code>, hỗ trợ Ctrl+V dán ảnh)</label>
                  <textarea class="q-exp-input" rows="4" placeholder="Nhập lời giải chi tiết có hỗ trợ LaTeX $...$">${escapeHtml(q.explanation || '')}</textarea>
                </div>
                <div style="background:#f0fdf4; border:1px solid #bbf7d0; border-radius:8px; padding:0.75rem; overflow-x:auto;">
                  <div style="font-size:0.75rem; font-weight:700; color:#15803d; text-transform:uppercase; margin-bottom:0.4rem;">Xem trước hiển thị Lời giải</div>
                  <div class="q-exp-preview" style="line-height:1.6;"></div>
                  ${
                    safeExpImg
                      ? `<div style="margin-top:0.6rem; text-align:center;">
                          <img src="${safeExpImg}" alt="Hình lời giải câu ${idx + 1}" style="max-height:210px; max-width:100%; border-radius:6px; border:1px solid #86efac; background:#fff; padding:4px;">
                          <button type="button" class="btn btn-outline btn-clear-exp-img" style="display:block; margin:0.25rem auto 0; font-size:0.75rem; padding:0.15rem 0.5rem; color:#dc2626;">Gỡ hình ảnh lời giải</button>
                        </div>`
                      : ''
                  }
                </div>
              </div>
            </div>
          </details>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('[data-q-index]').forEach((cardEl) => {
    const idx = Number(cardEl.dataset.qIndex);
    const q = draft.questions[idx];
    const previewEl = cardEl.querySelector('.q-math-preview');
    const textInput = cardEl.querySelector('.q-text-input');

    const updateMathPreview = () => {
      const currentText = q.text || q.questionText || '';
      let previewHtml = `<div>${formatRichQuestionHtml(currentText)}</div>`;
      if ((q.type || 'multiple_choice') === 'multiple_choice' && Array.isArray(q.options)) {
        previewHtml += `<div style="margin-top:0.5rem; display:grid; grid-template-columns:1fr 1fr; gap:0.25rem 0.75rem; font-size:0.9rem;">
          ${['A', 'B', 'C', 'D']
            .map((L, i) => `<div><strong>${L}.</strong> ${formatRichQuestionHtml(q.options[i] || '')}</div>`)
            .join('')}
        </div>`;
      }
      previewEl.innerHTML = previewHtml;
      renderMath(previewEl);
    };
    updateMathPreview();

    textInput.addEventListener('input', () => {
      q.text = textInput.value;
      delete q.questionText;
      updateMathPreview();
    });

    textInput.addEventListener('paste', async (e) => {
      const items = e.clipboardData?.items || [];
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          e.preventDefault();
          const blob = item.getAsFile();
          if (blob) {
            q.imageUrl = await compressImageToWebp(blob, 900, 0.85);
            showToast(`Đã dán hình minh họa vào Câu ${idx + 1}!`, 'success');
            renderStagingQuestionCards(listEl, draft, rootContainer, tabContainer, admin);
          }
          break;
        }
      }
    });

    cardEl.querySelector('.q-type-select').addEventListener('change', (e) => {
      q.type = e.target.value;
      if (q.type === 'multiple_choice' && (!Array.isArray(q.options) || q.options.length < 4)) {
        q.options = ['', '', '', ''];
        q.correctAnswer = 'A';
      } else if (q.type === 'true_false' && !Array.isArray(q.subItems)) {
        q.subItems = [
          { key: 'a', text: q.options?.[0] || '', correct: true },
          { key: 'b', text: q.options?.[1] || '', correct: false },
          { key: 'c', text: q.options?.[2] || '', correct: true },
          { key: 'd', text: q.options?.[3] || '', correct: false }
        ];
      }
      renderStagingQuestionCards(listEl, draft, rootContainer, tabContainer, admin);
    });

    cardEl.querySelector('.q-points-input').addEventListener('change', (e) => {
      q.points = Math.max(0.1, Number(e.target.value) || 1);
    });

    cardEl.querySelectorAll('.q-mc-opt').forEach((optInput) => {
      optInput.addEventListener('input', () => {
        if (!Array.isArray(q.options)) q.options = ['', '', '', ''];
        q.options[Number(optInput.dataset.optIdx)] = optInput.value;
        updateMathPreview();
      });
    });

    cardEl.querySelectorAll('.q-mc-correct').forEach((radio) => {
      radio.addEventListener('change', () => {
        if (radio.checked) q.correctAnswer = radio.value;
      });
    });

    cardEl.querySelectorAll('.q-tf-text').forEach((tfIn) => {
      tfIn.addEventListener('input', () => {
        q.subItems[Number(tfIn.dataset.subIdx)].text = tfIn.value;
      });
    });

    cardEl.querySelectorAll('.q-tf-correct').forEach((tfSel) => {
      tfSel.addEventListener('change', () => {
        q.subItems[Number(tfSel.dataset.subIdx)].correct = tfSel.value === 'true';
      });
    });

    const shortInput = cardEl.querySelector('.q-short-correct');
    if (shortInput) {
      shortInput.addEventListener('input', () => {
        q.correctAnswer = shortInput.value.trim();
      });
    }

    const expPreviewEl = cardEl.querySelector('.q-exp-preview');
    const expInput = cardEl.querySelector('.q-exp-input');
    const updateExpPreview = () => {
      if (!expPreviewEl) return;
      expPreviewEl.innerHTML = q.explanation
        ? formatRichQuestionHtml(q.explanation)
        : '<span class="muted" style="font-size:0.85rem;">Chưa có nội dung lời giải.</span>';
      renderMath(expPreviewEl);
    };
    updateExpPreview();
    expInput.addEventListener('input', (e) => {
      q.explanation = e.target.value;
      updateExpPreview();
    });
    expInput.addEventListener('paste', async (e) => {
      for (const item of e.clipboardData?.items || []) {
        if (item.type.startsWith('image/')) {
          e.preventDefault();
          const blob = item.getAsFile();
          if (blob) {
            q.explanationImageUrl = await compressImageToWebp(blob, 900, 0.85);
            showToast(`Đã dán hình minh họa lời giải vào Câu ${idx + 1}!`, 'success');
            renderStagingQuestionCards(listEl, draft, rootContainer, tabContainer, admin);
          }
          break;
        }
      }
    });

    const expUpload = cardEl.querySelector('.q-exp-image-upload');
    expUpload?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      q.explanationImageUrl = await compressImageToWebp(file, 900, 0.85);
      renderStagingQuestionCards(listEl, draft, rootContainer, tabContainer, admin);
    });

    cardEl.querySelector('.btn-clear-exp-img')?.addEventListener('click', () => {
      q.explanationImageUrl = '';
      renderStagingQuestionCards(listEl, draft, rootContainer, tabContainer, admin);
    });

    const cropExpBtn = cardEl.querySelector('.btn-crop-exp-pdf');
    cropExpBtn?.addEventListener('click', () => {
      openPdfCropperModal(rootContainer, Number(cropExpBtn.dataset.page) || 1, (croppedDataUrl) => {
        q.explanationImageUrl = croppedDataUrl;
        showToast(`Đã cập nhật hình cắt lời giải từ PDF cho Câu ${idx + 1}!`, 'success');
        renderStagingQuestionCards(listEl, draft, rootContainer, tabContainer, admin);
      });
    });

    cardEl.querySelector('.q-image-upload').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      q.imageUrl = await compressImageToWebp(file, 900, 0.85);
      renderStagingQuestionCards(listEl, draft, rootContainer, tabContainer, admin);
    });

    const clearImgBtn = cardEl.querySelector('.btn-clear-img');
    if (clearImgBtn) {
      clearImgBtn.addEventListener('click', () => {
        q.imageUrl = '';
        renderStagingQuestionCards(listEl, draft, rootContainer, tabContainer, admin);
      });
    }

    const cropBtn = cardEl.querySelector('.btn-crop-pdf');
    if (cropBtn) {
      cropBtn.addEventListener('click', () => {
        openPdfCropperModal(rootContainer, Number(cropBtn.dataset.page) || 1, (croppedDataUrl) => {
          q.imageUrl = croppedDataUrl;
          showToast(`Đã cập nhật hình cắt từ PDF cho Câu ${idx + 1}!`, 'success');
          renderStagingQuestionCards(listEl, draft, rootContainer, tabContainer, admin);
        });
      });
    }

    cardEl.querySelector('.btn-remove-q').addEventListener('click', () => {
      draft.questions.splice(idx, 1);
      renderEditorTab(tabContainer, rootContainer, admin);
    });
  });
}

function openPdfCropperModal(rootContainer, initialPageNum, onCropped) {
  const dialog = rootContainer.querySelector('#pdf-crop-dialog');
  const pageSelect = dialog.querySelector('#pdf-crop-page-select');
  const displayCanvas = dialog.querySelector('#pdf-crop-canvas');
  const boxEl = dialog.querySelector('#pdf-crop-box');
  const wrapper = dialog.querySelector('#pdf-crop-wrapper');
  const confirmBtn = dialog.querySelector('#btn-confirm-crop');
  const cancelBtn = dialog.querySelector('#btn-cancel-crop');

  if (!adminState.pdfPages.length) return;

  pageSelect.innerHTML = adminState.pdfPages
    .map(
      (p) =>
        `<option value="${p.pageNumber}" ${p.pageNumber === initialPageNum ? 'selected' : ''}>Trang ${p.pageNumber}</option>`
    )
    .join('');

  let activeSourceCanvas = null;
  let selectionNorm = null;
  let isDragging = false;
  let startX = 0;
  let startY = 0;

  const drawSelectedPage = async (pageNum) => {
    confirmBtn.disabled = true;
    const found =
      adminState.pdfPages.find((p) => p.pageNumber === pageNum) || adminState.pdfPages[0];
    if (!found.canvas && typeof found.getCanvas === 'function') {
      found.canvas = await found.getCanvas();
    }
    activeSourceCanvas = found.canvas;
    if (!activeSourceCanvas) return;
    displayCanvas.width = activeSourceCanvas.width;
    displayCanvas.height = activeSourceCanvas.height;
    displayCanvas.getContext('2d').drawImage(activeSourceCanvas, 0, 0);
    boxEl.style.display = 'none';
    selectionNorm = null;
    confirmBtn.disabled = true;
  };

  drawSelectedPage(initialPageNum);
  pageSelect.onchange = () => drawSelectedPage(Number(pageSelect.value));

  const getRelCoords = (clientX, clientY) => {
    const rect = displayCanvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(rect.width, clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, clientY - rect.top)),
      w: rect.width,
      h: rect.height
    };
  };

  wrapper.onpointerdown = (e) => {
    e.preventDefault();
    wrapper.setPointerCapture(e.pointerId);
    const pos = getRelCoords(e.clientX, e.clientY);
    isDragging = true;
    startX = pos.x;
    startY = pos.y;
    boxEl.style.left = `${startX}px`;
    boxEl.style.top = `${startY}px`;
    boxEl.style.width = '0px';
    boxEl.style.height = '0px';
    boxEl.style.display = 'block';
  };

  wrapper.onpointermove = (e) => {
    if (!isDragging) return;
    const pos = getRelCoords(e.clientX, e.clientY);
    const x1 = Math.min(startX, pos.x);
    const y1 = Math.min(startY, pos.y);
    const x2 = Math.max(startX, pos.x);
    const y2 = Math.max(startY, pos.y);

    boxEl.style.left = `${x1}px`;
    boxEl.style.top = `${y1}px`;
    boxEl.style.width = `${x2 - x1}px`;
    boxEl.style.height = `${y2 - y1}px`;

    if (x2 - x1 > 12 && y2 - y1 > 12) {
      selectionNorm = [
        Math.round((y1 / pos.h) * 1000),
        Math.round((x1 / pos.w) * 1000),
        Math.round((y2 / pos.h) * 1000),
        Math.round((x2 / pos.w) * 1000)
      ];
      confirmBtn.disabled = false;
    }
  };

  wrapper.onpointerup = () => {
    isDragging = false;
  };

  cancelBtn.onclick = () => dialog.close();
  confirmBtn.onclick = () => {
    if (activeSourceCanvas && selectionNorm) {
      const dataUrl = cropCanvasRegion(activeSourceCanvas, selectionNorm, 6);
      if (dataUrl) onCropped(dataUrl);
    }
    dialog.close();
  };

  enableDialogBackdropClose(dialog);
  dialog.showModal();
}

function renderSubmissionsTab(tabContainer, exams, submissions, rootContainer, admin) {
  const filtered =
    adminState.submissionFilterExamId === 'all'
      ? submissions
      : submissions.filter((s) => s.examId === adminState.submissionFilterExamId);

  tabContainer.innerHTML = `
    <div class="stack">
      <div class="card row-between" style="flex-wrap:wrap; gap:0.75rem;">
        <div class="row" style="gap:0.5rem; align-items:center;">
          <label for="sub-exam-filter" style="font-weight:600;">Lọc theo đề:</label>
          <select id="sub-exam-filter" style="padding:0.4rem 0.7rem; border-radius:6px; border:1px solid #cbd5e1;">
            <option value="all">Tất cả đề thi (${submissions.length})</option>
            ${exams
              .map(
                (ex) =>
                  `<option value="${escapeHtml(ex.id)}" ${adminState.submissionFilterExamId === ex.id ? 'selected' : ''}>${escapeHtml(ex.title)}</option>`
              )
              .join('')}
          </select>
        </div>
      </div>

      ${
        !filtered.length
          ? `<div class="card muted" style="text-align:center; padding:2rem;">Chưa có bài nộp nào cho bộ lọc này.</div>`
          : filtered
              .map((sub) => {
                const exam = exams.find((e) => e.id === sub.examId);
                return `
                  <div class="card stack" data-sub-id="${escapeHtml(sub.id)}">
                    <div class="row-between" style="flex-wrap:wrap; gap:0.5rem;">
                      <div>
                        <strong>${escapeHtml(sub.studentName || 'Học sinh ẩn danh')}</strong>
                        ${sub.studentClass ? `<span class="muted">(${escapeHtml(sub.studentClass)})</span>` : ''} ·
                        <span style="color:#2563eb; font-weight:600;">${escapeHtml(sub.examTitle || exam?.title || 'Đề thi')}</span>
                        <div class="muted" style="font-size:0.85rem; margin-top:0.2rem;">
                          Nộp lúc: ${formatDateTime(sub.submittedAt)} · Thời gian làm: ${formatDuration(sub.durationSeconds || 0)}
                        </div>
                      </div>
                      <div class="row" style="gap:0.6rem; align-items:center;">
                        <span style="font-size:1.15rem; font-weight:800; color:#16a34a;">
                          ${Number(sub.totalScore ?? sub.score ?? 0).toFixed(2)} / ${Number(sub.maxScore || 10).toFixed(2)} đ
                        </span>
                        <button type="button" class="btn btn-outline btn-delete-sub" data-id="${escapeHtml(sub.id)}" style="color:#dc2626;">Xóa</button>
                      </div>
                    </div>

                    ${
                      exam
                        ? `<details>
                            <summary style="cursor:pointer; font-weight:600; font-size:0.9rem; color:#2563eb;">Xem chi tiết bài làm & Chấm tự luận</summary>
                            <div class="stack sub-detail-math" style="margin-top:0.75rem; padding-top:0.75rem; border-top:1px solid #e2e8f0;">
                              ${(exam.questions || [])
                                .map((q, qIdx) => {
                                  const ans = sub.answers?.[q.id] ?? sub.answers?.[qIdx] ?? '';
                                  const autoRes = gradeQuestion(q, ans);
                                  const manualPts = sub.manualScores?.[q.id];
                                  const awarded = manualPts !== undefined ? Number(manualPts) : autoRes.earnedPoints;
                                  return `
                                    <div style="padding:0.65rem; background:#f8fafc; border-radius:8px; border:1px solid #e2e8f0;">
                                      <div class="row-between" style="gap:0.5rem; flex-wrap:wrap;">
                                        <strong>Câu ${qIdx + 1}:</strong>
                                        ${
                                          q.type === 'essay'
                                            ? `<div class="row" style="gap:0.4rem; align-items:center;">
                                                <label style="font-size:0.82rem;">Điểm tự luận (tối đa ${q.points || 1}):</label>
                                                <input type="number" class="essay-grade-input" data-q-id="${escapeHtml(q.id)}" step="0.25" min="0" max="${q.points || 10}" value="${awarded}" style="width:72px; padding:0.2rem 0.4rem;">
                                              </div>`
                                            : `<span style="font-size:0.85rem; font-weight:600; color:${awarded > 0 ? '#16a34a' : '#dc2626'};">${awarded} / ${q.points || 1} đ</span>`
                                        }
                                      </div>
                                      <div style="margin-top:0.3rem;">${formatRichQuestionHtml(q.text || q.questionText || '')}</div>
                                      <div style="margin-top:0.35rem; font-size:0.9rem; color:#334155;">
                                        <strong>Bài làm:</strong> ${escapeHtml(typeof ans === 'object' ? JSON.stringify(ans) : String(ans || '(Bỏ trống)'))}
                                      </div>
                                    </div>
                                  `;
                                })
                                .join('')}
                              <div class="row" style="justify-content:flex-end;">
                                <button type="button" class="btn btn-primary btn-save-grade" data-sub-id="${escapeHtml(sub.id)}">Lưu điểm chấm</button>
                              </div>
                            </div>
                          </details>`
                        : ''
                    }
                  </div>
                `;
              })
              .join('')
      }
    </div>
  `;

  renderMath(tabContainer);

  tabContainer.querySelector('#sub-exam-filter').addEventListener('change', (e) => {
    adminState.submissionFilterExamId = e.target.value;
    renderSubmissionsTab(tabContainer, exams, submissions, rootContainer, admin);
  });

  tabContainer.querySelectorAll('.btn-delete-sub').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Xóa bài nộp này?')) return;
      await deleteSubmission(btn.dataset.id);
      showToast('Đã xóa bài nộp.', 'info');
      renderAdminDashboard(rootContainer, admin);
    });
  });

  tabContainer.querySelectorAll('.btn-save-grade').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const subId = btn.dataset.subId;
      const sub = submissions.find((s) => s.id === subId);
      const exam = exams.find((e) => e.id === sub?.examId);
      if (!sub || !exam) return;

      const card = btn.closest('[data-sub-id]');
      const manualScores = { ...(sub.manualScores || {}) };
      card.querySelectorAll('.essay-grade-input').forEach((inp) => {
        manualScores[inp.dataset.qId] = Math.max(0, Number(inp.value) || 0);
      });

      let newTotal = 0;
      (exam.questions || []).forEach((q, qIdx) => {
        if (manualScores[q.id] !== undefined) {
          newTotal += Number(manualScores[q.id]);
        } else {
          const ans = sub.answers?.[q.id] ?? sub.answers?.[qIdx];
          newTotal += gradeQuestion(q, ans).earnedPoints;
        }
      });

      await updateSubmissionGrade(subId, { manualScores, totalScore: newTotal, score: newTotal });
      showToast('Đã cập nhật điểm tự luận!', 'success');
      renderAdminDashboard(rootContainer, admin);
    });
  });
}
