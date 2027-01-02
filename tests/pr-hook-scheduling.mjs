import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {prTurnEligibility,selectOpenPr,pullLinks} from '../src/pr-hook.mjs';

const q='question', a='assistant';
const idle={tail:true,streaming:false,questionId:q,assistantId:a};
const streaming={...idle,streaming:true,assistantId:null};
let state=prTurnEligibility(undefined,idle,true);
assert.equal(state.assistantId,null,'opening a historical completed answer never arms PRs');
state=prTurnEligibility(undefined,streaming,false);
assert.equal(state.live,true);
state=prTurnEligibility(state,idle,true);
assert.equal(state.assistantId,a,'live generation before hydration baseline is eligible');
state=prTurnEligibility(state,idle,true);
assert.equal(state.assistantId,a,'late status and late link remain eligible without ZIP timers');
assert.equal(prTurnEligibility(state,{...idle,tail:false},true),state,'unmounted history cannot change the pending turn');
state=prTurnEligibility(state,{...idle,questionId:'new-question',assistantId:null},false);
assert.equal(state.assistantId,null,'a newer verified question supersedes pending detection');
assert.equal(prTurnEligibility(undefined,idle,true,true).assistantId,a,'new completion in initialized chat is eligible');
assert.equal(prTurnEligibility(undefined,{...idle,tail:false},true,true),undefined);
assert.equal(prTurnEligibility(undefined,{...idle,assistantId:'ABC'},true,true).assistantId,'abc');
const pr=n=>'https://github.com/example/project/pull/'+n;
assert.deepEqual(selectOpenPr([{url:pr(34),state:'UNKNOWN'}]),{reason:'Waiting for GitHub PR status verification'});
assert.deepEqual(selectOpenPr([{url:pr(34),state:'OPEN'}]),{url:pr(34)});
assert.deepEqual(selectOpenPr([{url:pr(33),state:'MERGED'},{url:pr(34),state:'OPEN'}]),{url:pr(34)});
assert.deepEqual(selectOpenPr([{url:pr(33),state:'UNKNOWN'},{url:pr(34),state:'OPEN'}]),{reason:'Waiting for GitHub PR status verification'});
assert.deepEqual(selectOpenPr([{url:pr(33),state:'OPEN'},{url:pr(34),state:'OPEN'}]),{reason:'Multiple unclaimed open PRs; select a PR manually'});
assert.deepEqual(selectOpenPr([{url:pr(33),state:'CLOSED'}]),{reason:'No unclaimed open PR'});

// Exercise the actual browser Play policy, including when a ZIP is running.
const header=readFileSync(new URL('../src/browser-hook-header.mjs',import.meta.url),'utf8');
const start=header.indexOf('    const playPr=linked;');
const end=header.indexOf("    runButton.addEventListener('click'",start);
assert.ok(start>=0&&end>start);
const play=new Function('snapshot','linked','pending','g','runButton',header.slice(start,end)+'\nreturn {disabled:runButton.disabled,title:runButton.title,url:playPr?.url};');
const test=(state,extra={})=>{
  const linked={url:pr(34),state};
  return play({configured:true,pr_enabled:true,...extra},linked,false,{__chatgptCtlRunHook(){}},{});
};
assert.equal(test('UNKNOWN').disabled,false);
assert.equal(test('OPEN').disabled,false);
assert.equal(test('MERGED').disabled,true);
assert.equal(test('CLOSED').disabled,true);
assert.equal(test('UNKNOWN',{pr_enabled:false}).disabled,true);
assert.equal(test('UNKNOWN').url,pr(34));
assert.match(test('UNKNOWN').title,/Verify and run/);

const index=readFileSync(new URL('../src/index.ts',import.meta.url),'utf8');
const automatic=index.slice(index.indexOf('  async function pollPullRequest('),index.indexOf('  const runningHooks = new Map<string, RunningHook>();'));
assert.ok(!automatic.includes('pendingHookMessages'));
assert.ok(automatic.indexOf('execution=await acquireHook')<automatic.indexOf('SET claimed=true'));
assert.ok(automatic.indexOf('await refreshPrState(sql,id,pr)')<automatic.indexOf('SET claimed=true'));
assert.match(automatic,/state='OPEN' AND NOT EXISTS/);
assert.match(index,/ORDER BY m.sequence DESC, CASE WHEN p.state IN \('MERGED','CLOSED'\) THEN 1 ELSE 0 END/);

// Execute the actual self-contained Playwright page-evaluation scraper against
// the DOM shape of a ChatGPT PR card (no href, nested spans, separate repo).
const collectStart=index.indexOf('    const collectPullLinks =');
const collectEnd=index.indexOf('    let lastParsedNode:',collectStart);
assert.ok(collectStart>=0&&collectEnd>collectStart);
assert.match(index,/pullLinks: role === "assistant" \? collectPullLinks\(node\) : \[\]/);
const collect=new Function('getComputedStyle',index.slice(collectStart,collectEnd)
  .replace(/: Element\b/g,'').replace(/: string\b/g,'').replace(/<HTMLAnchorElement>/g,'')+
  '\nreturn collectPullLinks;')(el=>({visibility:el.attrs.visibility??'visible'}));

// Small dependency-free DOM fixture implementing the selectors used above.
// Unexpected selector syntax fails the test instead of silently matching.
function element(tag,attrs={},...children) {
  function matches(selector) {
    const m=/^([a-z]+)?(?:\.([\w-]+))?(?:\[([\w-]+)(?:(\*=|=)"([^"]*)")?\])?$/.exec(selector);
    assert.ok(m,'unsupported selector: '+selector);
    const [,t,cls,key,op,value]=m;
    return (!t||t===tag)&&(!cls||(attrs.class??'').split(/\s+/).includes(cls))&&
      (!key||(Object.hasOwn(attrs,key)&&(!op||(op==='='?attrs[key]===value:attrs[key].includes(value)))));
  }
  const el={tag,attrs,parent:null,
    get href(){return attrs.href;},
    get textContent(){return children.map(c=>typeof c==='string'?c:c.textContent).join('');},
    getClientRects(){return el.closest('[hidden]')||attrs.display==='none'?[]:[{}];},
    matches,closest(selector){
      for(let current=el;current;current=current.parent)
        if(selector.split(',').some(s=>current.matches(s.trim())))return current;
      return null;
    },
    querySelectorAll(selector){
      const out=[];
      for(const child of children){
        if(typeof child==='string')continue;
        if(selector.split(',').some(s=>child.matches(s.trim())))out.push(child);
        out.push(...child.querySelectorAll(selector));
      }
      return out;
    }
  };
  for(const child of children)if(typeof child!=='string')child.parent=el;
  return el;
}
const component=(tag,type,...children)=>element(tag,{'data-d-component':type},...children);
const caption=value=>component('span','caption',element('span',{},value));
const owner='misssglory/hydra-eth-bundle';
const url='https://github.com/'+owner+'/pull/34';
const card=({number='PR #34',repo=owner+' · 3 changed files · +123 / −71 lines',action='Open pull request ',icon=true,extra=[],attrs={}}={})=>
  element('div',{'data-d-component':'card',...attrs},
    component('div','row',
      ...(icon?[element('svg',{class:'lucide lucide-git-pull-request','data-d-component':'icon'})]:[]),
      component('div','badge','Open'),caption(number)),
    component('h2','title','Restore scheduled workers'),
    caption(repo),
    component('button','button',element('span',{},element('span',{},action),element('svg',{}))),
    ...extra);
const message=(...children)=>element('div',{},...children);
const link=href=>element('a',{href},'PR');
const from=(...children)=>pullLinks({role:'assistant',pullLinks:collect(message(...children))});
assert.deepEqual(from(card()),[url],'button-only card is a PR link');
assert.deepEqual(from(link(url+'?view=1'),card()),[url],'deduplicates link and card');
assert.deepEqual(from(link(pr(33)),card()),[pr(33),url],'keeps ordinary PR anchors');
assert.deepEqual(from(link('https://example.com/a/b/pull/34')),[]);
assert.deepEqual(from(card({action:'View pull request'})),[url]);
assert.deepEqual(from(card({number:'PR #0'}),card({number:'PR #34 pending'}),card({repo:'no repo'}),card({repo:'foo/..'}),card({repo:'https://example.com/a/b'})),[]);
assert.deepEqual(from(card({icon:false}),card({action:'Open issue'}),card({extra:[caption('PR #35')]}),card({extra:[caption('someone/else · 3 changed files')]})),[]);
assert.deepEqual(from(element('pre',{},card(),link(url)),element('blockquote',{},card()),element('div',{'data-chatgpt-ctl-local-ui':''},card(),link(url))),[]);
assert.deepEqual(from(card({attrs:{hidden:''}}),card({attrs:{visibility:'hidden'}}),card({attrs:{display:'none'}})),[]);
assert.deepEqual(from(card({repo:'missing',extra:[card()]})),[url],'nested card must not supply its parent repo');
assert.deepEqual(from(card({repo:'missing',extra:[element('span',{'aria-hidden':'true'},caption(owner))]})),[]);
assert.deepEqual(from(element('p',{},'PR #34 '+owner+' Open pull request')),[]);
assert.deepEqual(pullLinks({role:'user',pullLinks:collect(message(card()))}),[]);
assert.deepEqual(selectOpenPr(from(card()).map(url=>({url,state:'OPEN'}))),{url});
assert.equal(play({configured:true,pr_enabled:true},{url:from(card())[0],state:'UNKNOWN'},false,{__chatgptCtlRunHook(){}},{}).disabled,false);

console.log('PR card/link detection, live eligibility, delayed status, ambiguity, Play policy and claim ordering passed');
