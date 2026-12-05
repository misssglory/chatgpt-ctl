/** Page-scoped keyboard navigation. No native browser preference changes. */
export function normalizedNavigation(raw = {}, snapshotHotkey = 'Alt+Shift+H') {
  const parse = (value) => {
    if (typeof value !== 'string') throw new Error('navigation hotkey must be a string');
    if (!value.trim() || value.toLowerCase().trim() === 'off') return null;
    const parts = value.toLowerCase().split('+').map(x => x.trim());
    const key = parts.pop();
    const mods = parts.map(x => ({control:'ctrl',cmd:'meta'}[x] || x));
    if (!/^(?:[a-z0-9]|arrow(?:up|down|left|right)|home|end|pageup|pagedown|f(?:[1-9]|1[0-2]))$/.test(key) || mods.some(x=>!['ctrl','alt','shift','meta'].includes(x)) || new Set(mods).size !== mods.length || !mods.length) throw new Error(`Invalid navigation hotkey: ${value}`);
    return {key,ctrl:mods.includes('ctrl'),alt:mods.includes('alt'),shift:mods.includes('shift'),meta:mods.includes('meta')};
  };
  const keys = raw.hotkeys ?? {};
  const actions = {previous:keys.previous ?? ['Ctrl+H','Ctrl+Shift+ArrowUp'],next:keys.next ?? ['Ctrl+Shift+ArrowDown']};
  const bindings = [], seen = new Set();
  const snapshot = parse(snapshotHotkey);
  if(snapshot) seen.add(JSON.stringify(snapshot));
  for(const [action,values] of Object.entries(actions)) for(const value of Array.isArray(values)?values:[values]) {
    const shortcut=parse(value); if(!shortcut) continue;
    const signature=JSON.stringify(shortcut); if(seen.has(signature)) throw new Error(`Conflicting navigation hotkey: ${value}`);
    seen.add(signature); bindings.push({...shortcut,action});
  }
  const config={enabled:raw.enabled??true,rail:raw.rail??true,in_editors:raw.in_editors??false,side:raw.side??'left',color:raw.color??'#923943',muted:raw.muted??'#666666',bindings};
  for(const k of ['enabled','rail','in_editors']) if(typeof config[k]!=='boolean') throw new Error(`appearance.navigation.${k} must be boolean`);
  if(!['left','right'].includes(config.side)) throw new Error('appearance.navigation.side must be left or right');
  for(const k of ['color','muted']) if(!/^#[a-f0-9]{6}$/i.test(config[k])) throw new Error(`Invalid navigation ${k}`);
  return config;
}

/** Serialized by Playwright; keep all helpers inside this function. */
export function installChatNavigation(config) {
  if(window.top!==window || window.__ctlNavigationInstalled || !config.enabled) return;
  window.__ctlNavigationInstalled=true;
  let tooltip=null, hovered=null;
  let chat='', known=[], mountedOrder=[], active='', panel=null, busy=false, revision=0, lastRender='', lastRoot=null, refreshing=false, historical=false;
  const route=()=>config.origin && location.origin!==config.origin?'':location.pathname.match(/\/c\/([a-f0-9-]{36})(?:\/|$)/i)?.[1]?.toLowerCase()||'';
  const visible=el=>el.getClientRects().length && !el.closest('[inert], [data-app-shell-active-page="false"]') && getComputedStyle(el).visibility!=='hidden';
  const uuid=value=>String(value||'').match(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/i)?.[0]?.toLowerCase()||'';
  const transcript=()=>Array.from(document.querySelectorAll('main [data-rail-chat-transcript="true"]')).find(visible);
  const thread=()=>transcript()?.closest('.thread-scroll-container, [data-mcp-app-scroll-host="true"]')||Array.from(document.querySelectorAll('main .thread-scroll-container, main [data-mcp-app-scroll-host="true"]')).find(visible)||null;
  const root=()=>transcript()||thread()||Array.from(document.querySelectorAll('main')).find(visible);
  const scroller=()=>thread()||document.scrollingElement;
  function mounted(){
    const scope=root(); if(!scope)return [];
    const map=new Map();
    for(const el of scope.querySelectorAll('[data-user-message-bubble], [data-message-author-role="user"], [data-accepted-prompt-id], [data-content-search-unit-key$=":user"], [data-chatgpt-search-unit-key$=":user"]')){
      if(!visible(el))continue;
      const owner=el.closest('[data-chatgpt-search-message-ids], [data-message-id]')||el.closest('[data-accepted-prompt-id], [data-content-search-unit-key], [data-chatgpt-search-unit-key]')||el;
      const id=uuid(owner.getAttribute('data-chatgpt-search-message-ids')||owner.getAttribute('data-message-id')||owner.getAttribute('data-accepted-prompt-id')||owner.getAttribute('data-content-search-unit-key')||owner.getAttribute('data-chatgpt-search-unit-key'));
      const bubble=el.matches('[data-user-message-bubble]')?el:el.querySelector('[data-user-message-bubble]')||el;
      if(id&&(!map.has(id)||bubble.matches('[data-user-message-bubble]')))map.set(id,bubble);
    }
    return [...map].map(([id,el])=>({id,el})).sort((a,b)=>a.el.getBoundingClientRect().top-b.el.getBoundingClientRect().top);
  }
  function merge(rows){
    // Preserve known order and insert newly mounted messages relative to their neighbors.
    const ids=[...new Set(known.map(x=>x.id))]; const local=rows.map(x=>x.id);
    for(let i=0;i<local.length;i++) if(!ids.includes(local[i])){
      const next=local.slice(i+1).find(id=>ids.includes(id));
      const prev=local.slice(0,i).reverse().find(id=>ids.includes(id));
      const at=next?ids.indexOf(next):prev?ids.indexOf(prev)+1:ids.length;
      ids.splice(at,0,local[i]);
    }
    // A rescan may have assigned equal/stale sequence values to a mounted window.
    // Use observed DOM order for those IDs without moving unobserved questions.
    const localSet=new Set(local);let nextLocal=0;
    return ids.map(id=>localSet.has(id)?local[nextLocal++]:id);
  }
  const line=()=>{const r=scroller()?.getBoundingClientRect();return Math.max(0,r?.top||0)+Math.min(96,(r?.height||innerHeight)*.2);};
  function current(rows){
    const y=line();
    const s=scroller();
    // At the terminal viewport a short final answer may not allow its question
    // to reach the reading anchor. Prefer the actual last visible question.
    if(s&&s.scrollTop>1&&s.scrollHeight-s.clientHeight-s.scrollTop<=2){
      const last=rows.find(x=>x.id===mountedOrder.at(-1));
      if(last&&last.el.getBoundingClientRect().top<s.getBoundingClientRect().bottom)return last.id;
    }
    const turns=[];
    for(const el of root()?.querySelectorAll('[data-turn-key], [data-virtualized-turn]')||[]) {
      if(!visible(el))continue;
      const turn=el.closest('[data-virtualized-turn]')||el;
      const key=uuid(el.getAttribute('data-turn-key')||turn.querySelector('[data-turn-key]')?.getAttribute('data-turn-key'));
      const id=rows.find(x=>turn.contains(x.el))?.id||(mountedOrder.includes(key)?key:'');
      const rect=turn.getBoundingClientRect();
      if(id&&rect.height>0)turns.push({id,rect});
    }
    const owner=turns.filter(x=>x.rect.top<=y+6&&x.rect.bottom>y+6).sort((a,b)=>b.rect.top-a.rect.top)[0];
    if(owner)return owner.id;
    const prior=rows.filter(x=>x.el.getBoundingClientRect().top<=y+6).at(-1);
    if(prior)return prior.id;
    const previous=turns.filter(x=>x.rect.top<=y+6).sort((a,b)=>b.rect.top-a.rect.top)[0];
    if(previous)return previous.id;
    const first=rows[0];
    if(first){const i=mountedOrder.indexOf(first.id);const s=scroller();if(s&&s.scrollTop<3)return first.id;return i>0?mountedOrder[i-1]:first.id;}
    return '';
  }
  function hidePreview(){if(hovered)delete hovered.dataset.hover;hovered=null; if(tooltip) tooltip.dataset.visible='false';}
  function showPreview(button,id,i){
    const text=known.find(x=>x.id===id)?.text?.trim() || mounted().find(x=>x.id===id)?.el.innerText?.trim() || 'Question text not indexed yet';
    if(!tooltip?.isConnected){tooltip=document.createElement('div');tooltip.id='ctl-question-preview';tooltip.dataset.chatgptCtlLocalUi='';tooltip.setAttribute('role','tooltip');document.body.append(tooltip);}
    if(hovered&&hovered!==button)delete hovered.dataset.hover;hovered=button;button.dataset.hover='true';
    tooltip.replaceChildren();const title=document.createElement('div');title.className='ctl-preview-title';title.textContent=`Question ${i+1} / ${mountedOrder.length}`;const body=document.createElement('div');body.className='ctl-preview-text';body.textContent=text.slice(0,1200);tooltip.append(title,body);
    tooltip.dataset.side=config.side;tooltip.dataset.visible='false';
    const r=button.getBoundingClientRect();const width=Math.min(420,Math.max(100,innerWidth-44));tooltip.style.width=`${width}px`;tooltip.style.left=`${Math.max(4,Math.min(innerWidth-width-4,config.side==='right'?r.left-width-10:r.right+10))}px`;
    tooltip.style.top=`${Math.max(4,Math.min(innerHeight-tooltip.offsetHeight-4,r.top+(r.height-tooltip.offsetHeight)/2))}px`;
    requestAnimationFrame(()=>{if(hovered===button && button.isConnected)tooltip.dataset.visible='true';});
  }
  function reset(){const next=route();if(next===chat)return;hidePreview();chat=next;revision++;historical=false;window.__ctlQuestionNavigationHistory=false;known=[];mountedOrder=[];active='';busy=false;lastRender='';panel?.remove();panel=null;}
  async function refresh(){
    reset();const id=chat;if(refreshing||!id || typeof window.__ctlNavigationMessages!=='function')return;refreshing=true;
    try{const rows=await window.__ctlNavigationMessages(id);if(chat===id&&route()===id&&Array.isArray(rows)){known=rows;render();}}catch{}finally{refreshing=false;}
  }
  function render(){
    reset();const scope=root();if(!chat||!scope){hidePreview();panel?.remove();panel=null;return;}
    const rows=mounted(); mountedOrder=merge(rows);if(!busy)active=current(rows);
    const s=scroller();if(!busy&&s&&s.scrollHeight-s.clientHeight-s.scrollTop<=250)historical=false;
    window.__ctlQuestionNavigationHistory=busy||historical;
    if(!config.rail){hidePreview();panel?.remove();panel=null;return;}
    const sidebar=config.side==='left'?Array.from(document.querySelectorAll('nav[data-app-navigation-rail="true"], nav[aria-label="App navigation"]')).find(visible):null;
    const host=sidebar||document.body; if(!host)return;
    if(!panel?.isConnected||lastRoot!==host){panel?.remove();panel=document.createElement('div');panel.setAttribute('role','navigation');panel.id='ctl-question-rail';panel.dataset.chatgptCtlLocalUi='';panel.setAttribute('aria-label','User question navigation');panel.title='Question order based on indexed history and mounted messages';if(sidebar&&sidebar.lastElementChild)sidebar.insertBefore(panel,sidebar.lastElementChild);else host.append(panel);lastRoot=host;lastRender='';}
    const r=scroller().getBoundingClientRect();panel.dataset.docked=String(!!sidebar);
    if(sidebar){panel.style.left='';panel.style.right='';panel.style.top='';panel.style.maxHeight=`${Math.max(30,Math.min(sidebar.clientHeight*.45,sidebar.clientHeight-80))}px`;}
    else{panel.style[config.side]=`${Math.max(3,config.side==='right'?innerWidth-r.right+3:r.left+3)}px`;panel.style.top=`${Math.max(70,r.top+60)}px`;panel.style.maxHeight=`${Math.max(60,r.bottom-Math.max(70,r.top+60)-110)}px`;}
    const pos=mountedOrder.indexOf(active);
    const signature=JSON.stringify(mountedOrder);const countText=`${pos<0?'–':pos+1}/${mountedOrder.length}`;
    if(signature===lastRender){
      const count=panel.querySelector('.ctl-rail-count');if(count&&count.textContent!==countText)count.textContent=countText;
      const track=panel.querySelector('.ctl-rail-track');
      let changed=false;
      for(const [i,dot] of Array.from(track?.children||[]).entries()) {const selected=i===pos;if(dot.dataset.active!==String(selected)){dot.dataset.active=String(selected);if(selected){dot.setAttribute('aria-current','step');changed=true;}else dot.removeAttribute('aria-current');}}
      if(changed&&!hovered&&track&&pos>=0){const dot=track.children[pos];if(dot.offsetTop<track.scrollTop||dot.offsetTop+dot.offsetHeight>track.scrollTop+track.clientHeight)track.scrollTop=Math.max(0,dot.offsetTop-track.clientHeight/2);}
      return;
    }
    lastRender=signature;hidePreview();panel.replaceChildren();const count=document.createElement('span');count.className='ctl-rail-count';count.textContent=countText;panel.append(count);
    const track=document.createElement('div');track.className='ctl-rail-track';panel.append(track);
    mountedOrder.forEach((id,i)=>{const b=document.createElement('button');b.type='button';b.className='ctl-rail-dot';b.dataset.questionId=id;b.dataset.active=String(id===active);if(id===active)b.setAttribute('aria-current','step');b.setAttribute('aria-label',`Question ${i+1}`);b.addEventListener('pointerenter',()=>showPreview(b,id,i));b.addEventListener('pointerleave',hidePreview);b.addEventListener('focus',()=>showPreview(b,id,i));b.addEventListener('blur',hidePreview);track.append(b);});
    if(pos>=0){const dot=track.children[pos];if(dot.offsetTop<track.scrollTop||dot.offsetTop+dot.offsetHeight>track.scrollTop+track.clientHeight)track.scrollTop=Math.max(0,dot.offsetTop-track.clientHeight/2);}
  }
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  function align(row){const s=scroller();if(!s)return;const scale=s.getBoundingClientRect().height/Math.max(1,s.clientHeight)||1;s.scrollTop+=(row.el.getBoundingClientRect().top-line())/scale;active=row.id;}
  async function navigate(action,target){
    reset();if(!chat||!root())return;
    if(busy)revision++;
    busy=true;historical=true;window.__ctlQuestionNavigationHistory=true;const token=revision;let found=false;
    try{
      const initial=mounted(), y=line();
      mountedOrder=merge(initial);
      if(action!=='target'){
        const here=current(initial), i=mountedOrder.indexOf(here), row=initial.find(x=>x.id===here);
        target=action==='next'?mountedOrder[i+1]:row&&row.el.getBoundingClientRect().top<y-12?here:mountedOrder[i-1];
        if(!target)return;
      }
      let direction=mountedOrder.indexOf(target)>mountedOrder.indexOf(current(initial))?1:-1;
      let stagnant=0,reversed=false;
      for(let step=0;step<240;step++){
        if(token!==revision||route()!==chat)return;
        const rows=mounted();const candidate=rows.find(x=>x.id===target);
        if(candidate){for(let attempt=0;attempt<3;attempt++){if(token!==revision||route()!==chat)return;const again=mounted().find(x=>x.id===target);if(!again)break;align(again);await wait(80);}found=true;break;}
        const s=scroller();if(!s)break;const before=s.scrollTop;
        s.scrollTop+=direction*Math.max(100,s.clientHeight*.65);await wait(150);
        stagnant=Math.abs(s.scrollTop-before)<1?stagnant+1:0;
        if(stagnant>=4){if(reversed)break;reversed=true;direction=-direction;stagnant=0;}
      }
      if(panel&&token===revision)panel.title=!found?'Question unavailable in the loaded conversation':'';
    }finally{if(token===revision){busy=false;render();}}
  }
  const style=document.createElement('style');style.textContent=`#ctl-question-rail{position:fixed;z-index:35;width:22px;display:flex;flex-direction:column;align-items:center;gap:6px;pointer-events:auto;font:9px monospace;color:${config.muted};} #ctl-question-rail .ctl-rail-count{white-space:nowrap;background:#000b;border-radius:4px;padding:2px;pointer-events:none} #ctl-question-rail .ctl-rail-track{position:relative;display:flex;flex-direction:column;align-items:center;overflow-y:auto;overflow-x:hidden;scrollbar-width:none;min-height:0;width:22px;background:none;} #ctl-question-rail .ctl-rail-dot{flex:none;position:relative;width:20px;height:18px;background:linear-gradient(${config.muted},${config.muted}) center/1px 100% no-repeat;border:0;padding:0;cursor:pointer;display:grid;place-items:center;} #ctl-question-rail .ctl-rail-dot::after{content:'';width:5px;height:5px;border-radius:50%;background:${config.muted};border:1px solid #000;} #ctl-question-rail .ctl-rail-dot[data-active=true]::after{width:5px;height:5px;background:${config.color};border:1px solid #000;} #ctl-question-rail .ctl-rail-dot:focus-visible{outline:1px solid ${config.color};}`;
  style.textContent+=` nav:has(> #ctl-question-rail[data-docked=true]) > :not(#ctl-question-rail):not(:last-child){flex-grow:0!important;} nav:has(> #ctl-question-rail[data-docked=true]) > :last-child:not(#ctl-question-rail){margin-top:auto!important;} #ctl-question-rail[data-docked=true]{pointer-events:auto!important;position:relative;inset:auto;flex:0 1 auto;min-height:0;width:100%;margin-block:2px;align-self:center;z-index:20;} #ctl-question-rail .ctl-rail-dot{height:22px;width:22px;pointer-events:auto!important;touch-action:manipulation;} #ctl-question-rail .ctl-rail-dot:first-child{background-size:1px 50%;background-position:center bottom;} #ctl-question-rail .ctl-rail-dot:last-child{background-size:1px 50%;background-position:center top;} #ctl-question-rail .ctl-rail-dot:only-child{background:none;} #ctl-question-rail .ctl-rail-dot::after{transition:width .18s ease,height .18s ease,background .18s ease;} #ctl-question-rail .ctl-rail-dot::before{content:'';position:absolute;inset:2px;border:1.5px solid ${config.color};border-radius:50%;background:transparent;opacity:0;transform:scale(.45);transition:opacity .18s,transform .24s;} #ctl-question-rail .ctl-rail-dot[data-active=true]::before{opacity:1;transform:scale(.78);} #ctl-question-rail .ctl-rail-dot:is(:hover,:focus-visible,[data-hover=true])::before{opacity:1;transform:scale(1);} @media(prefers-reduced-motion:reduce){#ctl-question-rail .ctl-rail-dot::before,#ctl-question-rail .ctl-rail-dot::after{transition:none;}}`;
  style.textContent+=` #ctl-question-preview{position:fixed;z-index:2147483640;box-sizing:border-box;pointer-events:none;padding:12px 14px;border:1px solid ${config.color};border-radius:10px;background:linear-gradient(145deg,#ffffff0c,transparent 65%),rgba(0,0,0,.78);backdrop-filter:blur(18px) saturate(135%);box-shadow:0 6px 24px #0008,inset 0 1px 0 #ffffff15;color:#eee;font:12px/1.5 monospace;opacity:0;visibility:hidden;transform:translateX(8px) scale(.97);transition:opacity .16s ease,transform .2s ease,visibility .2s;} #ctl-question-preview[data-side=left]{transform:translateX(-8px) scale(.97);} #ctl-question-preview[data-visible=true]{opacity:1;visibility:visible;transform:translateX(0) scale(1);} #ctl-question-preview .ctl-preview-title{color:${config.color};font-weight:bold;margin-bottom:6px;} #ctl-question-preview .ctl-preview-text{white-space:pre-wrap;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:12;-webkit-box-orient:vertical;overflow:hidden;} @media(prefers-reduced-motion:reduce){#ctl-question-preview{transition:none;transform:none!important;}}`;
  // Capture local marker clicks before native sidebar handlers can consume them.
  window.addEventListener('click',event=>{const dot=event.target instanceof Element?event.target.closest('#ctl-question-rail .ctl-rail-dot'):null;if(!dot)return;const id=dot.dataset.questionId;if(!id)return;event.preventDefault();event.stopImmediatePropagation();hidePreview();void navigate('target',id);},true);
  function boot(){if(!document.documentElement)return;document.documentElement.append(style);render();void refresh();setInterval(render,350);document.addEventListener('scroll',event=>{if(event.target===scroller()&&!busy)render();},true);setInterval(()=>void refresh(),2500);}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
  const cancel=()=>{if(busy){revision++;busy=false;lastRender='';render();}};
  window.addEventListener('wheel',()=>{hidePreview();cancel();},{capture:true,passive:true});
  window.addEventListener('resize',hidePreview);
  window.addEventListener('touchstart',cancel,{capture:true,passive:true});
  window.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&busy){cancel();return;}
    if(event.repeat||event.isComposing||!route()||!root()||document.visibilityState!=='visible'||!document.hasFocus())return;
    if(!config.in_editors && event.composedPath().some(el=>el instanceof Element && el.matches('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],.monaco-editor')))return;
    const match=config.bindings.find(b=>event.key.toLowerCase()===b.key&&event.ctrlKey===b.ctrl&&event.altKey===b.alt&&event.shiftKey===b.shift&&event.metaKey===b.meta);
    if(!match)return;event.preventDefault();event.stopImmediatePropagation();void navigate(match.action);
  },true);
}
