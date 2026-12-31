'use strict';

// Only replace the shortcut created by the reader. A user-added command
// with the same ID and a custom icon or label is not ours to remove.
function updateEntry(entries, {id, name, enabled}) {
  const icon = 'lucide-volume-2';
  const matches = entries.filter(item => item?.id === id);
  if (matches.length > 1) return entries;
  if (matches.length) {
    const entry = matches[0];
    if (entry.icon !== icon || !['Read from selection', 'Read selected text', '从选中位置开始朗读', '朗读选中内容', name].includes(entry.name)) return entries;
    if (!enabled) return entries.filter(item => item !== entry);
    if (entry.name === name) return entries;
    return entries.map(item => item === entry ? { ...entry, name } : item);
  }
  if (!enabled) return entries;
  const next = entries.slice();
  const at = entries.findIndex(item => item?.id === 'editing-toolbar:ai-tools');
  next.splice(at + 1, 0, {id, name, icon});
  return next;
}
module.exports = { updateEntry };
