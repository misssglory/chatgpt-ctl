// Preserve numeric/string lexemes and duplicate keys instead of round-tripping
// through JS numbers or object properties. The input is validated first.
export function parseJsonTree(source) {
  source=String(source).replace(/^\uFEFF/,'');
  JSON.parse(source);
  const token=/"(?:[^"\\]|\\.)*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}\[\],:]/y;
  const encoder=new TextEncoder();
  let pos=0,id=0,look=null;
  function next(){
    while(/\s/.test(source[pos]||''))pos++;
    token.lastIndex=pos;const match=token.exec(source);if(!match)return null;
    const start=pos;pos=token.lastIndex;return {raw:match[0],start,end:pos};
  }
  function peek(){return look??(look=next());}
  function take(){const item=peek();look=null;if(!item)throw new Error('Unexpected end of JSON');return item;}
  function value(depth){
    if(depth>180||id>=100000)throw new Error('JSON exceeds inspector tree complexity limit');
    const start=take(),node={id:id++,depth,kind:'scalar',raw:start.raw,children:[],bytes:0};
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
  return {root:value(0),source,count:id,bytes:encoder.encode(source).length};
}

export function projectJsonTree(tree,folded=new Set()) {
  const lines=[],rows=[];let chars=0;
  const push=line=>{chars+=line.length+1;if(chars>16000000)throw new Error('Expanded JSON exceeds inspector display limit; collapse branches');lines.push(line);};
  function render(node,prefix,depth,comma){
    const indent='  '.repeat(depth),expandable=node.children.length>0,collapsed=expandable&&folded.has(node.id);
    rows.push({line:lines.length+1,id:node.id,bytes:node.bytes,kind:node.kind,expandable,collapsed});
    if(collapsed){push(indent+prefix+JSON.stringify('[collapsed '+node.kind+': '+node.bytes+' bytes, '+node.children.length+' entries]')+comma);return;}
    if(node.kind==='scalar'){push(indent+prefix+node.raw+comma);return;}
    const open=node.kind==='object'?'{':'[',close=node.kind==='object'?'}':']';
    if(!expandable){push(indent+prefix+open+close+comma);return;}
    push(indent+prefix+open);
    node.children.forEach(({key,node:child},i)=>render(child,key===null?'':key+': ',depth+1,i<node.children.length-1?',':''));
    push(indent+close+comma);
  }
  render(tree.root,'',0,'');
  const text=lines.join('\n');
  return {text,rows,bytes:new TextEncoder().encode(text).length,characters:text.length,words:(text.match(/\S+/g)||[]).length,lines:lines.length};
}
export function jsonFoldSet(tree,depth) {
  const ids=new Set();
  function visit(node){if(node.depth>=depth&&node.children.length)ids.add(node.id);else node.children.forEach(child=>visit(child.node));}
  visit(tree.root);return ids;
}
