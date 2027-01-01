export interface MarketState {
  isOpen: boolean;
  statusText: string;
}

interface LocalClock {
  date: string;
  /** 0 是星期日 */
  weekday: number;
  /** 九點半是 930 */
  hhmm: number;
}

/** 某時區現在的日期與時間（含日光節約） */
function clockIn(timeZone: string, now: Date): LocalClock {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return {
    date,
    weekday: new Date(`${date}T00:00:00Z`).getUTCDay(),
    hhmm: Number(parts.hour) * 100 + Number(parts.minute),
  };
}

const closed: MarketState = { isOpen: false, statusText: '休市' };

/** holidays 是證交所公告的休市日，沒有資料時只排除週末 */
export function getTaiwanMarketStatus(
  holidays: readonly string[] = [],
  now: Date = new Date(),
): MarketState {
  const { date, weekday, hhmm } = clockIn('Asia/Taipei', now);
  if (weekday === 0 || weekday === 6 || holidays.includes(date)) return closed;
  if (hhmm >= 900 && hhmm < 1330) return { isOpen: true, statusText: '開盤中' };
  if (hhmm >= 830 && hhmm < 900) return { isOpen: false, statusText: '試撮中' };
  return { isOpen: false, statusText: '已收盤' };
}

export function getUSMarketStatus(now: Date = new Date()): MarketState {
  const { date, weekday, hhmm } = clockIn('America/New_York', now);
  const { holidays, halfDays } = usCalendar(Number(date.slice(0, 4)));
  if (weekday === 0 || weekday === 6 || holidays.includes(date)) return closed;
  const close = halfDays.includes(date) ? 1300 : 1600;
  if (hhmm >= 930 && hhmm < close) return { isOpen: true, statusText: '開盤中' };
  if (hhmm >= 400 && hhmm < 930) return { isOpen: false, statusText: '盤前' };
  if (hhmm >= close && hhmm < 2000) return { isOpen: false, statusText: '盤後' };
  return { isOpen: false, statusText: '已收盤' };
}

/** 紐約證交所的固定假日與下午一點提早收盤日；臨時休市不在內 */
export function usCalendar(year: number): { holidays: string[]; halfDays: string[] } {
  const day = (month: number, d: number) => new Date(Date.UTC(year, month - 1, d));
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const plus = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
  /** 第 n 個星期幾 */
  const nth = (month: number, weekday: number, n: number) => {
    const first = day(month, 1);
    return plus(first, ((weekday - first.getUTCDay() + 7) % 7) + (n - 1) * 7);
  };
  /** 遇週六提前到週五，遇週日延到週一 */
  const observed = (d: Date) =>
    d.getUTCDay() === 6 ? plus(d, -1) : d.getUTCDay() === 0 ? plus(d, 1) : d;

  const newYear = day(1, 1);
  const juneFirst = day(6, 1);
  const thanksgiving = nth(11, 4, 4);
  const july4 = observed(day(7, 4));
  const christmas = observed(day(12, 25));

  const holidays = [
    // 元旦遇週六不補休
    ...(newYear.getUTCDay() === 6 ? [] : [observed(newYear)]),
    nth(1, 1, 3), // 馬丁路德金恩日
    nth(2, 1, 3), // 總統日
    plus(easter(year), -2), // 耶穌受難日
    plus(juneFirst, -((juneFirst.getUTCDay() + 6) % 7 || 7)), // 五月最後一個週一
    observed(day(6, 19)),
    july4,
    nth(9, 1, 1), // 勞動節
    thanksgiving,
    christmas,
  ].map(iso);

  const halfDays = [day(7, 3), plus(thanksgiving, 1), day(12, 24)]
    .filter((d) => d.getUTCDay() >= 1 && d.getUTCDay() <= 5)
    .map(iso)
    .filter((d) => !holidays.includes(d));

  return { holidays, halfDays };
}

/** 西曆復活節（Anonymous Gregorian algorithm） */
function easter(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return new Date(Date.UTC(year, Math.floor(n / 31) - 1, (n % 31) + 1));
}
