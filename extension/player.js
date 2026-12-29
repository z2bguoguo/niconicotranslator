(() => {
  // 只提取评论接口已有响应中的正文和相对时间。页面主环境不接触扩展存储。
  let route=location.pathname;
  const known=new Set(), translated=new Map();
  function isThread(url) {
    try {
      const u=new URL(url,location.href);
      return /^nv-?comment\.nicovideo\.jp$/.test(u.hostname) && /\/threads\/?$/.test(u.pathname);
    } catch { return false; }
  }
  function collect(data,path) {
    if (location.pathname!==path || !path.startsWith('/watch/')) return;
    if (route!==path) { route=path; known.clear(); translated.clear(); }
    const rows=[];
    for (const thread of data?.data?.threads || []) {
      for (const {body,vposMs} of thread.comments || []) {
        if (typeof body!=='string' || !Number.isFinite(vposMs) || body.length>8192) continue;
        known.add(body.trim());
        rows.push([vposMs/1000,body.trim()]);
      }
    }
    if (rows.length) document.dispatchEvent(new CustomEvent('nico-timeline',{detail:rows}));
  }
  const fetchOriginal=window.fetch;
  window.fetch=async function(...args) {
    const path=location.pathname;
    const response=await fetchOriginal.apply(this,args);
    if (isThread(response.url)) {
      try { response.clone().json().then(data=>collect(data,path)).catch(()=>{}); } catch {}
    }
    return response;
  };
  const send=XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send=function(...args) {
    const path=location.pathname;
    this.addEventListener('load',()=>{
      if (!isThread(this.responseURL)) return;
      try { collect(this.responseType==='json'?this.response:JSON.parse(this.responseText),path); } catch {}
    },{once:true});
    return send.apply(this,args);
  };
  document.addEventListener('nico-render',e=>{
    const pair=e.detail;
    if (pair===null) translated.clear();
    else if (Array.isArray(pair) && (known.has(pair[0]) || location.hostname==="live.nicovideo.jp") && typeof pair[1]==='string') translated.set(...pair.slice(0,2));
  });
  let enabled=false;
  document.addEventListener('nico-enable',e=>{enabled=e.detail===true;});
  for (const name of ['fillText','strokeText','measureText']) {
    const original=CanvasRenderingContext2D.prototype[name];
    CanvasRenderingContext2D.prototype[name]=function(...args) {
      if (enabled && typeof args[0]==='string') {
        const key=args[0].trim();
        if (route!==location.pathname) {route=location.pathname; known.clear(); translated.clear();}
        if (!known.has(key) && key.length<=8192 && this.canvas.closest('[data-name="comment"],#comment-layer-container')) {
          known.add(key);
          document.dispatchEvent(new CustomEvent('nico-drawn',{detail:key}));
        }
        if (translated.has(key)) args[0]=args[0].replace(key,()=>translated.get(key));
      }
      return original.apply(this,args);
    };
  }
})();
