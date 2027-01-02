import assert from 'node:assert/strict';
import { normalizedChatTheme, chatThemeCss } from '../src/browser-theme.mjs';
const old = {enabled:true,question_border:'#123456',composer_opacity:.5,edge_margin:12};
const tree = {enabled:true,user_message:{border:'#123456'},composer:{opacity:.5},layout:{edge_margin:12}};
assert.deepEqual(normalizedChatTheme(old),normalizedChatTheme(tree));
const customized = {...tree,composer:{background:'#112233',border:'#abcdef',opacity:.25,blur:4},code:{bash:{border:'#998877'}},hook:{status:{running:'#ffaa00'},log:{opacity:.4}}};
const t=normalizedChatTheme(customized);
assert.equal(t.code.bash_border,'#998877');assert.equal(t.hook.running,'#ffaa00');assert.equal(t.hook.opacity,.4);
assert.match(chatThemeCss(customized),/#112233 25%/);assert.match(chatThemeCss(customized),/#abcdef/);assert.match(chatThemeCss(customized),/blur\(4px\)/);
assert.equal(normalizedChatTheme({...old,user_message:{border:'#abcdef'}}).composer_border,'#abcdef');
assert.throws(()=>normalizedChatTheme({hook:{log:{opacity:2}}}));assert.throws(()=>normalizedChatTheme({code:{bash:{border:'red'}}}));
assert.equal(chatThemeCss({enabled:false}),'');
console.log('browser theme regression tests passed');
assert.equal(normalizedChatTheme().code.python_border,'#e5c34b');
assert.equal(normalizedChatTheme({code:{python:{border:'#123456'}}}).code.python_border,'#123456');
assert.throws(()=>normalizedChatTheme({code:{python:{border:'yellow'}}}));

assert.equal(normalizedChatTheme().code.monaco,true);
assert.equal(normalizedChatTheme({code:{monaco:false}}).code.monaco,false);
assert.throws(()=>normalizedChatTheme({code:{monaco:'true'}}),/monaco must be boolean/);

assert.equal(normalizedChatTheme().code.monaco_other,true);
assert.equal(normalizedChatTheme({code:{monaco:false}}).code.monaco_other,true);
assert.equal(normalizedChatTheme({code:{other:{monaco:false,border:'#123456'}}}).code.other_border,'#123456');
assert.equal(normalizedChatTheme({code:{other:{monaco:false}}}).code.monaco,true);
assert.throws(()=>normalizedChatTheme({code:{other:{monaco:'true'}}}),/other.monaco must be boolean/);
assert.equal(normalizedChatTheme().cursor_glow,true);
assert.equal(normalizedChatTheme({cursor_glow:false}).cursor_glow,false);
assert.throws(()=>normalizedChatTheme({cursor_glow:'yes'}),/cursor_glow must be boolean/);
assert.match(chatThemeCss({enabled:true}),/--ctl-cursor-glow-enabled: 1/);
assert.doesNotMatch(chatThemeCss({enabled:true,cursor_glow:false}),/--ctl-cursor-glow-enabled/);
assert.match(chatThemeCss({enabled:true}),/--thread-composer-bottom-inset: 0px/);

assert.equal(normalizedChatTheme().question_border,'#ffffff');
assert.equal(normalizedChatTheme().question_text_accent,false);
assert.equal(normalizedChatTheme({user_message:{text_accent:true}}).question_text_accent,true);
assert.throws(()=>normalizedChatTheme({user_message:{text_accent:'yes'}}));

assert.equal(normalizedChatTheme().opacity,.3);
assert.equal(normalizedChatTheme().composer_opacity,.3);
assert.equal(normalizedChatTheme().code.opacity,.3);
assert.equal(normalizedChatTheme().hook.opacity,.3);
assert.equal(normalizedChatTheme({opacity:.42}).hook.opacity,.42);
assert.equal(normalizedChatTheme({opacity:.42,composer:{opacity:.5}}).composer_opacity,.5);
assert.throws(()=>normalizedChatTheme({opacity:1.1}));
