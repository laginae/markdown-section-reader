'use strict';

// Only display evidence from the exact range inspected. Keep the list bounded;
// rows can contain arbitrary PDF text and must never become HTML or a log.
function reviewRows(changes, headers = [], tables = []) {
  const rows=[];
  const push=(kind,source,text='')=>{
    if (!source || rows.length>=80) return;
    rows.push({kind,source:source.slice(0,180),text:text.slice(0,180)});
  };
  for(const line of headers) push('edge',line.text);
  for(const line of tables) push('table',line.text);
  for(const change of changes || []) {
    if (rows.length>=80) break;
    if (change.paper) push(change.paper,change.source,change.text);
    else if (change.omitted?.length || !change.text) push('formula',change.source,change.text);
    else if (change.text!==change.source) push('symbol',change.source,change.text);
  }
  return rows;
}
function showReview(root,rows,zh) {
  if (!rows?.length) return;
  const labels = zh ? {edge:'页眉或页脚',table:'表格',figure:'图内文字',formula:'公式',symbol:'符号'}
    : {edge:'Header or footer',table:'Table',figure:'Figure text',formula:'Formula',symbol:'Notation'};
  const add=(parent,tag,text)=>{
    const child=parent.ownerDocument.createElement(tag);
    child.textContent=text || '';parent.appendChild(child);return child;
  };
  const details=add(root,'details');
  details.className='cozy-preview-changes';
  add(details,'summary',zh?'查看识别与过滤示例':'Review processing examples');
  for(const r of rows.slice(0,80)) {
    const field=add(details,'div');
    add(field,'strong',labels[r.kind]+' · ');
    add(field,'span',r.source+' → '+(r.text || (zh?'略过':'Omitted')));
  }
}
module.exports={reviewRows,showReview};
