import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { validate } from '../intake.mjs';

const root = path.resolve(import.meta.dirname ?? path.dirname(new URL(import.meta.url).pathname), '..');
const example = () => JSON.parse(fs.readFileSync(path.join(root, 'example/intake.json'), 'utf8'));

function project(t, data = example()) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'intake-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  fs.mkdirSync(path.join(dir, 'svg'));
  fs.writeFileSync(path.join(dir, 'intake.json'), JSON.stringify(data));
  return {
    dir,
    run: (args, input) => spawnSync(process.execPath, [path.join(root, 'intake.mjs'), ...args, dir], { input, encoding: 'utf8' }),
    item: id => JSON.parse(fs.readFileSync(path.join(dir, 'intake.json'), 'utf8')).items.find(i => i.id === id)
  };
}
const paste = decisions => 'Some text\n\n```json\n' + JSON.stringify({ project: 'Siddur (Beispiel)', decisions }, null, 2) + '\n```\n';
const request = { type: 'bug', title: 'New one', desc: 'Broken.', platforms: ['web'], source: 'beispiel/siddur-web#7' };

test('the example is valid', () => assert.deepEqual(validate(example()), []));

test('the committed example page is up to date', t => {
  const p = project(t);
  fs.cpSync(path.join(root, 'example/svg'), path.join(p.dir, 'svg'), { recursive: true });
  assert.equal(p.run(['build']).status, 0);
  const page = dir => fs.readFileSync(path.join(dir, 'intake.html'), 'utf8');
  assert.ok(page(p.dir) === page(path.join(root, 'example')), 'run: node intake.mjs build example');
});

test('validate names the item and the problem', () => {
  const cases = [
    [{ status: 'open' }, /status must be/], [{ platforms: ['tv'] }, /platforms must be/], [{ platforms: [] }, /platforms must be/],
    [{ recommended: 'A' }, /unknown field/], [{ options: ['only one'] }, /2–4/], [{ question: undefined }, /need a "question"/],
    [{ proposal: 3 }, /0-based index/], [{ reason: '' }, /needs a "reason"/], [{ choice: 'nope' }, /choice must be/],
    [{ id: 'HUB-06' }, /duplicate id/]
  ];
  for (const [change, expected] of cases) {
    const data = example();
    Object.assign(data.items.find(i => i.id === 'HUB-05'), change);
    assert.match(validate(data).join('\n'), expected);
  }
});

test('a bug needs its FS scenario before it counts as built', () => {
  const data = example();
  const bug = data.items.find(i => i.id === 'HUB-04');
  delete bug.spec;
  assert.match(validate(data).join(), /HUB-04: a bug needs its "spec"/);
  bug.status = 'now';
  assert.deepEqual(validate(data), []);
});

test('nothing is testable without a result, and a rework needs a new one', t => {
  const data = example();
  delete data.items.find(i => i.id === 'HUB-04').result;
  assert.match(validate(data).join(), /HUB-04: needs a "result"/);
  const p = project(t);
  const from = 'testable';
  p.run(['apply', '-'], paste({ 'HUB-04': { from, status: 'done' } }));
  assert.ok(p.item('HUB-04').result);
  p.run(['apply', '-'], paste({ 'HUB-04': { from: 'done', status: 'now', note: 'iPad findet nichts' } }));
  assert.equal(p.item('HUB-04').result, undefined);
});

test('the picture after the fix is a screenshot and only shown while testing', t => {
  const p = project(t);
  const svg = (name, body) => fs.writeFileSync(path.join(p.dir, `svg/${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`);
  const built = id => JSON.parse(fs.readFileSync(path.join(p.dir, 'intake.html'), 'utf8').match(/id="data">(.*?)<\/script>/)[1]).items.find(i => i.id === id);
  for (const id of ['HUB-04', 'HUB-07']) { svg(id, '<text>pre</text>'); svg(`${id}-post`, '<text>drawn</text>'); }
  assert.match(p.run(['build']).stderr, /HUB-04-post\.svg must contain a real screenshot/);
  fs.writeFileSync(path.join(p.dir, 'svg/a.jpg'), 'JPG');
  svg('HUB-04-post', '<image href="a.jpg"/>');
  assert.equal(p.run(['build']).status, 0);
  const text = i => Buffer.from(i.svg.split(',')[1], 'base64').toString();
  assert.match(text(built('HUB-04')), /base64,SlBH/);
  assert.equal(built('HUB-04').post, true);
  assert.match(text(built('HUB-07')), /pre/);
});

test('a rule cites at least two cases', () => {
  const data = example();
  const rule = data.items.find(i => i.type === 'rule');
  rule.desc = 'Nur aus HUB-04, und nochmal HUB-04.';
  assert.match(validate(data).join(), /HUB-08: a rule must cite at least two/);
});

test('add continues the IDs, forces status new and skips known machine sources only', t => {
  const p = project(t);
  const batch = JSON.stringify([{ ...request, id: 'HUB-01', status: 'done' }, { ...request, title: 'Same report, second request' }]);
  const first = p.run(['add', '-'], batch);
  assert.equal(first.status, 0);
  assert.match(first.stdout, /Big picture[\s\S]*HUB-10 no spec Same report/);
  assert.doesNotMatch(first.stdout, /HUB-08/); // rules are not evidence for rules
  assert.equal(p.item('HUB-09').status, 'new');
  assert.equal(p.item('HUB-10').title, 'Same report, second request');
  assert.match(p.run(['add', '-'], batch).stdout, /skipped "New one".*HUB-(09|10)/);
  assert.equal(p.item('HUB-11'), undefined);
  p.run(['add', '-'], JSON.stringify([{ ...request, source: 'Chat 14.12.' }]));
  assert.equal(p.item('HUB-11').source, 'Chat 14.12.');
});

test('add writes nothing when one request is invalid', t => {
  const p = project(t);
  const r = p.run(['add', '-'], JSON.stringify([request, { ...request, type: 'idea' }]));
  assert.equal(r.status, 1);
  assert.equal(p.item('HUB-09'), undefined);
});

test('apply records if, when and how, and prints the brief', t => {
  const p = project(t);
  const choice = example().items.find(i => i.id === 'HUB-07').options[0];
  const r = p.run(['apply', '-'], paste({
    'HUB-07': { from: 'new', status: 'now', choice, note: 'Also on ``` iPad' },
    'HUB-06': { from: 'new', status: 'new', note: 'Which export tools do this?' },
    'HUB-05': { from: 'new', status: 'now' }
  }));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(p.item('HUB-07').status, 'now');
  assert.equal(p.item('HUB-07').choice, choice);
  assert.match(r.stdout, /## Refine \(1\)[\s\S]*HUB-06[\s\S]*Spec: MISSING[\s\S]*## Implement now \(2\)[\s\S]*STILL OPEN[\s\S]*ios \(beispiel\/siddur-ios\)[\s\S]*Decided: Name über zwei Zeilen/);
});

test('apply skips stale decisions and says so', t => {
  const p = project(t);
  const r = p.run(['apply', '-'], paste({
    'HUB-04': { from: 'new', status: 'now' }, 'HUB-05': { from: 'new', status: 'now', choice: 'Old option' },
    'HUB-99': { from: 'new', status: 'now' }, 'HUB-06': { from: 'new', status: 'later' }
  }));
  assert.equal(r.status, 2);
  assert.equal(r.stderr.match(/SKIPPED/g).length, 3);
  assert.equal(p.item('HUB-04').status, 'testable');
  assert.equal(p.item('HUB-05').status, 'new');
  assert.equal(p.item('HUB-06').status, 'later');
});

test('apply refuses decisions of another project', t => {
  const r = project(t, { ...example(), project: 'Other' }).run(['apply', '-'], paste({}));
  assert.equal(r.status, 1);
});

test('build embeds data and pictures safely', t => {
  const data = example();
  data.items[4].title = '</script><script>alert(1)</script> $& $1';
  const p = project(t, data);
  fs.writeFileSync(path.join(p.dir, 'svg/HUB-05.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><image href="shot.png"/></svg>');
  assert.match(p.run(['build']).stderr, /shot\.png not found/);
  fs.writeFileSync(path.join(p.dir, 'svg/shot.png'), 'PNG');
  assert.equal(p.run(['build']).status, 0);
  const html = fs.readFileSync(path.join(p.dir, 'intake.html'), 'utf8');
  const built = JSON.parse(html.match(/id="data">(.*?)<\/script>/)[1]);
  assert.equal(built.items[4].title, data.items[4].title);
  assert.match(Buffer.from(built.items[4].svg.split(',')[1], 'base64').toString(), /href="data:image\/png;base64,UE5H"/);
});
