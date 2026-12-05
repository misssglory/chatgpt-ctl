import { fileURLToPath } from 'node:url';
import { buildMonacoWithFallback } from './monaco-build.mjs';
let cached: Promise<string> | undefined;
// Bundle locally: no CDN or remote scripts in the authenticated browser.
export function monacoBrowserScript(): Promise<string> {
  return cached ??= (async () => {
    const entry = fileURLToPath(new URL('./monaco-entry.mjs',import.meta.url));
    const {source, css, builder, failures} = await buildMonacoWithFallback([
      ['esbuild', async () => {
        // esbuild supports Monaco's CSS + codicon font imports in one in-memory build.
        const {build} = await import('esbuild');
        const result = await build({entryPoints:[entry],bundle:true,platform:'browser',format:'iife',target:'es2022',write:false,outfile:'monaco.js',loader:{'.ttf':'dataurl','.woff':'dataurl','.woff2':'dataurl'},logLevel:'silent',minify:false,sourcemap:false});
        return {source:result.outputFiles.find(x=>x.path.endsWith('.js'))?.text||'',css:result.outputFiles.filter(x=>x.path.endsWith('.css')).map(x=>x.text).join('\n')};
      }],
      ['Bun.build', async () => {
        const result = await Bun.build({entrypoints:[entry],target:'browser',format:'iife',splitting:false,loader:{'.ttf':'dataurl','.woff':'dataurl','.woff2':'dataurl'},minify:false,sourcemap:'none'});
        if (!result.success) throw new AggregateError(result.logs,'Bun build failed');
        const js = result.outputs.find(x=>x.path.endsWith('.js'));
        return {source:js?await js.text():'',css:(await Promise.all(result.outputs.filter(x=>x.path.endsWith('.css')).map(x=>x.text()))).join('\n')};
      }],
    ]);
    for (const failure of failures) console.warn(`[monaco] ${failure}`);
    console.info(`[monaco] bundled with ${builder}`);
    return `(()=>{if(location.origin!=='https://chatgpt.com'||window.top!==window||window.__ctlMonaco||window.__ctlLoadMonaco)return;window.__ctlLoadMonaco=()=>{if(window.__ctlMonaco||window.__ctlMonacoFailed)return;try{const css=${JSON.stringify(css)};if(!document.getElementById('ctl-monaco-css')){const s=document.createElement('style');s.id='ctl-monaco-css';s.textContent=css;document.documentElement.append(s);}${source}\nif(!window.__ctlMonaco)throw new Error('Monaco initialization did not expose an editor');}catch(error){window.__ctlMonacoFailed=true;window.__ctlMonacoError=String(error?.stack||error);console.warn('[chatgpt-ctl] Monaco initialization failed; native view retained: '+window.__ctlMonacoError);}};})()`;
  })();
}
