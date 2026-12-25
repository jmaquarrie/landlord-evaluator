// Static AST guard: catches undefined identifiers (missing imports / typos) across src/ and server/src/.
import fs from 'node:fs';
import path from 'node:path';
import { transformSync } from 'esbuild';
import { parseAst } from 'rollup/parseAst';
import { describe, expect, it } from 'vitest';

const GLOBALS = new Set([
  'createImageBitmap',
  'Array', 'Object', 'String', 'Number', 'Boolean', 'Symbol', 'BigInt', 'Math', 'Date', 'RegExp', 'Error',
  'TypeError', 'RangeError', 'SyntaxError', 'JSON', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Promise', 'Proxy',
  'Reflect', 'Intl', 'URL', 'URLSearchParams', 'Blob', 'File', 'FileReader', 'FormData', 'Headers', 'Request',
  'Response', 'AbortController', 'AbortSignal', 'TextEncoder', 'TextDecoder', 'Uint8Array', 'Float32Array', 'Path2D', 'ArrayBuffer',
  'DataView', 'window', 'document', 'navigator', 'location', 'history', 'localStorage', 'sessionStorage',
  'console', 'fetch', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame',
  'cancelAnimationFrame', 'queueMicrotask', 'structuredClone', 'crypto', 'performance', 'alert', 'confirm',
  'prompt', 'atob', 'btoa', 'encodeURI', 'decodeURI', 'encodeURIComponent', 'decodeURIComponent', 'isNaN',
  'isFinite', 'parseInt', 'parseFloat', 'NaN', 'Infinity', 'undefined', 'globalThis', 'Event', 'CustomEvent',
  'HTMLElement', 'FileList', 'Image', 'Audio', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver',
  'Worker', 'MessageChannel', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'process', 'Buffer', 'global',
  'google', 'chrome', 'CSS', 'Highlight', 'Event', 'DOMParser', 'Node', 'NodeFilter', 'Element', 'HTMLInputElement',
  'indexedDB', '__APP_VERSION__',
]);

function walk(dir) {
  let out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out = out.concat(walk(p));
    else if (/\.(js|jsx)$/.test(e.name) && !/\.test\.js$/.test(e.name)) out.push(p);
  }
  return out;
}

function collectDeclared(node, scope) {
  if (!node) return;
  if (node.type === 'Identifier') scope.add(node.name);
  else if (node.type === 'ArrayPattern') node.elements.forEach((e) => collectDeclared(e, scope));
  else if (node.type === 'ObjectPattern') node.properties.forEach((p) => collectDeclared(p.type === 'RestElement' ? p.argument : p.value, scope));
  else if (node.type === 'RestElement') collectDeclared(node.argument, scope);
  else if (node.type === 'AssignmentPattern') collectDeclared(node.left, scope);
}

function hoistDecls(stmts, scope) {
  for (const s of stmts || []) {
    if (!s) continue;
    if (s.type === 'ImportDeclaration') s.specifiers.forEach((sp) => scope.add(sp.local.name));
    else if ((s.type === 'FunctionDeclaration' || s.type === 'ClassDeclaration') && s.id) scope.add(s.id.name);
    else if (s.type === 'VariableDeclaration') s.declarations.forEach((d) => collectDeclared(d.id, scope));
    else if (s.type === 'ExportNamedDeclaration' && s.declaration) hoistDecls([s.declaration], scope);
    else if (s.type === 'ExportDefaultDeclaration' && s.declaration?.id && (s.declaration.type === 'FunctionDeclaration' || s.declaration.type === 'ClassDeclaration')) {
      scope.add(s.declaration.id.name);
    }
  }
}

function hoistVar(node, scope) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') return;
  if (node.type === 'VariableDeclaration' && node.kind === 'var') {
    node.declarations.forEach((d) => collectDeclared(d.id, scope));
  }
  for (const k of Object.keys(node)) {
    if (k === 'loc' || k === 'start' || k === 'end') continue;
    const v = node[k];
    if (Array.isArray(v)) v.forEach((c) => hoistVar(c, scope));
    else if (v && typeof v === 'object' && v.type) hoistVar(v, scope);
  }
}

function findUndefined(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const { code } = transformSync(raw, { loader: file.endsWith('.jsx') ? 'jsx' : 'js', jsx: 'automatic', sourcemap: false });
  const ast = parseAst(code);
  const undefs = new Set();
  const rootScope = new Set(GLOBALS);
  hoistDecls(ast.body, rootScope);

  function visit(node, scopes) {
    if (!node || typeof node !== 'object') return;
    const isDefined = (name) => scopes.some((s) => s.has(name));
    switch (node.type) {
      case 'MetaProperty': return; // import.meta
      case 'Program': node.body.forEach((s) => visit(s, scopes)); return;
      case 'BlockStatement': {
        const s = new Set();
        hoistDecls(node.body, s);
        const next = [...scopes, s];
        node.body.forEach((st) => visit(st, next));
        return;
      }
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression': {
        const s = new Set(['arguments', 'this']);
        if (node.id) s.add(node.id.name);
        node.params.forEach((p) => collectDeclared(p, s));
        if (node.body.type === 'BlockStatement') {
          hoistDecls(node.body.body, s);
          hoistVar(node.body, s);
        }
        const next = [...scopes, s];
        node.params.forEach((p) => { if (p.type === 'AssignmentPattern') visit(p.right, next); });
        if (node.body.type === 'BlockStatement') node.body.body.forEach((st) => visit(st, next));
        else visit(node.body, next);
        return;
      }
      case 'ForStatement':
      case 'ForInStatement':
      case 'ForOfStatement': {
        const s = new Set();
        if (node.init?.type === 'VariableDeclaration') node.init.declarations.forEach((d) => collectDeclared(d.id, s));
        if (node.left?.type === 'VariableDeclaration') node.left.declarations.forEach((d) => collectDeclared(d.id, s));
        const next = [...scopes, s];
        for (const k of ['init', 'left', 'right', 'test', 'update', 'body']) if (node[k]) visit(node[k], next);
        return;
      }
      case 'CatchClause': {
        const s = new Set();
        if (node.param) collectDeclared(node.param, s);
        visit(node.body, [...scopes, s]);
        return;
      }
      case 'SwitchStatement': {
        visit(node.discriminant, scopes);
        const s = new Set();
        node.cases.forEach((c) => hoistDecls(c.consequent, s));
        const next = [...scopes, s];
        node.cases.forEach((c) => { visit(c.test, next); c.consequent.forEach((st) => visit(st, next)); });
        return;
      }
      case 'VariableDeclarator': {
        const visitDefaults = (p) => {
          if (!p) return;
          if (p.type === 'AssignmentPattern') { visit(p.right, scopes); visitDefaults(p.left); }
          else if (p.type === 'ArrayPattern') p.elements.forEach(visitDefaults);
          else if (p.type === 'ObjectPattern') p.properties.forEach((pr) => {
            if (pr.computed) visit(pr.key, scopes);
            visitDefaults(pr.type === 'RestElement' ? pr.argument : pr.value);
          });
        };
        visitDefaults(node.id);
        visit(node.init, scopes);
        return;
      }
      case 'MemberExpression':
        visit(node.object, scopes);
        if (node.computed) visit(node.property, scopes);
        return;
      case 'Property':
      case 'MethodDefinition':
      case 'PropertyDefinition':
        if (node.computed) visit(node.key, scopes);
        visit(node.value, scopes);
        return;
      case 'ClassDeclaration':
      case 'ClassExpression': {
        visit(node.superClass, scopes);
        const s = new Set();
        if (node.id) s.add(node.id.name);
        visit(node.body, [...scopes, s]);
        return;
      }
      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
      case 'BreakStatement':
      case 'ContinueStatement':
        return;
      case 'ExportNamedDeclaration':
        if (node.declaration) visit(node.declaration, scopes);
        else if (!node.source) {
          for (const sp of node.specifiers || []) if (!isDefined(sp.local.name)) undefs.add(sp.local.name);
        }
        return;
      case 'LabeledStatement': visit(node.body, scopes); return;
      case 'UnaryExpression':
        if (node.operator === 'typeof' && node.argument.type === 'Identifier') return;
        visit(node.argument, scopes);
        return;
      case 'AssignmentExpression':
        if (node.left.type !== 'Identifier') visit(node.left, scopes);
        else if (!isDefined(node.left.name)) undefs.add(node.left.name);
        visit(node.right, scopes);
        return;
      case 'Identifier':
        if (!isDefined(node.name)) undefs.add(node.name);
        return;
      default:
        for (const k of Object.keys(node)) {
          if (k === 'loc' || k === 'start' || k === 'end') continue;
          const v = node[k];
          if (Array.isArray(v)) v.forEach((c) => visit(c, scopes));
          else if (v && typeof v === 'object' && v.type) visit(v, scopes);
        }
    }
  }

  visit(ast, [rootScope]);
  return [...undefs];
}

describe('static identifier check', () => {
  it('has no undefined identifiers (missing imports) in src/ or server/src/', () => {
    const files = [...walk(path.resolve('src')), ...walk(path.resolve('server/src'))];
    const problems = [];
    for (const f of files) {
      const missing = findUndefined(f);
      if (missing.length) problems.push(`${path.relative(process.cwd(), f)}: ${missing.join(', ')}`);
    }
    expect(problems).toEqual([]);
  });
});
