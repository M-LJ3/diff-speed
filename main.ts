// diff-speed: the driver. The harness runs `node main.ts` (node22). It reads
// every case from $MAKEFUN_INPUT_DIR/cases.json (a JSON array of {id, input}),
// answers each one alone with run() from solve.js, and writes
// $MAKEFUN_OUTPUT_DIR/answers.json: a JSON array of the answers, one per case
// and in the cases' order. Outside a container MAKEFUN_INPUT_DIR and
// MAKEFUN_OUTPUT_DIR stand in for /input and /output.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';

// V8's incremental marking off, set before solve.js is imported so all of its
// work runs under it (the house baseline runs with --no-incremental-marking,
// and an entry may tune V8's flags the same way).
setFlagsFromString('--no-incremental-marking');

/** solve.js, imported by its URL (a .js module carries no types). */
const { run } = await import(new URL('./solve.js', import.meta.url).href);

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

/**
 * Self-check the answers before writing them: every case answered, every
 * answer a makefun-diff patch string, and each header's hunk count equal
 * to the "@ " lines it carries. Throws on the first inconsistency.
 */
function verifyAnswers(cases, answers) {
  if (answers.length !== cases.length) throw new Error(`verify: ${answers.length} answers for ${cases.length} cases`);
  for (let i = 0; i < answers.length; i++) {
    const a = answers[i];
    if (typeof a !== 'string' || !a.startsWith('makefun-diff/1 ')) throw new Error(`verify: case ${cases[i].id} is not a makefun-diff patch`);
    const head = a.slice(0, a.indexOf('\n'));
    const hunks = Number(/hunks=(\d+)/.exec(head)?.[1]);
    let at = 0;
    let count = 0;
    for (;;) {
      const j = a.indexOf('\n@ ', at);
      if (j === -1) break;
      count++;
      at = j + 1;
    }
    if (count !== hunks) throw new Error(`verify: case ${cases[i].id} header says ${hunks} hunks, found ${count}`);
  }
}

const cases = JSON.parse(readFileSync(join(INPUT_DIR, 'cases.json'), 'utf8'));
const answers = [];
for (const c of cases) answers.push(run(c.input));
verifyAnswers(cases, answers);
writeFileSync(join(OUTPUT_DIR, 'answers.json'), JSON.stringify(answers));
