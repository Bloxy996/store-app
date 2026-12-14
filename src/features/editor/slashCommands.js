// `/` command menu: type `/` at the start of a line (or after a space) to
// insert a block. CURSOR in a snippet marks where the cursor lands (not `|`,
// which tables need literally).
import { DAILY_NOTES_FOLDER } from '../../lib/vaultConfig.js';

const CURSOR = '\u2038';
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const SLASH_COMMANDS = [
  { label: 'Heading 1', keys: 'h1', text: '# ‸' },
  { label: 'Heading 2', keys: 'h2', text: '## ‸' },
  { label: 'Heading 3', keys: 'h3', text: '### ‸' },
  { label: 'Bulleted list', keys: 'bullet ul', text: '- ‸' },
  { label: 'Numbered list', keys: 'ordered ol', text: '1. ‸' },
  { label: 'Task', keys: 'todo checkbox', text: '- [ ] ‸' },
  { label: 'Quote', keys: 'blockquote', text: '> ‸' },
  { label: 'Callout: note', keys: 'info', text: '> [!note] ‸\n> ' },
  { label: 'Callout: tip', keys: 'hint', text: '> [!tip] ‸\n> ' },
  { label: 'Callout: warning', keys: 'caution', text: '> [!warning] ‸\n> ' },
  { label: 'Callout: danger', keys: 'error', text: '> [!danger] ‸\n> ' },
  { label: 'Code block', keys: 'fence pre', text: '```\n‸\n```' },
  { label: 'Table', keys: 'grid', text: '| ‸ | |\n|---|---|\n| | |' },
  { label: 'Divider', keys: 'hr rule line', text: '---\n‸' },
  { label: 'Toggle', keys: 'collapse fold', text: '+++ ‸\n\n+++' },
  { label: 'Columns (2)', keys: 'layout', text: ':::columns-2\n‸\n:::column\n\n:::' },
  { label: 'Columns (3)', keys: 'layout', text: ':::columns-3\n‸\n:::column\n\n:::column\n\n:::' },
  { label: 'Tabs', keys: 'pages', text: ':::tabs\n:::tab ‸First\n\n:::tab Second\n\n:::' },
  { label: 'Math block', keys: 'katex latex equation', text: '$$\n‸\n$$' },
  { label: 'Inline math', keys: 'katex latex equation', text: '$‸$', inline: true },
  { label: 'Mermaid diagram', keys: 'flowchart graph chart', text: '```mermaid\nflowchart TD\n  A[Start] --> B[‸End]\n```' },
  { label: 'Query block', keys: 'dataview', text: '```query\nTABLE ‸\n```' },
  { label: 'Link to note', keys: 'wikilink', text: '[[‸', inline: true },
  { label: 'Highlight', keys: 'mark', text: '==‸==', inline: true },
  { label: "Today's date", keys: 'date now', text: () => `${todayIso()}‸`, inline: true },
  { label: "Link to today's daily note", keys: 'daily date', text: () => `[[${DAILY_NOTES_FOLDER}/${todayIso()}|${todayIso()}]]‸`, inline: true }
];

function slashCommandSource() {
  return (context) => {
    const m = context.matchBefore(/(?:^|\s)\/[\w ]{0,24}$/);
    if (!m) return null;
    const slashAt = m.from + m.text.indexOf('/');
    const query = m.text.slice(m.text.indexOf('/') + 1).toLowerCase();
    const line = context.state.doc.lineAt(slashAt);
    const lineStart = !context.state.sliceDoc(line.from, slashAt).trim();
    const options = SLASH_COMMANDS.filter((c) => `${c.label} ${c.keys}`.toLowerCase().includes(query)).map((c) => ({
      label: `/${c.label}`,
      type: 'keyword',
      apply: (view, completion, from, to) => {
        const raw = typeof c.text === 'function' ? c.text() : c.text;
        // A block typed mid-line starts on its own line.
        const text = (c.inline || lineStart ? '' : '\n') + raw;
        const mark = text.indexOf(CURSOR);
        const insert = mark === -1 ? text : text.slice(0, mark) + text.slice(mark + 1);
        view.dispatch({
          changes: { from: slashAt, to, insert },
          selection: { anchor: slashAt + (mark === -1 ? insert.length : mark) },
          scrollIntoView: true
        });
      }
    }));
    if (!options.length) return null;
    return { from: slashAt, options, filter: false };
  };
}

export { slashCommandSource, todayIso };
