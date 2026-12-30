import type { ChildProcessByStdio } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { object, parseRow, type Row } from '../main/usage/jsonl.js';
import { quotaRate, type AccountReading } from './chatgpt-account.js';

function identity(raw: unknown): string | undefined {
  const account = object(object(raw)?.account);
  if (account?.type !== 'chatgpt' || typeof account.email !== 'string' || !account.email.trim()) return;
  return createHash('sha256').update(JSON.stringify([account.email.trim().toLowerCase(),
    account.workspaceId ?? account.workspaceName, account.planType])).digest('hex');
}

export function accountReading(profile: unknown, usage: unknown, limits: unknown, now: number): AccountReading | undefined {
  const owner = identity(profile);
  if (!owner) return;
  const days: Record<string, number> = {};
  const buckets = object(usage)?.dailyUsageBuckets;
  if (Array.isArray(buckets)) {
    for (const bucket of buckets) {
      const date = object(bucket)?.startDate;
      const tokens = object(bucket)?.tokens;
      if (typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date) &&
        typeof tokens === 'number' && Number.isSafeInteger(tokens) && tokens >= 0) days[date] = tokens;
    }
    if (!buckets.length || Object.keys(days).length) days[new Date(now).toISOString().slice(0, 10)] ??= 0;
  }
  const rate = object(object(limits)?.rateLimits);
  const plan = object(object(profile)?.account)?.planType;
  const duration = quotaRate(plan)?.duration;
  if (!duration || typeof plan !== 'string' || (rate?.planType != null && rate.planType !== plan)) {
    return Object.keys(days).length ? { owner, days } : undefined;
  }
  for (const window of [object(rate?.primary), object(rate?.secondary)]) {
    const reset = window?.resetsAt;
    const used = window?.usedPercent;
    if (window?.windowDurationMins === duration && typeof reset === 'number' && Number.isSafeInteger(reset * 1000) &&
      reset * 1000 > now && typeof used === 'number' && Number.isInteger(used) && used >= 0 && used <= 100) {
      return { owner, days, plan, quota: {duration, reset: reset * 1000, used} };
    }
  }
  if (Object.keys(days).length) return { owner, days };
}

export class AccountSchedule {
  private last = -Infinity;
  private activeUntil = 0;

  active(now: number, source: 'codex' | 'window' = 'codex') {
    this.activeUntil = Math.max(this.activeUntil, now + (source === 'window' ? 8_000 : 65_000));
  }
  changed() { this.last = -Infinity; }
  started(now: number) { this.last = now; }
  due(now: number) { return now < this.last || now - this.last >= (now < this.activeUntil ? 60_000 : 300_000); }
}

type Server = ChildProcessByStdio<Writable, Readable, null>;
type Request = (method: string, params?: Row) => Promise<unknown>;

export class CodexConnection {
  private ready?: Promise<Request | undefined>;
  private stop?: () => void;
  private pendingLimits?: Promise<unknown>;
  private generation = 0;
  private accountVersion = 0;
  private lastRate?: string;
  private hasProfile = false;

  constructor(private readonly launch: () => Promise<Server | undefined>, private readonly changed: () => void) {}

  close() {
    this.generation++;
    this.hasProfile = false;
    this.ready = undefined;
    this.pendingLimits = undefined;
    this.stop?.();
    this.stop = undefined;
  }

  private async connect(generation: number): Promise<Request | undefined> {
    const child = await this.launch();
    if (!child || generation !== this.generation) {
      child?.kill();
      if (generation === this.generation) this.ready = undefined;
      return;
    }
    const lines = createInterface({ input: child.stdout });
    const pending = new Map<number, (result: unknown, failed: boolean) => void>();
    let next = 0;
    const close = () => { if (generation === this.generation) this.close(); };
    this.stop = () => {
      lines.close();
      for (const finish of pending.values()) finish(undefined, true);
      child.kill();
    };
    child.once('close', close);
    child.once('error', close);
    child.stdin.on('error', close);
    child.stdout.on('error', close);
    const send = (message: Row) => child.stdin.write(JSON.stringify(message) + '\n');
    const request: Request = (method, params = {}) => new Promise((resolve, reject) => {
      if (generation !== this.generation) { reject(new Error('Codex connection closed')); return; }
      const id = next++;
      const timer = setTimeout(close, 20_000);
      pending.set(id, (result, failed) => {
        pending.delete(id);
        clearTimeout(timer);
        if (failed) reject(new Error('Codex account request failed'));
        else resolve(result);
      });
      send({ id, method, params });
    });
    lines.on('line', line => {
      const row = parseRow(line);
      if (typeof row?.id === 'number') pending.get(row.id)?.(row.result, Boolean(row.error));
      else if (row?.method === 'account/updated') {
        this.accountVersion++;
        if (this.hasProfile) this.changed();
      } else if (row?.method === 'account/rateLimits/updated') {
        const rate = JSON.stringify(object(row.params)?.rateLimits);
        if (rate && rate !== this.lastRate) {
          this.lastRate = rate;
          this.changed();
        }
      }
    });
    try {
      await request('initialize', { clientInfo: { name: 'poketokenbar_windows', title: 'PokeTokenBar Windows', version: '1.0.0' },
        capabilities: { experimentalApi: true } });
      send({method:'initialized',params:{}});
      return request;
    } catch (error) { close(); throw error; }
  }

  private server() {
    return this.ready ??= this.connect(this.generation);
  }

  limits(): Promise<unknown> {
    return this.pendingLimits ??= this.server().then(async request => {
      const result = await request?.('account/rateLimits/read');
      this.lastRate = JSON.stringify(object(result)?.rateLimits);
      return result;
    }).finally(() => { this.pendingLimits = undefined; });
  }

  async read(): Promise<AccountReading | undefined> {
    const request = await this.server();
    if (!request) return;
    const profile = await request('account/read');
    this.hasProfile = true;
    if (!identity(profile)) return;
    const version = this.accountVersion;
    const [usage, limits] = await Promise.all([
      request('account/usage/read').catch(() => undefined), this.limits().catch(() => undefined),
    ]);
    const confirmed = await request('account/read');
    if (version !== this.accountVersion || identity(profile) !== identity(confirmed)) return;
    return accountReading(profile, usage, limits, Date.now());
  }
}
