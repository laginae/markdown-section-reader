'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const { env: systemEnvironment } = require('process');

// Pass OS/runtime locations, not the parent application's full environment.
function speechEnvironment(wrapper = false, source = systemEnvironment) {
  const env = {};
  for (const [key, value] of Object.entries(source)) {
    if (/^(SystemRoot|WINDIR|PATH|PATHEXT|ProgramFiles(?:\(x86\))?|ProgramData|CommonProgramFiles|APPDATA|LOCALAPPDATA|HOME|USERPROFILE|TEMP|TMP|TMPDIR|LANG|LC_ALL|LC_CTYPE|SSL_CERT_FILE|SSL_CERT_DIR)$/i.test(key)
      || (wrapper && key === 'COSYVOICE_TTS_URL')) env[key] = value;
  }
  return env;
}

function localPath(file, platform = os.platform()) {
  if (typeof file !== 'string' || /[\0\r\n]/.test(file) || /^[/\\]{2}/.test(file)) return false;
  if (platform !== 'win32') return path.posix.isAbsolute(file);
  if (!/^[A-Za-z]:[\\/][^:\x00-\x1f<>"|?*]*$/.test(file)) return false;
  return file.slice(3).split(/[\\/]/).every(part => part === '.' || part === '..'
    || (!/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9\u00b9\u00b2\u00b3]) *(?:\.|$)/i.test(part)));
}

function windowsSpeechFiles(inputPath, outputPath) {
  if (![inputPath, outputPath].every(file => localPath(file, 'win32') && !/[\\/.]$/.test(file))
    || inputPath.length + outputPath.length > 8192) return null;
  const input = path.win32.normalize(inputPath).toLowerCase();
  const output = path.win32.normalize(outputPath).toLowerCase();
  return input === output ? null : { input, output };
}

function resolvePowerShellExecutable(root = systemEnvironment.SystemRoot) {
  return path.win32.join(localPath(root, 'win32') ? root : 'C:\\Windows',
    'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

function validWrapper(file, platform = os.platform()) {
  return localPath(file, platform) && /\.ps1$/i.test(file);
}

async function edgeProgram(file, platform = os.platform(), searchPath = systemEnvironment.PATH) {
  const windows = platform === 'win32';
  const paths = windows ? path.win32 : path.posix;
  const name = windows ? 'edge-tts.exe' : 'edge-tts';
  if (file !== 'edge-tts' && file !== name) {
    return localPath(file, platform) && (windows ? paths.basename(file).toLowerCase() : paths.basename(file)) === name
      ? file : null;
  }
  // Avoid the implicit Windows current-directory search and relative PATH entries.
  for (const entry of (searchPath || '').split(paths.delimiter)) {
    const dir = entry.replace(/^"(.*)"$/, '$1');
    if (!localPath(dir, platform)) continue;
    const candidate = paths.join(dir, name);
    try {
      if ((await fs.promises.stat(candidate)).isFile()) return candidate;
    } catch { /* An inaccessible PATH entry is not a candidate. */ }
  }
  return null;
}

// Only compare filesystem aliases. Never strip a device prefix to authorize a
// program, a named pipe, or an arbitrary device as a local drive path.
function comparisonPath(value, paths) {
  if (typeof value !== 'string' || /[\0\r\n]/.test(value)) return null;
  if (paths !== path.win32) return value;
  const file = value.replace(/\//g, '\\');
  if (!/^\\\\[.?]\\/.test(file)) return file;
  const rest = file.slice(4);
  if (/^[A-Za-z]:\\/.test(rest)) return rest;
  if (/^UNC\\[^\\]+\\[^\\]+(?:\\|$)/i.test(rest)) return '\\\\' + rest.slice(4);
  return null;
}

function isInsideDirectory(file, directory, paths = path) {
  const target = comparisonPath(file, paths);
  const root = comparisonPath(directory, paths);
  if (!target || !root) return false;
  const relative = paths.relative(paths.resolve(root), paths.resolve(target));
  return relative !== '..' && !relative.startsWith('..' + paths.sep) && !paths.isAbsolute(relative);
}

async function externalProgram(file, vault) {
  if (!localPath(file)) return null;
  if (!vault) return file;
  if (isInsideDirectory(file, vault)) return null;
  try {
    const [program, root] = await Promise.all([fs.promises.realpath(file), fs.promises.realpath(vault)]);
    return localPath(program) && !isInsideDirectory(program, root) && (await fs.promises.stat(program)).isFile() ? program : null;
  } catch { return null; }
}

module.exports = { speechEnvironment, localPath, windowsSpeechFiles, resolvePowerShellExecutable, validWrapper, edgeProgram, isInsideDirectory, externalProgram };
