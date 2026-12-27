'use strict';

module.exports = {
  ...require('./src/audio-checkpoint'),
  ...require('./src/pdf-display-blocks'),
  ...require('./src/academic-preview'),
  ...require('./src/academic-speech'),
  ...require('./src/text-cleaning'),
  ...require('./src/semantic-chunker'),
  ...require('./src/pdf-layout'),
  ...require('./src/pdf-paper'),
  ...require('./src/pdf-numbered-displays'),
  ...require('./src/reading-position'),
  ...require('./src/task-state'),
  ...require('./src/playback-queue'),
  ...require('./src/practice'),
  ...require('./src/prose'),
};
