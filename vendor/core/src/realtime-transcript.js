'use strict';

const units = ['zero','one','two','three','four','five','six','seven','eight','nine','ten',
  'eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
const tens = ['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
// Fold full-width forms without flattening superscripts or subscripts (x² ≠ x2).
const normalize = text => String(text || '').replace(/[^\u00b2\u00b3\u00b9\u2070-\u209f]+/gu,
  part => part.normalize('NFKC')).toLowerCase();

// Keep a point before a digit, including .5, but not sentence-final punctuation.
// The public key remains literal: "two" and "2" are deliberately distinct.
const key = text => text.replace(/\.(?!\p{Nd})|[^\p{L}\p{N}\p{Sm}*\/%^.·\-]/gu, '');
const transcriptKey = text => key(normalize(text));
const structure = text => (text.match(/\p{Nd}+(?:\.\p{Nd}+)*|\.\p{Nd}+|[\p{Sm}*\/%^·()\[\]{}\-]/gu) || []).join('|');

function cardinal(n) {
  if (n < 20) return units[n];
  if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? '-' + units[n % 10] : '');
  const scale = n < 1000 ? 100 : 1000, rest = n % scale;
  const head = units[Math.floor(n / scale)] + (scale === 100 ? ' hundred' : ' thousand');
  return rest ? head + (rest < 100 ? ' and ' : ' ') + cardinal(rest) : head;
}

// Generate a bounded set of readings from a single literal, never infer a
// number by summing arbitrary words. Fractions keep every digit, even zeros.
function readings(literal, previous) {
  if (!/^(?:0|[1-9]\d{0,3})(?:\.\d+)?$/.test(literal)) return [];
  const [integer, fraction] = literal.split('.');
  const n = Number(integer);
  let full = cardinal(n);
  if (fraction) full += ' point ' + [...fraction].map(digit => units[digit]).join(' ');
  const forms = [full];
  if (full.includes(' and ')) forms.push(full.replace(' and ', ' '));
  if (!fraction && n >= 1000 && n < 3000 && n % 100 >= 10
    && /^(?:year|in|since|during|until)$/.test(previous)) {
    forms.push(cardinal(Math.floor(n / 100)) + ' ' + cardinal(n % 100));
  }
  for (const form of forms.slice()) {
    if (form.includes('-')) forms.push(form.replace(/-/g, ' '));
  }
  return forms;
}

// Keep identifiers together. Only a literal hyphen inside a compound word
// can stand for the space in "twenty six"; a separate minus is an operator.
const tokens = text => [...text.matchAll(/\p{L}+-\p{L}+|[\p{L}\p{N}]+(?:\.\p{Nd}+)*|\.\p{Nd}+|[\p{Sm}*\/%^·()\[\]{}\-]/gu)];

function linkedNumbers(a, b) {
  if (!a || !b || !/\p{Nd}$/u.test(a[0]) || !/^\p{Nd}/u.test(b[0])) return false;
  // Do not split "12:45", "1,200" or "20 26". A new clause such as
  // "year 2026: 2 samples" is not one numeric expression.
  const gap = a.input.slice(a.index + a[0].length, b.index);
  return !/^[.!?;:]\s+$/.test(gap);
}

function consumeReading(digits, i, words, j) {
  if (linkedNumbers(digits[i-1],digits[i]) || linkedNumbers(digits[i],digits[i+1])) return 0;
  for (const form of readings(digits[i][0], digits[i-1]?.[0])) {
    const count = form.split(' ').length, last = words[j+count-1];
    if (!last) continue;
    // Punctuation inside a number can separate two different quantities.
    const phrase = last.input.slice(words[j].index, last.index + last[0].length);
    if (phrase.replace(/\s+/g, ' ') === form) return count;
  }
  return 0;
}

function matchesRealtimeTranscript(source, transcript) {
  const left = normalize(source), right = normalize(transcript);
  const expected = key(left);
  if (!expected) return false;
  // The compact key alone would also join separate numbers such as "1 2".
  if (expected === key(right)) {
    return !/[\p{N}\p{Sm}*\/%^·\-]/u.test(expected) || structure(left) === structure(right);
  }
  const a = tokens(left), b = tokens(right);
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    if (a[i][0] === b[j][0]) { i++; j++; continue; }
    const spoken = consumeReading(a,i,b,j);
    if (spoken) { i++; j += spoken; continue; }
    const written = consumeReading(b,j,a,i);
    if (!written) return false;
    i += written; j++;
  }
  return i === a.length && j === b.length;
}

module.exports = { transcriptKey, matchesRealtimeTranscript };
