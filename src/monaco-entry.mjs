import {parseJsonTree,projectJsonTree,jsonFoldSet} from "./json-tree.mjs";
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js';
import * as shell from 'monaco-editor/esm/vs/basic-languages/shell/shell.js';
import * as sql from 'monaco-editor/esm/vs/basic-languages/sql/sql.js';
import * as python from 'monaco-editor/esm/vs/basic-languages/python/python.js';
import * as javascript from 'monaco-editor/esm/vs/basic-languages/javascript/javascript.js';
import * as typescript from 'monaco-editor/esm/vs/basic-languages/typescript/typescript.js';
import * as rust from 'monaco-editor/esm/vs/basic-languages/rust/rust.js';
import * as yaml from 'monaco-editor/esm/vs/basic-languages/yaml/yaml.js';
import * as markdown from 'monaco-editor/esm/vs/basic-languages/markdown/markdown.js';
import * as html from 'monaco-editor/esm/vs/basic-languages/html/html.js';
import * as css from 'monaco-editor/esm/vs/basic-languages/css/css.js';
import * as xml from 'monaco-editor/esm/vs/basic-languages/xml/xml.js';
import * as cpp from 'monaco-editor/esm/vs/basic-languages/cpp/cpp.js';
import * as csharp from 'monaco-editor/esm/vs/basic-languages/csharp/csharp.js';
import * as go from 'monaco-editor/esm/vs/basic-languages/go/go.js';
import * as java from 'monaco-editor/esm/vs/basic-languages/java/java.js';
import * as dockerfile from 'monaco-editor/esm/vs/basic-languages/dockerfile/dockerfile.js';
// Register lexical tokenizers synchronously: no runtime dynamic chunks or CDN.
for (const [id, definition] of Object.entries({shell,sql,python,javascript,typescript,rust,yaml,markdown,html,css,xml,cpp,csharp,go,java,dockerfile})) {
  if (!monaco.languages.getLanguages().some(language=>language.id===id)) monaco.languages.register({id});
  monaco.languages.setLanguageConfiguration(id,definition.conf);
  monaco.languages.setMonarchTokensProvider(id,definition.language);
}
// JSON and TOML use lightweight local lexical providers (no worker dependency).
for (const id of ['json','toml']) if(!monaco.languages.getLanguages().some(l=>l.id===id))monaco.languages.register({id});
monaco.languages.setMonarchTokensProvider('json',{tokenizer:{root:[[/"(?:[^"\\]|\\.)*"(?=\s*:)/,'key'],[/"(?:[^"\\]|\\.)*"/,'string'],[/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/,'number'],[/\b(?:true|false|null)\b/,'keyword'],[/[{}\[\],:]/,'delimiter']]}});
monaco.languages.setMonarchTokensProvider('toml',{tokenizer:{root:[[/#.*$/,'comment'],[/^\s*\[.*\]\s*$/,'keyword'],[/"(?:[^"\\]|\\.)*"|'[^']*'/,'string'],[/[\w.-]+(?=\s*=)/,'key'],[/\b(?:true|false)\b/,'keyword'],[/[+-]?\d+(?:\.\d+)?/,'number'],[/[=,\[\]{}]/,'delimiter']]}});
monaco.editor.defineTheme('ctl-black', {base:'vs-dark',inherit:true,rules:[],colors:{'focusBorder':'#00000000','editor.lineHighlightBorder':'#00000000','editor.background':'#00000000','editorGutter.background':'#00000000','editorLineNumber.foreground':'#777777'}});
window.__ctlJsonTree={parseJsonTree,projectJsonTree,jsonFoldSet};
window.__ctlMonaco = monaco;
