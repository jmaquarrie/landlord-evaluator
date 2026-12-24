// Reads the wording of every settings page from the source, for the search box above the Settings menu
// (F-527). vite.config.js serves the result as `virtual:settings-index`, so it can't fall out of date.
import fs from 'node:fs';
import path from 'node:path';
import { transformSync } from 'esbuild';
import { parseAst } from 'rollup/parseAst';

// Words on screen. `info` is the hover (i): the search opens its card.
const COPY_PROPS = ['title', 'label', 'subtitle', 'info', 'hint'];
// Not on the page until something is pressed, or not copy.
const SKIP = new Set(['Modal', 'option', 'pre', 'code', 'svg']);
// Drawn everywhere, with no wording of their own.
const SHARED = /src\/(components\/(ui|Info)|os\/(components|ConfirmDialog))\.jsx$/;

const clean = (text) => text.replace(/\s+/g, ' ').trim();
const isCopy = (text) => /[a-z]{2}/i.test(text) && !/^[a-z0-9_./:#-]*$/.test(text) && !/^(\w+ing…|Copied)$/.test(text);

function each(node, visit) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { node.forEach((n) => each(n, visit)); return; }
  if (node.type && visit(node) === false) return;
  for (const key of Object.keys(node)) if (key !== 'type' && key !== 'start' && key !== 'end') each(node[key], visit);
}

function textOf(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return clean(node.value);
  if (node?.type === 'TemplateLiteral') return clean(node.quasis.map((q) => q.value.cooked).join('…'));
  return '';
}

const keyOf = (p) => p.key?.name ?? p.key?.value;
const element = (n) => n?.type === 'CallExpression' && n.callee.type === 'MemberExpression' && n.callee.object.name === 'React' && n.callee.property.name === 'createElement';

/** [{ page, card, text }], and `files`, the source files it read. */
export function settingsIndex(root) {
  const files = new Map();
  const load = (file) => {
    if (files.has(file)) return files.get(file);
    const code = transformSync(fs.readFileSync(file, 'utf8'), { loader: 'jsx', jsx: 'transform' }).code;
    const mod = { file, imports: {}, decls: {}, main: null };
    files.set(file, mod);
    const declare = (d) => {
      if (d?.type === 'FunctionDeclaration') mod.decls[d.id.name] = d;
      for (const v of d?.type === 'VariableDeclaration' ? d.declarations : []) if (v.id.type === 'Identifier') mod.decls[v.id.name] = v.init;
    };
    for (const node of parseAst(code).body) {
      if (node.type === 'ImportDeclaration' && node.source.value.startsWith('.')) {
        const from = path.resolve(path.dirname(file), node.source.value);
        for (const s of node.specifiers) mod.imports[s.local.name] = { from, name: s.type === 'ImportDefaultSpecifier' ? 'default' : s.imported?.name };
      } else if (node.type === 'ExportDefaultDeclaration') {
        declare(node.declaration);
        mod.main = node.declaration.id ? node.declaration.id.name : null;
        if (!mod.main) mod.decls.default = node.declaration;
      } else declare(node.type === 'ExportNamedDeclaration' ? node.declaration : node);
    }
    return mod;
  };

  /** What a name stands for: its module and its code, through imports and lazy(). */
  const find = (mod, name) => {
    const local = mod.decls[name];
    if (local?.type === 'CallExpression') {
      let source; const names = [];
      each(local, (n) => {
        if (n.type === 'ImportExpression') source = n.source.value;
        else if (n.type === 'Literal' && typeof n.value === 'string') names.push(n.value);
      });
      if (source?.startsWith('.')) return follow(path.resolve(path.dirname(mod.file), source), names.find((n) => n !== source) || 'default');
    }
    if (local) return { mod, name, node: local };
    const from = mod.imports[name];
    return from ? follow(from.from, from.name) : null;
  };
  const follow = (file, name) => {
    if (!/\.jsx?$/.test(file) || SHARED.test(file) || !fs.existsSync(file)) return null;
    const mod = load(file);
    return find(mod, name === 'default' ? mod.main || 'default' : name);
  };

  const out = [];
  const settings = load(path.join(root, 'src/os/pages/SettingsPage.jsx'));

  const read = (page, start, startMod) => {
    const seen = new Set();
    const said = new Set();
    const add = (card, text) => {
      const key = `${card}|${text}`;
      if (!isCopy(text) || said.has(key)) return;
      said.add(key);
      out.push({ page, card, text: text.slice(0, 300) });
    };
    // A list of settings kept as data, such as the thresholds. An object with a title, or a label over its own fields, heads a card.
    const data = (node, card) => each(node, (n) => {
      if (n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression') return false;
      if (n.type !== 'ObjectExpression') return undefined;
      const prop = (name) => n.properties.find((p) => keyOf(p) === name)?.value;
      const head = textOf(prop('title')) || (prop('fields') && textOf(prop('label'))) || card;
      for (const p of n.properties) {
        if (COPY_PROPS.includes(keyOf(p)) || keyOf(p) === 'description') add(head, textOf(p.value));
        else if (keyOf(p) === 'fields' && p.value.type === 'ObjectExpression') p.value.properties.forEach((f) => add(head, textOf(f.value)));
        else if (p.value) data(p.value, head);
      }
      return false;
    });
    const words = (node, card, mod) => {
      const text = textOf(node);
      if (text) add(card, text);
      else if (node?.type === 'ConditionalExpression') { words(node.consequent, card, mod); words(node.alternate, card, mod); visit(node.test, card, mod); }
      else if (node?.type === 'LogicalExpression') { words(node.right, card, mod); visit(node.left, card, mod); }
      else visit(node, card, mod);
    };
    const visit = (node, card, mod) => each(node, (n) => {
      if (n.type === 'Identifier') {
        const known = find(mod, n.name);
        if (known && ['ArrayExpression', 'ObjectExpression'].includes(known.node?.type) && !seen.has(known.node)) { seen.add(known.node); data(known.node, card); }
        return undefined;
      }
      if (!element(n)) return undefined;
      const [type, props, ...children] = n.arguments;
      const name = type.name || type.value;
      if (SKIP.has(name) || /Modal$/.test(name || '')) return false;
      let own = card;
      const given = props?.type === 'ObjectExpression' ? props.properties.filter((p) => p.type === 'Property') : [];
      const title = textOf(given.find((p) => keyOf(p) === 'title')?.value);
      if (title && (name === 'Card' || name === 'TableHeader' || /Card$/.test(name))) own = title;
      const inside = type.type === 'Identifier' ? find(mod, type.name) : null;
      for (const p of given) {
        if (COPY_PROPS.includes(keyOf(p))) words(p.value, own, mod);
        else if (inside && p.value.type === 'ObjectExpression') each(p.value, (v) => { if (/\s/.test(textOf(v))) add(own, textOf(v)); });
        else if (p.value.type !== 'Literal') visit(p.value, own, mod);
      }
      children.forEach((c) => words(c, own, mod));
      if (inside && !seen.has(inside.node)) { seen.add(inside.node); visit(inside.node, own, inside.mod); }
      return false;
    });
    visit(start, '', startMod);
  };

  // SettingsPage draws each page as `active === 'email' && <…/>`, or `active === 'server' ? <…/> : …`.
  const isPage = (n) => n?.type === 'BinaryExpression' && n.left.name === 'active' && typeof n.right.value === 'string';
  each(settings.decls.SettingsPage, (n) => {
    if (n.type === 'ConditionalExpression' && isPage(n.test)) { read(n.test.right.value, n.consequent, settings); return undefined; }
    if (n.type !== 'LogicalExpression' || n.operator !== '&&') return undefined;
    let left = n.left;
    while (left.type === 'LogicalExpression') left = left.left;
    if (isPage(left)) { read(left.right.value, n.right, settings); return false; }
    return undefined;
  });
  return { entries: out, files: [...files.keys()] };
}
