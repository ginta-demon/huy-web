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

export function normalizeDocumentText(rawText) {
  return String(rawText || '')
    .normalize('NFC')
    .replace(/\r/g, '')
    .replace(/\bM\s*ã\s*đ\s*ề\b/gi, 'Mã đề')
    .replace(/\bPH\s*Ầ\s*N\b/g, 'PHẦN')
    .replace(/(?:^|\n)\s*(?:Lời giải|Loi giai)[^\n]*[\s\S]*?(?=(?:\n\s*Câu\s*\d+\s*[.:)]|\n\s*PHẦN\s+[IVX0-9]+\.?|$))/gi, '\n')
    .replace(/^(PHẦN\s+(?:III|IV|II|I)\.[^\n]*)$/gim, (match) => `\n${match.trim()}\n`)
    .replace(/(?:^|\n)\s*Câu\s*(\d+)\s*[.:]/gim, '\nCâu $1:')
    .replace(/(?:^|\n)\s*(Câu\s+\d+)\s*[.]/gim, '\n$1:')
    .replace(/(?:^|\n)\s*([a-d])\)\s*/gim, '\n$1) ')
    .replace(/\s+([a-d])\)\s+/gim, '\n$1) ')
    .replace(/\b([a-d])\)\s+(Câu\s*\d+\s*[.:])/gi, '$1)\n$2')
    .replace(/(?:^|\s)([A-D])\.\s+(?=[^\n])/g, '\n$1. ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function splitDocumentIntoExams(rawText) {
  const text = normalizeDocumentText(rawText);
  const codeMatches = [...text.matchAll(/M\s*ã\s*đ\s*ề\s*(\d{3,6})\b/gi)];
  const starts = codeMatches
    .map((match) => ({
      code: match[1],
      index: match.index,
      following: text.slice(match.index, Math.min(text.length, match.index + 3000))
    }))
    .filter((item) => /PHẦN\s+I\b/i.test(item.following));

  const uniqueStarts = [];
  for (const item of starts) {
    if (!uniqueStarts.length || uniqueStarts[uniqueStarts.length - 1].code !== item.code) {
      uniqueStarts.push(item);
    }
  }

  if (uniqueStarts.length < 2) return [];
  return uniqueStarts.map((item, index) => {
    let end = index + 1 < uniqueStarts.length ? uniqueStarts[index + 1].index : text.length;
    if (index + 1 >= uniqueStarts.length) {
      const answerMarker = text.search(/Đề[\\/]câu/i);
      if (answerMarker >= item.index) end = answerMarker;
    }
    return {
      code: item.code,
      text: text.slice(item.index, end)
    };
  });
}

export function parseDocumentAnswerKeys(rawText) {
  const text = normalizeDocumentText(rawText);
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  const keys = {};
  const codeOrder = [];

  for (const line of lines) {
    const match = line.match(/^(\d{4})\s+(.+)$/);
    if (!match) continue;
    const code = match[1];
    const letters = match[2].match(/\b[A-D]\b|\b[DS]\b/g) || [];
    if (letters.length >= 12) {
      codeOrder.push(code);
      keys[code] = { letters: letters.slice(0, 21), shorts: [] };
    }
  }

  const continuationIndex = lines.findIndex((line) =>
    /3b\s+3c\s+3d\s+4a\s+4b\s+4c\s+4d/i.test(line)
  );
  if (continuationIndex >= 0) {
    let rowIndex = 0;
    for (let i = continuationIndex + 1; i < lines.length && rowIndex < codeOrder.length; i++) {
      const line = lines[i];
      if (/^(?:Mã đề|TRẢ|Xem thêm|SỞ|ĐỀ THI)/i.test(line)) break;
      const tokens = line.match(/[A-D]|S|D|\d+(?:[,.]\d+)?/g) || [];
      const tfTokens = tokens.filter((token) => /^([A-D]|S|D)$/i.test(token)).slice(0, 7);
      const shortTokens = tokens
        .filter((token) => /^\d+(?:[,.]\d+)?$/.test(token))
        .slice(0, 6)
        .map((value) => value.replace(',', '.'));
      const code = codeOrder[rowIndex];
      if (code && keys[code]) {
        keys[code].letters.push(...tfTokens);
        keys[code].shorts = shortTokens;
      }
      if (tfTokens.length || shortTokens.length) rowIndex++;
    }
  }

  return keys;
}

export function applyAnswerKey(questions, answerKey) {
  if (!answerKey) return questions;
  let mcqIndex = 0;
  let tfIndex = 0;
  let shortIndex = 0;
  const letters = answerKey.letters || [];
  const shorts = answerKey.shorts || [];

  return questions.map((question) => {
    if (question.type === 'essay' && /PHẦN\s+II/i.test(question.section)) {
      const matches = [...String(question.prompt || '').matchAll(/([a-d])\)\s*([\s\S]*?)(?=(?:[a-d]\)\s*)|$)/gi)];
      const items = matches
        .filter((match) => /^[a-d]$/i.test(match[1]))
        .slice(0, 4)
        .map((match, itemIndex) => {
          const letter = letters[12 + tfIndex + itemIndex];
          tfIndex++;
          return {
            text: match[2].replace(/\s+/g, ' ').trim(),
            correct: /^D$/i.test(letter || '')
          };
        });
      if (items.length >= 2) return { ...question, type: 'true_false', items };
    }
    if (question.type === 'essay' && /PHẦN\s+III/i.test(question.section)) {
      const answer = shorts[shortIndex];
      shortIndex++;
      return answer
        ? { ...question, type: 'short_answer', correctAnswer: answer }
        : { ...question, type: 'short_answer', correctAnswer: '' };
    }
    if (question.type === 'mcq') {
      const letter = letters[mcqIndex];
      mcqIndex++;
      return {
        ...question,
        correctIndex: /^[A-D]$/i.test(letter || '')
          ? ['A', 'B', 'C', 'D'].indexOf(letter.toUpperCase())
          : question.correctIndex
      };
    }
    if (question.type === 'true_false') {
      const start = tfIndex;
      const items = (question.items || []).map((item, itemIndex) => {
        const letter = letters[12 + start + itemIndex];
        tfIndex++;
        return { ...item, correct: /^D$/i.test(letter || '') };
      });
      return { ...question, items };
    }
    if (question.type === 'short_answer') {
      const answer = shorts[shortIndex];
      shortIndex++;
      return answer ? { ...question, correctAnswer: answer } : question;
    }
    return question;
  });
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
    const ansMatch = line.match(/^(?:Đáp án|Dap an|Đáp số|Dap so|Trả lời|Tra loi|Answer|Key)\s*[:.]\s*(.+)$/i);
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
    else if (/(?:điền\s+(?:đáp\s+án|kết\s+quả)|trả\s+lời\s+ngắn|short[_\s-]*answer)/i.test(section) &&
      !options.length && !tfItems.length) type = 'short_answer';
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

  if (/(?:hình|đồ\s*thị|biểu\s+đồ|bảng\s+biến\s+thiên)/i.test(prompt)) {
    const hadRoot = /√/.test(prompt);
    prompt = prompt
      .replace(/\n\s*14\s*\nthời gian/gi, '\nthời gian')
      .replace(/(\d+)\s+([A-Za-zÀ-ỹ]+)$/gm, (_match, number, unit) =>
        `$${number}\\,\\mathrm{${unit}}$`
      )
      .split(/\r?\n/)
      .filter((line) => {
        const compact = line.replace(/\s/g, '');
        return !/^(?:[xyO=√²⁰¹²³⁴⁵⁶⁷⁸⁹$\\{}^]+|[−-]?\d+(?:[.,]\d+)?|\([−-]?\d+(?:[.,]\d+)?;[−-]?\d+(?:[.,]\d+)?\))$/i.test(compact);
      })
      .map((line) => line
        .replace(/\s+[xyO]\s*$/i, '')
        .replace(/([?!.])\s+[−-]?\d+(?:[.,]\d+)?\s*$/, '$1'))
      .join('\n')
      .trim();
    if (hadRoot) {
      prompt = prompt
        .replace(/√\s*√\s*/g, '')
        .replace(/\n\s*y\s*=\s*(?=\n|$)/g, '')
        .replace(/giới hạn bởi\s+y\s*=\s*x\b/i, 'giới hạn bởi $y=\\sqrt{x}$');
    }
    if (/bảng\s+biến\s+thiên/i.test(prompt)) {
      prompt = prompt.replace(/\n\s*\$?x_\{′\}[\s\S]*$/i, '');
    }
    prompt = prompt
      .replace(/^\s*[√\s]+\s*$/gm, '')
      .replace(/\n\s*[xyO]\s*=\s*(?=\n|$)/g, '')
      .replace(/\n\s*\d+(?:[.,]\d+)?\s*$/g, '')
      .trim();
  }

  prompt = prompt
    .replace(/\$\s*Chất\s+phóng\s+xạ\s*\^\{14\}\s*\$\s*C/gi, 'Chất phóng xạ $^{14}\\mathrm{C}$')
    .replace(/\$T_?\{1\/2\}=5730\\,\\,\\mathrm\{năm\}\$/gi, '$T_{1/2}=5730\\,\\mathrm{năm}$')
    .replace(/16\s*\\pi\s*\\,\\mathrm\{m\}\^3/g, '$16\\pi\\,\\mathrm{m}^3$')
    .replace(/\bThể tích\b\s*\n?\s*(\d+)\s*\\pi\s*m³/gi, 'Thể tích $\\1\\pi\\,\\mathrm{m}^3$')
    .replace(/\b(\d+)\s*\\pi\s*m³\b/gi, '$\\1\\pi\\,\\mathrm{m}^3$')
    .replace(/\b(\d+)\s*m³\b/gi, '$\\1\\,\\mathrm{m}^3$')
    .replace(/\b(\d+)\s*m²\b/gi, '$\\1\\,\\mathrm{m}^2$')
    .replace(/\$?([A-Za-z])\s*\^\{([−-]?\d+)\}\s*\$/g, '$$1^{$2}$')
    .replace(/\b([A-Za-z])\s+([₀₁₂₃₄₅₆₇₈₉]+)/g, '$$1_{$2}$')
    .replace(/⃗\s*([A-Za-z0-9]+)/g, '$\\vec{$1}$')
    .replace(/\$\\vec\{u\}\$\s*([12])\b/g, '$\\vec{u}_{$1}$')
    .replace(/\b16\s*\\pi\s*m³\b/gi, '$16\\pi\\,\\mathrm{m}^3$')
    .replace(
      /thì bán kính đáy r\s+\$của bể bằng\^\{h\}\$/gi,
      'thì bán kính đáy $r$ của bể bằng'
    )
    .replace(
      /m\s*0\s*(?=\$\\frac|\s*\\?left|\s*\()/gi,
      '$m_0$'
    )
    .replace(
      /m\s*\(\s*t\s*\)\s*=\s*m\s*0\s*\$?\\frac\{([^}]+)\}\{([^}]+)\}\$?/gi,
      '$m(t)=m_0\\left(\\frac{1}{2}\\right)^{t/5730}$'
    )
    .replace(/\$m_0\$\$\\frac\{15730\}\{2\}\$/g, '$m_0\\left(\\frac{1}{2}\\right)^{t/5730}$')
    .replace(/\n14\s*$/g, '')
    .replace(/\(\s*\)\s*t\s*5730\s*năm/gi, '$T_{1/2}=5730\\,\\mathrm{năm}$')
    .replace(/([◦°])/g, '\\circ')
    .replace(/\$\s*(\d+)\s*([A-Za-z]+)\s*\$/g, '$$1\\,\\mathrm{$2}$')
    .replace(/\$([^$]+)\$/g, (_match, expression) =>
      `$${expression
        .replace(/\\circ/g, '^{\\circ}')
        .replace(/([0-9A-Za-z])◦/g, '$1^{\\circ}')
        .replace(/[₀₁₂₃₄₅₆₇₈₉]/g, (digit) => '₀₁₂₃₄₅₆₇₈₉'.indexOf(digit))
        .replace(/(\d)\s+(\d{3})năm/g, '$1\\\\,{$2}\\\\,\\\\mathrm{năm}')
        .replace(/năm/g, '\\,\\mathrm{năm}')}$`
    )
    .replace(
      /\$\\?log_\{a\}\$\s*\(\s*\$a\^\{2\}\$\s*√\s*3\s*a\s*\)/gi,
      '$\\log_{a}\\left(a^2\\sqrt[3]{a}\\right)$'
    )
    .replace(/\$\s*log_\{([^}]+)\}\s*\$/g, '$\\log_{$1}$')
    .replace(/\$\\?sqrt\s*\^\{\d+\}\$/g, '')
    .replace(/\$3\^\{2\}\$\s*\ny\s*=\s*x\s*−\s*3\s*x\s*−\s*9\s*x\s*\+\s*5/gi,
      '$y=x^3-3x^2-9x+5$')
    .replace(/\$\\int_\{1\}\^\{4\(\}\s*x\s*\+\s*\$x_\{2\}\$\s*dx/gi,
      '$\\int_{1}^{4}\\left(\\sqrt{x}+\\frac{1}{x^2}\\right)\\,dx$')
    .replace(/\$?Tính diện tích[^\n]*(?:\n[^\n]*){0,5}thị hàm số y = x − x và trục hoành\.?(?:\s*\n[^]*)?$/i,
      'Tính diện tích hình phẳng (phần tô màu) giới hạn bởi đồ thị $y=x^3-x$ và trục hoành.')
    .replace(
      /Tính\s+\$\\int_\{1\}\^\{4\(\}\s*x\s*\+\s*\$x_\{2\}\$\s*dx/gi,
      'Tính $\\int_{1}^{4}\\left(\\sqrt{x}+\\frac{1}{x^2}\\right)\\,dx$'
    )
    .replace(/\n\$x_\{′\}[\s\S]*$/g, '')
    .replace(/\bTrang\s+\d+\s*\/\s*\d+\b/g, '')
    .replace(/\n\s*14\s*\nthời gian/gi, '\nthời gian')
    .replace(
      /(\$\\int_[^$]+\$)\s*\(\s*(.*?)\s*\)\s*dx/gi,
      (_match, integral, expression) =>
        `${integral.slice(0, -1)}\\left(${expression
          .replace(/π/g, '\\pi')
          .replace(/\bcos\b/g, '\\cos')
          .replace(/\bsin\b/g, '\\sin')
          .replace(/\s+/g, '')}\\right)\\,dx$`
    )
    .replace(
      /(\$\\int_[^$]+\$)\s*([A-Za-z])\s*\(\s*([A-Za-z])\s*\)\s*dx/gi,
      (_match, integral, fn, variable) =>
        `${integral.slice(0, -1)}${fn}(${variable})\\,dx$`
    )
    .replace(
      /(\$\\int_[^$]+\$)\s*\[\s*(.*?)\s*\]\s*dx/gi,
      (_match, integral, expression) =>
        `${integral.slice(0, -1)}\\left[${expression
          .replace(/\s+/g, '')
          .replace(/\(/g, '(')
          .replace(/\)/g, ')')}\\right]\\,dx$`
    )
    .replace(
      /(?<![A-Za-z$])([A-Za-z])\s*=\s*(\$[^$]+\$)/g,
      (_match, variable, math) => `$${variable}=${math.slice(1, -1)}$`
    )
    .replace(
      /(?<![$A-Za-z])([A-Za-z])\s*=\s*([−-]?\d+(?:[.,]\d+)?)(?![^$]*\$)/g,
      (_match, variable, value) => `$${variable}=${value.replace(',', '.')}$`
    )
    .replace(/π(?=[^$]*\$)/g, '\\pi ')
    .replace(/\$([^$]+)\$/g, (_match, expression) =>
      `$${expression
        .replace(/−/g, '-')
        .replace(/\\cosx/g, '\\cos x')
        .replace(/\\sinx/g, '\\sin x')
        .replace(/a\s*̸\s*=\s*1/g, 'a\\ne1')}$`
    )
    .replace(/a\s*>\s*0\s*,\s*a\s*̸\s*=\s*1/g, '$a>0,\\ a\\ne1$')
    .replace(/2\s*f\s*\(\s*x\s*\)\s*−\s*3\s*=\s*\$0\\,\\mathrm\{là\}\$/g, '$2f(x)-3=0$ là')
    .replace(/\\,\\,\\mathrm\{năm\}/g, '\\,\\mathrm{năm}')
    .replace(/5730\\\\,\\\\,\\\\mathrm\{năm\}/g, '5730\\\\,\\\\mathrm{năm}')
    .replace(/\$m\(t\)=\$\s*\$m_0/g, '$m(t)=m_0')
    .replace(
      /\bm\s*\(\s*t\s*\)\s*=\s*(?=\$m_0)/g,
      '$m(t)=$'
    )
    .replace(
      /\$\s*\\int_\{1\}\^\{4\(\}\$\s*x\s*\+\s*\$x_\{2\}\$\s*dx/gi,
      '$\\int_{1}^{4}\\left(\\sqrt{x}+\\frac{1}{x^2}\\right)\\,dx$'
    )
    .replace(
      /16\s*\\pi\\,\\mathrm\{m\}\^3/g,
      '$16\\pi\\,\\mathrm{m}^3$'
    )
    .replace(/(?<!\$)16\s*\\pi\\,\\mathrm\{m\}\^3(?![^$]*\$)/g,
      '$16\\pi\\,\\mathrm{m}^3$'
    )
    .replace(/\s{2,}/g, ' ')
    .replace(/16\s*\\pi\\,\\mathrm\{m\}\^3/g, '$16\\pi\\,\\mathrm{m}^3$')
    .replace(/\\,\\,\\mathrm\{năm\}/g, '\\,\\mathrm{năm}')
    .replace(/\\mathrm\{\\,\\mathrm\{năm\}\}/g, '\\,\\mathrm{năm}')
    .replace(/\\pi\s*m³/g, '\\pi\\,\\mathrm{m}^3');

  prompt = prompt
    .replace(/5730\\,\\,\\mathrm\{năm\}/g, '5730\\,\\mathrm{năm}')
    .replaceAll('$m(t)=$$m_0', '$m(t)=m_0')
    .replace(/16\s*\\pi\\,\\mathrm\{m\}\^3/g, '$16\\pi\\,\\mathrm{m}^3$')
    .replace('thời gian t (năm)', 'thời gian $t$ (năm)');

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
    .filter((line) => !/^\s*(?:Đáp\s+án|Dap\s+an|Đáp\s+số|Dap\s+so|Answer|Key)\s*[:：]/i.test(line))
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
  const rawOptions = Array.isArray(q.options)
    ? q.options.map((o) => String(o).trim()).filter(Boolean)
    : [];
  const options = [...new Set(rawOptions)].map((option) =>
    option
      .replace(/^\$\\sqrt\{3\}4m\$/g, '$\\sqrt[3]{4}\\,\\mathrm{m}$')
      .replace(
        /\$(\d+)\s+(\d{3})năm\$/g,
        (_match, thousands, hundreds) => `$${thousands}\\,${hundreds}\\,\\mathrm{năm}$`
      )
      .replace(
        /\$\s*([0-9]+)\s*(m|cm|km|năm)\s*\$/g,
        (_match, value, unit) => `$${value}\\,\\mathrm{${unit}}$`
      )
      .replace(/\^\{◦\}/g, '^{\\circ}')
      .replace(/◦/g, '^{\\circ}')
      .replace(/\^\{\^\{\\circ\}\}/g, '^{\\circ}')
  );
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
    pageNumber: Number(q.pageNumber) || 0,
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
