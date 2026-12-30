import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CompanionStore } from '../dist/main/companion/store.js';
import { collectUsage } from '../dist/main/usage/scan.js';
import { beginnerUsageMultiplier } from '../dist/shared/settings.js';

const baseline = Date.parse('2026-06-17T02:00:00Z');
const time = baseline + 10000;
const start = new Date(baseline - 1000).toISOString();
const after = new Date(time).toISOString();

test('Red Maple matches feature/battle: 100M purchase, graduated-only six-IV reroll and exact consumption',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'ptb-red-maple-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,'save.json'),store=new CompanionStore(path,()=>false);
  const {speciesFor}=await import('../dist/main/companion/catalog.js');
  const stats=['hp','attack','defense','specialAttack','specialDefense','speed'];
  const profile={instanceID:'target',seed:'123456789',ivs:Object.fromEntries(stats.map(stat=>[stat,31])),level:50,gender:'female',abilityName:'overgrow',moves:[{name:'tackle',learnedAtLevel:1}],hasCustomMoves:true};
  const mon={id:'target',family:-1,stage:0,hatchedAt:baseline,nature:'조심',shiny:true,repeat:false,route:[speciesFor(1)],macProfile:profile};
  await store.replaceImport({raised:1000000000,progress:12345,active:{...mon,id:'active'},inventory:{redMaple:2,mint:1},graduated:[{...mon,graduatedAt:time},{...mon,id:'released',releasedAt:time,graduatedAt:time},{...mon,id:'no-profile',macProfile:undefined,graduatedAt:time}]},time);
  const before=JSON.parse(await readFile(path,'utf8'));
  for(const id of ['active','released','no-profile','missing']){
    await assert.rejects(()=>store.change({kind:'use',item:'redMaple',quantity:1,id}),/졸업 개체/);
    assert.deepEqual(JSON.parse(await readFile(path,'utf8')),before);
  }
  await store.change({kind:'use',item:'redMaple',quantity:1,id:'target'});
  const after=JSON.parse(await readFile(path,'utf8')),ivs=after.graduated[0].macProfile.ivs;
  assert.deepEqual(Object.keys(ivs),stats);
  for(const value of Object.values(ivs))assert.ok(Number.isInteger(value)&&value>=0&&value<=31);
  const expected=structuredClone(before);expected.inventory.redMaple=1;expected.graduated[0].macProfile.ivs=ivs;
  assert.deepEqual(after,expected,'reroll changes only selected IVs and one inventory item');
  const purchased=await store.change({kind:'buy',product:'redMaple',quantity:2});
  assert.equal(purchased.economy.wallet,800000000);assert.equal(purchased.economy.inventory.redMaple,3);
  assert.deepEqual((await new CompanionStore(path).read()).economy,purchased.economy);
});

function codexRow(id, timestamp, input) {
  return JSON.stringify({ timestamp, type: 'event_msg', payload: {
    type: 'token_count', info: { last_token_usage: { input_tokens: input } },
  } });
}

test('deduplicates growth across scan retries and restores the same individual and Pokédex', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pocket-growth-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const logs = join(dir, '테스트 로그');
  const { mkdir } = await import('node:fs/promises');
  await mkdir(logs);
  const log = join(logs, 'rollout.jsonl');
  const historical = codexRow('old', start, 6_000_000);
  const hatch = codexRow('hatch', after, 6_000_000);
  const evolve = codexRow('evolve', after, 125_000_000);
  const save = join(dir, 'companion-v1.json');
  let store = new CompanionStore(save, () => false);

  async function refresh(now = time) {
    let observed;
    await collectUsage('codex', logs, new Date(now), [], false, entries => { observed = entries; });
    return store.update(new Map([['codex', observed]]), now);
  }
  async function setLog(...rows) { await writeFile(log, rows.join('\n') + '\n'); }

  await setLog(historical);
  const egg = await refresh(baseline);
  assert.equal(egg.current, null);
  assert.equal(egg.raised, 0);

  const incubation = JSON.parse(await readFile(save, 'utf8'));
  await writeFile(save, JSON.stringify({ ...incubation, pendingHatchID: 16 }));
  await setLog(historical, hatch);
  const [first, duplicate] = await Promise.all([refresh(), refresh()]);
  assert.ok(first.current);
  assert.equal(first.progress, 1_000_000);
  assert.equal(first.collection.length, 1);
  assert.deepEqual(duplicate, first);

  await setLog(historical, hatch, evolve);
  const evolved = await refresh();
  assert.equal(evolved.active.id, first.active.id);
  assert.notEqual(evolved.current.number, first.current.number);
  assert.equal(evolved.progress, 1_000_000);
  assert.equal(evolved.threshold, 250_000_000);
  assert.equal(evolved.collection.length, 2);
  const persisted = await readFile(save, 'utf8');
  assert.equal(JSON.parse(persisted).version, 1);

  store = new CompanionStore(save);
  assert.deepEqual(await store.read(), evolved);
  assert.deepEqual(await refresh(), evolved);
  assert.equal(await readFile(save, 'utf8'), persisted);

  await setLog(historical);
  assert.deepEqual(await refresh(), evolved);
  await setLog(historical, hatch, evolve);
  assert.deepEqual(await refresh(), evolved);

  await setLog(historical, hatch, evolve, codexRow('graduate', after, 625_000_000));
  const graduated = await refresh();
  assert.equal(graduated.current, null);
  assert.equal(graduated.collection.length, 3);
  assert.equal(graduated.captures.length, 1);
  assert.equal(graduated.captures[0].id, first.active.id);
  assert.deepEqual(await new CompanionStore(save).read(), graduated);
  assert.deepEqual(await refresh(), graduated);
});

test('a streaming revision pays only its new tokens and old folders do not pay retroactively', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pocket-growth-ledger-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const save = join(dir, 'companion-v1.json');
  const store = new CompanionStore(save);
  const observation = (id, total, stamp = time) => ({ id, time: stamp, tokens: { total } });
  const update = (rows, now = time) => store.update(new Map([['claude', rows]]), now);
  await update([observation('stream', 100, baseline - 500)], baseline);
  assert.equal((await update([observation('stream', 150, baseline - 500), observation('old-copy', 500, baseline - 500)])).raised, 50);
  assert.equal((await update([observation('stream', 120, baseline - 500)])).raised, 50);
  assert.equal((await update([observation('stream', 150, baseline - 500)], time + 86400000)).raised, 50);
  await writeFile(save, '{"version":99}');
  await assert.rejects(update([observation('new', 42)]), /unsupported/);
  assert.equal(await readFile(save, 'utf8'), '{"version":99}');
});

test('beginner usage multiplier scales growth and wallet but not shop prices', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pocket-growth-beginner-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new CompanionStore(join(dir, 'companion-v1.json'), () => false);
  const observation = (id, total) => ({ id, time, tokens: { total } });
  const update = (rows, multiplier) => store.update(new Map([['claude', rows]]), time, multiplier);
  const initial = await store.update(new Map(), baseline);
  const beginner = await update([observation('first', 100)], beginnerUsageMultiplier);
  assert.equal(beginner.raised, 500);
  assert.equal(beginner.economy.wallet, 500);
  assert.equal(beginner.progress, 500);
  assert.deepEqual(beginner.economy.prices, initial.economy.prices);
  const normal = await update([observation('second', 100)], 1);
  assert.equal(normal.raised, 600);
  assert.equal(normal.progress, 600);
});

test('limit candy grants survive restart, ignore reset jitter and rearm on the correct edge', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pocket-candy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'companion-v1.json');
  let store = new CompanionStore(path);
  const session = { key: 'codex.codex.primary', used: 100, weekly: false };
  const weekly = { key: 'claude.sevenDay', used: 90, weekly: true, epoch: '2026-11-10T00:00:00Z' };
  assert.equal((await store.grantCandies([session, weekly])).count, 0);
  const reached = { ...weekly, used: 100 };
  const [first, duplicate] = await Promise.all([store.grantCandies([reached]), store.grantCandies([reached])]);
  assert.equal(first.count, 5);
  assert.equal(duplicate, null);
  store = new CompanionStore(path);
  assert.equal(await store.grantCandies([session, reached, { ...reached, epoch: '2026-11-10T00:00:01Z' }]), null);
  assert.equal((await store.read()).economy.inventory.rareCandy, 5);
  assert.equal((await store.grantCandies([{ ...reached, epoch: '2026-11-17T00:00:00Z' }])).count, 5);
  await store.grantCandies([{ ...session, used: 99 }]);
  assert.equal((await store.grantCandies([session])).count, 1);
  assert.equal((await new CompanionStore(path).read()).economy.inventory.rareCandy, 11);
});

test('Ditto conceals shiny, reveals at first evolution and carries excess XP without spending extra candies', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pocket-ditto-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'companion-v1.json');
  const store = new CompanionStore(path);
  const { speciesFor } = await import('../dist/main/companion/catalog.js');
  const imported = await store.replaceImport({
    raised: 750_000_000, progress: 50_000_000, graduated: [], inventory: { rareCandy: 4 },
    active: { id: 'disguised', family: -1, stage: 0, hatchedAt: time, nature: '노력', repeat: false,
      shiny: true, dittoDisguise: 16, route: [16, 17, 18].map(id => speciesFor(id)), rarity: 'common' },
  }, baseline);
  assert.equal(imported.companion.active.shiny, false);
  assert.equal(imported.companion.current.number, 16);
  await store.change({ kind: 'representative', speciesID: 16 });
  const result = await store.change({ kind: 'use', item: 'rareCandy', quantity: 3, id: 'disguised' }, time);
  assert.equal(result.dittoReveal.shiny, true);
  assert.equal(result.current.number, 132);
  assert.equal(result.active.id, 'disguised');
  assert.equal(result.active.shiny, true);
  assert.equal(result.progress, 25_000_000);
  assert.equal(result.economy.inventory.rareCandy, 3);
  assert.equal(result.economy.representative, null);
  assert.deepEqual(result.collection.map(species => species.number), [132]);
  const reopened = await new CompanionStore(path).read();
  assert.equal(reopened.current.number, 132);
  assert.equal(reopened.dittoReveal, undefined);
});

test('difficulty changes preserve earned growth fraction and apply prices without spending wallet tokens', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pocket-difficulty-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'companion-v1.json');
  const store = new CompanionStore(path);
  const before = (await store.replaceImport({ raised: 1_000_000_000, progress: 50_000_000, graduated: [],
    active: { id: 'difficulty', family: 0, stage: 0, hatchedAt: time, nature: '노력',
      shiny: false, repeat: false } }, time)).companion;
  const changed = await store.change({ kind: 'difficulty', growth: .5, shop: 2 });
  assert.equal(changed.progress / changed.threshold, before.progress / before.threshold);
  assert.equal(changed.economy.prices.rareCandy, 1_000_000_000);
  assert.equal(changed.economy.wallet, before.economy.wallet);
  const bought = await store.change({ kind: 'buy', product: 'mint', quantity: 1 });
  assert.equal(bought.economy.wallet, before.economy.wallet - 200_000_000);
  assert.deepEqual(await new CompanionStore(path).read(), bought);
});

test('Windows snapshots preview and restore through the import transaction and retain the previous save backup', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pocket-snapshots-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'companion-v1.json');
  const store = new CompanionStore(path);
  await store.replaceImport({ raised: 1_000_000_000, progress: 25_000_000, graduated: [],
    active: { id: 'snapshot-partner', family: 0, stage: 0, hatchedAt: time, nature: '노력', shiny: false, repeat: false } }, time);
  const before = await store.read();
  await store.createSnapshot();
  const snapshots = await store.snapshots();
  assert.equal(snapshots.length, 1);
  await store.change({ kind: 'buy', product: 'mint', quantity: 2 });
  const spent = await readFile(path, 'utf8');
  const incoming = await new CompanionStore(path).snapshotProgress(snapshots[0].id);
  assert.deepEqual(CompanionStore.previewImport(incoming), before);
  const result = await store.replaceImport(incoming, time + 1, await store.read());
  assert.deepEqual(result.companion, before);
  assert.equal(await readFile(result.backupPath, 'utf8'), spent);
  await assert.rejects(store.snapshotProgress('../companion-v1.json'), /스냅샷/);
  assert.throws(() => CompanionStore.decodeWindowsBackup({ format: 'poketokenbar.windows.backup', version: 1,
    files: { 'companion-v1.json': { version: 99 } } }), /unsupported/);
});

test('late Claude accounts arm below the limit before candy can be granted', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pocket-account-candy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'companion-v1.json');
  let store = new CompanionStore(path);
  const extra = { key: 'claude.extra-account.fiveHour', used: 100, weekly: false, requiresArming: true };
  await store.grantCandies([{ key: 'claude.fiveHour', used: 0, weekly: false }]);
  assert.equal(await store.grantCandies([extra]), null);
  await store.grantCandies([{ ...extra, used: 90 }]);
  store = new CompanionStore(path);
  assert.equal((await store.grantCandies([extra])).count, 1);
  assert.equal(await new CompanionStore(path).grantCandies([extra]), null);
});

test('ChatGPT 활성 시간은 연속된 5초만 적립하고 유휴·창 전환·절전 공백을 제외한다', async () => {
  const { ChatGPTActivity } = await import('../dist/utils/chatgpt-activity.js');
  const activity = new ChatGPTActivity();
  activity.sample(baseline, true, 0);
  activity.sample(baseline + 5_000, true, 5);
  activity.sample(baseline + 10_000, false, 0);
  activity.sample(baseline + 15_000, true, 60);
  activity.sample(baseline + 20_000, true, 0);
  activity.sample(baseline + 45_000, true, 0);
  assert.equal(activity.completed(baseline + 59_999).size, 0);
  assert.deepEqual([...activity.completed(baseline + 60_000)], [[baseline, 5_000]]);
  activity.reset();
  assert.equal(activity.completed(baseline + 60_000).size, 0);
});

test('ChatGPT 사용 시간은 실제 토큰을 우선하며 지연 로그, 재시작과 재정산에도 중복 지급하지 않는다', async context => {
  const directory = await mkdtemp(join(tmpdir(), 'ptb-activity-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'save.json');
  const store = new CompanionStore(path);
  await store.update(new Map(), baseline);
  const minute = 60_000;
  const now = baseline + minute * 2;
  const activity = new Map([[baseline, 60_000], [baseline + minute, 5_000]]);
  const actual = { id: 'work', time, tokens: { total: 200 } };
  const observations = new Map([['codex', [actual]]]);
  const paid = await store.update(observations, now, 1, activity);
  assert.equal(paid.economy.wallet, 5_200);
  assert.equal(paid.progress, 5_200);
  const restarted = new CompanionStore(path);
  assert.equal((await restarted.update(observations, now, 1, activity)).raised, 5_200);
  const late = { id: 'late', time: time + minute, tokens: { total: 2_000 } };
  observations.get('codex').push(late);
  assert.equal((await restarted.update(observations, now)).raised, 5_200);
  late.tokens.total = 7_000;
  assert.equal((await restarted.update(observations, now)).raised, 7_200);
  assert.equal((await restarted.update(observations, now, 1, activity)).raised, 7_200);
});

test('ChatGPT 보상은 1분 상한, 초심자 배율과 최초 실행 기준을 지킨다', async context => {
  const directory = await mkdtemp(join(tmpdir(), 'ptb-activity-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const store = new CompanionStore(join(directory, 'save.json'));
  const activity = new Map([[baseline - 60_000, 2_000], [baseline, 100_000], [baseline + 60_000, 5_000]]);
  assert.equal((await store.update(new Map(), baseline, 1, activity)).raised, 0);
  const paid = await store.update(new Map(), baseline + 60_000, beginnerUsageMultiplier, activity);
  assert.equal(paid.raised, 60_000 * beginnerUsageMultiplier);
});

test('같은 분의 Codex 로그가 사라져도 지급 기록을 유지하고 내보내기 추정치는 시간 보상과 중복되지 않는다', async context => {
  const directory = await mkdtemp(join(tmpdir(), 'ptb-activity-order-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const activity = new Map([[baseline, 60_000]]);
  for (const provider of ['codex', 'chatgpt-chat']) {
    for (const early of [true, false]) {
      const path = join(directory, provider + early + '.json');
      const store = new CompanionStore(path);
      const records = new Map([[provider, [{ id: 'task', time, tokens: { total: 200 } }]]]);
      await store.update(new Map(), baseline);
      if (early) await store.update(records, time);
      const next = await new CompanionStore(path).update(early ? new Map() : records, baseline + 60_000, 1, activity);
      assert.equal(next.raised, provider === 'codex' ? 200 : 60_000, provider + ' early=' + early);
    }
  }
});

test('ChatGPT 자동 정산은 적립한 분마다 한 번만 요청하며 미지급분은 다시 시도한다', async () => {
  const { ChatGPTActivity } = await import('../dist/utils/chatgpt-activity.js');
  const activity = new ChatGPTActivity();
  activity.sample(baseline, true, 0);
  activity.sample(baseline + 5_000, true, 0);
  assert.equal(activity.due(baseline + 59_000), false);
  assert.equal(activity.due(baseline + 60_000), true);
  assert.equal(activity.due(baseline + 65_000), false);
  assert.equal(activity.due(baseline + 120_000), true);
  activity.acknowledge(activity.completed(baseline + 120_000));
  assert.equal(activity.due(baseline + 180_000), false);
});

const accountDay = '2026-06-17';
function accountReading(tokens, used = 10, owner = '1'.repeat(64), reset = baseline + 18_000_000) {
  return { owner, plan:'plus', days: { [accountDay]: tokens }, quota: { duration: 300, reset, used } };
}

async function rewardStore(context, initial = accountReading(1_000)) {
  const directory = await mkdtemp(join(tmpdir(), 'ptb-account-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'save.json');
  const store = new CompanionStore(path);
  await store.update(new Map(), baseline, 1, new Map(), initial);
  return {store, path};
}

test('계정 토큰과 로컬 기록은 순서·재시작·중복 알림과 무관하게 차액만 지급한다', async context => {
  for (const localFirst of [false, true]) {
    const {store, path} = await rewardStore(context);
    const observations = new Map([['codex', [{id:'work',time,tokens:{total:300}}]]]);
    const first = await store.update(localFirst ? observations : new Map(), time, 1, new Map(),
      accountReading(localFirst ? 1000 : 1500));
    assert.equal(first.raised, localFirst ? 300 : 500);
    const restarted = new CompanionStore(path);
    for (let i = 0; i < 2; i++) {
      const paid = await restarted.update(observations, time+60_000, 1, new Map(), accountReading(1500, 11));
      assert.equal(paid.economy.wallet, 500);
    }
    const extra = new Map([...observations, ['claude',[{id:'other',time,tokens:{total:20}}]]]);
    assert.equal((await restarted.update(extra,time+120_000,1,new Map(),accountReading(1600,11))).raised,620);
  }
});

test('계정 사용량은 이전 값 복귀, 계정 전환, 날짜 변경, 비활성화 동안의 사용량을 재지급하지 않는다', async context => {
  const {store} = await rewardStore(context);
  const pay = async (reading, now = time) => (await store.update(new Map(), now, 1, new Map(), reading)).raised;
  assert.equal(await pay(accountReading(1200)),200);
  assert.equal(await pay(accountReading(1100)),200);
  assert.equal(await pay(accountReading(1200)),200);
  const second = '2'.repeat(64);
  assert.equal(await pay(accountReading(50000,60,second)),200);
  assert.equal(await pay(accountReading(50100,60,second)),300);
  assert.equal(await pay(null),300);
  assert.equal(await pay(accountReading(90100,65,second)),300);
  const next = accountReading(90100,65,second);
  next.days['2026-06-18'] = 40;
  assert.equal(await pay(next, time + 86400000),340);
});

test('5시간 한도는 지연 토큰 실측을 기록하고 주간·리셋·이전 사용률 복귀를 중복 지급하지 않는다', async context => {
  const {store,path} = await rewardStore(context);
  const paid = await store.update(new Map(),time,1,new Map(),accountReading(1000,12));
  assert.equal(paid.raised,44000);
  const restarted = new CompanionStore(path);
  for (const reading of [accountReading(1500,12),accountReading(1500,11),accountReading(1500,12),
    accountReading(1500,50,undefined,baseline+36_000_000)]) {
    assert.equal((await restarted.update(new Map(),time+60_000,1,new Map(),reading)).raised,44000);
  }
  const data = JSON.parse(await readFile(path,'utf8'));
  assert.equal(data.chatGPT.sampleTokens,500);
  assert.equal(data.chatGPT.samplePercent,2);
  const next = accountReading(1500,90,undefined,baseline+36_000_000);
  next.quota.duration = 10080;
  assert.equal((await restarted.update(new Map(),time+120_000,1,new Map(),next)).raised,44000);
  assert.equal(JSON.parse(await readFile(path,'utf8')).chatGPT.samplePercent,2);
});

test('계정으로 먼저 지급한 다음에도 기록 없는 별도 시간 보상과 뒤늦은 계정 합계를 정산한다', async context => {
  const {store} = await rewardStore(context);
  await store.update(new Map(),time,1,new Map(),accountReading(51000,11));
  const activity = new Map([[baseline+60_000, 5000]]);
  const paid = await store.update(new Map(),time+120_000,1,activity,accountReading(51000,11));
  assert.equal(paid.raised,55000);
  const confirmed = await store.update(new Map(),time+180_000,1,new Map(),accountReading(56000,11));
  assert.equal(confirmed.raised,55000);
});

test('계정 응답 지연 뒤 시간 지급분을 차감하고 초심자 배율을 한 번만 적용한다', async context => {
  const {store} = await rewardStore(context);
  const activity = new Map([[baseline, 5_000]]);
  const first = await store.update(new Map(),time+60_000,5,activity);
  assert.equal(first.raised,25_000);
  const recovered = await store.update(new Map(),time+120_000,5,new Map(),accountReading(9000,11));
  assert.equal(recovered.raised,40_000);
});

test('계정 변경·연동 해제 뒤 도착한 로컬 기록은 이미 지급한 계정 금액에서 차감한다', async context => {
  for (const next of [null, accountReading(9000,20,'2'.repeat(64))]) {
    const {store,path} = await rewardStore(context);
    await store.update(new Map(),time,1,new Map(),accountReading(1500));
    await store.update(new Map(),time+1000,1,new Map(),next);
    const late = new Map([['codex',[{id:'late',time,tokens:{total:500}}]]]);
    const paid = await new CompanionStore(path).update(late,time+2000,1,new Map(),next);
    assert.equal(paid.raised,500);
  }
});

test('계정 연결 중에도 로컬 기록은 해당 분만 제외하고 다음 분 활동은 지급한다', async context => {
  const {store} = await rewardStore(context);
  const observations = new Map([['codex',[{id:'first',time,tokens:{total:200}}]]]);
  const activity = new Map([[baseline,5000],[baseline+60000,5000]]);
  const paid = await store.update(observations,time+120000,1,activity,accountReading(1200));
  assert.equal(paid.raised,5200);
  const later = await store.update(observations,time+180000,1,new Map([[baseline+120000,5000]]),accountReading(1200));
  assert.equal(later.raised,10200);
});

test('Plus와 Business 5시간 한도 1%p당 22,000점과 초기화·재시작·지연 토큰 차액', async context => {
  for (const plan of ['plus','business','team']) {
    const {store,path} = await rewardStore(context);
    const reading = (used,tokens=1000,reset) => ({...accountReading(tokens,used,undefined,reset),plan});
    await store.update(new Map(),time,1,new Map(),reading(10));
    const activity = new Map([[baseline,5000]]);
    const paid = await store.update(new Map(),time+60000,1,activity,reading(12));
    assert.equal(paid.raised,44000);
    assert.equal(paid.economy.wallet,44000);
    const restarted = new CompanionStore(path);
    for (const next of [reading(12),reading(11),reading(12),reading(12,21000)]) {
      assert.equal((await restarted.update(new Map(),time+120000,1,new Map(),next)).raised,44000);
    }
    assert.equal((await restarted.update(new Map(),time+180000,1,new Map(),reading(12,51000))).raised,50000);
    const reset = baseline + 36000000;
    assert.equal((await restarted.update(new Map(),time+240000,1,new Map(),reading(60,51000,reset))).raised,50000);
    assert.equal((await restarted.update(new Map(),time+300000,5,new Map(),reading(61,51000,reset))).raised,160000);
  }
});

test('실제 토큰이 먼저 들어오면 한도 중복 지급을 막고 앞서 지급한 활동 보상은 차감한다', async context => {
  const {store} = await rewardStore(context);
  const reading = used => ({...accountReading(1000,used),plan:'plus'});
  await store.update(new Map(),time,1,new Map(),reading(10));
  const observed = new Map([['codex',[{id:'first',time,tokens:{total:300}}]]]);
  await store.update(observed,time+1000);
  assert.equal((await store.update(observed,time+60000,1,new Map(),reading(11))).raised,300);
  await store.update(observed,time+120000,1,new Map([[baseline+60000,5000]]),reading(11));
  assert.equal((await store.update(observed,time+180000,1,new Map(),reading(12))).raised,22300);
});

test('일별 합계가 없는 Plus도 첫 조회는 기준점으로만 쓰고 이후 퍼센트 변화를 반영한다', async context => {
  const reading = used => ({...accountReading(0,used),days:{},plan:'plus'});
  const {store} = await rewardStore(context,reading(45));
  assert.equal((await store.update(new Map(),time,1,new Map(),reading(45))).raised,0);
  assert.equal((await store.update(new Map(),time+60000,1,new Map(),reading(46))).raised,22000);
});

test('Pro 주간 실측은 UTC 자정이 지나도 동일 주의 토큰과 한도 증가량을 비교한다', async context => {
  const {store,path} = await rewardStore(context);
  const weekly = (days,used) => ({owner:'3'.repeat(64),plan:'prolite',days,quota:{duration:10080,reset:baseline+604800000,used}});
  await store.update(new Map(),time,1,new Map(),weekly({[accountDay]:1000},20));
  const paid = await store.update(new Map(),time+86400000,1,new Map(),weekly({[accountDay]:1200,'2026-06-18':700},22));
  assert.equal(paid.raised,900);
  const state = JSON.parse(await readFile(path,'utf8')).chatGPT;
  assert.equal(state.samplePercent,2);
  assert.equal(state.sampleTokens,900);
  assert.equal((await new CompanionStore(path).read()).raised,900);
});

test('Pro 주간 1%p당 등급별 140만·270만·690만점, 자정·재시작·중복·새 주 처리', async context => {
  for (const [plan,rate] of [['prolite',1400000],['pro',2700000],['promax',6900000]]) {
    const {store,path} = await rewardStore(context);
    const reading = (used,reset=baseline+604800000) =>
      ({owner:'3'.repeat(64),plan,days:{},quota:{duration:10080,reset,used}});
    await store.update(new Map(),time,1,new Map(),reading(20));
    const restarted = new CompanionStore(path);
    const nextDay = time + 86400000;
    for (const used of [21,21,20,21]) {
      const paid = await restarted.update(new Map(),nextDay,1,new Map(),reading(used));
      assert.equal(paid.raised,rate,plan);
      assert.equal(paid.economy.wallet,rate);
    }
    assert.equal((await restarted.update(new Map(),nextDay,1,new Map(),reading(23))).raised,3*rate);
    const nextWeek = time + 604800000;
    assert.equal((await restarted.update(new Map(),nextWeek,1,new Map(),reading(33,baseline+1209600000))).raised,3*rate);
  }
});

test('한도 변경 전에 시간으로 보상된 분의 지연 토큰도 실제 기록으로 인정한다', async context => {
  const {store} = await rewardStore(context);
  await store.update(new Map(),time+60000,1,new Map([[baseline,5000]]),accountReading(1000));
  const late = new Map([['codex',[{id:'late',time,tokens:{total:300}}]]]);
  const result = await store.update(late,time+65000,1,new Map(),accountReading(1000,11));
  assert.equal(result.raised,5000);
});

test('분 중간 한도 변경 뒤 같은 분은 다시 지급하지 않고 다음 분은 적립한다', async context => {
  const {store,path} = await rewardStore(context);
  await store.update(new Map(),time,1,new Map(),accountReading(1000,11));
  const activity = new Map([[baseline,5000],[baseline+60000,5000]]);
  const paid = await new CompanionStore(path).update(new Map(),time+120000,1,activity,accountReading(1000,11));
  assert.equal(paid.raised,27000);
});

test('자정 이후 한도 지급분은 전날과 오늘의 지연 토큰에 걸쳐 한 번만 차감한다', async context => {
  const midnight = Date.parse('2026-06-18T00:00:00Z');
  const read = (used,before,after) => ({...accountReading(before,used,undefined,midnight+600000),
    days:{[accountDay]:before,'2026-06-18':after}});
  const {store,path} = await rewardStore(context,read(10,1000,0));
  await store.update(new Map(),midnight-60000,1,new Map(),read(10,1000,0));
  await store.update(new Map(),midnight,1,new Map(),read(11,1000,0));
  const restarted = new CompanionStore(path);
  const late = new Map([['codex',[{id:'late',time:midnight-1000,tokens:{total:10000}}]]]);
  assert.equal((await restarted.update(late,midnight+60000,1,new Map(),read(11,11000,0))).raised,22000);
  assert.equal((await restarted.update(late,midnight+120000,1,new Map(),read(11,11000,20000))).raised,30000);
});

test('계정 한도 보상 후 연결을 해제해도 지연된 로컬 기록을 중복 지급하지 않는다', async context => {
  const {store,path} = await rewardStore(context);
  await store.update(new Map(),time,1,new Map(),accountReading(1000,11));
  await store.update(new Map(),time+1000,1,new Map(),null);
  const late = new Map([['codex',[{id:'late',time,tokens:{total:12000}}]]]);
  const restarted = new CompanionStore(path);
  const next = (tokens) => accountReading(tokens,33,'2'.repeat(64));
  assert.equal((await restarted.update(late,time+2000,1,new Map(),next(1000))).raised,22000);
  assert.equal((await restarted.update(late,time+3000,1,new Map(),next(2000))).raised,23000);
});

test('Pro 주간 한도 조회 사이 실시간 지급은 조회 실패·같은 사용률·재시작 뒤에도 다시 주지 않는다', async context => {
  const weekly = (used, total = 1000) => ({ owner:'4'.repeat(64), plan:'promax', days:{[accountDay]:total},
    quota:{duration:10080,reset:baseline+604800000,used} });
  for (const source of ['codex','account']) {
    const {store,path} = await rewardStore(context, weekly(4));
    const observations = source === 'codex' ? new Map([['codex',[{id:'turn',time,tokens:{total:250}}]]]) : new Map();
    const total = source === 'account' ? 1250 : 1000;
    const initial = await store.update(observations,baseline+60000,5,new Map(),source === 'account' ? weekly(4,total) : undefined);
    const credited = 1250;
    assert.equal(initial.raised,credited);
    await store.update(new Map(),baseline+70000,1,new Map(),weekly(4,total));
    await store.update(new Map(),baseline+80000);
    const restarted = new CompanionStore(path);
    const checks = await Promise.all([1,2].map(sequence => restarted.update(new Map(),baseline+120000+sequence,1,
      new Map([[baseline+60000,5000]]),weekly(7,total))));
    for (const paid of checks) {
      assert.equal(paid.raised,credited,source);
      assert.equal(paid.progress,credited,source);
      assert.equal(paid.economy.wallet,credited,source);
    }
    const saved = JSON.parse(await readFile(path,'utf8'));
    assert.equal(saved.chatGPT.payout.used,7);
    const next = await restarted.update(new Map(),baseline+180000,1,new Map(),weekly(8,total));
    assert.equal(next.raised,credited+6900000,source);
    assert.equal(next.economy.wallet,credited+6900000,source);
  }
});

test('같은 조회 구간의 별도 제공자 지급은 ChatGPT 한도 보상을 차단하지 않는다', async context => {
  const {store} = await rewardStore(context);
  const other = new Map([['claude',[{id:'other',time,tokens:{total:750}}]]]);
  await store.update(other,time);
  const paid = await store.update(new Map(),time+60000,1,new Map(),accountReading(1000,11));
  assert.equal(paid.raised,22750);
  assert.equal(paid.economy.wallet,22750);
});

test('한도 조회 사이 지급한 활동 보상은 지급 당시 금액으로 차감하고 초심자 배율 전환과 재시작에도 유지한다', async context => {
  for (const [activityMultiplier,quotaMultiplier,expected] of [[5,1,25000],[1,5,110000],[5,5,110000],[1,1,22000]]) {
    const {store,path} = await rewardStore(context);
    const paid = await store.update(new Map(),baseline+60000,activityMultiplier,new Map([[baseline,5000]]));
    assert.equal(paid.raised,5000*activityMultiplier);
    await store.update(new Map(),baseline+65000,quotaMultiplier,new Map(),accountReading(1000));
    const restarted = new CompanionStore(path);
    for (const used of [11,11,10,11]) {
      const result = await restarted.update(new Map(),baseline+120000,quotaMultiplier,new Map(),accountReading(1000,used));
      assert.equal(result.progress,expected);
      assert.equal(result.raised,expected);
      assert.equal(result.economy.wallet,expected);
    }
    const next = await restarted.update(new Map(),baseline+180000,1,new Map(),accountReading(1000,12));
    assert.equal(next.raised,expected+22000);
  }
});

test('한도 조회 사이 활동 보상과 실제 토큰을 모두 받으면 한도 보상을 전액 생략한다', async context => {
  const {store,path} = await rewardStore(context);
  await store.update(new Map(),time+60000,1,new Map([[baseline,5000]]));
  const observations = new Map([['codex',[{id:'second',time:time+60000,tokens:{total:100}}]]]);
  await store.update(observations,time+70000,1);
  const next = await new CompanionStore(path).update(new Map(),time+120000,1,new Map(),accountReading(1000,15));
  assert.equal(next.progress,5100);
  assert.equal(next.economy.wallet,5100);
});

test('지난 구간의 한도 보상으로 모두 상계된 기록은 다음 구간의 한도 지급을 막지 않는다', async context => {
  const {store,path} = await rewardStore(context);
  await store.update(new Map(),time,1,new Map(),accountReading(1000,11));
  const covered = await store.update(new Map(),time+60000,1,new Map(),accountReading(23000,11));
  assert.equal(covered.raised,22000);
  const next = await new CompanionStore(path).update(new Map(),time+120000,1,new Map(),accountReading(23000,12));
  assert.equal(next.raised,44000);
  assert.equal(next.economy.wallet,44000);
});

test('초심자 배율이 바뀌어도 활동·한도 지급 뒤 지연된 실제 토큰을 이중 지급하지 않는다', async context => {
  for (const source of ['codex','account']) {
    const {store,path} = await rewardStore(context);
    await store.update(new Map(),baseline+60000,5,new Map([[baseline,5000]]));
    const paid = await store.update(new Map(),baseline+65000,1,new Map(),accountReading(1000,11));
    assert.equal(paid.raised,25000);
    const observations = source === 'codex' ? new Map([['codex',[{id:'late',time,tokens:{total:25000}}]]]) : new Map();
    const confirmed = await new CompanionStore(path).update(observations,time+120000,1,new Map(),accountReading(source==='account'?26000:1000,11));
    assert.equal(confirmed.raised,25000,source);
    assert.equal(confirmed.economy.wallet,25000,source);
  }
});

test('한 번에 들어온 여러 분의 로컬 기록 중 활동 보상과 일치하는 분만 차감한다', async context => {
  const {store,path} = await rewardStore(context);
  await store.update(new Map(),time+60000,1,new Map([[baseline,5000]]));
  const observations = new Map([['codex',[
    {id:'same',time,tokens:{total:300}},
    {id:'separate',time:time+60000,tokens:{total:100}}
  ]]]);
  const paid = await store.update(observations,time+70000);
  assert.equal(paid.raised,5100);
  const saved = JSON.parse(await readFile(path,'utf8'));
  assert.equal(saved.chatGPT.payout.activityPaid,5000);
  assert.equal(saved.chatGPT.payout.tokenPaid,100);
  const result = await new CompanionStore(path).update(observations,time+120000,1,new Map(),accountReading(1400,11));
  assert.equal(result.economy.wallet,5100);
});

test('지난 구간 활동과 일치하는 지연 기록을 이번 구간의 실제 지급으로 처리하지 않는다', async context => {
  const {store,path} = await rewardStore(context);
  await store.update(new Map(),baseline+60000,1,new Map([[baseline,5000]]));
  await store.update(new Map(),baseline+60000,1,new Map(),accountReading(1000,11));
  await store.update(new Map(),baseline+120000,1,new Map([[baseline+60000,5000]]));
  const late = new Map([['codex',[{id:'older',time,tokens:{total:300}}]]]);
  const result = await new CompanionStore(path).update(late,baseline+180000,1,new Map(),accountReading(1300,12));
  assert.equal(result.raised,44000);
  assert.equal(result.economy.wallet,44000);
});

test('한도 지급이 끝난 뒤 새로 시작한 분의 실제 토큰은 지난 한도에서 차감하지 않는다', async context => {
  const {store,path} = await rewardStore(context);
  await store.update(new Map(),time,1,new Map(),accountReading(1000,11));
  const fresh = new Map([['codex',[{id:'fresh',time:time+60000,tokens:{total:300}}]]]);
  const paid = await store.update(fresh,time+65000);
  assert.equal(paid.raised,22300);
  const result = await new CompanionStore(path).update(fresh,time+120000,1,new Map(),accountReading(1300,12));
  assert.equal(result.raised,22300);
  assert.equal(result.economy.wallet,22300);
});
