import { createHash } from 'node:crypto';

export const activityInterval = 5_000;
export const activityMinute = 60_000;

export function minuteStart(time: number): number {
  return Math.floor(time / activityMinute) * activityMinute;
}

function rewardKey(source: 'activity' | 'export', minute: number): string {
  return createHash('sha256').update('chatgpt-' + source + '\0' + minute).digest('hex');
}

export function reconcileChatGPT(ledger: Record<string, number>, minute: number, points: number,
  source: 'codex' | 'chatgpt-chat' | 'activity', recordedInAccount = false): number {
  const key = rewardKey('activity', minute);
  const prepaid = ledger[key];
  if (source === 'activity') {
    if (prepaid !== undefined) return 0;
    const estimate = rewardKey('export', minute);
    const earned = Math.max(0, points - (ledger[estimate] ?? 0));
    // 계정 장부에서 실지급액을 차감할 때 분별 장부에는 지급 여부만 남긴다.
    ledger[key] = recordedInAccount ? 0 : earned;
    delete ledger[estimate];
    return earned;
  }
  if (prepaid !== undefined) {
    // 늦게 도착한 기록에는 이미 지급한 금액을 제외한다.
    ledger[key] = Math.max(0, prepaid - points);
    return Math.max(0, points - prepaid);
  }
  if (source === 'codex') {
    ledger[key] = 0;
  } else {
    const estimate = rewardKey('export', minute);
    ledger[estimate] = Math.min(Number.MAX_SAFE_INTEGER, (ledger[estimate] ?? 0) + points);
  }
  return points;
}

export class ChatGPTActivity {
  private previous?: number;
  private lastAttempt?: number;
  private readonly minutes = new Map<number, number>();

  sample(now: number, foreground: boolean, idleSeconds: number): void {
    const previous = this.previous;
    this.previous = foreground && idleSeconds < 60 ? now : undefined;
    if (previous === undefined || this.previous === undefined) return;
    const elapsed = now - previous;
    if (elapsed < activityInterval / 2 || elapsed > activityInterval * 1.5) return;
    const minute = minuteStart(now - 1);
    this.minutes.set(minute, Math.min(activityMinute, (this.minutes.get(minute) ?? 0) + activityInterval));
  }

  completed(now: number): Map<number, number> {
    return new Map([...this.minutes].filter(([minute]) => minute < minuteStart(now)));
  }

  due(now: number): boolean {
    const current = minuteStart(now);
    if (this.lastAttempt === current || !this.completed(now).size) return false;
    this.lastAttempt = current;
    return true;
  }

  acknowledge(completed: ReadonlyMap<number, number>): void {
    for (const minute of completed.keys()) this.minutes.delete(minute);
  }

  reset(): void {
    this.previous = undefined;
    this.lastAttempt = undefined;
    this.minutes.clear();
  }
}
