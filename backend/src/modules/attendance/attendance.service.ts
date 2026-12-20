import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { FilterQuery, Model, Types } from 'mongoose';
import { csvFile } from '../../common/csv';
import { AuthUser } from '../../common/decorators';
import { PRIVILEGED_ROLES, RequestStatus, Role, WorkflowType } from '../../common/enums';
import { NotificationsService } from '../notifications/notifications.module';
import { User } from '../users/schemas/user.schema';
import { WorkRequest } from '../workflows/schemas/workflow.schema';
import {
  DayResult,
  daysOfMonth,
  evaluateDay,
  ipMatches,
  isValidIpRule,
  normalizeDateKey,
  normalizeIp,
  toMinutes,
  vnDateKey,
  vnDateTime,
  vnMinutesOfDay,
  vnTime,
  WorkRules,
} from './attendance.calc';
import {
  AdjustAttendanceDto,
  Attendance,
  AttendanceSettings,
  MonthQueryDto,
  UpdateAttendanceSettingsDto,
} from './attendance.schema';

type Settings = AttendanceSettings & { _id: Types.ObjectId };
type UserLite = { _id: Types.ObjectId; fullName: string; email: string; departmentId?: unknown; position?: string };

export interface TimesheetTotals {
  credit: number;
  leaveDays: number;
  absentDays: number;
  lateCount: number;
  lateMinutes: number;
  earlyCount: number;
  missingOut: number;
  offDayCredit: number;
}

/** Số phút sau giờ vào ca thì nhắc người chưa chấm công, sau giờ ra ca thì nhắc người chưa ra ca. */
const REMIND_CHECKIN_AFTER = 15;
const REMIND_CHECKOUT_AFTER = 30;

@Injectable()
export class AttendanceService {
  private readonly logger = new Logger(AttendanceService.name);

  constructor(
    @InjectModel(Attendance.name) private model: Model<Attendance>,
    @InjectModel(AttendanceSettings.name) private settingsModel: Model<AttendanceSettings>,
    @InjectModel(User.name) private userModel: Model<User>,
    @InjectModel(WorkRequest.name) private requestModel: Model<WorkRequest>,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
  ) {}

  /* ---------------- Cấu hình ---------------- */

  async getSettings(): Promise<Settings> {
    const s = await this.settingsModel
      .findOneAndUpdate({ key: 'default' }, { $setOnInsert: { key: 'default' } }, { upsert: true, new: true })
      .lean();
    // Gộp giá trị mặc định: bản ghi tạo từ phiên bản cũ có thể thiếu các trường mới
    const { _id, ...defaults } = new this.settingsModel().toObject();
    void _id;
    return { ...defaults, ...s } as Settings;
  }

  async updateSettings(dto: UpdateAttendanceSettingsDto) {
    const current = await this.getSettings();
    const next = { ...current, ...dto };
    const ws = toMinutes(next.workStart);
    const bs = toMinutes(next.breakStart);
    const be = toMinutes(next.breakEnd);
    const we = toMinutes(next.workEnd);
    if (!(ws < bs && bs <= be && be < we)) {
      throw new BadRequestException('Giờ không hợp lệ: cần giờ vào < bắt đầu nghỉ trưa ≤ kết thúc nghỉ trưa < giờ ra');
    }
    const badIps = (dto.allowedIps ?? []).filter((i) => !isValidIpRule(i.value));
    if (badIps.length) {
      throw new BadRequestException(`IP không hợp lệ: ${badIps.map((i) => i.value).join(', ')}`);
    }
    if (next.enforceIp && !next.allowedIps.length) {
      throw new BadRequestException('Cần khai báo ít nhất một IP văn phòng trước khi bật giới hạn IP');
    }
    const set: Record<string, unknown> = { ...dto };
    if (dto.allowedIps) set.allowedIps = dto.allowedIps.map((i) => ({ value: i.value.trim(), label: i.label?.trim() }));
    if (dto.workDays) set.workDays = [...new Set(dto.workDays)].sort();
    if (dto.holidays) {
      set.holidays = [...new Map(dto.holidays.map((h) => [h.date, h])).values()].sort((a, b) =>
        a.date.localeCompare(b.date),
      );
    }
    return this.settingsModel.findOneAndUpdate({ key: 'default' }, { $set: set }, { new: true }).lean();
  }

  private rules(s: Settings): WorkRules {
    return {
      workStart: s.workStart,
      workEnd: s.workEnd,
      breakStart: s.breakStart,
      breakEnd: s.breakEnd,
      graceMinutes: s.graceMinutes,
      workDays: s.workDays,
      holidays: s.holidays,
    };
  }

  private isRemote(s: Settings, userId: string) {
    return s.remoteUserIds.some((id) => String(id) === userId);
  }

  private isExempt(s: Settings, userId: string) {
    return s.exemptUserIds.some((id) => String(id) === userId);
  }

  ipAllowed(s: Settings, ip: string, userId: string) {
    if (!s.enforceIp || this.isRemote(s, userId)) return true;
    return ipMatches(ip, s.allowedIps.map((i) => i.value));
  }

  /* ---------------- Chấm công ---------------- */

  /** Trạng thái hôm nay của người dùng, dùng cho màn hình chấm công. */
  async today(user: AuthUser, rawIp: string) {
    const s = await this.getSettings();
    const ip = normalizeIp(rawIp);
    const now = new Date();
    const date = vnDateKey(now);
    const [record, leaveDays] = await Promise.all([
      this.model.findOne({ userId: user.sub, date }).lean(),
      this.leaveDays([new Types.ObjectId(user.sub)], date, date),
    ]);
    const result = evaluateDay({
      rules: this.rules(s),
      date,
      checkInAt: record?.checkInAt,
      checkOutAt: record?.checkOutAt,
      onLeave: leaveDays.get(user.sub)?.has(date),
      today: date,
    });
    return {
      date,
      serverTime: now.toISOString(),
      ip,
      ipAllowed: this.ipAllowed(s, ip, user.sub),
      enforceIp: s.enforceIp,
      remote: this.isRemote(s, user.sub),
      exempt: this.isExempt(s, user.sub),
      record,
      result,
      schedule: {
        workStart: s.workStart,
        workEnd: s.workEnd,
        breakStart: s.breakStart,
        breakEnd: s.breakEnd,
        graceMinutes: s.graceMinutes,
      },
    };
  }

  async checkIn(user: AuthUser, rawIp: string) {
    await this.assertCanPunch(user, rawIp);
    const ip = normalizeIp(rawIp);
    const now = new Date();
    const date = vnDateKey(now);
    try {
      // Bộ lọc checkInAt: null + unique (userId, date): đã vào ca rồi thì upsert sẽ lỗi trùng khóa
      return await this.model.findOneAndUpdate(
        { userId: new Types.ObjectId(user.sub), date, checkInAt: null },
        { $set: { checkInAt: now, checkInIp: ip } },
        { upsert: true, new: true },
      );
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e;
      const existing = await this.model.findOne({ userId: user.sub, date }).lean();
      throw new ConflictException(`Bạn đã vào ca hôm nay lúc ${vnTime(existing?.checkInAt)}`);
    }
  }

  async checkOut(user: AuthUser, rawIp: string) {
    await this.assertCanPunch(user, rawIp);
    const now = new Date();
    // Cho phép ra ca nhiều lần: lấy lần cuối cùng
    const r = await this.model.findOneAndUpdate(
      { userId: user.sub, date: vnDateKey(now), checkInAt: { $ne: null } },
      { $set: { checkOutAt: now, checkOutIp: normalizeIp(rawIp) } },
      { new: true },
    );
    if (!r) throw new BadRequestException('Bạn chưa vào ca hôm nay');
    return r;
  }

  private async assertCanPunch(user: AuthUser, rawIp: string) {
    const s = await this.getSettings();
    if (this.isExempt(s, user.sub)) throw new BadRequestException('Tài khoản của bạn không thuộc diện chấm công');
    const ip = normalizeIp(rawIp);
    if (!this.ipAllowed(s, ip, user.sub)) {
      throw new ForbiddenException(
        `Bạn cần kết nối mạng văn phòng để chấm công (IP hiện tại: ${ip || 'không xác định'})`,
      );
    }
    return s;
  }

  /* ---------------- Bảng công ---------------- */

  /** Bảng công tháng của một người (mặc định là chính mình). */
  async monthOf(user: AuthUser, q: MonthQueryDto) {
    const targetId = q.userId ?? user.sub;
    if (targetId !== user.sub) await this.assertCanView(user, targetId);
    const target = await this.userModel.findById(targetId, 'fullName email departmentId position').lean();
    if (!target) throw new NotFoundException('Không tìm thấy người dùng');
    const sheet = await this.buildSheet(q.month, [target as UserLite]);
    const row = sheet.rows[0];
    return { month: q.month, days: sheet.days, standardDays: sheet.standardDays, user: target, cells: row.days, totals: row.totals };
  }

  /** Bảng công tháng theo phòng ban (quản lý: phòng mình; admin/giám đốc: tất cả). */
  async timesheet(user: AuthUser, q: MonthQueryDto) {
    const filter: FilterQuery<User> = { isActive: true };
    if (PRIVILEGED_ROLES.includes(user.role)) {
      if (q.departmentId) filter.departmentId = new Types.ObjectId(q.departmentId);
    } else if (user.role === Role.MANAGER) {
      if (!user.departmentId) throw new ForbiddenException('Bạn chưa thuộc phòng ban nào');
      if (q.departmentId && q.departmentId !== user.departmentId) {
        throw new ForbiddenException('Bạn chỉ xem được bảng công phòng mình');
      }
      filter.departmentId = new Types.ObjectId(user.departmentId);
    } else {
      throw new ForbiddenException('Bạn không có quyền xem bảng công');
    }
    const s = await this.getSettings();
    if (s.exemptUserIds.length) filter._id = { $nin: s.exemptUserIds };
    const users = (await this.userModel
      .find(filter, 'fullName email departmentId position')
      .populate('departmentId', 'name code')
      .sort({ fullName: 1 })
      .lean()) as UserLite[];
    const sheet = await this.buildSheet(q.month, users, s);
    return { month: q.month, ...sheet };
  }

  async exportTimesheet(user: AuthUser, q: MonthQueryDto) {
    const { days, rows } = await this.timesheet(user, q);
    type Row = (typeof rows)[number];
    const dayCols = days.map((d) => ({
      header: `${d.date.slice(8)}/${d.date.slice(5, 7)}`,
      value: (r: Row) => r.days[d.date]?.symbol ?? '',
    }));
    return csvFile<Row>(`bang-cong-${q.month}`, [
      { header: 'Nhân sự', value: (r) => r.user.fullName },
      { header: 'Email', value: (r) => r.user.email },
      { header: 'Phòng ban', value: (r) => (r.user.departmentId as { name?: string } | null)?.name ?? '' },
      ...dayCols,
      { header: 'Tổng công', value: (r) => r.totals.credit },
      { header: 'Nghỉ phép', value: (r) => r.totals.leaveDays },
      { header: 'Vắng không phép', value: (r) => r.totals.absentDays },
      { header: 'Số lần đi muộn', value: (r) => r.totals.lateCount },
      { header: 'Phút đi muộn', value: (r) => r.totals.lateMinutes },
      { header: 'Số lần về sớm', value: (r) => r.totals.earlyCount },
      { header: 'Quên chấm ra', value: (r) => r.totals.missingOut },
      { header: 'Công ngày nghỉ/lễ', value: (r) => r.totals.offDayCredit },
    ], rows);
  }

  private async buildSheet(month: string, users: UserLite[], settings?: Settings) {
    const s = settings ?? (await this.getSettings());
    const rules = this.rules(s);
    const dates = daysOfMonth(month);
    const first = dates[0];
    const last = dates[dates.length - 1];
    const today = vnDateKey(new Date());
    const ids = users.map((u) => u._id);
    const [records, leaves] = await Promise.all([
      this.model.find({ userId: { $in: ids }, date: { $gte: first, $lte: last } }).lean(),
      this.leaveDays(ids, first, last),
    ]);
    const byKey = new Map(records.map((r) => [`${r.userId}|${r.date}`, r]));

    const days = dates.map((date) => {
      const holiday = rules.holidays.find((h) => h.date === date);
      return {
        date,
        weekday: new Date(`${date}T00:00:00Z`).getUTCDay(),
        isWorkday: !holiday && rules.workDays.includes(new Date(`${date}T00:00:00Z`).getUTCDay()),
        holidayName: holiday?.name,
      };
    });
    const standardDays = days.filter((d) => d.isWorkday).length;

    const rows = users.map((u) => {
      const uid = String(u._id);
      const cells: Record<string, DayResult & { checkIn?: string; checkOut?: string; adjusted?: boolean; note?: string }> = {};
      const totals: TimesheetTotals = {
        credit: 0,
        leaveDays: 0,
        absentDays: 0,
        lateCount: 0,
        lateMinutes: 0,
        earlyCount: 0,
        missingOut: 0,
        offDayCredit: 0,
      };
      for (const date of dates) {
        const rec = byKey.get(`${uid}|${date}`);
        const res = evaluateDay({
          rules,
          date,
          checkInAt: rec?.checkInAt,
          checkOutAt: rec?.checkOutAt,
          onLeave: leaves.get(uid)?.has(date),
          today,
        });
        cells[date] = {
          ...res,
          checkIn: vnTime(rec?.checkInAt) || undefined,
          checkOut: vnTime(rec?.checkOutAt) || undefined,
          adjusted: rec?.adjusted || undefined,
          note: rec?.adjustNote || undefined,
        };
        if (res.offDayWork) totals.offDayCredit += res.credit;
        else totals.credit += res.credit;
        if (res.status === 'leave') totals.leaveDays++;
        if (res.status === 'absent') totals.absentDays++;
        if (res.status === 'missing_out') totals.missingOut++;
        if (res.lateMinutes) {
          totals.lateCount++;
          totals.lateMinutes += res.lateMinutes;
        }
        if (res.earlyMinutes) totals.earlyCount++;
      }
      return { user: u, days: cells, totals };
    });
    return { days, standardDays, rows };
  }

  /** Ngày nghỉ phép đã duyệt (theo đơn loại nghỉ phép có fromDate / toDate), theo từng người. */
  private async leaveDays(userIds: Types.ObjectId[], from: string, to: string) {
    const result = new Map<string, Set<string>>();
    if (!userIds.length) return result;
    const leaves = await this.requestModel
      .find(
        {
          type: WorkflowType.LEAVE,
          status: RequestStatus.APPROVED,
          requesterId: { $in: userIds },
          'formData.fromDate': { $exists: true },
        },
        'requesterId formData',
      )
      .lean();
    for (const l of leaves) {
      const start = normalizeDateKey(l.formData?.fromDate);
      const end = normalizeDateKey(l.formData?.toDate) ?? start;
      if (!start || !end || end < from || start > to) continue;
      const set = result.get(String(l.requesterId)) ?? new Set<string>();
      for (let d = start > from ? start : from; d <= end && d <= to; d = nextDay(d)) set.add(d);
      result.set(String(l.requesterId), set);
    }
    return result;
  }

  /* ---------------- Chỉnh sửa (quản trị) ---------------- */

  async adjust(admin: AuthUser, dto: AdjustAttendanceDto) {
    const target = await this.userModel.findById(dto.userId, 'fullName').lean();
    if (!target) throw new NotFoundException('Không tìm thấy người dùng');
    if (!dto.note?.trim()) throw new BadRequestException('Vui lòng nhập lý do chỉnh sửa');
    if (normalizeDateKey(dto.date) !== dto.date) throw new BadRequestException('Ngày không hợp lệ');
    if (dto.date > vnDateKey(new Date())) throw new BadRequestException('Không sửa công cho ngày trong tương lai');

    if (!dto.checkIn && !dto.checkOut) {
      await this.model.deleteOne({ userId: dto.userId, date: dto.date });
      await this.notifyAdjusted(admin, dto, 'Đã xóa dữ liệu chấm công');
      return { deleted: true };
    }
    if (!dto.checkIn) throw new BadRequestException('Cần có giờ vào');
    const checkInAt = vnDateTime(dto.date, dto.checkIn);
    const checkOutAt = dto.checkOut ? vnDateTime(dto.date, dto.checkOut) : null;
    if (checkOutAt && checkOutAt <= checkInAt) throw new BadRequestException('Giờ ra phải sau giờ vào');

    const r = await this.model.findOneAndUpdate(
      { userId: new Types.ObjectId(dto.userId), date: dto.date },
      {
        $set: {
          checkInAt,
          checkOutAt,
          adjusted: true,
          adjustedBy: new Types.ObjectId(admin.sub),
          adjustNote: dto.note.trim(),
        },
      },
      { upsert: true, new: true },
    );
    await this.notifyAdjusted(admin, dto, `Giờ vào ${dto.checkIn}${dto.checkOut ? `, giờ ra ${dto.checkOut}` : ''}`);
    return r;
  }

  private notifyAdjusted(admin: AuthUser, dto: AdjustAttendanceDto, what: string) {
    const [y, m, d] = dto.date.split('-');
    return this.notifications.notify(
      [dto.userId],
      {
        type: 'attendance_adjusted',
        title: `Công ngày ${d}/${m}/${y} đã được điều chỉnh`,
        message: `${what}. Lý do: ${dto.note.trim()}`,
        link: '/attendance',
      },
      admin.sub,
    );
  }

  private async assertCanView(user: AuthUser, targetId: string) {
    if (PRIVILEGED_ROLES.includes(user.role)) return;
    if (user.role === Role.MANAGER && user.departmentId) {
      const t = await this.userModel.findById(targetId, 'departmentId').lean();
      if (t && String(t.departmentId) === user.departmentId) return;
    }
    throw new ForbiddenException('Bạn không có quyền xem công của người này');
  }

  /* ---------------- Nhắc chấm công ---------------- */

  @Cron(CronExpression.EVERY_5_MINUTES, { name: 'attendance-reminders' })
  async remindScheduled() {
    if (!this.config.get<boolean>('reminders.enabled')) return;
    try {
      await this.runReminders();
    } catch (e) {
      this.logger.error(`Lỗi nhắc chấm công: ${(e as Error).message}`);
    }
  }

  /** Nhắc 1 lần/ngày: chưa vào ca sau giờ vào 15 phút, chưa ra ca sau giờ ra 30 phút. */
  async runReminders(now = new Date()) {
    const s = await this.getSettings();
    const date = vnDateKey(now);
    const minutes = vnMinutesOfDay(now);
    const res = evaluateDay({ rules: this.rules(s), date, today: date });
    const isWorkday = res.status !== 'off' && res.status !== 'holiday';
    const out = { checkIn: 0, checkOut: 0 };
    if (!isWorkday) return out;

    if (s.remindCheckIn && minutes >= toMinutes(s.workStart) + REMIND_CHECKIN_AFTER && minutes < toMinutes(s.breakStart)) {
      const claimed = await this.settingsModel.findOneAndUpdate(
        { key: 'default', checkInRemindedOn: { $ne: date } },
        { $set: { checkInRemindedOn: date } },
      );
      if (claimed) {
        const users = await this.userModel.find({ isActive: true, _id: { $nin: s.exemptUserIds } }, '_id').lean();
        const ids = users.map((u) => u._id);
        const [done, leaves] = await Promise.all([
          this.model.distinct('userId', { date, userId: { $in: ids } }),
          this.leaveDays(ids, date, date),
        ]);
        const doneSet = new Set(done.map(String));
        const targets = ids.filter((id) => !doneSet.has(String(id)) && !leaves.get(String(id))?.has(date));
        await this.notifications.notify(targets, {
          type: 'attendance_checkin',
          title: 'Bạn chưa chấm công vào ca hôm nay',
          message: `Giờ vào ca: ${s.workStart}`,
          link: '/attendance',
        });
        out.checkIn = targets.length;
      }
    }

    if (s.remindCheckOut && minutes >= toMinutes(s.workEnd) + REMIND_CHECKOUT_AFTER) {
      const claimed = await this.settingsModel.findOneAndUpdate(
        { key: 'default', checkOutRemindedOn: { $ne: date } },
        { $set: { checkOutRemindedOn: date } },
      );
      if (claimed) {
        const open = await this.model.find({ date, checkInAt: { $ne: null }, checkOutAt: null }, 'userId').lean();
        await this.notifications.notify(
          open.map((r) => r.userId),
          {
            type: 'attendance_checkout',
            title: 'Bạn chưa chấm công ra ca hôm nay',
            message: `Giờ ra ca: ${s.workEnd}. Nếu đã về, hãy báo quản lý để điều chỉnh.`,
            link: '/attendance',
          },
        );
        out.checkOut = open.length;
      }
    }
    return out;
  }
}

function nextDay(dateKey: string) {
  return new Date(Date.parse(`${dateKey}T00:00:00Z`) + 24 * 3600 * 1000).toISOString().slice(0, 10);
}

