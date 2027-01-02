import React, { useState } from 'react';

import { AmbiguousLink, ImageEmbed, VectorEmbed } from '../components/LinkEmbeds.jsx';
import { IconAlertTriangle, IconCheck, IconChevronDown, IconChevronRight, IconHelp, IconInfo, IconPlus, IconX } from '../components/icons.jsx';
import { AudioEmbed, FileChip, VideoEmbed } from '../features/assets/AssetPane.jsx';
import { QueryBlock } from '../features/query/QueryBlock.jsx';
import { MathView, MermaidBlock } from '../components/RichBlocks.jsx';
import { resolveLinkTarget } from './linkGraph.js';
import { opensInEditorPane } from './vaultConfig.js';


// A finished fenced code block: live query, Mermaid diagram, or plain code.
function renderCodeBlock(lang, code, key, handlers, linkIndex) {
  if (lang === 'query' || lang === 'dataview') return <QueryBlock key={key} raw={code} handlers={handlers} linkIndex={linkIndex} />;
  if (lang === 'mermaid') return <MermaidBlock key={key} code={code} />;
  if (lang === 'math' || lang === 'latex') return <MathView key={key} tex={code} block />;
  return (
    <pre key={key}>
      <code>{code}</code>
    </pre>
  );
}

// ---------------------------------------------------------------------------
// Minimal markdown + wikilink + tag renderer (no external markdown dependency)
// ---------------------------------------------------------------------------
function renderInline(text, keyPrefix, handlers, linkIndex) {
  const nodes = [];
  // Group 7 (bold __), 8 (highlight ==), 9 (underline ++), 10 (strike ~~),
  // 11 (italic _) round out the inline marks the editor already dims —
  // reading view used to silently drop all five, so `==text==`, `++text++`,
  // `~~text~~`, `__text__`, and `_text_` rendered as bare punctuation
  // instead of styled text.
  const re =
    /(!?\[\[[^[\]]+\]\])|(\*\*[^*]+\*\*)|(`[^`]+`)|(\[[^[\]]+\]\([^()\s]+\))|(\*[^*\s][^*]*\*)|((?:^|[\s(])#[A-Za-z][A-Za-z0-9_\-/]*)|(__[^_]+__)|(==[^=]+==)|(\+\+[^+]+\+\+)|(~~[^~]+~~)|(_[^_\s][^_]*_)|(\$(?!\s)[^$\n]+?(?<!\s)\$(?!\d))/g;
  let lastIndex = 0;
  let match;
  let i = 0;
  while ((match = re.exec(text)) !== null) {
    let token = match[0];
    let tokenStart = match.index;
    // The tag alternative captures an optional leading space/paren so the
    // word-boundary check works without lookbehind edge cases — push that
    // leading character back out as plain text before handling the tag.
    if (match[6]) {
      const tagToken = match[6];
      const lead = /^[\s(]/.test(tagToken) ? tagToken[0] : '';
      if (lead) {
        if (tokenStart > lastIndex) nodes.push(text.slice(lastIndex, tokenStart));
        nodes.push(lead);
        lastIndex = tokenStart + lead.length;
        tokenStart = lastIndex;
        token = tagToken.slice(lead.length);
      }
    }
    if (tokenStart > lastIndex) nodes.push(text.slice(lastIndex, tokenStart));
    const key = `${keyPrefix}-${i++}`;
    if (match[12]) {
      nodes.push(<MathView key={key} tex={token.slice(1, -1)} />);
    } else if (token.startsWith('[[') || token.startsWith('![[')) {
      const core = token.startsWith('!') ? token.slice(1) : token;
      const inner = core.slice(2, -2);
      const [rawTargetAndHeading, rawAlias] = inner.split('|');
      const hashIdx = rawTargetAndHeading.indexOf('#');
      const rawTarget = (hashIdx === -1 ? rawTargetAndHeading : rawTargetAndHeading.slice(0, hashIdx)).trim();
      // For a database target, `#Row Title` is a deep link to that specific
      // row (see DatabaseView's initialRowTarget) — same `[[Target#frag]]`
      // syntax as a heading link, just resolved by DatabaseView instead of
      // by a heading id. Ignored for every other file kind.
      const rowTarget = hashIdx === -1 ? null : rawTargetAndHeading.slice(hashIdx + 1).trim() || null;
      const label = (rawAlias || rawTargetAndHeading).trim();
      const resolution = resolveLinkTarget(rawTarget, linkIndex);

      if (resolution.status === 'resolved' && resolution.file.kind === 'image') {
        nodes.push(
          <ImageEmbed
            key={key}
            token={handlers.token}
            fileId={resolution.file.id}
            name={resolution.file.name}
            caption={rawAlias ? label : null}
            onOpen={() => handlers.onOpenAsset(resolution.file)}
          />
        );
      } else if (resolution.status === 'resolved' && resolution.file.kind === 'vector' && token.startsWith('!')) {
        // Only the `!` form embeds a drawing; a plain [[drawing.vec]] stays
        // a link, since a drawing is as often referred to as shown.
        nodes.push(
          <VectorEmbed
            key={key}
            token={handlers.token}
            file={resolution.file}
            caption={rawAlias ? label : null}
            getOpenContent={handlers.getOpenContent}
            onEdit={() => handlers.onOpenById(resolution.file.id)}
          />
        );
      } else if (resolution.status === 'resolved' && resolution.file.kind === 'video') {
        nodes.push(
          <VideoEmbed key={key} token={handlers.token} fileId={resolution.file.id} name={resolution.file.name} />
        );
      } else if (resolution.status === 'resolved' && resolution.file.kind === 'audio') {
        nodes.push(
          <AudioEmbed key={key} token={handlers.token} fileId={resolution.file.id} name={resolution.file.name} />
        );
      } else if (resolution.status === 'resolved' && resolution.file.kind === 'file') {
        nodes.push(
          <FileChip
            key={key}
            name={resolution.file.name}
            label={rawAlias ? label : null}
            onOpen={() => handlers.onOpenAsset(resolution.file)}
          />
        );
      } else if (resolution.status === 'resolved') {
        nodes.push(
          <span
            key={key}
            className="wikilink"
            onClick={() => handlers.onOpenById(resolution.file.id, rowTarget ? { rowTarget } : undefined)}
            title={rowTarget ? `Open ${resolution.file.baseName} \u2192 ${rowTarget}` : `Open ${resolution.file.baseName}`}
          >
            {label}
          </span>
        );
      } else if (resolution.status === 'ambiguous') {
        nodes.push(
          <AmbiguousLink
            key={key}
            label={label}
            candidates={resolution.candidates}
            onPick={(file) => (opensInEditorPane(file.kind) ? handlers.onOpenById(file.id) : handlers.onOpenAsset(file))}
          />
        );
      } else if (resolution.isAsset) {
        nodes.push(
          <span key={key} className="wikilink wikilink-missing-image" title={`File not found: ${rawTarget}`}>
            {rawTarget}
          </span>
        );
      } else {
        nodes.push(
          <span
            key={key}
            className="wikilink wikilink-new"
            onClick={() => handlers.onCreateOrOpenByName(rawTarget)}
            title={`Create "${rawTarget}"`}
          >
            {label}
          </span>
        );
      }
    } else if (token.startsWith('**') || token.startsWith('__')) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('`')) {
      nodes.push(<code key={key}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith('[')) {
      const m = token.match(/^\[([^[\]]+)\]\(([^()\s]+)\)$/);
      nodes.push(
        <a key={key} href={m[2]} target="_blank" rel="noreferrer">
          {m[1]}
        </a>
      );
    } else if (token.startsWith('==')) {
      nodes.push(
        <mark key={key} className="md-highlight">
          {token.slice(2, -2)}
        </mark>
      );
    } else if (token.startsWith('++')) {
      nodes.push(<u key={key}>{token.slice(2, -2)}</u>);
    } else if (token.startsWith('~~')) {
      nodes.push(<del key={key}>{token.slice(2, -2)}</del>);
    } else if (token.startsWith('#')) {
      const tagName = token.slice(1);
      nodes.push(
        <span
          key={key}
          className="tag-chip"
          onClick={() => handlers.onOpenTag && handlers.onOpenTag(tagName)}
          title={`Search #${tagName}`}
        >
          #{tagName}
        </span>
      );
    } else if (token.startsWith('*')) {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith('_')) {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>);
    }
    lastIndex = tokenStart + token.length;
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
}


// Cell splitter/detector for GFM-style pipe tables: `| a | b |` rows plus a
// `| --- | :--: |` alignment row directly under the header.
function splitTableRow(line) {
  let l = line.trim();
  if (l.startsWith('|')) l = l.slice(1);
  if (l.endsWith('|')) l = l.slice(0, -1);
  return l.split('|').map((c) => c.trim());
}

function isTableSeparatorRow(line) {
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{1,}:?$/.test(c));
}

function tableColAlign(cell) {
  if (!cell) return null;
  const left = cell.startsWith(':');
  const right = cell.endsWith(':');
  if (left && right) return 'center';
  if (right) return 'right';
  if (left) return 'left';
  return null;
}


// Obsidian-style callout icon per `[!type]`. Unrecognized types still
// render fine — they just fall back to the plain info glyph.
const CALLOUT_ICONS = {
  note: IconInfo,
  info: IconInfo,
  abstract: IconInfo,
  summary: IconInfo,
  tip: IconCheck,
  hint: IconCheck,
  success: IconCheck,
  check: IconCheck,
  done: IconCheck,
  question: IconHelp,
  help: IconHelp,
  faq: IconHelp,
  warning: IconAlertTriangle,
  caution: IconAlertTriangle,
  attention: IconAlertTriangle,
  danger: IconAlertTriangle,
  error: IconAlertTriangle,
  failure: IconAlertTriangle,
  bug: IconAlertTriangle,
  quote: IconInfo,
  example: IconInfo
};


// A `> [!type] Title` blockquote — Obsidian's callout syntax. `lines` are
// the remaining (already `>`-stripped) lines of the same blockquote, which
// render as nested markdown so lists/links/etc still work inside a callout.
function Callout({ type, title, lines, handlers, linkIndex, keyBase }) {
  const Icon = CALLOUT_ICONS[type] || IconInfo;
  return (
    <div className={`callout callout-${type}`}>
      <div className="callout-title">
        <Icon size={15} className="callout-icon" />
        <span>{renderInline(title, `${keyBase}t`, handlers, linkIndex)}</span>
      </div>
      {lines.length > 0 && <div className="callout-body">{renderMarkdownBlocks(lines.join('\n'), handlers, linkIndex, keyBase, null, lines.map(() => null))}</div>}
    </div>
  );
}


// A Notion-style in-note tab block: `:::tabs` ... one or more `:::tab Name`
// sections ... `:::`. Unlike columns/toggles this block is mutable from
// reading view (add/rename/delete tabs), so it round-trips through a
// parse/serialize pair rather than only ever being read.
function parseTabsBlock(innerLines, innerLineMap = null) {
  const tabs = [];
  let current = null;
  innerLines.forEach((l, lineNo) => {
    const m = l.match(/^:::tab\s+(.*)$/);
    if (m) {
      current = { name: m[1].trim() || `Tab ${tabs.length + 1}`, lines: [], lineNos: [] };
      tabs.push(current);
    } else if (current) {
      current.lines.push(l);
      current.lineNos.push(innerLineMap ? innerLineMap[lineNo] : lineNo);
    }
    // Any lines before the first `:::tab` marker are stray/preamble and
    // dropped, same as columns silently drops content before the first
    // `:::column` marker.
  });
  if (!tabs.length) tabs.push({ name: 'Tab 1', lines: innerLines.slice(), lineNos: innerLines.map((_, i) => (innerLineMap ? innerLineMap[i] : i)) });
  return tabs;
}

function serializeTabsBlock(tabs) {
  const body = tabs.map((t) => `:::tab ${t.name}\n${t.lines.join('\n')}`).join('\n');
  return `:::tabs\n${body}\n:::`;
}


// Renders a parsed tabs block plus its own tab bar. `rawBlockText` is this
// block's exact source text (from the opening `:::tabs` line to the closing
// `:::` line, inclusive) — edits are applied by asking `handlers.onMutateBlock`
// to swap that exact substring for a freshly-serialized one, so this
// component never needs to know its own position in the wider document.
function TabsBlockView({ tabs, rawBlockText, handlers, linkIndex, foldState, keyBase }) {
  const [active, setActive] = useState(0);
  const safeActive = Math.min(active, tabs.length - 1);
  const [renamingIdx, setRenamingIdx] = useState(null);
  const [draft, setDraft] = useState('');

  const commit = (newTabs, newActive) => {
    handlers.onMutateBlock?.(rawBlockText, serializeTabsBlock(newTabs));
    if (newActive !== undefined) setActive(newActive);
  };

  const addTab = () => {
    const newTabs = [...tabs, { name: `Tab ${tabs.length + 1}`, lines: [''] }];
    commit(newTabs, newTabs.length - 1);
  };

  const deleteTab = (i) => {
    if (tabs.length <= 1) return;
    const newTabs = tabs.filter((_, idx) => idx !== i);
    let newActive = safeActive;
    if (i === safeActive) newActive = Math.max(0, i - 1);
    else if (i < safeActive) newActive = safeActive - 1;
    commit(newTabs, newActive);
  };

  const renameTab = (i, name) => {
    const trimmed = name.trim();
    if (!trimmed || trimmed === tabs[i].name) return;
    commit(tabs.map((t, idx) => (idx === i ? { ...t, name: trimmed } : t)));
  };

  return (
    <div className="tabs-block">
      <div className="tabs-block-bar">
        {tabs.map((t, i) => (
          <div
            key={i}
            className={`tabs-block-tab ${i === safeActive ? 'active' : ''}`}
            onClick={() => setActive(i)}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setRenamingIdx(i);
              setDraft(t.name);
            }}
          >
            {renamingIdx === i ? (
              <input
                className="tabs-block-rename-input"
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                onBlur={() => {
                  setRenamingIdx(null);
                  renameTab(i, draft);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                  if (e.key === 'Escape') setRenamingIdx(null);
                }}
              />
            ) : (
              <span className="tabs-block-tab-label">{t.name}</span>
            )}
            {tabs.length > 1 && (
              <button
                className="tabs-block-tab-close"
                title="Delete tab"
                onClick={(e) => {
                  e.stopPropagation();
                  deleteTab(i);
                }}
              >
                <IconX size={11} />
              </button>
            )}
          </div>
        ))}
        <button className="tabs-block-add" title="Add tab" onClick={addTab}>
          <IconPlus size={13} />
        </button>
      </div>
      <div className="tabs-block-body">
        {renderMarkdownBlocks((tabs[safeActive]?.lines || []).join('\n'), handlers, linkIndex, `${keyBase}-${safeActive}-`, foldState, tabs[safeActive]?.lineNos)}
      </div>
    </div>
  );
}


// `foldState` (optional) enables Obsidian-style heading fold/collapse in
// reading view: { collapsed: Set<headingId>, onToggle: (headingId) => void,
// collapsedToggles: Set<toggleId>, onToggleToggle: (toggleId) => void }.
// Headings whose id is in `collapsed` render with their content (down to the
// next heading of equal-or-shallower level) hidden. Purely a reading-view
// affordance — the underlying markdown/content is never mutated, so it's
// safe to leave out entirely (edit mode, or any caller that omits
// foldState) and get the old unfolded behavior (toggle blocks default open
// when there's no state to remember a collapse).
function renderMarkdownBlocks(content, handlers, linkIndex, keyBase = '', foldState = null, lineMap = null) {
  const lines = content.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
  const sourceLineNos = lineMap || lines.map((_, i) => i);
  const blocks = [];
  let listBuffer = [];
  let codeBuffer = null;
  let codeLang = null;
  let quoteBuffer = [];
  // While set, we're inside a collapsed heading's section: everything is
  // parsed (to keep fence/list state consistent) but nothing is pushed to
  // `blocks`, until a heading at this level or shallower closes it.
  let hiddenUntilLevel = null;
  // Index of the last line already consumed by a multi-line block (table,
  // toggle, columns) that scanned ahead — lines up to and including this
  // index are skipped by the main loop.
  let skipUntil = -1;

  // Nests list items (and task items) by indent depth, so a sub-bullet
  // typed at a deeper indent in the editor renders as an actual nested
  // <ul>/<ol> here instead of the old flat single-level list. 2 leading
  // space-equivalents (a tab counts as 2) = one level, matching the
  // indent/outdent unit in cmIndent.js.
  const indentLevel = (text) => {
    const raw = /^[ \t]*/.exec(text)[0];
    return Math.floor(raw.replace(/\t/g, '  ').length / 2);
  };

  const buildListTree = (items) => {
    const root = { indent: -1, children: [] };
    const stack = [root];
    for (const item of items) {
      while (stack.length > 1 && stack[stack.length - 1].indent >= item.indent) stack.pop();
      const node = { ...item, children: [] };
      stack[stack.length - 1].children.push(node);
      stack.push(node);
    }
    return root.children;
  };

  const renderListNodes = (nodes, keyBase2) => {
    // Group consecutive same-tag siblings into one <ul>/<ol> — a run of
    // '-' items and a run of '1.' items at the same level become separate
    // lists, same as CommonMark.
    const groups = [];
    for (const n of nodes) {
      const tag = n.type === 'ol' || n.type === 'letter' ? 'ol' : 'ul';
      const last = groups[groups.length - 1];
      if (last && last.tag === tag) last.nodes.push(n);
      else groups.push({ tag, nodes: [n] });
    }
    return groups.map((g, gi) => (
      // For ol/letter groups the marker text comes verbatim from the
      // source line (so "01)", "02)" leading zeros and "a)"/"A." letter
      // case are preserved exactly, rather than being re-numbered by the
      // browser's native <ol> counter), so native numbering is turned off
      // and the marker is rendered explicitly instead.
      <g.tag key={`${keyBase2}-g${gi}`} style={g.tag === 'ol' ? { listStyle: 'none', paddingLeft: '1.4em' } : undefined}>
        {g.nodes.map((n, ni) => {
          const itemKey = `${keyBase2}-g${gi}-${ni}`;
          return (
            <li key={ni} className={n.type === 'task' ? 'task-line-item' : undefined}>
              {n.marker && <span className="list-marker">{n.marker}</span>}
              {n.type === 'task' ? (
                <label className="task-line">
                  <input
                    type="checkbox"
                    checked={n.checked}
                    readOnly={!handlers.onToggleTask || n.lineIndex == null}
                    onChange={() => handlers.onToggleTask?.(n.lineIndex)}
                  />
                  <span className={n.checked ? 'task-done' : ''}>{renderInline(n.text, itemKey, handlers, linkIndex)}</span>
                </label>
              ) : (
                renderInline(n.text, itemKey, handlers, linkIndex)
              )}
              {n.children.length > 0 && renderListNodes(n.children, itemKey)}
            </li>
          );
        })}
      </g.tag>
    ));
  };

  const flushList = () => {
    if (!listBuffer.length) return;
    blocks.push(
      <React.Fragment key={`${keyBase}list-${blocks.length}`}>
        {renderListNodes(buildListTree(listBuffer), `${keyBase}list-${blocks.length}`)}
      </React.Fragment>
    );
    listBuffer = [];
  };

  const flushQuote = () => {
    if (!quoteBuffer.length) return;
    const calloutMatch = quoteBuffer[0].match(/^\[!([a-zA-Z]+)\]([+-]?)\s*(.*)$/);
    if (calloutMatch) {
      const type = calloutMatch[1].toLowerCase();
      const titleText = calloutMatch[3].trim() || type.charAt(0).toUpperCase() + type.slice(1);
      const key = `${keyBase}callout-${blocks.length}-`;
      blocks.push(
        <Callout
          key={key}
          type={type}
          title={titleText}
          lines={quoteBuffer.slice(1)}
          handlers={handlers}
          linkIndex={linkIndex}
          keyBase={key}
        />
      );
    } else {
      blocks.push(
        <blockquote key={`${keyBase}q-${blocks.length}`}>
          {quoteBuffer.map((l, i) => (
            <p key={i}>{renderInline(l, `${keyBase}q-${blocks.length}-${i}`, handlers, linkIndex)}</p>
          ))}
        </blockquote>
      );
    }
    quoteBuffer = [];
  };

  lines.forEach((line, idx) => {
    if (idx <= skipUntil) return;
    if (codeBuffer !== null) {
      if (/^```/.test(line.trim())) {
        if (hiddenUntilLevel === null) {
          blocks.push(renderCodeBlock(codeLang, codeBuffer.join('\n'), `${keyBase}code-${idx}`, handlers, linkIndex));
        }
        codeBuffer = null;
        codeLang = null;
      } else {
        codeBuffer.push(line);
      }
      return;
    }
    const fence = /^```/.test(line.trim());
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    const quote = line.match(/^>\s?(.*)$/);
    const ul = line.match(/^\s*[-*+]\s+(.*)$/);
    const ol = line.match(/^\s*(\d+)([.)])\s+(.*)$/);
    const letterList = !ol && line.match(/^\s*([A-Za-z])([.)])\s+(.*)$/);
    const hr = /^(-{3,}|\*{3,})$/.test(line.trim());
    const taskUl = line.match(/^\s*[-*+]\s+\[( |x|X)\](?:\s+(.*))?$/);
    const toggleOpen = line.match(/^\+\+\+\s?(.*)$/);
    const columnsOpen = line.trim().match(/^:::columns-([234])\s*$/);
    const tabsOpen = line.trim().match(/^:::tabs\s*$/);
    const isTableStart =
      !fence &&
      !heading &&
      !hr &&
      line.includes('|') &&
      line.trim() !== '' &&
      idx + 1 < lines.length &&
      isTableSeparatorRow(lines[idx + 1]);

    if (heading) {
      const level = Math.min(heading[1].length, 6);
      if (hiddenUntilLevel !== null) {
        if (level <= hiddenUntilLevel) {
          hiddenUntilLevel = null;
        } else {
          // Nested inside a collapsed ancestor — stays hidden entirely.
          return;
        }
      }
      flushList();
      flushQuote();
      const headingId = heading[2].trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const fullId = `${keyBase}${headingId}`;
      const isCollapsed = !!foldState?.collapsed?.has(fullId);
      blocks.push(
        React.createElement(
          `h${level}`,
          { key: `${keyBase}h-${idx}`, id: fullId },
          foldState && (
            <span
              className={`heading-fold-toggle ${isCollapsed ? 'collapsed' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                foldState.onToggle(fullId);
              }}
              role="button"
              aria-label={isCollapsed ? 'Expand section' : 'Collapse section'}
            >
              <IconChevronDown size={12} />
            </span>
          ),
          renderInline(heading[2], `${keyBase}h-${idx}`, handlers, linkIndex)
        )
      );
      if (isCollapsed) hiddenUntilLevel = level;
      return;
    }

    if (hiddenUntilLevel !== null) {
      // Inside a collapsed section: still track fence-open so line
      // interpretation downstream (once we exit) stays correct, but don't
      // render anything.
      if (fence) {
        codeBuffer = [];
        codeLang = line.trim().slice(3).trim().toLowerCase();
      }
      return;
    }

    if (toggleOpen) {
      flushList();
      flushQuote();
      let j = idx + 1;
      while (j < lines.length && lines[j].trim() !== '+++') j++;
      const innerLines = lines.slice(idx + 1, j);
      const toggleId = `${keyBase}toggle-${idx}`;
      const isCollapsed = !!foldState?.collapsedToggles?.has(toggleId);
      blocks.push(
        <div className={`toggle-block ${isCollapsed ? 'collapsed' : ''}`} key={toggleId}>
          <div
            className="toggle-header"
            onClick={() => foldState?.onToggleToggle?.(toggleId)}
            role="button"
            aria-label={isCollapsed ? 'Expand toggle' : 'Collapse toggle'}
          >
            <span className="toggle-caret">
              <IconChevronRight size={12} />
            </span>
            <span className="toggle-title">
              {renderInline(toggleOpen[1] || 'Toggle', `${toggleId}-t`, handlers, linkIndex)}
            </span>
          </div>
          {!isCollapsed && (
            <div className="toggle-body">{renderMarkdownBlocks(innerLines.join('\n'), handlers, linkIndex, `${toggleId}-`, foldState, sourceLineNos.slice(idx + 1, j))}</div>
          )}
        </div>
      );
      skipUntil = j;
      return;
    }

    if (columnsOpen) {
      flushList();
      flushQuote();
      const colCount = parseInt(columnsOpen[1], 10);
      let j = idx + 1;
      while (j < lines.length && lines[j].trim() !== ':::') j++;
      const innerLines = lines.slice(idx + 1, j);
      const chunks = [];
      let current = [];
      let currentMap = [];
      innerLines.forEach((l, li) => {
        if (l.trim() === ':::column') {
          chunks.push({ lines: current, lineNos: currentMap });
          current = [];
          currentMap = [];
        } else {
          current.push(l);
          currentMap.push(sourceLineNos[idx + 1 + li]);
        }
      });
      chunks.push({ lines: current, lineNos: currentMap });
      const colsKey = `${keyBase}cols-${idx}`;
      blocks.push(
        <div className="md-columns" style={{ '--col-count': colCount }} key={colsKey}>
          {chunks.map((chunk, ci) => (
            <div className="md-column" key={`${colsKey}-${ci}`}>
              {renderMarkdownBlocks(chunk.lines.join('\n'), handlers, linkIndex, `${colsKey}-${ci}-`, foldState, chunk.lineNos)}
            </div>
          ))}
        </div>
      );
      skipUntil = j;
      return;
    }

    if (tabsOpen) {
      flushList();
      flushQuote();
      let j = idx + 1;
      while (j < lines.length && lines[j].trim() !== ':::') j++;
      const innerLines = lines.slice(idx + 1, j);
      const rawBlockText = lines.slice(idx, Math.min(j + 1, lines.length)).join('\n');
      const tabsKey = `${keyBase}tabs-${idx}`;
      blocks.push(
        <TabsBlockView
          key={tabsKey}
          keyBase={tabsKey}
          tabs={parseTabsBlock(innerLines, sourceLineNos.slice(idx + 1, j))}
          rawBlockText={rawBlockText}
          handlers={handlers}
          linkIndex={linkIndex}
          foldState={foldState}
        />
      );
      skipUntil = j;
      return;
    }

    if (isTableStart) {
      flushList();
      flushQuote();
      const headerCells = splitTableRow(line);
      const aligns = splitTableRow(lines[idx + 1]).map(tableColAlign);
      let j = idx + 2;
      const bodyRows = [];
      while (j < lines.length && lines[j].includes('|') && lines[j].trim() !== '') {
        bodyRows.push(splitTableRow(lines[j]));
        j++;
      }
      const tKey = `${keyBase}table-${idx}`;
      blocks.push(
        <table className="md-table" key={tKey}>
          <thead>
            <tr>
              {headerCells.map((c, ci) => (
                <th key={ci} style={aligns[ci] ? { textAlign: aligns[ci] } : undefined}>
                  {renderInline(c, `${tKey}-h-${ci}`, handlers, linkIndex)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {bodyRows.map((row, ri) => (
              <tr key={ri}>
                {row.map((c, ci) => (
                  <td key={ci} style={aligns[ci] ? { textAlign: aligns[ci] } : undefined}>
                    {renderInline(c, `${tKey}-${ri}-${ci}`, handlers, linkIndex)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
      skipUntil = j - 1;
      return;
    }

    // `$$ ... $$` display math, on one line or spanning lines up to the
    // closing `$$`.
    if (!fence && line.trim().startsWith('$$')) {
      let j = idx;
      let tex = line.trim().slice(2);
      if (tex.trim().endsWith('$$') && tex.trim().length >= 2) {
        tex = tex.trim().slice(0, -2);
      } else {
        const parts = [tex];
        for (j = idx + 1; j < lines.length; j++) {
          const t = lines[j].trim();
          if (t.endsWith('$$')) {
            parts.push(t.slice(0, -2));
            break;
          }
          parts.push(lines[j]);
        }
        tex = parts.join('\n');
      }
      flushList();
      flushQuote();
      blocks.push(<MathView key={`${keyBase}math-${idx}`} tex={tex.trim()} block />);
      skipUntil = Math.min(j, lines.length - 1);
      return;
    }

    if (fence) {
      flushList();
      flushQuote();
      codeBuffer = [];
      codeLang = line.trim().slice(3).trim().toLowerCase();
    } else if (taskUl) {
      flushQuote();
      listBuffer.push({ type: 'task', indent: indentLevel(line), checked: taskUl[1].toLowerCase() === 'x', text: taskUl[2] || '', lineIndex: sourceLineNos[idx] });
    } else if (hr) {
      flushList();
      flushQuote();
      blocks.push(<hr key={`${keyBase}hr-${idx}`} />);
    } else if (quote) {
      flushList();
      quoteBuffer.push(quote[1]);
    } else if (ul) {
      flushQuote();
      listBuffer.push({ type: 'ul', indent: indentLevel(line), text: ul[1] });
    } else if (ol) {
      flushQuote();
      listBuffer.push({ type: 'ol', indent: indentLevel(line), text: ol[3], marker: `${ol[1]}${ol[2]}` });
    } else if (letterList) {
      flushQuote();
      listBuffer.push({ type: 'letter', indent: indentLevel(line), text: letterList[3], marker: `${letterList[1]}${letterList[2]}` });
    } else if (line.trim() === '') {
      flushList();
      flushQuote();
    } else {
      flushList();
      flushQuote();
      // A plain indented line keeps its indent as block padding (applies to
      // the wrapped continuation lines too, not just the first) — same
      // indent unit as list nesting above.
      const indent = indentLevel(line);
      const style = indent > 0 ? { paddingLeft: `${indent * 1.6}em` } : undefined;
      blocks.push(
        <p key={`${keyBase}p-${idx}`} style={style}>
          {renderInline(line.replace(/^[ \t]*/, ''), `${keyBase}p-${idx}`, handlers, linkIndex)}
        </p>
      );
    }
  });
  flushList();
  flushQuote();
  if (codeBuffer !== null && hiddenUntilLevel === null) {
    blocks.push(renderCodeBlock(codeLang, codeBuffer.join('\n'), `${keyBase}code-end`, handlers, linkIndex));
  }
  return blocks;
}

export { renderInline, splitTableRow, isTableSeparatorRow, tableColAlign, CALLOUT_ICONS, Callout, parseTabsBlock, serializeTabsBlock, TabsBlockView, renderMarkdownBlocks };
