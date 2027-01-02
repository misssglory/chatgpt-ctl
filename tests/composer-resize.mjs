import assert from 'node:assert/strict';
import {installComposerResize} from '../src/browser-composer-resize.mjs';

// Minimal browser double: exercise the serialized installer, pointer capture,
// resize scheduling and storage/remount lifecycle without an active ChatGPT tab.
function harness(storage = new Map(), viewport = 800, naturalHeight = 80) {
  let draft, wrapper, surface, grip, mutation, next = 0;
  const frames = new Map(), windowEvents = new Map(), documentEvents=new Map();
  class Element {
    constructor(kind) {
      this.kind=kind;this.attrs=new Map();this.events=new Map();this.dataset={};
      this.isConnected=true;this.hidden=false;this.style={
        setProperty:(k,v)=>this.attrs.set(k,v),
        getPropertyValue:k=>this.attrs.get(k)||'',
        removeProperty:k=>this.attrs.delete(k),
      };
      this.captured=null;
    }
    addEventListener(name,fn){this.events.set(name,fn);}
    setAttribute(k,v){this.attrs.set(k,v);}
    removeAttribute(k){this.attrs.delete(k);}
    hasAttribute(k){return this.attrs.has(k);}
    getClientRects(){return this.isConnected&&!this.hidden?[{}]:[];}
    getBoundingClientRect(){
      const min=parseFloat(this.style.getPropertyValue('--ctl-composer-draft-height')||String(naturalHeight)),max=parseFloat(this.style.getPropertyValue('--ctl-composer-draft-max')||String(naturalHeight));
      const height=this.kind==='draft'?(this.hasAttribute('data-ctl-composer-resized')?(this.hasAttribute('data-ctl-composer-drag-height')?min:Math.min(max,Math.max(min,naturalHeight))):naturalHeight):
        this.kind==='surface'?wrapper.getBoundingClientRect().height+90:
        this.kind==='wrapper'?(this.hasAttribute('data-ctl-composer-resize-wrapper')?draft.getBoundingClientRect().height:Math.min(100,draft.getBoundingClientRect().height)):20;
      return {height,top:viewport-height-20,bottom:viewport-20,left:50,right:950};
    }
    closest(selector){
      if(selector.includes('[inert]')) return null;
      if(selector.includes('[data-chatgpt-ctl-local-ui]'))return this.kind==='grip'?this:null;
      if(this.kind==='draft'&&(selector.includes('[data-chatgpt-composer]')||selector.includes('[data-composer-surface-variant]')))return surface;
      return null;
    }
    contains(node){return node===this||node===draft||node===wrapper;}
    querySelector(){return null;}
    setPointerCapture(id){this.captured=id;}
    hasPointerCapture(id){return this.captured===id;}
    releasePointerCapture(){this.captured=null;}
    dispatch(name,fields={}){this.events.get(name)?.({button:0,pointerId:1,clientY:500,preventDefault(){},stopPropagation(){},...fields});}
  }
  function mount(){
    if(draft)draft.isConnected=false;
    draft=new Element('draft');
    wrapper=new Element('wrapper');
    surface=new Element('surface');
    draft.parentElement=wrapper;wrapper.parentElement=surface;
  }
  mount();
  const document={
    readyState:'complete',addEventListener:(name,fn)=>documentEvents.set(name,fn),
    head:{append(){}},body:{append(el){grip=el;}},documentElement:{},
    querySelectorAll:()=>draft?[draft]:[],
    createElement:tag=>new Element(tag==='button'?'grip':'style'),
  };
  const window={ResizeObserver:true,addEventListener:(name,fn)=>windowEvents.set(name,fn)};
  const location={origin:'https://chatgpt.com'};
  const localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  const getComputedStyle=el=>({visibility:'visible',overflowY:el.kind==='wrapper'?'auto':'visible',maxHeight:el.kind==='wrapper'?'100px':'none'});
  const requestAnimationFrame=fn=>{frames.set(++next,fn);return next;};
  class ResizeObserver {observe(){}disconnect(){}}
  class MutationObserver {constructor(fn){mutation=fn;}observe(){}}
  new Function('window','location','document','localStorage','getComputedStyle','requestAnimationFrame','ResizeObserver','MutationObserver','innerHeight','innerWidth',
    '('+installComposerResize.toString()+')("https://chatgpt.com")')(
      window,location,document,localStorage,getComputedStyle,requestAnimationFrame,ResizeObserver,MutationObserver,viewport,1000);
  const tick=()=>{const pending=[...frames.values()];frames.clear();for(const fn of pending)fn();};
  const move=y=>grip.dispatch('pointermove',{clientY:y});
  const press=y=>grip.dispatch('pointerdown',{clientY:y});
  const up=()=>grip.dispatch('pointerup');
  const height=()=>draft.getBoundingClientRect().height;
  return {storage,get draft(){return draft;},get wrapper(){return wrapper;},get grip(){return grip;},
    tick,move,press,up,height,edit(newHeight){naturalHeight=newHeight;documentEvents.get('input')?.({target:draft});tick();},remount(){mount();mutation([{target:surface}]);tick();},windowEvents};
}
const key='chatgpt-ctl:composer-height-v2';
const h=harness();
assert.equal(h.grip.hidden,false);
assert.equal(h.height(),80);
h.press(500);h.move(300);h.tick();
assert.equal(h.height(),280);
assert.equal(h.wrapper.hasAttribute('data-ctl-composer-resize-wrapper'),true);
assert.equal(h.storage.has(key),false,'persist only completed drag');
h.up();h.tick();
assert.equal(h.storage.get(key),'280');
h.press(500);h.move(900);h.tick();assert.equal(h.height(),48);
h.grip.dispatch('pointercancel');h.tick();assert.equal(h.height(),280);
h.press(500);h.move(-1000);h.tick();assert.equal(h.height(),470);
h.up();h.tick();assert.equal(h.storage.get(key),'470');
const old=h.draft;h.remount();
assert.equal(old.hasAttribute('data-ctl-composer-resized'),false);
assert.equal(h.height(),470);
const restored=harness(h.storage,500);
assert.equal(restored.height(),260);
assert.equal(h.storage.get(key),'470','smaller viewport does not overwrite preference');
restored.grip.dispatch('keydown',{key:'Home'});restored.tick();
assert.equal(restored.storage.has(key),false);
assert.equal(restored.height(),80);
assert.equal(restored.wrapper.hasAttribute('data-ctl-composer-resize-wrapper'),false);
restored.grip.dispatch('keydown',{key:'ArrowUp'});restored.tick();
assert.equal(restored.height(),104);
restored.grip.dispatch('dblclick');restored.tick();
assert.equal(restored.height(),80);
assert.equal(restored.storage.has(key),false);
const long=harness(new Map(),800,900);
long.press(500);long.move(520);long.tick();
assert.equal(long.height(),80,'long native draft starts at visible scrollport height of 100px');
long.up();long.tick();
assert.equal(long.storage.get(key),'80');
console.log('composer resize drag, bounds, cancellation, remount, persistence, keyboard and reset passed');

const growing=harness();
growing.press(500);growing.move(480);growing.tick();growing.up();growing.tick();
assert.equal(growing.height(),100);
growing.edit(240);assert.equal(growing.height(),240,'typing restores natural growth above manual baseline');
growing.edit(900);assert.equal(growing.height(),470,'natural growth capped by viewport');
growing.edit(80);assert.equal(growing.height(),100,'manual size is a minimum after editing');
console.log('natural composer growth after resize passed');
