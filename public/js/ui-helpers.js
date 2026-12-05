export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const MATH_UNICODE_MAP = [
  ['−', '\\\\-'],
  ['∞', '\\infty'],
  ['≠', '\\neq'],
  ['≤', '\\le'],
  ['≥', '\\ge'],
  ['±', '\\pm'],
  ['≈', '\\approx'],
  ['×', '\\times'],
  ['÷', '\\div'],
  ['π', '\\pi'],
  ['α', '\\alpha'],
  ['β', '\\beta'],
  ['γ', '\\gamma'],
  ['δ', '\\delta'],
  ['θ', '\\theta'],
  ['ω', '\\omega'],
  ['Δ', '\\Delta'],
  ['Ω', '\\Omega'],
  ['∈', '\\in'],
  ['∉', '\\notin'],
  ['⊂', '\\subset'],
  ['∪', '\\cup'],
  ['∩', '\\cap'],
  ['∀', '\\forall'],
  ['∃', '\\exists'],
  ['ℝ', '\\mathbb{R}'],
  ['ℕ', '\\mathbb{N}'],
  ['ℤ', '\\mathbb{Z}'],
  ['⊥', '\\perp'],
  ['→', '\\to'],
  ['⇒', '\\Rightarrow'],
  ['⇔', '\\Leftrightarrow'],
  ['∫', '\\int'],
  ['∑', '\\sum'],
  ['√', '\\sqrt']
];

export function normalizeMathText(input) {
  let text = String(input || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\r/g, '')
    .replace(/\u2212/g, '−');

  return text.split(/(\$\$[\s\S]*?\$\$|\$[^$\n]+?\$)/g).map((part) => {
    if (!part.startsWith('$')) {
      return MATH_UNICODE_MAP.reduce(
        (value, [symbol, command]) =>
          value.replaceAll(symbol, symbol === '√' ? '$\\sqrt{}$' : `$${command}$`),
        part
      );
    }

    const display = part.startsWith('$$');
    const inner = display ? part.slice(2, -2) : part.slice(1, -1);
    if (!display && /[À-ỹ]/.test(inner) && !inner.includes('\\text{')) return inner;
    const normalized = MATH_UNICODE_MAP.reduce(
      (value, [symbol, command]) => value.replaceAll(symbol, ` ${command} `),
      inner
    )
      .replace(/\\sqrt(?!\s*(?:\{|\[|[A-Za-z0-9\\]))/g, '\\sqrt{}')
      .replace(/\s{2,}/g, ' ')
      .trim();
    return display ? `$$${normalized}$$` : `$${normalized}$`;
  }).join('');
}

export function formatQuestionHtml(rawText) {
  const tables = [];
  let value = String(rawText || '').replace(
    /<table\b[^>]*class=["'][^"']*\bmath-table\b[^"']*["'][^>]*>[\s\S]*?<\/table>/gi,
    (table) => {
      const token = `@@MATH_TABLE_${tables.length}@@`;
      const template = document.createElement('template');
      template.innerHTML = table;
      const safeTable = template.content.querySelector('table');
      safeTable.querySelectorAll('*').forEach((node) => {
        [...node.attributes].forEach((attribute) => {
          if (!['class', 'colspan', 'rowspan'].includes(attribute.name)) {
            node.removeAttribute(attribute.name);
          }
        });
        if (!['TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'BR'].includes(node.tagName)) {
          node.remove();
        }
      });
      tables.push(safeTable.outerHTML);
      return token;
    }
  );
  value = escapeHtml(value).replace(/\n/g, '<br>');
  tables.forEach((table, index) => {
    value = value.replace(`@@MATH_TABLE_${index}@@`, table);
  });
  return value;
}

export const formatRichQuestionHtml = formatQuestionHtml;

export function renderMathSafe(container) {
  renderMath(container);
}

export async function compressImageToWebp(blobOrDataUrl, maxWidth = 900, quality = 0.88) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    let objectUrl = '';
    image.onload = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      let width = image.naturalWidth || image.width;
      let height = image.naturalHeight || image.height;
      if (width > maxWidth) {
        height = Math.round((height * maxWidth) / width);
        width = maxWidth;
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', { alpha: false });
      context.fillStyle = '#fff';
      context.fillRect(0, 0, width, height);
      context.drawImage(image, 0, 0, width, height);
      resolve(canvas.toDataURL('image/webp', quality));
    };
    image.onerror = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      reject(new Error('Không thể xử lý hình ảnh đính kèm.'));
    };
    if (blobOrDataUrl instanceof Blob) {
      objectUrl = URL.createObjectURL(blobOrDataUrl);
      image.src = objectUrl;
    } else {
      image.src = blobOrDataUrl;
    }
  });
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

    if (/^<table\b/i.test(line)) {
      const tableLines = [];
      while (i < lines.length) {
        tableLines.push(lines[i].trim());
        if (/<\/table>/i.test(lines[i])) break;
        i++;
      }
      blocks.push(`<div class="question-rich-content">${formatQuestionHtml(tableLines.join('\n'))}</div>`);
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
