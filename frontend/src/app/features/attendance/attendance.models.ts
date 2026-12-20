import { Department, UserRef } from '../../core/models';

export type DayStatus =
  | 'full'
  | 'half'
  | 'absent'
  | 'leave'
  | 'holiday'
  | 'off'
  | 'missing_out'
  | 'working'
  | 'insufficient'
  | 'upcoming';

export const DAY_STATUS_LABELS: Record<DayStatus, string> = {
  full: 'Đủ công',
  half: 'Nửa công',
  absent: 'Vắng không phép',
  leave: 'Nghỉ phép',
  holiday: 'Nghỉ lễ',
  off: 'Ngày nghỉ',
  missing_out: 'Quên chấm ra',
  working: 'Đang làm',
  insufficient: 'Không đủ giờ',
  upcoming: '',
};

export const WEEKDAYS_SHORT = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

export interface DayResult {
  date: string;
  status: DayStatus;
  symbol: string;
  credit: number;
  lateMinutes: number;
  earlyMinutes: number;
  workedMinutes: number;
  offDayWork: boolean;
  holidayName?: string;
}

export interface DayCell extends DayResult {
  checkIn?: string;
  checkOut?: string;
  adjusted?: boolean;
  note?: string;
}

export interface SheetDay {
  date: string;
  weekday: number;
  isWorkday: boolean;
  holidayName?: string;
}

export interface Totals {
  credit: number;
  leaveDays: number;
  absentDays: number;
  lateCount: number;
  lateMinutes: number;
  earlyCount: number;
  missingOut: number;
  offDayCredit: number;
}

export interface AttendanceRecord {
  _id: string;
  date: string;
  checkInAt?: string | null;
  checkInIp?: string;
  checkOutAt?: string | null;
  checkOutIp?: string;
  adjusted?: boolean;
  adjustNote?: string;
}

export interface TodayInfo {
  date: string;
  serverTime: string;
  ip: string;
  ipAllowed: boolean;
  enforceIp: boolean;
  remote: boolean;
  exempt: boolean;
  record: AttendanceRecord | null;
  result: DayResult;
  schedule: { workStart: string; workEnd: string; breakStart: string; breakEnd: string; graceMinutes: number };
}

export interface MonthSheet {
  month: string;
  days: SheetDay[];
  standardDays: number;
  user: UserRef;
  cells: Record<string, DayCell>;
  totals: Totals;
}

export interface TimesheetRow {
  user: UserRef & { departmentId?: Department | string | null; position?: string };
  days: Record<string, DayCell>;
  totals: Totals;
}

export interface Timesheet {
  month: string;
  days: SheetDay[];
  standardDays: number;
  rows: TimesheetRow[];
}

export interface AttendanceSettings {
  enforceIp: boolean;
  allowedIps: { value: string; label?: string }[];
  workStart: string;
  workEnd: string;
  breakStart: string;
  breakEnd: string;
  graceMinutes: number;
  workDays: number[];
  holidays: { date: string; name: string }[];
  remoteUserIds: string[];
  exemptUserIds: string[];
  remindCheckIn: boolean;
  remindCheckOut: boolean;
}

/** Tháng hiện tại theo giờ Việt Nam, dạng YYYY-MM. */
export function currentVnMonth(): string {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 7);
}

export function todayVn(): string {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

export function vnClock(iso?: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/** Giải thích chi tiết một ô công (dùng cho tooltip / cột ghi chú). */
export function describeCell(c?: DayCell): string {
  if (!c) return '';
  const parts: string[] = [];
  const label = DAY_STATUS_LABELS[c.status];
  if (label) parts.push(c.holidayName && c.status === 'holiday' ? `${label}: ${c.holidayName}` : label);
  if (c.checkIn) parts.push(`Vào ${c.checkIn}${c.checkOut ? ` – Ra ${c.checkOut}` : ''}`);
  if (c.lateMinutes) parts.push(`Muộn ${c.lateMinutes} phút`);
  if (c.earlyMinutes) parts.push(`Về sớm ${c.earlyMinutes} phút`);
  if (c.offDayWork && c.credit) parts.push(`Làm ngày nghỉ (${c.credit} công)`);
  if (c.adjusted) parts.push(`Đã điều chỉnh${c.note ? `: ${c.note}` : ''}`);
  return parts.join(' · ');
}
