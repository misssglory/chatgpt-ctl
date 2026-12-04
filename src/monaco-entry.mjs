import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js';
import 'monaco-editor/esm/vs/basic-languages/shell/shell.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/sql/sql.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/python/python.contribution.js';
monaco.editor.defineTheme('ctl-black', {base:'vs-dark',inherit:true,rules:[],colors:{'editor.background':'#000000','editorGutter.background':'#000000','editorLineNumber.foreground':'#777777'}});
window.__ctlMonaco = monaco;
