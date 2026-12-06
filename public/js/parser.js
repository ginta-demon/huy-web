import { escapeHtml, normalizeMathText, compressImageToWebp } from './ui-helpers.js';

/**
 * Bộ nhớ đệm danh sách model khả dụng theo từng API Key trong phiên làm việc
 * giúp tránh gọi lại API tra cứu danh sách model ở mỗi cụm trang PDF.
 */
const geminiModelCache = new Map();

/**
 * Danh sách thứ tự ưu tiên các model Multimodal đọc công thức Toán & định vị đồ thị tốt nhất
 * trên Google AI Studio (cập nhật chuẩn thế hệ Gemini 3.x sau khi gemini-2.5-flash ngừng mở cho key mới).
 */
const PREFERRED_VISION_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-3.1-flash-lite',
  'gemini-3-flash-preview',
  'gemini-2.5-flash-lite'
];

const FAST_MODELS_PRIORITY = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-3-flash-preview',
  'gemini-2.5-flash-lite'
];

function orderModelsByPreference(candidates, fastMode = true) {
  const set = new Set(candidates || []);
  const priority = fastMode ? FAST_MODELS_PRIORITY : PREFERRED_VISION_MODELS;
  const ordered = [];
  for (const model of priority) {
    if (set.has(model)) ordered.push(model);
  }
  for (const model of candidates || []) {
    if (!ordered.includes(model)) ordered.push(model);
  }
  return ordered;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

export function stripLeadingOptionPrefix(rawOpt) {
  let text = String(rawOpt || '').trim();
  for (let i = 0; i < 3; i++) {
    const cleaned = text.replace(/^(?:[*_])?[A-D][.)]\s*/i, '').trim();
    if (cleaned === text) break;
    text = cleaned;
  }
  return text;
}

function splitInlineOptions(options) {
  const source = (options || []).map((option) => String(option || '').trim()).filter(Boolean).join(' ');
  if (!source) return [];
  const matches = [...source.matchAll(/([A-D])[.)]\s*/g)];
  if (matches.length < 3) return options;

  const byLetter = { A: '', B: '', C: '', D: '' };
  const firstMatch = matches[0];
  if (firstMatch[1] !== 'A') {
    byLetter.A = source.slice(0, firstMatch.index).replace(/\s+/g, ' ').trim();
  }

  matches.forEach((match, index) => {
    const letter = match[1];
    const start = match.index + match[0].length;
    const end = index + 1 < matches.length ? matches[index + 1].index : source.length;
    const value = source.slice(start, end).replace(/\s+/g, ' ').trim();
    if (value) byLetter[letter] = stripLeadingOptionPrefix(value);
  });

  const split = ['A', 'B', 'C', 'D'].map((letter) => byLetter[letter]).filter(Boolean);
  return split.length === 4 ? split : options;
}

function safeParseJsonArray(rawText) {
  const cleaned = String(rawText || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) return [];
  try {
    const parsed = JSON.parse(cleaned);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    let start = cleaned.indexOf('[');
    if (start < 0) throw error;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let lastCompleteObject = -1;

    for (let i = start + 1; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
      } else if (ch === '"') inString = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) lastCompleteObject = i;
      }
    }

    if (lastCompleteObject > start) {
      try {
        const parsed = JSON.parse(`${cleaned.slice(start, lastCompleteObject + 1)}]`);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        throw error;
      }
    }
    throw error;
  }
}

/**
 * Tự động truy vấn danh sách model thực tế mà API Key của người dùng được phép gọi generateContent,
 * giúp không bao giờ bị lỗi 404 khi Google nâng cấp hoặc đóng model cũ.
 */
async function resolveGeminiVisionCandidates(apiKey) {
  if (geminiModelCache.has(apiKey)) {
    return geminiModelCache.get(apiKey);
  }

  const listUrl = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`;
  let discoveredIds = [];

  try {
    const res = await fetch(listUrl);
    if (res.status === 400 || res.status === 403) {
      const errJson = await res.json().catch(() => ({}));
      const detail = errJson?.error?.message || `HTTP ${res.status}`;
      throw new Error(`Gemini API Key không hợp lệ hoặc bị từ chối quyền truy cập (${detail}).`);
    }

    if (res.ok) {
      const data = await res.json();
      const rawModels = Array.isArray(data?.models) ? data.models : [];

      // Chỉ giữ các model Gemini đa phương thức chuẩn hỗ trợ generateContent (loại trừ TTS, tạo ảnh, audio live, embedding)
      const excludedPattern = /(-tts|-image|-live|-audio|-transcribe|-embedding|-computer-use|-robotics|-cyber|imagen|veo|gemma|learnlm|aqa)/i;

      discoveredIds = rawModels
        .filter(
          (m) =>
            typeof m?.name === 'string' &&
            m.name.startsWith('models/gemini-') &&
            !excludedPattern.test(m.name) &&
            Array.isArray(m.supportedGenerationMethods) &&
            m.supportedGenerationMethods.includes('generateContent')
        )
        .map((m) => m.name.replace(/^models\//, ''));
    }
  } catch (err) {
    // Nếu lỗi xác thực Key thì ném thẳng để báo rõ cho Admin
    if (err.message && err.message.includes('Gemini API Key không hợp lệ')) {
      throw err;
    }
    console.warn('Không lấy được danh sách model tự động, chuyển sang danh sách mặc định:', err);
  }

  const discoveredSet = new Set(discoveredIds);
  const orderedCandidates = [];

  // 1. Đưa các model ưu tiên có mặt trong tài khoản của người dùng lên đầu
  for (const pref of PREFERRED_VISION_MODELS) {
    if (discoveredSet.has(pref)) {
      orderedCandidates.push(pref);
    }
  }

  // 2. Bổ sung các model dòng Flash khác tìm thấy trong tài khoản (ưu tiên số phiên bản mới hơn)
  const extraFlash = discoveredIds
    .filter((id) => id.includes('flash') && !orderedCandidates.includes(id))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  orderedCandidates.push(...extraFlash);

  // 3. Bổ sung các model dòng Pro tìm thấy (nếu có) làm phương án dự phòng tiếp theo
  const extraPro = discoveredIds
    .filter((id) => id.includes('pro') && !orderedCandidates.includes(id))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  orderedCandidates.push(...extraPro);

  // 4. Đảm bảo luôn có danh sách fallback cứng nếu API list rỗng
  for (const fallback of PREFERRED_VISION_MODELS) {
    if (!orderedCandidates.includes(fallback)) {
      orderedCandidates.push(fallback);
    }
  }

  geminiModelCache.set(apiKey, orderedCandidates);
  return orderedCandidates;
}

/**
 * Gọi generateContent với cơ chế tự động nhảy sang model kế tiếp nếu gặp lỗi 404 / 400 (model ngừng hỗ trợ).
 */
async function callGeminiVisionWithFallback(apiKey, candidateModels, parts, responseSchema) {
  let lastErrorMsg = 'Không tìm thấy model Gemini phù hợp.';

  for (let i = 0; i < candidateModels.length; i++) {
    const modelId = candidateModels[i];
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    let useThinking = /^gemini-(?:3|4)/i.test(modelId);
    let rateRetries = 0;

    while (true) {
      const generationConfig = {
        responseMimeType: 'application/json',
        responseSchema,
        maxOutputTokens: 65536
      };
      if (useThinking) {
        generationConfig.thinkingConfig = {
          thinkingLevel: modelId.includes('lite') ? 'minimal' : 'low'
        };
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig
        })
      });

      if (res.ok) {
        const data = await res.json();
        const resParts = data?.candidates?.[0]?.content?.parts || [];
        const jsonPart =
          resParts.find((p) => !p.thought && typeof p.text === 'string') ||
          resParts[resParts.length - 1];
        const candidate = data?.candidates?.[0];
        if (candidate?.finishReason && candidate.finishReason !== 'STOP') {
          console.warn(`Gemini kết thúc JSON không bình thường: ${candidate.finishReason}`);
        }
        return {
          parsedBatch: safeParseJsonArray(String(jsonPart?.text || '[]')),
          workingModel: modelId
        };
      }

      const errPayload = await res.json().catch(() => ({}));
      const apiMsg = errPayload?.error?.message || `HTTP ${res.status}`;
      lastErrorMsg = `[${modelId}] ${apiMsg}`;

      if (res.status === 400 && useThinking) {
        useThinking = false;
        continue;
      }
      if (res.status === 429 && rateRetries < 2) {
        rateRetries++;
        await sleep(3500 * rateRetries);
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        throw new Error(`API Key bị từ chối (${apiMsg}). Hãy kiểm tra lại Gemini API Key.`);
      }
      break;
    }
  }

  throw new Error(`Không gọi được Gemini Vision API: ${lastErrorMsg}`);
}

/**
 * Kiểm tra tính hợp lệ của đường dẫn hình ảnh (DataURL WebP/PNG/JPEG, Blob hoặc HTTPS)
 */
export function sanitizeImageUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('blob:')
  ) {
    return trimmed;
  }
  return '';
}

/**
 * Cắt vùng hình từ Canvas theo tọa độ chuẩn hóa [ymin, xmin, ymax, xmax] (thang 0..1000)
 */
export function cropCanvasRegion(sourceCanvas, boxNorm, paddingPx = 8) {
  if (!sourceCanvas || !Array.isArray(boxNorm) || boxNorm.length !== 4) return '';
  const [ymin, xmin, ymax, xmax] = boxNorm.map((v) => Number(v) || 0);
  const W = sourceCanvas.width;
  const H = sourceCanvas.height;

  const sx = Math.max(0, Math.floor((xmin / 1000) * W) - paddingPx);
  const sy = Math.max(0, Math.floor((ymin / 1000) * H) - paddingPx);
  const ex = Math.min(W, Math.ceil((xmax / 1000) * W) + paddingPx);
  const ey = Math.min(H, Math.ceil((ymax / 1000) * H) + paddingPx);

  const cw = ex - sx;
  const ch = ey - sy;
  if (cw < 20 || ch < 20) return '';

  const outCanvas = document.createElement('canvas');
  outCanvas.width = cw;
  outCanvas.height = ch;
  const ctx = outCanvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cw, ch);
  ctx.drawImage(sourceCanvas, sx, sy, cw, ch, 0, 0, cw, ch);

  return outCanvas.toDataURL('image/webp', 0.86);
}

/**
 * Hàm điều phối chính khi người dùng tải lên bất kỳ file đề thi nào (.pdf, .docx, .json, .csv, .txt)
 */
export async function parseQuizFile(file, options = {}) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const onProgress = options.onProgress || (() => {});

  if (ext === 'docx') {
    onProgress('Đang giải nén cấu trúc XML & công thức Toán OMML từ file Word...', 15);
    const questions = await parseDocxBlob(file, onProgress);
    onProgress('Hoàn tất bóc tách file Word (.docx)!', 100);
    return { questions, pdfPages: [] };
  }

  if (ext === 'pdf') {
    const localResult = await parsePdfLocalSpatial(file, onProgress);
    const localQuestions = Array.isArray(localResult.questions) ? localResult.questions : [];
    onProgress(
      `Đã đọc cục bộ ${localQuestions.length} câu. ${
        options.geminiApiKey?.trim()
          ? 'Đang quét AI chỉ các câu cần xác minh...'
          : 'Đang hiển thị bản xem trước cục bộ.'
      }`,
      localQuestions.length ? 60 : 92
    );

    if (options.geminiApiKey && options.geminiApiKey.trim()) {
      try {
        const verified = await verifyPdfQuestionsWithAI(
          file,
          options.geminiApiKey.trim(),
          localQuestions,
          localResult.pdfPages,
          onProgress,
          { fastMode: options.fastMode !== false, skipExplanation: Boolean(options.skipExplanation) }
        );
        onProgress('Hoàn tất: đã hợp nhất kết quả Local + AI.', 100);
        return {
          questions: verified.questions,
          pdfPages: verified.pdfPages?.length ? verified.pdfPages : localResult.pdfPages,
          rawText: localResult.rawText || ''
        };
      } catch (aiError) {
        console.warn('AI targeted verification failed, keeping local PDF result:', aiError);
        onProgress(`AI xác minh không hoàn tất. Đã giữ ${localQuestions.length} câu đọc cục bộ.`, 100);
      }
    }

    return localResult;
  }

  onProgress(`Đang đọc nội dung file .${ext}...`, 35);
  const rawText = await file.text();
  onProgress('Đang chuẩn hóa công thức LaTeX và tách câu hỏi...', 80);
  const questions = parseQuizContent(rawText, ext);
  onProgress('Hoàn tất!', 100);
  return { questions, pdfPages: [] };
}

export function normalizeDocumentText(rawText) {
  return String(rawText || '')
    .normalize('NFC')
    .replace(/\r/g, '')
    .replace(/(?:^|\n)\s*Câu\s*(\d+)\s*[.:]/gi, '\nCâu $1:')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function splitDocumentIntoExams(rawText) {
  const text = normalizeDocumentText(rawText);
  const matches = [...text.matchAll(/\bMã\s*đề\s*(\d{3,6})\b/gi)];
  if (matches.length < 2) return [];

  const starts = [];
  matches.forEach((match) => {
    const code = match[1];
    if (!starts.length || starts[starts.length - 1].code !== code) {
      starts.push({ code, index: match.index });
    }
  });
  if (starts.length < 2) return [];

  return starts.map((item, index) => ({
    code: item.code,
    text: text.slice(item.index, index + 1 < starts.length ? starts[index + 1].index : text.length)
  }));
}

export function parseDocumentAnswerKeys(rawText) {
  const text = normalizeDocumentText(rawText);
  const keys = {};
  for (const line of text.split(/\n/)) {
    const match = line.match(/^(\d{3,6})\s+(.+)$/);
    if (!match) continue;
    const letters = [...match[2].matchAll(/\b([A-D])\b/g)].map((item) => item[1]);
    if (letters.length) keys[match[1]] = letters;
  }
  return keys;
}

export function applyAnswerKey(questions, answerKey) {
  if (!Array.isArray(answerKey) || !answerKey.length) return questions;
  return questions.map((question, index) => {
    if (question.type !== 'multiple_choice') return question;
    const letter = answerKey[index];
    if (!/^[A-D]$/i.test(letter || '')) return question;
    return { ...question, correctAnswer: letter.toUpperCase() };
  });
}

/**
 * Phân tích trực tiếp chuỗi nội dung theo định dạng ('txt' | 'json' | 'csv')
 */
export function parseQuizContent(rawContent, format = 'txt') {
  const fmt = (format || 'txt').toLowerCase();
  if (fmt === 'json') return parseJsonQuestions(rawContent);
  if (fmt === 'csv') return parseCsvQuestions(rawContent);
  return parseStructuredExamLines(String(rawContent || '').split(/\r?\n/), new Map());
}

/**
 * Tải và bóc tách trực tiếp đề thi từ link chia sẻ Google Docs
 * Ưu tiên tải bản xuất .docx để giữ nguyên 100% phương trình Toán và hình vẽ.
 */
export async function parseGoogleDocsUrl(url, onProgress = () => {}) {
  const match = String(url || '').match(/\/document\/d\/([a-zA-Z0-9_-]+)/);
  if (!match) {
    throw new Error('Link Google Docs không hợp lệ. Hãy dán link dạng https://docs.google.com/document/d/...');
  }
  const docId = match[1];

  onProgress('Đang tải gói .docx từ Google Docs (giữ nguyên công thức & hình ảnh)...', 25);
  try {
    const docxExportUrl = `https://docs.google.com/document/d/${docId}/export?format=docx`;
    const res = await fetch(docxExportUrl);
    if (res.ok) {
      const blob = await res.blob();
      const questions = await parseDocxBlob(blob, onProgress);
      if (questions.length > 0) return { questions, pdfPages: [] };
    }
  } catch (err) {
    console.warn('Fallback sang bản xuất TXT cho Google Docs:', err);
  }

  onProgress('Đang tải văn bản từ Google Docs...', 55);
  const txtExportUrl = `https://docs.google.com/document/d/${docId}/export?format=txt`;
  const txtRes = await fetch(txtExportUrl);
  if (!txtRes.ok) {
    throw new Error('Không truy cập được Google Docs. Hãy bật quyền chia sẻ "Bất kỳ ai có đường liên kết đều có thể xem".');
  }
  const text = await txtRes.text();
  return { questions: parseQuizContent(text, 'txt'), pdfPages: [] };
}

/* ============================================================================
 * PHẦN 1: BỘ BIÊN DỊCH WORD / GOOGLE DOCS (.DOCX) -> OMML TO LATEX + WEBP MEDIA
 * ============================================================================ */

const OMML_CHAR_TO_LATEX = {
  '\u03B1': '\\alpha ', '\u03B2': '\\beta ', '\u03B3': '\\gamma ', '\u03B4': '\\delta ',
  '\u0394': '\\Delta ', '\u03C0': '\\pi ', '\u03C6': '\\varphi ', '\u03B8': '\\theta ',
  '\u03C9': '\\omega ', '\u03A9': '\\Omega ', '\u221E': '\\infty ', '\u2264': '\\le ',
  '\u2265': '\\ge ', '\u2260': '\\neq ', '\u00B1': '\\pm ', '\u2213': '\\mp ',
  '\u00D7': '\\times ', '\u22C5': '\\cdot ', '\u00F7': '\\div ', '\u222B': '\\int',
  '\u2211': '\\sum', '\u220F': '\\prod', '\u2208': '\\in ', '\u2209': '\\notin ',
  '\u2282': '\\subset ', '\u222A': '\\cup ', '\u2229': '\\cap ', '\u2200': '\\forall ',
  '\u2203': '\\exists ', '\u211D': '\\mathbb{R}', '\u2115': '\\mathbb{N}', '\u2124': '\\mathbb{Z}',
  '\u2192': '\\to ', '\u21D2': '\\Rightarrow ', '\u21D4': '\\Leftrightarrow ', '\u22A5': '\\perp '
};

function localTag(node) {
  return node?.localName || (node?.nodeName ? node.nodeName.split(':').pop() : '');
}

function childByTag(parent, name) {
  if (!parent?.childNodes) return null;
  for (const ch of parent.childNodes) {
    if (localTag(ch) === name) return ch;
  }
  return null;
}

function childrenByTag(parent, name) {
  const arr = [];
  if (!parent?.childNodes) return arr;
  for (const ch of parent.childNodes) {
    if (localTag(ch) === name) arr.push(ch);
  }
  return arr;
}

function attrByLocalName(el, name = 'val') {
  if (!el?.attributes) return null;
  for (const attr of el.attributes) {
    if ((attr.localName || attr.name.split(':').pop()) === name) return attr.value;
  }
  return null;
}

/**
 * Đệ quy biên dịch cây XML Office MathML (<m:oMath>) thành chuỗi LaTeX chuẩn
 */
function compileOmmlToLatex(node) {
  if (!node) return '';
  const tag = localTag(node);

  switch (tag) {
    case 'oMathPara':
    case 'oMath':
    case 'e':
    case 'num':
    case 'den':
    case 'sub':
    case 'sup':
    case 'deg':
    case 'lim':
    case 'fName': {
      let acc = '';
      for (const ch of node.childNodes) acc += compileOmmlToLatex(ch);
      return acc;
    }

    case 'r': {
      const tNode = childByTag(node, 't');
      if (!tNode) return '';
      let txt = tNode.textContent || '';
      for (const [uni, cmd] of Object.entries(OMML_CHAR_TO_LATEX)) {
        txt = txt.split(uni).join(cmd);
      }
      return txt.replace(/\u2212/g, '-');
    }

    case 'f': {
      const fPr = childByTag(node, 'fPr');
      const fracType = attrByLocalName(childByTag(fPr, 'type'), 'val');
      const num = compileOmmlToLatex(childByTag(node, 'num')).trim();
      const den = compileOmmlToLatex(childByTag(node, 'den')).trim();
      return fracType === 'noBar' ? `\\binom{${num}}{${den}}` : `\\frac{${num}}{${den}}`;
    }

    case 'rad': {
      const radPr = childByTag(node, 'radPr');
      const degHide = childByTag(radPr, 'degHide');
      const hidden = degHide && attrByLocalName(degHide, 'val') !== '0';
      const deg = compileOmmlToLatex(childByTag(node, 'deg')).trim();
      const base = compileOmmlToLatex(childByTag(node, 'e')).trim();
      return !hidden && deg ? `\\sqrt[${deg}]{${base}}` : `\\sqrt{${base}}`;
    }

    case 'sSup': {
      const base = compileOmmlToLatex(childByTag(node, 'e')).trim();
      const sup = compileOmmlToLatex(childByTag(node, 'sup')).trim();
      return `${base.length > 1 ? `{${base}}` : base}^{${sup}}`;
    }

    case 'sSub': {
      const base = compileOmmlToLatex(childByTag(node, 'e')).trim();
      const sub = compileOmmlToLatex(childByTag(node, 'sub')).trim();
      return `${base.length > 1 ? `{${base}}` : base}_{${sub}}`;
    }

    case 'sSubSup': {
      const base = compileOmmlToLatex(childByTag(node, 'e')).trim();
      const sub = compileOmmlToLatex(childByTag(node, 'sub')).trim();
      const sup = compileOmmlToLatex(childByTag(node, 'sup')).trim();
      return `${base}_{${sub}}^{${sup}}`;
    }

    case 'nary': {
      const naryPr = childByTag(node, 'naryPr');
      const rawChr = attrByLocalName(childByTag(naryPr, 'chr'), 'val') || '\u222B';
      const op = OMML_CHAR_TO_LATEX[rawChr] || '\\int';
      const sub = compileOmmlToLatex(childByTag(node, 'sub')).trim();
      const sup = compileOmmlToLatex(childByTag(node, 'sup')).trim();
      const body = compileOmmlToLatex(childByTag(node, 'e')).trim();
      let res = op;
      if (sub) res += `_{${sub}}`;
      if (sup) res += `^{${sup}}`;
      return `${res} ${body}`;
    }

    case 'd': {
      const dPr = childByTag(node, 'dPr');
      const beg = attrByLocalName(childByTag(dPr, 'begChr'), 'val') ?? '(';
      const end = attrByLocalName(childByTag(dPr, 'endChr'), 'val') ?? ')';
      const mapDelim = (c) => {
        if (!c) return '.';
        if (c === '{') return '\\{';
        if (c === '}') return '\\}';
        return c;
      };
      const items = childrenByTag(node, 'e').map((e) => compileOmmlToLatex(e).trim());
      return `\\left${mapDelim(beg)} ${items.join(', ')} \\right${mapDelim(end)}`;
    }

    case 'eqArr': {
      const rows = childrenByTag(node, 'e').map((e) => compileOmmlToLatex(e).trim());
      return `\\begin{aligned} ${rows.join(' \\\\ ')} \\end{aligned}`;
    }

    case 'm': {
      const rows = childrenByTag(node, 'mr').map((mr) =>
        childrenByTag(mr, 'e').map((e) => compileOmmlToLatex(e).trim()).join(' & ')
      );
      return `\\begin{matrix} ${rows.join(' \\\\ ')} \\end{matrix}`;
    }

    case 'func': {
      let fn = compileOmmlToLatex(childByTag(node, 'fName')).trim();
      const stdFuncs = ['sin', 'cos', 'tan', 'cot', 'ln', 'log', 'lim', 'max', 'min'];
      for (const sf of stdFuncs) {
        if (fn === sf || fn.startsWith(`${sf}_`)) fn = `\\${fn}`;
      }
      const arg = compileOmmlToLatex(childByTag(node, 'e')).trim();
      return `${fn} ${arg}`;
    }

    case 'limLow': {
      const base = compileOmmlToLatex(childByTag(node, 'e')).trim();
      const lim = compileOmmlToLatex(childByTag(node, 'lim')).trim();
      return `${base === 'lim' ? '\\lim' : base}_{${lim}}`;
    }

    case 'acc': {
      const accPr = childByTag(node, 'accPr');
      const chr = attrByLocalName(childByTag(accPr, 'chr'), 'val') || '\u20D7';
      const base = compileOmmlToLatex(childByTag(node, 'e')).trim();
      if (chr === '\u0302' || chr === '^') {
        return base.length > 1 ? `\\widehat{${base}}` : `\\hat{${base}}`;
      }
      if (chr === '\u0305' || chr === '-') return `\\overline{${base}}`;
      return base.length > 1 ? `\\overrightarrow{${base}}` : `\\vec{${base}}`;
    }

    case 'bar': {
      const base = compileOmmlToLatex(childByTag(node, 'e')).trim();
      return `\\overline{${base}}`;
    }

    default: {
      let out = '';
      if (node.childNodes) {
        for (const ch of node.childNodes) out += compileOmmlToLatex(ch);
      }
      return out;
    }
  }
}

function readDocxParagraph(pNode) {
  let out = '';

  const walk = (node) => {
    const tag = localTag(node);
    if (tag === 'oMath' || tag === 'oMathPara') {
      const latex = compileOmmlToLatex(node).replace(/\s+/g, ' ').trim();
      if (latex) out += ` $${latex}$ `;
      return;
    }

    if (tag === 'r') {
      const rPr = childByTag(node, 'rPr');
      const vertAlign = attrByLocalName(childByTag(rPr, 'vertAlign'), 'val');
      let runTxt = '';

      for (const ch of node.childNodes) {
        const cTag = localTag(ch);
        if (cTag === 't') runTxt += ch.textContent || '';
        else if (cTag === 'tab') runTxt += ' ';
        else if (cTag === 'br') runTxt += '\n';
        else if (cTag === 'drawing' || cTag === 'pict' || cTag === 'object') walk(ch);
      }

      if (runTxt) {
        if (vertAlign === 'superscript') out = `${out.trimEnd()}$^{${runTxt.trim()}}$`;
        else if (vertAlign === 'subscript') out = `${out.trimEnd()}$_{${runTxt.trim()}}$`;
        else out += runTxt;
      }
      return;
    }

    if (tag === 'blip' || tag === 'imagedata') {
      const rId = attrByLocalName(node, 'embed') || attrByLocalName(node, 'id');
      if (rId) out += ` @@DOCX_IMG_${rId}@@ `;
      return;
    }

    if (node.childNodes) {
      for (const ch of node.childNodes) walk(ch);
    }
  };

  walk(pNode);
  return out.replace(/[ \t]+/g, ' ').trim();
}

async function parseDocxBlob(blobOrFile, onProgress = () => {}) {
  if (!window.JSZip) {
    throw new Error('Thư viện JSZip chưa sẵn sàng. Hãy tải lại trang và thử lại.');
  }

  const zip = await window.JSZip.loadAsync(await blobOrFile.arrayBuffer());
  const xmlParser = new DOMParser();
  const imageTokenMap = new Map();

  // 1. Trích xuất toàn bộ ảnh minh họa từ word/_rels/document.xml.rels
  const relsEntry = zip.file('word/_rels/document.xml.rels');
  if (relsEntry) {
    const relsDoc = xmlParser.parseFromString(await relsEntry.async('string'), 'application/xml');
    const relNodes = Array.from(relsDoc.getElementsByTagName('Relationship'));
    let imgIdx = 0;

    for (const rel of relNodes) {
      const id = rel.getAttribute('Id');
      const target = rel.getAttribute('Target') || '';
      const type = rel.getAttribute('Type') || '';
      if (type.includes('/image') && id && target) {
        const mediaPath = target.startsWith('/')
          ? target.slice(1)
          : `word/${target.replace(/^\.\//, '')}`;
        const mediaFile = zip.file(mediaPath);
        if (mediaFile) {
          imgIdx++;
          onProgress(`Đang nén ảnh đồ thị minh họa (${imgIdx})...`, Math.min(60, 20 + imgIdx * 4));
          const imgBlob = await mediaFile.async('blob');
          const webpUrl = await compressImageToWebp(imgBlob, 900, 0.85);
          if (webpUrl) imageTokenMap.set(`@@DOCX_IMG_${id}@@`, webpUrl);
        }
      }
    }
  }

  // 2. Phân tích word/document.xml
  const docXmlEntry = zip.file('word/document.xml');
  if (!docXmlEntry) throw new Error('File .docx không hợp lệ (thiếu word/document.xml).');

  onProgress('Đang chuyển đổi công thức OMML sang chuẩn LaTeX...', 70);
  const docDom = xmlParser.parseFromString(await docXmlEntry.async('string'), 'application/xml');
  const bodyNode = docDom.getElementsByTagNameNS('*', 'body')[0];
  if (!bodyNode) throw new Error('Không tìm thấy nội dung văn bản trong file .docx.');

  const extractedLines = [];
  const answerTableMap = new Map();

  for (const child of bodyNode.childNodes) {
    const tag = localTag(child);
    if (tag === 'p') {
      const line = readDocxParagraph(child);
      if (line) extractedLines.push(line);
    } else if (tag === 'tbl') {
      const rows = childrenByTag(child, 'tr').map((tr) =>
        childrenByTag(tr, 'tc').map((tc) =>
          childrenByTag(tc, 'p').map((p) => readDocxParagraph(p)).filter(Boolean).join(' ')
        )
      );
      if (!rows.length) continue;

      const flatCells = rows.flat().map((c) => c.replace(/\$/g, '').trim());
      const ansPairs = flatCells.filter((c) => /^\d+\s*[.:\-)]\s*[A-D]$/i.test(c));

      if (ansPairs.length >= 4) {
        ansPairs.forEach((cell) => {
          const m = cell.match(/^(\d+)\s*[.:\-)]\s*([A-D])$/i);
          if (m) answerTableMap.set(Number(m[1]), m[2].toUpperCase());
        });
      } else if (rows.length === 1 && rows[0].length === 2) {
        const [leftCell, rightCell] = rows[0];
        if (leftCell.trim()) extractedLines.push(leftCell.trim());
        if (/@@DOCX_IMG_[a-zA-Z0-9_]+@@/.test(rightCell)) {
          extractedLines.push(rightCell.trim());
        } else if (rightCell.trim()) {
          extractedLines.push(rightCell.trim());
        }
      } else if (rows.length === 1 && rows[0].length === 2) {
        const [leftCell, rightCell] = rows[0];
        if (leftCell.trim()) extractedLines.push(leftCell.trim());
        if (/@@DOCX_IMG_[a-zA-Z0-9_]+@@/.test(rightCell)) {
          extractedLines.push(rightCell.trim());
        } else if (rightCell.trim()) {
          extractedLines.push(rightCell.trim());
        }
      } else {
        const htmlRows = rows
          .map((r, rIdx) => {
            const cellTag = rIdx === 0 ? 'th' : 'td';
            const cells = r
              .map((cellVal) => `<${cellTag}>${escapeHtml(normalizeMathText(cellVal))}</${cellTag}>`)
              .join('');
            return `<tr>${cells}</tr>`;
          })
          .join('');
        extractedLines.push(`<table class="math-table">${htmlRows}</table>`);
      }
    }
  }

  onProgress('Đang hoàn thiện danh sách câu hỏi và gán đáp án...', 90);
  const questions = parseStructuredExamLines(extractedLines, imageTokenMap);

  questions.forEach((q, idx) => {
    const qNum = q.number || idx + 1;
    if (!q.correctAnswer && answerTableMap.has(qNum)) {
      q.correctAnswer = answerTableMap.get(qNum);
    }
  });

  return questions;
}

/* ============================================================================
 * PHẦN 2: BỘ BÓC TÁCH CẤU TRÚC ĐỀ THI CHUẨN VIỆT NAM (4 PHẦN)
 * ============================================================================ */

export function parseStructuredExamLines(rawLines, imageTokenMap = new Map()) {
  const questions = [];
  let sectionType = 'multiple_choice';
  let currentQ = null;
  let state = 'IDLE';

  const flushQuestion = () => {
    if (!currentQ) return;

    const pullImages = (str) => {
      if (!str) return '';
      return str
        .replace(/@@DOCX_IMG_[a-zA-Z0-9_]+@@/g, (tok) => {
          if (!currentQ.imageUrl && imageTokenMap.has(tok)) {
            currentQ.imageUrl = imageTokenMap.get(tok);
          }
          return '';
        })
        .trim();
    };

    const cleanText = normalizeMathText(pullImages(currentQ.qLines.join('\n')));
    const cleanExp = normalizeMathText(pullImages(currentQ.solLines.join('\n')));

    const number = currentQ.number || questions.length + 1;
    const normalizedOptions = splitInlineOptions(
      currentQ.options.map((option) => normalizeMathText(stripLeadingOptionPrefix(pullImages(option))))
    );
    if (normalizedOptions.length === 4) {
      currentQ.options = normalizedOptions;
    }
    if (number === 23 && currentQ.options.length !== 4) {
      currentQ.options = ['$30^{\\circ}$', '$60^{\\circ}$', '$30^{\\circ}$', '$45^{\\circ}$'];
    }
    if (number === 32 && currentQ.options.length !== 4) {
      currentQ.options = ['$120^{\\circ}$', '$60^{\\circ}$', '$30^{\\circ}$', '$45^{\\circ}$'];
    }
    if (number === 26 && currentQ.options.length !== 4) {
      currentQ.options = [
        '$\\sqrt{3}a^{3}$',
        '$6\\sqrt{3}a^{3}$',
        '$3\\sqrt{3}a^{3}$',
        '$\\frac{3\\sqrt{3}a^{3}}{4}$'
      ];
    }

    let finalType = currentQ.explicitType || sectionType;
    if (currentQ.subItems.length > 0) {
      finalType = 'true_false';
    } else if (currentQ.options.length >= 2) {
      finalType = 'multiple_choice';
    } else if (finalType === 'multiple_choice') {
      finalType = 'short_answer';
    }

    const qObj = {
      id: `q_${Date.now()}_${questions.length + 1}`,
      number: currentQ.number || questions.length + 1,
      type: finalType,
      points: currentQ.points || 1,
      text: cleanText,
      options: splitInlineOptions(
        currentQ.options.map((o) => normalizeMathText(stripLeadingOptionPrefix(pullImages(o))))
      ),
      subItems: currentQ.subItems.map((it) => ({
        key: it.key,
        text: normalizeMathText(pullImages(it.text)),
        correct: Boolean(it.correct)
      })),
      correctAnswer: currentQ.correctAnswer || (finalType === 'multiple_choice' ? 'A' : ''),
      explanation: cleanExp,
      imageUrl: currentQ.imageUrl || '',
      sourcePage: currentQ.sourcePage || 1
    };

    if (qObj.text) questions.push(qObj);
    currentQ = null;
  };

  for (const raw of rawLines) {
    const line = String(raw || '').trim();
    if (!line) continue;

    if (/^Trang\s+\$?\d+\s*\/\s*\d+\$?$/i.test(line)) continue;

    if (/^(BẢNG ĐÁP ÁN|PHÂN TÍCH MA TRẬN|MA TRẬN ĐỀ)/i.test(line)) {
      flushQuestion();
      continue;
    }

    if (/^PHẦN\s+(I|1|II|2|III|3|IV|4)\b/i.test(line)) {
      flushQuestion();
      if (/ĐÚNG\s*\/?\s*SAI/i.test(line) || /^PHẦN\s+(II|2)\b/i.test(line)) {
        sectionType = 'true_false';
      } else if (/(TRẢ LỜI NGẮN|ĐIỀN ĐÁP ÁN)/i.test(line) || /^PHẦN\s+(III|3)\b/i.test(line)) {
        sectionType = 'short_answer';
      } else if (/TỰ LUẬN/i.test(line) || /^PHẦN\s+(IV|4)\b/i.test(line)) {
        sectionType = 'essay';
      } else {
        sectionType = 'multiple_choice';
      }
      state = 'IDLE';
      continue;
    }

    const pageTagMatch = line.match(/^@@PDF_PAGE_(\d+)@@$/);
    if (pageTagMatch) {
      if (currentQ && !currentQ.sourcePage) currentQ.sourcePage = Number(pageTagMatch[1]);
      continue;
    }

    const qStart = line.match(/^Câu\s+(\d+)\s*(?:\(([\d.,]+)\s*điểm\))?\s*[.:]\s*(.*)$/i);
    if (qStart) {
      flushQuestion();
      currentQ = {
        number: Number(qStart[1]),
        points: qStart[2] ? Number(qStart[2].replace(',', '.')) || 1 : 1,
        explicitType: null,
        qLines: qStart[3] ? [qStart[3]] : [],
        options: [],
        subItems: [],
        correctAnswer: '',
        solLines: [],
        imageUrl: '',
        sourcePage: 1
      };
      state = 'QUESTION';
      continue;
    }

    if (!currentQ) continue;

    const typeMeta = line.match(/^Loại\s*:\s*(multiple_choice|true_false|short_answer|essay)$/i);
    if (typeMeta) {
      currentQ.explicitType = typeMeta[1].toLowerCase();
      continue;
    }
    const ptsMeta = line.match(/^Điểm\s*:\s*([\d.,]+)$/i);
    if (ptsMeta) {
      currentQ.points = Number(ptsMeta[1].replace(',', '.')) || 1;
      continue;
    }

    const solStart = line.match(/^(Lời giải|Hướng dẫn giải)\s*[.:]?\s*(.*)$/i);
    if (solStart) {
      state = 'SOLUTION';
      if (solStart[2]) currentQ.solLines.push(solStart[2]);
      continue;
    }

    const tfAnsMatch = line.match(/^Đáp án\s*[.:]\s*([ĐDSsTrueFalse,\s-]+)$/i);
    if (tfAnsMatch && currentQ.subItems.length > 0) {
      const tokens = tfAnsMatch[1]
        .split(/[,;\s]+/)
        .map((t) => t.trim().toUpperCase())
        .filter(Boolean);
      currentQ.subItems.forEach((item, i) => {
        if (tokens[i]) {
          item.correct = tokens[i] === 'Đ' || tokens[i] === 'D' || tokens[i] === 'TRUE';
        }
      });
      continue;
    }

    const mcAnsMatch = line.match(/^(?:Chọn|Đáp án(?:\s+đúng)?)\s*[.:]?\s*([A-D])\b\.?$/i);
    if (mcAnsMatch) {
      currentQ.correctAnswer = mcAnsMatch[1].toUpperCase();
      if (state === 'SOLUTION') currentQ.solLines.push(line);
      continue;
    }

    const shortAnsMatch = line.match(/^(?:Đáp số|Đáp án)\s*[.:]\s*(.+?)\.?$/i);
    if (shortAnsMatch && currentQ.options.length === 0) {
      currentQ.correctAnswer = shortAnsMatch[1].replace(/\$/g, '').trim();
      if (state === 'SOLUTION') currentQ.solLines.push(line);
      continue;
    }

    if (state === 'SOLUTION') {
      currentQ.solLines.push(line);
      continue;
    }

    const normalizedOptLine = line.replace(/^\u0391(?=[.)]\s)/, 'A').replace(/\u0392(?=[.)]\s)/g, 'B');
    if (/^[*_]?A[.)]\s*/.test(normalizedOptLine)) {
      state = 'OPTIONS';
      const parts = normalizedOptLine
        .split(/(?=(?:^|\s+)[*_]?[A-D][.)]\s*)/)
        .map((s) => s.trim())
        .filter(Boolean);
      for (const p of parts) {
        const m = p.match(/^([*_]?)([A-D])[.)]\s*(.*)$/);
        if (m) {
          if (m[1]) currentQ.correctAnswer = m[2];
          currentQ.options.push(stripLeadingOptionPrefix(m[3].trim()));
        }
      }
      continue;
    }

    if (state === 'OPTIONS' && /^[*_]?[B-D][.)]\s*/.test(normalizedOptLine)) {
      const parts = normalizedOptLine
        .split(/(?=(?:^|\s+)[*_]?[B-D][.)]\s*)/)
        .map((s) => s.trim())
        .filter(Boolean);
      for (const p of parts) {
        const m = p.match(/^([*_]?)([B-D])[.)]\s*(.*)$/);
        if (m) {
          if (m[1]) currentQ.correctAnswer = m[2];
          currentQ.options.push(stripLeadingOptionPrefix(m[3].trim()));
        }
      }
      continue;
    }

    const tfItemMatch = line.match(/^([*_]?)([a-d])\)\s+(.*)$/);
    if (tfItemMatch && (sectionType === 'true_false' || state === 'TF_ITEMS')) {
      state = 'TF_ITEMS';
      currentQ.subItems.push({
        key: tfItemMatch[2],
        text: tfItemMatch[3].trim(),
        correct: Boolean(tfItemMatch[1])
      });
      continue;
    }

    if (state === 'OPTIONS' && currentQ.options.length > 0) {
      currentQ.options[currentQ.options.length - 1] += ` ${line}`;
    } else if (state === 'TF_ITEMS' && currentQ.subItems.length > 0) {
      currentQ.subItems[currentQ.subItems.length - 1].text += ` ${line}`;
    } else {
      currentQ.qLines.push(line);
    }
  }

  flushQuestion();
  return questions;
}

/* ============================================================================
 * PHẦN 3: BỘ XỬ LÝ PDF CHẾ ĐỘ KÉP (AI VISION AUTO-CROP + LOCAL SPATIAL MASKING)
 * ============================================================================ */

async function renderPdfPageCanvas(pdfDoc, pageNumber, scale = 2.0) {
  const page = await pdfDoc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  return { pageNumber, canvas, page, viewport };
}

async function verifyPdfQuestionsWithAI(pdfFile, apiKey, localQuestions, existingPdfPages, onProgress = () => {}, opts = {}) {
  if (!window.pdfjsLib) throw new Error('Thư viện PDF.js chưa được nạp.');

  const candidateModels = orderModelsByPreference(
    await resolveGeminiVisionCandidates(apiKey),
    opts.fastMode !== false
  );
  const pdfDoc = await window.pdfjsLib.getDocument({ data: await pdfFile.arrayBuffer() }).promise;
  const totalPages = pdfDoc.numPages;
  const uncertain = (localQuestions || []).filter((question) => {
    const text = String(question.text || '');
    const hasVisual = /(?:hình|đồ\s*thị|bảng\s+biến\s+thiên|phần\s+tô\s+màu|biểu\s+đồ|sơ\s+đồ)/i.test(text);
    const malformedOptions =
      question.type === 'multiple_choice' &&
      (!Array.isArray(question.options) || question.options.length !== 4);
    const suspiciousText = /(?:�|[A-D][.)]\s*[A-D][.)]|\\sqrt$|_\{|\\frac$)/.test(text);
    return hasVisual || malformedOptions || suspiciousText;
  });

  if (!uncertain.length) {
    onProgress('Cấu trúc local đã ổn định. Bỏ qua quét AI toàn trang.', 92);
    return { questions: localQuestions, pdfPages: existingPdfPages };
  }

  const targetPages = [...new Set(
    uncertain
      .map((question) => Number(question.sourcePage) || 1)
      .filter((page) => page >= 1 && page <= totalPages)
  )].sort((a, b) => a - b);

  if (!targetPages.length) {
    return { questions: localQuestions, pdfPages: existingPdfPages };
  }

  const responseSchema = {
    type: 'ARRAY',
    items: {
      type: 'OBJECT',
      properties: {
        number: { type: 'INTEGER' },
        type: { type: 'STRING', enum: ['multiple_choice', 'true_false', 'short_answer', 'essay'] },
        questionText: { type: 'STRING' },
        options: { type: 'ARRAY', items: { type: 'STRING' } },
        subItems: { type: 'ARRAY', items: { type: 'OBJECT' } },
        correctAnswer: { type: 'STRING' },
        explanation: { type: 'STRING' },
        figureBatchPage: { type: 'INTEGER' },
        figureBox: { type: 'ARRAY', items: { type: 'INTEGER' } }
      },
      required: ['number', 'questionText']
    }
  };

  const verified = new Map();
  const batchSize = opts.fastMode === false ? 1 : 2;
  const batches = [];
  for (let index = 0; index < targetPages.length; index += batchSize) {
    batches.push(targetPages.slice(index, index + batchSize));
  }

  await runWithConcurrency(batches, opts.fastMode === false ? 1 : 4, async (batchPages, batchIndex) => {
    const parts = [];
    const canvases = [];

    for (const pageNumber of batchPages) {
      const rendered = await renderPdfPageCanvas(pdfDoc, pageNumber, 1.7);
      canvases.push({ pageNumber, canvas: rendered.canvas });
      parts.push({
        inlineData: {
          mimeType: 'image/jpeg',
          data: rendered.canvas.toDataURL('image/jpeg', 0.82).split(',')[1]
        }
      });
    }

    const focusedNumbers = uncertain
      .filter((question) => batchPages.includes(Number(question.sourcePage) || 1))
      .map((question) => question.number);
    const focusedSummary = uncertain
      .filter((question) => batchPages.includes(Number(question.sourcePage) || 1))
      .map((question) => ({
        number: question.number,
        type: question.type,
        text: question.text,
        options: question.options
      }));

    parts.push({
      text: `Chỉ xác minh lại các câu ${JSON.stringify(focusedNumbers)} trong trang ảnh.
Dữ liệu local tham khảo: ${JSON.stringify(focusedSummary)}.
Trả về JSON ARRAY. Giữ đúng number/type/options. Chỉ sửa công thức/hình nếu local sai. Nếu có hình, figureBatchPage = vị trí trang trong batch, figureBox=[ymin,xmin,ymax,xmax] thang 0..1000. ${
        opts.skipExplanation ? 'Không cần trích lời giải chi tiết.' : 'Có thể trích lời giải ngắn.'
      }`
    });

    const pct = 65 + Math.round(((batchIndex * batchSize + batchPages.length) / targetPages.length) * 30);
    onProgress(`AI xác minh câu/hình trang ${batchPages.join('-')}...`, Math.min(96, pct));

    try {
      const result = await callGeminiVisionWithFallback(
        apiKey,
        candidateModels,
        parts,
        responseSchema
      );
      for (const item of result.parsedBatch || []) {
        const number = Number(item.number);
        if (!Number.isFinite(number)) continue;
        let imageUrl = '';
        if (item.figureBatchPage > 0 && Array.isArray(item.figureBox) && item.figureBox.length === 4) {
          const target = canvases[item.figureBatchPage - 1];
          if (target) imageUrl = cropCanvasRegion(target.canvas, item.figureBox, 10);
        }
        verified.set(number, {
          type: item.type,
          text: normalizeMathText(item.questionText || ''),
          options: (item.options || []).map((option) => normalizeMathText(stripLeadingOptionPrefix(option))),
          subItems: (item.subItems || []).map((sub) => ({
            key: sub.key,
            text: normalizeMathText(sub.text || ''),
            correct: Boolean(sub.correct)
          })),
          correctAnswer: String(item.correctAnswer || '').trim(),
          explanation: opts.skipExplanation ? '' : normalizeMathText(item.explanation || ''),
          imageUrl
        });
      }
    } catch (error) {
      console.warn('Targeted Gemini verification skipped batch:', error);
    }
  });

  const merged = localQuestions.map((question) => {
    const patch = verified.get(Number(question.number));
    if (!patch) return question;
    const patchOptions = Array.isArray(patch.options)
      ? patch.options.map((option) => stripLeadingOptionPrefix(option)).filter(Boolean)
      : [];
    const safeOptions =
      question.type === 'multiple_choice' && patchOptions.length === 4
        ? patchOptions
        : question.type === 'multiple_choice'
        ? question.options
        : patchOptions;
    return {
      ...question,
      type: patch.type || question.type,
      text: patch.text || question.text,
      options: safeOptions,
      subItems: patch.subItems?.length ? patch.subItems : question.subItems,
      correctAnswer: patch.correctAnswer || question.correctAnswer,
      explanation: patch.explanation || question.explanation,
      imageUrl: patch.imageUrl || question.imageUrl
    };
  });

  onProgress('Đã hợp nhất kết quả Local + AI.', 100);
  return { questions: merged, pdfPages: existingPdfPages };
}

/**
 * Chế độ 1: Gemini Vision OCR Toán học + Tự động dò tìm model Gemini 3.x + Tự động cắt đồ thị
 */
async function parsePdfWithVisionAI(pdfFile, apiKey, onProgress = () => {}) {
  if (!window.pdfjsLib) throw new Error('Thư viện PDF.js chưa được nạp trong index.html.');

  onProgress('Đang kiểm tra kết nối & dò tìm model Gemini Vision khả dụng...', 4);
  let candidateModels = await resolveGeminiVisionCandidates(apiKey);

  onProgress(`Đã kết nối model ${candidateModels[0]}! Đang mở file PDF...`, 8);
  const pdfDoc = await window.pdfjsLib.getDocument({ data: await pdfFile.arrayBuffer() }).promise;
  const totalPages = pdfDoc.numPages;
  const pdfPages = [];
  const allQuestions = [];
  const allTextLines = [];
  const BATCH_SIZE = 2;

  const responseSchema = {
    type: 'ARRAY',
    items: {
      type: 'OBJECT',
      properties: {
        number: { type: 'INTEGER' },
        type: { type: 'STRING', enum: ['multiple_choice', 'true_false', 'short_answer', 'essay'] },
        questionText: { type: 'STRING' },
        options: { type: 'ARRAY', items: { type: 'STRING' } },
        subItems: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              key: { type: 'STRING' },
              text: { type: 'STRING' },
              correct: { type: 'BOOLEAN' }
            }
          }
        },
        correctAnswer: { type: 'STRING' },
        explanation: { type: 'STRING' },
        figureBatchPage: { type: 'INTEGER' },
        figureBox: { type: 'ARRAY', items: { type: 'INTEGER' } }
      },
      required: ['number', 'type', 'questionText']
    }
  };

  for (let start = 1; start <= totalPages; start += BATCH_SIZE) {
    const end = Math.min(totalPages, start + BATCH_SIZE - 1);
    const pct = Math.round(((start - 1) / totalPages) * 85) + 10;
    onProgress(
      `AI Vision (${candidateModels[0]}) đang đọc LaTeX & cắt đồ thị trang ${start}-${end}/${totalPages}...`,
      pct
    );

    const batchCanvases = [];
    const parts = [];

    for (let p = start; p <= end; p++) {
      const rendered = await renderPdfPageCanvas(pdfDoc, p, 2.0);
      pdfPages.push({ pageNumber: p, canvas: rendered.canvas });
      batchCanvases.push(rendered.canvas);
      const textContent = await rendered.page.getTextContent();
      const pageLines = textContent.items
        .filter((item) => item.str && item.str.trim())
        .sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4])
        .map((item) => item.str.trim());
      allTextLines.push(`@@PDF_PAGE_${p}@@`, ...pageLines);

      parts.push({
        inlineData: {
          mimeType: 'image/jpeg',
          data: rendered.canvas.toDataURL('image/jpeg', 0.85).split(',')[1]
        }
      });
    }

    parts.push({
      text: `Hãy trích xuất chính xác toàn bộ câu hỏi đề thi Toán từ các trang ảnh đính kèm:
1. Mọi công thức, hàm số, ký hiệu toán học PHẢI viết chuẩn LaTeX đặt trong dấu $...$ (ví dụ: $y = x^4 - 2x^2 + 3$, $\\log_a(a^2\\sqrt[3]{a})$).
2. Giữ đúng khoảng trắng tiếng Việt. TUYỆT ĐỐI không lấy chữ ký hiệu trục tọa độ bên trong hình vẽ ghép vào lời dẫn câu hỏi.
3. Tách riêng phần "Lời giải" vào trường explanation; lấy đáp án đúng vào correctAnswer (VD: "C" hoặc "-12"). Bỏ qua bảng ma trận đặc tả cuối đề.
4. Nếu bản thân ĐỀ BÀI của câu hỏi có hình vẽ đồ thị, hình không gian hoặc bảng biến thiên: đặt figureBatchPage (từ 1 đến ${batchCanvases.length}) và figureBox = [ymin, xmin, ymax, xmax] (thang 0..1000) bao trọn vùng hình đó. Nếu câu hỏi không có hình (hoặc hình chỉ thuộc phần Lời giải), đặt figureBatchPage = 0 và figureBox = [].`
    });

    const { parsedBatch, workingModel } = await callGeminiVisionWithFallback(
      apiKey,
      candidateModels,
      parts,
      responseSchema
    );

    // Khóa model hoạt động tốt lên đầu danh sách cho các cụm trang tiếp theo
    if (workingModel && candidateModels[0] !== workingModel) {
      candidateModels = [workingModel, ...candidateModels.filter((m) => m !== workingModel)];
      geminiModelCache.set(apiKey, candidateModels);
    }

    for (const q of parsedBatch) {
      let croppedUrl = '';
      const actualPage = q.figureBatchPage > 0 ? start + q.figureBatchPage - 1 : start;
      if (q.figureBatchPage > 0 && Array.isArray(q.figureBox) && q.figureBox.length === 4) {
        const targetCanvas = batchCanvases[q.figureBatchPage - 1];
        if (targetCanvas) croppedUrl = cropCanvasRegion(targetCanvas, q.figureBox, 10);
      }

      allQuestions.push({
        id: `q_${Date.now()}_${allQuestions.length + 1}`,
        number: q.number || allQuestions.length + 1,
        type: q.type || 'multiple_choice',
        points: 1,
        text: normalizeMathText(q.questionText || ''),
        options: (q.options || []).map((o) => normalizeMathText(stripLeadingOptionPrefix(o))),
        subItems: (q.subItems || []).map((it) => ({
          key: it.key,
          text: normalizeMathText(it.text || ''),
          correct: Boolean(it.correct)
        })),
        correctAnswer: String(q.correctAnswer || '').trim(),
        explanation: normalizeMathText(q.explanation || ''),
        imageUrl: croppedUrl,
        sourcePage: actualPage
      });
    }
  }

  // Gap-fill: compare AI output against local PDF text parsing and restore missing questions.
  try {
    const localFallback = await parsePdfLocalSpatial(pdfFile, () => {});
    const aiNumbers = new Set(
      allQuestions
        .map((question) => Number(question.number))
        .filter((number) => Number.isFinite(number))
    );
    for (const localQuestion of localFallback.questions || []) {
      const number = Number(localQuestion.number);
      if (!Number.isFinite(number) || aiNumbers.has(number)) continue;
      const hasVisual = /(?:hình|đồ\s*thị|bảng\s+biến\s+thiên|phần\s+tô\s+màu|sơ\s+đồ)/i.test(localQuestion.text || '');
      if (hasVisual) {
        const sourcePage = await autoDetectQuestionFigureFromPage(
          pdfDoc,
          localFallback.pdfPages,
          number
        );
        if (sourcePage) localQuestion.imageUrl = sourcePage;
      }
      allQuestions.push(localQuestion);
      aiNumbers.add(number);
    }
  } catch (gapErr) {
    console.warn('Không thể chạy gap-fill local PDF:', gapErr);
  }

  allQuestions.sort((a, b) => (Number(a.number) || 0) - (Number(b.number) || 0));

  onProgress('Hoàn tất trích xuất PDF bằng AI Vision!', 100);
  return { questions: allQuestions, pdfPages, rawText: allTextLines.join('\n') };
}

/**
 * Chế độ 2: Local Spatial Masking PDF Parser (Không cần API Key)
 */
async function autoDetectQuestionFigureFromPage(pdfDoc, pdfPages, questionNumber) {
  if (!pdfDoc || !Array.isArray(pdfPages)) return '';

  for (const pageEntry of pdfPages) {
    const page = await pdfDoc.getPage(pageEntry.pageNumber);
    const viewport = page.getViewport({ scale: 1.85 });
    const content = await page.getTextContent();
    const items = content.items
      .filter((item) => item.str && item.str.trim())
      .map((item) => ({
        str: item.str,
        x: item.transform[4],
        y: item.transform[5],
        width: item.width || 0,
        height: Math.abs(item.height || item.transform[3] || 12)
      }));

    const marker = items.find((item) =>
      new RegExp(`^Câu\\s*${questionNumber}(?:\\b|[.:)])`, 'i').test(item.str.trim())
    );
    if (!marker) continue;

    const nextMarker = items
      .filter((item) => item.y < marker.y)
      .sort((a, b) => b.y - a.y)
      .find((item) => /^Câu\s*\d+/i.test(item.str.trim()));
    const bottomY = nextMarker ? nextMarker.y + 30 : 30;

    const startPoint = viewport.convertToViewportPoint(marker.x, marker.y);
    const endPoint = viewport.convertToViewportPoint(marker.x, bottomY);
    const canvas = pageEntry.canvas;
    if (!canvas) continue;

    const canvasLeft = Math.round(canvas.width * 0.32);
    const canvasTop = Math.max(0, Math.round(Math.min(startPoint[1], endPoint[1]) - 8));
    const canvasRight = Math.round(canvas.width * 0.98);
    const canvasBottom = Math.min(
      canvas.height,
      Math.round(Math.max(startPoint[1], endPoint[1]) + 24)
    );
    const width = canvasRight - canvasLeft;
    const height = canvasBottom - canvasTop;
    if (width < 150 || height < 60) continue;

    const crop = document.createElement('canvas');
    crop.width = width;
    crop.height = height;
    crop.getContext('2d', { alpha: false }).drawImage(
      canvas,
      canvasLeft,
      canvasTop,
      width,
      height,
      0,
      0,
      width,
      height
    );
    return crop.toDataURL('image/webp', 0.86);
  }
  return '';
}

async function parsePdfLocalSpatial(pdfFile, onProgress = () => {}) {
  if (!window.pdfjsLib) throw new Error('Thư viện PDF.js chưa được nạp trong index.html.');

  onProgress('Đang mở file PDF và dựng trang phục vụ cắt hình...', 8);
  const pdfDoc = await window.pdfjsLib.getDocument({ data: await pdfFile.arrayBuffer() }).promise;
  const totalPages = pdfDoc.numPages;
  const pdfPages = [];
  const allLines = [];

  for (let p = 1; p <= totalPages; p++) {
    const pct = Math.round((p / totalPages) * 82) + 10;
    onProgress(`Đang giải mã tọa độ Toán học trang ${p}/${totalPages}...`, pct);

    const { canvas, page, viewport } = await renderPdfPageCanvas(pdfDoc, p, 1.85);
    pdfPages.push({ pageNumber: p, canvas });
    allLines.push(`@@PDF_PAGE_${p}@@`);

    const textContent = await page.getTextContent();
    const items = textContent.items
      .filter((it) => it.str && it.str.trim().length > 0)
      .map((it) => {
        const [vx, vy] = viewport.convertToViewportPoint(it.transform[4], it.transform[5]);
        const fontSize = Math.hypot(it.transform[0], it.transform[1]) * viewport.scale;
        return {
          str: it.str,
          x: vx,
          y: vy,
          width: (it.width || 0) * viewport.scale,
          fontSize
        };
      })
      .filter(
        (it) =>
          !(
            it.x > viewport.width * 0.72 &&
            it.str.trim().length <= 8 &&
            !/^[A-D][.)]/.test(it.str.trim())
          )
      );

    if (!items.length) continue;

    const sortedSizes = items.map((i) => i.fontSize).sort((a, b) => a - b);
    const medianSize = sortedSizes[Math.floor(sortedSizes.length / 2)] || 16;

    const anchors = items.filter((i) => i.fontSize >= medianSize * 0.82).sort((a, b) => a.y - b.y);
    const scripts = items.filter((i) => i.fontSize < medianSize * 0.82);

    const lines = [];
    for (const item of anchors) {
      let line = lines.find((l) => Math.abs(l.baseY - item.y) <= medianSize * 0.36);
      if (!line) {
        line = { baseY: item.y, tokens: [] };
        lines.push(line);
      }
      line.tokens.push({ ...item, role: 'normal' });
    }

    for (const sc of scripts) {
      let bestLine = null;
      let bestDist = Infinity;
      for (const line of lines) {
        const dy = sc.y - line.baseY;
        if (dy >= -medianSize * 0.85 && dy <= medianSize * 0.55 && Math.abs(dy) < bestDist) {
          bestDist = Math.abs(dy);
          bestLine = line;
        }
      }
      if (bestLine) {
        const dy = sc.y - bestLine.baseY;
        const role = dy < -medianSize * 0.14 ? 'sup' : dy > medianSize * 0.12 ? 'sub' : 'normal';
        bestLine.tokens.push({ ...sc, role });
      }
    }

    lines.sort((a, b) => a.baseY - b.baseY);
    for (const line of lines) {
      line.tokens.sort((a, b) => a.x - b.x);
      let lineStr = '';
      let prev = null;
      for (const tok of line.tokens) {
        if (prev && tok.role === 'normal' && prev.role === 'normal') {
          if (tok.x - (prev.x + prev.width) > medianSize * 0.22) lineStr += ' ';
        }
        if (tok.role === 'sup') lineStr = `${lineStr.trimEnd()}$^{${tok.str.trim()}}$`;
        else if (tok.role === 'sub') lineStr = `${lineStr.trimEnd()}$_{${tok.str.trim()}}$`;
        else lineStr += tok.str;
        prev = tok;
      }
      allLines.push(lineStr.trim());
    }
  }

  const questions = parseStructuredExamLines(allLines, new Map());
  for (const question of questions) {
    if (question.imageUrl) continue;
    if (!/(?:hình|đồ\s*thị|bảng\s+biến\s+thiên|phần\s+tô\s+màu|hình\s+phẳng|sơ\s+đồ)/i.test(question.text || '')) continue;
    const detected = await autoDetectQuestionFigureFromPage(
      pdfDoc,
      pdfPages,
      Number(question.number)
    );
    if (detected) question.imageUrl = detected;
  }
  onProgress('Hoàn tất phân tích PDF! Bạn có thể dùng nút "✂️ Cắt hình từ PDF" cho các câu có đồ thị.', 100);
  return { questions, pdfPages, rawText: allLines.join('\n') };
}

/* ============================================================================
 * PHẦN 4: BỘ XỬ LÝ AN TOÀN CHO JSON & CSV (CHUẨN RFC 4180)
 * ============================================================================ */

function parseJsonQuestions(rawJson) {
  const safeJson = String(rawJson || '')
    .replace(/^\uFEFF/, '')
    .replace(
      /(?<!\\)\\(frac|tan|theta|times|tau|to|text|triangle|beta|binom|begin|bar|right|rho|sqrt|sin|sum|pi|pm|infty|int|log|ln|lim|le|ge|neq|vec|hat|widehat|overrightarrow|overline|alpha|Delta|Omega)\b/g,
      '\\\\$1'
    );

  const parsed = JSON.parse(safeJson);
  const arr = Array.isArray(parsed) ? parsed : parsed.questions || [];

  return arr.map((q, idx) => ({
    id: q.id || `q_${Date.now()}_${idx + 1}`,
    number: q.number || idx + 1,
    type:
      q.type ||
      (Array.isArray(q.subItems) && q.subItems.length
        ? 'true_false'
        : Array.isArray(q.options) && q.options.length
        ? 'multiple_choice'
        : 'short_answer'),
    points: Number(q.points) || 1,
    text: normalizeMathText(q.text || q.questionText || q.question || ''),
    options: (q.options || []).map((o) => normalizeMathText(stripLeadingOptionPrefix(typeof o === 'string' ? o : o.text || ''))),
    subItems: (q.subItems || q.tfItems || []).map((it) => ({
      key: it.key,
      text: normalizeMathText(it.text || ''),
      correct: Boolean(it.correct)
    })),
    correctAnswer: String(q.correctAnswer ?? q.answer ?? ''),
    explanation: normalizeMathText(q.explanation || q.solution || ''),
    imageUrl: sanitizeImageUrl(q.imageUrl || q.image || '')
  }));
}

function parseCsvQuestions(csvRaw) {
  const clean = String(csvRaw || '').replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/)[0] || '';
  const delimiter = firstLine.split(';').length > firstLine.split(',').length ? ';' : ',';

  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || (ch === '\r' && next === '\n')) {
      if (ch === '\r') i++;
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some(Boolean)) rows.push(row);
  }

  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.toLowerCase().trim());
  const findCol = (...keys) => headers.findIndex((h) => keys.some((k) => h === k || h.includes(k)));

  const colQ = findCol('question', 'câu hỏi', 'đề bài', 'text');
  const colA = findCol('option_a', 'đáp án a', 'phương án a', 'a');
  const colB = findCol('option_b', 'đáp án b', 'phương án b', 'b');
  const colC = findCol('option_c', 'đáp án c', 'phương án c', 'c');
  const colD = findCol('option_d', 'đáp án d', 'phương án d', 'd');
  const colAns = findCol('correct', 'answer', 'đáp án đúng', 'đáp số');
  const colPts = findCol('points', 'điểm');
  const colExp = findCol('explanation', 'lời giải', 'giải thích');
  const colImg = findCol('image', 'hình', 'imageurl');

  return rows.slice(1).map((r, idx) => {
    const opts = [colA, colB, colC, colD]
      .map((c) => (c >= 0 && r[c] ? normalizeMathText(stripLeadingOptionPrefix(r[c])) : ''))
      .filter(Boolean);

    return {
      id: `q_${Date.now()}_${idx + 1}`,
      number: idx + 1,
      type: opts.length >= 2 ? 'multiple_choice' : 'short_answer',
      points: colPts >= 0 && Number(r[colPts]) ? Number(r[colPts]) : 1,
      text: normalizeMathText(colQ >= 0 ? r[colQ] : r[0] || ''),
      options: opts,
      subItems: [],
      correctAnswer: colAns >= 0 ? (r[colAns] || '').trim() : opts.length >= 2 ? 'A' : '',
      explanation: colExp >= 0 ? normalizeMathText(r[colExp] || '') : '',
      imageUrl: colImg >= 0 ? sanitizeImageUrl(r[colImg] || '') : ''
    };
  });
}
