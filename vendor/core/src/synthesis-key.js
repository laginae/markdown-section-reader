'use strict';

// This structure is for a one-way, device-local digest, not persistence.
function synthesisKey(text, settings, context, sourceText = text) {
  const s = settings, engine = s.speechEngine;
  const data = [engine, text, sourceText, s.speechTermsEnabled, s.speechTerms];
  switch (engine) {
    case 'byok': case 'byok-tts': {
      const p = s.byokProfile || s.byokProfiles?.find(v => v.id === s.byokActiveProfileId);
      return data.concat([p?.id, p?.provider, p?.endpoint, p?.voice, p?.model]);
    }
    case 'azure': case 'azure-speech':
      return data.concat([s.azureVoice ?? s.azureSpeechVoice, s.azureRegion ?? s.azureSpeechRegion,
        s.azureCloud ?? s.azureSpeechCloud, engine === 'azure' ? 1 : s.speed]);
    case 'openrouter': case 'openrouter-tts':
      return data.concat([s.openRouterModel, s.openRouterVoice, s.strictSpeechRoutes === true,
        /^elevenlabs\//.test(s.openRouterModel) ? 1 : s.speed,
        s.openRouterContext === true ? context : null]);
    case 'edge-tts': return data.concat([s.edgeTtsVoice, s.speed]);
    case 'mimo': case 'mimo-tts': return data.concat([s.mimoVoice, engine === 'mimo' ? 1 : s.speed]);
    case 'remote-cosyvoice': return data.concat([s.remoteEndpoint, s.remoteVoice]);
    default: return data;
  }
}

module.exports = { synthesisKey };
