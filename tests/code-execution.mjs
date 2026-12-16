import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {codeExecution} from '../src/code-execution.mjs';
assert.deepEqual(codeExecution('sql','SELECT 1;'),{language:'sql',source:'SELECT 1;'});
assert.deepEqual(codeExecution('bash','echo hi'),{language:'bash',source:'echo hi'});
const source = 'print("$HOME `echo nope` $(echo nope)")\nprint("""\nCTL_PYTHON_EOF\n""")';
const cmd = codeExecution('python',source);
assert.equal(cmd.language,'bash');
const result = spawnSync('bash',[],{input:cmd.source,encoding:'utf8'});
assert.equal(result.status,0,result.stderr);
assert.match(result.stdout,/\$HOME `echo nope` \$\(echo nope\)/);
assert.match(result.stdout,/CTL_PYTHON_EOF/);
const failed=spawnSync('bash',[],{input:codeExecution('python','import sys; print("err",file=sys.stderr); sys.exit(7)').source,encoding:'utf8'});
assert.equal(failed.status,7);assert.equal(failed.stderr,'err\n');
assert.throws(()=>codeExecution('ruby','puts 1'));
console.log('code execution wrapper tests passed');

// A persistent SQL command must pass arbitrary arguments and SQL literally.
const {sqlSessionCommand}=await import('../src/code-execution.mjs');
assert.throws(()=>sqlSessionCommand(['wcc'],'SELECT 1;','bad;marker'));
const target="db $(echo BAD)'`echo BAD`";
const sqlText="SELECT '$HOME';\nCTL_SQL_TEST\nSELECT '`echo BAD`';";
const script=sqlSessionCommand(['wcc',target],sqlText,'CTL_SQL_TEST');
const parsed=spawnSync('bash',[],{input:'wcc(){ printf "%s\\n" "$@"; cat; }\n'+script,encoding:'utf8'});
assert.equal(parsed.status,0,parsed.stderr);
assert.equal(parsed.stdout,target+'\n'+sqlText+'\n');
console.log('SQL shell quoting tests passed');
