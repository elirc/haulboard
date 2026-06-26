// Fails when a relative link in a tracked Markdown file points at nothing.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const files = execFileSync('git', ['ls-files', '*.md'], { encoding: 'utf8' }).split('\n');
let broken = 0;

for (const file of files.filter(Boolean)) {
  const text = readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '');
  for (const [, link] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^(https?:|mailto:|#)/.test(link)) continue;
    const target = decodeURIComponent(link.split('#')[0]);
    if (!existsSync(join(dirname(file), target))) {
      broken += 1;
      console.error(`${file}: broken link ${link}`);
    }
  }
}

console.log(broken ? `${broken} broken links` : 'All doc links resolve');
process.exit(broken ? 1 : 0);
