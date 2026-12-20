import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Library } from '../main/library.cjs';
import { Chat } from '../main/chat.cjs';

const profile = { provider: 'synthetic', address: 'https://example.invalid/v1', key: 'test-only-key' };
const input = { text: 'Plan the trip', model: 'test', paths: [], local: [{path:'notes.txt',bytes:Buffer.from('private raw attachment')}] };

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'coworker-library-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('encrypted history restarts, preserves branches, supports saved replies and separates keys and endpoints', t => {
  const dir = setup(t);
  const first = new Library(dir, profile);
  first.favorite('model-favorite');
  first.record(input, 'Visit Florence', null, []);
  const id = first.current.id;
  first.record(input, 'Then Rome', null, []);
  first.change(id, 'rename', 'Travel');
  first.change(id, 'save', 0);
  first.change(id, 'pin');
  first.change(id, 'stage', 'Done');
  const fork = first.change(id, 'fork', 0);
  first.close();
  const [name] = readdirSync(dir);
  const encrypted = readFileSync(join(dir, name));
  assert.doesNotMatch(encrypted.toString(), /Travel|Florence|test-only-key|attachment|model-favorite/);
  const next = new Library(dir, profile);
  assert.deepEqual(next.state().favorites, ['model-favorite']);
  assert.deepEqual(next.state().recentModels, ['test']);
  assert.equal(next.state('ROME').items.length, 1);
  assert.equal(next.state('ROME').items[0].stage, 'Done');
  assert.equal(next.state('ROME').items[0].saved, 1);
  assert.equal(next.select(fork).length, 1);
  assert.equal(next.select(id).length, 2);
  assert(next.current.pinned);
  assert.doesNotMatch(JSON.stringify(next.current), /private raw attachment|test-only-key/);
  assert.match(next.markdown(id), /Then Rome/);
  assert.doesNotMatch(next.markdown(fork), /Then Rome/);
  for (const overrides of [{key:'another'}, {address:'https://other.invalid'}, {provider:'custom'}]) {
    const isolated = new Library(dir, { ...profile, ...overrides });
    assert.equal(isolated.state().items.length, 0);
    assert.deepEqual(isolated.state().favorites, []);
    assert.throws(() => isolated.select(id));
  }
  next.change(id, 'delete');
  assert.deepEqual(next.favorite('model-favorite'), []);
  assert.equal(next.current, undefined);
  assert.equal(new Library(dir, profile).state().items.length, 1);
  encrypted[32] ^= 1;
  writeFileSync(join(dir, name), encrypted);
  assert.throws(() => new Library(dir, profile), /unlock/);
});

test('recent models follow actual turns across resumed sessions and branches, independent of search and favorites', t => {
  const dir = setup(t);
  const library = new Library(dir, profile);
  let time = 0;
  t.mock.method(Date, 'now', () => ++time);
  const record = model => library.record({ ...input, model }, 'Reply', null, []);
  record('first');
  const original = library.current.id;
  for (const id of ['second', 'third', 'fourth', 'fifth', 'sixth']) record(id);
  library.select(null);
  record('other');
  library.select(original);
  for (let i = 0; i < 6; i++) record('second');
  library.change(original, 'fork', 0);
  library.favorite('first');
  const restored = new Library(dir, profile);
  assert.deepEqual(restored.state('unmatched search').recentModels, ['second', 'other', 'sixth', 'fifth', 'fourth']);
  assert.deepEqual(restored.state().favorites, ['first']);
});

test('keyless local endpoint does not persist contents; context resumes past the original 20 turn limit', async t => {
  const dir = setup(t);
  const library = new Library(dir, { ...profile, key: '' });
  for (let i = 0; i < 24; ++i) library.record(input, `answer ${i}`, null, []);
  assert.deepEqual(readdirSync(dir), []);
  const api = { signal: new AbortController().signal, rules: { direct: true, models: [{id:'test'}] },
    complete: async body => {
      const serialized = JSON.stringify(body);
      assert.match(serialized, /answer 23/);
      assert.doesNotMatch(serialized, /answer 0|private raw attachment/);
      assert.equal(body.tools, undefined);
      return {choices:[{message:{content:'Next answer'}}]};
    } };
  const chat = new Chat(api, assert.fail, assert.fail);
  chat.resume(library.current.turns);
  assert.equal(await chat.send({...input,local:[]}), 'Next answer');
});

test('project plans never offer writes; proposed edits require a separate approval and the original version', async () => {
  const requests = [];
  const tool = (name, args) => ({ tool_calls: [{type:'function',id:name,function:{name,arguments:JSON.stringify(args)}}] });
  const path = 'draft.md';
  const write = tool('edit_file',{path,text:'New text'});
  const responses = [{content:'Plan'},tool('read_file',{path}),write,{content:'Updated'},tool('create_file',{path,text:'other'})];
  const api = {signal:new AbortController().signal, rules:{direct:true,models:[{id:'test'}]}, complete:async body=>{
    requests.push(body);
    return {choices:[{message:responses.shift()}]};
  }};
  const chat = new Chat(api,assert.fail,assert.fail);
  const writes = [], reviews = [];
  const project = {
    folder:{name:'Example', read:async file=>({path:file,text:'Original',version:'v1'}),write:async (...args)=>{writes.push(args);return {version:'v2'};}},
    progress:()=>{},approve:async request=>{reviews.push(request);return request.name!=='create_file';},
  };
  await chat.send({...input,mode:'plan'},project);
  assert.deepEqual(requests[0].tools.map(t=>t.function.name),['list_files','search_files','read_file']);
  assert.equal(await chat.send({...input,mode:'agent'},project),'Updated');
  assert.equal(reviews[1].before,'Original');
  assert.deepEqual(writes,[[path,'New text','v1']]);
  assert.match(await chat.send({...input,mode:'agent'},project),/declined/);
  assert.equal(writes.length,1);
  assert.equal(requests.length,5);
});
