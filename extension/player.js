(() => {
  // 只提取评论接口已有响应中的正文和相对时间。页面主环境不接触扩展存储。
  let route=location.pathname;
  const translated=new Map();
  function isThread(url) {
    try {
      const u=new URL(url,location.href);
      return /^nv-?comment\.nicovideo\.jp$/.test(u.hostname) && /\/threads\/?$/.test(u.pathname);
    } catch { return false; }
  }
  function collect(data,path) {
    if (location.pathname!==path || !path.startsWith('/watch/')) return;
    if (route!==path) { route=path; requested.clear(); translated.clear(); }
    const rows=[];
    for (const thread of data?.data?.threads || []) {
      for (const {body,vposMs,commands} of thread.comments || []) {
        if (typeof body!=='string' || !Number.isFinite(vposMs) || body.length>8192) continue;
        rows.push([vposMs/1000,body.trim(),Array.isArray(commands)?commands.filter(c=>typeof c==='string'):[]]);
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
  // A moving comment may be drawn once on a detached canvas and then copied
  // hundreds of times. Keep just the current frame, without reading pixels.
  const layer='[data-name="comment"]:not([role=tabpanel]),#comment-layer-container,[data-layer-name="commentLayer"]';
  const frames=new WeakMap(), targets=new Set(), requested=new Map();
  const properties=['font','textBaseline','textAlign','direction','fontKerning','letterSpacing',
    'fillStyle','strokeStyle','lineWidth','lineJoin','miterLimit','globalAlpha','globalCompositeOperation',
    'shadowBlur','shadowColor','shadowOffsetX','shadowOffsetY','imageSmoothingEnabled'];
  const native=new Map();
  let enabled=false, configured=false, scheduled=false, revision=0;
  function isPlayer(canvas) {
    return !!canvas.closest?.(layer);
  }
  setInterval(()=>{
    for (const [key,until] of requested) if (until<Date.now()) requested.delete(key);
    for (const canvas of targets) if (!canvas.isConnected) targets.delete(canvas);
  },30000);
  function ask(key) {
    if (!enabled || !key || key.length>8192 || translated.has(key)) return;
    const now=Date.now();
    if ((requested.get(key)||0)>now) return;
    requested.set(key,now+61000);
    document.dispatchEvent(new CustomEvent('nico-drawn',{detail:key}));
  }
  function frame(canvas) {
    let f=frames.get(canvas);
    if (!f || f.width!==canvas.width || f.height!==canvas.height || f.route!==location.pathname) {
      f={width:canvas.width,height:canvas.height,route:location.pathname,ops:[],keys:new Set()};
      frames.set(canvas,f);
    }
    return f;
  }
  let lastSignal=-Infinity;
  function capture(ctx,method,args,source) {
    const canvas=ctx.canvas, f=frame(canvas);
    if (f.ops.length>=512) { f.overflow=true; return; }
    const state={};
    for (const name of properties) if (name in ctx) state[name]=ctx[name];
    f.ops.push({method,args,state,matrix:ctx.getTransform(),source});
    f.image=null;
    if (source) {
      for (const key of source.keys) f.keys.add(key);
    } else f.keys.add(args[0].trim());
    if (isPlayer(canvas)) {
      targets.add(canvas);
      if (enabled && performance.now()-lastSignal>400) {
        lastSignal=performance.now();
        document.dispatchEvent(new CustomEvent('nico-native-frame'));
      }
      for (const key of source?.keys||[args[0].trim()]) ask(key);
    }
  }
  function replace(text) {
    const key=text.trim(), value=translated.get(key);
    return value && enabled ? text.replace(key,()=>value) : text;
  }
  function sprite(f,original,depth=0) {
    if (!enabled || !f || f.overflow || !f.ops.length || depth>3 || f.route!==location.pathname) return original;
    if (f.version===revision && f.image) return f.image;
    if (![...f.keys].some(key=>translated.has(key))) return original;
    const image=document.createElement('canvas');
    image.width=f.width; image.height=f.height;
    replay(image.getContext('2d'),f,depth+1);
    f.image=image;
    f.version=revision;
    return image;
  }
  function replay(ctx,f,depth=0) {
    const api=native.get(CanvasRenderingContext2D.prototype);
    ctx.save();
    try {
      ctx.resetTransform();
      api.clearRect.call(ctx,0,0,f.width,f.height);
      for (const op of f.ops) {
        Object.assign(ctx,op.state);
        ctx.setTransform(op.matrix);
        const args=op.args.slice();
        if (op.source) args[0]=sprite(op.source,args[0],depth);
        else {
          args[0]=replace(args[0]);
          if (depth && args.length===3 && args[0]!==op.args[0]) {
            const width=api.measureText.call(ctx,op.args[0]).width;
            if (width>0) args.push(width);
          }
        }
        api[op.method].apply(ctx,args);
      }
    } finally {ctx.restore();}
  }
  function redraw() {
    if (scheduled) return;
    scheduled=true;
    requestAnimationFrame(()=>{
      scheduled=false;
      for (const canvas of targets) {
        if (!canvas.isConnected || !isPlayer(canvas)) {targets.delete(canvas);continue;}
        const f=frame(canvas);
        if (!f.ops.length || f.overflow || f.partial) continue;
        try { replay(canvas.getContext('2d'),f); } catch { frames.delete(canvas); }
      }
    });
  }
  document.addEventListener('nico-render',e=>{
    const pair=e.detail;
    if (pair===null) {
      translated.clear();requested.clear();
    } else {
      if (!Array.isArray(pair) || typeof pair[0]!=='string' || typeof pair[1]!=='string' ||
          translated.get(pair[0])===pair[1]) return;
      translated.set(pair[0],pair[1]);
    }
    revision++; redraw();
  });
  document.addEventListener('nico-enable',e=>{
    configured=true;
    enabled=e.detail===true;
    if (enabled) for (const canvas of targets) for (const key of frame(canvas).keys) ask(key);
  });

  function install(proto) {
    const api={};
    for (const method of ['clearRect','fillText','strokeText','measureText','drawImage']) api[method]=proto[method];
    native.set(proto,api);
    proto.clearRect=function(...args) {
      const f=frames.get(this.canvas);
      if (f) {
        const [x,y,w,h]=args,m=this.getTransform();
        if (x<=0 && y<=0 && (x+w)*m.a>=f.width && (y+h)*m.d>=f.height) frames.delete(this.canvas);
        else f.partial=true;
      }
      return api.clearRect.apply(this,args);
    };
    for (const method of ['fillText','strokeText','measureText']) {
      proto[method]=function(...args) {
        if ((enabled || !configured) && location.pathname.startsWith('/watch/') && typeof args[0]==='string') {
          const direct=isPlayer(this.canvas);
          const key=args[0].trim();
          if (method!=='measureText' && (direct || !this.canvas.isConnected) && key.length<=8192)
            capture(this,method,args.slice());
          if (direct && enabled) {
            if (method==='measureText') ask(key);
            args[0]=replace(args[0]);
          }
        }
        return api[method].apply(this,args);
      };
    }
    proto.drawImage=function(...args) {
      const src=frames.get(args[0]);
      if (src && args[0]!==this.canvas && src.route===location.pathname &&
          src.width===args[0].width && src.height===args[0].height) {
        const direct=isPlayer(this.canvas);
        if (direct || !this.canvas.isConnected) capture(this,'drawImage',args.slice(),src);
        if (direct && enabled) {
          try { args[0]=sprite(src,args[0]); } catch { /* source may have been closed */ }
        }
      }
      return api.drawImage.apply(this,args);
    };
  }
  install(CanvasRenderingContext2D.prototype);
  if (typeof OffscreenCanvasRenderingContext2D!=='undefined') install(OffscreenCanvasRenderingContext2D.prototype);
  if (typeof OffscreenCanvas!=='undefined') {
    const transfer=OffscreenCanvas.prototype.transferToImageBitmap;
    OffscreenCanvas.prototype.transferToImageBitmap=function(...args) {
      const bitmap=transfer.apply(this,args);
      const f=frames.get(this);
      if (f) { frames.set(bitmap,f); frames.delete(this); }
      return bitmap;
    };
  }
  if (window.createImageBitmap) {
    const create=window.createImageBitmap;
    window.createImageBitmap=async function(source,...args) {
      const f=frames.get(source);
      const bitmap=await create.call(window,source,...args);
      if (f && f.width===bitmap.width && f.height===bitmap.height) frames.set(bitmap,f);
      return bitmap;
    };
  }
})();
