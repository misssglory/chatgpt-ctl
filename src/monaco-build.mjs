/** Keep nested Bun AggregateError and esbuild diagnostics readable in logs. */
export function describeMonacoBuildError(error) {
  const lines = [];
  const seen = new Set();
  function visit(value) {
    if (value == null || seen.has(value)) return;
    seen.add(value);
    if (typeof value !== 'object') { lines.push(String(value)); return; }
    const position = value.position || value.location;
    const file = position?.file ? `${position.file}:${position.line ?? '?'}:${position.column ?? '?'}: ` : '';
    const message = value.message || value.text;
    if (message) lines.push(`${file}${value.name && value.name !== 'Error' ? `${value.name}: ` : ''}${message}`);
    else if (!value.errors && !value.logs && !value.cause) lines.push(String(value));
    for (const child of [...(Array.isArray(value.errors) ? value.errors : []), ...(Array.isArray(value.logs) ? value.logs : []), ...(Array.isArray(value.notes) ? value.notes : [])]) visit(child);
    if (value.cause) visit(value.cause);
  }
  visit(error);
  return [...new Set(lines)].join('\n') || 'Unknown build error';
}

/** Try the alternative builder if the preferred one fails, preserving both errors. */
export async function buildMonacoWithFallback(builders) {
  const failures = [];
  for (const [name, build] of builders) {
    try {
      const output = await build();
      if (!output.source?.trim()) throw new Error('JavaScript bundle missing');
      if (!output.css?.trim()) throw new Error('CSS bundle missing');
      return {...output, builder: name, failures};
    } catch (error) {
      failures.push(`${name}: ${describeMonacoBuildError(error)}`);
    }
  }
  throw new Error(`Monaco bundle failed:\n${failures.join('\n\n')}`);
}
