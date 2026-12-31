'use strict';

// Never surface a raw path, a request URL or a credential in the player.
function readerMessage(value) {
  const message=String(value?.message || value || 'Unknown error');
  if (/(?:https?|wss?|file):\/\/|\b[A-Za-z]:[\\/]|\\\\[^\\\s]+\\|(?:^|[\s"'])\/(?:[^/\s]+\/)+|(?:authorization|api[-_ ]?key)\s*[:=]\s*\S+|\bbearer\s+\S+|\bsk-[\w-]{12}/i.test(message)) {
    const code=message.match(/\bHTTP\s+(\d{3})\b/i)?.[1];
    return (code?'HTTP '+code+'. ':'')+'Reading failed. Check access and voice settings. / 朗读失败，请检查访问权限和语音设置。';
  }
  return message.slice(0,600);
}
module.exports={readerMessage};
