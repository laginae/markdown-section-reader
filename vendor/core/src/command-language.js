'use strict';

const commandLabels = new WeakMap();

// Submodules can register before the main palette. Share one list per plugin instance.
function localizedCommands(plugin, translate = (language, en, zh) => language === 'chinese' ? zh : en) {
  let labels = commandLabels.get(plugin);
  if (!labels) {
    labels = [];
    commandLabels.set(plugin, labels);
    plugin.refreshCommandNames = () => {
      for (const { command, prefix, en, zh, translate } of labels) {
        command.name = prefix + translate(plugin.settings?.settingsLanguage, en, zh);
      }
    };
  }
  return (zh, options) => {
    const en = options.name;
    const name = translate(plugin.settings?.settingsLanguage, en, zh);
    options.name = name;
    const registered = plugin.addCommand(options);
    const command = typeof registered?.name === 'string' ? registered : options;
    const prefix = command.name.endsWith(name) ? command.name.slice(0, -name.length) : '';
    labels.push({ command, prefix, en, zh, translate });
  };
}

module.exports = { localizedCommands };
