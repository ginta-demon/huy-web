import { initBackend, isCloudMode } from './store.js';
import { renderStudentPortal } from './student-view.js';
import { renderAdminPortal } from './admin-view.js';
import { escapeHtml } from './ui-helpers.js';

export const APP_VERSION = '1.1.13';

function getMainContainer() {
  return (
    document.getElementById('app') ||
    document.getElementById('main-content') ||
    document.querySelector('main')
  );
}

function syncModeBadge() {
  const pill = document.getElementById('mode-pill');
  if (!pill) return;
  if (isCloudMode()) {
    pill.textContent = '☁️ Cloud (Firebase)';
    pill.classList.add('is-cloud');
  } else {
    pill.textContent = '💻 Cục bộ (Demo)';
    pill.classList.remove('is-cloud');
  }
}

async function handleRoute() {
  const appContainer = getMainContainer();
  if (!appContainer) return;

  const hash = window.location.hash || '#student';
  const navStudent = document.getElementById('nav-student');
  const navAdmin = document.getElementById('nav-admin');

  const isAdminRoute = hash.startsWith('#admin');

  if (navStudent && navAdmin) {
    navAdmin.classList.toggle('btn-primary', isAdminRoute);
    navAdmin.classList.toggle('btn-outline', !isAdminRoute);
    navStudent.classList.toggle('btn-primary', !isAdminRoute);
    navStudent.classList.toggle('btn-outline', isAdminRoute);
  }

  try {
    if (isAdminRoute) {
      await renderAdminPortal(appContainer);
    } else {
      await renderStudentPortal(appContainer);
    }
  } catch (err) {
    console.error('Lỗi khi hiển thị giao diện:', err);
    appContainer.innerHTML = `
      <div class="card stack">
        <h2 style="color:var(--danger, #dc2626);">Đã xảy ra lỗi khi tải trang</h2>
        <p class="muted">${escapeHtml(err?.message || String(err))}</p>
      </div>
    `;
  }
}

async function bootstrap() {
  const appContainer = getMainContainer();
  if (appContainer) {
    appContainer.innerHTML = '<div class="card"><p class="muted">Đang khởi tạo kết nối hệ thống...</p></div>';
  }

  await initBackend();
  syncModeBadge();
  const versionPill = document.getElementById('app-version-pill');
  if (versionPill) versionPill.textContent = `v${APP_VERSION}`;
  await handleRoute();
}

window.addEventListener('hashchange', handleRoute);
if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
