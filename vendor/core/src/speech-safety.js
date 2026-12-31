'use strict';

// Accept a URL-normalized host, or an address supplied by a resolver. A
// separately authorized loopback transport is never a public provider.
function isLocalAddress(hostname) {
  const host = String(hostname ?? '').toLowerCase().replace(/^\[|\]$|\.$/g, '');
  if (!host || /(?:^|\.)(?:localhost|local|internal|home\.arpa)$/.test(host)) return true;
  if (host.includes(':')) {
    const prefix = Number.parseInt(host.split(':')[0] || '0', 16);
    return !Number.isFinite(prefix) || prefix === 0 || (prefix & 0xfe00) === 0xfc00
      || (prefix & 0xffc0) === 0xfe80 || (prefix & 0xff00) === 0xff00;
  }
  if (!host.includes('.')) return true;
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
  const [a,b] = host.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || a === 169 && b === 254
    || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168
    || a === 100 && b >= 64 && b <= 127;
}

function unsafeVoiceId(voice) {
  return typeof voice !== 'string' || !/^[\w-]{1,256}$/.test(voice);
}

function escapeXml(value) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu, ' ')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

module.exports = { escapeXml, isLocalAddress, unsafeVoiceId };
