const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const core=fs.readFileSync('extension/core.js','utf8').split('const dbReady')[0];
const dict=fs.readFileSync('extension/dictionary.js','utf8');
const {usageCounts,addUsage,decode,defaults,apiURL,httpProblem,payload,localize,dictionary}=Function(core+dict+';return {usageCounts,addUsage,decode,defaults,apiURL,httpProblem,payload,localize,dictionary}')();
test('dictionary and patterns',()=>{
  assert.ok(dictionary.size>400);
  for (const [k,v] of dictionary) assert.ok(k && v);
  assert.equal(localize('コメントリスト'),'评论列表');
  assert.equal(localize('2時間前'),'2小时前');
  assert.equal(localize('未知の文章'),undefined);
});
test('endpoint and reasoning controls',()=>{
  assert.throws(()=>apiURL('http://example.org/'));
  assert.throws(()=>apiURL('https://user:key@example.org/'));
  assert.equal(apiURL('http://localhost:8000').port,'8000');
  assert.equal(payload({...defaults,model:'Qwen3'},['a'],false).enable_thinking,false);
  assert.equal(payload({...defaults,model:'deepseek-v4'},['a'],false).thinking.type,'disabled');
  assert.match(payload(defaults,['a'],true).messages[0].content,/Japanese/);
});
test('SSE splits UTF-8, multiple JSONL rows, garbage and unterminated tail',async()=>{
  const rows=[];
  const wire=['[0,"你','好"]\ninvalid\n[2,"换\\n行"]\n[1,','"尾"]'].map(content=>'data: '+JSON.stringify({choices:[{delta:{content}}]})+'\r\n\r\n').join('')+'data: [DONE]';
  await decode(new ReadableStream({start(c){for(const byte of Buffer.from(wire))c.enqueue(Uint8Array.of(byte));c.close();}}),(...v)=>rows.push(v));
  assert.deepEqual(rows,[[0,'你好'],[2,'换\n行'],[1,'尾']]);
});
test('base endpoints, custom routes and redacted 404 diagnostics',()=>{
  const host='https://example.cn-beijing.maas.aliyuncs.com';
  const full=host+'/compatible-mode/v1/chat/completions';
  for (const suffix of ['/compatible-mode','/compatible-mode/v1','/compatible-mode/v1/','/compatible-mode/v1/chat/completions'])
    assert.equal(apiURL(host+suffix).href,full);
  assert.equal(apiURL(host+'/custom/inference').href,host+'/custom/inference');
  assert.equal(apiURL(host+'/v1/').pathname,'/v1/chat/completions');
  const problem=httpProblem(404,{error:{code:'model_not_found',message:'sk-private-key 我的评论'}});
  assert.match(problem,/ModelNotFound/);
  assert.doesNotMatch(problem,/sk-private|我的评论/);
  assert.match(httpProblem(404,{message:'Cannot POST /private'}),/找不到接口路径/);
});
test('final usage-only SSE packet, no double counting, missing usage and local day rollover',async()=>{
  const body=payload(defaults,['動画'],false);
  assert.equal(body.stream_options.include_usage,true);
  const data={prompt_tokens:14,completion_tokens:6,total_tokens:20,
    prompt_tokens_details:{cached_tokens:5},completion_tokens_details:{reasoning_tokens:3}};
  const wire=[{usage:null},{usage:{total_tokens:3}},{choices:[],usage:data}]
    .map(p=>'data: '+JSON.stringify(p)+'\n\n').join('')+'data: [DONE]\n';
  let final;
  await decode(new Response(wire).body,()=>{},u=>{final=u;});
  assert.deepEqual(final,{input:14,output:6,total:20,cached:5,reasoning:3});
  let stats=addUsage(null,final,'day1');
  stats=addUsage(stats,null,'day1');
  assert.equal(stats.today.missing,1);
  stats=addUsage(stats,usageCounts({input_tokens:3,output_tokens:4}),'day2');
  assert.equal(stats.today.total,7);
  assert.equal(stats.all.total,27);
  assert.equal(stats.all.requests,3);
  assert.equal(usageCounts({}),null);
});
