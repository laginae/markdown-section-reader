'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {academicPreview}=require('../src/speech-plan.cjs');
test('editor samples use the actual Markdown plan with the current academic settings',()=>{
  const a=academicPreview({}),b=academicPreview({proseBrackets:'omit',academicFunctionStyle:'compact',academicIntervalStyle:'range',academicTableRepeatHeaders:false});
  assert.equal(a.length,4);b.forEach(([label,text],i)=>{assert.equal(label,a[i][0]);assert.notEqual(text,a[i][1]);});
  assert.match(a[3][1],/会议，暂定，安排/);
  assert.doesNotMatch(b[3][1],/暂定/);
  assert.match(academicPreview({proseBrackets:'keep'})[3][1],/（暂定）/);
  assert.match(a[0][1],/f of x/);assert.doesNotMatch(b[0][1],/ of /);
});
