export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderPromptHtml(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const blocks = [];
  let i = 0;

  const renderInlineImages = (value) =>
    escapeHtml(value).replace(
      /!\[([^\]]*)\]\((https?:\/\/[^)\s]+|data:image\/[^)\s]+)\)/gi,
      (_match, alt, url) =>
        `<figure class="question-figure"><img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" loading="lazy"></figure>`
    );

  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i++;
      continue;
    }

    const markdownRows = [];
    if (/^\|.*\|$/.test(line)) {
      while (i < lines.length && /^\|.*\|$/.test(lines[i].trim())) {
        markdownRows.push(lines[i].trim());
        i++;
      }
      if (markdownRows.length >= 2) {
        const parseRow = (row) =>
          row
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((cell) => cell.trim());
        const header = parseRow(markdownRows[0]);
        const separator = parseRow(markdownRows[1]).every((cell) => /^:?-+:?$/.test(cell));
        if (separator) {
          const body = markdownRows.slice(2).map(parseRow);
          blocks.push(
            `<div class="table-wrapper"><table class="data-table question-table"><thead><tr>${header
              .map((cell) => `<th>${escapeHtml(cell)}</th>`)
              .join('')}</tr></thead><tbody>${body
              .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`)
              .join('')}</tbody></table></div>`
          );
          continue;
        }
      }
      i--;
    }

    const pipeRows = [];
    if (/^-\s*.+:\s*.+/.test(line)) {
      const keyValueStart = i;
      while (i < lines.length) {
        const row = lines[i].trim().match(/^-\s*(.+?):\s*(.*)$/);
        if (!row) break;
        const values = row[2].split('|').map((cell) => cell.trim()).filter(Boolean);
        if (values.length < 2) break;
        pipeRows.push([row[1].trim(), values]);
        i++;
      }
      if (pipeRows.length >= 2) {
        const columnCount = pipeRows[0][1].length;
        const consistent = pipeRows.every((row) => row[1].length === columnCount);
        if (consistent) {
          blocks.push(
            `<div class="table-wrapper"><table class="data-table question-table"><tbody>${pipeRows
              .map(
                (row) =>
                  `<tr><th scope="row">${escapeHtml(row[0])}</th>${row[1]
                    .map((cell) => `<td>${escapeHtml(cell)}</td>`)
                    .join('')}</tr>`
              )
              .join('')}</tbody></table></div>`
          );
          continue;
        }
      }
      i = keyValueStart;
    }

    if (/^<img\b/i.test(line)) {
      const safe = line.match(/src=["'](https?:\/\/[^"']+|data:image\/[^"']+)["']/i);
      if (safe) {
        const alt = line.match(/alt=["']([^"']*)["']/i)?.[1] || 'Hình minh họa';
        blocks.push(
          `<figure class="question-figure"><img src="${escapeHtml(safe[1])}" alt="${escapeHtml(alt)}" loading="lazy"></figure>`
        );
        i++;
        continue;
      }
    }

    if (/!\[[^\]]*\]\((?:https?:\/\/|data:image\/)/i.test(line)) {
      blocks.push(`<div>${renderInlineImages(line)}</div>`);
      i++;
      continue;
    }

    if (line.startsWith('- ')) {
      blocks.push(`<div style="margin-block:0.25rem;">${escapeHtml(line.replace(/^-\s*/, '• '))}</div>`);
    } else {
      blocks.push(`<div style="white-space:pre-line;">${escapeHtml(line)}</div>`);
    }
    i++;
  }

  return blocks.join('');
}

export function renderMath(root) {
  if (!root || typeof window.renderMathInElement !== 'function') return;
  try {
    window.renderMathInElement(root, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '$', right: '$', display: false },
        { left: '\\(', right: '\\)', display: false },
        { left: '\\[', right: '\\]', display: true }
      ],
      throwOnError: false
    });
  } catch {
    // ignore KaTeX rendering errors on malformed user input
  }
}

export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function formatDateTime(iso) {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      dateStyle: 'short',
      timeStyle: 'short'
    }).format(new Date(iso));
  } catch {
    return String(iso);
  }
}

export function showToast(message) {
  let region = document.getElementById('app-toast-region');
  if (!region) {
    region = document.createElement('div');
    region.id = 'app-toast-region';
    region.setAttribute('aria-live', 'polite');
    region.style.cssText =
      'position:fixed;bottom:1.25rem;right:1.25rem;z-index:50;display:flex;flex-direction:column;gap:0.5rem;max-width:min(360px,calc(100vw - 2rem));';
    document.body.append(region);
  }
  const item = document.createElement('div');
  item.className = 'alert alert-info';
  item.style.boxShadow = '0 8px 24px rgb(15 23 42 / 0.15)';
  item.textContent = message;
  region.append(item);
  setTimeout(() => item.remove(), 3500);
}

/**
 * Syncs aria-invalid and aria-describedby with :user-invalid (and adds fallback
 * classes when :user-invalid is unsupported), per modern-web-guidance.
 */
export function initFormValidation(form) {
  if (!form) return;
  const supportsUserInvalid = CSS.supports('selector(:user-invalid)');
  const dirtyState = new WeakMap();

  const linkError = (el, shown) => {
    const errorId = el.dataset.error;
    if (!errorId) return;
    const ids = (el.getAttribute('aria-describedby') || '')
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
    else el.removeAttribute('aria-describedby');
  };

  const syncField = (el) => {
    if (!el.matches?.('input, select, textarea')) return;
    let invalid = false;
    if (supportsUserInvalid) {
      invalid = el.matches(':user-invalid');
    } else {
      const st = dirtyState.get(el);
      if (st?.hasBlurred) invalid = !el.validity.valid;
      el.classList.toggle('user-invalid-fallback', invalid);
      el.classList.toggle('user-valid-fallback', Boolean(st?.hasBlurred && el.validity.valid));
    }
    el.setAttribute('aria-invalid', invalid ? 'true' : 'false');
    linkError(el, invalid);
  };

  form.querySelectorAll('input, select, textarea').forEach((el) => {
    el.setAttribute('aria-invalid', 'false');
  });

  form.addEventListener(
    'blur',
    (e) => {
      const el = e.target;
      if (!el.matches?.('input, select, textarea')) return;
      const st = dirtyState.get(el) || { hasInteracted: false, hasBlurred: false };
      st.hasBlurred = true;
      dirtyState.set(el, st);
      syncField(el);
    },
    true
  );

  form.addEventListener('input', (e) => {
    const el = e.target;
    if (!el.matches?.('input, select, textarea')) return;
    const st = dirtyState.get(el) || { hasInteracted: false, hasBlurred: false };
    st.hasInteracted = true;
    dirtyState.set(el, st);
    if (el.getAttribute('aria-invalid') === 'true' || st.hasBlurred) {
      syncField(el);
    }
  });

  form.addEventListener(
    'invalid',
    (e) => {
      const el = e.target;
      dirtyState.set(el, { hasInteracted: true, hasBlurred: true });
      syncField(el);
    },
    true
  );
}

/**
 * Fallback for <dialog closedby="any"> on browsers without closedBy support.
 */
export function enableDialogBackdropClose(dialog) {
  if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  dialog.addEventListener('pointerdown', (e) => {
    pressedOutside = outside(e);
  });
  dialog.addEventListener('pointerup', (e) => {
    if (pressedOutside && outside(e)) dialog.close();
  });
}
