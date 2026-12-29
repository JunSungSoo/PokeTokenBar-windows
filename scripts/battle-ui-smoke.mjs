import{checkBattleSwitch}from'./battle-switch-ui-check.mjs';
import{checkHeldItemPicker}from'./held-items-ui-checks.mjs';
// Exercises the real sandboxed battle window, preload, IPC and Node engine with an isolated save.
import{app,session,dialog}from'electron';import assert from'node:assert/strict';
import{registerTradeIPC}from'../dist/main/trade/ipc.js';
import{mkdtemp,rm,writeFile,mkdir}from'node:fs/promises';import{join,resolve}from'node:path';import{tmpdir}from'node:os';
import{CompanionStore}from'../dist/main/companion/store.js';import{speciesFor}from'../dist/main/companion/catalog.js';
import{SettingsStore}from'../dist/main/settings.js';import{registerBattleIPC}from'../dist/main/battle/ipc.js';import{practiceTeam}from'../dist/main/battle/team.js';
console.log('Battle UI smoke boot');setTimeout(()=>{console.error('Battle UI smoke deadline');app.exit(1);},180000).unref();
app.commandLine.appendSwitch('force-prefers-no-reduced-motion');
app.on('window-all-closed',()=>{});let controller,dir;const errors=[];
async function run(){dir=await mkdtemp(join(tmpdir(),'ptb-battle-ui-'));app.setPath('userData',dir);await app.whenReady();console.log('Electron ready');if(process.env.POKE_UI_REAL_SPRITES!=='1'){const gif=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAAFAAAALAAAAAABAAEAAAICRAEAIfkEAAUAAAAsAAAAAAEAAQAAAgJMAQA7','base64');await session.defaultSession.protocol.handle('https',()=>new Response(gif,{headers:{'content-type':'image/gif','access-control-allow-origin':'*'}}));}
 const prefs=new SettingsStore(join(dir,'settings-v1.json'));await prefs.load();await prefs.change({language:'ko',animationQuality:'smooth',animated:false,tradeNickname:'Trainer',profileIcon:25});
 const store=new CompanionStore(join(dir,'companion-v1.json'),()=>false),now=Date.now();
 await store.replaceImport({raised:1000000000,progress:0,active:null,graduated:[...practiceTeam(),{id:'reward-sylveon',speciesID:700,ability:'cutecharm',moves:['moonblast']}].map(m=>({id:m.id,family:-1,stage:0,route:[speciesFor(m.speciesID)],rarity:'common',hatchedAt:now-100000,graduatedAt:now,nature:'성실',shiny:false,repeat:false,level:100,macProfile:{instanceID:m.id,seed:'123456789',ivs:{hp:31,attack:31,defense:31,specialAttack:31,specialDefense:31,speed:31},level:100,growthTokens:100000000,gender:'male',abilitySlot:1,abilityName:m.ability,abilityIsHidden:false,moves:m.moves.map(name=>({name,learnedAtLevel:1}))}}))},now);
 await store.change({kind:'battle-default-item',id:practiceTeam().find(p=>p.speciesID===6).id,item:'mysticwater'});
 await writeFile(join(dir,'battle-presentation-v1.json'),JSON.stringify({music:0,effects:0,enabled:false,typeHints:false}));
 const rewardTest = process.argv.includes('--test-battle-rewards');
 let tradeActive=false;
 controller=registerBattleIPC(store,()=>undefined,prefs,w=>{},undefined,{seed:()=>[1,2,3,4],tradeActive:()=>tradeActive,rewardTest});console.log('Opening hidden battle');await controller.windows.open('challenge');console.log('Battle loaded');const w=controller.windows.main;
 registerTradeIPC(store,()=>w,()=>{},prefs,{canEnter:()=>!controller.isBusy()});
 w.webContents.on('console-message',details=>{if(details.level==='error')errors.push(details.message);});w.webContents.on('render-process-gone',(_,d)=>errors.push(d.reason));
 const js=code=>w.webContents.executeJavaScript(code);async function until(code){for(let i=0;i<1000;i++){if(await js(code))return;await new Promise(r=>setTimeout(r,40));}throw Error('Timed out: '+code+' / '+await js("document.body.innerText"));}
 const click=selector=>js(`document.querySelector(${JSON.stringify(selector)}).click()`);
 tradeActive=true;await assert.rejects(()=>js("window.battle.open('challenge')"),/교환/);tradeActive=false;
 await assert.rejects(()=>js("window.trade.host('test')"),/배틀/);
 async function snap(name,target=w){if(!process.env.POKE_UI_SCREENSHOTS)return;await mkdir(process.env.POKE_UI_SCREENSHOTS,{recursive:true});await new Promise(r=>setTimeout(r,200));await writeFile(join(process.env.POKE_UI_SCREENSHOTS,name+'.png'),(await target.webContents.capturePage()).toPNG());}
 async function checkSwitchMoves(mode) {
  const frame = (await controller.store.resume(mode, true)).frame;
  const rows = await js(`[...document.querySelectorAll('.battle-party-sheet:not([hidden]) .battle-party-cell')].map(cell =>
   [...cell.querySelectorAll('.battle-party-move')].map(move => [move.firstElementChild.textContent, move.lastElementChild.textContent]))`);
  assert.equal(rows.length, frame.own.length);
  assert.ok(rows.every(row => row.length === 4), '선택 전부터 교체 후보의 기술이 보인다');
  const expected = await js(`(async () => {
   const { frame } = await window.battle.resume('${mode}');
   return frame.own.map(member => member.moveSlots.map(move =>
    [window.battleUI.move(move.id).name, 'PP ' + move.pp + '/' + move.maxPP]));
  })()`);
  assert.deepEqual(rows, expected);
  assert.equal(await js(`[...document.querySelectorAll('.battle-party-sheet:not([hidden]) .battle-party-move')].every(move =>
   move.getClientRects().length && move.scrollWidth <= move.clientWidth + 1)`), true);
 }
 async function checkSwitchBorder(selector, left, right) {
  const { background, colors } = await js(`(() => {
   const cell = document.querySelector(${JSON.stringify(selector)});
   const probe = document.createElement('span');
   cell.append(probe);
   const colors = ${JSON.stringify([left, right])}.map(kind => {
    probe.style.color = kind === 'neutral' ? 'var(--panel-line)' : 'var(--matchup-' + kind + ')';
    return getComputedStyle(probe).color;
   });
   probe.remove();
   return { background: getComputedStyle(cell).backgroundImage, colors };
  })()`);
  assert.ok(background.endsWith(`linear-gradient(90deg, ${colors[0]} 50%, ${colors[1]} 50%)`), background);
 }
 if (rewardTest) {
  for (const [mode, total, size] of [['singles', 27, 6], ['doubles', 14, 4]]) {
   await until("document.querySelectorAll('.battle-candidate').length === 6");
   if (mode === 'doubles') {
    await click('#challenge-mode-doubles');
    await until("document.querySelector('#challenge-mode-doubles')?.disabled && document.querySelectorAll('.battle-candidate').length === 6");
   }
   for (let i = 0; i < 6; i++) await js(`document.querySelectorAll('.battle-candidate')[${i}].click()`);
   await click('#challenge-start');
   let firstCheckpoint;
   for (let encounter = 1; encounter <= total; encounter++) {
    await until("Boolean(document.querySelector('#challenge-begin'))");
    for (let i = 0; i < size; i++) await js(`document.querySelectorAll('.battle-preparation-grid .battle-team-tile')[${i}].querySelector('button').click()`);
    await click('#challenge-begin');
    await until("Boolean(document.querySelector('#battle-move-0-1:not(:disabled)'))");
    assert.equal(await js("document.querySelector('#battle-test-victory:not(:disabled)')?.textContent"), '승리');
    if (encounter === 1) {
     firstCheckpoint = (await controller.store.resume(mode, true)).checkpoint;
     assert.equal(await js(`(() => {
      const button = document.querySelector('#battle-test-victory');
      const bounds = button.getBoundingClientRect();
      return document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2) === button;
     })()`), true);
    }
    if (encounter === 2) {
     await assert.rejects(() => js(`window.battle.cpu('test-victory', { checkpoint: ${JSON.stringify(firstCheckpoint)} })`), /테스트 승리/);
    }
    await click('#battle-test-victory');
    if (encounter < total) {
     await until("Boolean(document.querySelector('#challenge-apply-reward'))");
     await click('#challenge-reward-points');
     await click('#challenge-apply-reward');
     await until("Boolean(document.querySelector('#challenge-next'))");
     await click('#challenge-next');
    }
   }
   await until("Boolean(document.querySelector('.battle-prelude select'))");
   const result = await controller.store.resume(mode, true);
   assert.equal(result.phase, 'cleared');
   assert.equal(result.progress.victories.length, total);
   assert.equal((await store.read()).captures.filter(member => member.championAchievedAt).length, 6);
   await js(`(() => { const prize = document.querySelector('.battle-prelude select'); prize.value='1'; prize.dispatchEvent(new Event('change')); document.querySelector('.battle-prelude button.primary').click(); })()`);
   await until("document.querySelector('.battle-prelude button.primary')?.textContent === '새 도전'");
   assert.equal((await controller.store.resume(mode, true)).progress.champion.claimed, true);
   if (mode === 'singles') await click('.battle-prelude button.primary');
   console.log('PASS:', mode, total, '승리 및 챔피언 보상 수령');
  }
  assert.equal((await store.read()).economy.inventory.shinyMedicine, 6);
  assert.deepEqual(errors, []);
  return;
 }
 await checkHeldItemPicker(w,prefs,[660]);
 assert.equal(await js("(async()=>{const rows=await window.battle.choices(),p=rows.find(p=>p.speciesID===6);if(p.battleDefaultItem!=='mysticwater')return false;localStorage.setItem('battlePokemonHeldItems.v1',JSON.stringify({[p.id]:'charcoal'}));return window.battleUI.assignments([p.id],rows,{})[p.id]==='mysticwater';})()"),true);
 console.log('Checking setup');await until("document.querySelectorAll('.battle-candidate').length===6");
 const prizes = await js("window.battle.choices('champion')");
 assert.ok(prizes.some(prize => prize.speciesID === 1));
 assert.ok(!prizes.some(prize => prize.speciesID === 2 || prize.speciesID === 700));
 await click('#challenge-mode-doubles');
 await until("document.querySelector('#challenge-mode-doubles')?.disabled && document.querySelectorAll('.battle-candidate').length===6");
 await w.reload();
 await until("document.querySelector('#challenge-mode-doubles')?.disabled && document.querySelectorAll('.battle-candidate').length===6");
 await js("const search=document.querySelector('.battle-roster-filters input');search.value='#130';search.dispatchEvent(new Event('input'))");
 assert.equal(await js("document.querySelectorAll('.battle-candidate').length"),1);
 await js("search.value='';search.dispatchEvent(new Event('input'))");
 for (let i=0;i<6;i++) await js(`document.querySelectorAll('.battle-candidate')[${i}].click()`);
 await click('#challenge-start');
 await until("document.querySelector('#challenge-begin')");
 for (let i=0;i<4;i++) await js(`document.querySelectorAll('.battle-preparation-grid .battle-team-tile')[${i}].querySelector('button').click()`);
 await click('#challenge-begin');
 await until("document.querySelector('#battle-move-0-2') && !document.querySelector('#battle-move-0-2').disabled");
 assert.deepEqual(await js('window.battle.audio()'), { music: 0, effects: 0, enabled: false });
 await click('.battle-header-tools button:last-child');
 assert.deepEqual(await js("[...document.querySelectorAll('.battle-audio-popup input')].map(input => input.type)"), ['range', 'range']);
 await js("document.querySelector('.battle-audio-popup').hidePopover()");
 const visibleHints = () => js("[...document.querySelectorAll('.battle-selected-detail .matchup strong')].filter(hint => hint.getClientRects().length && hint.textContent.includes('×')).length");
 assert.equal(await visibleHints(), 2);
 assert.equal(await js("document.querySelector('#battle-test-victory')"), null);
 await assert.rejects(() => js("window.battle.cpu('test-victory', { mode: 'doubles', checkpoint: 'test' })"), /테스트 승리/);
 await click('#battle-move-0-2');
 await until("document.querySelectorAll('.battle-targets button').length>=2");
 assert.equal(await visibleHints(), 2);
 await click('.battle-targets button:last-child');
 assert.equal(await js("document.querySelector('.battle-targets button:last-child').getAttribute('aria-pressed')"),'true');
 await click('.battle-command .battle-choice-tabs:first-child button:nth-child(2)');
 await click('#battle-move-1-1');
 await click('#battle-confirm');
 await until("document.querySelector('.battle-party-sheet:not([hidden]) .battle-party-cell:not(:disabled)')");
 await checkSwitchMoves('doubles');
 await click('.battle-party-sheet:not([hidden]) .battle-party-cell:not(:disabled)');
 assert.equal(await js("document.querySelector('.battle-party-sheet:not([hidden]) .battle-small-note')?.textContent.includes('×')"), true);
 await click('#battle-confirm');
 await until("document.querySelector('.battle-turn')?.textContent==='2'");
 assert.equal((await controller.store.resume('doubles',true)).frame.own.length,4);
 assert.equal(await controller.store.resume('singles',true),null);
 const originalResume = controller.store.resume.bind(controller.store);
 const simultaneous = structuredClone(await originalResume('doubles', true));
 for (const member of simultaneous.frame.own) {
  member.fainted = member.active;
  member.hp = member.active ? 0 : member.maxHP;
  member.status = member.active ? 'fnt' : '';
 }
 simultaneous.frame.slots = [0, 1].map(slot => ({ slot, mustSwitch: true, canPass: false, moves: [] }));
 const bench = simultaneous.frame.own.filter(member => !member.active);
 for (const [index, attack] of ['surf', 'thunderbolt'].entries()) {
  simultaneous.frame.foe[index].visibleTypes = [index === 0 ? 'Fire' : 'Water'];
  bench[index].moveIDs = [attack, 'protect'];
  bench[index].moveSlots = bench[index].moveIDs.map(id => ({ id, pp: 5, maxPP: 10 }));
 }
 controller.store.resume = async mode => mode === 'doubles' ? simultaneous : originalResume(mode, true);
 try {
  await w.reload();
  await until("document.querySelector('.battle-prelude button')?.textContent==='이어하기'");
  await click('.battle-prelude button');
  for (const position of [0,1]) {
   const selector = '#battle-switch-' + position + ' .battle-party-cell:not(:disabled)';
   await until('Boolean(document.querySelector(' + JSON.stringify(selector) + '))');
   if (position === 0) {
    await checkSwitchBorder(selector, 'advantage', 'disadvantage');
    await snap('switch-matchups-double');
   } else {
    await checkSwitchBorder(selector, 'neutral', 'advantage');
   }
   const hit = await js(`(() => {
    const cell = document.querySelector(${JSON.stringify(selector)});
    cell.scrollIntoView({block:'nearest'});
    const bounds = cell.getBoundingClientRect();
    const target = document.elementFromPoint(bounds.x + bounds.width/2, bounds.y + bounds.height/2);
    if (!cell.contains(target)) return false;
    target.click();
    return true;
   })()`);
   assert.equal(hit, true);
  }
  assert.equal(await js("document.querySelector('#battle-confirm').disabled"), false);
  await snap('switch-matchups-selected');
  await checkSwitchBorder('.battle-party-sheet:not([hidden]) .battle-party-cell[aria-pressed=true]', 'neutral', 'advantage');
  simultaneous.frame.foe[0].fainted = true;
  simultaneous.frame.foe[0].hp = 0;
  await w.reload();
  await until("document.querySelector('.battle-prelude button')?.textContent==='이어하기'");
  await click('.battle-prelude button');
  await until("document.querySelector('#battle-switch-0 .battle-party-cell:enabled')");
  await checkSwitchBorder('#battle-switch-0 .battle-party-cell:enabled', 'neutral', 'disadvantage');
 } finally { controller.store.resume = originalResume; }
 await js("window.battle.surrender('doubles')");
 await w.reload();
 await until("document.querySelector('#challenge-mode-doubles')?.disabled");
 await click('#challenge-mode-singles');
 await until("document.querySelector('#challenge-mode-singles')?.disabled && document.querySelectorAll('.battle-candidate').length===6");
 console.log('PASS: double challenge, targeting, independent checkpoints and mode selection.');
 for(let i=0;i<6;i++)await js(`document.querySelectorAll('.battle-candidate')[${i}].click()`);await click('.battle-team-grid .battle-team-tile button');await until("document.querySelector('[data-item=leftovers]')");await click('[data-item=leftovers]');assert.equal(await js("Boolean(document.querySelector('.battle-item-popup[open]'))"),true);await click('.battle-item-popup .battle-confirm-actions button:last-child');await snap('cpu-team-setup');await click('#challenge-start');await until("document.querySelector('#challenge-begin')");
 const pickOrder=index=>js(`document.querySelectorAll('.battle-preparation-grid > div:first-child .battle-team-tile')[${index}].querySelector('button').click()`);
 const matchups=()=>js("[...document.querySelectorAll('.battle-preparation-grid > div:last-child .battle-team-tile')].map(tile=>tile.dataset.lineupMatchup??null)");
 assert.deepEqual(await matchups(),Array(6).fill(null));
 await pickOrder(0);
 assert.deepEqual(await matchups(),Array(6).fill('advantage'));
 await pickOrder(1);
 assert.deepEqual(await matchups(),Array(6).fill(null));
 assert.deepEqual(await js("[...document.querySelectorAll('[data-lineup-order]')].map(tile=>[tile.dataset.lineupOrder,parseFloat(getComputedStyle(tile).outlineWidth)>2])"),[['1',true],['2',true]]);
 await pickOrder(1);
 assert.deepEqual(await matchups(),Array(6).fill('advantage'));
 for(let i=1;i<6;i++)await pickOrder(i);
 await until("document.querySelector('.battle-trainer-art canvas')?.width===48");assert.equal(await js("[...document.querySelector('.battle-trainer-art canvas').getContext('2d').getImageData(0,0,48,52).data].some((value,index)=>index%4===3&&value>0)"),true);assert.equal(await js("(()=>{const badges=document.querySelectorAll('.battle-lead-badge');if(badges.length!==1)return false;const badge=badges[0].getBoundingClientRect(),art=badges[0].parentElement.getBoundingClientRect();return badge.left>=art.left&&badge.top>=art.top&&badge.right<=art.right&&badge.bottom<=art.bottom&&Math.abs(badge.left-art.left)<1&&Math.abs(badge.top-art.top)<1;})()"),true);
 await snap('cpu-preparation');
 if(process.env.POKE_BATTLE_OPENING==='1'){
  await prefs.change({animated:true});
  await js(`(()=>{
   window.foeEntry={balls:[],sounds:[]};
   const proto=window.battleEffects.OriginalLayers.prototype,both=proto.both;
   proto.both=async function(method,...args){
    const audit=window.foeEntry;
    if(audit.active&&method==='ptbFinish'){
     const state=await both.call(this,'ptbInspect');
     audit.sounds=state[1].soundEvents.map(({key})=>key);
     audit.active=false;
    }
    const result=await both.call(this,method,...args);
    if(method==='ptbPrepare')audit.active=args[0].transition&&args[0].source==='foe-0';
    if(audit.active&&method==='ptbAdvance'){
     const entry=result[1].entry;
     if(entry.ball.visible)audit.balls.push({x:entry.ball.x,y:entry.ball.y,actorVisible:entry.incomingVisible});
    }
    return result;
   };
  })()`);
 }
 await click('#challenge-begin');await until("document.querySelector('#battle-move-0-1') && !document.querySelector('#battle-move-0-1').disabled");
 assert.equal(await visibleHints(), 1);
 await click('#battle-party-open');
 await checkSwitchMoves('singles');
 await checkSwitchBorder('.battle-party-sheet:not([hidden]) .battle-party-cell:first-child', 'advantage', 'advantage');
 await snap('switch-moves');
 const originalBounds = w.getContentBounds(), originalMinimum = w.getMinimumSize();
 try {
  w.setMinimumSize(440, 440);
  w.setContentSize(480, 520);
  await until("innerWidth <= 560 && innerHeight <= 540");
  await checkSwitchMoves('singles');
  assert.equal(await js(`(() => {
   const cells = document.querySelectorAll('.battle-party-cell:enabled');
   cells[0].focus();
   cells[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
   return document.activeElement === cells[1];
  })()`), true, '한 열에서는 다음 교체 후보로 이동한다');
  await snap('switch-moves-small');
 } finally {
  w.setMinimumSize(...originalMinimum);
  w.setContentSize(originalBounds.width, originalBounds.height);
 }
 await until(`innerWidth === ${originalBounds.width} && innerHeight === ${originalBounds.height}`);
 await click('#battle-party-open');
 if(process.env.POKE_BATTLE_OPENING==='1'){
  assert.equal(await js("Boolean(document.querySelector('.battle-trainer-intro'))"),false);
  const entry=await js('window.foeEntry');
  assert.ok(entry.balls.length>2);
  assert.ok(entry.balls[0].x-entry.balls.at(-1).x>20,'opponent ball travels from right to left');
  assert.ok(entry.balls.every(ball=>!ball.actorVisible),'opponent appears after the ball opens');
  assert.deepEqual(entry.sounds.filter(key=>key==='entry-throw'||key==='entry-release'),['entry-throw','entry-release']);
  await prefs.change({animated:false});
  console.log('PASS: opponent opens with an in-flight Poké Ball, throw and release sounds, then reveals the Pokémon.');
 }
 await until("document.querySelector('.battle-vs-side.own img')?.naturalWidth > 0");assert.equal(await js("document.querySelector('.battle-vs-side.own strong').textContent"),'Trainer');assert.equal(await js("document.querySelector('.battle-vs-side.own img').getAttribute('src')"),'assets/profile/25.png');
 assert.equal(await js("document.querySelector('.battlefield').getBoundingClientRect().height"),351);assert.ok(Math.abs(w.getContentBounds().width-660)<=1,"DIP width rounds within one pixel at display scale");assert.equal((await controller.store.resume('singles',true)).frame.own[0].item,'leftovers');
 assert.ok(await js("[...document.querySelectorAll('.battle-hp-track')].every(track=>{const style=getComputedStyle(track),width=parseFloat(style.borderTopWidth);return width>0&&width<=1&&style.borderTopStyle==='solid';})"));
 await prefs.change({animated:true});
 await until("document.documentElement.dataset.animation === 'on'");
 await click('#battle-move-0-1');assert.equal(await js("document.querySelector('#battle-confirm').disabled"),false);
 const healthDuringTurn=await js(`new Promise(resolve=>{
  const before=new Map([...document.querySelectorAll('.battle-health')].map(card=>[card.dataset.member,Number(card.querySelector('.battle-hp').style.getPropertyValue('--hp-ratio'))]));
  const deadline=performance.now()+35000;
  let recordShown=false;
  const decreasing=new Set();
  document.querySelector('#battle-confirm').click();
  function sample(){
   recordShown ||= Boolean(document.querySelector('.battle-turn-record'));
   for(const card of document.querySelectorAll('.battle-health')){
    const fill=card.querySelector('.battle-hp'),target=Number(fill.getAttribute('aria-valuenow'))/Number(fill.getAttribute('aria-valuemax'));
    const actual=fill.getBoundingClientRect().width/fill.offsetWidth;
    if(target+.01<actual&&actual<before.get(card.dataset.member)-.01)decreasing.add(card.classList.contains('own')?'own':'foe');
   }
   if(document.querySelector('.battle-turn')?.textContent==='2'&&!document.querySelector('.battle-message.playing')||performance.now()>deadline){
    resolve({decreasing:[...decreasing].sort(),recordShown,settled:!document.querySelector('.battle-message.playing')});
   }else setTimeout(sample,16);
  }
  sample();
 })`);
 assert.deepEqual(healthDuringTurn,{decreasing:['foe','own'],recordShown:false,settled:true},'HP must visibly shrink on both sides during playback without a separate turn record');
 await prefs.change({animated:false});
 console.log('PASS: the battle HP meter decreases across rendered frames; the separate turn record is absent.');
 await until("[...document.querySelectorAll('.battle-stage canvas')].every(c=>c.width>1)");console.log('Visible battle sprites',JSON.stringify(await js("(async()=>{const v=await window.battle.resume('singles');return{own:v.frame.own.filter(p=>p.active).map(p=>({id:p.id,speciesID:p.speciesID})),foe:v.frame.foe.map(p=>({id:p.id,speciesID:p.speciesID})),stages:[...document.querySelectorAll('.battle-stage')].map(s=>({position:s.dataset.position,sprite:s.dataset.sprite}))};})()")));assert.equal(await js("[...document.querySelectorAll('.battle-effect-frame')].every(f=>getComputedStyle(f).opacity==='0')"),true);await snap('singles-battle');await click('#battle-move-0-1');await snap('singles-move-details');const state=await controller.store.resume('singles',true);assert.equal(state.frame.turn,2);
 await js("document.querySelector('#battle-move-0-1').dispatchEvent(new PointerEvent('pointerenter'))");await until("document.querySelector('#pokemon-move-tooltip')?.matches(':popover-open')");assert.equal(await js("document.querySelector('#pokemon-move-tooltip').innerText.includes('PP')"),true);const bounded=await js("(()=>{const r=document.querySelector('#pokemon-move-tooltip').getBoundingClientRect();return r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;})()");assert.equal(bounded,true);await snap('singles-move-tooltip');await js('window.moveUI.close()');
 for(const language of ['ko','en','ja','es','fr','pt','de','ru']){await prefs.change({language});await until('document.documentElement.lang==='+JSON.stringify(language));assert.equal(await js("[...document.querySelectorAll('button,.battle-health,.battle-selected-detail')].filter(e=>e.getClientRects().length).every(e=>{const r=e.getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1})"),true,language);}await prefs.change({language:'ko'});console.log('PASS: battle move hover details, contained tooltip and eight-language horizontal bounds.');
 await controller.windows.auxiliary('field');await controller.windows.auxiliary('stats');assert.equal(controller.windows.all().length,3);
 await w.reload();await until("document.querySelector('.battle-prelude button')?.textContent==='이어하기'");await click('.battle-prelude button');await until("document.querySelector('.battle-turn')?.textContent==='2'");
 const overflow=await js("[...document.querySelectorAll('button,.battle-health,.battle-stage')].filter(e=>e.getClientRects().length).filter(e=>{const r=e.getBoundingClientRect();return r.left < -1 || r.right > innerWidth+1}).map(e=>e.className)");assert.deepEqual(overflow,[]);
 await until("document.querySelectorAll('iframe').length===2");const player=await js("Promise.all([...document.querySelectorAll('iframe')].map(async f=>{const a=await fetch(f.src);return a.ok}))");assert.deepEqual(player,[true,true]);
 if(process.env.POKE_BATTLE_EFFECTS==='1'){
  await js(`(()=>{window.fxAudit={errors:[],hold:false};window.fxAudit.run=(async()=>{const view=await window.battle.resume('singles'),fx=new window.battleEffects.OriginalLayers(document.querySelector('.battlefield'),await window.battle.assets(),e=>window.fxAudit.errors.push(e));window.fxAudit.fx=fx;const both=fx.both.bind(fx);let ticks=0;fx.both=async(method,...args)=>{const value=await both(method,...args);if(method==='ptbAdvance'&&++ticks===12){window.fxAudit.mid=await both('ptbInspect');window.fxAudit.hold=true;await new Promise(resolve=>window.fxAudit.resume=resolve);}return value;};try{await fx.play({id:999,phase:'move',move:'surf',source:{own:true,slot:0},targets:[{position:{own:false,slot:0},hit:true}]},view.frame,view.frame,0);return{errors:window.fxAudit.errors,result:await both('ptbInspect')};}finally{fx.destroy();}})();return true;})()`);
  await until('window.fxAudit?.hold');const mid=await js('window.fxAudit.mid');assert.ok(mid.some(r=>r.tracks>0));assert.ok(mid.every(r=>r.actors.length===2&&r.actors.every(a=>a.width>1&&a.height>1&&Number.isFinite(a.x)&&Number.isFinite(a.y))));console.log('Effect middle actors',JSON.stringify(mid.map(r=>({layer:r.layer,actors:r.actors,graphics:r.graphics,clock:r.clock}))));await snap('surf-mid-effect');console.log('PASS: live Surf middle frame has two positioned actors and active animation tracks.');await js('window.fxAudit.resume()');const result=await js('window.fxAudit.run');
  assert.deepEqual(result.errors,[]);assert.equal(result.result.length,2);console.log(JSON.stringify(result.result.map(({done,effectsVolume,layer,tracks,audioState})=>({done,effectsVolume,layer,tracks,audioState}))));assert.ok(result.result.every(r=>r.done&&r.tracks===0));console.log('PASS: original Phaser animation layers prepare, advance, finish and inspect.');
 }
 let v=await controller.store.resume('singles',true),turns=0;while(v.phase==='battling'&&turns++<100){const bench=v.frame.own.flatMap((p,i)=>!p.active&&!p.fainted?[i+1]:[]),actions=v.frame.slots.map(slot=>{if(slot.canPass)return{kind:'pass'};if(slot.mustSwitch)return{kind:'switch',index:bench.shift()};const move=slot.moves.filter(m=>!m.disabled&&m.pp>0).sort((a,b)=>b.power*Math.max(0,...b.matchups.map(t=>t.multiplier??0))-a.power*Math.max(0,...a.matchups.map(t=>t.multiplier??0)))[0];return{kind:'move',index:move.index,target:move.targetRequired?move.targets.find(t=>t.location>0).location:0};});v=await controller.store.choose('singles',v.checkpoint,actions);}assert.equal(v.phase,'reward');
 const musicFolder = join(dir, 'BattleMusic');
 await mkdir(musicFolder);
 for (const file of ['trainer-victory.ogg','wild-battle.ogg']) await writeFile(join(musicFolder,file), 'silent test fixture');
 await js("window.battle.audio({enabled:true,music:0})");
 await w.reload();await until("document.querySelector('.battle-prelude button')?.textContent==='이어하기'");
 await js(`(()=>{
  window.musicAudit={requests:[],starts:0,stops:0};
  AudioContext.prototype.decodeAudioData=async function(bytes){
   if (new TextDecoder().decode(bytes)!=='silent test fixture') throw Error('Unexpected music fixture');
   return this.createBuffer(1,44100,44100);
  };
  const fetchAsset=window.fetch;
  window.fetch=(url,options)=>{
   if(typeof url==='string'&&url.includes('/music/'))window.musicAudit.requests.push(url.split('/').at(-1));
   return fetchAsset(url,options);
  };
  const start=AudioBufferSourceNode.prototype.start,stop=AudioBufferSourceNode.prototype.stop;
  AudioBufferSourceNode.prototype.start=function(...args){window.musicAudit.starts++;return start.apply(this,args);};
  AudioBufferSourceNode.prototype.stop=function(...args){window.musicAudit.stops++;return stop.apply(this,args);};
 })()`);
 await click('.battle-prelude button');await until("document.querySelector('#challenge-shop-fullRecovery') && window.musicAudit.starts===1");
 const rewardRows=await js(`[...document.querySelectorAll('.battle-reward-options button')].map(button=>{
   const {x,top,bottom,width}=button.getBoundingClientRect();
   return {x,top,bottom,width};
 })`);
 assert.equal(rewardRows.length,5);
 assert.ok(rewardRows.every((row,index)=>row.x===rewardRows[0].x&&row.width===rewardRows[0].width&&
   (!index||row.top>=rewardRows[index-1].bottom)),'each reward choice should occupy a separate row');
 const rewardHeadingGap=await js(`(()=>{
   const options=document.querySelector('.battle-reward-options');
   return {
     margin:getComputedStyle(options).marginBlockStart,
     gap:options.firstElementChild.getBoundingClientRect().top-options.previousElementSibling.getBoundingClientRect().bottom
   };
 })()`);
 assert.equal(rewardHeadingGap.margin,'10px');
 assert.ok(rewardHeadingGap.gap>=9,'the reward heading should have space above the first option: '+rewardHeadingGap.gap);
 await snap('cpu-reward-shop');
 if(process.env.POKE_UI_SCREENSHOTS){
   await js("document.querySelector('.battle-reward-options').scrollIntoView({block:'center'})");
   await snap('challenge-reward-options');
 }
 await click('#challenge-shop-fullRecovery');await until("document.querySelector('#challenge-shop-buy')");
 await click('#challenge-shop-buy');await until("!document.querySelector('dialog')");
 await click('#challenge-reward-points');await click('#challenge-apply-reward');await until("document.querySelector('#challenge-next')");
 assert.equal((await controller.store.resume('singles',true)).progress.points,50);
 assert.deepEqual(await js('window.musicAudit'),{requests:['trainer-victory.ogg'],starts:1,stops:0});
 await click('#challenge-next');await until("document.querySelector('#challenge-begin')");
 assert.equal((await controller.store.resume('singles',true)).encounter,2);
 assert.deepEqual(await js('window.musicAudit'),{requests:['trainer-victory.ogg'],starts:1,stops:1});
 console.log('PASS: reward, purchase, and intermission share one victory track; next battle preparation is silent.');
 assert.equal(await js("document.querySelector('#battle-problem').hidden"),true);assert.deepEqual(errors,[]);console.log('PASS: real battle IPC, six-member setup, ordering, engine turn, geometry, auxiliary windows, reload and bounded UI.');
 for(let i=0;i<6;i++)await js(`document.querySelectorAll('.battle-preparation-grid .battle-team-tile')[${i}].querySelector('button').click()`);
 w.webContents.debugger.attach('1.3');
 await w.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 await prefs.change({animated:true});
 await until("window.appPreferences.animated && matchMedia('(prefers-reduced-motion: reduce)').matches");
 await click('#challenge-begin');
 await until("document.querySelector('#battle-move-0-1') && window.musicAudit.starts===2");
 assert.equal(await js("Boolean(document.querySelector('.battle-trainer-intro,.intro-own-hidden,.intro-foe-hidden,.effect-playing'))"),false);
 assert.deepEqual(await js('window.musicAudit.requests'),['trainer-victory.ogg','wild-battle.ogg']);
 const soundOnly = await js(`(async () => {
  const view = await window.battle.resume('singles');
  const field = document.querySelector('.battlefield');
  const layers = new window.battleEffects.OriginalLayers(field, await window.battle.assets(), message => { throw Error(message); });
  const send = layers.both.bind(layers);
  let inspection, displayed = false;
  layers.both = async (method, ...args) => {
   if (method === 'ptbFinish') inspection = (await send('ptbInspect'))[1];
   displayed ||= field.classList.contains('effect-playing');
   return send(method, ...args);
  };
  try {
   await layers.play({phase:'move',move:'surf',source:{own:true,slot:0},targets:[{position:{own:false,slot:0},hit:true}]},
    view.frame, view.frame, 0, undefined, true);
   return {displayed, speed:inspection.effectsRate, events:inspection.soundEvents.length};
  } finally { layers.destroy(); }
 })()`);
 assert.equal(soundOnly.displayed, false);
 assert.equal(soundOnly.speed, 1.5);
 assert.ok(soundOnly.events > 0);
 w.webContents.debugger.detach();
 await prefs.change({animated:false});
 console.log('PASS: battle music begins at battle start; reduced motion leaves both battlers visible without entry effects.');
 const originalDialog=dialog.showMessageBox;let prompts=0,response=0;dialog.showMessageBox=async()=>{prompts++;return{response,checkboxChecked:false};};
 try{w.close();for(let i=0;i<50&&!prompts;i++)await new Promise(r=>setTimeout(r,20));await new Promise(r=>setTimeout(r,50));assert.equal(w.isDestroyed(),false);assert.equal((await controller.store.resume('singles',true)).phase,'battling');response=1;w.close();for(let i=0;i<100&&!w.isDestroyed();i++)await new Promise(r=>setTimeout(r,20));assert.equal(w.isDestroyed(),true);assert.equal((await controller.store.resume('singles',true)).phase,'lost');assert.equal(prompts,2);}finally{dialog.showMessageBox=originalDialog;}
 console.log('PASS: reciprocal trade/battle IPC gates, CPU close cancellation and confirmed surrender persistence.');
   await controller.store.start('singles',practiceTeam(),true,true);const checkpoint=await controller.store.prepare('singles',practiceTeam().map(p=>p.id),{},true);assert.equal(checkpoint.phase,'battling');await controller.windows.open('challenge');const handoffWindow=controller.windows.main;if(process.env.POKE_BATTLE_SWITCH_QA==='1'){for(let i=0;i<200&&!await handoffWindow.webContents.executeJavaScript("Boolean(document.querySelector('.battle-prelude button'))");i++)await new Promise(r=>setTimeout(r,20));await handoffWindow.webContents.executeJavaScript("document.querySelector('.battle-prelude button').click()");await checkBattleSwitch(handoffWindow,prefs,name=>snap(name,handoffWindow));}const preservedCheckpoint=(await controller.store.resume('singles',true)).checkpoint,oldMessageBox=dialog.showMessageBox;dialog.showMessageBox=async()=>{throw Error('handoff must preserve the CPU checkpoint without a surrender prompt');};try{await new Promise(r=>setTimeout(r,50));await controller.prepareHandoff();handoffWindow.close();for(let i=0;i<100&&!handoffWindow.isDestroyed();i++)await new Promise(r=>setTimeout(r,20));assert.equal(handoffWindow.isDestroyed(),true);const restored=await controller.store.resume('singles',true);assert.equal(restored.phase,'battling');assert.equal(restored.checkpoint,preservedCheckpoint);}finally{dialog.showMessageBox=oldMessageBox;}console.log('PASS: version handoff closes the CPU window while preserving its resumable checkpoint.');
}
void run().catch(e=>{console.error(e);if(errors.length)console.error('Renderer errors:',errors);process.exitCode=1;}).finally(async()=>{controller?.lan.shutdown(false);controller?.assets.close();for(const w of controller?.windows.all()??[])w.destroy();await controller?.finishWrites();if(dir)try{await rm(dir,{recursive:true,force:true,maxRetries:0});}catch{/* Chromium profile locks expire when Electron exits. */}app.exit(process.exitCode??0);});
