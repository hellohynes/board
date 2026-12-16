// Validates a terrain ramps file (proposed 1.1.0): the schema, then rules the schema cannot say:
// toPx increases, only an inside ramp's last stop may be null, an outside ramp ends at a number, every color is in the palette.
// Usage: node tools/validate-ramps.mjs --palette palette.json ramps.json ...
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
const args = process.argv.slice(2);
const pi = args.indexOf('--palette'); const palFile = pi >= 0 ? args.splice(pi, 2)[1] : null;
const pal = palFile ? JSON.parse(readFileSync(palFile, 'utf8')) : null;
const colors = pal ? new Set((pal.colors || pal).map(c => c.toLowerCase())) : null;
const schema = JSON.parse(readFileSync(new URL('../docs/schema/town-terrain-ramps-1.1.0.schema.json', import.meta.url), 'utf8'));
const validate = new Ajv2020({ allErrors: true, strict: true, strictRequired: false }).compile(schema);
let fails = 0;
for (const f of args) {
  const d = JSON.parse(readFileSync(f, 'utf8'));
  const problems = [];
  if (!validate(d)) for (const e of validate.errors) problems.push(`schema: ${e.instancePath || '/'} ${e.message}`);
  let stops = 0;
  for (const [name, r] of Object.entries(d.ramps || {})) {
    let prev = 0;
    r.stops.forEach((s, i) => {
      stops++;
      const last = i === r.stops.length - 1;
      if (s.toPx === null && !(last && r.side === 'inside')) problems.push(`${name}: stop ${i} is null; only an inside ramp's last stop may be`);
      if (s.toPx !== null && s.toPx <= prev) problems.push(`${name}: stop ${i} toPx ${s.toPx} does not increase`);
      if (s.toPx !== null) prev = s.toPx;
      if (colors && !colors.has(s.color)) problems.push(`${name}: stop ${i} color ${s.color} is not in the palette`);
    });
  }
  console.log(`${problems.length ? 'INVALID' : 'valid  '} ${f}: ${Object.keys(d.ramps || {}).length} ramps, ${stops} stops${colors ? `, palette ${colors.size} colors` : ''}`);
  for (const p of problems) console.log(`  ${p}`);
  if (problems.length) fails++;
}
process.exit(fails ? 1 : 0);
