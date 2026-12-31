'use strict';

// Preferences for a new profile, not a promise of endpoint availability.
const ROUTER_DEFAULT = Object.freeze({ model: 'hexgrad/kokoro-82m', voice: 'bf_emma' });

// Public OpenRouter speech catalog snapshot. Never derive a request URL or
// credentials from a catalog entry. These are route candidates, not a guarantee.
const PRESETS = [
  ['qwen/qwen3-tts-1.7b','Qwen3 TTS 1.7B',20,['serena','vivian','uncle_fu'],['deepinfra/us','together']],
  ['resembleai/chatterbox-multilingual','Chatterbox Multilingual',1,['default'],['deepinfra/us']],
  ['mistralai/voxtral-mini-tts-3-1','Voxtral Mini TTS 3.1',13,['voice_3150','voice_478','voice_447'],['mistral/zdr']],
  ['inworld/inworld-tts-2-flash','Inworld TTS-2 Flash',15,['Abby','Aanya','Ada'],['inworld/us']],
  ['microsoft/mai-voice-2.1','Microsoft MAI-Voice 2.1',22,
    ['zh-CN-Mei:MAI-Voice-2.1','zh-CN-Lan:MAI-Voice-2.1','en-GB-Emily:MAI-Voice-2.1','en-US-Harper:MAI-Voice-2.1'],['azure']],
].map(([id,name,rate,voices,tags])=>({id,name,rate,voices,tags}));
const urls=['https://openrouter.ai/api/v1/models?output_modalities=speech','https://openrouter.ai/api/v1/endpoints/zdr'];
const slug=/^[a-z0-9][a-z0-9._-]{0,70}(?:\/[a-z0-9][a-z0-9._:-]{0,100})?$/i;
let catalog, pending;
function parseCatalog(models,endpoints) {
  if (!Array.isArray(models?.data) || !Array.isArray(endpoints?.data)) throw Error('Invalid speech catalog');
  const result=new Map();
  for (const m of models.data.slice(0,500)) {
    if (typeof m?.id!=='string' || !slug.test(m.id) || !m.id.includes('/')) continue;
    const voices=Array.isArray(m.supported_voices)?m.supported_voices.slice(0,1000)
      .filter(v=>typeof v==='string' && /^[a-z0-9][a-z0-9._:-]{0,199}$/i.test(v)):[];
    result.set(m.id,{voices:[...new Set(voices)],tags:[],safety:false});
  }
  for (const r of endpoints.data.slice(0,30000)) {
    const row=result.get(r?.model_id);
    if (!row || r.status!==0 || typeof r.tag!=='string' || !slug.test(r.tag))continue;
    if(r.safety_retention===true) row.safety=true;
    if(r.safety_retention===false && !row.tags.includes(r.tag))row.tags.push(r.tag);
  }
  if(!result.size || ![...result.values()].some(v=>v.tags.length))throw Error('No eligible speech routes');
  return result;
}
function currentCatalog() {
  if(catalog && Date.now()>=catalog.checked && Date.now()-catalog.checked<3600000) return catalog.rows;
}
function refreshCatalog(read) {
  if(!pending)pending=Promise.all(urls.map(url=>read(url))).then(([models,endpoints])=>{
    const rows=parseCatalog(models,endpoints);
    catalog={checked:Date.now(),rows};
    return rows;
  }).catch(error=>{catalog=undefined;throw error;}).finally(()=>{pending=null;});
  return pending;
}
function policyLabel(model,zh=false) {
  const rows=currentCatalog(), row=rows?.get(model);
  if(row?.tags.length) return zh?'目录中有不含安全留存的端点':'Listed without safety retention';
  if(row?.safety || (!rows && model?.startsWith('google/'))) return zh?'可能安全留存，不用于训练':'Safety retention possible, no training';
  if(rows || model==='fish-audio/s2.1-pro')return zh?'暂无符合条件的公开端点':'No eligible public endpoint listed';
  return zh?'请刷新目录核对留存策略':'Refresh to check retention';
}
function routerPolicy(model,strict=false) {
  const row=currentCatalog()?.get(model);
  const provider={zdr:true,data_collection:'deny'};
  if(strict===true && !row?.tags.length)
    throw Error('Strict route unavailable. Refresh the catalog or select another model. / 严格路由不可用，请刷新目录或改选模型。');
  const preset=PRESETS.find(m=>m.id===model);
  if (strict===true || preset) {
    if(currentCatalog() && !row?.tags.length) throw Error('No eligible speech route. / 当前模型没有符合条件的语音端点。');
    provider.only=[...(row?.tags || preset.tags)];
  }
  return provider;
}
module.exports={PRESETS,ROUTER_DEFAULT,parseCatalog,currentCatalog,refreshCatalog,policyLabel,routerPolicy,wasRefreshed:()=>!!catalog};
