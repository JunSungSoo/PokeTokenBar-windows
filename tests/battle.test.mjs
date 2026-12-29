import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ChallengeStore } from '../dist/main/battle/challenge.js';
import { OwnedBattle, encounters, engineIdentity, freshResources, policyRevision } from '../dist/main/battle/engine.js';
import { ownedMember, practiceTeam, rosterBaseStats } from '../dist/main/battle/team.js';

const seed = () => [1, 2, 3, 4];

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'ptb-battle-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, store: new ChallengeStore(dir, seed) };
}

function play(view) {
  const bench = view.frame.own.flatMap((p, index) => p.active || p.fainted ? [] : [index + 1]);
  return view.frame.slots.map(slot => {
    if (slot.canPass) return { kind: 'pass' };
    if (slot.mustSwitch) return { kind: 'switch', index: bench.shift() };
    const score = move => move.power * (view.mode === 'doubles' && move.targetScope === 'allAdjacent' ? .65 : 1)
      * Math.max(0, ...move.matchups.map(target => target.multiplier ?? 0));
    const move = slot.moves.filter(m => !m.disabled && (!m.targetRequired || m.targets.some(t => t.location > 0)))
      .sort((a, b) => score(b) - score(a))[0];
    const effectiveness = target => move.matchups.find(match => match.location === target.location)?.multiplier ?? 0;
    const target = move.targetRequired ? move.targets.filter(t => t.location > 0)
      .sort((a, b) => effectiveness(b) - effectiveness(a))[0].location : 0;
    return { kind: 'move', index: move.index, target };
  });
}

test('교체 후보의 기술은 현재 PP와 순서를 유지하고 상대에게 노출하지 않는다', () => {
  const team = practiceTeam();
  const resources = freshResources(team);
  resources[1].moves[0].pp = 0;
  resources[1].moves[1].pp = 3;
  const engine = new OwnedBattle('singles', [team, encounters.singles[0].team], seed(), {
    profile: 'challenge', resources: [resources, null],
  });
  engine.runCPU();
  const frame = engine.frame(0);
  const reserve = frame.own.find(member => member.id === team[1].id);
  assert.deepEqual(reserve.moveSlots, resources[1].moves);
  assert.deepEqual(reserve.moveIDs, team[1].moves);
  assert.ok(frame.foe.every(member => !member.moveSlots && !member.moveIDs));
  engine.choose(0, frame.decisionID, [{ kind: 'move', index: 4, target: 0 }]);
  engine.runCPU();
  const after = engine.frame(0);
  const lead = after.own.find(member => member.id === team[0].id);
  assert.equal(lead.moveSlots[3].pp, resources[0].moves[3].pp - 1);
});

test('the reference engine initializes every singles and doubles opponent', () => {
  assert.equal(encounters.singles.length, 27);
  assert.equal(encounters.doubles.length, 14);
  const team = practiceTeam();
  for (const mode of ['singles', 'doubles']) {
    const doubles = mode === 'doubles';
    for (const [index, opponent] of encounters[mode].entries()) {
      const level = index < (doubles ? 8 : 16) ? 90 : index < (doubles ? 12 : 24) ? 95 : 100;
      assert.ok(opponent.team.every(member => member.level === level), opponent.id);
      const engine = new OwnedBattle(mode, [team, opponent.team], seed(), {
        profile: 'challenge', automaticOpponent: true, expectedPolicyRevision: policyRevision[mode],
        resources: [freshResources(team.slice(0, doubles ? 4 : 6)), null],
        ...(doubles ? { challengeBattleSize: 4 } : {}),
      });
      engine.runCPU();
      assert.equal(engine.frame(0).waiting, false, opponent.id);
      assert.equal(engine.frame(0).foe.length, doubles ? 2 : 1, opponent.id);
      assert.ok(engine.frame(0).foe.every(member => member.level === level), opponent.id);
    }
  }
});

test('싱글 CPU는 첫 턴의 무의미한 방어 대신 고정 피해 기술을 선택한다', () => {
  const team = encounters.singles.find(opponent => opponent.id === 'sabrina').team;
  const opponent = [team.find(member => member.species === 'Hypno'), ...team.filter(member => member.species !== 'Hypno')];
  const engine = new OwnedBattle('singles', [practiceTeam(), opponent], seed(), { profile: 'challenge' });
  engine.runCPU();
  engine.choose(0, engine.frame(0).decisionID, [{ kind: 'move', index: 1, target: 0 }]);
  assert.ok(engine.frame(0).log.some(line => line.startsWith('|move|p2a: Hypno|Seismic Toss|')));
});

test('등록 화면의 종족값은 출전 폼의 능력치 계산과 일치한다', () => {
  assert.equal(rosterBaseStats(386).atk, 150);
  assert.deepEqual(rosterBaseStats(386, 'attack'), { hp: 50, atk: 180, def: 20, spa: 180, spd: 20, spe: 150 });
  assert.equal(rosterBaseStats(493, 'fairy').hp, 120);
});

test('아르세우스는 플레이트 없이도 등록한 폼과 특성, 심판의뭉치 타입을 유지한다', () => {
  for (const [form, type, abilityName, expectedAbility] of [
    ['normal', 'Normal', 'Multitype', 'Pressure'], ['fire', 'Fire', 'Pressure', 'Pressure'],
    ['fairy', 'Fairy', 'Adaptability', 'Adaptability'],
  ]) {
    const item = { id: 'owned-493', stage: 0, level: 100, form, macProfile: { abilityName, moves: [{ name: 'judgment' }] } };
    const member = ownedMember({ active: false, item, route: [{ number: 493, name: '아르세우스' }] });
    assert.equal(member.ability, expectedAbility);
    const team = [member, ...practiceTeam().slice(1)];
    for (const mode of ['singles', 'doubles']) {
      const engine = new OwnedBattle(mode, [team, encounters[mode][0].team], seed(), {
        profile: 'challenge', automaticOpponent: true, expectedPolicyRevision: policyRevision[mode],
        ...(mode === 'doubles' ? { challengeBattleSize: 4 } : {}),
      });
      assert.equal(engine.frame(0).own[0].form, form);
      assert.equal(engine.frame(0).slots[0].moves[0].type, type);
      assert.deepEqual(engine.frame(1).foe[0].visibleTypes, [type]);
    }
  }
});

// 675639d에서 첫 명령 직후 저장한 두 연습 경기의 팀과 자원은 동일하다.
const previousIdentity = '608e567b0dfb5d8e6f3361ba3b6f3b9d50c298c3f92be7d82c8438a10285a652';
function previousCheckpoint(mode) {
  const team = practiceTeam().map(member => ({ ...member, item: '' }));
  const resources = freshResources(team);
  const singles = mode === 'singles';
  return {
    version: 1, identity: previousIdentity, mode, practice: true, team, resources, encounter: 0, seed: seed(),
    id: singles ? '9cece4dd-e767-4361-85a4-7d4867133a19' : '9a4e8bf6-36f5-4f98-b309-10e763bbd16c',
    decisions: [singles ? { id: '1:move::18', actions: [{ kind: 'move', index: 1, target: 0 }] }
      : { id: '1:move::25', actions: [{ kind: 'move', index: 1, target: 0 }, { kind: 'move', index: 1, target: 1 }] }],
    surrendered: false, progress: { stage: 'battling', points: 100, purchases: {}, team, resources,
      buffs: [], initialBuffs: [], retired: [], victories: [] },
  };
}

for (const mode of ['singles', 'doubles']) {
  test(`${mode} 구버전 진행을 같은 턴으로 복원하고 다음 대전에서 새 규칙을 적용한다`, async context => {
    const { dir, store } = await fixture(context);
    const path = join(dir, `challenge-${mode}-v1.json`);
    const saved = previousCheckpoint(mode);
    await writeFile(path, JSON.stringify(saved));
    const restored = await store.resume(mode, true);
    const decision = mode === 'singles' ? '2:move::39' : '1:switch::58';
    assert.equal(restored.checkpoint, `${saved.id}/0/${decision}`);
    assert.deepEqual(restored.frame.own.map(member => member.hp), mode === 'singles' ? [212, 297, 301, 323, 331, 251] : [122, 0, 301, 323]);
    assert.equal(restored.frame.foe[0].level, 95);
    assert.equal(restored.preview[0].level, 95);
    const continued = await store.choose(mode, restored.checkpoint, play(restored));
    const reopened = new ChallengeStore(dir, seed, true);
    assert.deepEqual(await reopened.resume(mode, true), continued);
    await reopened.surrender(mode, continued.checkpoint);
    await reopened.reward(mode, 'points', '');
    const next = await reopened.next(mode);
    assert.equal(next.encounter, 2);
    assert.equal(next.preview[0].level, 90);
    assert.equal(next.frame.foe[0].level, 90);
    assert.equal(JSON.parse(await readFile(path, 'utf8')).identity, engineIdentity);
    assert.deepEqual(await new ChallengeStore(dir, seed).resume(mode, true), next);
  });
}

test('미지의 엔진으로 저장한 진행은 덮어쓰기 없이 거부한다', async context => {
  const { dir, store } = await fixture(context);
  const path = join(dir, 'challenge-singles-v1.json');
  const bytes = JSON.stringify({ ...previousCheckpoint('singles'), identity: '0'.repeat(64) });
  await writeFile(path, bytes);
  await assert.rejects(store.resume('singles', true), /저장 파일은 보존/);
  await assert.rejects(store.start('singles', practiceTeam(), true, true), /저장 파일은 보존/);
  assert.equal(await readFile(path, 'utf8'), bytes);
});

test('Windows CRLF 빌드의 구버전 저장도 동일한 싱글 턴으로 이어진다', async context => {
  const { dir, store } = await fixture(context);
  const saved = previousCheckpoint('singles');
  saved.identity = '86d03394cfd948931191ea3982c83ca7cbd74d680b82cf8d362e0ea4fef456fd';
  const path = join(dir, 'challenge-singles-v1.json');
  await writeFile(path, JSON.stringify(saved));
  const restored = await store.resume('singles', true);
  assert.equal(restored.checkpoint, `${saved.id}/0/2:move::39`);
  assert.equal(restored.frame.own[0].hp, 212);
  assert.equal(restored.frame.foe[0].level, 95);
});

test('singles and doubles checkpoints replay independently, reject stale and illegal turns, and continue', async t => {
  const { dir, store } = await fixture(t);
  const initial = {};
  const saved = {};
  for (const mode of ['singles', 'doubles']) {
    const view = await store.start(mode, practiceTeam(), true);
    initial[mode] = view;
    assert.equal(view.frame.slots.length, mode === 'singles' ? 1 : 2);
    const actions = play(view);
    if (mode === 'doubles') {
      assert.equal(view.frame.own.length, 4);
      assert.ok(actions.some(action => action.target > 0));
    }
    saved[mode] = await store.choose(mode, view.checkpoint, actions);
    assert.notEqual(saved[mode].checkpoint, view.checkpoint);
  }
  const reopened = new ChallengeStore(dir, seed);
  for (const mode of ['singles', 'doubles']) {
    const view = await reopened.resume(mode);
    assert.deepEqual(view, saved[mode]);
    await assert.rejects(reopened.start(mode, practiceTeam(), true), /진행 중/);
    const path = join(dir, `challenge-${mode}-v1.json`);
    const before = await readFile(path, 'utf8');
    await assert.rejects(reopened.choose(mode, initial[mode].checkpoint, play(view)), /지난 턴/);
    await assert.rejects(reopened.choose(mode, view.checkpoint, view.frame.slots.map(() => ({ kind: 'switch', index: 99 }))));
    assert.equal(await readFile(path, 'utf8'), before);
    assert.deepEqual(await reopened.resume(mode), view);
    const actions = play(view);
    const results = await Promise.allSettled([
      reopened.choose(mode, view.checkpoint, actions), reopened.choose(mode, view.checkpoint, actions),
    ]);
    assert.equal(results[0].status, 'fulfilled');
    assert.equal(results[1].status, 'rejected');
    const lost = await reopened.surrender(mode);
    assert.equal(lost.phase, 'lost');
    assert.deepEqual(await new ChallengeStore(dir).resume(mode), lost);
  }
});

for (const mode of ['singles', 'doubles']) {
  test(`${mode} victory restores its recovery screen and carries HP and PP to the next opponent once`, async t => {
    const { dir, store } = await fixture(t);
    const team = practiceTeam();
    let view = await store.start(mode, team, true);
    for (let step = 0; step < 30 && view.phase === 'battling'; step++) {
      view = await store.choose(mode, view.checkpoint, play(view));
    }
    assert.equal(view.phase, 'reward');
    assert.ok(view.rewards.some(reward => reward.kind === 'pp'));
    const reopened = new ChallengeStore(dir, seed);
    assert.deepEqual(await reopened.resume(mode), view);
    const next = await reopened.advance(mode, 'pp', view.checkpoint);
    assert.equal(next.encounter, 2);
    assert.equal(next.opponent, mode === 'singles' ? '비상' : '이슬');
    const saved = JSON.parse(await readFile(join(dir, `challenge-${mode}-v1.json`), 'utf8'));
    for (const member of view.frame.own) {
      assert.equal(saved.resources.find(resource => resource.id === member.id).hp, member.hp);
    }
    const first = freshResources(team);
    assert.ok(saved.resources.some(resource => resource.moves.some((move, index) =>
      move.pp < first.find(previous => previous.id === resource.id).moves[index].maxPP)));
    await assert.rejects(reopened.advance(mode, 'pp', view.checkpoint), /선택할 수 없는/);
    assert.deepEqual(await new ChallengeStore(dir).resume(mode), next);
  });
}

test('a broken battle checkpoint cannot be silently overwritten and leaves companion data intact', async t => {
  const { dir, store } = await fixture(t);
  const path = join(dir, 'challenge-doubles-v1.json');
  const companion = join(dir, 'companion-v1.json');
  await writeFile(path, '{broken');
  await writeFile(companion, 'existing companion data');
  await assert.rejects(store.resume('doubles'), /저장 파일은 보존/);
  await assert.rejects(store.start('doubles', practiceTeam(), true), /저장 파일은 보존/);
  assert.equal(await readFile(path, 'utf8'), '{broken');
  assert.equal(await readFile(companion, 'utf8'), 'existing companion data');
});

test('owned challenge members retain saved level and valid profile and exclude active companions', () => {
  const item = { id: 'own-6', stage: 0, level: 60, nature: 'Modest', shiny: true,
    macProfile: { abilityName: 'Blaze', moves: [{ name: 'flamethrower' }], ivs: { hp: 7 } } };
  const entry = { active: false, item, route: [{ number: 6, name: '리자몽' }] };
  const member = ownedMember(entry);
  assert.equal(member.level, 60);
  assert.equal(member.ivs.hp, 7);
  assert.equal(member.shiny, true);
  assert.deepEqual(member.moves, ['flamethrower']);
  assert.throws(() => ownedMember({ ...entry, active: true }), /졸업/);
});

test('구버전 8전에서는 새 정책의 나이트헤드 대신 기존 저주를 재현한다', async context => {
  const { dir, store } = await fixture(context);
  const saved = previousCheckpoint('singles');
  saved.encounter = 7;
  saved.decisions[0].id = '1:move::19';
  await writeFile(join(dir, 'challenge-singles-v1.json'), JSON.stringify(saved));
  const restored = await store.resume('singles', true);
  assert.equal(restored.checkpoint, saved.id + '/7/2:move::36');
  assert.equal(restored.frame.own[0].hp, 225);
  assert.ok(restored.frame.log.some(line => line.includes('|Curse|')));
});

test('구버전 멀티타입 프로필을 등록할 때도 실제 배틀 특성을 표시한다', async () => {
  const { enrichIdentity, profileMetadata } = await import('../dist/main/companion/profile.js');
  const profile = { abilitySlot: 1, abilityName: 'Multitype', abilityIsHidden: false };
  enrichIdentity(profile, profileMetadata(493, 'fire'), 'fire');
  assert.equal(profile.abilityName.toLowerCase(), 'pressure');
});
