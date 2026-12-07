import { normalizeMathText, compressImageToWebp } from './ui-helpers.js';

function localTag(node) {
  return node?.localName || (node?.nodeName ? node.nodeName.split(':').pop() : '');
}

function childrenByTag(parent, name) {
  const result = [];
  if (!parent?.childNodes) return result;
  for (const child of parent.childNodes) {
    if (localTag(child) === name) result.push(child);
  }
  return result;
}

function childByTag(parent, name) {
  return childrenByTag(parent, name)[0] || null;
}

function attrByLocalName(element, name) {
  if (!element?.attributes) return '';
  for (const attribute of element.attributes) {
    if ((attribute.localName || attribute.name.split(':').pop()) === name) return attribute.value || '';
  }
  return '';
}

function stripQuestionNumberPrefix(text = '') {
  return String(text || '')
    .replace(/^\s*Câu\s+\d+\s*(?:\([^)]*điểm\))?\s*[.:]\s*/i, '')
    .trim();
}

export function stripLeadingOptionPrefix(text = '') {
  let value = String(text || '').trim();
  for (let index = 0; index < 3; index++) {
    const cleaned = value.replace(/^(?:[*_])?[A-D][.)]\s*/i, '').trim();
    if (cleaned === value) break;
    value = cleaned;
  }
  return value;
}

function ensureOptionMath(rawOption) {
  const option = stripLeadingOptionPrefix(normalizeMathText(rawOption));
  if (!option || option.includes('$')) return option;
  const hasLatex = /\\(?:frac|dfrac|sqrt|pi|infty|circ|le|ge|neq|pm|times|cdot|int|sum|log|ln|sin|cos|tan|cot|vec|text)\b/.test(option);
  const hasScript = /[A-Za-z0-9)\]}]\s*[\^_]\s*(?:\{[^}]+\}|[A-Za-z0-9-]+)/.test(option);
  if (!hasLatex && !hasScript) return option;
  const stripped = option.replace(/\\[a-z]+/gi, '');
  return !/[a-zA-Z\u00C0-\u1EF9]{3,}/.test(stripped) ? `$${option}$` : option;
}

function compileOmml(node) {
  if (!node) return '';
  const tag = localTag(node);
  if (tag === 'r') {
    const textNode = childByTag(node, 't');
    return (textNode?.textContent || '').replace(/\u2212/g, '-');
  }
  if (tag === 'f') {
    const num = compileOmml(childByTag(node, 'num')).trim();
    const den = compileOmml(childByTag(node, 'den')).trim();
    return `\\frac{${num}}{${den}}`;
  }
  if (tag === 'rad') {
    const deg = compileOmml(childByTag(node, 'deg')).trim();
    const base = compileOmml(childByTag(node, 'e')).trim();
    return deg ? `\\sqrt[${deg}]{${base}}` : `\\sqrt{${base}}`;
  }
  if (tag === 'sSup') {
    const base = compileOmml(childByTag(node, 'e')).trim();
    const sup = compileOmml(childByTag(node, 'sup')).trim();
    return `${base.length > 1 ? `{${base}}` : base}^{${sup}}`;
  }
  if (tag === 'sSub') {
    const base = compileOmml(childByTag(node, 'e')).trim();
    const sub = compileOmml(childByTag(node, 'sub')).trim();
    return `${base.length > 1 ? `{${base}}` : base}_{${sub}}`;
  }
  if (tag === 'sSubSup') {
    const base = compileOmml(childByTag(node, 'e')).trim();
    const sub = compileOmml(childByTag(node, 'sub')).trim();
    const sup = compileOmml(childByTag(node, 'sup')).trim();
    return `${base}_{${sub}}^{${sup}}`;
  }
  if (tag === 'nary') {
    const sub = compileOmml(childByTag(node, 'sub')).trim();
    const sup = compileOmml(childByTag(node, 'sup')).trim();
    const body = compileOmml(childByTag(node, 'e')).trim();
    let result = '\\int';
    if (sub) result += `_{${sub}}`;
    if (sup) result += `^{${sup}}`;
    return `${result} ${body}`;
  }
  if (tag === 'd') {
    const items = childrenByTag(node, 'e').map((item) => compileOmml(item).trim());
    return `\\left(${items.join(', ')}\\right)`;
  }
  if (node.childNodes) {
    let output = '';
    for (const child of node.childNodes) {
      if (localTag(child) === 'Fallback') continue;
      output += compileOmml(child);
    }
    return output;
  }
  return '';
}

function splitInlineOptions(options) {
  const source = (options || []).map((option) => String(option || '').trim()).filter(Boolean).join(' ');
  if (!source) return options;
  const matches = [...source.matchAll(/([A-D])[.)]\s*/g)];
  if (matches.length < 3) return options;
  const byLetter = { A: '', B: '', C: '', D: '' };
  matches.forEach((match, index) => {
    const letter = match[1];
    const start = match.index + match[0].length;
    const end = index + 1 < matches.length ? matches[index + 1].index : source.length;
    byLetter[letter] = stripLeadingOptionPrefix(source.slice(start, end).replace(/\s+/g, ' ').trim());
  });
  const split = ['A', 'B', 'C', 'D'].map((letter) => byLetter[letter]).filter(Boolean);
  return split.length === 4 ? split : options;
}

async function inspectDocxImage(zip, mediaPath) {
  if (/\.emf$/i.test(mediaPath) || /\.wmf$/i.test(mediaPath)) {
    return { url: '', unsupported: true };
  }
  const file = zip.file(mediaPath);
  if (!file) return { url: '', unsupported: false };
  const blob = await file.async('blob');
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = async () => {
      const width = image.naturalWidth || 0;
      const height = image.naturalHeight || 0;
      URL.revokeObjectURL(objectUrl);
      if ((width < 40 && height < 40) || (height <= 18 && width > height * 5)) {
        resolve({ url: '', artifact: true, unsupported: false });
        return;
      }
      resolve({ url: await compressImageToWebp(blob, 900, 0.85), unsupported: false });
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ url: '', unsupported: true });
    };
    image.src = objectUrl;
  });
}

function readParagraph(paragraph, imageMap, context) {
  const parts = [];
  let line = '';
  const paragraphs = [];

  const pPr = childByTag(paragraph, 'pPr');
  const numPr = childByTag(pPr, 'numPr');
  if (numPr) {
    const numId = attrByLocalName(childByTag(numPr, 'numId'), 'val');
    const ilvl = attrByLocalName(childByTag(numPr, 'ilvl'), 'val') || '0';
    const level = context.numbering.get(numId)?.get(ilvl);
    if (level) {
      const key = `${numId}_${ilvl}`;
      const count = (context.listCounters[key] || 0) + 1;
      context.listCounters[key] = count;
      if (level.format === 'upperLetter') line += `${String.fromCharCode(64 + count)}. `;
      if (level.format === 'lowerLetter') line += `${String.fromCharCode(96 + count)}. `;
    }
  }

  const walk = (node) => {
    const tag = localTag(node);
    if (tag === 'Fallback') return;
    if (tag === 'oMath' || tag === 'oMathPara') {
      const latex = compileOmml(node).replace(/\s+/g, ' ').trim();
      if (latex) {
        context.ommlCount++;
        line += ` $${latex}$ `;
      }
      return;
    }
    if (tag === 'txbxContent') {
      for (const child of node.childNodes) {
        if (localTag(child) === 'p') paragraphs.push(...readParagraph(child, imageMap, context));
      }
      return;
    }
    if (tag === 'r') {
      for (const child of node.childNodes) {
        const childTag = localTag(child);
        if (childTag === 't') line += child.textContent || '';
        if (childTag === 'tab') line += ' ';
        if (childTag === 'br') parts.push(line.trim());
        if (childTag === 'drawing' || childTag === 'pict') {
          for (const drawing of child.getElementsByTagNameNS('*', 'blip')) {
            const rid = drawing.getAttribute('r:embed') || drawing.getAttribute('embed') || attrByLocalName(drawing, 'embed');
            if (rid) line += ` @@DOCX_IMG_${rid}@@ `;
          }
        }
      }
      return;
    }
    if (node.childNodes) {
      for (const child of node.childNodes) walk(child);
    }
  };

  walk(paragraph);
  if (line.trim()) parts.push(line.replace(/[ \t]+/g, ' ').trim());
  return [...parts, ...paragraphs];
}

async function loadNumbering(zip, parser) {
  const numbering = new Map();
  const entry = zip.file('word/numbering.xml');
  if (!entry) return numbering;
  try {
    const document = parser.parseFromString(await entry.async('string'), 'application/xml');
    const abstract = new Map();
    for (const abs of document.getElementsByTagNameNS('*', 'abstractNum')) {
      const absId = attrByLocalName(abs, 'abstractNumId');
      const levels = new Map();
      for (const level of childrenByTag(abs, 'lvl')) {
        const ilvl = attrByLocalName(level, 'ilvl') || '0';
        const format = attrByLocalName(childByTag(level, 'numFmt'), 'val');
        levels.set(ilvl, { format });
      }
      abstract.set(absId, levels);
    }
    for (const num of document.getElementsByTagNameNS('*', 'num')) {
      const numId = attrByLocalName(num, 'numId');
      const absId = attrByLocalName(childByTag(num, 'abstractNumId'), 'val');
      if (abstract.has(absId)) numbering.set(numId, abstract.get(absId));
    }
  } catch {
    // Numbering is optional.
  }
  return numbering;
}

function processTable(table, context, lines, answerMap) {
  const rows = childrenByTag(table, 'tr').map((row) =>
    childrenByTag(row, 'tc').map((cell) => {
      const cellLines = [];
      for (const child of cell.childNodes) {
        if (localTag(child) === 'p') cellLines.push(...readParagraph(child, context.imageMap, context));
        if (localTag(child) === 'tbl') processTable(child, context, cellLines, answerMap);
        if (localTag(child) === 'txbxContent') {
          for (const textBoxParagraph of child.getElementsByTagNameNS('*', 'p')) {
            cellLines.push(...readParagraph(textBoxParagraph, context.imageMap, context));
          }
        }
      }
      return cellLines;
    })
  );
  if (!rows.length) return;
  const plain = rows.flat(2).map((value) => value.replace(/\$/g, '').trim()).filter(Boolean);
  const tableText = plain.join('\n');

  for (let index = 0; index < rows.length - 1; index++) {
    const questionRow = rows[index].map((cells) => cells.join(' ').trim()).join(' ');
    const answerRow = rows[index + 1].map((cells) => cells.join(' ').trim()).join(' ');
    if (!/^Câu\b/i.test(questionRow) || !/^Đáp\s*án\b/i.test(answerRow)) continue;
    const nums = questionRow.replace(/^Câu\b/i, '').trim().split(/\s+/).map(Number).filter((number) => Number.isInteger(number));
    const answers = answerRow.replace(/^Đáp\s*án\b\s*[:.]?/i, '').trim().split(/\s+/);
    if (nums.length >= 2 && nums.length === answers.length) {
      nums.forEach((number, position) => {
        const match = String(answers[position]).match(/[A-D]/i);
        if (match) answerMap.set(number, match[0].toUpperCase());
      });
      return;
    }
  }

  if (/Câu\s+\d+\s*[.:]|Lời giải|[A-D][.)]\s|MA TRẬN|BẢNG ĐẶC TẢ/i.test(tableText) ||
      (rows.length === 1 && rows[0].length === 2)) {
    for (const row of rows) {
      for (const cells of row) {
        for (const line of cells) if (line.trim()) lines.push(line.trim());
      }
    }
    return;
  }

  const html = rows.map((row, rowIndex) => {
    const tag = rowIndex === 0 ? 'th' : 'td';
    return `<tr>${row.map((cells) => `<${tag}>${normalizeMathText(cells.join(' '))}</${tag}>`).join('')}</tr>`;
  }).join('');
  lines.push(`<table class="math-table">${html}</table>`);
}

export function parseStructuredExamLines(rawLines, imageTokenMap = new Map()) {
  const questions = [];
  let current = null;
  let sectionType = 'multiple_choice';
  let state = 'IDLE';

  const flush = () => {
    if (!current) return;
    const pullImages = (text, solution = false) => String(text || '').replace(/@@DOCX_IMG_[A-Za-z0-9_]+@@/g, (token) => {
      const url = imageTokenMap.get(token);
      if (url) {
        if (solution && !current.explanationImageUrl) current.explanationImageUrl = url;
        if (!solution && !current.imageUrl) current.imageUrl = url;
      }
      return '';
    }).trim();

    let type = current.explicitType || sectionType;
    if (current.subItems.length) type = 'true_false';
    else if (current.options.length >= 2) type = 'multiple_choice';
    else if (type === 'multiple_choice') type = 'short_answer';

    const options = splitInlineOptions(current.options);
    questions.push({
      id: `q_${Date.now()}_${questions.length + 1}`,
      number: current.number || questions.length + 1,
      type,
      points: current.points || 1,
      text: stripQuestionNumberPrefix(normalizeMathText(pullImages(current.qLines.join('\n')))),
      options: options.map(ensureOptionMath),
      subItems: current.subItems,
      correctAnswer: current.correctAnswer || (type === 'multiple_choice' ? 'A' : ''),
      explanation: normalizeMathText(pullImages(current.solLines.join('\n'), true)),
      imageUrl: current.imageUrl,
      explanationImageUrl: current.explanationImageUrl,
      sourcePage: 1
    });
    current = null;
  };

  for (const raw of rawLines) {
    const line = String(raw || '').trim();
    if (!line) continue;
    if (/^(BẢNG ĐÁP ÁN|PHÂN TÍCH MA TRẬN|MA TRẬN ĐỀ)/i.test(line)) {
      flush();
      break;
    }
    if (/^PHẦN\s+(I|1|II|2|III|3|IV|4)\b/i.test(line)) {
      flush();
      if (/ĐÚNG\s*\/?\s*SAI/i.test(line) || /^PHẦN\s+(II|2)\b/i.test(line)) sectionType = 'true_false';
      else if (/TRẢ LỜI NGẮN|ĐIỀN ĐÁP ÁN/i.test(line) || /^PHẦN\s+(III|3)\b/i.test(line)) sectionType = 'short_answer';
      else if (/TỰ LUẬN/i.test(line) || /^PHẦN\s+(IV|4)\b/i.test(line)) sectionType = 'essay';
      else sectionType = 'multiple_choice';
      continue;
    }
    const questionMatch = line.match(/^Câu\s+(\d+)\s*(?:\(([\d.,]+)\s*điểm\))?\s*[.:]\s*(.*)$/i);
    if (questionMatch) {
      flush();
      current = {
        number: Number(questionMatch[1]),
        points: questionMatch[2] ? Number(questionMatch[2].replace(',', '.')) || 1 : 1,
        explicitType: null,
        qLines: questionMatch[3] ? [questionMatch[3]] : [],
        options: [],
        subItems: [],
        correctAnswer: '',
        solLines: [],
        imageUrl: '',
        explanationImageUrl: ''
      };
      state = 'QUESTION';
      continue;
    }
    if (!current) continue;
    if (/^(Lời giải|Hướng dẫn giải)\s*[.:]?\s*(.*)$/i.test(line)) {
      state = 'SOLUTION';
      const match = line.match(/^(?:Lời giải|Hướng dẫn giải)\s*[.:]?\s*(.*)$/i);
      if (match?.[1]) current.solLines.push(match[1]);
      continue;
    }
    const mcAnswer = line.match(/^(?:Chọn|Đáp án(?:\s+đúng)?)\s*[.:]?\s*([A-D])\b\.?$/i);
    if (mcAnswer) {
      current.correctAnswer = mcAnswer[1].toUpperCase();
      continue;
    }
    const optionMatch = line.match(/^([A-D])[.)]\s*(.*)$/i);
    if (optionMatch) {
      state = 'OPTIONS';
      current.options.push(stripLeadingOptionPrefix(optionMatch[2]));
      continue;
    }
    if (state === 'SOLUTION') current.solLines.push(line);
    else if (state === 'OPTIONS' && current.options.length) current.options[current.options.length - 1] += ` ${line}`;
    else current.qLines.push(line);
  }
  flush();
  return questions;
}

async function repairDocxText(rawText, apiKey) {
  if (!apiKey) return null;
  try {
    const listResponse = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`);
    if (!listResponse.ok) return null;
    const data = await listResponse.json();
    const models = (data?.models || []).map((model) => String(model.name || '').replace(/^models\//, ''))
      .filter((model) => /^gemini-(?:3|2\.5).*flash/i.test(model) && !/tts|image|live|audio|embedding/i.test(model));
    const model = models.find((item) => /3\.8-flash|3\.6-flash|3\.5-flash/.test(item)) || models[0];
    if (!model) return null;
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: `Khôi phục chính xác các câu hỏi Toán trong văn bản DOCX bị rã từ PDF. Giữ số câu, bọc công thức LaTeX trong $...$, tách đủ options A-D, phần lời giải và đáp án. Trả về JSON ARRAY:\n\n${rawText.slice(0, 45000)}` }] }],
        generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 65536 }
      })
    });
    if (!response.ok) return null;
    const payload = await response.json();
    const textPart = (payload?.candidates?.[0]?.content?.parts || []).find((part) => typeof part.text === 'string');
    const cleaned = String(textPart?.text || '[]').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    try {
      const parsed = JSON.parse(cleaned);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  } catch {
    return null;
  }
}

export async function parseDocxBlob(blobOrFile, optionsOrProgress = {}) {
  const options = typeof optionsOrProgress === 'function'
    ? { onProgress: optionsOrProgress }
    : (optionsOrProgress || {});
  const onProgress = options.onProgress || (() => {});
  const apiKey = String(options.geminiApiKey || '').trim();
  if (!window.JSZip) throw new Error('Thư viện JSZip chưa sẵn sàng.');

  const zip = await window.JSZip.loadAsync(await blobOrFile.arrayBuffer());
  const parser = new DOMParser();
  const documentEntry = zip.file('word/document.xml');
  if (!documentEntry) throw new Error('File DOCX thiếu word/document.xml.');
  const documentXml = parser.parseFromString(await documentEntry.async('string'), 'application/xml');
  const body = documentXml.getElementsByTagNameNS('*', 'body')[0];
  if (!body) throw new Error('Không đọc được nội dung DOCX.');

  const context = { numbering: await loadNumbering(zip, parser), listCounters: {}, imageMap: new Map(), ommlCount: 0 };
  let unsupportedVectorCount = 0;
  const relsEntry = zip.file('word/_rels/document.xml.rels');
  if (relsEntry) {
    const rels = parser.parseFromString(await relsEntry.async('string'), 'application/xml');
    for (const relationship of rels.getElementsByTagName('Relationship')) {
      const id = relationship.getAttribute('Id');
      const target = relationship.getAttribute('Target') || '';
      const type = relationship.getAttribute('Type') || '';
      if (!id || !target || !type.includes('/image')) continue;
      const mediaPath = target.startsWith('/') ? target.slice(1) : `word/${target.replace(/^\.\//, '')}`;
      const inspected = await inspectDocxImage(zip, mediaPath);
      if (inspected.unsupported) unsupportedVectorCount++;
      if (inspected.url) context.imageMap.set(`@@DOCX_IMG_${id}@@`, inspected.url);
    }
  }

  const lines = [];
  const answerMap = new Map();
  const walkBody = (parent) => {
    for (const child of parent.childNodes) {
      const tag = localTag(child);
      if (tag === 'p') lines.push(...readParagraph(child, context.imageMap, context));
      else if (tag === 'tbl') processTable(child, context, lines, answerMap);
      else if (tag === 'sdt') {
        const content = childByTag(child, 'sdtContent');
        if (content) walkBody(content);
      }
      else if (tag === 'txbxContent') {
        for (const paragraph of child.getElementsByTagNameNS('*', 'p')) {
          lines.push(...readParagraph(paragraph, context.imageMap, context));
        }
      }
    }
  };
  walkBody(body);

  let questions = parseStructuredExamLines(lines, context.imageMap);
  const needsRepair = context.ommlCount < 3 && (
    questions.filter((question) => question.type !== 'multiple_choice').length > Math.max(4, questions.length * 0.12) ||
    unsupportedVectorCount > 0 ||
    questions.length < 35
  );
  if (needsRepair && apiKey) {
    onProgress('DOCX bị rã công thức; đang khôi phục văn bản bằng Gemini...', 72);
    const repaired = await repairDocxText(lines.join('\n'), apiKey);
    if (Array.isArray(repaired) && repaired.length >= questions.length) {
      questions = repaired.map((item, index) => {
        const number = Number(item.number) || index + 1;
        return {
          id: `q_${Date.now()}_${number}`,
          number,
          type: item.type || 'multiple_choice',
          points: Number(item.points) || 1,
          text: stripQuestionNumberPrefix(normalizeMathText(item.questionText || item.text || '')),
          options: (item.options || []).map(ensureOptionMath),
          subItems: (item.subItems || []).map((subItem) => ({
            key: subItem.key,
            text: normalizeMathText(subItem.text || ''),
            correct: Boolean(subItem.correct)
          })),
          correctAnswer: String(item.correctAnswer || '').trim(),
          explanation: options.skipExplanation ? '' : normalizeMathText(item.explanation || ''),
          imageUrl: '',
          explanationImageUrl: '',
          sourcePage: 1
        };
      });
    }
  }

  questions.forEach((question, index) => {
    const number = question.number || index + 1;
    if (answerMap.has(number)) question.correctAnswer = answerMap.get(number);
  });
  const warnings = unsupportedVectorCount
    ? [`File DOCX chứa ${unsupportedVectorCount} hình vẽ vector (.emf/.wmf) không thể hiển thị trực tiếp; hãy dùng PDF gốc để cắt đồ thị hoặc tải ảnh PNG/JPEG thủ công.`]
    : [];
  return { questions, warnings };
}

export async function parseGoogleDocsUrl(url, optionsOrProgress = {}) {
  const options = typeof optionsOrProgress === 'function'
    ? { onProgress: optionsOrProgress }
    : (optionsOrProgress || {});
  const onProgress = options.onProgress || (() => {});
  const match = String(url || '').match(/\/document\/d\/([A-Za-z0-9_-]+)/);
  if (!match) throw new Error('Link Google Docs không hợp lệ.');
  try {
    const response = await fetch(`https://docs.google.com/document/d/${match[1]}/export?format=docx`);
    if (response.ok) {
      const blob = await response.blob();
      const result = await parseDocxBlob(blob, options);
      if (result.questions.length) return { questions: result.questions, pdfPages: [], warnings: result.warnings };
    }
  } catch (error) {
    console.warn('Không thể tải Google Docs dưới dạng DOCX:', error);
  }
  throw new Error('Không truy cập được Google Docs. Hãy bật quyền chia sẻ Công khai.');
}
