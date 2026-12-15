import assert from 'node:assert/strict';
import { isConversationMounted, isThreadNearEnd, nextInitialReadySample } from '../src/browser-readiness.mjs';
const chatId = '6b0ec74e-de40-83eb-8de6-086941872515';
const otherId = '6b11dc6a-68a8-83eb-a781-7b780b9c05c4';
const node = ({hidden=false,inert=false,owner='',rail=false,children={}}={}) => ({
  getClientRects:()=>hidden?[]:[{}], closest:()=>inert?{}:null,
  getAttribute:()=>owner, matches:()=>rail,
  querySelectorAll: selector => selector.startsWith('#prompt-textarea') ? children.composer??[] : selector.startsWith('[data-chatgpt-conversation-selection-target]') ? children.transcripts??[] : children.messages??[],
});
let roots = [];
let threads = [];
globalThis.location = {pathname:`/c/${chatId}`};
globalThis.getComputedStyle = () => ({visibility:'visible'});
globalThis.document = {querySelectorAll:s=>s==='main'?roots:s.includes('.thread-scroll-container')?threads:[],scrollingElement:null};
// A mounted composer may be disabled while the assistant generates. No
// answer-text stability, Stop button, or completion check is needed to open.
roots = [node({children:{composer:[node()],transcripts:[node({owner:chatId})]}})];
assert.equal(isConversationMounted(chatId),true);
assert.equal(isConversationMounted(otherId),false);
roots = [node({hidden:true,children:{composer:[node()],transcripts:[node({owner:chatId})]}})];
assert.equal(isConversationMounted(chatId),false);
roots = [node({children:{composer:[node()],transcripts:[node({owner:otherId})],messages:[node()]}})];
assert.equal(isConversationMounted(chatId),false);
roots = [node({children:{composer:[node()],transcripts:[node({owner:`local-chatgpt:${otherId}`,rail:true})]}})];
assert.equal(isConversationMounted(chatId),true);
roots = [node({children:{composer:[node()],messages:[node()]}})];
assert.equal(isConversationMounted(chatId),true);
roots = [node({children:{transcripts:[node({owner:chatId})]}})];
assert.equal(isConversationMounted(chatId),false);
let top=100;
threads=[{...node(),scrollHeight:3000,clientHeight:1000,get scrollTop(){return top},set scrollTop(v){throw new Error('readiness must never scroll')}}];
assert.equal(isThreadNearEnd(),false);
top=1900;assert.equal(isThreadNearEnd(),true);
// A different visible scroll host may be above the real transcript in DOM order.
const other = {...node(),clientHeight:1000,scrollHeight:9000,scrollTop:0,contains:()=>false};
let actualTop=1900;
const actual = {...node(),clientHeight:1000,scrollHeight:3000,get scrollTop(){return actualTop},set scrollTop(v){actualTop=Math.min(v,2000)},contains:()=>true};
const transcript = {...node(),parentElement:actual};
globalThis.getComputedStyle = () => ({visibility:'visible',overflowY:'auto'});
globalThis.document.querySelectorAll = s=>s.includes('.thread-scroll-container')?[other,actual]:s.includes('data-rail-chat-transcript')?[transcript]:[];
assert.equal(isThreadNearEnd(),true);
actualTop=500;assert.equal(isThreadNearEnd(),false);assert.equal(actualTop,500);
assert.equal(isThreadNearEnd(true),true);assert.equal(actualTop,2000);assert.equal(other.scrollTop,0);
// Layout observed in the Codex-style transcript: the native footer can be
// at the latest response even with >250px of composer-related scroll space.
let nativeHidden = 'true', spacerHeight = '0px', complete = true, nativeVisible = true;
const footerButton = {...node(), getClientRects:()=>nativeVisible?[{}]:[], getAttribute:()=>nativeHidden};
const footer = {...node(),querySelector:()=>footerButton};
const endSpacer = {getAttribute:()=> 'true',style:{get height(){return spacerHeight}}};
const lastTurn = {querySelector:()=>complete?{}:null};
const selected = {...node({owner:chatId}),parentElement:actual,lastElementChild:endSpacer,querySelectorAll:()=>[lastTurn]};
actual.querySelectorAll = () => [footer];
actualTop=1600; // 400 px from the geometric bottom.
globalThis.document.querySelectorAll = s=>s.includes('.thread-scroll-container')?[actual]:s.includes('data-chatgpt-conversation-selection-target')?[selected]:[];
assert.equal(isThreadNearEnd(),true);assert.equal(actualTop,1600);
nativeHidden='false';assert.equal(isThreadNearEnd(),false);
assert.equal(isThreadNearEnd('mounted'),true);assert.equal(actualTop,1600);
actualTop=500;assert.equal(isThreadNearEnd('mounted'),true);assert.equal(actualTop,500);
nativeHidden='true';spacerHeight='200px';assert.equal(isThreadNearEnd(),false);assert.equal(isThreadNearEnd('mounted'),false);assert.equal(actualTop,500);
actualTop=1999;assert.equal(isThreadNearEnd('mounted'),false);actualTop=500;
spacerHeight='0px';complete=false;assert.equal(isThreadNearEnd(),false);assert.equal(isThreadNearEnd('mounted'),false);
complete=true;nativeVisible=false;assert.equal(isThreadNearEnd(),false);
nativeVisible=true;actual.querySelectorAll=()=>[];assert.equal(isThreadNearEnd(),false);
const chat={id:chatId,isStreaming:true,messages:[{id:'m',role:'assistant',content:'generating',completed:false}]};
assert.equal(nextInitialReadySample(undefined,chat,true,chatId),null);
chat.isStreaming=false;chat.messages[0].completed=true;
assert.equal(nextInitialReadySample(undefined,chat,false,chatId),null);
assert.equal(nextInitialReadySample(undefined,chat,true,otherId),null);
let sample=nextInitialReadySample(undefined,chat,true,chatId);
assert.equal(sample.count,1);
sample=nextInitialReadySample(sample,chat,true,chatId);assert.equal(sample.count,2);
sample=nextInitialReadySample(sample,chat,true,chatId);assert.equal(sample.count,3);
chat.messages[0].content+=' changed';assert.equal(nextInitialReadySample(sample,chat,true,chatId).count,1);
chat.isStreaming=true;assert.equal(nextInitialReadySample(sample,chat,true,chatId),null);
console.log('browser readiness regression tests passed');
