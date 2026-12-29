const byId=id=>document.getElementById(id);
async function showTokens() {
  const {tokenStats:s}=await chrome.storage.local.get('tokenStats');
  const tbody=byId('tokens');
  const fmt=n=>n==null?'—':n.toLocaleString('zh-CN');
  const all=s?.all;
  const entries=[['今日',s?.date===dayKey()?s.today:null],['累计',all],['上一批',s?.last]];
  tbody.replaceChildren(...entries.map(([name,row])=>{
    const tr=document.createElement('tr');
    const th=document.createElement('th');
    th.textContent=name;
    tr.append(th);
    for (const field of ['input','output','total']) {
      const td=document.createElement('td');
      td.textContent=fmt(row?row[field]:name==='上一批'?null:0);
      tr.append(td);
    }
    return tr;
  }));
  byId('tokenDetails').textContent='累计 '+(all?.requests||0)+' 批 · 未报告 '+(all?.missing||0)+' 批 · 明细不全 '+(all?.partial||0)+' 批'+
    (all?.cached?' · 其中缓存输入 '+fmt(all.cached):'')+(all?.reasoning?' · 其中推理 '+fmt(all.reasoning):'');
}
byId('resetTokens').onclick=async()=>{
  if (confirm('清空今日和累计 Token 统计？译文缓存会保留。')) await chrome.storage.local.remove('tokenStats');
};
async function stats() {
  showTokens();
  const count=async name=>(await transaction(name,'readonly',s=>s.count())).result;
  byId('stats').textContent='译文 '+await count('cache')+' 条　·　待补词条 '+await count('missing')+' 条';
  const {error}=await chrome.storage.session.get('error');
  byId('error').textContent=error?'最近一次错误　'+error:'';
}
chrome.storage.local.get(defaults).then(data=>{
  for (const [id,value] of Object.entries(data)) {
    byId(id)[typeof value==='boolean'?'checked':'value']=value;
  }
  preview();
  stats();
  showLogs();
});
function preview() {
  try {byId('preview').textContent='实际请求地址　'+apiURL(byId('endpoint').value.trim()).href;}
  catch {byId('preview').textContent='请填写有效的接口地址';}
}
byId('endpoint').oninput=()=>{byId('key').value='';preview();};
byId('prefs').onsubmit=async e=>{
  e.preventDefault();
  const cfg={};
  for (const [id,value] of Object.entries(defaults)) {
    const el=byId(id);
    cfg[id]=typeof value==='boolean'?el.checked:typeof value==='number'?el.valueAsNumber:el.value.trim();
  }
  try {
    const url=apiURL(cfg.endpoint);
    if (!cfg.model) throw Error('请输入模型名称');
    if (cfg.ai && !await chrome.permissions.request({origins:[url.protocol+'//'+url.hostname+'/*']}))
      throw Error('未授权接口域名，设置未保存');
    await chrome.storage.local.set(cfg);
    byId('status').textContent='已保存。刷新已打开的页面可重新翻译。';
    stats();
  } catch(err) {byId('status').textContent=err.message;}
};
byId('download').onclick=async()=>{
  const keys=(await transaction('missing','readonly',s=>s.getAllKeys())).result;
  const data=JSON.stringify(Object.fromEntries(keys.map(t=>[t,localize(t)??''])),null,2);
  download(data,'niconico-missing.json','application/json');
};
function download(data,name,type) {
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([data],{type}));
  a.download=name; a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};
for (const name of ['cache','missing']) {
  byId(name==='cache'?'clearCache':'clearMissing').onclick=async()=>{
    if (!confirm(name==='cache'?'确定清空所有本地译文？':'确定清空待补词条？')) return;
    await transaction(name,'readwrite',s=>s.clear());
    stats();
  };
}
const labels={input:'输入',output:'输出',cached:'缓存输入',reasoning:'推理用量',usage:'用量',kind:'来源',items:'条数',merged:'合并',cacheHits:'缓存命中',online:'在线',cooldown:'冷却秒数',
  id:'批次',model:'模型',path:'路径',autoCompleted:'自动补全',direction:'目标语言',thinking:'推理',
  ms:'耗时(ms)',status:'HTTP',delivered:'已返回',total:'总数',error:'错误'};
async function showLogs() {
  const {logs=[]}=await chrome.storage.session.get('logs');
  byId('logs').textContent=logs.slice().reverse().map(({time,event,...fields})=>{
    const values=Object.entries(fields).map(([k,v])=>(labels[k]||k)+'='+v).join('  ');
    return new Date(time).toLocaleTimeString()+'  '+event+'  '+values;
  }).join('\n')||'暂无运行日志';
  byId('exportLogs').disabled=!logs.length;
}
byId('exportLogs').onclick=async()=>{
  const {logs=[]}=await chrome.storage.session.get('logs');
  download(logs.map(row=>JSON.stringify(row)).join('\n')+'\n','niconico-debug.jsonl','application/x-ndjson');
};
byId('clearLogs').onclick=()=>chrome.storage.session.remove('logs');
chrome.storage.onChanged.addListener((changes,area)=>{
  if (area==='session' && changes.logs) showLogs();
  if (area==='local' || changes.error) stats();
});
setInterval(stats,5000);
