(() => {
  const unsafePage=()=> /(^|\.)(account|secure|payment|pay|wallet|point|checkout|login|auth|billing|purchase|passport|premium)\./i.test(location.hostname)
    || /\/(login|register|settings?|account|password|payment|billing|purchase|checkout|credit|charge|wallet|order|auth|messages?|inbox|dm)([/.?#_-]|$)/i.test(location.pathname);
  if (unsafePage()) return;
  const editable='input,textarea,select,option,[contenteditable]:not([contenteditable="false"]),[role=textbox]';
  const excluded=editable+',script,style,template,noscript,code,pre,kbd,canvas,svg,iframe,[translate=no],.notranslate,[data-nico-ui],[data-private],[class*="payment" i],[class*="credit-card" i],[id*="checkout" i]';
  const commentSelector='.comment-text,.CommentPanelDataGrid-comment,.CommentItem-body,[data-comment-type] [role=gridcell],[data-name="comment-body"],[class*="comment-body" i],[class*="commentText" i],[class*="comment-content" i]';
  const bulletSelector='.NC-VideoThumbnailComment-inner,#comment-layer-container,[data-layer-name=commentLayer],[data-name=comment]:not([role=tabpanel])';
  const eligible=t=>/[ぁ-ヿ㐀-鿿々]/u.test(t) && !/^(?:https?:\/\/\S+|[\d.,]+万)$/.test(t)
    && !/(?:\d[ -]?){13,}|\S+@\S+\.\S+/.test(t);
  const safe=el=>el && el.isConnected && !unsafePage() && !el.closest(excluded)
    && !el.closest('form:has(input[type=password],input[autocomplete^="cc-"])');
  const live=location.hostname==='live.nicovideo.jp';
  let port, cfg, path=location.pathname, timeline=[], lastTick=null, flushTimer, commentTimer;
  const bodies=new Set(), cache=new Map(), waiting=new Map(), drafts=new Map();
  const changed=new WeakMap(), rows=new Set(), pageNodes=new Map(), visible=new Set();
  const buttons=new WeakMap(), staged=new Map(), missing=new Set();
  const emit=(name,detail)=>document.dispatchEvent(new CustomEvent(name,{detail}));
  const observer=new IntersectionObserver(entries=>{
    for (const entry of entries) {
      const el=entry.target;
      if (entry.isIntersecting) {
        visible.add(el);
        for (const fn of pageNodes.get(el)||[]) fn();
      } else visible.delete(el);
    }
    updateComments();
  },{rootMargin:'0px'});
  function watch(el,fn) {
    if (!pageNodes.has(el)) {pageNodes.set(el,new Set()); observer.observe(el);}
    if (fn) {
      pageNodes.get(el).add(fn);
      if (visible.has(el)) fn();
    }
  }
  function connect() {
    port=chrome.runtime.connect({name:'nico'});
    port.onMessage.addListener(({settings,text,value,error,draft})=>{
      if (settings) {
        const first=!cfg;
        cfg=settings;
        emit('nico-enable',cfg.bullet);
        if (!cfg.bullet) emit('nico-render',null);
        if (first) {
          if (document.documentElement) roots.add(document.documentElement);
          idle ??= requestIdleCallback(drain,{timeout:200});
          tick();
        }
        else {cache.clear(); reset(); scan(document.documentElement);}
        return;
      }
      if (draft) { drafts.get(text)?.(value,error); drafts.delete(text); return; }
      const callbacks=waiting.get(text);
      waiting.delete(text);
      if (value) cache.set(text,value);
      else cache.set(text,{retry:Date.now()+60000});
      if (value) for (const fn of callbacks||[]) fn(value);
      if (value && bodies.has(text) && !rendered.has(text)) draw(text,value);
    });
    port.onDisconnect.addListener(()=>{
      for (const fn of drafts.values()) fn(null,'连接中断');
      drafts.clear(); waiting.clear(); staged.clear();
      if (chrome.runtime.id) setTimeout(connect,500);
    });
  }
  function flush() {
    flushTimer=null;
    for (const kind of ['bullet','comments','page','missing']) {
      const items=kind==='missing'?[...missing]:[...staged].filter(([,v])=>v===kind).map(([k])=>k);
      for (let i=0;i<items.length;i+=256) port.postMessage({kind,items:items.slice(i,i+256)});
    }
    staged.clear(); missing.clear();
  }
  function request(text,kind,fn) {
    if (!cfg[kind] || !eligible(text) || text.length>8192 || unsafePage()) return;
    const hit=cache.get(text);
    if (typeof hit==='string') {fn(hit);return;}
    if (hit?.retry>Date.now()) return;
    if (!waiting.has(text)) {
      waiting.set(text,new Set());
      staged.set(text,kind);
      flushTimer ??= setTimeout(flush,65);
    }
    waiting.get(text).add(fn);
  }
  const synced=syncedComments();
  let nativeAt=-Infinity, syncTimer;
  document.addEventListener('nico-native-frame',()=>{
    nativeAt=performance.now();
    synced.stop();
  });
  function draw(text,value) {
    if (!cfg.bullet || unsafePage()) return;
    rendered.set(text,value);
    emit('nico-render',[text,value]);
    if (timeline.length && cfg.fallback) syncTimer ??= setTimeout(()=>{
      syncTimer=null;lastTick=null;tick();
    },50);
  }
  function translateNode(node,attr='') {
    const el=attr?node:node.parentElement;
    if (!safe(el)) return;
    const read=()=>attr?el.getAttribute(attr):node.data;
    const raw=read(), text=raw?.trim();
    if (!text || changed.get(node)?.[attr]===raw || !eligible(text)) return;
    function apply(value) {
      if (!safe(el) || read()!==raw || (!attr && node.parentElement!==el)) return;
      const out=raw.replace(text,()=>value);
      const record=changed.get(node)||{};
      record[attr]=out;
      changed.set(node,record);
      if (attr) el.setAttribute(attr,out);
      else node.data=out;
    }
    if (el.tagName==='TITLE') {
      if (cfg.page) {
        const title=localize(text);
        if (title!==undefined) apply(title);
        else request(text,'page',apply);
      }
      return;
    }
    if (!attr && el.closest(bulletSelector)) {
      request(text,'bullet',apply); return;
    }
    if (!attr && (el.closest(commentSelector) || (bodies.has(text) && !el.closest('header,button,nav,h1,h2')) ||
        el.closest('section[data-nico-list] > :not(header)'))) {
      if (!cfg.comments && !(live && cfg.bullet)) return;
      rows.add(node);
      watch(el);
      updateComments();
      return;
    }
    if (el.matches('h1,h2') && text==='コメントリスト') el.closest('section')?.setAttribute('data-nico-list','');
    if (!cfg.page) return;
    const local=localize(text);
    if (local!==undefined) {apply(local);return;}
    const parts=text.match(/[\s\S]{1,1800}(?![\uDC00-\uDFFF])/g)||[];
    if (cfg.debug) {
      parts.forEach(t=>missing.add(t));
      flushTimer ??= setTimeout(flush,65);
    }
    watch(el,()=>{
      if (read()!==raw) return;
      const values=parts.slice();
      const done=new Set();
      parts.forEach((part,i)=>{
        const finish=v=>{
          values[i]=v;
          done.add(i);
          if (done.size===parts.length) apply(values.join(''));
        };
        if (eligible(part)) request(part,'page',finish);
        else finish(part);
      });
    });
  }
  function updateComments() {
    commentTimer ??= setTimeout(()=>{
      commentTimer=null;
      const list=[...rows].filter(n=>n.isConnected).sort((a,b)=>a.compareDocumentPosition(b)&4?-1:1);
      let left=0;
      for (const node of list) {
        const seen=visible.has(node.parentElement);
        if (seen) left=cfg.count;
        else if (left>0) left--;
        else continue;
        const el=node.parentElement;
        if (!safe(el)) continue;
        const raw=node.data, text=raw.trim();
        if (changed.get(node)?.['']===raw) continue;
        request(text,cfg.comments?'comments':'bullet',value=>{
          if (live || bodies.has(text)) draw(text,value);
          if (cfg.comments && node.data===raw && safe(el) && node.parentElement===el) {
            const out=raw.replace(text,()=>value);
            changed.set(node,{'':out}); node.data=out;
          }
        });
      }
    },80);
  }
  const composer=el=>el.matches('textarea,input[type=text],input:not([type]),[contenteditable=true]') &&
    (el.matches('[name=comment],.comment-text-box,[placeholder*="コメント"],[aria-label*="コメント"],[placeholder*="返信"],[data-name=comment-input]') ||
     !!el.closest('.CommentPostForm,[class*="comment-post-form"],[class*="commentInput" i]')) &&
    !el.matches('[autocomplete^="cc-"],[autocomplete*=password],[autocomplete=one-time-code]') &&
    !el.closest('form:has(input[type=password],input[autocomplete^="cc-"]),[data-private],[class*="payment" i],[class*="credit-card" i]') && !unsafePage();
  function addButton(el) {
    if (!cfg.compose || buttons.get(el)?.isConnected || !composer(el)) return;
    const b=document.createElement('button');
    b.type='button'; b.dataset.nicoUi=''; b.textContent='译为日语';
    b.style.cssText='flex:none;background:#10649c;color:white;font:bold 12px sans-serif;border:none;border-radius:6px;padding:6px;cursor:pointer;white-space:nowrap;z-index:5';
    buttons.set(el,b);
    b.onclick=e=>{
      e.preventDefault();e.stopPropagation();
      if (!e.isTrusted || !cfg.compose || !composer(el) || el.disabled || el.readOnly) return;
      const read=()=>el.isContentEditable?el.innerText:el.value;
      const text=read();
      if (!text.trim() || drafts.has(text)) return;
      function status(label) {
        b.textContent=label;
        setTimeout(()=>{b.textContent='译为日语';b.disabled=false;},2400);
      }
      b.disabled=true;
      if (text.length>8192) return status('草稿过长');
      b.textContent='翻译中…';
      drafts.set(text,(value,error)=>{
        if (!value) return status(error||'请检查设置');
        if (!cfg.compose || !el.isConnected || !composer(el) || el.disabled || el.readOnly || read()!==text) return status('草稿已更改');
        if (el.maxLength>=0 && value.length>el.maxLength) return status('译文超长');
        if (el.isContentEditable) el.textContent=value;
        else Object.getOwnPropertyDescriptor(el.tagName==='INPUT'?HTMLInputElement.prototype:HTMLTextAreaElement.prototype,'value').set.call(el,value);
        el.dispatchEvent(new Event('input',{bubbles:true}));
        status('已替换');
      });
      port.postMessage({kind:'draft',items:[text]});
    };
    el.after(b);
  }
  function scan(root) {
    if (!root?.isConnected || !cfg || unsafePage() || root.parentElement?.closest(excluded)) return;
    if (root.nodeType===3) return translateNode(root);
    if (root.nodeType!==1) return;
    function visit(el) {
      if (el.matches(editable)) {
        addButton(el);
        // 只查表翻译已知的搜索提示，不读取表单值，也不改动评论框识别标志。
        if (cfg.page && el.matches('input[type=search],input[data-scope=combobox],input[type=text]') &&
            ['動画を検索','キーワードで検索','キーワード','タグを検索'].includes(el.placeholder))
          el.placeholder=localize(el.placeholder);
        return false;
      }
      if (el.matches(excluded)) return false;
      for (const attr of ['title','aria-label','alt']) if (el.hasAttribute(attr)) translateNode(el,attr);
      return true;
    }
    if (!visit(root)) return;
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT,{
      acceptNode:n=>n.nodeType===3 || visit(n)?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_REJECT
    });
    while (walker.nextNode()) if (walker.currentNode.nodeType===3) translateNode(walker.currentNode);
  }
  function reset() {
    synced.stop();rendered.clear();lastTick=null;observer.disconnect(); visible.clear(); pageNodes.clear(); rows.clear();
    document.querySelectorAll('button[data-nico-ui]').forEach(b=>b.remove());
  }
  function route() {
    if (path===location.pathname) return;
    path=location.pathname; timeline=[]; bodies.clear(); reset(); emit('nico-render',null);
    if (cfg) scan(document.documentElement);
  }
  document.addEventListener('nico-timeline',e=>{
    route();
    if (!Array.isArray(e.detail) || unsafePage()) return;
    for (const row of e.detail) {
      if (Array.isArray(row) && Number.isFinite(row[0]) && typeof row[1]==='string') {
        timeline.push([row[0],row[1],Array.isArray(row[2])?row[2].filter(c=>typeof c==='string'):[]]); bodies.add(row[1]);
      }
    }
    timeline.sort((a,b)=>a[0]-b[0]);
    lastTick=null;
  });
  document.addEventListener('nico-drawn',e=>{
    const t=e.detail;
    if (cfg?.bullet && typeof t==='string') request(t,'bullet',v=>draw(t,v));
  });
  const rendered=new Map();
  function tick() {
    route();
    if (!cfg.bullet || !timeline.length || unsafePage() || document.hidden) return synced.stop();
    const video=document.querySelector('video[data-name=video-content]')||document.querySelector('video');
    if (!video) return synced.stop();
    const now=video.currentTime;
    if (lastTick!==null && Math.abs(now-lastTick)<0.2 && !video.paused) return;
    lastTick=now;
    let lo=0,hi=timeline.length;
    while (lo<hi) {
      const mid=(lo+hi)>>1;
      if (timeline[mid][0]<now-4) lo=mid+1;
      else hi=mid;
    }
    if (cfg.fallback && !live && performance.now()-nativeAt>1300) synced.sync(video,timeline,lo,rendered);
    for (;lo<timeline.length && timeline[lo][0]<=now+cfg.seconds;lo++) {
      const text=timeline[lo][1];
      if (!rendered.has(text) && !waiting.has(text)) request(text,'bullet',v=>draw(text,v));
    }
  }
  const roots=new Set();
  let idle;
  function drain(deadline) {
    idle=null;
    for (const root of roots) {
      roots.delete(root);
      scan(root);
      if (deadline.timeRemaining()<2) break;
    }
    if (roots.size) idle=requestIdleCallback(drain,{timeout:200});
  }
  new MutationObserver(records=>{
    if (!cfg) return;
    route();
    for (const r of records) {
      if (r.type==='childList') for (const n of r.addedNodes) roots.add(n);
      else roots.add(r.target);
    }
    if (roots.size) idle ??= requestIdleCallback(drain,{timeout:200});
  }).observe(document,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['title','aria-label','alt','placeholder']});
  document.addEventListener('seeked',e=>{
    if (cfg && e.target instanceof HTMLVideoElement) { lastTick=null; tick(); }
  },true);
  document.addEventListener('play',()=>{if(cfg){lastTick=null;tick();}},true);
  setInterval(()=>{if(cfg) tick();},300);
  setInterval(()=>{
    for (const el of pageNodes.keys()) if (!el.isConnected) {
      observer.unobserve(el);visible.delete(el);pageNodes.delete(el);
    }
    for (const n of rows) if (!n.isConnected) rows.delete(n);
    if (cache.size>12000) cache.clear();
  },10000);
  connect();
})();
