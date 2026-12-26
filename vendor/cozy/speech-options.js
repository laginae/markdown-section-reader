'use strict';

const {parseTerms,normalizedTerms,applyTerms,fitSpeechParts} = require('../core/src/pronunciation');

// Explicit model allowlist, not a vendor-prefix test. No history/request IDs.
const CONTEXT_MODELS = new Set([
  'elevenlabs/eleven-multilingual-v2', 'elevenlabs/eleven-flash-v2.5',
  'elevenlabs/eleven-v4', 'elevenlabs/eleven-v4-turbo',
]);
function supportsSpeechContext(model) { return CONTEXT_MODELS.has(model); }
function contextOptions(settings = {}, context = {}) {
  if (settings.openRouterContext !== true || !supportsSpeechContext(settings.openRouterModel)) return {};
  const adjacent = (value, previous) => {
    // Keep only the nearest sentence/paragraph, and bound Unicode characters.
    const sentences = String(value || '').trim().match(/[^。！？.!?\n]+[。！？.!?]?/gu) || [];
    const sentence = previous ? sentences.at(-1) : sentences[0];
    const chars = Array.from(applyTerms(sentence || '', settings).trim());
    return (previous ? chars.slice(-160) : chars.slice(0, 160)).join('');
  };
  const previous = adjacent(context.previous, true), next = adjacent(context.next, false);
  const options = { ...(previous ? { previous_text: previous } : {}), ...(next ? { next_text: next } : {}) };
  return Object.keys(options).length ? { options: { elevenlabs: options } } : {};
}
function adjacentContext(parts, index, previous = '', next = '') {
  return { previous: parts.slice(0, index).join('') || previous,
    next: parts.slice(index + 1).join('') || next };
}
module.exports = { parseTerms, normalizedTerms, applyTerms, fitSpeechParts, supportsSpeechContext, contextOptions, adjacentContext };
