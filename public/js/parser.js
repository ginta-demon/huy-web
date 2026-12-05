/**
 * Smart Quiz Parser: hỗ trợ nhập đề từ JSON, CSV, hoặc văn bản thuần (TXT).
 * Hỗ trợ 4 dạng câu hỏi chuẩn THPT 2025:
 *  - mcq: Trắc nghiệm nhiều phương án (A, B, C, D)
 *  - true_false: Đúng/Sai gồm các ý a), b), c), d)
 *  - short_answer: Trả lời ngắn (so khớp đáp án chuẩn hóa)
 *  - essay: Tự luận
 * Hỗ trợ thêm: Phần (Section), Điểm, Hình (URL), Lời giải, và công thức LaTeX ($...$).
 */

export function parseQuizContent(rawText, filename = '') {
  const text = (rawText || '').trim();
  if (!text) throw new Error('Nội dung đề bài đang trống.');

  const lowerName = filename.toLowerCase();
  if (lowerName.endsWith('.json') || text.startsWith('[') || text.startsWith('{')) {
    return parseJsonQuiz(text);
  }
  if (lowerName.endsWith('.csv')) {
    return parseCsvQuiz(text);
  }
  return parsePlainTextQuiz(text);
}

export function serializeQuestionsAsText(questions = []) {
  const sections = new Map();

  for (const question of questions) {
    const section = String(question.section || '').trim();
    if (!sections.has(section)) sections.set(section, []);
    sections.get(section).push(question);
  }

  const blocks = [];
  let questionNumber = 1;
  for (const [section, sectionQuestions] of sections) {
    if (section) blocks.push(section);
    for (const question of sectionQuestions) {
      const lines = [`Câu ${questionNumber}: ${question.prompt || ''}`];

      if (question.type === 'mcq') {
        (question.options || []).forEach((option, index) => {
          lines.push(`${String.fromCharCode(65 + index)}. ${option}`);
        });
        lines.push(`Đáp án: ${String.fromCharCode(65 + (Number(question.correctIndex) || 0))}`);
      } else if (question.type === 'true_false') {
        (question.items || []).forEach((item, index) => {
          const answer = item.correct ? 'Đúng' : 'Sai';
          lines.push(`${String.fromCharCode(97 + index)}) ${item.text} [Đáp án: ${answer}]`);
        });
      } else if (question.type === 'short_answer') {
        lines.push('Loại: short_answer');
        lines.push(`Đáp số: ${question.correctAnswer || ''}`);
      } else {
        lines.push('Loại: essay');
      }

      if (question.points) lines.push(`Điểm: ${question.points}`);
      if (question.explanation) lines.push(`Lời giải: ${question.explanation}`);
      blocks.push(lines.join('\n'));
      questionNumber++;
    }
  }
  return blocks.join('\n\n');
}

function parseJsonQuiz(text) {
  const parsed = JSON.parse(text);
  const list = Array.isArray(parsed) ? parsed : parsed.questions;
  if (!Array.isArray(list) || !list.length) {
    throw new Error('File JSON phải chứa mảng câu hỏi hoặc thuộc tính "questions".');
  }
  return list.map((q, idx) => normalizeQuestion(q, idx));
}

function parseCsvQuiz(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) throw new Error('File CSV cần có dòng tiêu đề và ít nhất 1 câu hỏi.');
  const questions = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvRow(lines[i]);
    if (cols.length < 3) continue;
    const [prompt, optA, optB, optC, optD, answerLetter, points, explanation, imageUrl] = cols;
    const options = [optA, optB, optC, optD].filter((o) => o && o.trim() !== '');
    const letter = (answerLetter || 'A').trim().toUpperCase();
    const correctIndex = Math.max(0, ['A', 'B', 'C', 'D'].indexOf(letter));
    questions.push(
      normalizeQuestion(
        {
          type: options.length >= 2 ? 'mcq' : 'essay',
          prompt,
          options,
          correctIndex,
          points: Number(points) || 1,
          explanation: explanation || '',
          imageUrl: imageUrl || ''
        },
        questions.length
      )
    );
  }
  if (!questions.length) throw new Error('Không đọc được câu hỏi nào từ CSV.');
  return questions;
}

function splitCsvRow(row) {
  const result = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < row.length; i++) {
    const ch = row[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function parsePlainTextQuiz(text) {
  const linesAll = text.split(/\r?\n/);
  const questions = [];
  let currentSection = '';
  let currentBlockLines = [];

  const flushBlock = () => {
    if (!currentBlockLines.length) return;
    const q = parseSingleTextBlock(currentBlockLines, currentSection, questions.length);
    if (q) questions.push(q);
    currentBlockLines = [];
  };

  for (const rawLine of linesAll) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^(?:PHẦN|Phần|Part)\s+[IVX0-9]+/i.test(line)) {
      flushBlock();
      currentSection = line;
      continue;
    }

    if (/^(?:Câu|Question|Q)\s*\d+\s*[:.)]/i.test(line)) {
      flushBlock();
      currentBlockLines.push(line);
    } else if (currentBlockLines.length) {
      currentBlockLines.push(line);
    }
  }
  flushBlock();

  if (!questions.length) {
    throw new Error(
      'Không nhận diện được câu hỏi. Hãy bắt đầu mỗi câu bằng "Câu 1: ...", các đáp án "A. ...", "B. ..." và dòng "Đáp án: A".'
    );
  }
  return questions;
}

function parseSingleTextBlock(lines, section, idx) {
  let prompt = lines[0].replace(/^(?:Câu|Question|Q)\s*\d+\s*[:.)]\s*/i, '').trim();
  const options = [];
  const tfItems = [];
  let correctIndex = 0;
  let correctShort = '';
  let points = 1;
  let explicitType = null;
  let explanation = '';
  let imageUrl = '';
  let inExplanation = false;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];

    const typeMatch = line.match(/^(?:Loại|Loai|Type)\s*[:.]\s*(mcq|true_false|đúng\s*sai|dung\s*sai|short_answer|trả lời ngắn|tra loi ngan|essay|tự luận|tu luan)/i);
    const ptsMatch = line.match(/^(?:Điểm|Diem|Points?)\s*[:.]\s*(\d+(?:\.\d+)?)/i);
    const imgMatch = line.match(/^(?:Hình|Hinh|Ảnh|Anh|Image)\s*[:.]\s*(.+)$/i);
    const expMatch = line.match(/^(?:Lời giải|Loi giai|Giải thích|Giai thich|Explanation)\s*[:.]\s*(.*)$/i);
    const ansMatch = line.match(/^(?:Đáp án|Dap an|Đáp số|Dap so|Answer|Key)\s*[:.]\s*(.+)$/i);
    const mcqOptMatch = line.match(/^([A-D])\s*[.):]\s*(.+)$/);
    const tfItemMatch = line.match(/^([a-d])\)\s*(.+)$/i);

    if (typeMatch) {
      inExplanation = false;
      const t = typeMatch[1].toLowerCase();
      if (t.includes('đúng') || t.includes('dung') || t === 'true_false') explicitType = 'true_false';
      else if (t.includes('ngắn') || t.includes('ngan') || t === 'short_answer') explicitType = 'short_answer';
      else if (t.includes('luận') || t.includes('luan') || t === 'essay') explicitType = 'essay';
      else explicitType = 'mcq';
    } else if (ptsMatch) {
      inExplanation = false;
      points = Number(ptsMatch[1]) || 1;
    } else if (imgMatch) {
      inExplanation = false;
      imageUrl = imgMatch[1].trim();
    } else if (expMatch) {
      inExplanation = true;
      explanation = expMatch[1].trim();
    } else if (ansMatch) {
      inExplanation = false;
      const rawAns = ansMatch[1].trim();
      if (/^[A-D]$/i.test(rawAns)) {
        correctIndex = ['A', 'B', 'C', 'D'].indexOf(rawAns.toUpperCase());
      } else if (tfItemMatch || /[a-d]\s*[:=]\s*[ĐDS]/i.test(rawAns)) {
        // e.g. "a:Đ, b:S, c:Đ, d:S" or "Đ, S, Đ, S"
        correctShort = rawAns;
      } else {
        correctShort = rawAns;
      }
    } else if (tfItemMatch && !mcqOptMatch) {
      inExplanation = false;
      // Check inline [Đ] or [S] at end of item
      let text = tfItemMatch[2].trim();
      let isTrue = true;
      const inlineTf = text.match(/\[\s*(?:(?:Đáp\s+án|Dap\s+an)\s*[:]\s*)?(Đúng|Dung|Sai|D|S|True|False)\s*\]\s*$/i);
      if (inlineTf) {
        isTrue = /^(Đúng|Dung|D|True)$/i.test(inlineTf[1]);
        text = text.replace(/\[\s*(?:(?:Đáp\s+án|Dap\s+an)\s*[:]\s*)?(Đúng|Dung|Sai|D|S|True|False)\s*\]\s*$/i, '').trim();
      }
      tfItems.push({ text, correct: isTrue });
    } else if (mcqOptMatch) {
      inExplanation = false;
      options.push(mcqOptMatch[2].trim());
    } else if (inExplanation) {
      explanation += (explanation ? '\n' : '') + line;
    } else if (!options.length && !tfItems.length) {
      prompt += '\n' + line;
    }
  }

  let type = explicitType;
  if (!type) {
    const sectionLooksTrueFalse = /(?:đúng\s*[\/-]?\s*sai|dung\s*[\/-]?\s*sai|true[_\s-]*false)/i.test(section);
    if (tfItems.length >= 2 && sectionLooksTrueFalse) type = 'true_false';
    else if (options.length >= 2) type = 'mcq';
    else if (correctShort) type = 'short_answer';
    else type = 'essay';
  }

  // Parse "Đáp án: Đ, S, Đ, S" or "a:Đ, b:S, c:Đ, d:S" for true_false
  if (type === 'true_false' && correctShort && tfItems.length) {
    const tokens = correctShort.split(/[,;|]+/).map((s) => s.trim());
    tokens.forEach((tok, i) => {
      if (tfItems[i]) {
        const clean = tok.replace(/^[a-d]\s*[:=]\s*/i, '').trim();
        tfItems[i].correct = /^(Đ|D|Đúng|Dung|True|T|1)$/i.test(clean);
      }
    });
  }

  return normalizeQuestion(
    {
      type,
      section,
      prompt,
      options: type === 'mcq' ? options : [],
      correctIndex: type === 'mcq' ? Math.max(0, correctIndex) : -1,
      items: type === 'true_false' ? tfItems : [],
      correctAnswer: type === 'short_answer' ? correctShort : '',
      points,
      explanation,
      imageUrl
    },
    idx
  );
}

export function sanitizeImageUrl(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  if (/^(https?:\/\/|data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,)/i.test(s)) {
    return s;
  }
  return '';
}

export function normalizeShortAnswer(val) {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .replace(/,/g, '.')
    .replace(/\s+/g, '');
}

export function stripAnswerMetadata(text) {
  return String(text || '')
    .split(/\r?\n/)
    .filter((line) => !/^\s*(?:Đáp\s+án|Dap\s+an|Đáp\s+số|Dap\s+so|Answer|Key|Hình|Hinh|Ảnh|Anh|Image)\s*[:：]/i.test(line))
    .join('\n')
    .replace(/\s*(?:\[|\(|—|-)?\s*(?:Đáp\s+án|Dap\s+an|Đáp\s+số|Dap\s+so)\s*[:：]\s*(?:Đúng|Dung|Sai|D|S|True|False|[A-D]|[^)\]}\n]+)\s*(?:\]|\))?\s*$/iu, '')
    .trim();
}

export function extractPromptImage(text) {
  const raw = String(text || '');
  return (
    raw.match(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+|data:image\/[^)\s]+)\)/i)?.[2] ||
    raw.match(/<img[^>]+src=["'](https?:\/\/[^"']+|data:image\/[^"']+)["']/i)?.[1] ||
    raw.match(/(?:^|\n)\s*(?:Hình|Hinh|Ảnh|Anh|Image)\s*[:：]\s*(https?:\/\/\S+|data:image\/\S+)/i)?.[1] ||
    ''
  );
}

function normalizeQuestion(q, idx) {
  const validTypes = ['mcq', 'true_false', 'short_answer', 'essay'];
  const type = validTypes.includes(q.type) ? q.type : 'mcq';
  const options = Array.isArray(q.options) ? q.options.map((o) => String(o).trim()).filter(Boolean) : [];
  const promptText = stripAnswerMetadata(q.prompt);
  const rawPrompt = String(q.prompt || '');
  const markdownImage = rawPrompt.match(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+|data:image\/[^)\s]+)\)/i);
  const htmlImage = rawPrompt.match(/<img[^>]+src=["'](https?:\/\/[^"']+|data:image\/[^"']+)["']/i);
  const fieldImage = rawPrompt.match(/(?:^|\n)\s*(?:Hình|Hinh|Ảnh|Anh|Image)\s*[:：]\s*(https?:\/\/\S+|data:image\/\S+)/i);
  const cleanedPrompt = promptText
    .replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+|data:image\/[^)\s]+)\)/gi, '')
    .replace(/<img\b[^>]*>/gi, '')
    .trim();
  const items = Array.isArray(q.items)
    ? q.items.map((it) => ({
        text: stripAnswerMetadata(it.text),
        correct: Boolean(it.correct)
      }))
    : [];

  return {
    id: q.id || `q${idx + 1}`,
    type,
    section: String(q.section || '').trim(),
    prompt: cleanedPrompt,
    imageUrl: sanitizeImageUrl(markdownImage?.[2] || htmlImage?.[1] || fieldImage?.[1] || q.imageUrl),
    options: type === 'mcq' ? options : [],
    correctIndex:
      type === 'mcq'
        ? Math.min(Math.max(0, Number(q.correctIndex) || 0), Math.max(0, options.length - 1))
        : -1,
    items: type === 'true_false' ? items : [],
    correctAnswer: type === 'short_answer' ? String(q.correctAnswer || '').trim() : '',
    points: Math.max(0.25, Number(q.points) || 1),
    explanation: String(q.explanation || '').trim()
  };
}
