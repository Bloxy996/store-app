import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { parse } from '@babel/parser';

// App's body runs top to bottom on every render, so a hook dependency array
// (or any other code run during render) that names a `const` declared further
// down throws "Cannot access 'X' before initialization" in the minified build.

const RUN_NOW = new Set(['useMemo', 'useState', 'useReducer', 'useRef']);

function boundNames(pattern, out = []) {
  if (!pattern) return out;
  if (pattern.type === 'Identifier') out.push(pattern.name);
  else if (pattern.type === 'ObjectPattern') {
    for (const p of pattern.properties) boundNames(p.type === 'RestElement' ? p.argument : p.value, out);
  } else if (pattern.type === 'ArrayPattern') pattern.elements.forEach((e) => boundNames(e, out));
  else if (pattern.type === 'AssignmentPattern') boundNames(pattern.left, out);
  else if (pattern.type === 'RestElement') boundNames(pattern.argument, out);
  return out;
}

function isFunction(node) {
  return ['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration'].includes(node?.type);
}

function localNames(fn) {
  const names = new Set();
  fn.params.forEach((p) => boundNames(p).forEach((n) => names.add(n)));
  (function walk(node) {
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'VariableDeclarator') boundNames(node.id).forEach((n) => names.add(n));
    if (node !== fn && isFunction(node)) {
      if (node.id) names.add(node.id.name);
      return;
    }
    for (const key of Object.keys(node)) {
      const v = node[key];
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v.type === 'string') walk(v);
    }
  })(fn.body);
  return names;
}

// Identifiers read while the statement itself runs: everything outside nested
// functions, plus the bodies of hooks whose callback runs immediately.
function renderTimeReads(node, shadowed = new Set(), out = []) {
  if (!node || typeof node.type !== 'string') return out;
  if (isFunction(node)) return out;
  if (node.type === 'CallExpression' && RUN_NOW.has(node.callee.name) && isFunction(node.arguments[0])) {
    const fn = node.arguments[0];
    const inner = new Set([...shadowed, ...localNames(fn)]);
    renderTimeReads(fn.body, inner, out);
    node.arguments.slice(1).forEach((a) => renderTimeReads(a, shadowed, out));
    return out;
  }
  if (node.type === 'Identifier') {
    if (!shadowed.has(node.name)) out.push(node);
    return out;
  }
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end') continue;
    if ((node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression') && key === 'property' && !node.computed) continue;
    if ((node.type === 'ObjectProperty' || node.type === 'ObjectMethod') && key === 'key' && !node.computed) continue;
    if (node.type === 'VariableDeclarator' && key === 'id') continue;
    const v = node[key];
    if (Array.isArray(v)) v.forEach((c) => renderTimeReads(c, shadowed, out));
    else if (v && typeof v.type === 'string') renderTimeReads(v, shadowed, out);
  }
  return out;
}

function readsBeforeDeclaration(source) {
  const ast = parse(source, { sourceType: 'module', plugins: ['jsx'] });
  const app = ast.program.body
    .map((s) => (s.type === 'ExportDefaultDeclaration' ? s.declaration : s))
    .find((s) => s.type === 'FunctionDeclaration' && s.id?.name === 'App');
  const statements = app.body.body;
  const declaredAt = new Map();
  statements.forEach((s, i) => {
    if (s.type !== 'VariableDeclaration' || s.kind === 'var') return;
    s.declarations.forEach((d) => boundNames(d.id).forEach((n) => declaredAt.set(n, i)));
  });
  const problems = [];
  statements.forEach((s, i) => {
    for (const id of renderTimeReads(s)) {
      const at = declaredAt.get(id.name);
      if (at !== undefined && at >= i && !(at === i && id.start > s.declarations?.at(-1)?.id.end)) {
        problems.push(`${id.name} used on line ${id.loc.start.line} before its declaration on line ${statements[at].loc.start.line}`);
      }
    }
  });
  return problems;
}

test('App reads nothing during render before it is declared', () => {
  const source = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8');
  assert.deepEqual(readsBeforeDeclaration(source), []);
});

test('the check catches a hook dependency declared later', () => {
  const source = `export default function App() {
    const page = useMemo(() => ({ open: (id) => openFile(id) }), [openFile]);
    const openFile = useCallback((id) => id, []);
    return page;
  }`;
  assert.deepEqual(readsBeforeDeclaration(source), ['openFile used on line 2 before its declaration on line 3']);
});
