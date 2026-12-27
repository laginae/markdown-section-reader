'use strict';

const pairs = new Map([['(',')'],['（','）'],['[',']'],['【','】'],['〔','〕'],['［','］'],['{','}'],['｛','｝']]);
const closing = new Set(pairs.values());
const punctuation = /[。！？；，、：,.!?:;]/;
const han = /[\u3400-\u9fff]/;
const digits = '零一二三四五六七八九';

function ordinal(n) {
  return n<10 ? digits[n] : (n<20?'':digits[Math.floor(n/10)])+'十'+(n%10?digits[n%10]:'');
}
function proseMode(value) {
  return ['natural','keep','omit'].includes(value) ? value : 'natural';
}

// Match within one line only. Never discard an unmatched opener or guess a
// mathematics range, citation number or function argument from punctuation.
function readLine(line,mode) {
  const stack=[], ends=new Map();
  for(let i=0;i<line.length;i++) {
    const ch=line[i];
    if(pairs.has(ch)) stack.push(i);
    else if(closing.has(ch)) {
      const start=stack.pop();
      if(start!==undefined && pairs.get(line[start])===ch) ends.set(start,i);
      else stack.length=0;
    }
  }
  stack.length=0;
  const zh=han.test(line);
  let out='', pause=false, space=false;
  for(let i=0;i<line.length;i++) {
    const ch=line[i], end=ends.get(i);
    if(end!==undefined) {
      if(stack.length>=64){out+=line.slice(i,end+1);i=end;continue;}
      const inner=line.slice(i+1,end).trim();
      if(out.endsWith('第') && /^[1-9]\d?$/.test(inner)) {
        out+=ordinal(Number(inner));i=end;continue;
      }
      const before=line.slice(Math.max(0,i-16),i);
      if ((ch==='(' && /(?:^|[^a-zA-Z])(?:[a-zA-Z]|sin|cos|log|exp|max|min)$/.test(before))
        || /^[0-9]+$/.test(inner) || /^[a-zA-Z\d.+−-]+\s*[,，]\s*[a-zA-Z\d.+−-]+$/.test(inner)
        || (/[=+*/≤≥−]/.test(inner) && !han.test(inner))) {
        if(space && out)out+=' ';
        out+=line.slice(i,end+1);i=end;space=false;pause=false;continue;
      }
      if(mode==='omit'||!inner) {
        i=end;
        if(/[a-z0-9]$/i.test(out) && /[a-z0-9]/i.test(line[end+1]||'')) space=true;
        continue;
      }
      stack.push(end);pause=true;continue;
    }
    if(stack.length && stack.at(-1)===i){stack.pop();pause=true;continue;}
    if(/[“”‘’「」『』《》〈〉"]/.test(ch)) {
      if((ch==='’'||ch==='‘') && /[a-z]/i.test(line[i-1]||'') && /[a-z]/i.test(line[i+1]||''))out+=ch;
      continue;
    }
    if(ch===' '||ch==='\t'){space=true;continue;}
    if(out && !punctuation.test(ch)) {
      if(pause && !punctuation.test(out.at(-1))) out+=zh?'，':', ';
      else if(space || (pause && !zh)) out+=' ';
    }
    pause=false;space=false;
    out+=ch;
  }
  return out;
}

function proseSpeech(text, options={}) {
  const mode=proseMode(options.proseBrackets);
  if(mode==='keep' || !/[（(【\[〔［{｛“”‘’「」『』《》〈〉"]/.test(text))return text;
  return text.split('\n').map(line=>readLine(line,mode)).join('\n').trim();
}

module.exports={proseSpeech,proseMode};
