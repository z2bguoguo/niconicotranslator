// Uses only synthetic pages and a loopback model. Never contacts Niconico or a paid API.
const {chromium}=require('playwright');
const http=require('node:http');
const assert=require('node:assert/strict');
const path=require('node:path').resolve('extension');
const sent=[];
const server=http.createServer(async(req,res)=>{
  if(req.method==='OPTIONS') {res.writeHead(204,{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'content-type'});return res.end();}
  if (req.url!=='/v1/chat/completions') {res.writeHead(404);return res.end();}
  let data='';
  for await(const chunk of req) data+=chunk;
  const body=JSON.parse(data);
  const items=body.messages[1].content.split('\n').map(row=>JSON.parse(row));
  if (items.some(r=>r[1]==='未登録のモデル')) {
    res.writeHead(404,{'Content-Type':'application/json','Access-Control-Allow-Origin':'*'});
    return res.end(JSON.stringify({error:{code:'model_not_found',message:'sk-test-secret'}}));
  }
  sent.push(...items.map(r=>r[1]));
  res.writeHead(200,{'Content-Type':'text/event-stream','Access-Control-Allow-Origin':'*'});
  for (const [i,text] of items) {
    const content=JSON.stringify([i,text==='我的评论'?'私のコメント':'译'+text])+'\n';
    res.write('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n');
    await new Promise(r=>setTimeout(r,60));
  }
  if (body.stream_options?.include_usage)
    res.write('data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":2,"total_tokens":12}}\n\n');
  res.end('data: [DONE]\n\n');
});
async function run() {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const ctx=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,args:[
    '--disable-extensions-except='+path,'--load-extension='+path
  ]});
  try {
    const sw=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker');
    const origin=new URL(sw.url()).host;
    const options=await ctx.newPage();
    await options.goto('chrome-extension://'+origin+'/options.html');
    await options.waitForSelector('#stats:not(:empty)');
    await sw.evaluate(port=>chrome.storage.local.set({ai:true,debug:true,count:1,endpoint:'http://127.0.0.1:'+port+'/v1/'}),server.address().port);
    const page=await ctx.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror',e=>console.log(e.message));
    await page.route('**/*',route=>{
      if (route.request().url().includes('live.nicovideo.jp')) return route.fulfill({
        contentType:'text/html; charset=utf-8',body:`<!doctype html><meta charset=utf-8>
        <form><input name="comment" type="text" class="comment-text-box" placeholder="コメントする">
        <button type="submit">コメント</button></form>
        <div data-name="comment" role="tabpanel"><div role="row" data-comment-type="normal">
        <span role="gridcell"><span class="comment-text">生放送だね</span></span></div></div>
        <div id="comment-layer-container"><canvas></canvas></div>`
      });
      if (route.request().url().includes('nv-comment.')) return route.fulfill({headers:{'access-control-allow-origin':'*'},json:{data:{threads:[{comments:[
        {vposMs:5000,body:'面白いね'},{vposMs:8000,body:'面白いね'},{vposMs:70000,body:'未来の弾幕'}
      ]}]}}});
      return route.fulfill({contentType:'text/html; charset=utf-8',body:`<html><head><meta charset=utf-8></head><body>
      <h1>動画</h1><p>今日の記事</p><p>今日の記事</p>
      <textarea placeholder="コメントを入力">我的评论</textarea>
      <input type="password" name="comment" value="秘密の暗証">
      <input autocomplete="cc-number" value="秘密のカード">
      <div contenteditable="true">秘密の入力</div>
      <video data-name="video-content"></video>
      <div data-name="comment"><canvas></canvas></div>
      <div style="height:30px;overflow:auto">${['最初の行','次の行','最後の行'].map(t=>'<div style="height:50px" class="comment-text">'+t+'</div>').join('')}</div>
      </body></html>`});
    });
    await page.goto('https://www.nicovideo.jp/watch/sm1');
    await page.evaluate(()=>fetch('https://nv-comment.nicovideo.jp/v1/threads').then(res=>res.json()));
    await page.waitForFunction(()=>document.querySelector('h1').textContent==='视频' && document.querySelectorAll('p')[1].textContent==='译今日の記事');
    await page.waitForFunction(()=>document.querySelectorAll('.comment-text')[1].textContent==='译次の行');
    // Compute the reference outside the player. Drawing it inside the player
    // would make the mock translation itself a new incoming comment.
    const expected=await page.evaluate(()=>document.createElement('canvas').getContext('2d').measureText('译面白いね').width);
    await page.waitForFunction(width=>document.querySelector('canvas').getContext('2d').measureText('面白いね').width===width,expected);
    assert(!sent.includes('译面白いね'));
    assert.equal(sent.filter(t=>t==='今日の記事').length,1);
    assert.equal(sent.filter(t=>t==='面白いね').length,1);
    assert(!sent.some(t=>/秘密|我的评论|未来|最後/.test(t)));
    assert.equal(await page.locator('button[data-nico-ui]').count(),1);
    // A new translation must repaint the current frame without another draw call.
    await page.evaluate(()=>{
      const ctx=document.querySelector('canvas').getContext('2d');
      ctx.font='18px sans-serif';
      ctx.fillText('画面の途中',10,25);
      window.firstFrame=ctx.canvas.toDataURL();
    });
    await page.waitForFunction(()=>document.querySelector('canvas').toDataURL()!==window.firstFrame);
    assert.equal(sent.filter(t=>t==='画面の途中').length,1);
    // Move a pre-rasterized sprite. Its current and subsequent frames must change.
    await page.evaluate(()=>{
      const ctx=document.querySelector('canvas').getContext('2d');
      const sprite=document.createElement('canvas');
      sprite.width=170; sprite.height=40;
      const src=sprite.getContext('2d');
      src.font='18px sans-serif';
      src.fillText('動いているよ',0,22);
      window.moveSprite=x=>{ctx.clearRect(0,0,300,150);ctx.drawImage(sprite,x,0);};
      window.moveSprite(80);
      window.moveSprite(50);
      window.secondFrame=ctx.canvas.toDataURL();
    });
    await page.waitForFunction(()=>document.querySelector('canvas').toDataURL()!==window.secondFrame);
    assert(await page.evaluate(()=>{
      const ctx=document.querySelector('canvas').getContext('2d');
      const pixels=x=>ctx.getImageData(x,0,170,40).data.join(',');
      const before=pixels(50);
      window.moveSprite(20);
      return before===pixels(20) && ctx.getImageData(20,0,170,40).data.some(v=>v>0);
    }));
    assert.equal(sent.filter(t=>t==='動いているよ').length,1);
    await page.locator('button[data-nico-ui]').click();
    await page.waitForFunction(()=>document.querySelector('textarea').value==='私のコメント');
    // Use native media state shared with the isolated content script.
    // A JavaScript expando on the main-world wrapper is invisible to it.
    assert.equal(await page.evaluate(()=>{
      const video=document.querySelector('video');
      video.currentTime=65;
      video.dispatchEvent(new Event('seeked'));
      return video.currentTime;
    }),65);
    for (let i=0;i<60 && !sent.includes('未来の弾幕');i++) await page.waitForTimeout(100);
    assert.equal(sent.filter(t=>t==='未来の弾幕').length,1);
    await page.reload();
    await page.waitForFunction(()=>document.querySelector('p').textContent==='译今日の記事');
    assert.equal(sent.filter(t=>t==='今日の記事').length,1);
    await options.reload();
    await options.waitForSelector('#stats:not(:empty)');
    await options.waitForFunction(()=>document.querySelector('#tokens tr:last-child td:last-child').textContent==='12');
    assert.match(await options.locator('#stats').innerText(),/待补词条 1 条/);
    await page.evaluate(async()=>{
      await fetch('https://nv-comment.nicovideo.jp/v1/threads');
      const video=document.querySelector('video');
      video.currentTime=6;
      video.dispatchEvent(new Event('seeked'));
    });
    await page.waitForFunction(()=>document.querySelector('[data-nico-ui=synced]')?.textContent.includes('译面白いね'));
    await page.evaluate(()=>{
      const video=document.querySelector('video');
      video.currentTime=16;
      video.dispatchEvent(new Event('seeked'));
    });
    await page.waitForFunction(()=>!document.querySelector('[data-nico-ui=synced]') && document.querySelector('canvas').style.visibility!=='hidden');
    await page.goto('https://live.nicovideo.jp/watch/lv2');
    await page.waitForFunction(()=>document.querySelector('.comment-text').textContent==='译生放送だね');
    await page.locator('input[name=comment]').fill('我的评论');
    await page.locator('button[data-nico-ui]').click();
    await page.waitForFunction(()=>document.querySelector('input').value==='私のコメント');
    assert.equal(sent.filter(t=>t==='我的评论').length,2);
    assert.equal(sent.filter(t=>t==='生放送だね').length,1);
    await options.waitForFunction(()=>document.querySelector('#logs').textContent.includes('自动补全=true'));
    await page.evaluate(()=>{
      const p=document.createElement('p');
      p.textContent='未登録のモデル';
      document.body.prepend(p);
    });
    await options.waitForFunction(()=>document.querySelector('#logs').textContent.includes('ModelNotFound'));
    const logText=await options.locator('#logs').innerText();
    assert.match(logText,/HTTP 404/);
    assert.doesNotMatch(logText,/sk-test-secret|未登録のモデル/);
    assert.doesNotMatch(logText,/我的评论|生放送だね|今日の記事/);
    const [download]=await Promise.all([options.waitForEvent('download'),options.locator('#exportLogs').click()]);
    assert.equal(download.suggestedFilename(),'niconico-debug.jsonl');
    assert.equal(await download.failure(),null);
    console.log('Browser checks passed');
  } finally {await ctx.close();}
}
run().catch(e=>{console.error(e,sent);process.exitCode=1;}).finally(()=>server.close());
