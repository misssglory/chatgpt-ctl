// Python is wrapped in Bash so wcc only needs its existing Bash support.
export function codeExecution(language, source) {
  if (language === 'bash' || language === 'sql') return {language, source};
  if (language !== 'python') throw new Error('Unsupported code language');
  let marker = 'CTL_PYTHON_EOF';
  const lines = new Set(source.split(/\r?\n/));
  while (lines.has(marker)) marker += '_';
  return {language:'bash', source:`python3 - <<'${marker}'\n${source}${source.endsWith('\n')?'':'\n'}${marker}\n`};
}
