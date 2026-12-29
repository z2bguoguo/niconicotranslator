const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const {setTimeout:wait}=require('node:timers/promises');

test('duplicate jobs across tabs, early delivery, persistent lookup and draft isolation',async()=>{
  const cache=new Map(), missing=new Map(), calls=[];
  const tables={cache,missing};
  function signal() {
    const callbacks=[];
    return {addListener:fn=>callbacks.push(fn),fire:msg=>callbacks.forEach(fn=>fn(msg))};
  }
  const onConnect=signal();
  const session={}, local={};
  const chrome={
    storage:{local:{setAccessLevel(){},async get(cfg){return typeof cfg==='string'?local:{...cfg,ai:true,debug:true};},
      async set(data){Object.assign(local,data);chrome.storage.onChanged.fire(data);}},onChanged:signal(),session:{async get(){return session;},async set(data){Object.assign(session,data);}}},
    action:{onClicked:signal()},runtime:{onConnect}
  };
  let complete;
  const end=new Promise(resolve=>{complete=resolve;});
  const context=vm.createContext({
    chrome,importScripts(){},setTimeout,clearTimeout,AbortController,URL,TextDecoderStream,
    async transaction(name,mode,fn) {
      const table=tables[name];
      fn({put:(v,k)=>table.set(k,v),get(key) {
        const req={result:table.get(key)};
        queueMicrotask(()=>req.onsuccess()); return req;
      }});
      await Promise.resolve();
    },
    async fetch(url,opts) {
      const body=JSON.parse(opts.body);
      const items=body.messages[1].content.split('\n').map(row=>JSON.parse(row));
      calls.push(items);
      const stream=new ReadableStream({async start(c) {
        for (const [i,text] of items) {
          if (i) await end;
          const content=JSON.stringify([i,'译'+text])+'\n';
          c.enqueue(Buffer.from('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n'));
        }
        c.enqueue(Buffer.from('data: {"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":3,"total_tokens":10}}\n\n'));
        c.close();
      }});
      return {ok:true,body:stream};
    }
  });
  vm.runInContext(fs.readFileSync('extension/core.js','utf8').split('const dbReady')[0]+
    fs.readFileSync('extension/worker.js','utf8'),context);
  function tab(){
    const messages=[];
    const port={sender:{tab:{}},name:'nico',onDisconnect:signal(),onMessage:signal(),postMessage:m=>{if(m.text)messages.push(m.value);}};
    onConnect.fire(port);
    return {messages,send:(kind,...items)=>port.onMessage.fire({kind,items})};
  }
  const a=tab(),b=tab();
  a.send('page','記事','記事','番組');
  b.send('comments','記事');
  a.send('missing','未登録');
  await wait(240);
  assert.deepEqual(a.messages,['译記事']);
  assert.deepEqual(b.messages,['译記事']);
  assert.equal(calls[0].length,2);
  complete();
  await wait(50);
  assert.deepEqual(a.messages,['译記事','译番組']);
  const c=tab();
  c.send('bullet','番組');
  c.send('draft','个人草稿');
  await wait(220);
  assert.deepEqual(c.messages,['译番組','译个人草稿']);
  assert.equal(calls.length,2);
  assert.equal(local.tokenStats.all.total,20);
  assert.equal(local.tokenStats.all.requests,2);
  assert.ok(session.logs.some(row=>row.cacheHits===1));
  assert.ok(session.logs.some(row=>row.delivered===2));
  assert.doesNotMatch(JSON.stringify(session.logs),/个人草稿|記事|番組|未登録/);
  assert.deepEqual([...missing.keys()],['未登録']);
  assert.deepEqual([...cache.keys()],['zh:記事','zh:番組']);
});
