const PDFJS_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38';
const MAMMOTH_CDN = 'https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.js';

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
    if (ordered.map((item) => item.text.trim()).join('') !== 'A.B.C.D.') continue;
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
          Math.abs(item.y - label.y) <= 11 &&
          !/(?:Câu|Question|Lời giải|Bước|Chọn|Trang)\s*/i.test(item.text)
        )
        .sort((a, b) => b.y - a.y || a.x - b.x);
      values.forEach((value) => rowExcluded.add(value.id));
      rowExcluded.add(label.id);

      const top = values.filter((value) => value.y > label.y + 3);
      const bottom = values.filter((value) => value.y < label.y - 3);
      const middle = values.filter((value) => Math.abs(value.y - label.y) <= 3);
      const inline = middle.map((value) => value.text.trim()).join(' ');
      if (top.length && bottom.length && Math.min(...top.map((item) => item.y - label.y)) >= 7 &&
          Math.min(...bottom.map((item) => label.y - item.y)) >= 7) {
        const numerator = top.map((value) => value.text.trim()).join('');
        const denominator = bottom.map((value) => value.text.trim()).join('');
        const suffix = inline ? ` ${inline}` : '';
        return `${label.text.trim()} $\\frac{${numerator}}{${denominator}}$${suffix}`;
      }
      let expression = '';
      [...values].sort((a, b) => a.x - b.x || b.y - a.y).forEach((value) => {
        const script = value.text.trim();
        if (!script) return;
        if (value.y > label.y + 3 && expression) expression = `${expression}^{${script}}`;
        else expression += `${expression ? ' ' : ''}${script}`;
      });
      const katexExpression = expression.includes('^{')
        ? `$${expression.replace(/−/g, '-').replace(/\b(?:sin|cos|tan|log|ln)\b/g, '\\$&')}$`
        : expression;
      return `${label.text.trim()} ${katexExpression}`.trim();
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
    const score = pixels * (1 + Math.min(maxX - minX, 80)) * (1 + Math.min(maxY - minY, 80));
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
    const pageLines = [...rows.entries()]
      .sort((a, b) => b[0] - a[0])
      .flatMap(([rowY, items]) => {
        items.sort((a, b) => a.x - b.x);
        const line = items
          .filter((item) => !structuredOptions.excluded.has(item.id))
          .map((item) => item.text.trim())
          .filter(Boolean)
          .join('  ');
        const optionBlock = structuredOptions.blocks.get(rowY);
        return [...(line ? [line] : []), ...(optionBlock || [])];
      });

    const pageText = pageLines.join('\n');
    let imageUrl = '';
    let questionCrops = [];
    let promptCrops = [];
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
      imageUrl = canvas.toDataURL('image/jpeg', 0.42);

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
        const left = Math.max(0, Math.round(Math.min(topPoint[0], bottomPoint[0]) - cropMargin));
        const top = Math.max(0, Math.round(Math.min(topPoint[1], bottomPoint[1]) - cropMargin));
        const right = Math.min(canvas.width, Math.round(canvas.width - (cropMargin * scale)));
        const bottom = Math.min(canvas.height, Math.round(Math.max(topPoint[1], bottomPoint[1]) + 18 * scale));

        const width = Math.max(1, right - left);
        const height = Math.max(1, bottom - top);
        if (height < 25 || width < 100) return null;
        const questionItems = groupQuestionItems(textItems, marker, nextMarker, bottomPdfY);
        const questionText = questionItems.map((item) => item.text).join(' ');
        const referencesVisual = /(?:hình\s+(?:bên|vẽ|dưới|sau)|như\s+hình|đồ\s*thị|đô\s*thị|phần\s+tô\s+màu|biểu\s+đồ|bảng\s+biến\s+thiên|sơ\s+đồ)/i.test(questionText);
        if (!referencesVisual) return null;
        const imageData = context.getImageData(left, top, width, height);
        const graphicBounds = findGraphicBounds(
          imageData.data,
          width,
          height,
          questionItems,
          viewport,
          scale,
          { left, top }
        );
        if (!graphicBounds) return null;
        const cropLeft = left + graphicBounds.left;
        const cropTop = top + graphicBounds.top;
        const cropWidth = graphicBounds.right - graphicBounds.left;
        const cropHeight = graphicBounds.bottom - graphicBounds.top;
        if (cropWidth < 45 || cropHeight < 35) return null;

        const cropCanvas = document.createElement('canvas');
        cropCanvas.width = cropWidth;
        cropCanvas.height = cropHeight;
        const cropContext = cropCanvas.getContext('2d', { alpha: false });
        cropContext.drawImage(canvas, cropLeft, cropTop, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight);
        cropContext.fillStyle = '#fff';
        for (const item of questionItems) {
          const corners = [
            viewport.convertToViewportPoint(item.x - 4, item.y - item.height - 5),
            viewport.convertToViewportPoint(item.x + (item.width || 1) + 4, item.y + 7)
          ];
          const textLeft = Math.min(corners[0][0], corners[1][0]) * scale;
          const textTop = Math.min(corners[0][1], corners[1][1]) * scale;
          const textRight = Math.max(corners[0][0], corners[1][0]) * scale;
          const textBottom = Math.max(corners[0][1], corners[1][1]) * scale;
          cropContext.fillRect(
            textLeft - cropLeft,
            textTop - cropTop,
            textRight - textLeft,
            textBottom - textTop
          );
        }
        const componentBounds = findLargestGraphicComponent(cropCanvas);
        if (!componentBounds) return null;
        const componentCanvas = document.createElement('canvas');
        componentCanvas.width = componentBounds.right - componentBounds.left;
        componentCanvas.height = componentBounds.bottom - componentBounds.top;
        componentCanvas.getContext('2d', { alpha: false }).drawImage(
          canvas,
          cropLeft + componentBounds.left,
          cropTop + componentBounds.top,
          componentCanvas.width,
          componentCanvas.height,
          0,
          0,
          componentCanvas.width,
          componentCanvas.height
        );
        if (componentCanvas.width < 70 || componentCanvas.height < 55) return null;
        return {
          number: marker.number,
          pageNumber,
          imageUrl: componentCanvas.toDataURL('image/jpeg', 0.62),
          width: componentCanvas.width,
          height: componentCanvas.height
        };
      }).filter(Boolean);

      promptCrops = markers.map((marker, index) => {
        const nextMarker = markers[index + 1];
        const optionItem = textItems
          .filter((item) =>
            item.y < marker.item.y &&
            (!nextMarker || item.y > nextMarker.item.y) &&
            /^A\.$/.test(item.text.trim())
          )
          .sort((a, b) => b.y - a.y)[0];
        const solutionItem = textItems
          .filter((item) =>
            item.y < marker.item.y &&
            (!nextMarker || item.y > nextMarker.item.y) &&
            /^(?:Lời giải|Loi giai)\b/i.test(item.text)
          )
          .sort((a, b) => b.y - a.y)[0];
        const promptBottomPdfY = optionItem?.y + 8 || solutionItem?.y + 8 ||
          (nextMarker ? nextMarker.item.y + 8 : 0);
        const promptItems = textItems.filter((item) =>
          item.y <= marker.item.y + 12 &&
          item.y >= promptBottomPdfY &&
          (!nextMarker || item.y > nextMarker.item.y)
        );
        const promptText = promptItems.map((item) => item.text).join(' ');
        const referencesVisual = /(?:hình|đồ\s*thị|biểu\s+đồ|bảng\s+biến\s+thiên|phần\s+tô\s+màu|đường\s+cong)/i.test(promptText);
        const hasComplexMath = promptItems.some((item) =>
          (item.height > 0 && item.height < 11 && /[\dA-Za-z]|[π∑∫√∞≤≥±≠]/.test(item.text)) ||
          /[∫√∑≤≥π]/.test(item.text)
        );
        if (!referencesVisual && !hasComplexMath) return null;

        const topPoint = viewport.convertToViewportPoint(marker.item.x, marker.item.y);
        const bottomPoint = viewport.convertToViewportPoint(marker.item.x, promptBottomPdfY);
        const cropLeft = Math.max(0, Math.round(Math.min(topPoint[0], bottomPoint[0]) - 8));
        const cropTop = Math.max(0, Math.round(Math.min(topPoint[1], bottomPoint[1]) - 10));
        const cropRight = canvas.width;
        const cropBottom = Math.min(canvas.height, Math.round(Math.max(topPoint[1], bottomPoint[1]) - 5));
        const cropWidth = cropRight - cropLeft;
        const cropHeight = cropBottom - cropTop;
        if (cropWidth < 180 || cropHeight < 15) return null;

        const cropCanvas = document.createElement('canvas');
        cropCanvas.width = cropWidth;
        cropCanvas.height = cropHeight;
        cropCanvas.getContext('2d', { alpha: false }).drawImage(
          canvas,
          cropLeft,
          cropTop,
          cropWidth,
          cropHeight,
          0,
          0,
          cropWidth,
          cropHeight
        );
        return {
          number: marker.number,
          pageNumber,
          imageUrl: cropCanvas.toDataURL('image/jpeg', 0.68),
          width: cropWidth,
          height: cropHeight
        };
      }).filter(Boolean);
    } catch {
      imageUrl = '';
    }

    pages.push({ number: pageNumber, text: pageText, imageUrl, questionCrops, promptCrops });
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
