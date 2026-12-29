importScripts('core.js');
chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
chrome.action.onClicked.addListener(()=>chrome.runtime.openOptionsPage());

let config;
const ready=chrome.storage.local.get(defaults).then(value=>{config=value;});
const pending=new Map(), ports=new Set(), active=new Set();
let timer, blocked=0;

function report(error='') {
  chrome.storage.session.set({error});
}
chrome.storage.onChanged.addListener(async (_,area)=>{
  if (area!=='local') return;
  config=await chrome.storage.local.get(defaults);
  blocked=0;
  report();
  for (const controller of active) controller.abort();
  for (const job of pending.values()) finish(job);
  for (const port of ports) configure(port);
});
function configure(port) {
  const {ai,debug,seconds,count,page,comments,bullet,compose}=config;
  port.postMessage({settings:{ai,debug,seconds,count,page,comments,bullet,compose}});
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
  if (!jobs.length) return;
  if (!draft) {
    try {
      await transaction('cache','readonly',store=>{
        for (const job of jobs) {
          const req=store.get(job.id);
          req.onsuccess=()=>{ if (req.result) finish(job,req.result); };
        }
      });
    } catch { report('缓存读取失败'); }
  }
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
  let failure='模型未返回有效译文';
  try {
    const url=apiURL(cfg.endpoint);
    const headers={'Content-Type':'application/json'};
    if (cfg.key) headers.Authorization='Bearer '+cfg.key;
    const res=await fetch(url,{method:'POST',redirect:'error',credentials:'omit',headers,
      signal:controller.signal,body:JSON.stringify(payload(cfg,batch.map(j=>j.text),batch[0].draft))});
    if (!res.ok) throw Error('HTTP '+res.status);
    await decode(res.body,(i,value)=>{
      const job=batch[i];
      if (!job || pending.get(job.id)!==job || cfg!==config) return;
      if (!job.draft) transaction('cache','readwrite',s=>{s.put(value,job.id);}).catch(()=>report('缓存空间不足或写入失败'));
      finish(job,value);
    });
    if (batch.some(job=>pending.get(job.id)===job)) report(failure);
  } catch(e) {
    if (cfg===config) {
      failure=e.name==='AbortError'?'请求超时':e.message;
      report(failure);
      blocked=Date.now()+30000;
    }
  } finally {
    clearTimeout(timeout);
    for (const job of batch) finish(job,null,failure);
    active.delete(controller);
    schedule();
  }
}
