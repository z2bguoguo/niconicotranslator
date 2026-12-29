importScripts('core.js');
chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
chrome.action.onClicked.addListener(()=>chrome.runtime.openOptionsPage());

let config;
const ready=chrome.storage.local.get(defaults).then(value=>{config=value;});
const pending=new Map(), ports=new Set(), active=new Set();
let timer, blocked=0;

// Serialize writes so parallel batches cannot overwrite one another's logs.
let writes=Promise.resolve(), batchId=0;
function debug(event,fields={}) {
  if (!config?.debug) return;
  const entry={time:new Date().toISOString(),event,...fields};
  console.debug('[Niconico Translator]',entry);
  writes=writes.then(async()=>{
    const {logs=[]}=await chrome.storage.session.get('logs');
    await chrome.storage.session.set({logs:[...logs.slice(-299),entry]});
  }).catch(()=>console.warn('无法写入调试日志'));
}
function targetInfo(url,cfg) {
  const path=url.pathname.match(/(?:\/compatible-mode)?\/v[\d.]+\/chat\/completions\/?$|\/chat\/completions\/?$/i)?.[0];
  const model=/^[a-z0-9._:-]{1,72}$/i.test(cfg.model) && !/^sk-/i.test(cfg.model) &&
    !(cfg.key && cfg.model.includes(cfg.key)) ? cfg.model : '[隐藏]';
  return {model,path:path||'[自定义路径]',autoCompleted:new URL(cfg.endpoint).pathname!==url.pathname};
}

function report(error='') {
  if (error) debug('错误',{error});
  chrome.storage.session.set({error});
}
let usageWrites=Promise.resolve();
function recordUsage(usage) {
  usageWrites=usageWrites.then(async()=>{
    const {tokenStats}=await chrome.storage.local.get('tokenStats');
    await chrome.storage.local.set({tokenStats:addUsage(tokenStats,usage)});
  }).catch(()=>report('Token 统计写入失败'));
  return usageWrites;
}
const noUsageOption=new Set();
chrome.storage.onChanged.addListener(async (changes,area)=>{
  if (area!=='local' || !Object.keys(changes).some(k=>Object.hasOwn(defaults,k))) return;
  config=await chrome.storage.local.get(defaults);
  blocked=0;
  report();
  for (const controller of active) controller.abort();
  for (const job of pending.values()) finish(job);
  for (const port of ports) configure(port);
});
function configure(port) {
  const {ai,debug,seconds,count,page,comments,bullet,fallback,compose}=config;
  port.postMessage({settings:{ai,debug,seconds,count,page,comments,bullet,fallback,compose}});
}
function finish(job, value, error) {
  if (pending.get(job.id)!==job) return;
  pending.delete(job.id);
  for (const port of job.clients) {
    if (ports.has(port)) port.postMessage({text:job.text,value,error,draft:job.draft});
  }
}
function queue(port,text,draft,priority) {
  const id=(draft?'ja:':'zh:')+text;
  const existing=pending.get(id);
  if (existing) {
    existing.clients.add(port);
    existing.priority=Math.min(priority,existing.priority);
    return;
  }
  const job={id,text,draft,priority,clients:new Set([port]),state:'lookup'};
  pending.set(id,job);
  return job;
}

async function receive(port,message) {
  await ready;
  if (!ports.has(port)) return;
  const {items,kind}=message;
  if (!Array.isArray(items) || !['draft','page','bullet','comments','missing'].includes(kind)) return;
  const draft=kind==='draft';
  if (kind!=='missing' && !config[draft?'compose':kind]) return;
  const texts=items.slice(0,draft?1:256).filter(t=>typeof t==='string' && t && t.length<=8192);
  if (kind==='missing' && config.debug)
    transaction('missing','readwrite',s=>texts.forEach(t=>s.put(1,t))).catch(()=>report('调试记录写入失败'));
  if (kind==='missing') return;
  const jobs=texts.map(t=>queue(port,t,draft,draft?0:kind==='page'?2:1)).filter(Boolean);
  let hits=0;
  if (!jobs.length) {
    if (texts.length) debug('合并重复请求',{kind,items:texts.length});
    return;
  }
  if (!draft) {
    try {
      await transaction('cache','readonly',store=>{
        for (const job of jobs) {
          const req=store.get(job.id);
          req.onsuccess=()=>{ if (req.result) { hits++; finish(job,req.result); } };
        }
      });
    } catch { report('缓存读取失败'); }
  }
  debug('队列',{kind,items:texts.length,merged:texts.length-jobs.length,cacheHits:hits,
    online:config.ai,cooldown:Math.max(0,Math.ceil((blocked-Date.now())/1000))});
  for (const job of jobs) {
    if (!config.ai || Date.now()<blocked) finish(job,null,config.ai?'接口暂时不可用，请检查设置':'请先开启在线翻译');
    else job.state='ready';
  }
  schedule();
}
chrome.runtime.onConnect.addListener(port=>{
  if (port.name!=='nico' || !port.sender.tab) return;
  ports.add(port);
  port.onDisconnect.addListener(()=>{
    ports.delete(port);
    for (const job of pending.values()) {
      job.clients.delete(port);
      if (!job.clients.size && job.state!=='running') pending.delete(job.id);
    }
  });
  port.onMessage.addListener(msg=>receive(port,msg));
  ready.then(()=>{if (ports.has(port)) configure(port);});
});

function schedule() {
  timer ??= setTimeout(()=>{timer=null; pump();},100);
}
function pump() {
  const jobs=[...pending.values()].filter(j=>j.state==='ready').sort((a,b)=>a.priority-b.priority);
  if (Date.now()<blocked) {
    for (const job of jobs) finish(job,null,'接口暂时不可用');
    return;
  }
  while (jobs.length && active.size<2) {
    const batch=[];
    let length=0;
    do {
      const job=jobs.shift();
      job.state='running';
      batch.push(job);
      length+=job.text.length;
    } while (!batch[0].draft && jobs.length && batch.length<config.batch && length+jobs[0].text.length<=4800);
    translate(batch,config);
  }
}
async function translate(batch,cfg) {
  const controller=new AbortController();
  active.add(controller);
  const timeout=setTimeout(()=>controller.abort(),90000);
  let failure='模型未返回有效译文，请检查 SSE 和 JSONL 输出';
  const id=++batchId, start=Date.now();
  let status=0, delivered=0, problem='', usage=null, accepted=false;
  try {
    const url=apiURL(cfg.endpoint);
    const body=payload(cfg,batch.map(j=>j.text),batch[0].draft);
    debug('请求',{id,...targetInfo(url,cfg),items:batch.length,direction:batch[0].draft?'ja':'zh',
      thinking:body.enable_thinking===false?'enable_thinking=false':body.thinking?.type||body.reasoning_effort||'default'});
    const headers={'Content-Type':'application/json'};
    if (cfg.key) headers.Authorization='Bearer '+cfg.key;
    const send=()=>fetch(url,{method:'POST',redirect:'error',credentials:'omit',headers,
      signal:controller.signal,body:JSON.stringify(body)});
    const capability=JSON.stringify([url.href,cfg.model]);
    if (noUsageOption.has(capability)) delete body.stream_options;
    let res=await send();
    if (!res.ok) {
      const detail=await res.json().catch(()=>null);
      if ([400,422].includes(res.status) && body.stream_options &&
          /stream_options|include_usage/i.test(JSON.stringify(detail))) {
        delete body.stream_options;
        noUsageOption.add(capability);
        debug('接口不支持流式用量参数，移除后重试',{id});
        res=await send();
      } else problem=httpProblem(res.status,detail);
    }
    status=res.status;
    if (!res.ok) {
      problem ||= httpProblem(status,await res.json().catch(()=>null));
      throw Error(problem);
    }
    accepted=true;
    await decode(res.body,(i,value)=>{
      const job=batch[i];
      if (!job || pending.get(job.id)!==job || cfg!==config) return;
      if (++delivered===1) debug('首条译文',{id,ms:Date.now()-start});
      if (!job.draft) transaction('cache','readwrite',s=>{s.put(value,job.id);}).catch(()=>report('缓存空间不足或写入失败'));
      finish(job,value);
    },counts=>{usage=counts;});
    if (batch.some(job=>pending.get(job.id)===job)) report(failure);
    else if (cfg===config) report();
  } catch(e) {
    if (cfg===config) {
      failure=problem || (e.name==='AbortError'?'请求超时':status?'流式响应格式异常或连接中断':'连接失败，请检查接口地址、网络和域名授权');
      report(failure);
      blocked=Date.now()+30000;
    }
  } finally {
    if (accepted) {
      if (cfg===config) debug('Token 用量',{id,...(usage||{usage:'服务未返回'})});
      recordUsage(usage);
    }
    if (cfg===config) debug('批次结束',{id,status,delivered,total:batch.length,ms:Date.now()-start,
      ...(delivered<batch.length?{error:failure}:{})});
    clearTimeout(timeout);
    for (const job of batch) finish(job,null,failure);
    active.delete(controller);
    schedule();
  }
}
