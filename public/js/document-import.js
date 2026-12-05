const PDFJS_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38';
const MAMMOTH_CDN = 'https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.js';

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === 'true') resolve(window.mammoth);
      else {
        existing.addEventListener('load', () => resolve(window.mammoth), { once: true });
        existing.addEventListener('error', () => reject(new Error('Không thể tải thư viện đọc tài liệu Word.')), { once: true });
      }
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.crossOrigin = 'anonymous';
    script.addEventListener('load', () => {
      script.dataset.loaded = 'true';
      resolve(window.mammoth);
    }, { once: true });
    script.addEventListener('error', () => reject(new Error('Không thể tải thư viện đọc tài liệu Word.')), { once: true });
    document.head.append(script);
  });
}

async function extractPdfText(file) {
  const { text } = await extractPdfData(file);
  if (!text.trim()) {
    throw new Error('PDF không chứa văn bản có thể đọc. Hãy dùng PDF có text hoặc chuyển trang thành ảnh sang đề TXT.');
  }
  return text;
}

export async function extractPdfData(file) {
  const pdfjs = await import(`${PDFJS_CDN}/build/pdf.mjs`);
  pdfjs.GlobalWorkerOptions.workerSrc = `${PDFJS_CDN}/build/pdf.worker.mjs`;

  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjs.getDocument({ data }).promise;
  const pages = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const rows = new Map();

    for (const item of content.items) {
      if (!item.str) continue;
      const y = Math.round(item.transform[5]);
      if (!rows.has(y)) rows.set(y, []);
      rows.get(y).push({
        x: item.transform[4],
        text: item.str
      });
    }

    const pageLines = [...rows.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([, items]) => {
        items.sort((a, b) => a.x - b.x);
        return items
          .map((item) => item.text.trim())
          .filter(Boolean)
          .join('  ');
      })
      .filter(Boolean);

    const pageText = pageLines.join('\n');
    let imageUrl = '';
    try {
      const viewport = page.getViewport({ scale: 1 });
      const maxWidth = 1100;
      const scale = viewport.width > maxWidth ? maxWidth / viewport.width : 1;
      const renderViewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(renderViewport.width);
      canvas.height = Math.ceil(renderViewport.height);
      const context = canvas.getContext('2d', { alpha: false });
      await page.render({ canvasContext: context, viewport: renderViewport }).promise;
      imageUrl = canvas.toDataURL('image/jpeg', 0.62);
    } catch {
      imageUrl = '';
    }

    pages.push({ number: pageNumber, text: pageText, imageUrl });
  }

  return {
    text: pages.map((page) => page.text).join('\n\n'),
    pages
  };
}

function htmlToPlainText(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const blockElements = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'TABLE', 'TR']);

  function nodeToText(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent || '';
    if (node.nodeName === 'BR') return '\n';
    if (node.nodeName === 'IMG') {
      return node.getAttribute('src') ? `\nHình: ${node.getAttribute('src')}\n` : '';
    }
    if (node.nodeName === 'TABLE') {
      const rows = [...node.querySelectorAll('tr')];
      if (!rows.length) return '';
      const parsedRows = rows.map((row) =>
        [...row.querySelectorAll('th, td')].map((cell) => (cell.textContent || '').trim())
      );
      const columnCount = Math.max(...parsedRows.map((row) => row.length));
      const markdownRows = parsedRows.map((row) => `| ${row.concat(Array(columnCount - row.length).fill('')).join(' | ')} |`);
      const separator = `| ${Array.from({ length: columnCount }, () => '---').join(' | ')} |`;
      return `\n${markdownRows[0]}\n${separator}\n${markdownRows.slice(1).join('\n')}\n`;
    }
    const childText = [...node.childNodes].map(nodeToText).join('');
    if (blockElements.has(node.nodeName) && childText && !childText.endsWith('\n')) return `${childText}\n`;
    return childText;
  }

  const text = [...template.content.childNodes].map(nodeToText).join('');
  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function extractDocxText(file) {
  const mammoth = await loadScript(MAMMOTH_CDN);
  const result = await mammoth.convertToHtml(
    { arrayBuffer: await file.arrayBuffer() },
    { convertImage: mammoth.images?.imgElement?.(async (image) => ({ src: `data:${image.contentType};base64,${await image.read('base64')}` })) }
  );
  const html = result.value || '';
  if (result.messages?.length) {
    const warnings = result.messages.filter((message) => message.type === 'warning');
    if (warnings.length && !html.trim()) {
      throw new Error(warnings.map((warning) => warning.message).join('\n'));
    }
  }
  const text = htmlToPlainText(html);
  if (!text.trim()) throw new Error('File Word không chứa nội dung văn bản có thể đọc.');
  return text;
}

export async function extractDocumentData(file) {
  if (!file) throw new Error('Chưa chọn file tài liệu.');
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf')) {
    const data = await extractPdfData(file);
    if (!data.text.trim()) {
      throw new Error('PDF không chứa văn bản có thể đọc. Hãy dùng PDF có text hoặc chuyển trang thành ảnh sang đề TXT.');
    }
    return data;
  }
  if (name.endsWith('.docx')) return { text: await extractDocxText(file), pages: [] };
  if (name.endsWith('.doc')) {
    throw new Error('File .doc là định dạng Word cũ. Hãy lưu lại thành .docx rồi tải lên.');
  }
  throw new Error('Chỉ hỗ trợ file PDF, DOCX hoặc DOC đã chuyển sang DOCX.');
}

export async function extractDocumentText(file) {
  const data = await extractDocumentData(file);
  return data.text;
}
