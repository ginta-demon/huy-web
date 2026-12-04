/**
 * Smart Quiz Parser: hỗ trợ nhập đề từ JSON, CSV, hoặc văn bản thuần (TXT).
 * Định dạng văn bản hỗ trợ:
 * Câu 1: Nội dung câu hỏi?
 * A. Đáp án 1
 * B. Đáp án 2
 * C. Đáp án 3
 * D. Đáp án 4
 * Đáp án: B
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
    const [prompt, optA, optB, optC, optD, answerLetter, points] = cols;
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
          points: Number(points) || 1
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
  const blocks = text
    .split(/(?=^(?:Câu|Question|Q)\s*\d+\s*[:.)])/gim)
    .map((b) => b.trim())
    .filter(Boolean);

  const questions = [];
  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;

    let prompt = lines[0].replace(/^(?:Câu|Question|Q)\s*\d+\s*[:.)]\s*/i, '').trim();
    const options = [];
    let correctIndex = 0;
    let points = 1;
    let explicitType = null;

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      const optMatch = line.match(/^([A-D])\s*[.):]\s*(.+)$/i);
      const ansMatch = line.match(/^(?:Đáp án|Dap an|Answer|Key)\s*[:.]\s*([A-D])/i);
      const ptsMatch = line.match(/^(?:Điểm|Diem|Points?)\s*[:.]\s*(\d+(?:\.\d+)?)/i);
      const typeMatch = line.match(/^(?:Loại|Loai|Type)\s*[:.]\s*(essay|tự luận|tu luan)/i);

      if (optMatch) {
        options.push(optMatch[2].trim());
      } else if (ansMatch) {
        correctIndex = ['A', 'B', 'C', 'D'].indexOf(ansMatch[1].toUpperCase());
      } else if (ptsMatch) {
        points = Number(ptsMatch[1]) || 1;
      } else if (typeMatch) {
        explicitType = 'essay';
      } else if (!options.length) {
        prompt += ' ' + line;
      }
    }

    const type = explicitType === 'essay' || options.length < 2 ? 'essay' : 'mcq';
    questions.push(
      normalizeQuestion(
        {
          type,
          prompt,
          options: type === 'mcq' ? options : [],
          correctIndex: type === 'mcq' ? Math.max(0, correctIndex) : -1,
          points
        },
        questions.length
      )
    );
  }

  if (!questions.length) {
    throw new Error(
      'Không nhận diện được câu hỏi. Hãy bắt đầu mỗi câu bằng "Câu 1: ...", các đáp án "A. ...", "B. ..." và dòng "Đáp án: A".'
    );
  }
  return questions;
}

function normalizeQuestion(q, idx) {
  const type = q.type === 'essay' ? 'essay' : 'mcq';
  const options = Array.isArray(q.options) ? q.options.map((o) => String(o).trim()).filter(Boolean) : [];
  return {
    id: q.id || `q${idx + 1}`,
    type,
    prompt: String(q.prompt || '').trim(),
    options: type === 'mcq' ? options : [],
    correctIndex: type === 'mcq' ? Math.min(Math.max(0, Number(q.correctIndex) || 0), Math.max(0, options.length - 1)) : -1,
    points: Math.max(0.5, Number(q.points) || 1)
  };
}
