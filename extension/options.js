const byId=id=>document.getElementById(id);
async function stats() {
  const count=async name=>(await transaction(name,'readonly',s=>s.count())).result;
  byId('stats').textContent='译文 '+await count('cache')+' 条　·　待补词条 '+await count('missing')+' 条';
  const {error}=await chrome.storage.session.get('error');
  byId('error').textContent=error?'最近一次错误　'+error:'';
}
chrome.storage.local.get(defaults).then(data=>{
  for (const [id,value] of Object.entries(data)) {
    byId(id)[typeof value==='boolean'?'checked':'value']=value;
  }
  stats();
});
byId('endpoint').oninput=()=>{byId('key').value='';};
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
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([data],{type:'application/json'}));
  a.download='niconico-missing.json'; a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};
for (const name of ['cache','missing']) {
  byId(name==='cache'?'clearCache':'clearMissing').onclick=async()=>{
    if (!confirm(name==='cache'?'确定清空所有本地译文？':'确定清空待补词条？')) return;
    await transaction(name,'readwrite',s=>s.clear());
    stats();
  };
}
chrome.storage.onChanged.addListener(stats);
setInterval(stats,5000);
