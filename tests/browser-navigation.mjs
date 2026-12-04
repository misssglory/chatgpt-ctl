import assert from 'node:assert/strict';
import {normalizedNavigation} from '../src/browser-navigation.mjs';
const config=normalizedNavigation();
assert.equal(config.bindings[0].key,'h');
assert.equal(config.bindings[0].action,'previous');
assert.equal(config.bindings[2].action,'next');
assert.equal(normalizedNavigation({hotkeys:{previous:'off',next:[]}}).bindings.length,0);
assert.equal(normalizedNavigation({enabled:false,rail:false}).enabled,false);
assert.throws(()=>normalizedNavigation({hotkeys:{previous:'Ctrl+H',next:'Control+H'}}),/Conflicting/);
assert.throws(()=>normalizedNavigation({hotkeys:{previous:'Alt+Shift+H'}}),/Conflicting/);
assert.throws(()=>normalizedNavigation({hotkeys:{previous:'H'}}),/Invalid/);
assert.throws(()=>normalizedNavigation({side:'middle'}));
console.log('browser navigation configuration tests passed');

assert.equal(normalizedNavigation().side,'left');
assert.equal(normalizedNavigation({side:'right'}).side,'right');
