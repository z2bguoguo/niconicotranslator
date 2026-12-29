// Fallback for players compositing opaque WebGL/worker textures. Mount in the
// original comment layer so fullscreen, opacity and the visibility toggle apply.
function syncedComments() {
  const active=new Map();
  let root,canvas,original,raf=0,video,rows=[],translated,from=0;
  function stop() {
    cancelAnimationFrame(raf);
    raf=0;
    root?.remove();
    if (canvas?.style.getPropertyValue('visibility')==='hidden') {
      if (original.value) canvas.style.setProperty('visibility',original.value,original.priority);
      else canvas.style.removeProperty('visibility');
    }
    root=canvas=null;
    active.clear();
  }
  function add(row,progress) {
    const [,text,commands=[]]=row;
    const fixed=commands.includes('ue') || commands.includes('shita');
    const span=document.createElement('span');
    span.textContent=translated.get(text)||text;
    const color=commands.find(c=>/^(?:red|pink|orange|yellow|green|cyan|blue|purple|black|white|#[a-f0-9]{6})$/i.test(c));
    const size=commands.includes('small')?0.7:commands.includes('big')?1.35:1;
    const lanes=Math.max(1,Math.floor(root.clientHeight/Math.max(22,root.clientWidth/25)));
    const bottom=commands.includes('shita');
    let lane=0;
    for (;lane<lanes;lane++) {
      if (![...active.values()].some(a=>a.lane===lane && a.bottom===bottom &&
        (fixed || a.fixed || a.progress<0.32))) break;
    }
    if (lane>=lanes) return;
    span.style.cssText='position:absolute;left:0;white-space:pre;line-height:1.1;font-family:sans-serif;font-weight:800;text-shadow:0 0 3px #000,1px 1px 2px #000,-1px -1px 2px #000';
    span.style.color=color||'white';
    span.style.fontSize=Math.max(14,root.clientWidth/31)*size+'px';
    span.style[bottom?'bottom':'top']=lane*100/lanes+'%';
    root.append(span);
    active.set(row,{span,lane,bottom,fixed,progress});
  }
  function paint() {
    raf=0;
    if (!root?.isConnected || !video.isConnected || !canvas.isConnected) return stop();
    const now=video.currentTime;
    for (const [row,item] of active) {
      if (now<row[0] || now>=row[0]+(item.fixed?3:4)) {
        item.span.remove();active.delete(row);
      }
    }
    for (let i=from;i<rows.length && rows[i][0]<=now;i++) {
      const row=rows[i],age=now-row[0];
      if (age>=4 || active.has(row) || row[2]?.includes('invisible') || /^[/＠@]/.test(row[1])) continue;
      if (age>=3 && (row[2]?.includes('ue') || row[2]?.includes('shita'))) continue;
      add(row,age/4);
    }
    if (!active.size) return stop();
    for (const [row,item] of active) {
      const value=translated.get(row[1]);
      if (value && item.span.textContent!==value) item.span.textContent=value;
      item.progress=(now-row[0])/4;
      const x=item.fixed ? 0.5 : 1-item.progress;
      item.span.style.left=(100*x)+'%';
      item.span.style.transform='translateX('+(-100*(1-x))+'%)';
    }
    if (!video.paused && !video.ended) raf=requestAnimationFrame(paint);
  }
  function sync(player,list,index,map) {
    const now=player.currentTime;
    const target=document.querySelector('[data-name="comment"]:not([role=tabpanel]) canvas,#comment-layer-container canvas');
    if (!target || !target.clientWidth || !target.clientHeight) return stop();
    if (target!==canvas) stop();
    if (!root) {
      let found=false;
      for (let i=index;i<list.length && list[i][0]<=now;i++)
        if (map.has(list[i][1]) && list[i][1]!==map.get(list[i][1])) {found=true;break;}
      if (!found || getComputedStyle(target).visibility==='hidden') return;
      canvas=target;
      original={value:canvas.style.getPropertyValue('visibility'),priority:canvas.style.getPropertyPriority('visibility')};
      root=document.createElement('div');
      root.dataset.nicoUi='synced';
      root.style.cssText='position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:1';
      canvas.parentElement.append(root);
      canvas.style.setProperty('visibility','hidden','important');
    }
    video=player; rows=list; from=index; translated=map;
    if (!raf) paint();
  }
  return {sync,stop};
}
