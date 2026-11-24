import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
const source = readFileSync(new URL('../ctl/src/watch.rs', import.meta.url), 'utf8');
test('code ordering is explicit and search retains chronology', () => {
  assert.match(source, /code\.sort_by\(\|a, b\| b\.sequence\.cmp\(&a\.sequence\)/);
  assert.match(source, /then_with\(\|\| b\.number\.cmp\(&a\.number\)\)/);
  const codeFilter = source.slice(source.indexOf('fn filtered_code('), source.indexOf('fn code_search_text('));
  assert.doesNotMatch(codeFilter, /matches\.sort_by/);
});
test('viewer exposes clipboard and editor commands', () => {
  assert.match(source, /KeyCode::Char\('c'\) if m\.tab == Tab::Code => copy_selected_code/);
  assert.match(source, /KeyCode::Char\('e'\) if m\.tab == Tab::Code => edit_selected_code/);
  assert.match(source, /Command::new\("wl-copy"\)/);
  assert.match(source, /terminal::LeaveAlternateScreen/);
  assert.match(source, /terminal::EnterAlternateScreen/);
  assert.match(source, /"c copy   e editor/);
});
