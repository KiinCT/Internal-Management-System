import {
  daysOfMonth,
  evaluateDay,
  ipMatches,
  isValidIpRule,
  normalizeDateKey,
  normalizeIp,
  vnDateKey,
  vnDateTime,
  vnTime,
  WorkRules,
} from './attendance.calc';

const rules: WorkRules = {
  workStart: '08:00',
  workEnd: '17:00',
  breakStart: '12:00',
  breakEnd: '13:00',
  graceMinutes: 5,
  workDays: [1, 2, 3, 4, 5],
  holidays: [{ date: '2026-09-02', name: 'Quốc khánh' }],
};
// 2026-12-14 là thứ Hai
const MON = '2026-12-14';
const at = (hhmm: string, date = MON) => vnDateTime(date, hhmm);
const day = (checkIn?: string, checkOut?: string, extra: Partial<Parameters<typeof evaluateDay>[0]> = {}) =>
  evaluateDay({
    rules,
    date: MON,
    checkInAt: checkIn ? at(checkIn) : null,
    checkOutAt: checkOut ? at(checkOut) : null,
    today: '2026-12-20',
    ...extra,
  });

describe('attendance calc', () => {
  describe('giờ Việt Nam', () => {
    it('đổi qua lại giờ VN', () => {
      const d = vnDateTime('2026-12-14', '07:30');
      expect(d.toISOString()).toBe('2026-12-14T00:30:00.000Z');
      expect(vnTime(d)).toBe('07:30');
      // 23:30 UTC là 06:30 sáng hôm sau ở VN
      expect(vnDateKey(new Date('2026-12-13T23:30:00Z'))).toBe('2026-12-14');
    });

    it('liệt kê ngày trong tháng và chuẩn hoá ngày', () => {
      expect(daysOfMonth('2026-02')).toHaveLength(28);
      expect(daysOfMonth('2028-02')).toHaveLength(29);
      expect(daysOfMonth('2026-12')[30]).toBe('2026-12-31');
      expect(normalizeDateKey('2026-12-01')).toBe('2026-12-01');
      expect(normalizeDateKey('2026-13-01')).toBeNull();
      expect(normalizeDateKey('2026-02-30')).toBeNull();
      expect(normalizeDateKey('abc')).toBeNull();
      expect(normalizeDateKey('2026-12-13T18:00:00.000Z')).toBe('2026-12-14');
    });
  });

  describe('evaluateDay', () => {
    it('đủ công khi làm đủ giờ', () => {
      const r = day('07:55', '17:05');
      expect(r).toMatchObject({ status: 'full', symbol: 'X', credit: 1, lateMinutes: 0, earlyMinutes: 0 });
      expect(r.workedMinutes).toBe(9 * 60 + 10 - 60);
    });

    it('trong số phút du di thì không tính muộn', () => {
      expect(day('08:05', '17:00').lateMinutes).toBe(0);
      expect(day('08:20', '17:00')).toMatchObject({ status: 'full', lateMinutes: 20 });
      expect(day('08:00', '16:30')).toMatchObject({ status: 'full', earlyMinutes: 30 });
    });

    it('nửa công khi chỉ làm buổi sáng hoặc buổi chiều', () => {
      expect(day('08:00', '12:00')).toMatchObject({ status: 'half', symbol: '½', credit: 0.5, earlyMinutes: 0 });
      expect(day('13:00', '17:00')).toMatchObject({ status: 'half', credit: 0.5, lateMinutes: 0 });
      // Vào 10:30 (dưới nửa buổi sáng) -> chỉ được buổi chiều, không tính đi muộn so với 08:00
      expect(day('10:30', '17:00')).toMatchObject({ status: 'half', lateMinutes: 0 });
      // Vào 09:30 (vẫn trên nửa buổi sáng) -> đủ công nhưng muộn 90 phút
      expect(day('09:30', '17:00')).toMatchObject({ status: 'full', lateMinutes: 90 });
    });

    it('không đủ nửa buổi thì 0 công', () => {
      expect(day('08:00', '09:00')).toMatchObject({ status: 'insufficient', credit: 0 });
    });

    it('vắng, nghỉ phép, ngày nghỉ, ngày lễ, ngày chưa tới', () => {
      expect(day()).toMatchObject({ status: 'absent', symbol: 'KP' });
      expect(day(undefined, undefined, { onLeave: true })).toMatchObject({ status: 'leave', symbol: 'P' });
      expect(day(undefined, undefined, { date: '2026-12-19' })).toMatchObject({ status: 'off' });
      expect(day(undefined, undefined, { date: '2026-09-02' })).toMatchObject({
        status: 'holiday',
        holidayName: 'Quốc khánh',
      });
      expect(day(undefined, undefined, { today: MON })).toMatchObject({ status: 'upcoming' });
    });

    it('quên chấm ra / đang làm', () => {
      expect(day('08:00')).toMatchObject({ status: 'missing_out', credit: 0 });
      expect(day('08:00', undefined, { today: MON })).toMatchObject({ status: 'working' });
    });

    it('làm ngày nghỉ được tính công nhưng không xét đi muộn', () => {
      const sat = '2026-12-19';
      const r = evaluateDay({ rules, date: sat, checkInAt: at('10:30', sat), checkOutAt: at('17:00', sat), today: '2026-12-20' });
      expect(r).toMatchObject({ offDayWork: true, credit: 0.5, lateMinutes: 0 });
    });

    it('ra ca sau nửa đêm thì coi như 23:59', () => {
      const r = evaluateDay({
        rules,
        date: MON,
        checkInAt: at('08:00'),
        checkOutAt: at('01:00', '2026-12-15'),
        today: '2026-12-20',
      });
      expect(r).toMatchObject({ status: 'full', earlyMinutes: 0 });
    });
  });

  describe('IP', () => {
    it('chuẩn hoá IPv4 dạng IPv6', () => {
      expect(normalizeIp('::ffff:127.0.0.1')).toBe('127.0.0.1');
      expect(normalizeIp(' 10.0.0.1 ')).toBe('10.0.0.1');
      expect(normalizeIp('::1')).toBe('::1');
      expect(normalizeIp(undefined)).toBe('');
    });

    it('kiểm tra cấu hình IP / CIDR', () => {
      expect(isValidIpRule('113.161.10.5')).toBe(true);
      expect(isValidIpRule('113.161.10.0/24')).toBe(true);
      expect(isValidIpRule('2001:db8::/32')).toBe(true);
      expect(isValidIpRule('113.161.10.0/33')).toBe(false);
      expect(isValidIpRule('113.161.10')).toBe(false);
      expect(isValidIpRule('abc/24')).toBe(false);
      expect(isValidIpRule('1.2.3.4/24/1')).toBe(false);
    });

    it('so khớp địa chỉ đơn và dải', () => {
      const allow = ['113.161.10.5', '10.0.0.0/8', '2001:db8::/32'];
      expect(ipMatches('113.161.10.5', allow)).toBe(true);
      expect(ipMatches('::ffff:113.161.10.5', allow)).toBe(true);
      expect(ipMatches('113.161.10.6', allow)).toBe(false);
      expect(ipMatches('10.20.30.40', allow)).toBe(true);
      expect(ipMatches('2001:db8::1', allow)).toBe(true);
      expect(ipMatches('2001:db9::1', allow)).toBe(false);
      expect(ipMatches('', allow)).toBe(false);
      expect(ipMatches('1.2.3.4', ['bad', '1.2.3.0/24'])).toBe(true);
    });
  });
});
