import { activityMinute, minuteStart, reconcileChatGPT } from './chatgpt-activity.js';

const quotaRates = {
  plus: { duration: 300, points: 22_000 },
  business: { duration: 300, points: 22_000 },
  team: { duration: 300, points: 22_000 },
  prolite: { duration: 10080, points: 1_400_000 },
  pro: { duration: 10080, points: 2_700_000 },
  promax: { duration: 10080, points: 6_900_000 },
} as const;

export function quotaRate(plan: unknown) {
  if (typeof plan === 'string' && Object.hasOwn(quotaRates, plan)) return quotaRates[plan as keyof typeof quotaRates];
}

export interface AccountQuota { duration: number; reset: number; used: number }
export interface AccountReading {
  owner: string;
  plan?: string;
  days: Record<string, number>;
  quota?: AccountQuota;
}

interface DayRewards {
  reported?: number;
  local: number;
  remote: number;
  paid: number;
}

interface Advance {
  from: string;
  through: string;
  remaining: number;
  minute?: number;
  settledAt?: number;
  localOnly?: boolean;
}

export interface AccountRewards {
  owner?: string;
  since: number;
  days: Record<string, DayRewards>;
  quota?: AccountQuota & { date: string; tokens: number };
  payout?: AccountQuota & {
    plan: string;
    date: string;
    tokensSeen: boolean;
    tokenPaid?: number;
    activityPaid: number;
  };
  advances?: Advance[];
  samplePercent: number;
  sampleTokens: number;
}

const dateKey = (date: string) => typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date);
const dayLength = 86_400_000;
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);
const amount = (value: number) => Number.isSafeInteger(value) && value >= 0;
const add = (left: number, right: number) => Math.min(Number.MAX_SAFE_INTEGER, left + right);

function validQuota(quota: AccountQuota): boolean {
  return amount(quota.reset) && (quota.duration === 300 || quota.duration === 10080) && amount(quota.used) && quota.used <= 100;
}

export function validAccountRewards(state: AccountRewards): boolean {
  const quota = state?.quota;
  const payout = state?.payout;
  return Boolean(state && (state.owner === undefined || /^[a-f0-9]{64}$/.test(state.owner)) && amount(state.since) &&
    amount(state.samplePercent) && amount(state.sampleTokens) &&
    (!quota || (validQuota(quota) && amount(quota.tokens) && dateKey(quota.date))) &&
    (!payout || (validQuota(payout) && quotaRate(payout.plan)?.duration === payout.duration &&
      dateKey(payout.date) && typeof payout.tokensSeen === 'boolean' && amount(payout.activityPaid) &&
      (payout.tokenPaid === undefined || amount(payout.tokenPaid)))) &&
    (state.advances === undefined || (Array.isArray(state.advances) && state.advances.every(advance =>
      advance && (advance.minute === undefined || amount(advance.minute)) &&
      (advance.settledAt === undefined || amount(advance.settledAt)) &&
      (advance.localOnly === undefined || advance.localOnly === true) && dateKey(advance.from) && dateKey(advance.through) && amount(advance.remaining)))) &&
    state.days && typeof state.days === 'object' && !Array.isArray(state.days) &&
    Object.entries(state.days).every(([date, day]) => dateKey(date) && day &&
      (day.reported === undefined || amount(day.reported)) && [day.local, day.remote, day.paid].every(amount)));
}

function getDay(state: AccountRewards, date: string): DayRewards {
  return state.days[date] ??= { local: 0, remote: 0, paid: 0 };
}

function deductAdvances(state: AccountRewards, date: string, points: number, localOnly: boolean, minute?: number): number {
  for (const advance of state.advances ?? []) {
    if (!points) break;
    if (Boolean(advance.localOnly) !== localOnly || date < advance.from || date > advance.through) continue;
    if (minute !== undefined) {
      if (advance.minute !== undefined && advance.minute !== minute) continue;
      if (advance.settledAt !== undefined && minute > advance.settledAt) continue;
    }
    const applied = Math.min(advance.remaining, points);
    // 아직 정산 전인 활동 보상에 실제 기록이 대응할 때만 이번 구간에 반영한다.
    if (applied && !localOnly && advance.minute !== undefined && advance.settledAt === undefined && state.payout) {
      state.payout.tokensSeen = true;
    }
    advance.remaining -= applied;
    points -= applied;
  }
  return points;
}

function measureQuota(state: AccountRewards, reading: AccountReading, next: AccountQuota, now: number) {
  const date = dayOf(now);
  const tokens = reading.days[date];
  if (tokens === undefined) return;
  const previous = state.quota;
  if (previous && previous.reset === next.reset && previous.duration === next.duration && previous.date <= date) {
    // 주간 한도는 UTC 자정 이후에도 이전 날짜의 마지막 집계까지 이어서 계산한다.
    if (next.used <= previous.used) return;
    if (reading.days[previous.date] !== undefined) {
      let increase = reading.days[previous.date] - previous.tokens;
      for (const [day, total] of Object.entries(reading.days)) {
        if (day > previous.date && day <= date) increase += total;
      }
      if (increase <= 0) return;
      state.sampleTokens = add(state.sampleTokens, increase);
      state.samplePercent = add(state.samplePercent, next.used - previous.used);
    }
  }
  state.quota = { ...next, date, tokens };
}

function quotaReward(state: AccountRewards, reading: AccountReading, now: number, multiplier: number): number | undefined {
  const { quota, plan } = reading;
  const rate = quotaRate(plan);
  if (!plan || !rate || !quota || quota.duration !== rate.duration || !validQuota(quota) || quota.reset <= now) return;
  const previous = state.payout;
  if (previous && previous.plan === plan && previous.reset > quota.reset) return;
  measureQuota(state, reading, quota, now);
  const today = dayOf(now);
  const sameWindow = previous && previous.plan === plan && previous.reset === quota.reset;
  if (sameWindow && quota.used <= previous.used) return;
  for (const advance of state.advances ?? []) {
    if (advance.minute !== undefined && !advance.localOnly) advance.settledAt ??= now;
  }
  // 지급을 생략한 구간도 소비한 것으로 저장해 재조회 때 다시 계산하지 않는다.
  state.payout = { ...quota, plan, date: today, tokensSeen: false, tokenPaid: 0, activityPaid: 0 };
  if (!sameWindow) return;
  if (previous.tokenPaid || previous.tokensSeen) return 0;
  const points = (quota.used - previous.used) * rate.points * multiplier;
  const remaining = Math.max(0, points - previous.activityPaid);
  if (remaining) (state.advances ??= []).push({ from: previous.date, through: today, remaining, settledAt: now });
  return remaining;
}

interface RewardStore {
  ledger: Record<string, number>;
  chatGPT?: AccountRewards;
}

export function settleChatGPT(store: RewardStore, now: number, reading: AccountReading | null | undefined,
  local: ReadonlyMap<number, number>, activity: ReadonlyMap<number, number>, multiplier: number): number {
  if (reading !== undefined && reading?.owner !== store.chatGPT?.owner) {
    const days = store.chatGPT?.days ?? {};
    for (const day of Object.values(days)) {
      delete day.reported;
      day.remote = day.paid;
    }
    // 계정 전환 전 선지급분은 기존 PC에서 늦게 발견된 기록에만 적용한다.
    const advances = store.chatGPT?.advances?.map(advance => ({ ...advance, localOnly: true }));
    store.chatGPT = { owner: reading?.owner, since: now, days, advances, samplePercent: 0, sampleTokens: 0 };
  }
  const state = store.chatGPT;
  let reward = 0;
  const oldest = dayOf(now - 7 * dayLength);
  const today = dayOf(now);
  let accountOnly = false;
  let estimated: number | undefined;
  for (const [minute, points] of local) {
    const date = dayOf(minute);
    if (!state || date < oldest) { reward = add(reward, points * multiplier); continue; }
    const day = getDay(state, date);
    const unclaimed = deductAdvances(state, date, points * multiplier, true, minute);
    day.local = add(day.local, Math.floor(unclaimed / multiplier));
    // 분을 아는 로컬 기록부터 정산한 뒤 일별 합계의 초과분만 반영한다.
    const increase = Math.max(0, day.local - day.paid);
    day.paid = add(day.paid, increase);
    reward = add(reward, deductAdvances(state, date, increase * multiplier, false, minute));
  }
  if (state && reading) {
    for (const [date, tokens] of Object.entries(reading.days)) {
      if (date < oldest || date > today || date < dayOf(state.since)) continue;
      const day = getDay(state, date);
      const previous = day.reported ?? (date === dayOf(state.since) ? tokens : 0);
      day.reported = Math.max(tokens, previous);
      day.remote = add(day.remote, day.reported - previous);
      accountOnly ||= date === today && day.reported > previous && day.remote > day.local;
    }
  }
  if (state) {
    for (const [date, day] of Object.entries(state.days)) {
      if (date < oldest) { delete state.days[date]; continue; }
      const points = Math.max(0, day.remote - day.paid);
      day.paid = add(day.paid, points);
      reward = add(reward, deductAdvances(state, date, points * multiplier, false));
    }
    if (state.advances) state.advances = state.advances.filter(advance => advance.remaining && advance.through >= oldest);
  }
  if (state?.payout) {
    state.payout.tokenPaid = add(state.payout.tokenPaid ?? 0, reward);
  }
  if (state && reading) {
    estimated = quotaReward(state, reading, now, multiplier);
    if (estimated !== undefined) {
      reconcileChatGPT(store.ledger, minuteStart(now - 1), 0, 'codex');
      reward = add(reward, estimated);
    }
  }
  for (const [minute, points] of activity) {
    const covered = estimated !== undefined || accountOnly && minute === minuteStart(now) - activityMinute;
    const earned = reconcileChatGPT(store.ledger, minute, covered ? 0 : points, 'activity', Boolean(state?.payout));
    const credited = earned * multiplier;
    reward = add(reward, credited);
    if (state?.payout && credited) {
      const date = dayOf(minute);
      state.payout.activityPaid = add(state.payout.activityPaid, credited);
      (state.advances ??= []).push({ from: date, through: date, remaining: credited, minute });
    } else if (state && earned) {
      const day = getDay(state, dayOf(minute));
      day.local = add(day.local, earned);
      day.paid = add(day.paid, earned);
    }
  }
  return reward;
}
