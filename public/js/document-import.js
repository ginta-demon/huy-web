const PDFJS_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38';
const MAMMOTH_CDN = 'https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.js';

function renderOptionExpression(values, baseline) {
  const denominator = values.filter((item) => item.y < baseline - 7);
  const numerator = values.filter((item) => item.y >= baseline - 7);
  const render = (items) => {
    const sorted = [...items].sort((a, b) => a.x - b.x || b.y - a.y);
    let output = '';
    let pendingRoot = false;
    for (const item of sorted) {
      const text = item.text.trim();
      if (!text) continue;
      if (text === '√') {
        pendingRoot = true;
        continue;
      }
      if (item.y > baseline + 3 && item.height < 11) {
        output += output ? `^{${text}}` : text;
      } else if (pendingRoot) {
        output += `\\sqrt{${text}}`;
        pendingRoot = false;
      } else {
        output += text;
      }
    }
    return output.replace(/−/g, '-');
  };
  const numeratorText = render(numerator);
  const denominatorText = render(denominator);
  if (!numeratorText) return '';
  const expression = denominatorText
    ? `\\frac{${numeratorText}}{${denominatorText}}`
    : numeratorText;
  return `$${expression}$`;
}

function extractPdfLines(textItems) {
  const sorted = [...textItems].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const item of sorted) {
    let line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= 5);
    if (!line) {
      line = { y: item.y, items: [] };
      lines.push(line);
    }
    line.items.push(item);
    line.y = line.items.reduce((sum, entry) => sum + entry.y, 0) / line.items.length;
  }

  return lines.map((line) => {
    const items = [...line.items].sort((a, b) => a.x - b.x || b.y - a.y);
    const baseline = [...items]
      .filter((item) => item.height >= 11)
      .sort((a, b) => a.y - b.y)[0]?.y ?? line.y;
    const tokens = [];

    for (const item of items) {
      const text = item.text.trim();
      if (!text) continue;
      const scriptDelta = item.y - baseline;
      if (scriptDelta > 2.5 && item.height < 11 && tokens.length) {
        const previous = tokens.pop();
        previous.sup = `${previous.sup || ''}${text}`;
        tokens.push(previous);
      } else if (scriptDelta < -2.5 && item.height < 11 && tokens.length) {
        const previous = tokens.pop();
        previous.sub = `${previous.sub || ''}${text}`;
        tokens.push(previous);
      } else {
        tokens.push({ text });
      }
    }

    return {
      y: baseline,
      ids: items.map((item) => item.id),
      text: tokens.map((token) => {
        let value = token.text;
        if (token.sub) value += `_{${token.sub}}`;
        if (token.sup) value += `^{${token.sup}}`;
        return token.sub || token.sup ? `$${value}$` : value;
      }).join(' ')
    };
  });
}

function extractStructuredOptions(textItems) {
  const excluded = new Set();
  const blocks = new Map();
  const rows = new Map();

  for (const item of textItems) {
    if (!/^[A-D]\.$/.test(item.text.trim())) continue;
    const rowY = Math.round(item.y);
    if (!rows.has(rowY)) rows.set(rowY, []);
    rows.get(rowY).push(item);
  }

  for (const [rowY, labels] of rows) {
    const ordered = [...labels].sort((a, b) => a.x - b.x);
    const labelRow = ordered.map((item) => item.text.trim()).join('');
    if (!['A.B.C.D.', 'A.B.', 'C.D.'].includes(labelRow)) continue;
    const hasLowerOptionRow = labelRow === 'A.B.' && rows.get(rowY - 23);
    const rowExcluded = new Set();
    const lines = ordered.map((label, index) => {
      const left = label.x - 3;
      const right = ordered[index + 1] ? ordered[index + 1].x - 3 : label.x + 105;
      const values = textItems
        .filter((item) =>
          item.id !== label.id &&
          item.text.trim() &&
          !/^[A-D]\.$/.test(item.text.trim()) &&
          item.x >= left &&
          item.x < right &&
          item.x + (item.width || 0) <= right + 4 &&
          Math.abs(item.y - label.y) <=
            (item.text.trim() === '√' ? 20 : (item.height < 11 ? 15 : 11)) &&
          (!hasLowerOptionRow || item.y >= label.y - 5) &&
          (!hasLowerOptionRow || item.text.trim() !== '√' || item.y > label.y + 5) &&
          !/(?:Câu|Question|Lời giải|Bước|Chọn|Trang)\s*/i.test(item.text)
        )
        .sort((a, b) => b.y - a.y || a.x - b.x);
      values.forEach((value) => rowExcluded.add(value.id));
      rowExcluded.add(label.id);

      const top = values.filter((value) => value.y > label.y + 3);
      const bottom = values.filter((value) => value.y < label.y - 3);
      const middle = values.filter((value) => Math.abs(value.y - label.y) <= 3);
      const inline = middle.map((value) => value.text.trim()).join(' ');
      if (!values.some((item) => item.text.trim() === '√') &&
          top.length && bottom.length && Math.min(...top.map((item) => item.y - label.y)) >= 7 &&
          Math.min(...bottom.map((item) => label.y - item.y)) >= 7) {
        const numerator = top.map((value) => value.text.trim()).join('');
        const denominator = bottom.map((value) => value.text.trim()).join('');
        const suffix = inline ? ` ${inline}` : '';
        return `${label.text.trim()} $\\frac{${numerator}}{${denominator}}$${suffix}`;
      }
      const expression = renderOptionExpression(values, label.y);
      return `${label.text.trim()} ${expression}`.trim();
    });
    if (lines.some((line) => line.length <= 3)) continue;
    rowExcluded.forEach((id) => excluded.add(id));
    blocks.set(rowY, lines);
  }
  return { excluded, blocks };
}

function groupQuestionItems(textItems, marker, nextMarker, bottomPdfY) {
  return textItems.filter((item) =>
    item.y <= marker.item.y + 2 &&
    item.y >= bottomPdfY &&
    (!nextMarker || item.y > nextMarker.item.y)
  );
}

function findGraphicBounds(imageData, width, height, questionItems, viewport, scale, offset) {
  const textRects = questionItems.map((item) => {
    const corners = [
      viewport.convertToViewportPoint(item.x - 2, item.y - item.height - 2),
      viewport.convertToViewportPoint(item.x + (item.width || 1) + 2, item.y + 4)
    ];
    return {
      left: Math.min(corners[0][0], corners[1][0]) * scale,
      right: Math.max(corners[0][0], corners[1][0]) * scale,
      top: Math.min(corners[0][1], corners[1][1]) * scale,
      bottom: Math.max(corners[0][1], corners[1][1]) * scale
    };
  });

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let inkPixels = 0;
  const stride = 2;
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const pixelOffset = (y * width + x) * 4;
      const red = imageData[pixelOffset];
      const green = imageData[pixelOffset + 1];
      const blue = imageData[pixelOffset + 2];
      if (red > 225 && green > 225 && blue > 225) continue;
      const pageX = x + offset.left;
      const pageY = y + offset.top;
      const inText = textRects.some((textRect) =>
        pageX >= textRect.left && pageX <= textRect.right &&
        pageY >= textRect.top && pageY <= textRect.bottom
      );
      if (inText) continue;
      inkPixels++;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  if (inkPixels < 80 || maxX < minX || maxY < minY) return null;
  const padding = 12;
  return {
    left: Math.max(0, minX - padding),
    top: Math.max(0, minY - padding),
    right: Math.min(width, maxX + padding),
    bottom: Math.min(height, maxY + padding)
  };
}

function findLargestGraphicComponent(canvas) {
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const step = 2;
  const columns = Math.ceil(canvas.width / step);
  const rows = Math.ceil(canvas.height / step);
  const occupied = new Uint8Array(columns * rows);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const x = column * step;
      const y = row * step;
      const offset = (y * canvas.width + x) * 4;
      if (data[offset] < 210 || data[offset + 1] < 210 || data[offset + 2] < 210) {
        occupied[row * columns + column] = 1;
      }
    }
  }

  const visited = new Uint8Array(occupied.length);
  let best = null;
  for (let start = 0; start < occupied.length; start++) {
    if (!occupied[start] || visited[start]) continue;
    const queue = [start];
    visited[start] = 1;
    let cursor = 0;
    let pixels = 0;
    let minX = columns;
    let minY = rows;
    let maxX = 0;
    let maxY = 0;
    while (cursor < queue.length) {
      const index = queue[cursor++];
      const x = index % columns;
      const y = Math.floor(index / columns);
      pixels++;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= columns || ny >= rows) continue;
          const next = ny * columns + nx;
          if (!occupied[next] || visited[next]) continue;
          visited[next] = 1;
          queue.push(next);
        }
      }
    }
    const score =
      pixels *
      (1 + Math.min(maxX - minX, 80)) *
      (1 + Math.min(maxY - minY, 80)) *
      (1 + minX / 12);
    const componentWidth = maxX - minX + 1;
    const componentHeight = maxY - minY + 1;
    if (componentWidth > componentHeight * 6 || componentHeight < 10) continue;
    if (!best || score > best.score) {
      best = {
        score,
        pixels,
        left: minX * step,
        top: minY * step,
        right: Math.min(canvas.width, (maxX + 1) * step),
        bottom: Math.min(canvas.height, (maxY + 1) * step)
      };
    }
  }
  if (!best || best.pixels < 20) return null;
  const padding = 18;
  return {
    left: Math.max(0, best.left - padding),
    top: Math.max(0, best.top - padding),
    right: Math.min(canvas.width, best.right + padding),
    bottom: Math.min(canvas.height, best.bottom + padding)
  };
}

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

export async function extractPdfData(file, onProgress = () => {}) {
  const pdfjs = await import(`${PDFJS_CDN}/build/pdf.mjs`);
  pdfjs.GlobalWorkerOptions.workerSrc = `${PDFJS_CDN}/build/pdf.worker.mjs`;

  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjs.getDocument({ data }).promise;
  const pages = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const rows = new Map();
    const textItems = [];

    for (const [itemIndex, item] of content.items.entries()) {
      if (!item.str) continue;
      const y = Math.round(item.transform[5]);
      if (!rows.has(y)) rows.set(y, []);
      rows.get(y).push({
        id: itemIndex,
        x: item.transform[4],
        text: item.str
      });
      textItems.push({
        id: itemIndex,
        x: item.transform[4],
        y: item.transform[5],
        text: item.str,
        width: item.width || 0,
        height: Math.abs(item.height || item.transform[3] || 12)
      });
    }

    const structuredOptions = extractStructuredOptions(textItems);
    const pageLines = extractPdfLines(textItems)
      .sort((a, b) => b.y - a.y)
      .flatMap(({ y, ids, text: lineText }) => {
        const excludedCount = ids.filter((id) => structuredOptions.excluded.has(id)).length;
        const items = textItems
          .filter((item) => ids.includes(item.id))
          .sort((a, b) => a.x - b.x);
        const plainLine = items
          .filter((item) => !structuredOptions.excluded.has(item.id))
          .map((item) => item.text.trim())
          .filter(Boolean)
          .join('  ');
        const line = excludedCount ? plainLine : lineText;
        const optionBlock = structuredOptions.blocks.get(Math.round(items[0]?.y || y));
        return [...((line || plainLine) ? [line || plainLine] : []), ...(optionBlock || [])];
      });

    const pageText = pageLines.join('\n');
    let imageUrl = '';
    let questionCrops = [];
    try {
      const viewport = page.getViewport({ scale: 1 });
      const scale = Math.max(1.8, 2);
      const renderViewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(renderViewport.width);
      canvas.height = Math.ceil(renderViewport.height);
      const context = canvas.getContext('2d', { alpha: false });
      await page.render({ canvasContext: context, viewport: renderViewport }).promise;
      imageUrl = '';

      const markers = textItems
        .map((item) => {
          const match = item.text.match(/Câu\s*(\d+)/i);
          return match ? { number: Number(match[1]), item } : null;
        })
        .filter(Boolean)
        .sort((a, b) => b.item.y - a.item.y);

      const cropMargin = 10;
      questionCrops = markers.map((marker, index) => {
        const topPdfY = marker.item.y;
        const nextMarker = markers[index + 1];
        const solutionItem = textItems
          .filter((item) =>
            item.y < marker.item.y &&
            (!nextMarker || item.y >= nextMarker.item.y) &&
            /(?:Lời giải|Loi giai|Chọn\s+[A-D])/i.test(item.text)
          )
          .sort((a, b) => b.y - a.y)[0];
        const bottomPdfY = solutionItem ? solutionItem.y + 8 : (nextMarker ? nextMarker.item.y - 18 : 0);
        const topPoint = viewport.convertToViewportPoint(marker.item.x, topPdfY);
        const bottomPoint = viewport.convertToViewportPoint(marker.item.x, bottomPdfY);
        const left = Math.max(0, Math.round((Math.min(topPoint[0], bottomPoint[0]) - cropMargin) * scale));
        const top = Math.max(0, Math.round((Math.min(topPoint[1], bottomPoint[1]) - cropMargin) * scale));
        const right = Math.min(canvas.width, Math.round(canvas.width - (cropMargin * scale)));
        const bottom = Math.min(canvas.height, Math.round((Math.max(topPoint[1], bottomPoint[1]) + 18) * scale));

        const width = Math.max(1, right - left);
        const height = Math.max(1, bottom - top);
        if (height < 25 || width < 100) return null;
        const questionItems = groupQuestionItems(textItems, marker, nextMarker, bottomPdfY);
        const questionText = questionItems.map((item) => item.text).join(' ');
        const referencesVisual = /(?:hình\s+(?:bên|vẽ|dưới|sau)|như\s+hình|đồ\s*thị|đô\s*thị|phần\s+tô\s+màu|biểu\s+đồ|bảng\s+biến\s+thiên|sơ\s+đồ)/i.test(questionText);
        if (!referencesVisual) return null;
        const isTable = /bảng\s+(?:biến\s+thiên|sau|dưới)|bảng\s+như/i.test(questionText);
        const cropLeft = Math.round(canvas.width * (isTable ? 0.24 : 0.72));
        const cropTop = Math.max(0, top - Math.round(2 * scale));
        const cropRight = canvas.width - Math.round(12 * scale);
        const cropBottom = Math.min(
          canvas.height - Math.round(60 * scale),
          bottom - Math.round(8 * scale)
        );
        const cropWidth = cropRight - cropLeft;
        const cropHeight = cropBottom - cropTop;
        if (cropWidth < 45 || cropHeight < 35) return null;

        const cropCanvas = document.createElement('canvas');
        cropCanvas.width = cropWidth;
        cropCanvas.height = cropHeight;
        const cropContext = cropCanvas.getContext('2d', { alpha: false });
        cropContext.drawImage(canvas, cropLeft, cropTop, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight);
        return {
          number: marker.number,
          pageNumber,
          imageUrl: cropCanvas.toDataURL('image/png'),
          width: cropCanvas.width,
          height: cropCanvas.height
        };
      }).filter(Boolean);
    } catch {
      imageUrl = '';
    }

    pages.push({ number: pageNumber, text: pageText, imageUrl, questionCrops });
    onProgress({ pageNumber, totalPages: pdf.numPages });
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

export async function extractDocumentData(file, onProgress) {
  if (!file) throw new Error('Chưa chọn file tài liệu.');
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf')) {
    const data = await extractPdfData(file, onProgress);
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
