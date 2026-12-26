'use strict';

// Exact, non-recursive substitutions. The source stays untouched for highlighting.
function parseTerms(value) {
  const text = typeof value === 'string' ? value : '';
  if (text.length > 20000) return { rules: [], error: 'Maximum 20,000 characters. / 最多 20,000 字符。' };
  const rules = [], seen = new Set();
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const separator = line.indexOf('=');
    const from = line.slice(0, separator).trim(), to = line.slice(separator + 1).trim();
    if (separator < 1 || !from || !to || from.length > 80 || to.length > 120
      || /[\x00-\x1f]/.test(from + to) || seen.has(from) || rules.length >= 100) {
      return { rules: [], error: `Invalid rule on line ${index + 1}. / 第 ${index + 1} 行规则无效。` };
    }
    seen.add(from); rules.push({ from, to });
  }
  rules.sort((a, b) => b.from.length - a.from.length);
  return { rules, error: '' };
}
function normalizedTerms(value) {
  return parseTerms(value).error ? '' : typeof value === 'string' ? value : '';
}
function termTokens(text, settings = {}) {
  const rules = settings.speechTermsEnabled === true ? parseTerms(settings.speechTerms).rules : [];
  const source = String(text || ''), tokens = [];
  // Chinese prose often has no spaces around Latin abbreviations.
  const word = value => /[\p{L}\p{N}_]/u.test(value || '') && !/\p{Script=Han}/u.test(value);
  for (let i = 0; i < source.length;) {
    const before = Array.from(source.slice(Math.max(0, i - 2), i)).at(-1);
    const rule = rules.find(({ from }) => source.startsWith(from, i)
      && !(/^[A-Za-z0-9_]/.test(from) && word(before))
      && !(/[A-Za-z0-9_]$/.test(from) && word(String.fromCodePoint(source.codePointAt(i + from.length) || 0))));
    const original = rule ? rule.from : String.fromCodePoint(source.codePointAt(i));
    tokens.push({ source: original, text: rule ? rule.to : original }); i += original.length;
  }
  return tokens;
}
function applyTerms(text, settings) {
  if (!settings?.speechTermsEnabled || !settings.speechTerms) return String(text || '');
  return termTokens(text, settings).map(token => token.text).join('');
}
// Source and speech must move together: an expanded term is indivisible.
function fitSpeechParts(text, settings, limit = 800) {
  const maximum = Math.max(1, Math.floor(Number(limit) || 800));
  if (!text) return [];
  if (text.length <= maximum && (!settings?.speechTermsEnabled || !settings.speechTerms))
    return [{ source:text, text }];
  const tokens = termTokens(text, settings), parts = [];
  for (let start=0; start<tokens.length;) {
    let end=start, boundary=start, length=0;
    while (end<tokens.length && length+tokens[end].text.length<=maximum) {
      const token=tokens[end++];
      length+=token.text.length;
      if (/[\s,.;:!?，。；：！？]$/u.test(token.text)) boundary=end;
    }
    if (end === start) throw new Error('A pronunciation is longer than the speech limit. / 单个读音超过合成上限，请缩短读音或调大分段上限。');
    if (end<tokens.length && boundary>start && /[\p{Script=Latin}\d]$/u.test(tokens[end-1].text)
      && /^[\p{Script=Latin}\d]/u.test(tokens[end].text)) end=boundary;
    const group=tokens.slice(start,end);
    parts.push({source:group.map(t=>t.source).join(''),text:group.map(t=>t.text).join('')});
    start=end;
  }
  return parts;
}

module.exports = { parseTerms, normalizedTerms, applyTerms, fitSpeechParts };
