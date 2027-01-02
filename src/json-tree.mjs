// Distinguish a single JSON value from newline-delimited JSON. Automatic
// detection of arbitrary text requires at least one structured value; explicit
// JSON/JSONL files may contain scalar values as well.
export function jsonTextFormat(source,structuredOnly=false) {
  source=String(source).replace(/^\uFEFF/,'');
  const structured=value=>value!==null&&typeof value==='object';
  try{const value=JSON.parse(source);return !structuredOnly||structured(value)?'json':null;}catch{}
  const lines=source.split(/\r\n|\n|\r/).filter(line=>line.trim());
  if(lines.length<2)return null;
  let hasStructure=false;
  try{for(const line of lines)hasStructure=structured(JSON.parse(line))||hasStructure;}
  catch{return null;}
  return !structuredOnly||hasStructure?'jsonl':null;
}

// Preserve numeric/string lexemes and duplicate keys instead of round-tripping
// through JS numbers or object properties. The input is validated first.
function parseJsonDocument(source,counter,rootDepth=0) {
  const token=/"(?:[^"\\]|\\.)*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}\[\],:]/y;
  const encoder=new TextEncoder();
  let pos=0,look=null;
  function next(){
    while(/\s/.test(source[pos]||''))pos++;
    token.lastIndex=pos;const match=token.exec(source);if(!match)return null;
    const start=pos;pos=token.lastIndex;return {raw:match[0],start,end:pos};
  }
  function peek(){return look??(look=next());}
  function take(){const item=peek();look=null;if(!item)throw new Error('Unexpected end of JSON');return item;}
  function value(depth){
    if(depth>180||counter.id>=100000)throw new Error('JSON exceeds inspector tree complexity limit');
    const start=take(),node={id:counter.id++,depth,kind:'scalar',raw:start.raw,children:[],bytes:0};
    let end=start.end;
    if(start.raw==='{'||start.raw==='['){
      node.kind=start.raw==='{'?'object':'array';const close=node.kind==='object'?'}':']';
      if(peek()?.raw!==close){
        for(;;){
          let key=null;
          if(node.kind==='object'){key=take().raw;if(take().raw!==':')throw new Error('Expected colon');}
          node.children.push({key,node:value(depth+1)});
          if(peek()?.raw!==',')break;take();
        }
      }
      const last=take();if(last.raw!==close)throw new Error('Expected '+close);end=last.end;
    }
    node.bytes=encoder.encode(source.slice(start.start,end)).length;
    return node;
  }
  return value(rootDepth);
}

export function parseJsonTree(source,{lineDelimited=false}={}) {
  source=String(source).replace(/^\uFEFF/,'');
  const format=jsonTextFormat(source);
  if(!format)throw new Error('File is not valid JSON or JSONL');
  const bytes=new TextEncoder().encode(source).length,counter={id:0};
  const records=source.split(/\r\n|\n|\r/).filter(line=>line.trim());
  if(format==='jsonl'||lineDelimited&&records.length===1){
    const root={id:counter.id++,depth:0,kind:'jsonl',raw:'[',children:[],bytes};
    for(const record of records)root.children.push({key:null,node:parseJsonDocument(record,counter,1)});
    return {root,source,count:counter.id,bytes,format:'jsonl',recordCount:records.length};
  }
  return {root:parseJsonDocument(source,counter),source,count:counter.id,bytes,format:'json'};
}

export function projectJsonTree(tree,folded=new Set()) {
  const lines=[],rows=[];let chars=0;
  const push=line=>{chars+=line.length+1;if(chars>16000000)throw new Error('Expanded JSON exceeds inspector display limit; collapse branches');lines.push(line);};
  const collapsedValue=node=>JSON.stringify('[collapsed '+node.kind+': '+node.bytes+' bytes, '+node.children.length+' entries]');
  function compact(node){
    if(node.children.length&&folded.has(node.id))return collapsedValue(node);
    if(node.kind==='scalar')return node.raw;
    const object=node.kind==='object';return (object?'{':'[')+node.children.map(({key,node:child})=>(object?key+':':'')+compact(child)).join(',')+(object?'}':']');
  }
  function render(node,prefix,depth,comma){
    const indent='  '.repeat(depth),expandable=node.children.length>0,collapsed=expandable&&folded.has(node.id);
    rows.push({line:lines.length+1,id:node.id,bytes:node.bytes,kind:node.kind,expandable,collapsed});
    if(collapsed){push(indent+prefix+collapsedValue(node)+comma);return;}
    if(node.kind==='scalar'){push(indent+prefix+node.raw+comma);return;}
    const open=node.kind==='object'?'{':'[',close=node.kind==='object'?'}':']';
    if(!expandable){push(indent+prefix+open+close+comma);return;}
    push(indent+prefix+open);
    node.children.forEach(({key,node:child},i)=>render(child,key===null?'':key+': ',depth+1,i<node.children.length-1?',':''));
    push(indent+close+comma);
  }
  render(tree.root,'',0,'');
  const text=lines.join('\n');
  // The synthetic array is only a tree-view convenience. Export one compact
  // JSON value per original record, retaining the chosen folded placeholders.
  const insertText=tree.format==='jsonl'?(folded.has(tree.root.id)?collapsedValue(tree.root):tree.root.children.map(({node})=>compact(node)).join('\n')):text;
  return {text,insertText,rows,bytes:new TextEncoder().encode(insertText).length,characters:insertText.length,words:(insertText.match(/\S+/g)||[]).length,lines:insertText.split('\n').length};
}
export function jsonFoldSet(tree,depth) {
  const ids=new Set();
  function visit(node){if(node.depth>=depth&&node.children.length)ids.add(node.id);else node.children.forEach(child=>visit(child.node));}
  visit(tree.root);return ids;
}
