import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {hasMacReference,readMacSource,macReferenceRef} from './mac-reference.mjs';
import {paceFraction,paceTier,gaugeTier,roundedPaceDelta,forecastDepletion,forecast,activeBlock,accountOwner,accountBlocks,quotaPresentation,hpLevel} from '../dist/shared/quota-presentation.js';
import {parseLimits} from '../dist/main/usage/limits.js';
import {withAccountBlocks} from '../dist/main/usage/claude-accounts.js';
import {nationalDex} from '../dist/main/companion/national-dex.js';
import {hatchData} from '../dist/main/companion/hatch-data.js';
import {speciesFor} from '../dist/main/companion/catalog.js';

const now=1800000000000, span=18000;
test('pace window, rounding, gauge and remaining marker match Mac boundary samples',()=>{
 for(const [seconds,expected] of [[18000,0],[9000,.5],[4500,.75],[0,1],[-1,null],[18001,null]])assert.equal(paceFraction(now+seconds*1000,span,now),expected);
 for(const length of [undefined,0,-18000])assert.equal(paceFraction(now,length,now),null);
 assert.equal(paceFraction(undefined,span,now),null);
 for(const [delta,tier]of [[-26,0],[-25,1],[-11,1],[-10,2],[4,2],[5,3],[14,3],[15,4],[29,4],[30,5]])assert.equal(paceTier(50+delta,.5,95),tier);
 assert.equal(roundedPaceDelta(24.5,.5),-26);assert.equal(roundedPaceDelta(54.5,.5),5);
 assert.equal(paceTier(100,.099,95),null);assert.equal(paceTier(95,.9,95),5);
 for(const [used,tier] of [[79,2],[80,4],[95,5]])assert.equal(gaugeTier(used,null,80,95),tier);
 const window={usedPercent:40,resetsAt:now+4500000,spanSeconds:span};
 assert.equal(quotaPresentation(window,undefined,false,now).marker,.75);
 assert.equal(quotaPresentation(window,undefined,true,now).marker,.25);
 assert.equal(quotaPresentation(window,undefined,true,now).percent,60);
});

test('hpLevel maps gauge tiers to ok/warn/bad and follows gaugeTier thresholds',()=>{
 for(const [gauge,level] of [[0,'ok'],[2,'ok'],[3,'warn'],[4,'warn'],[5,'bad']])assert.equal(hpLevel(gauge),level);
 for(const [used,level] of [[79,'ok'],[80,'warn'],[94,'warn'],[95,'bad']])assert.equal(hpLevel(gaugeTier(used,null,80,95)),level);
});

test('depletion uses official percent and only stable burns; reset equality is safe',()=>{
 const block={totalTokens:3000000,tokensPerMinute:10000,startTime:now-300*60000,endTime:now};
 for(const [tokens,burn,used]of [[0,10000,50],[10000,9999,50],[10000,10000,4.99],[10000,10000,100],[1000000000,10000,5]])assert.equal(forecastDepletion(tokens,burn,used,now),null);
 assert.equal(forecastDepletion(3000000,10000,50,now),now+300*60000);
 assert.deepEqual(forecast(block,50,now+301*60000,now),{at:now+300*60000,beforeReset:true});
 assert.deepEqual(forecast(block,50,now+300*60000,now),{at:now+300*60000,beforeReset:false});
 assert.deepEqual(forecast(undefined,100,now+1000,now),{at:now,beforeReset:true});
 assert.equal(forecast(block,50,undefined,now),null);assert.equal(forecast(undefined,50,now,now),null);
 assert.equal(quotaPresentation({usedPercent:50,resetsAt:now+3600000},block,false,now).forecast,null);
});

test('account ownership follows prompt switches, forks, ties and clock skew',()=>{
 const accounts=[{id:'a',prompts:{s:[now-120000],fork:[now+60000]}},{id:'b',prompts:{s:[now-60000]}}];
 assert.equal(accountOwner(['s','fork'],now-90000,accounts),'a');
 assert.equal(accountOwner(['s'],now,accounts),'b');
 assert.equal(accountOwner(['s'],now-180000,accounts),'a');
 assert.equal(accountOwner(['unknown'],now,accounts),undefined);
 assert.equal(accountOwner(['s'],now,[accounts[0],{id:'tie',prompts:accounts[0].prompts}]),'a');
});

test('real prompt histories pair each account with its own official window and forecast',async t=>{
 const root=await mkdtemp(join(tmpdir(),'ptb-quota-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const sources=[{id:'a',roots:[root],isDefault:true},{id:'b',roots:[root],isDefault:false}];
 // Each source has its own directory, as the production discovery supplies.
 const {mkdir}=await import('node:fs/promises');sources[1].roots=[join(root,'b')];await mkdir(sources[1].roots[0]);
 await writeFile(join(root,'history.jsonl'),JSON.stringify({sessionId:'shared',timestamp:now-18000000})+'\n');
 await writeFile(join(root,'b/history.jsonl'),JSON.stringify({sessionId:'shared',timestamp:now-120000})+'\n');
 const entry=(minutes,total,session='shared')=>({time:now-minutes*60000,tokens:{total},claudeSessions:[session]});
 const entries=[entry(240,9000000),entry(60,600000),entry(1,20000),entry(0,999999,'unattributed'),entry(120,0)];
 const results=[{provider:'claude',accountID:'a',status:'available',windows:[{label:'5시간',usedPercent:50,resetsAt:now+4*3600000,forecastEligible:true}]},{provider:'claude',accountID:'b',status:'available',windows:[{label:'5시간',usedPercent:20,resetsAt:now+2*3600000,forecastEligible:true}]}];
 const out=await withAccountBlocks(results,entries,sources,now);
 assert.equal(out[0].block.totalTokens,600000);assert.equal(out[0].block.endTime,results[0].windows[0].resetsAt);
 assert.equal(out[1].block.totalTokens,20000);assert.equal(out[1].block.tokensPerMinute,20000);
 assert.equal(forecast(out[0].block,50,out[0].windows[0].resetsAt,now).at,now+3600000);
 assert.equal(forecast(out[1].block,20,out[1].windows[0].resetsAt,now).at,now+4*60000);
 for(const window of [{resetsAt:now},{notStarted:true}]){
  const changed=structuredClone(results);Object.assign(changed[0].windows[0],window);if(window.notStarted)delete changed[0].windows[0].resetsAt;
  const fresh=await withAccountBlocks(changed,entries,sources,now);assert.equal(fresh[0].block,undefined);assert.ok(fresh[1].block);
 }
 // Mac deliberately uses the machine-wide Claude block when only one account exists.
 const single=await withAccountBlocks([results[0]],entries,sources.slice(0,1),now);
 assert.deepEqual(single[0].block,activeBlock(entries,now));
 assert.deepEqual(accountBlocks(entries,[{id:'a',prompts:{shared:[now-18000000]}}],{a:{notStarted:true}},now),{});
});

test('all official window kinds map to Mac pace spans; unknown billing spans stay hidden',()=>{
 for(const [kind,seconds]of [['session',18000],['weekly_all',604800],['weekly_scoped',604800],['monthly',undefined]]){
  assert.equal(parseLimits('claude',{limits:[{kind,percent:42}]},now)[0].spanSeconds,seconds);
 }
 for(const minutes of [300,10080,90,0,-60]){
  const window=parseLimits('codex',{rateLimits:{primary:{usedPercent:42,windowDurationMins:minutes}}},now)[0];
  assert.equal(paceFraction(now,window.spanSeconds,now),minutes>0?1:null);
 }
 assert.equal(parseLimits('cursor',{planUsage:{totalPercentUsed:50}},now)[0].spanSeconds,undefined);
});

test('same samples agree with arithmetic expressions read from Mac '+macReferenceRef,{skip:!hasMacReference},async()=>{
 const source=readMacSource('Sources/PokeTokenBar/Core/UsageStore.swift');
 // Evaluate the original arithmetic, translating only Swift date/unit and numeric casts.
 const expression=name=>source.match(new RegExp('let '+name+' = ([^\\r\\n]+)'))[1];
 const paceExpression=expression('fraction').replace('resetsAt.timeIntervalSince(now)','((reset-now)/1000)');
 const macPace=new Function('span','reset','now','return '+paceExpression);
 const tokenExpression=expression('tokensPerPercent').replace('Double(blockTokens)','blockTokens');
 const macMinutes=new Function('blockTokens','utilization', 'tokensPerMinute','const tokensPerPercent='+tokenExpression+';return '+expression('minutesLeft'));
 for(const seconds of [0,1,4500,9000,18000])assert.equal(paceFraction(now+seconds*1000,span,now),macPace(span,now+seconds*1000,now));
 for(const used of [5,6,10,15,20,25,30,40,50,60,70,80,90,95,99.9])for(const tokens of [10000,600000,3000000])for(const burn of [10000,20000,100000]){
  const minutes=macMinutes(tokens,used,burn);assert.equal(forecastDepletion(tokens,burn,used,now),minutes<1440?now+minutes*60000:null);
 }
 assert.match(source,/utilization >= 5, utilization < 100, blockTokens > 0/);
 assert.match(source,/tokensPerMinute >= 10_000/);assert.match(source,/minutesLeft < 60 \* 24/);
 const tier=readMacSource('Sources/PokeTokenBar/Core/PaceTier.swift');
 assert.deepEqual([...tier.matchAll(/case \.\.<\((-?\d+)\)|case \.\.<(\d+)/g)].map(m=>Number(m[1]??m[2])),[-25,-10,5,15,30]);
 assert.match(tier,/minimumPace = 0\.1/);
});

test('all 649 Mac-supported species are registered in dex, hatch data and battle catalog',async()=>{
 const maximum=649;
 if(hasMacReference){const mac=readMacSource('Sources/PokeTokenBar/Core/CompanionModel.swift');assert.equal(Number(mac.match(/animatedSpeciesIDs = 1\.\.\.(\d+)/)[1]),maximum);}
 const ids=Array.from({length:maximum},(_,i)=>i+1);
 assert.deepEqual([...nationalDex.keys()],ids);assert.deepEqual(hatchData.map(row=>row[0]),ids);
 const catalog=JSON.parse(await readFile('src/companion-data/catalog.json','utf8'));
 for(const id of ids){const species=speciesFor(id);assert.ok(species.name&&!species.name.startsWith('포켓몬 #'),String(id));assert.ok(species.type,String(id));assert.ok(catalog.species[String(id)],'battle species '+id);}
});

test('historical ability options are identical to feature/battle and form names cover every referenced localized variant',{skip:!hasMacReference},async()=>{
 const expected=JSON.parse(readMacSource('Sources/PokeTokenBar/Resources/BattleText/ability-options.json'));
 assert.deepEqual(JSON.parse(await readFile('src/companion-data/ability-options.json','utf8')),expected);
 const forms=JSON.parse(await readFile('src/companion-data/form-names.json','utf8'));
 for(const variants of Object.values(forms))for(const translations of Object.values(variants))for(const language of ['ko','en','ja','es','fr','pt','de','ru'])assert.ok(translations[language]);
 assert.equal(Object.values(forms).reduce((sum,row)=>sum+Object.keys(row).length,0),56);
});

test('ChatGPT 계정은 식별값을 해시하고 날짜별 사용량과 5시간 한도만 채택한다', async () => {
  const { accountReading } = await import('../dist/utils/codex-account.js');
  const identity = {account: {type:'chatgpt',planType:'plus',email:'fixture@example.invalid', workspaceName:'workspace'}};
  const weekly = {windowDurationMins:10080,usedPercent:20,resetsAt:now/1000+604800};
  const short = {windowDurationMins:300,usedPercent:30,resetsAt:now/1000+18000};
  const usage = {dailyUsageBuckets:[{startDate:'2026-12-30',tokens:900},{startDate:'2026-12-31',tokens:-4}]};
  const reading = accountReading(identity,usage,{rateLimits:{primary:weekly,secondary:short}},now);
  assert.match(reading.owner,/^[a-f0-9]{64}$/);
  assert.deepEqual(reading.days,{'2026-12-30':900,'2027-01-15':0});
  assert.deepEqual(reading.quota,{duration:300,used:30,reset:now+18000000});
  assert.ok(!JSON.stringify(reading).includes('fixture'));
  assert.equal(accountReading(identity,null,{rateLimits:{primary:weekly}},now),undefined);
  assert.equal(accountReading(null,usage,{rateLimits:{primary:weekly}},now),undefined);
  assert.equal(accountReading(identity,null,{rateLimits:{primary:{...weekly,resetsAt:0}}},now),undefined);
  assert.notEqual(accountReading({account:{...identity.account,workspaceName:'other'}},usage,null,now).owner,reading.owner);
});

test('ChatGPT 계정 조회는 사용 중 1분, 대기 중 5분, 변경·복귀 즉시 갱신한다', async () => {
  const { AccountSchedule } = await import('../dist/utils/codex-account.js');
  const schedule = new AccountSchedule();
  assert.ok(schedule.due(now));
  schedule.started(now);
  assert.equal(schedule.due(now+299999),false);
  assert.equal(schedule.due(now+300000),true);
  schedule.active(now+1000);
  assert.equal(schedule.due(now+59999),false);
  assert.equal(schedule.due(now+60000),true);
  schedule.started(now+60000);
  schedule.changed();
  assert.ok(schedule.due(now+60001));
  schedule.started(now+60001);
  assert.equal(schedule.due(now+200000),false);
});

test('ChatGPT 연결은 한번만 초기화하고 한도 변경을 전달하며 지원하지 않는 사용량 조회를 허용한다', async () => {
  const { CodexConnection } = await import('../dist/utils/codex-account.js');
  const { PassThrough } = await import('node:stream');
  const { EventEmitter, once } = await import('node:events');
  const processMock = Object.assign(new EventEmitter(), {stdin:new PassThrough(),stdout:new PassThrough(),kill(){this.emit('close');}});
  const calls = [];
  const send = row => processMock.stdout.write(JSON.stringify(row)+'\n');
  processMock.stdin.on('data',chunk=>{
    const request = JSON.parse(String(chunk));
    calls.push(request.method);
    if (request.method==='initialized') return;
    if (request.method==='account/read' && calls.filter(method=>method==='account/read').length===1) {
      send({method:'account/updated',params:{}});
    }
    if (request.method==='account/usage/read') return send({id:request.id,error:{code:-32601}});
    const result = request.method==='account/read' ? {account:{type:'chatgpt',planType:'plus',email:'test@example.invalid'}} :
      {rateLimits:{primary:{usedPercent:10,resetsAt:Math.floor(Date.now()/1000)+3600,windowDurationMins:300}}};
    send({id:request.id,result});
  });
  const changed = new EventEmitter();
  const connection = new CodexConnection(async()=>processMock,()=>changed.emit('update'));
  try {
    const [reading, limits] = await Promise.all([connection.read(),connection.limits()]);
    assert.equal(reading.quota.used,10);
    assert.equal(limits.rateLimits.primary.usedPercent,10);
    assert.equal(calls.filter(method=>method==='initialize').length,1);
    const update = once(changed,'update');
    send({method:'account/rateLimits/updated',params:{rateLimits:{primary:{usedPercent:11}}}});
    await update;
  } finally { connection.close(); }
});

test('ChatGPT 정상 일별 집계에서 오늘 행이 없으면 0으로 시작하고 미지원 응답은 구별한다', async () => {
  const { accountReading } = await import('../dist/utils/codex-account.js');
  const profile = {account:{type:'chatgpt',email:'fixture@example.invalid'}};
  const today = Date.parse('2026-12-30T03:00:00Z');
  const yesterday = {startDate:'2026-12-29',tokens:700};
  assert.equal(accountReading(profile,{dailyUsageBuckets:[yesterday]},null,today).days['2026-12-30'],0);
  assert.equal(accountReading(profile,{dailyUsageBuckets:[]},null,today).days['2026-12-30'],0);
  assert.equal(accountReading(profile,{dailyUsageBuckets:null},null,today),undefined);
});

test('ChatGPT가 백그라운드로 이동하면 Codex 작업이 없는 동안 5분 간격을 적용한다', async () => {
  const { AccountSchedule } = await import('../dist/utils/codex-account.js');
  const schedule = new AccountSchedule();
  schedule.started(now);
  schedule.active(now, 'window');
  assert.equal(schedule.due(now+60_000),false);
  schedule.active(now+55_000, 'window');
  assert.equal(schedule.due(now+60_000),true);
  schedule.active(now+60_000);
  schedule.active(now+65_000, 'window');
  schedule.started(now+60_000);
  assert.equal(schedule.due(now+120_000),true);
});

test('Plus와 Business Standard는 300분, Pro 3종은 10080분 한도만 고른다', async () => {
  const { accountReading } = await import('../dist/utils/codex-account.js');
  const short = {windowDurationMins:300,usedPercent:9,resetsAt:now/1000+18000};
  const weekly = {windowDurationMins:10080,usedPercent:32,resetsAt:now/1000+604800};
  const read = (planType,primary,secondary,reported=planType) => accountReading(
    {account:{type:'chatgpt',planType,email:'test@example.invalid'}}, null,
    {rateLimits:{planType:reported,primary,secondary}},now);
  for (const plan of ['prolite','pro','promax']) {
    for (const [primary,secondary] of [[short,weekly],[weekly,short],[weekly,null]]) {
      const reading = read(plan,primary,secondary);
      assert.equal(reading.quota.duration,10080);
      assert.equal(reading.quota.used,32);
      assert.equal(reading.plan,plan);
    }
    assert.equal(read(plan,short,null),undefined);
  }
  for (const plan of ['plus','business','team']) {
    assert.equal(read(plan,weekly,short).quota.duration,300);
    assert.equal(read(plan,weekly,null),undefined);
  }
  assert.equal(read('plus',short,weekly,'pro'),undefined);
  assert.equal(read('free',short,weekly),undefined);
  assert.equal(read('self_serve_business_prolite',weekly,null),undefined);
});
