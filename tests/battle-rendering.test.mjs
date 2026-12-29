import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const json=name=>JSON.parse(readFileSync('src/battle-assets/player/'+name+'.json','utf8'));
test('battle sprites keep the original PokéRogue ratio of one atlas pixel per field unit',()=>{
 const sizes=json('pokemon-sizes'),window={battleCatalog:{sizes}};
 runInNewContext(readFileSync('src/renderer/battle-sprites.js','utf8'),{window});
 const size=(speciesID,back=false)=>window.battleSprites.dimensions({speciesID},back);
 for(const unit of [351/132,299/132]){
  window.battleSprites.setFieldUnit(unit);
  for(const back of [false,true]){
   for(const id of [595,321,25,149]){const record=sizes.records[(back?'back/':'')+id],actual=size(id,back);assert.ok(Math.abs(actual.width-record.width*unit)<1e-9&&Math.abs(actual.height-record.height*unit)<1e-9,'species '+id);}
   const small=size(595,back),large=size(321,back);
   assert.ok(large.width*large.height>small.width*small.height*4,'Wailord must remain visibly larger than Joltik');
  }
 }
 window.battleSprites.setFieldUnit(0);assert.equal(size(595).width,sizes.records['595'].width*299/132,'invalid units are ignored');
});

test('native battle layers keep the old sprite until ready and restore the new sprite before clearing',async()=>{
 const classes=new Set(),order=[],box={x:0,y:0,width:282,height:151};let finish=false,release,preparing;
 const waiting=new Promise(resolve=>preparing=resolve),gate=new Promise(resolve=>release=resolve);
 const window={battleCatalog:{playerManifest:{aliases:{}}},battleUI:{key:s=>s},battleSprites:{actor:async(p,own,key)=>({key,own,x:100,y:100})}};
 runInNewContext(readFileSync('src/renderer/battle-effects.js','utf8'),{window,matchMedia:()=>({matches:false}),performance:{now:()=>0},setTimeout:fn=>{queueMicrotask(fn);}});
 const layer=Object.create(window.battleEffects.OriginalLayers.prototype);
 Object.assign(layer,{generation:0,field:{getBoundingClientRect:()=>box,querySelector:()=>({getBoundingClientRect:()=>box}),classList:{contains:c=>classes.has(c),add:c=>classes.add(c),remove:c=>classes.delete(c)}},both:async(method)=>{
  order.push(method);
  if(method==='ptbPrepare'){assert.equal(classes.has('effect-playing'),false);preparing();await gate;}
  if(method==='ptbAdvance'&&order.filter(m=>m==='ptbAdvance').length===1)assert.equal(classes.has('effect-playing'),false);
  if(method==='ptbFinish'){assert.equal(finish,true);assert.equal(classes.has('effect-playing'),false);}
  return [{done:true}];
 }});
 const frame={own:[{id:'new',active:true}],foe:[]},previous={own:[{id:'old',active:true}],foe:[]};
 const play=layer.play({phase:'entry',source:{own:true,slot:0},targets:[],move:'switch'},frame,previous,0,()=>{assert.equal(classes.has('effect-playing'),true);finish=true;});
 await waiting;assert.equal(finish,false);assert.equal(classes.size,0);release();await play;assert.equal(finish,true);assert.equal(classes.size,0);
});

test('reduced motion advances sound timing without showing animated layers', async () => {
  const window = { battleCatalog: { playerManifest: { aliases: {} } }, battleUI: { key: value => value },
    battleSprites: { actor: async (pokemon, own, key) => ({ key, own }) } };
  runInNewContext(readFileSync('src/renderer/battle-effects.js', 'utf8'), { window, matchMedia: () => ({matches:false}),
    performance: { now: () => 0 }, setTimeout: callback => queueMicrotask(callback) });
  const layer = Object.create(window.battleEffects.OriginalLayers.prototype);
  const calls = [];
  const field = { getBoundingClientRect: () => ({}), querySelector: () => field,
    classList: { add: () => assert.fail('animated layer was shown'), remove() {} } };
  Object.assign(layer, { generation: 0, field, both: async (method, payload) => {
    calls.push(method);
    if (method === 'ptbPrepare') assert.equal(payload.reducedMotion, true);
    return [{ done: true }];
  } });
  await layer.play({ phase: 'move', moveID: 'test', source: { own: true, slot: 0 }, targets: [] },
    { own: [{ active: true }], foe: [] }, undefined, .5, undefined, true);
  assert.deepEqual(calls, ['ptbPrepare', 'ptbSetEffectsVolume', 'ptbAdvance', 'ptbAdvance', 'ptbFinish']);
});

test('packaged music is absent and local music lookup allows only known filenames', async context => {
  const { mkdtemp, writeFile, rm, readdir } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { BattleAssets } = await import('../dist/main/battle/assets.js');
  const directory = await mkdtemp(join(tmpdir(), 'battle-local-'));
  const server = new BattleAssets(directory);
  context.after(async () => { server.close(); await rm(directory, { recursive: true, force: true }); });
  const base = await server.start();
  const files = await readdir('dist/battle-assets/music');
  assert.deepEqual(files.filter(name => name.endsWith('.ogg')), []);
  assert.equal((await fetch(base + 'music/wild-battle.ogg')).status, 404);
  await writeFile(join(directory, 'wild-battle.ogg'), 'test audio placeholder');
  await writeFile(join(directory, 'other.ogg'), 'not a battle cue');
  assert.equal(await (await fetch(base + 'music/wild-battle.ogg')).text(), 'test audio placeholder');
  assert.equal((await fetch(base + 'music/other.ogg')).status, 404);
  assert.equal((await fetch(base + 'music/%2e%2e%2fother.ogg')).status, 404);
});

function battleUI() {
  const window = { i18n: { language: 'ko', t: text => text } };
  runInNewContext(readFileSync('dist/renderer/battle-catalog.js', 'utf8'), { window });
  runInNewContext(readFileSync('src/renderer/battle-common.js', 'utf8'), { window });
  return window.battleUI;
}

test('move selection follows the individual, skips depleted moves and resets between battles', () => {
  const controls = battleUI();
  const history = new Map();
  const move = { index: 1, name: 'surf', pp: 1, targetRequired: true, targets: [{ location: 2 }] };
  const frame = { turn: 1, own: [{ id: 'first', active: true }], slots: [{ slot: 0, moves: [move] }] };
  controls.rememberMoves(history, frame, new Map([[0, { kind: 'move', index: 1 }]]));
  frame.turn++;
  assert.equal(controls.defaultMoves(history, frame).get(0).target, 2);
  frame.own[0].id = 'second';
  assert.equal(controls.defaultMoves(history, frame).size, 0);
  frame.own[0].id = 'first';
  move.pp = 0;
  assert.equal(controls.defaultMoves(history, frame).size, 0);
  move.pp = 1;
  assert.equal(controls.defaultMoves(new Map(), frame).size, 0);
});

test('roster search covers number, name, move and sorting by base stats or use', () => {
  const controls = battleUI();
  const members = [
    { id: 'first', speciesID: 9, moves: ['surf'], baseStats: { hp: 70 }, graduatedAt: 1 },
    { id: 'second', speciesID: 6, moves: ['flamethrower'], baseStats: { hp: 90 }, graduatedAt: 2 },
  ];
  for (const query of ['#9', '거북왕', '파도타기']) assert.equal(controls.rosterRows(members, query, 'base', {}).length, 1);
  assert.equal(controls.rosterRows(members, '', 'base', {})[0].id, 'second');
  assert.equal(controls.rosterRows(members, '', 'recent', { first: 5 })[0].id, 'first');
  assert.equal(controls.rosterRows(members, '', 'graduated', {})[0].id, 'second');
  assert.equal(controls.moveEffectiveness({ moves: ['surf', 'protect'] }, { speciesID: 6 }), 2);
  assert.equal(controls.moveEffectiveness({ moves: ['protect'] }, { speciesID: 6 }), undefined);
  assert.equal(controls.moveEffectiveness({ moves: ['hiddenpower'] }, { visibleTypes: ['Ghost'] }), 2);
  assert.equal(controls.moveEffectiveness({ moves: ['hiddenpower'], ivs: { hp: 0, atk: 0, def: 0, spe: 0, spa: 0, spd: 0 } }, { visibleTypes: ['Ghost'] }), 0);
  assert.equal(controls.moveEffectiveness({ moves: ['earthquake'] }, { speciesID: 6 }), 0);
});

test('더블에서 마지막으로 고른 한 마리에게만 메가진화를 적용한다', () => {
  const controls = battleUI();
  const actions = new Map([[0, { kind: 'move', index: 1 }], [1, { kind: 'move', index: 2 }]]);
  const slots = [{ slot: 0 }, { slot: 1 }];
  assert.deepEqual(Array.from(controls.turnActions(slots, actions, 0), action => !!action.mega), [true, false]);
  assert.deepEqual(Array.from(controls.turnActions(slots, actions, 1), action => !!action.mega), [false, true]);
  assert.deepEqual(Array.from(controls.turnActions(slots, actions), action => !!action.mega), [false, false]);
});
