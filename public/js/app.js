import { initBackend, isCloudMode } from './store.js';
import { renderStudentPortal } from './student-view.js';
import { renderAdminPortal } from './admin-view.js';

export const APP_VERSION = '1.1.10';

async function bootstrap() {
  const modePill = document.getElementById('backend-mode-pill');
  const versionPill = document.getElementById('app-version-pill');
  const mainEl = document.getElementById('app-main');
  const navStudent = document.getElementById('nav-student');
  const navAdmin = document.getElementById('nav-admin');

  await initBackend();
  if (versionPill) versionPill.textContent = `v${APP_VERSION}`;

  if (isCloudMode()) {
    modePill.textContent = '☁️ Firebase Cloud (Live)';
    modePill.classList.add('is-cloud');
  } else {
    modePill.textContent = '🧪 Demo Cục Bộ';
  }

  async function route() {
    const params = new URLSearchParams(window.location.search);
    const mode = params.get('mode');
    const examId = params.get('exam');
    const hash = window.location.hash || '';

    if (mode === 'admin' || hash.startsWith('#admin')) {
      navAdmin.classList.add('btn-primary');
      navStudent.classList.remove('btn-primary');
      await renderAdminPortal(mainEl);
    } else {
      navStudent.classList.add('btn-primary');
      navAdmin.classList.remove('btn-primary');
      await renderStudentPortal(mainEl, examId);
    }
  }

  navStudent.addEventListener('click', (e) => {
    e.preventDefault();
    window.history.pushState({}, '', '?');
    route();
  });

  navAdmin.addEventListener('click', (e) => {
    e.preventDefault();
    window.history.pushState({}, '', '?mode=admin');
    route();
  });

  window.addEventListener('popstate', route);
  window.addEventListener('hashchange', route);
  await route();
}

bootstrap();
