// Safe condition language for policy `when` clauses. NO eval, NO Function, NO property access beyond own data keys.
// Grammar (see policies/conditions.md):
//   expr  := or ; or := and ('or' and)* ; and := not ('and' not)* ; not := 'not' not | cmp
//   cmp   := atom [ ('=='|'!='|'<'|'<='|'>'|'>=') atom | ['not'] 'in' list ]
//   atom  := NUMBER | STRING | true | false | null | always | never | path | '(' expr ')'
//   list  := '[' [ atom (',' atom)* ] ']' ; path := IDENT ('.' IDENT)*
// A single-segment bare word on the RIGHT of a comparison or inside a list is a symbol (string literal), e.g. `!= granted`.
// Anything that does not parse is NARRATIVE (documentation only) and is never evaluated.
export class ConditionSyntaxError extends Error { constructor(m, pos) { super(m); this.name = 'ConditionSyntaxError'; this.pos = pos; } }

const KW = new Set(['and', 'or', 'not', 'in', 'true', 'false', 'null', 'always', 'never']);
const MAX_LEN = 500; const MAX_DEPTH = 24;

function tokenize(src) {
  if (typeof src !== 'string' || src.length > MAX_LEN) throw new ConditionSyntaxError('condition too long or not a string', 0);
  const out = []; let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    const two = src.slice(i, i + 2);
    if (['==', '!=', '<=', '>='].includes(two)) { out.push({ t: 'op', v: two, p: i }); i += 2; continue; }
    if ('<>()[],.'.includes(c)) { out.push({ t: c === '<' || c === '>' ? 'op' : c, v: c, p: i }); i++; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1; let s = '';
      while (j < src.length && src[j] !== c) { s += src[j]; j++; }
      if (j >= src.length) throw new ConditionSyntaxError('unterminated string', i);
      out.push({ t: 'str', v: s, p: i }); i = j + 1; continue;
    }
    const num = /^-?\d+(\.\d+)?/.exec(src.slice(i));
    if (num && (c !== '-' || /\d/.test(src[i + 1] || ''))) { out.push({ t: 'num', v: Number(num[0]), p: i }); i += num[0].length; continue; }
    const id = /^[A-Za-z_][A-Za-z0-9_-]*/.exec(src.slice(i));
    if (id) { out.push({ t: 'id', v: id[0], p: i }); i += id[0].length; continue; }
    throw new ConditionSyntaxError(`unexpected character ${JSON.stringify(c)}`, i);
  }
  return out;
}

export function parseCondition(src) {
  const toks = tokenize(src); let k = 0;
  const peek = () => toks[k]; const next = () => toks[k++];
  const isId = (v) => peek() && peek().t === 'id' && peek().v === v;
  const fail = (m) => { throw new ConditionSyntaxError(m, peek() ? peek().p : src.length); };
  const expect = (t) => { if (!peek() || peek().t !== t) fail(`expected ${t}`); return next(); };

  function path(first) {
    const segs = [first];
    while (peek() && peek().t === '.') { next(); const n = expect('id'); segs.push(n.v); }
    return segs;
  }
  function atom(rhs, depth) {
    if (depth > MAX_DEPTH) fail('nesting too deep');
    const t = peek(); if (!t) fail('unexpected end');
    if (t.t === 'num' || t.t === 'str') { next(); return { k: 'lit', v: t.v }; }
    if (t.t === '(') { next(); const e = or(depth + 1); expect(')'); return e; }
    if (t.t === 'id') {
      next();
      if (t.v === 'true') return { k: 'lit', v: true };
      if (t.v === 'false') return { k: 'lit', v: false };
      if (t.v === 'null') return { k: 'lit', v: null };
      if (t.v === 'always') return { k: 'lit', v: true };
      if (t.v === 'never') return { k: 'lit', v: false };
      if (KW.has(t.v)) fail(`unexpected keyword ${t.v}`);
      const segs = path(t.v);
      if (rhs && segs.length === 1) return { k: 'lit', v: segs[0], sym: true };
      return { k: 'path', segs };
    }
    return fail(`unexpected token ${t.v}`);
  }
  function list(depth) {
    expect('['); const items = [];
    if (peek() && peek().t === ']') { next(); return { k: 'list', items }; }
    for (;;) { items.push(atom(true, depth)); if (peek() && peek().t === ',') { next(); continue; } break; }
    expect(']'); return { k: 'list', items };
  }
  function cmp(depth) {
    const l = atom(false, depth);
    const t = peek();
    if (t && t.t === 'op') { next(); return { k: 'cmp', op: t.v, l, r: atom(true, depth) }; }
    if (isId('in')) { next(); return { k: 'in', neg: false, l, r: list(depth) }; }
    if (isId('not') && toks[k + 1] && toks[k + 1].t === 'id' && toks[k + 1].v === 'in') { next(); next(); return { k: 'in', neg: true, l, r: list(depth) }; }
    return l;
  }
  function not(depth) { if (depth > MAX_DEPTH) fail('nesting too deep'); if (isId('not')) { next(); return { k: 'not', e: not(depth + 1) }; } return cmp(depth); }
  function and(depth) { let e = not(depth); while (isId('and')) { next(); e = { k: 'and', l: e, r: not(depth) }; } return e; }
  function or(depth) { let e = and(depth); while (isId('or')) { next(); e = { k: 'or', l: e, r: and(depth) }; } return e; }

  const ast = or(0);
  if (k < toks.length) fail(`unexpected token ${toks[k].v}`);
  return ast;
}

const MISSING = Symbol('missing');
function lookup(facts, segs) {
  let cur = facts;
  for (const s of segs) {
    if (cur === null || typeof cur !== 'object' || !Object.hasOwn(cur, s)) return MISSING;
    cur = cur[s];
  }
  return cur;
}
const val = (x) => (x === MISSING ? undefined : x);
function compare(op, a, b) {
  switch (op) {
    case '==': return a === b;
    case '!=': return a !== b;
    default: {
      if (typeof a !== 'number' || typeof b !== 'number') return false; // missing / non-numeric never satisfies an ordering
      return op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : a >= b;
    }
  }
}
/** Evaluate an AST against a facts object. Returns {value:boolean, missing:string[]} (missing = unresolved paths). */
export function evaluate(ast, facts) {
  const missing = new Set();
  const ev = (n) => {
    switch (n.k) {
      case 'lit': return n.v;
      case 'path': { const v = lookup(facts, n.segs); if (v === MISSING) { missing.add(n.segs.join('.')); return undefined; } return v; }
      case 'list': return n.items.map(ev);
      case 'not': return !ev(n.e);
      case 'and': return !!ev(n.l) && !!ev(n.r);
      case 'or': { const a = !!ev(n.l); const b = !!ev(n.r); return a || b; }
      case 'cmp': return compare(n.op, val(ev(n.l)), val(ev(n.r)));
      case 'in': { const r = ev(n.l); const has = ev(n.r).includes(r); return n.neg ? !has : has; }
      default: throw new Error('bad node');
    }
  };
  return { value: !!ev(ast), missing: [...missing] };
}

/** Compile: {kind:'expr', ast} when the grammar accepts the text, else {kind:'narrative'} (documentation only). */
export function compileCondition(src) {
  try { return { kind: 'expr', ast: parseCondition(src) }; } catch (e) { if (e instanceof ConditionSyntaxError) return { kind: 'narrative', error: e.message }; throw e; }
}
/** Names of root fact namespaces an AST reads (first path segment of LHS paths). */
export function rootsOf(ast, out = new Set()) {
  if (!ast || typeof ast !== 'object') return out;
  if (ast.k === 'path') out.add(ast.segs[0]);
  for (const key of ['l', 'r', 'e']) if (ast[key]) rootsOf(ast[key], out);
  if (ast.items) ast.items.forEach((x) => rootsOf(x, out));
  return out;
}
