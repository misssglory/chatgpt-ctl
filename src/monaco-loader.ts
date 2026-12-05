import { fileURLToPath } from 'node:url';
let cached: Promise<string> | undefined;
// Bundle locally: no CDN or remote scripts in the authenticated browser.
export function monacoBrowserScript(): Promise<string> {
  return cached ??= (async () => {
    const result = await Bun.build({entrypoints:[fileURLToPath(new URL('./monaco-entry.mjs',import.meta.url))],target:'browser',format:'iife',splitting:false,loader:{'.ttf':'dataurl'},minify:false, sourcemap:'none'});
    if (!result.success) throw new Error(result.logs.map(String).join('\n'));
    const js = result.outputs.find(x=>x.path.endsWith('.js'));
    if (!js) throw new Error('Monaco JavaScript bundle missing');
    const css = (await Promise.all(result.outputs.filter(x=>x.path.endsWith('.css')).map(x=>x.text()))).join('\n');
    const source = await js.text();
    if (!css.trim()) throw new Error('Monaco CSS bundle missing');
    return `(()=>{if(location.origin!=='https://chatgpt.com'||window.top!==window||window.__ctlMonaco||window.__ctlLoadMonaco)return;window.__ctlLoadMonaco=()=>{if(window.__ctlMonaco||window.__ctlMonacoFailed)return;try{const css=${JSON.stringify(css)};if(!document.getElementById('ctl-monaco-css')){const s=document.createElement('style');s.id='ctl-monaco-css';s.textContent=css;document.documentElement.append(s);}${source}\nif(!window.__ctlMonaco)throw new Error('Monaco initialization did not expose an editor');}catch(error){window.__ctlMonacoFailed=true;window.__ctlMonacoError=String(error?.stack||error);console.warn('[chatgpt-ctl] Monaco initialization failed; native view retained: '+window.__ctlMonacoError);}};})()`;
  })();
}
