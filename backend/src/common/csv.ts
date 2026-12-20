import { StreamableFile } from '@nestjs/common';

export interface CsvColumn<T> {
  header: string;
  value: (row: T) => unknown;
}

/** Số dòng tối đa mỗi lần xuất, tránh tải quá nặng cho server. */
export const EXPORT_LIMIT = 10_000;

/**
 * Escape một ô CSV:
 * - Bọc trong dấu nháy kép khi có dấu phẩy, nháy kép hoặc xuống dòng.
 * - Chặn CSV/Formula injection: chuỗi bắt đầu bằng = + - @ (hoặc tab/CR) được thêm dấu ' phía trước
 *   để Excel không hiểu thành công thức.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let s = value instanceof Date ? formatDateTime(value) : String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Tạo nội dung CSV, có BOM UTF-8 để Excel hiển thị đúng tiếng Việt. */
export function toCsv<T>(columns: CsvColumn<T>[], rows: T[]): string {
  const lines = [columns.map((c) => csvCell(c.header)).join(',')];
  for (const row of rows) lines.push(columns.map((c) => csvCell(c.value(row))).join(','));
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/** Đóng gói CSV thành file tải về, tên file có ngày xuất: <prefix>-YYYYMMDD.csv */
export function csvFile<T>(prefix: string, columns: CsvColumn<T>[], rows: T[]): StreamableFile {
  const ymd = formatDate(new Date()).split('/').reverse().join('');
  return new StreamableFile(Buffer.from(toCsv(columns, rows), 'utf8'), {
    type: 'text/csv; charset=utf-8',
    disposition: `attachment; filename="${prefix}-${ymd}.csv"`,
  });
}

const TZ = 'Asia/Ho_Chi_Minh';

/** dd/MM/yyyy theo giờ Việt Nam. */
export function formatDate(d?: Date | string | null): string {
  if (!d) return '';
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-GB', { timeZone: TZ });
}

/** dd/MM/yyyy HH:mm theo giờ Việt Nam. */
export function formatDateTime(d?: Date | string | null): string {
  if (!d) return '';
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return '';
  const time = date.toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
  return `${formatDate(date)} ${time}`;
}

/** Lấy tên hiển thị của một ref đã populate (user, project...). */
export function refName(ref: unknown, field = 'fullName'): string {
  if (!ref || typeof ref !== 'object') return '';
  return String((ref as Record<string, unknown>)[field] ?? '');
}
