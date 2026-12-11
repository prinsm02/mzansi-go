// Writes src/credit.local.ts (git-ignored) for the opening screen from the private secret DEVELOPER_CREDIT
// (lines separated by |). No secret: no credit lines, the screen shows "Run · Ride · Swim".
import { writeFileSync } from 'node:fs';

const lines = (process.env.DEVELOPER_CREDIT || '').split('|').map((s) => s.trim()).filter(Boolean).slice(0, 3);
writeFileSync('src/credit.local.ts', `export const CREDIT_LINES: string[] = ${JSON.stringify(lines)};
`);
console.log(lines.length ? `Credit lines: ${lines.length}` : 'No credit secret: no credit lines.');
