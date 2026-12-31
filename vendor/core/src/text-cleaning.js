'use strict';

const { academicOptions, academicLatex, citations, skipTable, numericCell, omission } = require('./academic-speech');
const { cleanMarkdownPresentation, stripPresentationMarks, mathRanges } = require('./markdown-syntax');

const DEFAULT_CHUNK_LIMITS = [40, 80, 120, 160, 280, 320];
const DEFAULT_ONLINE_CHUNK_LIMITS = [200, 400, 800];
const DEFAULT_MATH_READING_LANGUAGE = 'english';
const LATEX_FORMULA_MAX_CHARS = 12;
const MATH_READING_LANGUAGES = ['english', 'chinese', 'skip'];
const LATEX_COMMAND_REPLACEMENTS = {
  chinese: [
    ['\\rightarrow', '到'],
    ['\\leftarrow', '来自'],
    ['\\approx', '约等于'],
    ['\\times', '乘以'],
    ['\\cdot', '点乘'],
    ['\\leq', '小于等于'],
    ['\\geq', '大于等于'],
    ['\\neq', '不等于'],
    ['\\ne', '不等于'],
    ['\\le', '小于等于'],
    ['\\ge', '大于等于'],
    ['\\pm', '正负'],
    ['\\mp', '负正'],
    ['\\infty', '无穷'],
    ['\\alpha', 'alpha'],
    ['\\beta', 'beta'],
    ['\\gamma', 'gamma'],
    ['\\delta', 'delta'],
    ['\\epsilon', 'epsilon'],
    ['\\theta', 'theta'],
    ['\\lambda', 'lambda'],
    ['\\mu', 'mu'],
    ['\\pi', 'pi'],
    ['\\sigma', 'sigma'],
    ['\\omega', 'omega'],
    ['\\sum', '求和'],
    ['\\int', '积分'],
    ['\\to', '到'],
    ['\\left', ''],
    ['\\right', ''],
  ],
  english: [
    ['\\rightarrow', 'to'],
    ['\\leftarrow', 'from'],
    ['\\approx', 'approximately equal to'],
    ['\\times', 'times'],
    ['\\cdot', 'dot'],
    ['\\leq', 'less than or equal to'],
    ['\\geq', 'greater than or equal to'],
    ['\\neq', 'not equal to'],
    ['\\ne', 'not equal to'],
    ['\\le', 'less than or equal to'],
    ['\\ge', 'greater than or equal to'],
    ['\\pm', 'plus or minus'],
    ['\\mp', 'minus or plus'],
    ['\\infty', 'infinity'],
    ['\\alpha', 'alpha'],
    ['\\beta', 'beta'],
    ['\\gamma', 'gamma'],
    ['\\delta', 'delta'],
    ['\\epsilon', 'epsilon'],
    ['\\theta', 'theta'],
    ['\\lambda', 'lambda'],
    ['\\mu', 'mu'],
    ['\\pi', 'pi'],
    ['\\sigma', 'sigma'],
    ['\\omega', 'omega'],
    ['\\sum', 'sum'],
    ['\\int', 'integral'],
    ['\\to', 'to'],
    ['\\left', ''],
    ['\\right', ''],
  ],
};

function normalizeLineBreaks(text) {
  return String(text || '').replace(/\r\n?/g, '\n');
}

function splitMarkdownTableRow(line) {
  let value = String(line || '').trim();
  if (!value.includes('|')) {
    return [];
  }

  if (value.startsWith('|')) {
    value = value.slice(1);
  }
  if (hasUnescapedTrailingPipe(value)) {
    value = value.slice(0, -1);
  }

  const cells = [];
  let current = '';
  let inCode = false;

  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (character === '\\' && value[index + 1] === '|') {
      current += '|';
      index += 1;
      continue;
    }
    if (character === '`') {
      inCode = !inCode;
      current += character;
      continue;
    }
    if (character === '|' && !inCode) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += character;
  }

  cells.push(current.trim());
  return cells;
}

function hasUnescapedTrailingPipe(value) {
  if (!value.endsWith('|')) {
    return false;
  }

  let backslashes = 0;
  for (let index = value.length - 2; index >= 0 && value[index] === '\\'; index -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 0;
}

function isMarkdownTableDelimiterLine(line) {
  const cells = splitMarkdownTableRow(line);
  return cells.length >= 2 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s+/g, '')));
}

function formatMarkdownTableForSpeech(headers, rows, options = {}) {
  const tableText = headers.concat(rows.flat()).join(' ');
  if ((options.academicTableMode || options.readingProfile) && skipTable(headers, rows, options)) return omission('table', options, tableText);
  const useChineseLabels = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/.test(tableText);
  const { academicTableRepeatHeaders: repeatHeaders, academicTableAdaptiveHeaders: adaptive } = academicOptions(options);
  const output = [];
  const headerLabels = headers.map((header, index) => String(header ?? '').trim()
    || (!repeatHeaders ? (useChineseLabels ? `第 ${index + 1} 列` : `Column ${index + 1}`) : '')).filter(Boolean);

  if (headerLabels.length) {
    output.push(`${useChineseLabels ? '表格列' : 'Table columns'}: ${headerLabels.join('; ')}${useChineseLabels ? '。' : '.'}`);
  }

  rows.forEach((cells, rowIndex) => {
    const values = [];
    const labelNumbers = adaptive && cells.filter(numericCell).length >= 2;
    const cellCount = Math.max(headers.length, cells.length);
    for (let cellIndex = 0; cellIndex < cellCount; cellIndex += 1) {
      const cell = String(cells[cellIndex] ?? '').trim();
      if (!cell) {
        if (!repeatHeaders) values.push(useChineseLabels ? '空' : 'empty');
        continue;
      }
      const header = String(headers[cellIndex] ?? '').trim();
      values.push(header && (repeatHeaders || (labelNumbers && numericCell(cell))) ? `${header}: ${cell}` : cell);
    }

    if (values.length) {
      const rowLabel = useChineseLabels ? `第 ${rowIndex + 1} 行` : `Row ${rowIndex + 1}`;
      output.push(`${rowLabel}. ${values.join('; ')}${useChineseLabels ? '。' : '.'}`);
    }
  });

  return output.join('\n');
}

function sanitizeMarkdownTablesForSpeech(text, options = {}) {
  const lines = normalizeLineBreaks(text).split('\n');
  const output = [];

  for (let index = 0; index < lines.length; index += 1) {
    const headerLine = lines[index];
    const delimiterLine = lines[index + 1];
    if (headerLine.includes('|') && isMarkdownTableDelimiterLine(delimiterLine)) {
      const headers = splitMarkdownTableRow(headerLine);
      const rows = [];
      let rowIndex = index + 2;

      while (rowIndex < lines.length && lines[rowIndex].trim() && lines[rowIndex].includes('|')) {
        const cells = splitMarkdownTableRow(lines[rowIndex]);
        if (isMarkdownTableDelimiterLine(lines[rowIndex])) {
          break;
        }
        rows.push(cells);
        rowIndex += 1;
      }

      output.push(formatMarkdownTableForSpeech(headers, rows, options));
      index = rowIndex - 1;
      continue;
    }

    if (!isMarkdownTableDelimiterLine(headerLine)) {
      output.push(headerLine);
    }
  }

  return output.join('\n');
}

function joinCitationSpeechParts(parts, useChineseLabels) {
  if (useChineseLabels) {
    return parts.join('、');
  }
  if (parts.length <= 1) {
    return parts[0] || '';
  }
  if (parts.length === 2) {
    return `${parts[0]} and ${parts[1]}`;
  }
  return `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}`;
}

function verbalizeNumericCitationsForSpeech(text) {
  const value = String(text || '');
  const useChineseLabels = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/.test(value);

  return value.replace(
    /\[(\d+(?:\s*(?:[,;]|[-–—])\s*\d+)*)\](?:\([^)]*\))?/g,
    (match, content) => {
      const numbers = content.match(/\d+/g) || [];
      if (!numbers.length || numbers.some((number) => Number(number) < 1 || Number(number) > 999)) {
        return match;
      }

      const parts = content
        .split(/\s*[,;]\s*/)
        .map((part) => {
          const range = /^(\d+)\s*[-–—]\s*(\d+)$/.exec(part);
          if (!range) {
            return part.trim();
          }
          return `${range[1]} ${useChineseLabels ? '到' : 'to'} ${range[2]}`;
        })
        .filter(Boolean);
      const isPlural = parts.length > 1 || /[-–—]/.test(content);
      const label = useChineseLabels ? '参考文献' : (isPlural ? 'references' : 'reference');
      return ` ${label} ${joinCitationSpeechParts(parts, useChineseLabels)} `;
    }
  );
}

function sanitizeAcademicTextForSpeech(text, options = {}) {
  return sanitizeTextForSpeech(text, { ...academicOptions(options), academicCitations: true });
}

// Already extracted from a PDF, HTML DOM, image or plain-text file. Markdown
// comments, property delimiters, links and fences are literal in this input.
function sanitizeExtractedTextForSpeech(text, settings = {}) {
  const options = academicOptions(settings);
  const formatted = sanitizeLatexForSpeech(text, options);
  return require('./prose').proseSpeech(citations(formatted), options).trim();
}

function sanitizeTextForSpeech(text, options = {}) {
  return cleanMarkdownPresentation(normalizeLineBreaks(text), visible => cleanVisibleText(visible, options));
}

function cleanVisibleText(text, options) {
  let value = sanitizeLatexForSpeech(text, options);
  value = value.replace(/(!?)\[\[([^\[\]\n]+)\]\]/g, (_, embed, body) =>
    embed ? ' ' : body.slice(body.indexOf('|') + 1));
  value = value.replace(/!\[\]\((?:[^()\n]|\([^()\n]*\))*\)/g, ' ');
  value = options.academicCitations === true ? citations(value) : verbalizeNumericCitationsForSpeech(value);
  // The older unprofiled plain-text API retains its historical table output.
  value = sanitizeMarkdownTablesForSpeech(value, options.academicTableMode || options.readingProfile || typeof options.academicTableRepeatHeaders === 'boolean'
    ? options : { ...options, academicTableRepeatHeaders: true });
  value = stripPresentationMarks(value);
  value = value.replace(/^ {0,3}#{1,6}[ \t]+/gm, '');
  value = value.replace(/^[ \t]*[-+*][ \t]+/gm, '');
  value = value.replace(/\|/g, ' ');
  value = value.replace(/[ \t]+/g, ' ');
  // A masked block can leave thousands of blank lines. The legacy punctuation
  // pass below would retry the same whitespace suffix from each line.
  if (!options.academicCitations) value = value.replace(/\n(?: ?\n)+/g, '\n');
  // Academic mode preserves paragraph boundaries for source-position mapping.
  value = value.replace(options.academicCitations ? /[ \t]+([，。、；：！？,.])/g : /\s+([，。、；：！？,.])/g, '$1');
  value = value.replace(options.academicCitations ? /([，。、；：！？])[ \t]+/g : /([，。、；：！？])\s+/g, '$1');

  if (options.academicCitations || options.proseBrackets) value = require('./prose').proseSpeech(value,options);
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

function sanitizeLatexForSpeech(text, options = {}) {
  const value = normalizeLineBreaks(text);
  const mathReadingLanguage = normalizeMathReadingLanguage(options.mathReadingLanguage);
  if (options.readingProfile || options.academicMathMode || options.academicMathStyle) {
    return verbalizeLatexCommands(academicLatex(value, options), mathReadingLanguage);
  }

  let result = '', cursor = 0;
  for (const { start, end, content } of mathRanges(value)) {
    result += value.slice(cursor, start) + replaceLatexFormula(content, mathReadingLanguage);
    cursor = end;
  }
  return verbalizeLatexCommands((result + value.slice(cursor)).replace(/\\\$/g, '$'), mathReadingLanguage);
}

function replaceLatexFormula(content, mathReadingLanguage) {
  if (mathReadingLanguage === 'skip' || isLongLatexFormula(content)) {
    return ' ';
  }

  return ` ${verbalizeShortLatex(content, mathReadingLanguage)} `;
}

function isLongLatexFormula(content) {
  return stripLatexDelimiters(content).replace(/\s+/g, '').length > LATEX_FORMULA_MAX_CHARS;
}

function stripLatexDelimiters(content) {
  let value = String(content || '').trim();

  value = value.replace(/^\$\$([\s\S]*?)\$\$$/, '$1');
  value = value.replace(/^\\\[([\s\S]*?)\\\]$/, '$1');
  value = value.replace(/^\\\(([\s\S]*?)\\\)$/, '$1');
  value = value.replace(/^\$([^$]*)\$$/, '$1');

  return value.trim();
}

function verbalizeShortLatex(content, mathReadingLanguage = DEFAULT_MATH_READING_LANGUAGE) {
  let value = stripLatexDelimiters(content);
  const language = normalizeMathReadingLanguage(mathReadingLanguage);

  value = verbalizeLatexCommands(value, language);
  value = verbalizeLatexAbsoluteValues(value, language);
  value = value.replace(/_/g, language === 'chinese' ? ' 下标 ' : ' subscript ');
  value = value.replace(/\^/g, language === 'chinese' ? ' 上标 ' : ' superscript ');
  value = value.replace(/\+/g, language === 'chinese' ? ' 加 ' : ' plus ');
  value = value.replace(/=/g, language === 'chinese' ? ' 等于 ' : ' equals ');
  value = value.replace(/[{}()[\]]/g, ' ');
  value = value.replace(/\\/g, ' ');

  return cleanupLatexSpeech(value);
}

function verbalizeLatexAbsoluteValues(text, mathReadingLanguage) {
  let value = String(text || '').replace(/\\(?:lvert|rvert|vert)\b/g, '|');
  value = value.replace(/\|([^|\n]+)\|/g, (_match, inner) => (
    mathReadingLanguage === 'chinese'
      ? `${inner} 的绝对值`
      : `absolute value of ${inner}`
  ));
  return value.replace(/\|/g, ' ');
}

function verbalizeLatexCommands(text, mathReadingLanguage = DEFAULT_MATH_READING_LANGUAGE) {
  const language = normalizeMathReadingLanguage(mathReadingLanguage);
  let value = replaceLatexCommands(String(text || ''), language);
  value = replaceLatexSymbolCommands(value, language);
  return cleanupLatexSpeechPreservingLines(value);
}

function replaceLatexCommands(text, mathReadingLanguage) {
  let value = String(text || '');
  let previous = '';
  const fractionSpeech = mathReadingLanguage === 'chinese' ? '$2 分之 $1' : '$1 over $2';

  for (let pass = 0; pass < 32 && value !== previous; pass++) {
    previous = value;
    value = value.replace(/\\(?:textbf|mathbf|boldsymbol|textit|emph|mathrm|operatorname|text)\s*\{([^{}]*)\}/g, '$1');
    value = value.replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, fractionSpeech);
  }

  return value;
}

function replaceLatexSymbolCommands(text, mathReadingLanguage) {
  let value = require('./math-symbols').speakGreekCommands(String(text || ''));
  const replacements = LATEX_COMMAND_REPLACEMENTS[mathReadingLanguage] || LATEX_COMMAND_REPLACEMENTS[DEFAULT_MATH_READING_LANGUAGE];

  for (const [command, speech] of replacements) {
    const replacement = speech ? ` ${speech} ` : ' ';
    value = value.replace(new RegExp(`${escapeRegExp(command)}\\b`, 'g'), replacement);
  }

  return value;
}

function cleanupLatexSpeech(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([，。、；：！？,.])/g, '$1')
    .replace(/([，。、；：！？])\s+/g, '$1')
    .trim();
}

function cleanupLatexSpeechPreservingLines(text) {
  return String(text || '')
    .split('\n')
    .map((line) => cleanupLatexSpeech(line))
    .join('\n');
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeSpeed(value) {
  const speed = Number(value);

  if (!Number.isFinite(speed)) {
    return 1;
  }

  return Math.min(2, Math.max(0.5, speed));
}

function normalizeMathReadingLanguage(value) {
  const language = String(value || DEFAULT_MATH_READING_LANGUAGE).toLowerCase();
  return MATH_READING_LANGUAGES.includes(language) ? language : DEFAULT_MATH_READING_LANGUAGE;
}

module.exports = {
  DEFAULT_CHUNK_LIMITS,
  DEFAULT_ONLINE_CHUNK_LIMITS,
  DEFAULT_MATH_READING_LANGUAGE,
  LATEX_FORMULA_MAX_CHARS,
  normalizeLineBreaks,
  normalizeMathReadingLanguage,
  sanitizeTextForSpeech,
  formatTableForSpeech: formatMarkdownTableForSpeech,
  sanitizeAcademicTextForSpeech,
  sanitizeExtractedTextForSpeech,
  sanitizeLatexForSpeech,
  verbalizeShortLatex,
  normalizeSpeed,
};
