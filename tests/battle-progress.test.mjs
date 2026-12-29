import assert from 'node:assert/strict';
import test from 'node:test';
import{mkdtemp,rm,readFile,writeFile}from'node:fs/promises';
import{join}from'node:path';import{tmpdir}from'node:os';
import{ChallengeStore}from'../dist/main/battle/challenge.js';
import{practiceTeam}from'../dist/main/battle/team.js';
import{applyShop,shopOrder,shopBase,victoryCash}from'../dist/main/battle/challenge-rules.js';
import{CompanionStore}from'../dist/main/companion/store.js';
function actions(v){const bench=v.frame.own.flatMap((p,i)=>!p.active&&!p.fainted?[i+1]:[]);return v.frame.slots.map(s=>{if(s.canPass)return{kind:'pass'};if(s.mustSwitch)return{kind:'switch',index:bench.shift()};const m=s.moves.filter(m=>!m.disabled&&m.pp>0).sort((a,b)=>b.power*Math.max(0,...b.matchups.map(t=>t.multiplier??0))-a.power*Math.max(0,...a.matchups.map(t=>t.multiplier??0)))[0];return{kind:'move',index:m.index,target:m.targetRequired?m.targets.find(t=>t.location>0).location:0};});}
async function fixture(t){const dir=await mkdtemp(join(tmpdir(),'ptb-progress-'));t.after(()=>rm(dir,{recursive:true,force:true}));return{dir,store:new ChallengeStore(dir,()=>[1,2,3,4])};}
test('CPU preparation, reward, rising shop prices and carried HP/PP survive replay without duplicate rewards',async t=>{
 const{dir,store}=await fixture(t),team=practiceTeam();let v=await store.start('singles',team,true,true);assert.equal(v.phase,'preparation');assert.equal(v.progress.points,100);await assert.rejects(()=>store.choose('singles',v.checkpoint,actions(v)),/지난 턴/);
 v=await store.prepare('singles',team.map(p=>p.id),{},true);assert.equal(v.phase,'battling');let turns=0;while(v.phase==='battling'&&turns++<100)v=await store.choose('singles',v.checkpoint,actions(v));assert.equal(v.phase,'reward');assert.equal(v.encounter,1);
 const restored=await new ChallengeStore(dir).resume('singles',true);assert.equal(JSON.stringify(restored),JSON.stringify(v));const injured=v.progress.resources.find(r=>r.hp<v.progress.team.find(m=>m.id===r.id).stats.hp);assert.ok(injured);
 v=await store.purchase('singles','heal20',injured.id);assert.equal(v.progress.points,90);assert.equal(v.progress.shop.find(s=>s.id==='heal20').price,12.5);
 v=await store.reward('singles','points','');assert.equal(v.phase,'intermission');assert.equal(v.progress.points,140);await assert.rejects(()=>store.reward('singles','points',''),/이미 적용/);assert.equal(JSON.stringify(await new ChallengeStore(dir).resume('singles',true)),JSON.stringify(v));
 const carried=structuredClone(v.progress.resources);v=await store.next('singles');assert.equal(v.encounter,2);assert.equal(v.phase,'preparation');assert.deepEqual(v.progress.resources,carried);v=await store.prepare('singles',v.progress.team.map(m=>m.id),{},true);v=await store.surrender('singles');assert.equal(v.phase,'lost');assert.equal(v.progress.cash,0);
 const before=await readFile(join(dir,'challenge-singles-v1.json'),'utf8');const bad=JSON.parse(before);bad.progress.points=-1;await writeFile(join(dir,'challenge-singles-v1.json'),JSON.stringify(bad));await assert.rejects(()=>new ChallengeStore(dir).resume('singles',true),/저장 파일은 보존/);assert.equal(await readFile(join(dir,'challenge-singles-v1.json'),'utf8'),JSON.stringify(bad));
});
test('Mac shop order, effect amounts, revival, PP and cash thresholds match the reference rules',()=>{
 assert.deepEqual(shopOrder,['fullRecovery','ppRecovery','heal20','heal40','heal50','statusCure','teamHeal30','ppMoveRecovery']);assert.deepEqual(Object.values(shopBase),[100,30,10,20,25,10,50,10]);
 const r={id:'one',hp:0,status:'slp',sleepStart:2,sleepRemaining:3,moves:[{id:'surf',pp:1,maxPP:15}]};applyShop('teamHeal30',r,101);assert.equal(r.hp,50);assert.equal(r.status,'');assert.equal(r.sleepRemaining,undefined);applyShop('ppMoveRecovery',r,101,0);assert.equal(r.moves[0].pp,15);applyShop('fullRecovery',r,101);assert.equal(r.hp,101);assert.equal(Array.from({length:27},(_,i)=>victoryCash(i)).slice(2).reduce((a,b)=>a+b,0),480);
});
test('cash rewards are atomic and idempotent after restarting the companion store',async t=>{
 const{dir}=await fixture(t),path=join(dir,'companion-v1.json');const store=new CompanionStore(path,()=>false);await store.update(new Map(),Date.now());await store.claimChallenge({runID:'run-one',cash:10000000});const first=await readFile(path,'utf8');await new CompanionStore(path).claimChallenge({runID:'run-one',cash:10000000});assert.equal(await readFile(path,'utf8'),first);assert.equal(JSON.parse(first).challengeCashClaims['run-one'],10000000);await assert.rejects(()=>store.claimChallenge({runID:'bad',cash:500000001}),/잘못된/);
});
test('a champion award interrupted after companion commit pins the recipient and cannot duplicate shiny rewards',async t=>{
 const{dir,store}=await fixture(t),path=join(dir,'companion-v1.json'),companion=new CompanionStore(path,()=>false);const{speciesFor}=await import('../dist/main/companion/catalog.js');const now=Date.now(),mon=id=>({id,family:-1,stage:0,route:[speciesFor(6)],rarity:'common',hatchedAt:now-10,graduatedAt:now,nature:'성실',shiny:false,repeat:false,level:100});await companion.replaceImport({raised:0,progress:0,active:null,graduated:[mon('winner-one'),mon('winner-two')]},now);
 await store.start('singles',practiceTeam(),true,true);const checkpoint=join(dir,'challenge-singles-v1.json'),saved=JSON.parse(await readFile(checkpoint,'utf8'));saved.progress.stage='cleared';saved.progress.champion={claimed:false};await writeFile(checkpoint,JSON.stringify(saved));
 await assert.rejects(()=>new ChallengeStore(dir).claim('singles','winner-one',async award=>{await companion.claimChallenge(award);throw Error('simulated crash after companion commit');}),/simulated crash/);const after=await readFile(path,'utf8');const restarted=new ChallengeStore(dir);assert.equal((await restarted.resume('singles',true)).progress.champion.recipientID,'winner-one');await assert.rejects(()=>restarted.claim('singles','winner-two',async a=>{await companion.claimChallenge(a);}),/이미 선택/);await restarted.claim('singles','winner-one',async a=>{await new CompanionStore(path).claimChallenge(a);});assert.equal(await readFile(path,'utf8'),after);assert.equal((await restarted.resume('singles',true)).progress.champion.claimed,true);assert.equal(JSON.parse(after).graduated.filter(m=>m.shiny).length,1);
});

test('champion records keep the first award date and allow shiny awards beyond battle-eligible species',async t=>{
 const{dir}=await fixture(t),path=join(dir,'companion-v1.json'),store=new CompanionStore(path,()=>false),{speciesFor}=await import('../dist/main/companion/catalog.js');const mon=(id,num)=>({id,family:-1,stage:0,route:[speciesFor(num)],rarity:'common',hatchedAt:100,graduatedAt:200,nature:'성실',shiny:false,repeat:false,level:100});await store.replaceImport({raised:0,progress:0,active:null,graduated:[mon('winner',6),mon('reward',700)]},300);
 await store.markChallengeChampions(['winner'],1000);assert.equal(await store.markChallengeChampions(['winner'],2000),null);await store.claimChallenge({runID:'champion-run',cash:0,recipient:'reward'});const view=await new CompanionStore(path).read();assert.equal(view.captures.find(p=>p.id==='winner').championAchievedAt,1000);assert.equal(view.captures.find(p=>p.id==='reward').shiny,true);const backup=CompanionStore.decodeWindowsBackup({format:'poketokenbar.windows.backup',version:1,files:{'companion-v1.json':JSON.parse(await readFile(path,'utf8'))}});assert.equal(backup.graduated[0].championAchievedAt,1000);const{wireItem,readTradeItem}=await import('../dist/main/trade/item.js');assert.equal(readTradeItem(wireItem(await store.tradeOffer('winner'))).item.championAchievedAt,1000);
});

test('double progress, half points and full single recovery persist independently', async context => {
  const { dir, store } = await fixture(context);
  await store.start('singles', practiceTeam(), true, true);
  await store.start('doubles', practiceTeam(), true, true);
  const path = join(dir, 'challenge-doubles-v1.json');
  const saved = JSON.parse(await readFile(path));
  const target = saved.progress.resources[0];
  Object.assign(target, { hp: 1, status: 'slp', sleepRemaining: 2 });
  target.moves[0].pp = 0;
  saved.progress.stage = 'reward';
  saved.progress.purchases.heal50 = 1;
  await writeFile(path, JSON.stringify(saved));
  const restored = new ChallengeStore(dir);
  const bought = await restored.purchase('doubles', 'heal50', target.id);
  const maximum = saved.progress.team[0].stats.hp;
  assert.equal(bought.progress.resources[0].hp, 1 + Math.floor(maximum / 2));
  assert.equal(bought.progress.points, 72.5);
  const restarted = new ChallengeStore(dir);
  assert.equal((await restarted.resume('doubles', true)).progress.points, 72.5);
  assert.equal((await restarted.resume('singles', true)).progress.points, 100);
  const healed = (await restarted.reward('doubles', 'heal', target.id)).progress.resources[0];
  assert.equal(healed.hp, maximum);
  assert.equal(healed.status, '');
  assert.equal(healed.sleepRemaining, undefined);
  assert.equal(healed.moves[0].pp, healed.moves[0].maxPP);
  saved.progress.points = 1.25;
  await writeFile(path, JSON.stringify(saved));
  await assert.rejects(new ChallengeStore(dir).resume('doubles', true), /저장 파일은 보존/);
});

test('team recovery starts on every elite victory and each third win', async () => {
  const { teamRecovery } = await import('../dist/main/battle/challenge-rules.js');
  for (const [mode, firstElite] of [['singles', 17], ['doubles', 9]]) {
    for (let encounter = 1; encounter <= firstElite + 2; encounter++) {
      assert.equal(teamRecovery(mode, encounter), encounter % 3 === 0 || encounter >= firstElite);
    }
  }
});

test('champion prize is pinned across a crash and activates once after graduation', async context => {
  const { dir, store } = await fixture(context);
  const path = join(dir, 'companion-v1.json');
  const companion = new CompanionStore(path, () => true);
  const { speciesFor } = await import('../dist/main/companion/catalog.js');
  const active = { id: 'graduating', family: -1, route: [speciesFor(6)], stage: 0, nature: '성실',
    rarity: 'common', shiny: false, repeat: false, hatchedAt: 100 };
  await companion.replaceImport({ raised: 0, progress: 0, active, graduated: [], inventory: { rareCandy: 50 } }, 200);
  await store.start('doubles', practiceTeam(), true, true);
  const checkpoint = join(dir, 'challenge-doubles-v1.json');
  const saved = JSON.parse(await readFile(checkpoint));
  Object.assign(saved.progress, { stage: 'cleared', champion: { claimed: false } });
  await writeFile(checkpoint, JSON.stringify(saved));
  const prize = { speciesID: 10, isShiny: true };
  const restarted = new ChallengeStore(dir);
  await assert.rejects(restarted.claim('doubles', { ...prize, speciesID: 11 }, assert.fail), /기본종/);
  await assert.rejects(restarted.claim('doubles', prize, async award => {
    await companion.claimChallenge(award);
    throw Error('interrupted');
  }), /interrupted/);
  const resumed = new ChallengeStore(dir);
  await assert.rejects(resumed.claim('doubles', { ...prize, isShiny: false }, assert.fail), /이미 선택/);
  await resumed.claim('doubles', prize, award => new CompanionStore(path).claimChallenge(award));
  const before = await companion.read();
  assert.equal(before.economy.wallet, 5_000_000_000);
  assert.equal(before.economy.inventory.shinyMedicine, 3);
  assert.equal(before.active.id, active.id);
  const graduated = await companion.change({ kind: 'use', item: 'rareCandy', quantity: before.economy.maxCandy, id: active.id });
  assert.equal(graduated.active.species[0].number, 10);
  assert.equal(graduated.active.level, 1);
  assert.equal(graduated.active.shiny, true);
  const firstToken = { id: 'after-prize', time: 500, tokens: { total: 1 } };
  const grown = await companion.update(new Map([['codex', [firstToken]]]), 500);
  assert.equal(grown.active.level, 1);
  assert.equal(grown.progress, 1);
  const exported = JSON.parse(await companion.exportMac('1.2.7', 'ko'));
  assert.equal(exported.state.active.profile.startsAtLevelOne, true);
  assert.equal(exported.state.active.profile.level, 1);
  assert.deepEqual(JSON.parse(await readFile(path)).pendingChampionPokemon, []);
  const use = { kind: 'use', item: 'shinyMedicine', quantity: 1, id: active.id };
  assert.equal((await companion.change(use)).captures[0].shiny, true);
  await assert.rejects(companion.change(use));
  assert.equal((await companion.read()).economy.inventory.shinyMedicine, 2);
});

test('dew purchase requires 150 retained graduates and scales with difficulty', async context => {
  const { dir } = await fixture(context);
  const companion = new CompanionStore(join(dir, 'companion-v1.json'));
  const { speciesFor } = await import('../dist/main/companion/catalog.js');
  const graduated = Array.from({ length: 150 }, (_, index) => ({ id: String(index), family: -1, stage: 0,
    route: [speciesFor(6)], rarity: 'common', hatchedAt: 100, graduatedAt: 200, nature: '성실', shiny: false, repeat: false }));
  const progress = { active: null, progress: 0, raised: 12_000_000_000, graduated };
  const buy = { kind: 'buy', product: 'shinyMedicine', quantity: 1 };
  graduated[0].releasedAt = 201;
  await companion.replaceImport(progress, 300);
  await assert.rejects(companion.change(buy), /150/);
  delete graduated[0].releasedAt;
  await companion.replaceImport(progress, 400);
  assert.equal((await companion.read()).economy.prices.shinyMedicine, 6_000_000_000);
  const hard = await companion.change({ kind: 'difficulty', growth: 1, shop: 2 });
  assert.equal(hard.economy.prices.shinyMedicine, 12_000_000_000);
  assert.equal((await companion.change(buy)).economy.wallet, 0);
  await companion.replaceImport(progress, 500);
  const easy = await companion.change({ kind: 'difficulty', growth: 1, shop: 0.1 });
  assert.equal(easy.economy.prices.shinyMedicine, 1_000_000_000);
  assert.equal(easy.economy.prices.mint, 10_000_000);
  const purchase = await companion.change({ ...buy, quantity: 2 });
  assert.equal(purchase.economy.wallet, 10_000_000_000);
  assert.equal(purchase.economy.inventory.shinyMedicine, 2);
  await assert.rejects(companion.change({ ...buy, quantity: 11 }), /잔액/);
});

test('더블 준비에서 선택한 네 마리만 출전하고 전원 기절 시 시작을 거부한다', async context => {
  const { dir, store } = await fixture(context);
  const team = practiceTeam();
  await store.start('doubles', team, true, true);
  const path = join(dir, 'challenge-doubles-v1.json');
  const saved = JSON.parse(await readFile(path));
  const order = team.map(member => member.id);
  for (const count of [1, 4]) {
    for (const resource of saved.progress.resources.slice(0, count)) resource.hp = 0;
    await writeFile(path, JSON.stringify(saved));
    const challenge = new ChallengeStore(dir);
    if (count === 4) {
      await assert.rejects(challenge.prepare('doubles', order, {}, true), /출전 가능한/);
      assert.equal((await challenge.resume('doubles', true)).phase, 'preparation');
      continue;
    }
    const started = await challenge.prepare('doubles', order, {}, true);
    assert.deepEqual(new Set(started.frame.own.map(member => member.id)), new Set(order.slice(0, 4)));
    const restored = await new ChallengeStore(dir).resume('doubles', true);
    assert.deepEqual(restored.frame.own, started.frame.own);
  }
});

test('구형 챔피언 저장은 지급 기록이 남아 있을 때만 수령 완료로 복구한다', async context => {
  const { dir, store } = await fixture(context);
  await store.start('singles', practiceTeam(), true, true);
  const path = join(dir, 'challenge-singles-v1.json');
  const saved = JSON.parse(await readFile(path));
  Object.assign(saved.progress, { stage: 'cleared', champion: { claimed: false, recipientID: 'traded' } });
  await writeFile(path, JSON.stringify(saved));
  const completed = await new ChallengeStore(dir).resume('singles', true, async runID => runID === saved.id ? 'traded' : undefined);
  assert.equal(completed.progress.champion.claimed, true);
  await writeFile(path, JSON.stringify(saved));
  const resumed = new ChallengeStore(dir);
  const unclaimed = await resumed.resume('singles', true, async () => undefined);
  assert.deepEqual(unclaimed.progress.champion, { claimed: false });
  const choice = { speciesID: 1, isShiny: false };
  const claimed = await resumed.claim('singles', choice, async award => assert.deepEqual(award.prize, choice));
  assert.equal(claimed.progress.champion.claimed, true);
});
