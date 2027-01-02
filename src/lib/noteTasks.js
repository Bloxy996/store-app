// Markdown checkbox tasks (`- [ ]` / `- [x]`) inside notes. One parser is
// shared by reading view, the cross-note Tasks page and tests; fenced code
// and frontmatter are skipped so examples do not become real tasks.

const TASK_RE = /^(\s*[-*+]\s+\[)( |x|X)(\])(?:(\s+)(.*))?$/;

function taskLine(rawLine) {
  const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
  const m = TASK_RE.exec(line);
  if (!m) return null;
  return {
    prefix: m[1],
    checked: m[2].toLowerCase() === 'x',
    suffix: m[3] + (m[4] || ''),
    text: m[5] || '',
    markAt: m[1].length
  };
}

function frontmatterEndLine(lines) {
  if (lines[0] !== '---') return -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') return i;
  }
  return -1;
}

// Returns tasks in document order: { lineIndex, checked, text, indent, raw }.
function parseNoteTasks(content) {
  const lines = String(content || '').split('\n');
  const fmEnd = frontmatterEndLine(lines);
  let fenced = false;
  const out = [];
  lines.forEach((line, lineIndex) => {
    if (/^```/.test(line.trim())) {
      fenced = !fenced;
      return;
    }
    if (fenced || lineIndex <= fmEnd) return;
    const task = taskLine(line);
    if (!task) return;
    out.push({
      lineIndex,
      checked: task.checked,
      text: task.text.trim(),
      indent: /^\s*/.exec(line)[0].replace(/\t/g, '  ').length,
      raw: line
    });
  });
  return out;
}

// Flips the checkbox on zero-based `lineIndex` (or sets it to `checked` when
// given). Returns the original string unchanged when that line is not a task.
function toggleMarkdownTask(content, lineIndex, checked) {
  const lines = String(content || '').split('\n');
  const line = lines[lineIndex];
  const hadCr = line?.endsWith('\r') || false;
  const task = line == null ? null : taskLine(line);
  if (!task) return String(content || '');
  const nextChecked = checked == null ? !task.checked : !!checked;
  if (nextChecked === task.checked) return String(content || '');
  lines[lineIndex] = `${task.prefix}${nextChecked ? 'x' : ' '}${task.suffix}${task.text}${hadCr ? '\r' : ''}`;
  return lines.join('\n');
}

// Character span of the checkbox marker (`[ ]`/`[x]`) in a task line, as
// offsets from the line start; null for any other line.
function taskCheckboxSpan(line) {
  const task = taskLine(line);
  if (!task) return null;
  return { from: task.markAt - 1, to: task.markAt + 2, checked: task.checked };
}

export { parseNoteTasks, toggleMarkdownTask, taskCheckboxSpan };
