import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js';
import * as shell from 'monaco-editor/esm/vs/basic-languages/shell/shell.js';
import * as sql from 'monaco-editor/esm/vs/basic-languages/sql/sql.js';
import * as python from 'monaco-editor/esm/vs/basic-languages/python/python.js';
// Register lexical tokenizers synchronously: no runtime dynamic chunks or CDN.
for (const [id, definition] of Object.entries({shell,sql,python})) {
  if (!monaco.languages.getLanguages().some(language=>language.id===id)) monaco.languages.register({id});
  monaco.languages.setLanguageConfiguration(id,definition.conf);
  monaco.languages.setMonarchTokensProvider(id,definition.language);
}
monaco.editor.defineTheme('ctl-black', {base:'vs-dark',inherit:true,rules:[],colors:{'editor.background':'#000000','editorGutter.background':'#000000','editorLineNumber.foreground':'#777777'}});
window.__ctlMonaco = monaco;
