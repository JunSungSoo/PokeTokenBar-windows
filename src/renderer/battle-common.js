(() => {
 const key=value=>String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g,'');
 const aliases={"도구 없음":"없음","싱글":"싱글 · 3마리","더블":"더블 · 4마리","등록 팀":"등록 포켓몬","서로 다른 종의 졸업 포켓몬 6마리를 선택하세요.":"먼저 포켓몬 6마리를 등록한 뒤, 실제 출전할 포켓몬을 선택합니다.","팀 등록":"6마리 등록","상대의 팀 등록을 기다리는 중…":"상대방이 6마리를 등록하면 양쪽 팀을 보고 출전 포켓몬을 선택할 수 있습니다.","등록한 6마리 중 선발 3마리를 순서대로 선택하세요.":"선택한 순서대로 출전합니다. 첫 포켓몬이 선발입니다.","내 팀":"나의 포켓몬 · 6마리","상대 팀":"상대 포켓몬 · 6마리","상대 준비 완료":"동의하고 준비 완료","다시 찾기":"매칭 요청","상대 찾기":"매칭 요청","연결 대기 중…":"매칭 요청 중…","최종 진화 포켓몬만 등록할 수 있습니다.":"육성이 완료된 BW2 기준 최종 진화체만 출전할 수 있습니다. 진화하지 않는 포켓몬도 포함됩니다.","같은 종은 중복으로 등록할 수 없습니다.":"같은 팀에는 같은 종을 한 마리만 선택할 수 있습니다. 폼이 달라도 같은 종으로 취급합니다.","도감에 졸업한 포켓몬이 없습니다.":"사용 가능한 졸업 포켓몬이 없어요.","챌린지 시작":"시작","배틀 음악":"골드·실버 배틀 BGM","볼륨":"BGM 볼륨","기권":"항복","필드":"날씨 · 필드","능력치":"스탯 현황","싸운다":"공격","대기":"대기 중","교체할 수 없습니다.":"교체 불가","상대의 선택을 기다리는 중…":"상대방을 기다리고 있어요…","출전":"교체","강제 교체":"교체","효과가 굉장했다!":"효과가 굉장함","효과가 별로인 듯하다…":"효과가 별로","급소에 맞았다!":"급소 명중","행동할 수 없습니다.":"행동할 수 없습니다","전투 기록":"배틀 기록","이 배틀을 기권하시겠습니까?":"정말 종료하겠습니까?","새 챌린지":"새 도전","출전 순서를 선택하세요. 첫 번째 포켓몬이 선봉입니다.":"선택한 순서대로 출전합니다. 첫 포켓몬이 선발입니다.","저장 후 닫기":"세이브 후 종료","보상을 받았습니다.":"보상이 저장되었습니다.","이로치로 바꿀 졸업 포켓몬을 선택하세요.":"졸업한 포켓몬 한 마리를 선택해 이로치로 변경하세요. 클리어마다 한 번 받을 수 있습니다.","보상이 적용되었습니다.":"보상이 저장되었습니다.","다음 배틀":"다음","3배틀":"다음 3전 지속 · 중복 적용","보상 선택":"승리 보상 · 하나를 선택하세요","필드 효과 없음":"현재 적용 중인 날씨·필드 효과가 없습니다.","날씨 효과 억제":"날씨 효과 무효","소지 도구":"지닌도구","팀 프리셋":"선발 프리셋","HP 전부 회복":"선택한 포켓몬 HP 최대 회복·부활","HP 35% 회복":"선택한 포켓몬 HP 35% 회복·부활","모든 기술 PP 회복":"선택한 포켓몬의 기술 4개 PP 최대 회복","기술 하나 PP +3":"선택한 기술 PP 3 회복","포켓몬 교체":"선발 포켓몬 한 마리 교체","팀 전체 HP·PP·상태 회복":"전체 회복 · 선발 전원 HP·PP 최대, 부활·상태이상 해제","챌린지 완료":"챌린지 클리어!","챌린지 종료":"도전 종료 · 새 도전은 처음부터 시작합니다."};
 const t=(text,args)=>window.i18n.t(aliases[text]??text,args);
 const data=window.battleCatalog;
 const localized=(names,fallback='—')=>names?.[window.i18n.language] ?? names?.en ?? fallback;
 const species=(pokemon)=>{const name=localized(data.species[pokemon.speciesID],pokemon.name??'#'+pokemon.speciesID);return pokemon.mega?t('메가진화')+' · '+name+(pokemon.form&&pokemon.form!=='mega'?' '+pokemon.form.replace('mega-','').toUpperCase():''):name;};
 const move=raw=>{const source=data.moves[key(raw)] ?? {};return{name:localized(source.names,String(raw)),description:localized(source.descriptions,t('기술 설명을 불러올 수 없습니다.')),type:localized(data.types[key(source.type)],source.type ?? '—'),category:source.category ?? '',power:source.power ?? 0,accuracy:source.accuracy ?? null,pp:source.pp ?? 0};};
 const ability=raw=>localized(data.abilities[key(raw)] ?? data.mega?.abilities?.[key(raw)]?.names,raw);
 const item=raw=>data.items.items.find(item=>item.id===key(raw));
 function node(tag,text,className){const result=document.createElement(tag);if(text!==undefined)result.textContent=text;if(className)result.className=className;return result;}
 function button(text,handler,className){const result=node('button',text,className);result.type='button';result.addEventListener('click',handler);return result;}
 const ailments={brn:'화상',par:'마비',psn:'독',tox:'맹독',slp:'잠듦',frz:'얼음'};
 const types=['normal','fire','water','electric','grass','ice','fighting','poison','ground','flying','psychic','bug','rock','ghost','dragon','dark','steel','fairy'];
 const arenas={normal:'plains',fire:'volcano',water:'lake',electric:'metropolis',grass:'forest',ice:'ice_cave',fighting:'dojo',poison:'forest',ground:'desert',flying:'mountain',psychic:'fairy_cave',bug:'forest',rock:'mountain',ghost:'cave',dragon:'mountain',dark:'cave',steel:'metropolis',fairy:'fairy_cave'};
 function speciesTypes(pokemon){
  const id=String(pokemon.speciesID);
  return data.speciesTypes[pokemon.form?id+':'+pokemon.form:id]??data.speciesTypes[id]??[];
 }
 function arena(roster,id){if(id==='red')return'end';const counts={};for(const pokemon of roster)for(const type of speciesTypes(pokemon))counts[key(type)]=(counts[key(type)]??0)+1;const selected=types.reduce((best,type)=>(counts[type]??0)>(counts[best]??0)?type:best,'normal');return arenas[selected];}
 function moveEffectiveness(member, opponent) {
  const defenses = opponent.visibleTypes?.map(key) ?? speciesTypes(opponent);
  if (!defenses.length) return;
  let best;
  for (const name of member.moves ?? []) {
   const id = key(name);
   const hidden = id.startsWith('hiddenpower');
   const info = data.moves[hidden ? 'hiddenpower' : id];
   if (!info || !['Physical','Special'].includes(info.category)) continue;
   let type = key(info.type);
   if (hidden) {
    const bits = ['hp','atk','def','spe','spa','spd'].reduce((total, stat, index) =>
     total + (((member.ivs?.[stat] ?? 31) & 1) << index), 0);
    const hiddenTypes = ['fighting','flying','poison','ground','rock','bug','ghost','steel',
     'fire','water','grass','electric','psychic','ice','dragon','dark'];
    type = hiddenTypes[Math.floor(bits * 15 / 63)];
   }
   if (id === 'judgment' && member.speciesID === 493) type = speciesTypes(member)[0];
   const multiplier = id === 'struggle' ? 1 : defenses.reduce((value, defense) =>
    value * (data.typeMatchups[type]?.[defense] ?? 1), 1);
   best = Math.max(best ?? 0, multiplier);
  }
  return best;
 }
 function matchupKind(multiplier) {
  if (multiplier > 1) return 'advantage';
  if (multiplier < 1) return 'disadvantage';
  return 'neutral';
 }
 function markLineupMatchup(tile, selected, opponent) {
  if (!selected) return;
  const multiplier = moveEffectiveness(selected, opponent);
  const kind = matchupKind(multiplier);
  if (kind === 'neutral') return;
  tile.dataset.lineupMatchup = kind;
  tile.title = t(multiplier > 1 ? '상성 유리' : '상성 불리') + ' ×' + multiplier;
 }
 function turnActions(slots, choices, megaSlot) {
  return slots.map(({ slot }) => {
   const action = choices.get(slot);
   return slot === megaSlot && action?.kind === 'move' ? { ...action, mega: true } : action;
  });
 }
 function rememberMoves(history, frame, choices) {
  if (frame.slots.some(slot => slot.mustSwitch)) return;
  const active = frame.own.filter(member => member.active);
  for (const slot of frame.slots) {
   const choice = choices.get(slot.slot), member = active[slot.slot];
   if (!member || choice?.kind !== 'move') continue;
   const selected = slot.moves.find(move => move.index === choice.index);
   if (selected) history.set(member.id, { turn: frame.turn, name: selected.apiName ?? selected.name });
  }
 }
 function defaultMoves(history, frame) {
  const choices = new Map(), active = frame.own.filter(member => member.active);
  for (const slot of frame.slots) {
   if (slot.canPass) { choices.set(slot.slot, { kind: 'pass' }); continue; }
   const previous = history.get(active[slot.slot]?.id);
   if (!previous || previous.turn !== frame.turn - 1 || frame.waiting || frame.ended || frame.preview || slot.mustSwitch) continue;
   const match = slot.moves.find(move => (move.apiName ?? move.name) === previous.name && !move.disabled && move.pp > 0);
   if (match && (!match.targetRequired || match.targets.length)) choices.set(slot.slot, {
    kind: 'move', index: match.index, target: match.targetRequired ? match.targets[0].location : 0,
   });
  }
  return choices;
 }
 const baseTotal = member => Object.values(member.baseStats ?? {}).reduce((sum, value) => sum + value, 0);
 function rosterRows(members, query, order, recent) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  const result = members.filter(member => {
   if (!terms[0]) return true;
   const words = ['#' + member.speciesID, species(member), member.form, member.ability && ability(member.ability),
    ...speciesTypes(member).map(type => localized(data.types[type], type)), ...(member.moves ?? []).map(name => move(name).name)];
   const text = words.join(' ').toLowerCase();
   return terms.every(term => text.includes(term));
  });
  if (order === 'base') result.sort((first, second) => baseTotal(second) - baseTotal(first));
  if (order === 'recent') result.sort((first, second) => (recent[second.id] ?? 0) - (recent[first.id] ?? 0));
  if (order === 'graduated') result.sort((first, second) => second.graduatedAt - first.graduatedAt);
  return result;
 }
 function recentRoster() {
  try { return JSON.parse(localStorage.getItem('battleRecentRoster.v1')) ?? {}; } catch { return {}; }
 }
 function rememberRoster(ids) {
  const recent = recentRoster();
  for (const id of ids) recent[id] = Date.now();
  try { localStorage.setItem('battleRecentRoster.v1', JSON.stringify(recent)); } catch {}
 }
 function rosterList(members, filters, render) {
  const box = node('div'), controls = node('div', undefined, 'battle-roster-filters');
  const search = node('input'), sort = node('select'), list = node('div');
  search.type = 'search';
  search.placeholder = t('이름 · 번호 · 타입 · 기술');
  search.setAttribute('aria-label', search.placeholder);
  search.value = filters.query ?? '';
  sort.setAttribute('aria-label', t('정렬'));
  for (const [value, label] of [['default','기본 순서'],['graduated','최근 졸업순'],['base','종족값순'],['recent','최근 사용순']]) {
   sort.append(new Option(t(label), value));
  }
  sort.value = filters.order ?? 'default';
  function refresh() {
   filters.query = search.value;
   filters.order = sort.value;
   const rows = rosterRows(members, filters.query, filters.order, recentRoster());
   list.replaceChildren(...rows.map(member => {
    const choice = render(member);
    const stats = member.baseStats;
    if (!stats) return choice;
    const row = node('div', undefined, 'battle-roster-row'), details = node('details');
    const summary = node('summary', t('종족값') + ' ' + baseTotal(member));
    details.append(summary, node('p', statText(stats)), node('p', (member.moves ?? []).map(name => move(name).name).join(' · ')));
    row.append(choice, details);
    return row;
   }));
   if (!rows.length && members.length) list.append(node('p', t('검색 결과가 없습니다.')));
  }
  search.addEventListener('input', refresh);
  sort.addEventListener('change', refresh);
  controls.append(search, sort);
  box.append(controls, list);
  refresh();
  return box;
 }
 function statText(stats) {
  const labels = { hp: 'HP', atk: '공격', def: '방어', spa: '특수공격', spd: '특수방어', spe: '스피드' };
  return Object.entries(labels).map(([stat, label]) => t(label) + ' ' + stats[stat]).join(' · ');
 }
 const trainerKey=id=>id==='ltsurge'?'lt_surge':String(id??'brock').replace(/[12]$/,'');
 const trainerName=(id,fallback)=>localized(data.trainers?.[trainerKey(id)],fallback)+(['koga2','bruno2','lance2'].includes(id)?' ('+t('2세대')+')':'');
 function moveText(m){const text=move(m.apiName ?? m.name);if(key(m.apiName??m.name)==='curse'&&m.targetScope)text.description=t(m.targetScope==='self'?'자신의 공격과 방어가 1단계 오르고 스피드가 1단계 내려갑니다. HP는 소모하지 않습니다.':'자신의 최대 HP의 절반을 소모해 대상을 저주합니다. 대상은 매 턴 종료 시 최대 HP의 1/4을 잃으며 교체하면 풀립니다.');return{...text,power:m.power??text.power,accuracy:m.accuracy??text.accuracy,pp:m.pp??text.pp,type:m.ignoresTypeMatchup?t('무속성'):localized(data.types[key(m.type)],m.type),category:m.category??text.category,targetScope:m.targetScope};}
 function disabledReason(m){if(m.pp===0||m.disableReason==='pp')return t('PP 부족');if(!m.disabled)return'';const reason=m.disableReason;if(!reason||reason==='unavailable')return t('사용 불가');if(reason==='choicelock')return t('구애 도구로 기술 고정');const bare=reason.split(': ').at(-1),held=item(bare),effect=held?localized(held.names):data.moves[key(bare)]?move(bare).name:data.abilities[key(bare)]||data.mega?.abilities?.[key(bare)]?ability(bare):t(ailments[key(bare)]??bare);return t('사용 불가')+' · '+effect;}
 function updateHPBar(bar,{hp,maxHP}){
  bar.style.setProperty('--hp-ratio',Math.max(0,Math.min(1,hp/Math.max(1,maxHP))));
  bar.dataset.zone=hp*4<=maxHP?'low':hp*2<=maxHP?'medium':'high';
  bar.setAttribute('aria-valuenow',String(hp));
 }
 function hpBar(pokemon){
  const bar=node('span',undefined,'battle-hp');
  bar.setAttribute('role','progressbar');
  bar.setAttribute('aria-label',species(pokemon)+' HP');
  bar.setAttribute('aria-valuemax',String(pokemon.maxHP));
  updateHPBar(bar,pokemon);
  return bar;
 }
 function rememberedItems(){try{const value=JSON.parse(localStorage.getItem('battlePokemonHeldItems.v1')??'{}');return value&&typeof value==='object'&&!Array.isArray(value)?value:{};}catch{return{};}}
 function assignments(ids,candidates,overrides){return window.heldItemRules.assignHeldItems(ids,candidates,rememberedItems(),overrides,data.items.items,data.formCatalog);}
 function pickItem(p,gear,ids,onApply,{collectionDefault=false}={}){
  let usage={};try{const saved=JSON.parse(localStorage.getItem('battleItemUsage.v1')??'{}');if(saved&&typeof saved==='object'&&!Array.isArray(saved))usage=saved;}catch{}
  const previousFocus=document.activeElement,popup=node('dialog',undefined,'battle-item-popup'),current=gear[p.id]??'';
  let value=current,group='all',saving=false,list,preview,apply,cancel,feedback,visibleItems=[],typed='',typedAt=0;
  const groups=[['all','전체'],['mega','메가스톤'],['recovery','회복'],['power','공격강화'],['type','타입강화'],['defense','생존'],['order','행동순서'],['berries','열매'],['accuracy','명중']];
  const items=[{id:'',group:'none'},...data.items.items.filter(item=>window.heldItemRules.allowsHeldItem(p,item,data.formCatalog)).sort((a,b)=>(Number(usage[b.id])||0)-(Number(usage[a.id])||0)||localized(a.names).localeCompare(localized(b.names),window.i18n.language,{numeric:true,sensitivity:'base'})||a.id.localeCompare(b.id))];
  const name=item=>item?.id?localized(item.names,item.id):t('없음');
  const inUse=id=>Boolean(id&&ids.some(id2=>id2!==p.id&&gear[id2]===id));
  function updatePreview(){const selected=items.find(item=>item.id===value);preview.replaceChildren(node('h3',name(selected)),node('p',selected?.id?localized(selected.descriptions,selected.description??''):t('도구를 선택해 설명을 확인한 뒤 적용을 누르세요.')));
   if(inUse(value))preview.append(node('p',t('다른 포켓몬이 사용 중'),'battle-item-in-use'));
   if(value===current)preview.append(node('p',t('장착됨'),'battle-small-note'));
   apply.disabled=saving||inUse(value)||value===current;cancel.disabled=saving;
  }
  function select(id,scroll=false){if(saving)return;value=id;feedback.hidden=true;for(const row of list.children)row.setAttribute('aria-selected',String(row.dataset.item===value));const selected=[...list.children].find(row=>row.dataset.item===value);if(selected){list.setAttribute('aria-activedescendant',selected.id);if(scroll)selected.scrollIntoView({block:'nearest'});}else list.removeAttribute('aria-activedescendant');updatePreview();}
  async function commit(){if(saving||value===current||inUse(value))return;saving=true;updatePreview();try{
    const accepted=await onApply(value);if(accepted===false)throw Error(t('진행할 수 없습니다. 저장된 데이터는 유지됩니다. 다시 시도해 주세요.'));
    if(!collectionDefault){const last=rememberedItems();last[p.id]=value;localStorage.setItem('battlePokemonHeldItems.v1',JSON.stringify(last));}
    if(value){usage[value]=Math.max(Date.now(),...Object.values(usage).filter(n=>typeof n==='number'&&Number.isFinite(n)))+1;localStorage.setItem('battleItemUsage.v1',JSON.stringify(usage));}
    popup.close();
   }catch(error){feedback.textContent=String(error.message??error).replace(/^Error invoking remote method '[^']+': Error: /,'');feedback.hidden=false;}finally{saving=false;if(popup.isConnected)updatePreview();}
  }
  function draw(){popup.replaceChildren(node('h2',t('도구 선택')+' · '+species(p)),node('p',t('최근 적용순 · 미사용 도구는 이름순'),'battle-small-note'));
   const tabs=node('div',undefined,'battle-item-tabs');for(const [key,label]of groups){const pick=button(t(label),()=>{if(saving)return;group=key;if(value&&items.find(item=>item.id===value)?.group!==key&&key!=='all')value='';draw();tabsFocus(key);});pick.dataset.group=key;pick.setAttribute('aria-pressed',String(group===key));tabs.append(pick);}popup.append(tabs);
   function tabsFocus(key){popup.querySelector('[data-group="'+key+'"]')?.focus();}
   const columns=node('div',undefined,'battle-item-columns');list=node('div',undefined,'battle-item-list');list.tabIndex=0;list.setAttribute('role','listbox');list.setAttribute('aria-label',t('지닌도구'));preview=node('div',undefined,'battle-item-preview');preview.setAttribute('aria-live','polite');columns.append(list,preview);popup.append(columns);
   visibleItems=items.filter(item=>!item.id||group==='all'||item.group===group);
   for(const item of visibleItems){const pick=button(name(item)+(inUse(item.id)?' · '+t('다른 포켓몬이 사용 중'):''),()=>{select(item.id);list.focus({preventScroll:true});});pick.id='battle-item-option-'+(item.id||'none');pick.dataset.item=item.id;pick.tabIndex=-1;pick.setAttribute('role','option');pick.setAttribute('aria-selected',String(value===item.id));if(item.id)window.moveUI.bindTooltip(pick,()=>name(item)+'\n'+localized(item.descriptions));list.append(pick);}
   list.addEventListener('keydown',event=>{if(saving)return;const index=Math.max(0,visibleItems.findIndex(item=>item.id===value)),delta={ArrowDown:1,ArrowUp:-1,PageDown:8,PageUp:-8}[event.key];let next;
    if(delta!==undefined)next=Math.max(0,Math.min(visibleItems.length-1,index+delta));else if(event.key==='Home')next=0;else if(event.key==='End')next=visibleItems.length-1;else if(event.key==='Enter'){event.preventDefault();void commit();return;}else if(event.key.length===1&&!event.ctrlKey&&!event.metaKey&&!event.altKey){const now=Date.now();typed=now-typedAt<1000?typed+event.key:event.key;typedAt=now;next=visibleItems.findIndex(item=>name(item).toLocaleLowerCase().startsWith(typed.toLocaleLowerCase()));}
    if(next!==undefined){event.preventDefault();if(next>=0)select(visibleItems[next].id,true);}
   });
   feedback=node('p',undefined,'battle-item-in-use');feedback.setAttribute('role','alert');feedback.hidden=true;popup.append(feedback);
   const footer=node('div',undefined,'battle-item-footer'),actions=node('div',undefined,'battle-confirm-actions');cancel=button(t('취소'),()=>{if(!saving)popup.close();});apply=button(t('적용'),()=>void commit(),'primary');apply.id='battle-item-apply';actions.append(cancel,apply);footer.append(node('p',t(collectionDefault?'컬렉션 도구를 우선 장착합니다. 없으면 최근 배틀 도구를 사용합니다.':'같은 팀의 6마리는 동일한 도구를 중복해서 지닐 수 없습니다.'),'battle-small-note'),actions);popup.append(footer);select(value);
  }
  draw();popup.addEventListener('cancel',event=>{if(saving)event.preventDefault();});popup.addEventListener('close',()=>{window.moveUI.close();popup.remove();const target=previousFocus?.isConnected?previousFocus:previousFocus?.id?document.getElementById(previousFocus.id):null;target?.focus({preventScroll:true});});document.body.append(popup);popup.showModal();select(value,true);list.focus({preventScroll:true});
 }
 function presetControls(candidates,onLoad){
  let saved={};try{saved=JSON.parse(localStorage.getItem('battleRosterPresets.v1')??'{}');}catch{}
  const bar=node('div',undefined,'battle-preset-controls');for(const slot of [1,2]){const pick=button(t('프리셋')+' '+slot,()=>{const p=saved[slot];if(!p)return;const seen=new Set(),ids=p.ids.filter(id=>{const m=candidates.find(m=>m.id===id);if(!m||seen.has(m.speciesID))return false;seen.add(m.speciesID);return true;});onLoad(ids,Object.fromEntries(ids.map(id=>[id,p.items?.[id]??''])));});pick.disabled=!saved[slot];bar.append(pick);}
  bar.append(button(t('팀 프리셋'),()=>{const popup=node('dialog',undefined,'battle-presets-popup');let slot=1,ids=[],items={};function restore(){ids=(saved[slot]?.ids??[]).filter(id=>candidates.some(m=>m.id===id));items={...saved[slot]?.items};}restore();function draw(){popup.replaceChildren(node('h2',t('팀 프리셋')));const tabs=node('div',undefined,'battle-item-tabs');for(const n of [1,2]){const pick=button(t('프리셋')+' '+n,()=>{slot=n;restore();draw();});pick.setAttribute('aria-pressed',String(slot===n));tabs.append(pick);}popup.append(tabs,node('p',ids.length+'/6'));const list=node('div',undefined,'battle-presets-list');for(const m of candidates){const row=node('div',undefined,'battle-preset-row'),index=ids.indexOf(m.id),pick=button((index<0?'○ ':String(index+1)+' ')+species(m),()=>{index<0?ids.push(m.id):ids.splice(index,1);draw();});pick.disabled=index<0&&(ids.length===6||ids.some(id=>candidates.find(p=>p.id===id)?.speciesID===m.speciesID));row.append(pick);if(index>=0){const gear=button(items[m.id]?localized(item(items[m.id])?.names):t('도구 없음'),()=>pickItem(m,items,ids,id=>{items[m.id]=id;draw();}));row.append(gear);}list.append(row);}popup.append(list);const actions=node('div',undefined,'battle-confirm-actions'),save=button(t('저장'),()=>{saved[slot]={ids,items:assignments(ids,candidates,items)};localStorage.setItem('battleRosterPresets.v1',JSON.stringify(saved));popup.close();onLoad(ids,saved[slot].items);},'primary');save.disabled=ids.length!==6;actions.append(button(t('취소'),()=>popup.close()),save);popup.append(actions);}draw();popup.addEventListener('close',()=>popup.remove());document.body.append(popup);popup.showModal();}));return bar;
 }
 function teamArtwork(art,lead=false){const box=node('span',undefined,'battle-team-art');box.append(art);if(lead)box.append(node('span','LEAD','battle-lead-badge'));return box;}
 const trainerImages=new Map();
 function trainerSprite(id,base){const box=node('span',undefined,'battle-trainer-art'),canvas=node('canvas');box.append(canvas);const name=trainerKey(id);let image=trainerImages.get(name);if(!image){image=Promise.all([fetch(base+'trainers/'+name+'.json').then(r=>{if(!r.ok)throw Error();return r.json();}),new Promise((resolve,reject)=>{const image=new Image();image.crossOrigin='anonymous';image.onload=()=>resolve(image);image.onerror=reject;image.src=base+'trainers/'+name+'.png';})]);trainerImages.set(name,image);}void image.then(([atlas,image])=>{const index={clair:8,red:15,lance:8,bugsy:8}[name]??0,r=atlas.textures[0].frames[index].frame;canvas.width=r.w;canvas.height=r.h;canvas.getContext('2d').drawImage(image,r.x,r.y,r.w,r.h,0,0,r.w,r.h);}).catch(()=>{box.textContent='♟';});return box;
 }
 window.battleUI={presentationSpeed:1.5,turnActions,moveEffectiveness,matchupKind,rememberMoves,defaultMoves,rosterRows,rosterList,rememberRoster,statText,disabledReason,teamArtwork,markLineupMatchup,points:amount=>t('{amount}포인트',{amount}),assignments,rememberedItems,trainerSprite,presetControls,pickItem,key,t,localized,species,move,moveText,ability,item,node,button,ailments,arena,trainerKey,trainerName,hpBar,updateHPBar,
  layouts:{singles:{width:660,fieldHeight:351,top:45,rowGap:4,stageWidth:282,activeCount:1,battleSize:3},doubles:{width:680,fieldHeight:299,top:45,rowGap:4,stageWidth:189,activeCount:2,battleSize:4}}};
})();
