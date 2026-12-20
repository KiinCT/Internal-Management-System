/**
 * Tính công cho một ngày. Toàn bộ là hàm thuần (không đụng DB) để dễ test.
 * Giờ được tính theo giờ Việt Nam (UTC+7, không có giờ mùa hè).
 */
import { BlockList, isIP } from 'net';

const VN_OFFSET_MS = 7 * 3600 * 1000;

export interface WorkRules {
  workStart: string; // 'HH:mm'
  workEnd: string;
  breakStart: string;
  breakEnd: string;
  graceMinutes: number;
  workDays: number[]; // 0 = Chủ nhật ... 6 = Thứ bảy
  holidays: { date: string; name: string }[];
}

export type DayStatus =
  | 'full' // đủ công
  | 'half' // nửa công
  | 'absent' // ngày làm việc đã qua, không chấm, không có đơn nghỉ
  | 'leave' // nghỉ phép đã duyệt
  | 'holiday' // ngày lễ
  | 'off' // ngày nghỉ hằng tuần
  | 'missing_out' // có giờ vào, quên chấm ra (ngày đã qua)
  | 'working' // hôm nay, đã vào ca, chưa ra ca
  | 'insufficient' // có chấm nhưng chưa đủ nửa buổi
  | 'upcoming'; // hôm nay chưa chấm hoặc ngày tương lai

export const STATUS_SYMBOLS: Record<DayStatus, string> = {
  full: 'X',
  half: '½',
  absent: 'KP',
  leave: 'P',
  holiday: 'L',
  off: '',
  missing_out: '?',
  working: '…',
  insufficient: '0',
  upcoming: '',
};

export const STATUS_LABELS: Record<DayStatus, string> = {
  full: 'Đủ công',
  half: 'Nửa công',
  absent: 'Vắng không phép',
  leave: 'Nghỉ phép',
  holiday: 'Nghỉ lễ',
  off: 'Ngày nghỉ',
  missing_out: 'Thiếu giờ ra',
  working: 'Đang làm',
  insufficient: 'Không đủ nửa buổi',
  upcoming: '',
};

export interface DayResult {
  date: string;
  status: DayStatus;
  symbol: string;
  /** Số công: 1, 0.5 hoặc 0. */
  credit: number;
  lateMinutes: number;
  earlyMinutes: number;
  workedMinutes: number;
  /** Làm vào ngày nghỉ hằng tuần / ngày lễ. */
  offDayWork: boolean;
  holidayName?: string;
}

/* ---------------- Ngày giờ theo giờ Việt Nam ---------------- */

/** 'YYYY-MM-DD' theo giờ Việt Nam. */
export function vnDateKey(d: Date): string {
  return new Date(d.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/** Số phút tính từ 00:00 (giờ Việt Nam) của ngày chứa thời điểm d. */
export function vnMinutesOfDay(d: Date): number {
  const v = new Date(d.getTime() + VN_OFFSET_MS);
  return v.getUTCHours() * 60 + v.getUTCMinutes();
}

/** 'HH:mm' theo giờ Việt Nam. */
export function vnTime(d?: Date | null): string {
  if (!d) return '';
  return new Date(d.getTime() + VN_OFFSET_MS).toISOString().slice(11, 16);
}

/** Ghép ngày 'YYYY-MM-DD' và giờ 'HH:mm' (giờ Việt Nam) thành Date. */
export function vnDateTime(dateKey: string, hhmm: string): Date {
  return new Date(Date.parse(`${dateKey}T${hhmm}:00Z`) - VN_OFFSET_MS);
}

export function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function dayOfWeek(dateKey: string): number {
  return new Date(`${dateKey}T00:00:00Z`).getUTCDay();
}

/** Danh sách ngày 'YYYY-MM-DD' của tháng 'YYYY-MM'. */
export function daysOfMonth(month: string): string[] {
  const [y, m] = month.split('-').map(Number);
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
}

/** Chuẩn hóa một giá trị ngày của đơn (có thể là 'YYYY-MM-DD' hoặc ISO) thành 'YYYY-MM-DD' giờ VN. */
export function normalizeDateKey(v: unknown): string | null {
  if (typeof v !== 'string' || !v) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v) ? v : null;
  }
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : vnDateKey(new Date(t));
}

/* ---------------- Tính công ---------------- */

const overlap = (a1: number, a2: number, b1: number, b2: number) => Math.max(0, Math.min(a2, b2) - Math.max(a1, b1));

export interface EvaluateInput {
  rules: WorkRules;
  date: string;
  checkInAt?: Date | null;
  checkOutAt?: Date | null;
  onLeave?: boolean;
  /** Hôm nay theo giờ VN, để phân biệt ngày đã qua / hôm nay / tương lai. */
  today: string;
}

/**
 * Quy tắc:
 * - Một ngày chia 2 buổi: sáng [giờ vào, nghỉ trưa] và chiều [hết nghỉ trưa, giờ ra].
 *   Có mặt ít nhất một nửa thời lượng của buổi thì buổi đó được 0.5 công.
 * - Đi muộn / về sớm chỉ tính khi vượt quá số phút du di; đi muộn tính theo buổi đầu tiên được công,
 *   về sớm tính theo buổi cuối cùng được công.
 */
export function evaluateDay(input: EvaluateInput): DayResult {
  const { rules, date, checkInAt, checkOutAt, onLeave, today } = input;
  const holiday = rules.holidays.find((h) => h.date === date);
  const isWorkday = !holiday && rules.workDays.includes(dayOfWeek(date));
  const base = {
    date,
    lateMinutes: 0,
    earlyMinutes: 0,
    workedMinutes: 0,
    offDayWork: false,
    holidayName: holiday?.name,
  };
  const make = (status: DayStatus, extra: Partial<DayResult> = {}): DayResult => ({
    ...base,
    status,
    symbol: STATUS_SYMBOLS[status],
    credit: 0,
    ...extra,
  });

  if (!checkInAt) {
    if (holiday) return make('holiday');
    if (!isWorkday) return make('off');
    if (onLeave) return make('leave');
    return date < today ? make('absent') : make('upcoming');
  }
  if (!checkOutAt) {
    return date < today ? make('missing_out', { offDayWork: !isWorkday }) : make('working', { offDayWork: !isWorkday });
  }

  const ws = toMinutes(rules.workStart);
  const bs = toMinutes(rules.breakStart);
  const be = toMinutes(rules.breakEnd);
  const we = toMinutes(rules.workEnd);
  const inM = vnMinutesOfDay(checkInAt);
  // Ra ca sau nửa đêm (ngày khác) thì coi như ra ca lúc 23:59
  const outM = vnDateKey(checkOutAt) > date ? 24 * 60 - 1 : vnMinutesOfDay(checkOutAt);

  const morning = overlap(inM, outM, ws, bs);
  const afternoon = overlap(inM, outM, be, we);
  const morningOk = bs > ws && morning >= (bs - ws) / 2;
  const afternoonOk = we > be && afternoon >= (we - be) / 2;
  const credit = (morningOk ? 0.5 : 0) + (afternoonOk ? 0.5 : 0);
  const worked = Math.max(0, outM - inM - overlap(inM, outM, bs, be));

  const grace = rules.graceMinutes;
  const startRef = morningOk ? ws : afternoonOk ? be : ws;
  const endRef = afternoonOk ? we : morningOk ? bs : we;
  const late = inM - startRef > grace ? inM - startRef : 0;
  const early = credit > 0 && endRef - outM > grace ? endRef - outM : 0;

  const status: DayStatus = credit === 1 ? 'full' : credit === 0.5 ? 'half' : 'insufficient';
  return make(status, {
    credit,
    workedMinutes: worked,
    // Ngày nghỉ / ngày lễ không xét đi muộn về sớm
    lateMinutes: isWorkday ? late : 0,
    earlyMinutes: isWorkday ? early : 0,
    offDayWork: !isWorkday,
  });
}

/* ---------------- IP ---------------- */

/** Bỏ tiền tố IPv6 của địa chỉ IPv4 ('::ffff:1.2.3.4' -> '1.2.3.4'). */
export function normalizeIp(ip?: string | null): string {
  if (!ip) return '';
  const s = ip.trim();
  return s.startsWith('::ffff:') && isIP(s.slice(7)) === 4 ? s.slice(7) : s;
}

/** Kiểm tra một dòng cấu hình: địa chỉ IP hoặc dải CIDR (vd 113.161.10.0/24). */
export function isValidIpRule(rule: string): boolean {
  const [addr, prefix, ...rest] = rule.trim().split('/');
  const v = isIP(addr);
  if (!v || rest.length) return false;
  if (prefix === undefined) return true;
  if (!/^\d+$/.test(prefix)) return false;
  const p = Number(prefix);
  return p >= 0 && p <= (v === 4 ? 32 : 128);
}

/** IP có thuộc danh sách cho phép (địa chỉ đơn hoặc dải CIDR) không. */
export function ipMatches(ip: string, rules: string[]): boolean {
  const target = normalizeIp(ip);
  const type = isIP(target);
  if (!type) return false;
  const list = new BlockList();
  for (const r of rules) {
    if (!isValidIpRule(r)) continue;
    const [addr, prefix] = r.trim().split('/');
    const t = isIP(addr) === 4 ? 'ipv4' : 'ipv6';
    if (prefix === undefined) list.addAddress(addr, t);
    else list.addSubnet(addr, Number(prefix), t);
  }
  return list.check(target, type === 4 ? 'ipv4' : 'ipv6');
}
