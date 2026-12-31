import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { spawn, spawnSync } from 'node:child_process';
import { validate, fromIssue, toBody } from '../intake.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const repoRoot = root;
const json = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const config = () => json('example/intake.json');
const issues = () => json('example/issues.json');
const item = nr => fromIssue(issues().find(i => i.number === nr), config().repos).item;

function project(t, { list = issues(), settings = config(), labels = ['bug', 'enhancement'] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'intake-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  fs.mkdirSync(path.join(dir, 'svg'));
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.copyFileSync(path.join(root, 'test/fake-gh.txt'), path.join(dir, 'bin/gh.mjs'));
  fs.writeFileSync(path.join(dir, 'bin/gh'), `#!/bin/sh\nexec "${process.execPath}" "${dir}/bin/gh.mjs" "$@"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'intake.json'), JSON.stringify(settings));
  const file = path.join(dir, 'db.json');
  const all = [...new Set([...labels, ...list.flatMap(i => i.labels.map(l => l.name))])];
  fs.writeFileSync(file, JSON.stringify({ issues: list, labels: all, releases: { 'beispiel/siddur-ios': { 'v1.3.0': ['4f1c2ab'], main: ['4f1c2ab'] }, 'beispiel/siddur-web': { 'v1.3.0': ['4f1c2ab'], main: ['4f1c2ab'] }, 'beispiel/siddur-android': { 'v1.2.0': ['9d03e7c'], main: ['9d03e7c'] } } }));
  const db = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  return {
    dir, db,
    change: f => { const d = db(); f(d); fs.writeFileSync(file, JSON.stringify(d)); },
    run: (args, input) => spawnSync(process.execPath, [path.join(root, 'intake.mjs'), ...args, dir],
      { input: typeof input === 'object' ? JSON.stringify(input) : input, encoding: 'utf8', env: { ...process.env, FAKE_GH: file, PATH: `${dir}/bin${path.delimiter}${process.env.PATH}` } }),
    issue: nr => db().issues.find(i => i.number === nr),
    item: nr => fromIssue(db().issues.find(i => i.number === nr), settings.repos).item,
    page: () => JSON.parse(fs.readFileSync(path.join(dir, 'intake.html'), 'utf8').match(/id="data">(.*?)<\/script>/)[1])
  };
}
const paste = decisions => 'Some text\n\n```json\n' + JSON.stringify({ project: 'Siddur (Beispiel)', decisions }, null, 2) + '\n```\n';
const ACCEPT = 'Abnahme:\nGerät: iPad\nSchritte: quer drehen\nErwartet: beide Ränder gleich breit';
const PROOF = {
  'So testest du': '\n1. Quer drehen → beide Ränder gleich breit', 'Testen in': 'iOS 1.3.0, web 1.3.0', 'Vorher': 'iOS 1.2.0: rechter Rand 644, erwartet 720',
  'Geht': 'iOS 4f1c2ab auf iPad (Simulator), web 4f1c2ab auf Safari', 'Selbst entschieden': 'nichts'
};
const proof = (change = {}) => Object.entries({ ...PROOF, ...change }).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`).join('\n');
const request = { type: 'bug', title: 'New one', desc: `Broken.\n\n${ACCEPT}`, platforms: ['web'], source: 'testflight:new-1', distinct: 'Am nächsten: #7, dort geht es um das Widget.' };
const labels = i => i.labels.map(l => l.name).sort();

test('the example is valid', () => {
  for (const i of issues()) assert.equal(fromIssue(i, config().repos).problem, '', i.title);
});

test('the committed example page is up to date, and the example is read-only', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'intake-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  fs.cpSync(path.join(root, 'example'), dir, { recursive: true });
  const run = (...args) => spawnSync(process.execPath, [path.join(root, 'intake.mjs'), ...args, dir], { input: JSON.stringify([request]), encoding: 'utf8' });
  assert.equal(run('build').status, 0);
  assert.ok(fs.readFileSync(path.join(dir, 'intake.html'), 'utf8') === fs.readFileSync(path.join(root, 'example/intake.html'), 'utf8'), 'run: node intake.mjs build example');
  assert.match(run('add', '-').stderr, /read-only/);
});

test('validate names the problem', () => {
  const cases = [
    [{ status: 'open' }, /status must be/], [{ platforms: ['tv'] }, /platforms must be/], [{ spec: 'FS-01.1' }, /unknown field/],
    [{ options: ['only one'] }, /2–4/], [{ options: 'text' }, /2–4/], [{ question: undefined }, /need a "question"/],
    [{ proposal: 3 }, /0-based index/], [{ reason: undefined }, /needs a "reason"/], [{ choice: 'nope' }, /choice must be/],
    [{ status: 'testable' }, /needs a "result"/], [{ note: 5 }, /"note" must be text/]
  ];
  for (const [change, expected] of cases) assert.match(validate({ ...item(5), ...change }, config().repos).join('\n'), expected);
});

test('a rule cites two cases or comes from the user', () => {
  const rule = { ...item(8), desc: 'Nur aus #4, und nochmal #4.' };
  assert.match(validate(rule, config().repos).join(), /#8: a rule must cite at least two/);
  assert.deepEqual(validate({ ...rule, source: 'Entscheidung 22.12.' }, config().repos), []);
});

test('an item survives the way to GitHub and back, also after an edit in the browser', () => {
  const it = { ...item(5), desc: 'Text mit ``` und\n```json\n{}\n```\nEnde', note: 'Zeile 1\n```intake\nZeile 2\n```' };
  const issue = { ...issues().find(i => i.number === 5), body: toBody(it) };
  assert.deepEqual(fromIssue(issue, config().repos).item, it);
  assert.deepEqual(fromIssue({ ...issue, body: issue.body.replace(/\n/g, '\r\n') + 'Nachtrag' }, config().repos).item, { ...it, desc: it.desc + '\n\n\nNachtrag' });
});

test('an issue somebody wrote on GitHub is an undecided request', () => {
  assert.deepEqual(item(9), {
    id: '#9', type: 'bug', status: 'new', title: 'Kopfleiste verdeckt die erste Zeile', desc: 'Beim Öffnen eines Gebets liegt die Kopfleiste über der ersten Zeile.',
    platforms: [], created: '2026-12-21', url: 'https://github.com/beispiel/siddur-core/issues/9', source: 'GitHub: mitarbeiter'
  });
});

test('a broken issue is reported, shown as text and never overwritten', t => {
  const p = project(t);
  p.change(d => {
    d.issues[4].body = 'Text\n\n```intake\n{ "source": \n```';
    d.issues[6].body = d.issues[6].body.replace('"proposal": 0', '"proposal": 9');
  });
  const before = p.issue(5).body;
  const r = p.run(['build']);
  assert.equal(r.status, 0);
  assert.match(r.stderr, /CHECK #5: .*not valid JSON[\s\S]*CHECK #7: .*0-based index/);
  assert.equal(p.page().items.length, 9);
  assert.equal(p.page().items[6].options, undefined);
  assert.equal(p.run(['apply', '-'], paste({ '#5': { from: 'new', status: 'later' }, '#7': { from: 'new', status: 'later' } })).status, 2);
  assert.match(p.run(['update', '-'], [{ id: '#5', title: 'x' }]).stderr, /repair it on GitHub/);
  assert.equal(p.issue(5).body, before);
  assert.equal(p.run(['update', '-'], [{ id: '#7', proposal: 1 }]).status, 0); // readable, so the agent can repair it
  assert.equal(p.item(7).proposal, 1);
});

test('an issue closed by a merge still waits for the user', t => {
  const p = project(t);
  p.change(d => { d.issues[3].state = 'CLOSED'; d.issues[3].stateReason = 'COMPLETED'; });
  assert.match(p.run(['build']).stderr, /CHECK #4: was closed on GitHub, but is still "testable"/);
  assert.equal(p.page().items[3].status, 'testable');
  p.run(['apply', '-'], paste({ '#4': { from: 'testable', status: 'now', note: 'iPad findet nichts' } }));
  assert.equal(p.issue(4).state, 'OPEN');
});

test('add creates labelled issues, forces status new and skips known machine sources', t => {
  const p = project(t, { settings: { ...config(), known: ['testflight:old'] } });
  const batch = [{ ...request, id: '#1', status: 'done', choice: 'x' }, { ...request, title: 'Same report, second request' }, { ...request, source: 'testflight:old' }];
  const r = p.run(['add', '-'], batch);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /added #10 [^\n]*\n  no picture: /);
  assert.match(r.stdout, /skipped "New one": testflight:old[\s\S]*Big picture[\s\S]*#11 Same report/);
  assert.doesNotMatch(r.stdout, /#8 /); // rules are not evidence for rules
  assert.equal(p.item(10).status, 'new');
  assert.deepEqual(labels(p.issue(10)), ['bug', 'web']);
  assert.match(p.run(['add', '-'], batch).stdout, /skipped "New one": testflight:new-1 is already #1[01]/);
  assert.equal(p.issue(12), undefined);
});

test('add wants every request compared with the open issues first', t => {
  const p = project(t);
  const r = p.run(['add', '-'], [request, { ...request, title: 'Second', distinct: undefined }]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Open issues:[\s\S]*#7 bug · Kleines Widget[\s\S]*Closed issues:\n  #1 done · [^\n]*\n  #2 rejected · [\s\S]*New requests:[\s\S]*New one[\s\S]*"Second": "distinct" is missing/);
  assert.doesNotMatch(r.stderr, /"New one": "distinct"/); // already compared
  assert.equal(p.db().writes, undefined);
  p.run(['add', '-'], [request]);
  assert.doesNotMatch(p.issue(10).body, /distinct|Am nächsten/);
});

test('add creates nothing when one request is invalid or holds an e-mail address', t => {
  const p = project(t);
  for (const bad of [{ type: 'idea' }, { platforms: [] }, { desc: '' }, { desc: 'Von miriam@example.org' }]) {
    assert.equal(p.run(['add', '-'], [request, { ...request, ...bad }]).status, 1);
  }
  assert.equal(p.db().writes, undefined);
});

test('update refines, but decides nothing', t => {
  const p = project(t);
  for (const bad of [{ status: 'now' }, { status: 'testable', result: 'x' }, { choice: 'x' }, { id: '#99' }]) {
    assert.equal(p.run(['update', '-'], [{ id: '#5', title: 'Neu' }, { id: '#6', ...bad }]).status, 1);
  }
  assert.equal(p.db().writes, undefined);
  assert.equal(p.run(['update', '-'], [{ id: '#5', question: null, options: null, proposal: null, reason: null }]).status, 0);
  assert.equal(p.item(5).options, undefined);
});

test('from decision to accepted fix', t => {
  const p = project(t);
  const step = (cmd, input) => { const r = p.run([cmd, '-'], input); assert.equal(r.status, 0, r.stderr); };
  p.change(d => d.issues[6].labels.push({ name: 'help wanted' }));
  step('apply', paste({ '#7': { from: 'new', status: 'now', choice: item(7).options[0] } }));
  assert.deepEqual(labels(p.issue(7)), ['bug', 'help wanted', 'intake:now', 'ios']);
  assert.match(p.run(['update', '-'], [{ id: '#7', status: 'testable' }]).stderr, /needs a "result"/);
  step('update', [{ id: '#7', status: 'testable', result: proof() }]);
  assert.match(p.issue(7).comments.at(-1).body, /Umgesetzt, bitte prüfen[\s\S]*beide Ränder gleich breit/);
  step('apply', paste({ '#7': { from: 'testable', status: 'now', choice: item(7).options[0], note: 'iPad nicht' } }));
  assert.equal(p.item(7).result, undefined); // a rework needs a new check
  assert.match(p.issue(7).comments.at(-1).body, /Nachbessern[\s\S]*iPad nicht/);
  step('update', [{ id: '#7', status: 'testable', result: proof({ 'Geändert': 'auch iPad.' }), note: null }]);
  step('apply', paste({ '#7': { from: 'testable', status: 'done', choice: item(7).options[0] } }));
  assert.equal(p.issue(7).stateReason, 'COMPLETED');
  assert.deepEqual(labels(p.issue(7)), ['bug', 'help wanted', 'ios']);
  assert.equal(p.item(7).status, 'done');
  assert.equal(p.item(7).desc, item(7).desc);
  step('apply', paste({ '#6': { from: 'new', status: 'rejected' } }));
  assert.equal(p.item(6).status, 'rejected');
});

test('apply prints the brief', t => {
  const r = project(t).run(['apply', '-'], paste({
    '#7': { from: 'new', status: 'now', choice: item(7).options[0], note: 'Also on ``` iPad' },
    '#6': { from: 'new', status: 'new', note: 'Which ones?' }, '#5': { from: 'new', status: 'now' }, '#9': { from: 'new', status: 'now' }
  }));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /## Refine \(1\)[\s\S]*#6[\s\S]*## Implement now \(3\)[\s\S]*STILL OPEN[\s\S]*ios \(beispiel\/siddur-ios\)[\s\S]*Decided: Name über zwei Zeilen[\s\S]*#9[\s\S]*Where: MISSING/);
});

test('apply skips stale decisions and says so', t => {
  const p = project(t);
  const r = p.run(['apply', '-'], paste({
    '#4': { from: 'new', status: 'now' }, '#5': { from: 'new', status: 'now', choice: 'Old option' },
    '#99': { from: 'new', status: 'now' }, '#7': { from: 'new', status: 'testable' }, '#6': { from: 'new', status: 'later' }
  }));
  assert.equal(r.status, 2);
  assert.equal(r.stderr.match(/SKIPPED/g).length, 4);
  assert.deepEqual([4, 5, 6, 7].map(n => p.item(n).status), ['testable', 'new', 'later', 'new']);
});

test('a failure on the way never looks like an open question', t => {
  const p = project(t);
  p.change(d => { d.failOn = 'edit'; });
  assert.equal(p.run(['apply', '-'], paste({ '#4': { from: 'testable', status: 'done' } })).status, 1);
  assert.match(p.run(['build']).stderr, /CHECK #4/);
  assert.equal(p.item(4).status, 'testable');
});

test('the old format and decisions of another project are refused', t => {
  assert.match(project(t, { settings: { ...config(), items: [] } }).run(['build']).stderr, /still holds requests/);
  assert.equal(project(t, { settings: { ...config(), project: 'Other' } }).run(['apply', '-'], paste({})).status, 1);
});

test('the picture after the fix is a screenshot and only shown while testing', t => {
  const p = project(t);
  const svg = (name, body) => fs.writeFileSync(path.join(p.dir, `svg/${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`);
  for (const id of ['4', '7']) { svg(id, '<text>pre</text>'); svg(`${id}-post`, '<text>drawn</text>'); }
  assert.match(p.run(['build']).stderr, /4-post\.svg must contain a real screenshot/);
  svg('4-post', '<image href="a.jpg"/>');
  assert.match(p.run(['build']).stderr, /a\.jpg not found/);
  fs.writeFileSync(path.join(p.dir, 'svg/a.jpg'), 'JPG');
  assert.equal(p.run(['build']).status, 0);
  const text = nr => decodeURIComponent(p.page().items[nr - 1].svg.replace('data:image/svg+xml;charset=utf-8,', ''));
  assert.match(text(4), /base64,SlBH/);
  assert.equal(p.page().items[3].post, true);
  assert.match(text(7), /pre/);
});

test('pictures go to GitHub with the issue and stay there', t => {
  const p = project(t);
  const file = name => path.join(p.dir, 'svg', name);
  const svg = (name, body) => fs.writeFileSync(file(name), `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10">${body}</svg>`);
  svg('neu.svg', '<rect width="9" height="9"/>');
  for (const picture of ['fehlt.svg', '../neu.svg', '7.svg']) assert.equal(p.run(['add', '-'], [{ ...request, picture }]).status, 1);
  svg('mail.svg', '<text>miriam@example.org</text>');
  assert.match(p.run(['add', '-'], [{ ...request, picture: 'mail.svg' }]).stderr, /e-mail address/);
  // The PNG holds one moment, often an empty one: a film has to become a row of still pictures first.
  for (const film of ['<style>@keyframes f { to { opacity: 1 } } rect { opacity: 0; animation: f 3s }</style><rect width="9" height="9"/>', '<rect width="9" height="9"><animate attributeName="x" to="9" dur="1s"/></rect>']) {
    svg('film.svg', film);
    assert.match(p.run(['add', '-'], [{ ...request, picture: 'film.svg' }]).stderr, /film\.svg is animated/);
  }
  assert.equal(p.db().writes, undefined);

  const r = p.run(['add', '-'], [{ ...request, picture: 'neu.svg' }]);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /no picture/);
  assert.ok(fs.existsSync(file('10.svg')) && !fs.existsSync(file('neu.svg')));
  const line = /!\[Intake: vorher und Vorschlag\]\(https:[^)]*\)/g;
  const [first] = p.issue(10).body.match(line);
  assert.equal(p.item(10).desc, request.desc);
  p.run(['update', '-'], [{ id: '#10', desc: `Neuer Text.\n\n${ACCEPT}` }]);
  p.run(['apply', '-'], paste({ '#10': { from: 'new', status: 'now' } }));
  assert.deepEqual(p.issue(10).body.match(line), [first]); // a new text and a decision keep the picture

  svg('besser.svg', '<rect width="5" height="5"/>');
  p.run(['update', '-'], [{ id: '#10', picture: 'besser.svg' }]);
  assert.equal(p.issue(10).body.match(line).length, 1);
  assert.notEqual(p.issue(10).body.match(line)[0], first);

  svg('10-post.svg', '<text>drawn</text>');
  const done = [{ id: '#10', status: 'testable', result: proof({ 'Nicht geprüft': 'iPhone' }) }];
  assert.match(p.run(['update', '-'], done).stderr, /real screenshot/);
  svg('10-post.svg', '<style>@keyframes f { to { opacity: 1 } }</style><image href="data:image/png;base64,iVBORw0KGgo="/>');
  assert.match(p.run(['update', '-'], done).stderr, /10-post\.svg is animated/);
  svg('10-post.svg', '<image href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" width="5" height="5"/>');
  assert.equal(p.run(['update', '-'], done).status, 0);
  assert.match(p.issue(10).comments.at(-1).body, /Nicht geprüft: iPhone[\s\S]*!\[Intake: nach der Umsetzung\]\(https:/);
});

test('comments by people are shown, those by intake are not', t => {
  const p = project(t);
  const r = p.run(['apply', '-'], paste({ '#7': { from: 'new', status: 'now', choice: item(7).options[0] } }));
  assert.match(r.stdout, /Comment by mitarbeiter, 2026-12-21:\n> Auf Android/);
  assert.equal(p.issue(7).comments.length, 2);
  p.run(['build']);
  assert.deepEqual(p.page().items[6].comments.map(c => c.by), ['mitarbeiter']);
  assert.doesNotMatch(p.issue(7).body, /Auf Android/); // stays a comment
  p.change(d => { d.issues[6].comments[0].body = 'Schreib an miriam@example.org'; });
  assert.equal(p.run(['update', '-'], [{ id: '#7', title: 'Neu' }]).status, 0); // somebody else's comment is not our input
});

test('build reports pictures that are missing on GitHub', t => {
  const p = project(t);
  const image = '<image href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" width="5" height="5"/>';
  for (const name of ['1', '4-post', '7']) fs.writeFileSync(path.join(p.dir, `svg/${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9">${image}</svg>`);
  const { stderr } = p.run(['build']);
  assert.match(stderr, /CHECK #4: the picture after the fix[\s\S]*CHECK #7: its picture is not on GitHub/);
  assert.doesNotMatch(stderr, /#1:/); // closed
  assert.equal(p.run(['update', '-'], [{ id: '#7', picture: '7.svg' }]).status, 0);
  p.change(d => { d.releases['beispiel/siddur-ios']['v1.2.0'] = ['4f1c2ab']; });
  assert.equal(p.run(['update', '-'], [{ id: '#4', status: 'testable' }]).status, 0);
  assert.doesNotMatch(p.run(['build']).stderr, /#[47]/);
});

test('build embeds text safely', t => {
  const list = issues();
  list[4].title = '</script><script>alert(1)</script> $& $1';
  const p = project(t, { list });
  assert.equal(p.run(['build']).status, 0);
  assert.equal(p.page().items[4].title, list[4].title);
});

test('a request can be discussed in public without giving away the private issue', t => {
  const p = project(t, { settings: { ...config(), discuss: 'beispiel/siddur-diskussion' } });
  const pub = { title: 'Lange Namen im Widget', desc: 'Lange Namen werden abgeschnitten.', picture: '7-public.svg' };
  const publish = (change = {}) => p.run(['update', '-'], [{ id: '#7', public: { ...pub, ...change } }]);
  fs.writeFileSync(path.join(p.dir, 'svg/7-public.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="5" height="5"/></svg>');
  assert.match(publish().stderr, /only the user opens/);

  const r = p.run(['apply', '-'], paste({ '#7': { from: 'new', status: 'discuss', choice: item(7).options[0], note: 'Geheim' } }));
  assert.match(r.stdout, /## Publish for discussion \(1\)\n\nPublic repository: beispiel\/siddur-diskussion[\s\S]*## Implement now \(0\)/);
  assert.equal(p.item(7).choice, undefined);
  assert.deepEqual(labels(p.issue(7)), ['bug', 'intake:discuss', 'ios']);
  assert.match(p.run(['build']).stderr, /CHECK #7: opened for discussion, but not published/);
  for (const bad of [{ desc: '' }, { desc: 'Siehe #12' }, { desc: 'miriam@example.org' }, { picture: 'fehlt.svg' }]) assert.equal(publish(bad).status, 1);
  assert.equal(p.db().public.length, 0);

  assert.equal(publish().status, 0);
  const [open] = p.db().public;
  assert.match(open.body, /abgeschnitten\.\n\n\*\*.*\*\*\n\n1\. Name über zwei Zeilen, Uhrzeit darunter\n2\. [\s\S]*!\[Bild zum Vorschlag\]\(https:/);
  assert.doesNotMatch(open.body, /Geheim|Gemeldet|intake|siddur-core/);
  assert.equal(p.item(7).discussion, open.url);
  assert.match(publish().stderr, /public already/);

  p.change(d => {
    d.public[0].comments = [{ author: { login: 'fremd' }, createdAt: '2026-12-22T09:00:00Z', body: 'Lieber kleiner.' }];
    d.public.push({ number: 2, url: 'https://github.com/beispiel/siddur-diskussion/issues/2', title: 'Neue Idee', state: 'OPEN', comments: [] });
  });
  const b = p.run(['build']);
  assert.match(b.stderr, /CHECK \S*diskussion\/issues\/2 "Neue Idee"/);
  assert.doesNotMatch(b.stderr, /#7/);
  assert.deepEqual(p.page().items[6].comments.map(c => c.by), ['mitarbeiter', 'fremd (öffentlich)']);

  p.run(['apply', '-'], paste({ '#7': { from: 'discuss', status: 'now', choice: item(7).options[0], note: 'Geheim' } }));
  assert.match(p.db().public[0].comments.at(-1).body, /^\*\*Entscheidung: wird umgesetzt\*\*\n\nName über zwei Zeilen, Uhrzeit darunter\n\nDanke fürs Mitdenken, @fremd!$/);
  assert.equal(p.db().public[0].state, 'OPEN');
  p.run(['apply', '-'], paste({ '#7': { from: 'now', status: 'rejected', note: 'Geheim' } }));
  assert.equal(p.db().public[0].stateReason, 'NOT_PLANNED');
  assert.doesNotMatch(JSON.stringify(p.db().public), /Geheim/);
});

test('the discussion never goes to a repository with code, and needs a named one', t => {
  assert.match(project(t, { settings: { ...config(), discuss: 'beispiel/siddur-ios' } }).run(['build']).stderr, /separate public repository/);
  const p = project(t);
  assert.match(p.run(['apply', '-'], paste({ '#7': { from: 'new', status: 'discuss' } })).stdout, /Public repository: MISSING/);
  assert.match(p.run(['update', '-'], [{ id: '#7', public: { title: 'x', desc: 'y' } }]).stderr, /"discuss" is missing/);
});

test('the online copy holds the page and gives the decisions back', async t => {
  const docs = new Map();
  let clock = 0;
  const root = '/v1/projects/lobby-test/databases/(default)/documents';
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    if (req.headers.authorization !== 'Bearer owner') return res.writeHead(403).end('{}');
    if (req.url === `${root}:commit`) {
      for (const w of JSON.parse(body).writes) w.delete ? docs.delete(w.delete) : docs.set(w.update.name, { ...w.update, fields: { ...(w.updateMask && docs.get(w.update.name).fields), ...w.update.fields }, updateTime: String(++clock) });
      return res.end('{}');
    }
    const prefix = `${req.url.split('?')[0].slice(4)}/`;
    res.end(JSON.stringify({ documents: [...docs.values()].filter(d => d.name.startsWith(prefix) && !d.name.slice(prefix.length).includes('/')) }));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const p = project(t, { settings: { ...config(), online: 'lobby-test' } });
  const run = (...args) => new Promise(done => {
    const c = spawn(process.execPath, [path.join(repoRoot, 'intake.mjs'), ...args, p.dir], { env: { ...process.env, FAKE_GH: path.join(p.dir, 'db.json'), FIRESTORE_EMULATOR_HOST: `127.0.0.1:${server.address().port}`, PATH: `${p.dir}/bin${path.delimiter}${process.env.PATH}` } });
    let out = '';
    c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; });
    c.on('close', status => done({ status, out }));
  });
  const name = doc => `${root.slice(4)}/projects/siddur/${doc}`;
  const draft = (nr, decision) => docs.set(name(`intake_drafts/${nr}`), { name: name(`intake_drafts/${nr}`), updateTime: String(++clock), fields: { draft: { stringValue: '{}' }, decision: { stringValue: decision ? JSON.stringify(decision) : '' } } });
  const page = () => gunzipSync(Buffer.from(docs.get(name('intake_page/0')).fields.data.bytesValue, 'base64')).toString();

  docs.set(name('intake_page/3'), { name: name('intake_page/3') }); // left over from a larger page
  assert.equal((await run('publish')).status, 0);
  assert.equal(page(), fs.readFileSync(path.join(p.dir, 'intake.html'), 'utf8'));
  assert.equal(docs.has(name('intake_page/3')), false);
  assert.match((await run('apply', 'online')).out, /No decisions/);

  // A release takes along what waits for it, on all its platforms and once the build can be installed.
  const ago = minutes => new Date(Date.now() - minutes * 60_000).toISOString();
  p.change(d => { d.issues.push({ ...d.issues[4], number: 50, title: 'Beide Apps', url: 'https://github.com/beispiel/siddur-core/issues/50', labels: ['bug', 'ios', 'android', 'intake:now'].map(name => ({ name })), comments: [],
    body: toBody({ desc: `Kaputt.\n\n${ACCEPT}`, source: 'Chat', result: proof({ 'Testen in': undefined, 'Geht': 'iOS 4f1c2ab auf iPad (Simulator), Android 9d03e7c auf Tablet (Emulator)' }) }) }); });
  p.change(d => { d.issues.push({ ...d.issues.at(-1), number: 51, title: 'Nur Korpus', labels: ['bug', 'core', 'intake:now'].map(name => ({ name })),
    body: toBody({ desc: `Kaputt.\n\n${ACCEPT}`, source: 'Chat', result: proof({ 'Testen in': undefined, 'Geht': 'core 7777777 auf iPad (Simulator)' }) }) }); });
  p.change(d => { d.releases['beispiel/siddur-core'] = { 'v2.0.0': ['7777777'], main: ['7777777'] }; });
  p.change(d => { d.latest = { 'beispiel/siddur-ios': { tag: 'v1.3.0', at: ago(90) } }; });
  assert.equal((await run('publish')).status, 0);
  assert.equal(p.item(50).status, 'now'); // Android has no release yet
  p.change(d => { d.latest['beispiel/siddur-android'] = { tag: 'v1.2.0', at: ago(5) }; d.latest['beispiel/siddur-core'] = { tag: 'v2.0.0', at: ago(90) }; });
  const soon = await run('publish');
  assert.match(soon.out, /Released, but maybe not ready to install yet: #50\. Publish again after \d\d:\d\d/);
  assert.equal(p.item(50).status, 'now');
  p.change(d => { d.latest['beispiel/siddur-android'].at = ago(31); });
  const moved = await run('publish');
  assert.match(moved.out, /#50 can be tested in iOS 1\.3\.0 \(TestFlight\), Android 1\.2\.0 \(interner Test\)/);
  assert.equal(p.item(50).status, 'testable');
  assert.match(p.item(50).result, /gleich breit\nTesten in: iOS 1\.3\.0 \(TestFlight\), Android 1\.2\.0 \(interner Test\)\nVorher: /);
  assert.match(p.issue(50).comments.at(-1).body, /^\*\*Umgesetzt, bitte prüfen\*\*\n\nSo testest du/);
  assert.match(page(), /"testIn":"iOS 1\.3\.0/); // the page that goes online knows it already
  // The text reaches people inside the apps: it waits until every app carries the released text.
  assert.match(moved.out, /Released in core 2\.0\.0, but not yet in the newest release of ios, android: #51/);
  assert.equal(p.item(51).status, 'now');
  const lock = (text, contract) => JSON.stringify({ artifacts: { 'siddur_bundle.json': { sha256: text }, 'contracts/a.json': { sha256: contract } } });
  p.change(d => { d.files = { 'beispiel/siddur-core/data/corpus.lock.json?ref=v2.0.0': lock('neu', '1'), 'beispiel/siddur-ios/corpus.lock.json?ref=v1.3.0': lock('neu', '2'), 'beispiel/siddur-android/corpus.lock.json?ref=v1.2.0': lock('alt', '1') }; });
  assert.match((await run('publish')).out, /not yet in the newest release of android: #51/);
  assert.equal(p.item(51).status, 'now');
  p.change(d => { d.files['beispiel/siddur-android/corpus.lock.json?ref=v1.2.0'] = lock('neu', '1'); });
  assert.match((await run('publish')).out, /#51 can be tested in iOS 1\.3\.0 \(TestFlight\), Android 1\.2\.0 \(interner Test\), core 2\.0\.0/);
  assert.equal(p.item(51).status, 'testable');
  assert.doesNotMatch((await run('publish')).out, /#50 can be tested/); // once

  draft(7, { from: 'new', status: 'later', note: 'Vom Handy' });
  draft(6, null); // only begun
  draft(4, { from: 'new', status: 'now', note: 'Veraltet' });
  const r = await run('apply', 'online');
  assert.equal(r.status, 2);
  assert.match(r.out, /SKIPPED #4: .*Veraltet/);
  assert.equal(p.item(7).note, 'Vom Handy');
  assert.deepEqual([...docs.keys()].filter(k => k.includes('drafts')), [name('intake_drafts/6')]);
  assert.match(page(), /Vom Handy/);

  // Reports from the feedback chat: fetched once, and their status goes back to the reporter.
  const value = v => Array.isArray(v) ? { arrayValue: { values: v.map(value) } } : typeof v === 'object' ? { mapValue: { fields: fields(v) } } : typeof v === 'number' ? { integerValue: String(v) } : typeof v === 'boolean' ? { booleanValue: v } : { stringValue: v };
  const fields = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, value(v)]));
  const id = n => `0000000${n}-1111-4111-8111-111111111111`;
  const report = (n, more) => docs.set(name(`feedback/${id(n)}`), { name: name(`feedback/${id(n)}`), fields: fields({ name: 'Miriam L.', context: 'Siddur 1.0 · Mincha', createdAt: '2026-12-23T09:00:00Z', done: true, pictures: 0, messages: [{ by: 'user', text: `Wort ${n}`, pictures: 0 }], reports: [], ...more }) });
  report(1, { pictures: 1, reports: [{ type: 'text', title: 'Zeile fehlt', place: 'Mincha', seen: 's', expected: '', guess: '', pictures: [1], halachic: true, private: false }] });
  docs.set(name(`feedback/${id(1)}/pictures/1`), { name: name(`feedback/${id(1)}/pictures/1`), fields: { data: { bytesValue: 'SlBH' } } });
  report(2, { owner: true, tags: ['v2', 'look'], reports: [{ type: 'text', area: 'labels', title: 'HaMason', place: 'Startseite', seen: 's', expected: '', guess: '', pictures: [], halachic: false, private: false }] });
  report(4, { owner: false, tags: [] });
  report(3, { done: false, createdAt: new Date().toISOString() }); // still talking
  const first = await run('inbox');
  assert.equal(first.status, 0, first.out);
  assert.match(first.out, /# Inbox: 3 new[\s\S]*## lobby:00000001[\s\S]*Miriam L\.[^\n]*\nWritten by the user of this intake: not recorded[^\n·]*\n[\s\S]*> Wort 1[\s\S]*HALACHA[\s\S]*> Title: Zeile fehlt\n> Place[\s\S]*No reading by the AI/);
  assert.match(first.out, /## lobby:00000002[^#]*intake: yes, checked by login · Marked: v2, look\n[^#]*> Title: HaMason\n> Area: labels\n/);
  assert.match(first.out, /## lobby:00000004[^#]*intake: no\n/);
  assert.equal(fs.readFileSync(path.join(p.dir, 'svg/lobby-00000001-1.jpg'), 'utf8'), 'JPG');
  p.change(d => { d.issues.find(i => i.number === 7).body = `Gemeldet von: Miriam L. (lobby:${id(1)})\n\n${d.issues.find(i => i.number === 7).body}`; });
  assert.match((await run('publish')).out, /Told the reporters: 1 new status/);
  assert.deepEqual([1, 2].map(n => docs.get(name(`feedback/${id(n)}`)).fields.status?.stringValue), ['planned', undefined]);
  assert.match(docs.get(name(`feedback/${id(1)}`)).fields.name.stringValue, /Miriam/); // the rest stays
  assert.match((await run('publish')).out, /reporters: 0/);
  assert.match((await run('inbox')).out, /Inbox: 2 new[\s\S]*lobby:00000002/);
});

test('a page that is too large for the online copy names its largest pictures', t => {
  const p = project(t, { settings: { ...config(), online: 'lobby-test' } });
  for (const [nr, size] of [[6, 1e6], [7, 7e6]]) fs.writeFileSync(path.join(p.dir, `svg/${nr}.svg`), `<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,${crypto.randomBytes(size).toString('base64')}"/></svg>`);
  const r = spawnSync(process.execPath, [path.join(root, 'intake.mjs'), 'publish', p.dir], { encoding: 'utf8', env: { ...process.env, FAKE_GH: path.join(p.dir, 'db.json'), FIRESTORE_EMULATOR_HOST: '127.0.0.1:1', PATH: `${p.dir}/bin${path.delimiter}${process.env.PATH}` } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /too large for the online copy: 8\.\d MB compressed, at most 7\.2\.[^\n]*The largest: #7 \(7\.0 MB\), #6 \(1\.0 MB\)/);
});

test('the online copy needs a project', t => {
  assert.match(project(t).run(['publish']).stderr, /"online" is missing/);
});

test('a closer look brings back one screenshot per option', t => {
  const p = project(t);
  const file = name => path.join(p.dir, 'svg', name);
  const jpg = n => Buffer.from([0xff, 0xd8, 0xff, n]);
  ['a', 'b'].forEach((n, i) => fs.writeFileSync(file(`${n}.jpg`), jpg(i)));
  fs.writeFileSync(file('fake.jpg'), 'PNG');
  fs.writeFileSync(file('big.jpg'), Buffer.concat([jpg(0), Buffer.alloc(400_000)]));
  const show = (variants, change = {}) => p.run(['update', '-'], [{ id: '#7', variants, ...change }]);
  assert.match(show(['a.jpg', 'b.jpg']).stderr, /only the user asks/);

  const r = p.run(['apply', '-'], paste({ '#7': { from: 'new', status: 'look', choice: item(7).options[0], note: 'Auch groß' } }));
  assert.match(r.stdout, /## Closer look[^\n]*\(1\)[\s\S]*#7[\s\S]*Note: Auch groß[\s\S]*## Publish/);
  assert.deepEqual(labels(p.issue(7)), ['bug', 'intake:look', 'ios']);
  assert.equal(p.item(7).choice, undefined);
  // A new note for versions that are ordered already
  assert.match(p.run(['apply', '-'], paste({ '#7': { from: 'look', status: 'look', note: 'Auch im Querformat' } })).stdout, /## Closer look[^\n]*\(1\)[\s\S]*Note: Auch im Querformat/);
  assert.deepEqual(labels(p.issue(7)), ['bug', 'intake:look', 'ios']);
  const writes = p.db().writes;
  for (const bad of [['a.jpg'], ['a.jpg', 'a.jpg'], ['a.jpg', 'fehlt.jpg'], ['a.jpg', '../b.jpg'], ['a.jpg', 'fake.jpg'], ['a.jpg', 'big.jpg'], 'a.jpg']) assert.equal(show(bad).status, 1);
  assert.match(show(['a.jpg', 'b.jpg'], { options: ['1', '2', '3'] }).stderr, /one option per variant/);
  assert.equal(p.db().writes, writes);

  p.change(d => { d.failOn = 'comment'; });
  assert.equal(show(['a.jpg', 'b.jpg']).status, 1);
  assert.equal(p.item(7).status, 'look'); // a failed upload does not look finished
  p.change(d => { delete d.failOn; });

  assert.equal(show(['a.jpg', 'b.jpg'], { options: ['Zwei | Zeilen', 'Klein'], proposal: 1 }).status, 0);
  assert.match(p.issue(7).comments.at(-1).body, /Varianten zur Auswahl[\s\S]*Zwei \\\| Zeilen \| Klein \|\n\| !\[Intake: Variante 1, a\.jpg\]\(https:[^|]*\| !\[Intake: Variante 2, b\.jpg\]\(https:/);
  assert.deepEqual([p.item(7).status, p.item(7).note], ['new', undefined]);
  p.run(['build']);
  const shown = p.page().items[6];
  assert.deepEqual(shown.variants, [0, 1].map(n => `data:image/jpeg;base64,${jpg(n).toString('base64')}`));
  assert.deepEqual(shown.comments.map(c => c.by), ['mitarbeiter']);
  p.run(['update', '-'], [{ id: '#7', options: ['Neu', 'Anders'] }]);
  p.run(['build']);
  assert.equal(p.page().items[6].variants, undefined); // old pictures never stand next to new options
});

test('the page offers a closer look in every state that is not finished', () => {
  const html = fs.readFileSync(new URL('../template.html', import.meta.url), 'utf8');
  const actionsFor = new Function(`${html.match(/^const actionsFor = .*$/m)[0]} return actionsFor;`)();
  for (const status of ['new', 'look', 'discuss', 'now', 'next', 'later', 'rejected']) assert.ok(actionsFor({ status }).includes('look'), status);
  assert.deepEqual(actionsFor({ status: 'testable' }), ['done', 'rework']);
});

test('comparison branches are named for deletion as soon as nobody needs them', t => {
  const p = project(t);
  for (const n of ['a', 'b', 'c']) fs.writeFileSync(path.join(p.dir, 'svg', `${n}.jpg`), Buffer.from([0xff, 0xd8, 0xff, n.charCodeAt(0)]));
  const cleanUp = r => { assert.equal(r.status, 0, r.stderr); return r.stdout.match(/^CLEAN UP .*$/gm) ?? []; };
  const decide = (from, status, id = '#7') => cleanUp(p.run(['apply', '-'], paste({ [id]: { from, status } })));
  const show = (...variants) => cleanUp(p.run(['update', '-'], [{ id: '#7', options: variants, proposal: 0, variants }]));
  assert.deepEqual(decide('new', 'later', '#6'), []); // never compared, so there is no branch

  assert.deepEqual(decide('new', 'look'), []);
  assert.deepEqual(show('a.jpg', 'b.jpg'), []);
  assert.deepEqual(decide('new', 'look'), []); // the favourite may come back in the next round
  assert.match(show('b.jpg', 'c.jpg')[0], /^CLEAN UP #7: .*intake\/7-\*.*earlier rounds/);
  assert.match(decide('new', 'now')[0], /^CLEAN UP #7: .*intake\/7-\*.*except/);
  assert.doesNotMatch(decide('now', 'later')[0], /except/);
  assert.equal(decide('later', 'look').length, 0);
  assert.equal(decide('look', 'rejected').length, 1);
});

test('a decision during the first closer look names the branches, too', t => {
  const p = project(t);
  p.run(['apply', '-'], paste({ '#7': { from: 'new', status: 'look' } }));
  assert.match(p.run(['apply', '-'], paste({ '#7': { from: 'look', status: 'rejected' } })).stdout, /^CLEAN UP #7: /m);
});

test('a comment after the decision brings the request back', t => {
  const p = project(t);
  const say = (nr, body, day) => p.change(d => (d.issues.find(i => i.number === nr).comments ??= []).push({ author: { login: 'anna' }, createdAt: `2026-12-${day}T09:00:00Z`, body }));
  const isNew = nr => (p.item(nr).comments ?? []).filter(c => c.isNew).map(c => c.text);
  p.run(['apply', '-'], paste({ '#7': { from: 'new', status: 'later' }, '#6': { from: 'new', status: 'rejected' }, '#5': { from: 'new', status: 'discuss' } }));
  assert.deepEqual(isNew(7), []); // the older comment was known
  for (const nr of [7, 6, 5]) say(nr, 'Neuer Vorschlag', 23);
  say(9, 'Noch nicht entschieden', 23);
  assert.deepEqual([7, 6, 5, 9].map(nr => isNew(nr).length), [1, 1, 1, 0]);
  const b = p.run(['build']);
  assert.match(b.stdout, /NEW COMMENT #5 \(discuss\)[^\n]*\nNEW COMMENT #6 \(rejected\)[^\n]*anna, 2026-12-23\nNEW COMMENT #7 \(later\)/);
  assert.match(p.run(['brief']).stdout, /## New comments since the decision \(2\)[\s\S]*Status: later\n### #7[\s\S]*NEW comment by anna, 2026-12-23:\n> Neuer Vorschlag/);
  p.run(['update', '-'], [{ id: '#7', title: 'Verfeinert' }]);
  assert.equal(isNew(7).length, 1); // only the user's decision clears it

  const stale = p.run(['apply', '-'], paste({ '#7': { from: 'later', status: 'now', seen: 1 } }));
  assert.match(stale.stderr, /SKIPPED #7: somebody commented after/);
  p.change(d => { d.now = '2026-12-24T09:00:00Z'; });
  const r = p.run(['apply', '-'], paste({ '#7': { from: 'later', status: 'later', seen: 2 } }));
  assert.match(r.stdout, /since the decision \(1\)/);
  assert.deepEqual(isNew(7), []);
  assert.equal(p.item(7).status, 'later');
});

test('commenters get one reply after the decision', t => {
  const p = project(t);
  const say = (login, body, day, mine) => p.change(d => (d.issues.find(i => i.number === 9).comments ??= []).push({ author: { login }, viewerDidAuthor: !!mine, createdAt: `2026-12-${day}T09:00:00Z`, body }));
  const reply = (text, more) => p.run(['update', '-'], [{ id: '#9', reply: text, ...more }]);
  const decide = (from, status, day, seen) => { p.change(d => { d.now = `2026-12-${day}T09:00:00Z`; }); return p.run(['apply', '-'], paste({ '#9': { from, status, seen } })); };
  const answers = r => r.stdout.match(/## Answer the commenters[\s\S]*?(?=\n## Refine)/)[0];
  say('anna', 'Lieber so.', 20); say('ben-x', 'Ich auch.', 20); say('anna', 'Bitte!', 20);
  assert.match(reply('@anna @ben-x Danke!').stderr, /nobody waits/); // the user has not decided yet

  assert.match(answers(decide('new', 'later', 21, 3)), /commenters \(1\)[\s\S]*Mention: @anna @ben-x · Status: later\n### #9/);
  say('carl', 'Moment!', 22);
  assert.match(answers(p.run(['brief'])), /commenters \(0\)/); // first the user decides about the new comment
  p.change(d => { d.issues.find(i => i.number === 9).comments.pop(); });
  const before = p.issue(9);
  for (const [text, more, error] of [['', {}, /must be text/], ['@anna @ben Danke!', {}, /must mention @ben-x/], ['@anna @ben-x a@example.org', {}, /e-mail/], ['@anna @ben-x Danke!', { title: 'X' }, /stands alone/]]) assert.match(reply(text, more).stderr, error);
  assert.deepEqual(p.issue(9), before);
  p.change(d => { d.now = '2026-12-22T09:00:00Z'; });
  assert.match(reply('@anna @ben-x Danke euch!').stdout, /answered #9/);
  assert.equal(p.issue(9).comments.at(-1).body, '@anna @ben-x Danke euch!');
  assert.equal(p.issue(9).body, before.body);
  assert.match(reply('@anna @ben-x Danke!').stderr, /nobody waits/);
  assert.doesNotMatch(p.run(['build']).stdout, /NEW COMMENT #9/); // the reply is no news for its author

  // The reply does not make a page stale that was built before it. The next comment starts over.
  assert.match(answers(decide('later', 'next', 23, 3)), /commenters \(0\)/);
  say('anna', 'Noch etwas.', 24);
  assert.match(decide('next', 'now', 25, 3).stderr, /SKIPPED #9/);
  assert.match(answers(decide('next', 'now', 25, 4)), /Mention: @anna · /);
  say('bot', 'Danke dir, Anna!', 26, true); // answered by hand
  assert.match(answers(p.run(['brief'])), /commenters \(0\)/);
});

test('comments on pull requests appear on their request', t => {
  const p = project(t);
  const c = (login, body, day, more) => ({ author: { login, __typename: 'User' }, body, createdAt: `2026-12-${day}T09:00:00Z`, viewerDidAuthor: false, ...more });
  const pull = (repo, number, body, comments, reviews = []) => p.change(d => ((d.pulls ??= {})[repo] ??= []).push({ number, title: `PR ${number}`, url: `https://github.com/${repo}/pull/${number}`, state: 'OPEN', body, comments: { nodes: comments }, reviews: { nodes: reviews.map(r => ({ ...r, comments: { nodes: r.comments ?? [] } })) } }));
  const shown = nr => (p.page().items.find(i => i.id === `#${nr}`).comments ?? []).filter(x => x.by.includes('PR'));
  const ios = config().repos.ios, core = config().repo, name = ios.split('/')[1];
  p.run(['apply', '-'], paste({ '#7': { from: 'new', status: 'later' } }));
  p.change(d => { d.issues.find(i => i.number === 9).body = `Siehe ${name}#30.\n\n${d.issues.find(i => i.number === 9).body}`; });
  pull(ios, 3, `Refs ${core}#7`, [c('anna', 'Vorher', 21), c('dep', 'Bump', 23, { author: { login: 'dep', __typename: 'Bot' } })], [c('ben', '', 23, { comments: [c('ben', 'Zu breit', 23, { path: 'Widget.swift' })] })]);
  pull(ios, 30, 'Closes #7', [c('carl', 'Nur zu 9', 23)]); // #7 of the app repository
  pull(core, 40, 'Fixes #6', [c('dora', 'Zu 6', 23)]);
  pull(ios, 5, 'Nichts', [c('emil', 'Hallo?', 23)]);
  pull(ios, 6, 'Nichts', [c('emil', 'Hallo?', 22), c('bot', 'Ja.', 23, { viewerDidAuthor: true })]);
  const b = p.run(['build']);
  assert.equal(b.status, 0, b.stderr);
  assert.deepEqual(shown(7).map(x => [x.by, x.text, !!x.isNew]), [[`anna (PR ${name}#3)`, 'Vorher', false], [`ben (PR ${name}#3)`, 'Widget.swift:\nZu breit', true]]);
  assert.deepEqual([9, 6].map(nr => shown(nr).map(x => x.text)), [['Nur zu 9'], ['Zu 6']]);
  assert.match(b.stderr, /CHECK \S*pull\/5 "PR 5": comments by emil/);
  assert.doesNotMatch(b.stderr, /pull\/(3|6|30|40) /);
});

test('the fast lane prepares a fix before the decision, but decides nothing', t => {
  const p = project(t);
  const step = (cmd, data) => { const r = p.run([cmd, '-'], data); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  const last = nr => p.issue(nr).comments.at(-1).body;
  const lane = out => out.match(/## Fast lane[\s\S]*?(?=## New comments)/)[0];
  p.change(d => d.issues.find(i => i.number === 6).labels.push({ name: 'intake:urgent' }));
  assert.match(p.run(['build']).stderr, /CHECK #6: somebody labelled it intake:urgent/); // only the user decides that

  const out = step('apply', paste({ '#7': { from: 'new', urgent: true } }));
  assert.match(lane(out), /Fast lane \(1\)[\s\S]*NOT DECIDED: prepare[\s\S]*### #7[\s\S]*prepare the recommended option/);
  assert.match(out, /## Implement now \(0\)/);
  assert.deepEqual(labels(p.issue(7)), ['bug', 'intake:urgent', 'ios']);
  assert.match(last(7), /^\*\*Eilig\*\*/);
  assert.equal(p.item(7).choice, undefined);

  step('update', [{ id: '#7', result: 'Vorbereitet: zwei Zeilen (Entwurf).' }]);
  assert.match(last(7), /^\*\*Lösung vorbereitet, bitte entscheiden\*\*\n\nVorbereitet/);
  assert.equal(p.item(7).status, 'new');
  assert.equal((p.item(7).comments ?? []).length, (item(7).comments ?? []).length); // comments by intake are not shown
  assert.match(p.run(['build']).stdout, /URGENT #7 .*waits for the decision/);
  assert.match(lane(p.run(['brief']).stdout), /\(0\)[\s\S]*- #7 .* waits for the user/);

  assert.match(lane(step('apply', paste({ '#7': { from: 'new', status: 'now', urgent: true, choice: item(7).options[0] } }))), /DECIDED: finish[\s\S]*Decided: Name über[\s\S]*Prepared already:\n> Vorbereitet/);
  assert.match(last(7), /Entscheidung: Jetzt\*\*\n\nEilig/);
  step('update', [{ id: '#7', status: 'testable', result: proof() }]);
  assert.match(last(7), /^\*\*Umgesetzt, bitte prüfen/);
  step('apply', paste({ '#7': { from: 'testable', status: 'done', urgent: false } }));
  assert.deepEqual(labels(p.issue(7)), ['bug', 'ios']);

  // Declined although prepared; urgent again after it was put off; the mark alone can go.
  step('update', [{ id: '#5', urgent: true, result: 'Vorbereitet: Entwurf.' }]);
  assert.match(step('apply', paste({ '#5': { from: 'new', status: 'later', urgent: false } })), /PREPARED FIX #5 is not wanted[^\n]*close[^\n]*\n> Vorbereitet/);
  assert.equal(p.item(5).result, undefined);
  step('apply', paste({ '#5': { from: 'later', urgent: true, note: 'Doch wichtig' } }));
  assert.deepEqual([p.item(5).status, p.item(5).urgent, p.item(5).note], ['new', true, 'Doch wichtig']);
  step('apply', paste({ '#5': { from: 'new', urgent: false } }));
  assert.equal(p.item(5).urgent, undefined);
  assert.equal(last(5), '**Nicht mehr eilig**');
});

test('a comment that needs no action can be marked as read', t => {
  const p = project(t);
  const say = (body, day) => p.change(d => (d.issues.find(i => i.number === 7).comments ??= []).push({ author: { login: 'anna' }, createdAt: `2026-12-${day}T09:00:00Z`, body }));
  const apply = d => p.run(['apply', '-'], paste({ '#7': d }));
  const isNew = () => (p.item(7).comments ?? []).filter(c => c.isNew).length;
  p.run(['update', '-'], [{ id: '#7', note: null }]);
  apply({ from: 'new', status: 'done', choice: item(7).options[0] });
  say('Funktioniert, danke', 23);
  const before = p.issue(7), old = p.item(7);
  assert.equal(isNew(), 1);
  assert.match(p.run(['update', '-'], [{ id: '#7', read: '2026-12-24T09:00:00Z' }]).stderr, /only the user sets "read"/);

  assert.match(apply({ from: 'done', read: true, seen: 1 }).stderr, /SKIPPED #7: somebody commented/);
  const r = apply({ from: 'done', read: true, seen: 2 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /since the decision \(0\)[\s\S]*Answer the commenters \(0\)/);
  assert.equal(isNew(), 0);
  assert.deepEqual([p.issue(7).comments, p.issue(7).state, p.issue(7).labels], [before.comments, before.state, before.labels]);
  const { read, comments, ...now } = p.item(7), { comments: _, ...then } = old;
  assert.equal(read, '2026-12-23T09:00:00Z');
  assert.deepEqual(now, then); // choice, note and status stay

  say('Doch noch etwas', 24);
  assert.equal(isNew(), 1);
  apply({ from: 'done', read: true, urgent: true, seen: 3 }); // together with the fast lane
  assert.deepEqual([isNew(), p.item(7).urgent, p.item(7).status], [0, true, 'new']);
});

test('a request says how its fix will be checked before the user decides', t => {
  const p = project(t);
  for (const desc of ['Broken.', 'Broken.\n\nAbnahme:\nGerät: iPad\nSchritte: drehen', 'Broken.\n\nAbnahme:\nGerät:\nSchritte: drehen\nErwartet: gut', 'Gerät: iPad\nSchritte: drehen\nErwartet: gut']) {
    assert.match(p.run(['add', '-'], [{ ...request, desc }]).stderr, /"New one": "desc" needs a block "Abnahme:"/, desc);
  }
  assert.equal(p.db().writes, undefined);
  // Issues written on GitHub have none yet: reported in one line, not refused.
  assert.match(p.run(['build']).stderr, /^CHECK #9: no "Abnahme"/m);
  p.run(['update', '-'], [{ id: '#9', platforms: ['web'], desc: `Kopfleiste.\n\n${ACCEPT}` }]);
  assert.doesNotMatch(p.run(['build']).stderr, /Abnahme/);

  // Approved with the decision: the agent cannot make its own exam easier.
  const easier = [{ id: '#9', desc: `Kopfleiste.\n\n${ACCEPT.replace('beide Ränder gleich breit', 'sieht gut aus')}` }];
  p.run(['apply', '-'], paste({ '#9': { from: 'new', status: 'now' } }));
  assert.match(p.run(['update', '-'], easier).stderr, /#9: the user approved this "Abnahme"/);
  assert.equal(p.run(['update', '-'], [{ id: '#9', desc: `Neuer Text.\n\n${ACCEPT}, auch nach dem Entsperren` }]).status, 0); // stricter is fine
  assert.match(p.run(['update', '-'], [{ id: '#9', desc: `Neuer Text.\n\n${ACCEPT}` }]).stderr, /approved this/);
  p.change(d => { d.issues.find(i => i.number === 9).comments.push({ author: { login: 'anna' }, createdAt: '2026-12-23T09:00:00Z', body: 'Auch auf dem Handy' }); });
  assert.equal(p.run(['update', '-'], easier).status, 0); // back with the user, who decides again
});

test('nothing becomes testable without a proof', t => {
  const p = project(t);
  p.run(['apply', '-'], paste({ '#7': { from: 'new', status: 'now', choice: item(7).options[0] } }));
  const hand = (result, more) => p.run(['update', '-'], [{ id: '#7', status: 'testable', result, ...more }]);
  const before = p.issue(7);
  // Looks finished, but nobody repeated what the reporter did, and there is no build to try it in.
  assert.match(hand('Geändert: Spalte zentriert.\nTesten in: Nächster TestFlight-Build\nTests: 183/183\nNicht geprüft: Drehen auf dem iPad').stderr, /"So testest du:"[\s\S]*"Vorher: …"[\s\S]*"Geht: …"/);
  for (const [change, error] of [
    [{ 'So testest du': undefined }, /needs "So testest du:"/], [{ 'So testest du': 'auf dem iPad drehen' }, /needs "So testest du:"/],
    [{ 'Geht': undefined }, /"Geht: …"/], [{ 'Geht': '' }, /"Geht: …"/], [{ 'Geht': 'iOS 4f1c2ab auf iPad nicht möglich, Simulator dreht nicht' }, /"Geht: …"/],
    [{ 'Selbst entschieden': undefined }, /needs "Selbst entschieden: …"/], [{ 'Selbst entschieden': '' }, /needs "Selbst entschieden: …"/],
    [{ 'Geht': 'besteht' }, /"Geht" must name the commit and the device you tried it on for ios/], [{ 'Geht': 'iOS 4f1c2ab, Tests grün' }, /"Geht" must name the commit and the device/],
    [{ 'Vorher': 'war kaputt' }, /"Vorher" must name the version or commit/], [{ 'Testen in': 'Nächster TestFlight-Build' }, /"Testen in" must name the released version for ios/],
    [{ 'Testen in': 'iOS 9.9.9' }, /ios v9\.9\.9 is not a release that contains 4f1c2ab: gh: Not Found/], [{ 'Geht': 'iOS abcdef1 auf iPad' }, /ios v1\.3\.0 is not a release that contains abcdef1/]
  ]) assert.match(hand(proof(change)).stderr, error, JSON.stringify(change));
  assert.match(hand(proof(), { desc: 'Ohne.' }).stderr, /"Abnahme"/);
  assert.match(hand(proof(), { desc: null }).stderr, /ERROR: #7: "desc" must be text/);
  assert.match(hand(5).stderr, /ERROR: #7: "result" must be text/);
  // Tried on iOS only: that says nothing about Android.
  const both = { platforms: ['ios', 'android'] }, versions = 'iOS 1.3.0, Android 1.2.0';
  assert.match(hand(proof({ 'Testen in': versions }), both).stderr, /"Geht" must name the commit and the device you tried it on for android/);
  assert.match(hand(proof({ 'Testen in': versions, 'Geht': 'iOS 4f1c2ab, Android 9d03e7c auf iPhone' }), both).stderr, /the device you tried it on for ios/);
  assert.deepEqual(p.issue(7), before);
  // A new function was never broken, so it names no old version, but its test was seen failing.
  assert.equal(hand(proof({ 'Vorher': 'Test ohne die neue Zeile rot' }), { type: 'request' }).status, 0);
  assert.equal(p.item(7).status, 'testable');
});

test('a fix is handed in without a walk, but only from the main branch', t => {
  const p = project(t, { settings: { ...config(), check: { ios: 'app/walk.sh' } } });
  p.run(['apply', '-'], paste({ '#7': { from: 'new', status: 'now', choice: item(7).options[0] } }));
  const hand = commit => p.run(['update', '-'], [{ id: '#7', result: proof({ 'Testen in': undefined, 'Geht': `iOS ${commit} auf iPad (Simulator)` }) }]);
  assert.match(hand('abcdef1').stderr, /#7: ios abcdef1 is not on the main branch/); // still on a pull request
  assert.equal(p.item(7).result, undefined);
  assert.equal(hand('4f1c2ab').status, 0);
  assert.match(p.issue(7).comments.at(-1).body, /^\*\*Gebaut, wartet auf Release\*\*/); // nobody has walked yet, so it does not say "geprüft"
});

test('before a release, what is built on one platform only is named', t => {
  const p = project(t, { settings: { ...config(), check: { ios: 'app/walk.sh' } } });
  const app = path.join(p.dir, 'app');
  fs.mkdirSync(app);
  fs.writeFileSync(path.join(app, 'walk.sh'), '#!/bin/sh\necho walking\n', { mode: 0o755 });
  for (const args of [['init', '-q'], ['add', '.'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x']]) spawnSync('git', ['-C', app, ...args]);
  p.run(['apply', '-'], paste({ '#5': { from: 'new', status: 'now', choice: item(5).options[0] } }));
  p.run(['take', '5', 'Widget']);
  p.change(d => { d.commits = { 'beispiel/siddur-ios': [{ sha: 'c'.repeat(40), text: 'fix: Widget\n\nRefs beispiel/siddur-core#5', date: '2030-01-01T08:00:00Z' }] }; });
  assert.doesNotMatch(p.run(['build']).stderr, /#5/); // still being built: no reason to disturb
  const r = p.run(['check']);
  assert.match(r.stderr, /CHECK #5: built in siddur-ios ccccccc, but not for android \(taken by "Widget"\)/);
  assert.match(r.stdout, /walking/); // a release may take half of it along, but nobody should overlook it
});

test('the walk clears a release only if nothing built is missing its proof', t => {
  const p = project(t, { settings: { ...config(), check: { ios: 'app/walk.sh' } } });
  const app = path.join(p.dir, 'app');
  const git = (...args) => spawnSync('git', ['-C', app, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).stdout.trim();
  const commit = script => { fs.writeFileSync(path.join(app, 'walk.sh'), `#!/bin/sh\n${script}\n`, { mode: 0o755 }); git('add', '.'); git('commit', '-qm', 'x'); };
  fs.mkdirSync(app);
  git('init', '-q');
  commit('echo walking; exit 1');
  p.run(['apply', '-'], paste({ '#7': { from: 'new', status: 'now', choice: item(7).options[0] } }));
  assert.match(p.run(['brief']).stdout, /for a release: `intake check`/);

  p.change(d => { d.commits = { 'beispiel/siddur-ios': [{ sha: 'c'.repeat(40), text: 'fix: Name\n\nRefs beispiel/siddur-core#7', date: '2026-12-23T08:00:00Z' }] }; });
  const early = p.run(['check']);
  assert.match(early.stderr, /#7 .* is built, but not handed in/);
  assert.equal(early.status, 1);
  assert.doesNotMatch(early.stdout, /walking/); // it says so before the walk, not after it
  assert.equal(p.run(['update', '-'], [{ id: '#7', result: proof({ 'Testen in': undefined }) }]).status, 0);

  const red = p.run(['check']);
  assert.match(red.stdout, /walking/);
  assert.match(red.stderr, /not passed: ios/);
  assert.equal(p.db().statuses, undefined);

  commit('echo walking');
  fs.appendFileSync(path.join(app, 'walk.sh'), '# not committed\n');
  assert.match(p.run(['check']).stderr, /ios: commit the changes/);
  git('checkout', '-q', '.');
  const green = p.run(['check']), sha = git('rev-parse', 'HEAD');
  assert.match(green.stdout, /walking\nPassed/);
  assert.match(green.stderr, /CHECK ios: GitHub does not know yet that \w{7} passed[^\n]*No commit found/); // not pushed
  p.change(d => { d.pushed = { 'beispiel/siddur-ios': [sha] }; });
  const again = p.run(['check']);
  assert.doesNotMatch(again.stdout, /walking/); // nothing changed, nothing to repeat
  assert.doesNotMatch(again.stderr, /CHECK/);
  assert.deepEqual(p.db().statuses, [['beispiel/siddur-ios', sha, 'state=success', 'context=intake check']]); // the release looks for this
});

test('check needs a script for a known platform', t => {
  assert.match(project(t).run(['check']).stderr, /"check" in intake\.json must name the script/);
  assert.match(project(t, { settings: { ...config(), check: { tv: 'x.sh' } } }).run(['build']).stderr, /"check" must map platforms/);
});

test('a verified fix waits for its release and is not built twice', t => {
  const p = project(t);
  p.run(['apply', '-'], paste({ '#7': { from: 'new', status: 'now', choice: item(7).options[0] }, '#6': { from: 'new', status: 'now' } }));
  const result = proof({ 'Testen in': undefined });
  assert.match(p.run(['update', '-'], [{ id: '#7', result: 'Geändert: zwei Zeilen.' }]).stderr, /"Geht: …"/);
  assert.equal(p.run(['update', '-'], [{ id: '#7', result }]).status, 0);
  assert.match(p.issue(7).comments.at(-1).body, /^\*\*Gebaut, wartet auf Release\*\*\n\nSo testest du/);
  assert.equal((p.item(7).comments ?? []).length, 1); // the comment by intake is not shown
  assert.deepEqual(labels(p.issue(7)), ['bug', 'intake:now', 'ios']);
  assert.match(p.run(['brief']).stdout, /## Implement now \(1\)\n\n### #6[\s\S]*## Handed in, waits for a release \(1\)[^\n]*\n\n- #7 [\s\S]*## Next/);
  p.run(['build']);
  assert.deepEqual([7, 6].map(nr => p.page().items[nr - 1].verified), [true, undefined]);
  assert.equal(p.run(['update', '-'], [{ id: '#7', status: 'testable', result: proof() }]).status, 0);
  p.run(['build']);
  assert.equal(p.page().items[6].verified, undefined);
  assert.match(p.run(['update', '-'], [{ id: '#7', result: 'Geändert: noch etwas.' }]).stderr, /"Geht: …"/); // the proof cannot be swapped out later
});

test('what a request takes away stands next to its number', t => {
  const p = project(t);
  p.change(d => { d.issues[6].body = `Entfällt: Zwei-Finger-Zoom\n\n${d.issues[6].body}`; });
  p.run(['build']);
  assert.match(p.page().items[6].desc, /^Entfällt: Zwei-Finger-Zoom/);
  assert.match(fs.readFileSync(path.join(p.dir, 'intake.html'), 'utf8'), /lineOf\(it, 'Entfällt'\)/);
});

test('the page names the version to test in, only where there is something to test', t => {
  const p = project(t);
  p.run(['apply', '-'], paste({ '#7': { from: 'new', status: 'now', choice: item(7).options[0] } }));
  assert.equal(p.run(['update', '-'], [{ id: '#7', status: 'testable', result: proof({ 'Testen in': 'iOS 1.3.0 (Build 118, TestFlight), web 1.3.0' }) }]).status, 0);
  p.run(['build']);
  const testIn = n => p.page().items[n - 1].testIn;
  assert.equal(testIn(7), 'iOS 1.3.0 (Build 118, TestFlight), web 1.3.0');
  assert.equal(testIn(5), undefined);
  // Somebody took the line out on GitHub: the page says that the version is missing.
  p.change(d => { d.issues[3].body = d.issues[3].body.replace(/Testen in: .*?\\n/, ''); });
  p.run(['build']);
  assert.equal(testIn(4), '');
  p.run(['apply', '-'], paste({ '#7': { from: 'testable', status: 'done', choice: item(7).options[0] } }));
  p.run(['build']);
  assert.equal(testIn(7), undefined);
});

test('a fix prepared on a draft pull request is not verified by the decision', t => {
  const p = project(t);
  p.run(['apply', '-'], paste({ '#7': { from: 'new', urgent: true } }));
  const result = `Vorbereitet: zwei Zeilen (Entwurf).\n${proof({ 'Testen in': undefined })}`;
  assert.equal(p.run(['update', '-'], [{ id: '#7', result }]).status, 0);
  assert.match(p.run(['apply', '-'], paste({ '#7': { from: 'new', status: 'now', urgent: true, choice: item(7).options[0] } })).stdout, /DECIDED: finish it[\s\S]*Prepared already/);
  assert.match(p.run(['update', '-'], [{ id: '#7', result }]).stderr, /still says "Vorbereitet"/);
  assert.equal(p.run(['update', '-'], [{ id: '#7', result: proof({ 'Testen in': undefined }) }]).status, 0);
  assert.match(p.run(['brief']).stdout, /DECIDED AND VERIFIED: only the release is missing\n### #7/);
});

test('question and options are readable on GitHub, always as the block has them', t => {
  const p = project(t);
  const text = nr => p.issue(nr).body.match(/<!-- intake:options[\s\S]*<!-- \/intake:options -->/)?.[0];
  const outdated = () => p.run(['build']).stderr.match(/CHECK (.*): GitHub does not show/)?.[1];
  assert.equal(outdated(), undefined);
  p.run(['add', '-'], [{ ...request, question: 'Wie <b>breit</b>?', options: ['Schmal', 'Breit\nund hoch'], proposal: 1, reason: 'Passt besser.' }]);
  assert.match(text(10), /\n\*\*Wie &lt;b>breit&lt;\/b>\?\*\*\n\n1\. Schmal\n2\. Breit und hoch \*\*\(Empfehlung\)\*\*\n\nEmpfehlung: Passt besser\.\n/);
  assert.equal(p.item(10).desc, request.desc); // not part of the text by the reporter
  p.run(['apply', '-'], paste({ '#10': { from: 'new', status: 'now', choice: 'Schmal' } }));
  assert.match(text(10), /1\. Schmal \*\*\(gewählt\)\*\*/);
  assert.equal(p.issue(10).body.match(/<!-- intake:options/g).length, 1);
  assert.equal(outdated(), undefined);

  // Issues from before this text existed, and texts changed by hand.
  p.change(d => {
    d.issues[4].body = d.issues[4].body.replace(/<!-- intake:options[\s\S]*<!-- \/intake:options -->\n\n/, '');
    d.issues[6].body = d.issues[6].body.replace('1. Name über zwei Zeilen', '1. Name über drei Zeilen').replace(/\n/g, '\r\n');
  });
  assert.equal(outdated(), '#5, #7');
  const { comments } = p.issue(7), old = p.item(7);
  assert.equal(p.run(['update', '-'], [{ id: '#5' }, { id: '#7' }]).status, 0);
  assert.equal(outdated(), undefined);
  assert.deepEqual([p.issue(7).comments, p.item(7)], [comments, old]); // only the text is new
  p.run(['update', '-'], [{ id: '#5', question: null, options: null, proposal: null, reason: null }]);
  assert.equal(text(5), undefined);
});

test('every screenshot reaches its issue', t => {
  const p = project(t);
  const file = name => path.join(p.dir, 'svg', name);
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 1]);
  const loose = () => p.run(['build']).stderr.match(/CHECK (.*): screenshots in no issue/)?.[1];
  const post = screenshots => p.run(['update', '-'], [{ id: '#7', screenshots }]);
  assert.equal(loose(), undefined);
  for (const name of ['ipad.jpg', 'quer.jpg', 'drin.jpg', 'lobby-1a-1.jpg', '7-v1.jpg']) fs.writeFileSync(file(name), jpg);
  fs.writeFileSync(file('neu.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><image href="drin.jpg"/></svg>');
  assert.equal(loose(), 'ipad.jpg, quer.jpg');

  const ipad = { file: 'ipad.jpg', text: 'iPad' };
  for (const bad of ['ipad.jpg', [], ['ipad.jpg'], [{ file: 'ipad.jpg' }], [ipad, ipad], [{ ...ipad, file: 'fehlt.jpg' }], [{ ...ipad, file: '../ipad.jpg' }], [{ ...ipad, text: 'miriam@example.org' }]]) assert.equal(post(bad).status, 1, JSON.stringify(bad));
  assert.equal(p.db().writes, undefined);
  assert.equal(post([{ ...ipad, text: 'iPad | [groß]' }, { file: 'quer.jpg', text: 'iPhone quer' }]).status, 0);
  assert.match(p.issue(7).comments.at(-1).body, /^\*\*Screenshots\*\*\n\n\| iPad \\\| \[groß\] \| iPhone quer \|\n\| --- \| --- \|\n\| !\[Intake: iPad \\\| groß, ipad\.jpg\]\(https:[^|]*\| !\[Intake: iPhone quer, quer\.jpg\]\(https:/);
  assert.equal(p.item(7).comments.length, 1); // a comment by intake is no news
  assert.equal(p.item(7).status, 'new');
  assert.equal(loose(), undefined);
  assert.match(post([ipad]).stderr, /ipad\.jpg is in the issue already/);
  // The page shows them as well. A picture that is only on another computer is named.
  const src = `data:image/jpeg;base64,${jpg.toString('base64')}`;
  assert.deepEqual(p.page().items[6].pictures, [{ text: 'iPad | groß', src }, { text: 'iPhone quer', src }]);
  assert.equal(p.page().items[4].pictures, undefined);
  fs.rmSync(file('quer.jpg'));
  p.run(['build']);
  assert.deepEqual(p.page().items[6].pictures[1], { text: 'iPhone quer' });
  p.run(['apply', '-'], paste({ '#7': { from: 'new', status: 'rejected' } }));
  p.run(['build']);
  assert.equal(p.page().items[6].pictures, undefined);
});

test('the pictures of a report belong into its issue', t => {
  const p = project(t);
  const loose = () => p.run(['build']).stderr.match(/CHECK (.*): screenshots in no issue/)?.[1];
  for (const name of ['lobby-0a1b2c3d-1.jpg', 'lobby-0a1b2c3d-2.jpg', 'lobby-99999999-1.jpg']) fs.writeFileSync(path.join(p.dir, 'svg', name), Buffer.from([0xff, 0xd8, 0xff, 1]));
  assert.equal(loose(), undefined); // no issue holds the reports yet
  p.change(d => { d.issues[6].body = `Gemeldet von: Miriam L. · Lobby (lobby:0a1b2c3d-0000-4000-8000-000000000000)\n\n${d.issues[6].body}`; });
  assert.equal(loose(), 'lobby-0a1b2c3d-1.jpg, lobby-0a1b2c3d-2.jpg');
  assert.equal(p.run(['update', '-'], [{ id: '#7', screenshots: [{ file: 'lobby-0a1b2c3d-1.jpg', text: 'Aus der Meldung' }] }]).status, 0);
  assert.equal(loose(), 'lobby-0a1b2c3d-2.jpg');
});

test('large photos are made smaller for the page', { skip: process.platform !== 'darwin' && 'needs sips' }, t => {
  const p = project(t);
  const file = path.join(p.dir, 'svg', 'foto.jpg'), png = path.join(p.dir, 'foto.png');
  const wide = data => { const f = path.join(p.dir, 'x.jpg'); fs.writeFileSync(f, data); return Number(spawnSync('sips', ['-g', 'pixelWidth', f], { encoding: 'utf8' }).stdout.match(/pixelWidth: (\d+)/)[1]); };
  fs.writeFileSync(png, spawnSync('rsvg-convert', ['-w', '1200'], { input: '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="16"><rect width="6" height="9"/></svg>' }).stdout);
  spawnSync('sips', ['-s', 'format', 'jpeg', png, '--out', file]);
  assert.equal(p.run(['update', '-'], [{ id: '#7', screenshots: [{ file: 'foto.jpg', text: 'Buchseite' }] }]).status, 0);
  p.run(['build']);
  assert.deepEqual([wide(fs.readFileSync(file)), wide(Buffer.from(p.page().items[6].pictures[0].src.split(',')[1], 'base64'))], [1200, 800]);
});

test('a picture the reporter brought along is not uploaded a second time', t => {
  const p = project(t);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="5" height="5"/></svg>';
  for (const nr of [6, 9]) fs.writeFileSync(path.join(p.dir, `svg/${nr}.svg`), svg);
  const own = url => p.change(d => { const i = d.issues[8]; i.body = `Kopfleiste.\n\n![Kopfleiste](${url})`; });
  own('https://github.com/user-attachments/assets/1'); // a plain screenshot is not the finished picture
  assert.match(p.run(['build']).stderr, /CHECK #9: its picture is not on GitHub/);
  own('https://github.com/beispiel/siddur-core/blob/4f1c2ab/evidence/kopf.svg?raw=true');
  const { stderr } = p.run(['build']);
  assert.match(stderr, /CHECK #6: its picture is not on GitHub/);
  assert.doesNotMatch(stderr, /CHECK #9: its picture/);
  assert.ok(p.page().items[8].svg);
});

test('a proof picture made after the result is missed, and notes outside the brief are printed', t => {
  const p = project(t);
  const r = p.run(['apply', '-'], paste({ '#7': { from: 'new', status: 'now', choice: item(7).options[0] }, '#6': { from: 'new', status: 'later', note: 'Für v2\nvormerken' }, '#5': { from: 'new', status: 'now', note: 'steht im Brief' } }));
  assert.match(r.stdout, /^NOTE #6 \(later\): Für v2 vormerken$/m);
  assert.doesNotMatch(r.stdout, /NOTE #[57]/);
  const result = proof({ 'Testen in': undefined });
  p.run(['update', '-'], [{ id: '#7', result }]);
  fs.writeFileSync(path.join(p.dir, 'svg/7-post.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><image href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" width="5" height="5"/></svg>');
  assert.match(p.run(['build']).stderr, /CHECK #7: the picture after the fix is not on GitHub: [^\n]*"result"/);
  assert.equal(p.run(['update', '-'], [{ id: '#7', result: proof({ 'Testen in': undefined, 'Nicht geprüft': 'iPhone' }) }]).status, 0);
  assert.doesNotMatch(p.run(['build']).stderr, /picture after the fix/);
});

const ask = { blocked: 'owner', question: 'Wie groß?', options: ['Klein', 'Groß'] };
const today = new Date().toISOString().slice(0, 10);

test('only one agent takes a request, and giving it back frees it', t => {
  const p = project(t);
  assert.match(p.run(['take', '7', 'Widget']).stderr, /#7 is "new", not decided to be done now/);
  p.run(['apply', '-'], paste({ '#7': { from: 'new', status: 'now', choice: item(7).options[0] }, '#6': { from: 'new', status: 'now' } }));
  const claims = nr => (p.issue(nr).comments ?? []).filter(c => /Übernommen/.test(c.body)).map(c => c.body);
  const body = p.issue(7).body;

  assert.equal(p.run(['take', '#7', 'Widget']).status, 0);
  assert.match(p.run(['take', '7', 'Widget']).stdout, /yours already/);
  const second = p.run(['take', '7', 'Suche']);
  assert.equal(second.status, 2);
  assert.match(second.stderr, /TAKEN #7: "Widget" works on it since/);
  assert.deepEqual(claims(7), ['**Übernommen: Widget**']);
  assert.equal(p.issue(7).body, body);
  const brief = p.run(['brief']).stdout;
  assert.match(brief, /## Taken \(1\)[^\n]*\n\nTaken by "Widget" since [\d-]+\n### #7[\s\S]*## Implement now \(1\)\n\n### #6/);
  p.run(['build']);
  assert.equal(p.page().items[6].taken.by, 'Widget');
  assert.equal(p.page().items[6].comments.length, 1); // the claim is not shown as a comment

  assert.match(p.run(['take', '7', '--release']).stdout, /gave back #7/);
  assert.match(p.run(['take', '7', '--release']).stdout, /free already/);
  assert.match(p.run(['brief']).stdout, /## Taken \(0\)[\s\S]*## Implement now \(2\)/);

  // At the same moment: the other comment is a little earlier.
  p.change(d => { d.rival = { author: { login: 'bot' }, viewerDidAuthor: true, createdAt: '2026-12-22T09:00:00Z', body: '**Übernommen: Schneller**' }; });
  assert.equal(p.run(['take', '7', 'Langsamer']).status, 2);
  assert.deepEqual(claims(7), ['**Übernommen: Schneller**']);

  // Somebody deleted the comment by hand in the meantime.
  p.run(['take', '7', '--release']);
  p.run(['take', '7', 'Widget']);
  p.change(d => { d.gone = true; });
  assert.match(p.run(['take', '7', '--release']).stdout, /gave back #7/);
  p.change(d => { d.gone = 'denied'; });
  assert.match(p.run(['take', '7', '--release']).stderr, /could not be deleted: gh: Forbidden/);

  for (const bad of ['x', 'a\nb', 'a**b', 'm@example.org']) assert.match(p.run(['take', '6', bad]).stderr, /the name must be short/);
  assert.match(p.run(['take', 'sechs', 'Suche']).stderr, /not the number/);
  assert.equal(p.run(['take', '6']).status, 1);
});

test('handing in and a new decision give the request back', t => {
  const p = project(t);
  const taken = () => (p.issue(7).comments ?? []).some(c => /Übernommen/.test(c.body));
  p.run(['apply', '-'], paste({ '#7': { from: 'new', status: 'now', choice: item(7).options[0] } }));
  p.run(['take', '7', 'Widget']);
  assert.equal(p.run(['update', '-'], [{ id: '#7', title: 'Neuer Titel' }]).status, 0);
  assert.ok(taken());
  assert.equal(p.run(['update', '-'], [{ id: '#7', result: proof({ 'Testen in': undefined }) }]).status, 0);
  assert.ok(!taken());
  assert.match(p.run(['take', '7', 'Widget']).stderr, /waits for a release/);
  p.run(['apply', '-'], paste({ '#7': { from: 'now', status: 'now', note: 'Noch einmal' } }));
  assert.equal(p.run(['take', '7', 'Widget']).status, 0);
  p.run(['apply', '-'], paste({ '#7': { from: 'now', status: 'later' } }));
  assert.ok(!taken());
});

test('a question during the work waits for the user, and the first decision survives the answer', t => {
  const p = project(t);
  const first = item(7).options[0];
  p.run(['apply', '-'], paste({ '#7': { from: 'new', status: 'now', choice: first, note: 'Nur\niPhone' } }));
  p.run(['take', '7', 'Widget']);
  assert.match(p.run(['update', '-'], [{ id: '#7', blocked: 'owner' }]).stderr, /answered this one/);
  assert.equal(p.run(['update', '-'], [{ id: '#7', ...ask, desc: `Angefangen: Branch feat/7\n\n${p.item(7).desc}` }]).status, 0);
  const it = p.item(7);
  assert.deepEqual([it.status, it.blocked, it.choice, it.note, it.proposal, it.reason], ['now', { waitsFor: 'owner', since: today }, undefined, undefined, undefined, undefined]);
  assert.ok(it.desc.startsWith(`Entschieden: ${first} · Nur iPhone\nAngefangen: Branch feat/7\n\n`), it.desc);
  assert.ok(!p.issue(7).comments.some(c => /Übernommen/.test(c.body)));
  assert.match(p.run(['take', '7', 'Suche']).stderr, /waits for the user/);
  const waiting = p.run(['brief']).stdout;
  assert.match(waiting, /## Blocked, do not start \(1\)\n\n- #7 [^\n]*waits for the user: Wie groß\? · since/);
  assert.match(waiting, /## Implement now \(0\)/);

  assert.match(p.run(['update', '-'], [{ id: '#7', blocked: null }]).stderr, /only the user ends this/);
  assert.match(p.run(['update', '-'], [{ id: '#7', desc: item(7).desc }]).stderr, /"Entschieden: …" is the user's decision/);
  // Decided on a page that did not show the question yet.
  assert.match(p.run(['apply', '-'], paste({ '#7': { from: 'now', status: 'now', note: 'Los' } })).stderr, /SKIPPED #7: it waits for owner[^\n]*add "blocked": "owner"/);
  // "Eilig" alone answers nothing.
  p.run(['apply', '-'], paste({ '#7': { from: 'now', urgent: true } }));
  assert.match(p.run(['brief']).stdout, /## Fast lane \(0\)[\s\S]*## Blocked, do not start \(1\)/);
  p.run(['apply', '-'], paste({ '#7': { from: 'now', urgent: false } }));

  assert.equal(p.run(['apply', '-'], paste({ '#7': { from: 'now', status: 'now', choice: 'Groß', blocked: 'owner' } })).status, 0);
  assert.equal(p.item(7).blocked, undefined);
  assert.match(p.run(['brief']).stdout, /## Implement now \(1\)\n\n### #7[\s\S]*> Entschieden: [^\n]*Nur iPhone\n> Angefangen: Branch feat\/7[\s\S]*Decided: Groß/);
  p.run(['update', '-'], [{ id: '#7', result: proof({ 'Testen in': undefined }) }]);
  assert.match(p.item(7).desc, /^Entschieden: /);
  assert.doesNotMatch(p.item(7).desc, /Angefangen/);
});

test('a request can wait for a person or another request, also undecided', t => {
  const p = project(t);
  const block = (id, blocked) => p.run(['update', '-'], [{ id, blocked }]);
  assert.match(block('#7', 'owner').stderr, /is undecided, so its question goes to the user already/);
  assert.match(block('#3', 'Rabbiner').stderr, /only what is undecided or planned/);
  for (const bad of ['#5', '#99']) assert.match(block('#5', bad).stderr, /not another issue here/);
  assert.match(block('#5', { waitsFor: 'x' }).stderr, /"blocked" must be "owner"/);
  assert.equal(block('#5', 'Rabbiner').status, 0);
  assert.equal(block('#7', '#6').status, 0);
  assert.match(p.run(['brief']).stdout, /- #5 [^\n]*waits for Rabbiner · since [^\n]*\n- #7 [^\n]*waits for #6 \(new\) · since/);
  assert.equal(p.run(['apply', '-'], paste({ '#5': { from: 'new', status: 'next', choice: item(5).options[0], blocked: 'Rabbiner' } })).status, 0); // decided in one step
  assert.deepEqual([p.item(5).status, p.item(5).blocked], ['next', undefined]);
  p.change(d => { Object.assign(d.issues.find(i => i.number === 6), { state: 'CLOSED', stateReason: 'COMPLETED' }); });
  assert.match(p.run(['brief']).stdout, /waits for #6 \(done\)[^\n]*#6 is finished: clear it/);
  assert.equal(block('#7', null).status, 0);
  assert.equal(p.item(7).blocked, undefined);
});

test('started requests come first, and an empty list asks about the next ones', t => {
  const p = project(t);
  p.run(['apply', '-'], paste({ '#8': { from: 'new', status: 'now' }, '#6': { from: 'new', status: 'now' }, '#5': { from: 'new', status: 'next', choice: item(5).options[0] } }));
  assert.match(p.run(['brief']).stdout, /## Implement now \(2\)\n\n### #8/); // a rule
  assert.doesNotMatch(p.run(['brief']).stdout, /Nothing is left/);
  p.run(['update', '-'], [{ id: '#6', desc: `Angefangen: Branch feat/6\n\n${p.item(6).desc}` }]);
  assert.match(p.run(['brief']).stdout, /## Implement now \(2\)\n\n### #6/);
  for (const nr of [6, 8]) p.run(['take', String(nr), 'Suche']);
  assert.match(p.run(['brief']).stdout, /Nothing is left to implement\. Ask the user once whether to start with #5, and name first what waits for them: 0 questions, 2 undecided, 1 to test\./);
});

test('a merged pull request without a result is reported', t => {
  const p = project(t);
  const pr = (number, body, state = 'MERGED') => ({ number, title: 'Fix', url: `https://github.com/beispiel/siddur-ios/pull/${number}`, state, body, comments: { nodes: [] }, reviews: { nodes: [] } });
  p.change(d => { d.pulls = { 'beispiel/siddur-ios': [pr(20, 'Zeigt den Namen.\n\nRefs beispiel/siddur-core#7, beispiel/siddur-core#5'), pr(21, 'Noch offen: beispiel/siddur-core#6'), pr(22, 'Refs beispiel/siddur-core#9', 'OPEN')] }; });
  assert.doesNotMatch(p.run(['build']).stderr, /merged in/); // nothing is decided yet
  p.run(['apply', '-'], paste(Object.fromEntries([5, 6, 7, 9].map(n => [`#${n}`, { from: 'new', status: 'now', ...(item(n).options && { choice: item(n).options[0] }) }]))));
  const found = () => [...p.run(['build']).stderr.matchAll(/CHECK (#\d+): merged in (\S+),/g)].map(m => `${m[1]} ${m[2]}`);
  assert.deepEqual(found(), ['#5 siddur-ios#20', '#7 siddur-ios#20']);
  p.run(['take', '5', 'Widget']);
  assert.deepEqual(found(), ['#7 siddur-ios#20']);
  p.change(d => { d.issues[6].comments.push({ author: { login: 'bot' }, viewerDidAuthor: true, createdAt: '2026-12-23T09:00:00Z', body: '**Entscheidung: Nachbessern**' }); });
  assert.deepEqual(found(), []);
});

test('what is built but not handed in shows, also without a pull request and while somebody has it', t => {
  const p = project(t);
  const commit = (sha, text, date = '2026-12-23T08:00:00Z') => ({ sha: sha.padEnd(40, '0'), text, date });
  const commits = (ios, android = []) => p.change(d => { d.commits = { 'beispiel/siddur-ios': ios, 'beispiel/siddur-android': android }; });
  const checks = () => [...p.run(['build']).stderr.matchAll(/CHECK (#\d+): ((?:merged|built) in [^:.]*)/g)].map(m => `${m[1]} ${m[2]}`);
  const unproven = nr => p.page().items.find(i => i.id === `#${nr}`).unproven;
  p.run(['apply', '-'], paste(Object.fromEntries([5, 7].map(n => [`#${n}`, { from: 'new', status: 'now', choice: item(n).options[0] }]))));

  commits([commit('aaaaaaa', 'docs: Plan\n\nRefs beispiel/siddur-core#7'), commit('bbbbbbb', 'feat: Widget\n\nRefs beispiel/siddur-core#5')]);
  assert.deepEqual(checks(), ['#5 merged in siddur-ios bbbbbbb, but nobody handed it in']);
  assert.equal(unproven(5), undefined); // Android is missing
  p.run(['take', '5', 'Widget']);
  assert.deepEqual(checks(), []);

  commits([commit('bbbbbbb', 'feat: Widget\n\nRefs beispiel/siddur-core#5'), commit('ccccccc', 'fix: Name\n\nRefs beispiel/siddur-core#7')], [commit('ddddddd', 'feat: Widget\n\nRefs beispiel/siddur-core#5')]);
  assert.deepEqual(checks(), ['#5 built in siddur-ios bbbbbbb, siddur-android ddddddd, but "Widget" has not handed it in, taken since 2026-12-22', '#7 merged in siddur-ios ccccccc, but nobody handed it in']);
  assert.deepEqual([unproven(5), unproven(7), unproven(6)], [true, true, undefined]);
  const brief = p.run(['brief']).stdout;
  assert.match(brief, /Taken by "Widget"[^\n]*\nBuilt already in siddur-ios bbbbbbb, siddur-android ddddddd: look whether it is finished/);
  assert.match(brief, /## Built, proof missing \(1\)[^\n]*\n\nBuilt already in siddur-ios ccccccc[^\n]*\n### #7[\s\S]*## Implement now \(0\)/);
  assert.doesNotMatch(brief, /Nothing is left/);

  // "Nachbessern": what was built before does not count, what came after does.
  p.change(d => { d.issues[6].comments.push({ author: { login: 'bot' }, viewerDidAuthor: true, createdAt: '2026-12-23T09:00:00Z', body: '**Entscheidung: Nachbessern**' }); });
  assert.deepEqual(checks().filter(c => c.startsWith('#7')), []);
  commits([commit('eeeeeee', 'fix: Name\n\nRefs beispiel/siddur-core#7', '2026-12-23T10:00:00Z')]);
  assert.deepEqual(checks(), ['#7 merged in siddur-ios eeeeeee, but nobody handed it in']);
  assert.equal(p.run(['update', '-'], [{ id: '#7', result: proof({ 'Testen in': undefined }) }]).status, 0);
  assert.deepEqual(checks(), []);
  assert.equal(unproven(7), undefined);
});

test('handing in clears the note automatically, and notes accept validated JPEG images', t => {
  const p = project(t);
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
  const dataUrl = `data:image/jpeg;base64,${jpg.toString('base64')}`;

  // Handing in clears "note" automatically (no need to pass note: null), while the decision comment keeps it on GitHub.
  assert.equal(p.run(['apply', '-'], paste({ '#7': { from: 'new', status: 'now', choice: item(7).options[0], note: 'Auch iPad' } })).status, 0);
  assert.equal(p.item(7).note, 'Auch iPad');
  assert.equal(p.run(['update', '-'], [{ id: '#7', result: proof({ 'Testen in': undefined }) }]).status, 0);
  assert.equal(p.item(7).note, undefined);
  assert.match(p.issue(7).comments.find(c => c.body.startsWith('**Entscheidung: Jetzt**')).body, /Notiz: Auch iPad/);

  // Urgent prepared fix on "new" keeps its note until decided.
  assert.equal(p.run(['update', '-'], [{ id: '#5', urgent: true, note: 'Bitte prüfen', result: 'Vorbereitet: Entwurf.' }]).status, 0);
  assert.equal(p.item(5).note, 'Bitte prüfen');

  // Invalid images are skipped without writing to GitHub.
  assert.match(p.run(['apply', '-'], paste({ '#6': { from: 'new', status: 'new', images: ['data:image/png;base64,iVBORw=='] } })).stderr, /SKIPPED #6: "images" entries must be JPEG/);
  assert.match(p.run(['apply', '-'], paste({ '#6': { from: 'new', status: 'new', images: [`data:image/jpeg;base64,${Buffer.from('nope').toString('base64')}`] } })).stderr, /SKIPPED #6: .*not a valid JPEG/);
  assert.match(p.run(['apply', '-'], paste({ '#6': { from: 'new', status: 'new', images: [dataUrl, dataUrl, dataUrl, dataUrl] } })).stderr, /SKIPPED #6: "images" must hold 1–3/);
  assert.match(p.run(['apply', '-'], paste({ '#6': { from: 'new', read: true, images: [dataUrl] } })).stderr, /SKIPPED #6: an image belongs to a decision/);

  // Image-only "Überarbeiten" decision shows up in Refine, attaches to the GitHub comment, saves locally, and shows in build().
  const r = p.run(['apply', '-'], paste({ '#6': { from: 'new', status: 'new', images: [dataUrl] } }));
  assert.equal(r.status, 0, r.stderr);
  assert.match(p.issue(6).comments.at(-1).body, /\*\*Entscheidung: Überarbeiten\*\*[\s\S]*!\[Intake: Notiz \(Überarbeiten\), notiz-6-1\.jpg\]\(https:\/\/github\.com\/user-attachments\/assets\//);
  assert.ok(fs.existsSync(path.join(p.dir, 'svg/notiz-6-1.jpg')));
  assert.match(r.stdout, /## Refine \(1\)[\s\S]*### #6[\s\S]*Note picture: [^\n]*notiz-6-1\.jpg/);
  assert.equal(p.run(['build']).status, 0);
  const built6 = p.page().items.find(i => i.id === '#6');
  assert.equal(built6.pictures.length, 1);
  assert.equal(built6.pictures[0].text, 'Notiz (Überarbeiten)');
  assert.match(built6.pictures[0].src, /^data:image\/jpeg;base64,/);

  // Template keeps the Notiz textarea empty after apply and shows any existing note read-only.
  const html = fs.readFileSync(path.join(root, 'template.html'), 'utf8');
  assert.match(html, /const view = it => drafts\[it\.id\] \|\| \{ choice: [^\n]*, note: '', urgent: isUrgent\(it\) \};/);
  assert.match(html, /class="comment prev-note"/);
  assert.match(html, /online\?\.save\(id, drafts\[id\], decision\(id, false\)\)/);
});

test('online apply reads note images from the draft when omitted from decision', async t => {
  const p = project(t, { settings: { ...config(), online: 'demo-intake' } });
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
  const dataUrl = `data:image/jpeg;base64,${jpg.toString('base64')}`;
  const docs = new Map();
  const rootPath = '/v1/projects/demo-intake/databases/(default)/documents/projects/siddur';
  const name = doc => `projects/demo-intake/databases/(default)/documents/projects/siddur/${doc}`;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      const url = req.url.split('?')[0];
      res.setHeader('content-type', 'application/json');
      if (req.method === 'GET') {
        const col = url.slice(rootPath.length + 1);
        return res.end(JSON.stringify({ documents: [...docs.values()].filter(d => d.name.includes(`/${col}/`)) }));
      }
      const { writes } = JSON.parse(body);
      for (const w of writes) {
        if (w.update) docs.set(w.update.name, { ...w.update, updateTime: '2026-12-30T10:00:00Z' });
        if (w.delete) docs.delete(w.delete);
      }
      res.end('{}');
    });
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  docs.set(name('intake_drafts/7'), {
    name: name('intake_drafts/7'),
    updateTime: '2026-12-30T09:59:00Z',
    fields: {
      draft: { stringValue: JSON.stringify({ note: 'Mit Bild', images: [dataUrl] }) },
      decision: { stringValue: JSON.stringify({ from: 'new', status: 'now', choice: item(7).options[0], note: 'Mit Bild', seen: (item(7).comments ?? []).filter(c => !c.mine).length }) }
    }
  });
  const res = await new Promise(ok => {
    let out = '', err = '';
    const child = spawn(process.execPath, [path.join(root, 'intake.mjs'), 'apply', 'online', p.dir], {
      env: { ...process.env, FIRESTORE_EMULATOR_HOST: `127.0.0.1:${server.address().port}`, FAKE_GH: path.join(p.dir, 'db.json'), PATH: `${p.dir}/bin${path.delimiter}${process.env.PATH}` }
    });
    child.stdout.on('data', c => out += c);
    child.stderr.on('data', c => err += c);
    child.on('close', status => ok({ status, out, err }));
  });
  assert.equal(res.status, 0, res.err);
  assert.match(p.issue(7).comments.at(-1).body, /Notiz: Mit Bild[\s\S]*notiz-7-1\.jpg/);
  assert.ok(fs.existsSync(path.join(p.dir, 'svg/notiz-7-1.jpg')));
});
