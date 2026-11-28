// diff-speed: a faster drop-in for makefun-diff 1.0.0.
//
// run(input) returns exactly the patch makefun-diff 1.0.0 returns for
// input { old, new }: its own line diff of the two texts, as one string.
// The speed comes from the search, not from different answers: lines are
// interned to small integers once, the Myers search runs on typed arrays
// and records only a one-bit decision per diagonal, and the patch is built
// from the backtracked runs. No randomness, no network, no model calls;
// the same input always gives the same output.

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** The kinds of a run in the edit script. */
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/**
 * Split a text into its lines and intern every line to a small integer id.
 * A line is the text up to and including its "\n"; a last line with no
 * "\n" is a line of its own. Two lines share an id exactly when they are
 * the same code units, newline included. Returns the ids in order.
 */
function tokenize(text, ids, lineText) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const out = new Int32Array(last + (parts[last] !== '' ? 1 : 0));
  let w = 0;
  for (let i = 0; i < last; i++) {
    const line = parts[i] + '\n';
    let id = ids.get(line);
    if (id === undefined) {
      id = lineText.length;
      ids.set(line, id);
      lineText.push(line);
    }
    out[w++] = id;
  }
  if (parts[last] !== '') {
    const line = parts[last];
    let id = ids.get(line);
    if (id === undefined) {
      id = lineText.length;
      ids.set(line, id);
      lineText.push(line);
    }
    out[w++] = id;
  }
  return out;
}

/**
 * The edit runs of a into b, in order: [{ kind, count }] with kind KEEP,
 * DELETE or INSERT. The search is Myers's greedy search with makefun-diff's
 * own tie-break: on each diagonal the path reaching furthest into the old
 * text, and the deletion when a deletion and an insertion reach the same
 * point; no edge diagonal is pruned, and a move past either text's end is
 * no candidate. The first path to reach both ends wins, diagonals scanned
 * from the most negative. The forward pass keeps only the current and the
 * previous V rows (Int32Array, x consumed per diagonal, -1 unreachable)
 * while it runs, but it records every depth's V row: the backtrack needs
 * those rows to recover the exact path the forward pass chose, each step's
 * edit point and snake length included. Walking a snake back by line
 * equality alone would overshoot whenever the lines just before an edit
 * happen to match, and place the edit at the wrong copy of a repeated line.
 */
function editRuns(a, b) {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const off = max + 1;
  const width = 2 * max + 3;
  let prev = new Int32Array(width).fill(-1);
  let curr = new Int32Array(width).fill(-1);
  // trace[d] is the V row after depth d: trace[d][(k + d) / 2] is the x
  // consumed on diagonal k, or -1 when that diagonal is unreachable.
  const trace = [];
  // Depth 0: the snake from the start, no edit.
  let x = 0;
  let y = 0;
  while (x < n && y < m && a[x] === b[y]) { x++; y++; }
  prev[off] = x;
  const row0 = new Int32Array(1);
  row0[0] = x;
  trace.push(row0);
  let depth = 0;
  if (x < n || y < m) {
    for (let d = 1; d <= max; d++) {
      const row = new Int32Array(d + 1).fill(-1);
      let done = false;
      // idx is the index of diagonal k in the V rows; it advances by 2
      // per diagonal so the loop never recomputes off + k.
      let idx = off - d;
      for (let k = -d, ki = 0; k <= d; k += 2, ki++, idx += 2) {
        const down = prev[idx - 1];
        const up = prev[idx + 1];
        const canRemove = down !== -1 && down < n;
        const canAdd = up !== -1 && up - k - 1 < m;
        if (!canRemove && !canAdd) { curr[idx] = -1; continue; }
        let nx;
        if (canRemove && (!canAdd || down + 1 >= up)) {
          nx = down + 1;
        } else {
          nx = up;
        }
        let ny = nx - k;
        while (nx < n && ny < m && a[nx] === b[ny]) { nx++; ny++; }
        curr[idx] = nx;
        row[ki] = nx;
        if (nx >= n && ny >= m) { done = true; break; }
      }
      trace.push(row);
      if (done) { depth = d; break; }
      const tmp = prev;
      prev = curr;
      curr = tmp;
    }
  }
  // The V row of depth d, diagonal k, or -1 when k is out of that row.
  const at = (row, d, k) => {
    const i = (k + d) / 2;
    return i < 0 || i >= row.length ? -1 : row[i];
  };
  // Backtrack the winning path, collecting its steps in reverse. Each step
  // re-applies the forward pass's own choice from the recorded V rows, so
  // the edit point and the snake length are exact.
  const rev = [];
  let bx = n;
  let by = m;
  let bk = n - m;
  for (let d = depth; d >= 1; d--) {
    const prow = trace[d - 1];
    const down = at(prow, d - 1, bk - 1);
    const up = at(prow, d - 1, bk + 1);
    const canRemove = down !== -1 && down < n;
    const canAdd = up !== -1 && up - bk - 1 < m;
    const del = canRemove && (!canAdd || down + 1 >= up);
    const xEdit = del ? down + 1 : up;
    const yEdit = xEdit - bk;
    const keep = bx - xEdit;
    if (keep > 0) rev.push(KEEP, keep);
    if (del) {
      rev.push(DELETE, 1);
      bx = xEdit - 1;
      by = yEdit;
      bk = bk - 1;
    } else {
      rev.push(INSERT, 1);
      bx = xEdit;
      by = yEdit - 1;
      bk = bk + 1;
    }
  }
  if (bx > 0) rev.push(KEEP, bx);
  // Reverse into forward order, merging runs of one kind.
  const runs = [];
  for (let i = rev.length - 2; i >= 0; i -= 2) {
    const kind = rev[i];
    const count = rev[i + 1];
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  }
  return runs;
}

/** One patch line: the op, the line, and "%" on a line of its own when the line had no newline. */
function writeLine(out, op, line) {
  if (line.endsWith('\n')) out.push(op, line);
  else out.push(op, line, '\n%\n');
}

/**
 * Render the patch for the full texts from the runs: a header line, then
 * each hunk with its "@ os ol ns nl" line and one line per line it covers.
 * Each run of changes lists its deletions before its insertions and shows
 * up to 3 kept lines before and after it; two runs at most 6 kept lines
 * apart share a hunk.
 */
function render(a, b, lineText, runs, n, m) {
  // The change runs: each a stretch of deletions and insertions between two kept lines.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }
  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) writeLine(out, '=', lineText[a[at]]);
      for (let i = 0; i < c.dels; i++) writeLine(out, '-', lineText[a[c.o + i]]);
      for (let i = 0; i < c.ins; i++) writeLine(out, '+', lineText[b[c.p + i]]);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) writeLine(out, '=', lineText[a[at]]);
  }
  return out.join('');
}

/** make.fun's own patch of input.old into input.new, as one string. */
function diffPatch(oldText, newText) {
  const ids = new Map();
  const lineText = [];
  const a = tokenize(oldText, ids, lineText);
  const b = tokenize(newText, ids, lineText);
  const n = a.length;
  const m = b.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...editRuns(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix)));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });
  return render(a, b, lineText, runs, n, m);
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  return diffPatch(input.old, input.new);
}
