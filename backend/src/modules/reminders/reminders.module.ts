import { Controller, HttpCode, Injectable, Logger, Module, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Model, Types } from 'mongoose';
import { formatDateTime } from '../../common/csv';
import { Roles } from '../../common/decorators';
import { RequestStatus, Role, TaskStatus } from '../../common/enums';
import { NotificationsModule, NotificationsService } from '../notifications/notifications.module';
import { Task } from '../tasks/schemas/task.schema';
import { TasksModule } from '../tasks/tasks.module';
import { WorkRequest } from '../workflows/schemas/workflow.schema';
import { WorkflowsModule } from '../workflows/workflows.module';

const OPEN = [TaskStatus.TODO, TaskStatus.IN_PROGRESS, TaskStatus.REVIEW];
const HOUR = 3600 * 1000;
/** Giới hạn số bản ghi xử lý mỗi lượt để tránh một lần chạy quá lâu. */
const BATCH = 500;
const OVERDUE_LOOKBACK_DAYS = 7;

export interface ReminderResult {
  dueSoon: number;
  overdue: number;
  pendingApprovals: number;
}

/**
 * Nhắc việc tự động, chạy mỗi giờ:
 * - Việc sắp đến hạn (trong REMINDER_DUE_SOON_HOURS giờ tới): nhắc người thực hiện.
 * - Việc vừa quá hạn: báo người thực hiện và người giao.
 * - Đơn chờ duyệt quá REMINDER_PENDING_DAYS ngày: nhắc người duyệt hiện tại (lặp lại theo chu kỳ đó).
 *
 * Mỗi bản ghi được "nhận" bằng cập nhật có điều kiện trước khi gửi,
 * nên chạy nhiều instance song song cũng không gửi trùng.
 */
@Injectable()
export class RemindersService {
  private readonly logger = new Logger(RemindersService.name);
  private running = false;

  constructor(
    @InjectModel(Task.name) private taskModel: Model<Task>,
    @InjectModel(WorkRequest.name) private requestModel: Model<WorkRequest>,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR, { name: 'reminders' })
  async scheduled() {
    if (!this.config.get<boolean>('reminders.enabled')) return;
    if (this.running) return;
    this.running = true;
    try {
      const r = await this.runAll();
      if (r.dueSoon || r.overdue || r.pendingApprovals) {
        this.logger.log(
          `Đã nhắc: ${r.dueSoon} việc sắp đến hạn, ${r.overdue} việc quá hạn, ${r.pendingApprovals} đơn chờ duyệt`,
        );
      }
    } catch (e) {
      this.logger.error(`Lỗi khi chạy nhắc việc: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  async runAll(now = new Date()): Promise<ReminderResult> {
    const dueSoon = await this.remindDueSoon(now);
    const overdue = await this.remindOverdue(now);
    const pendingApprovals = await this.remindPendingApprovals(now);
    return { dueSoon, overdue, pendingApprovals };
  }

  async remindDueSoon(now = new Date()): Promise<number> {
    const hours = this.config.get<number>('reminders.dueSoonHours') ?? 24;
    const until = new Date(now.getTime() + hours * HOUR);
    const candidates = await this.taskModel
      .find(
        {
          status: { $in: OPEN },
          assigneeId: { $ne: null },
          dueDate: { $gt: now, $lte: until },
          dueSoonNotifiedAt: null,
        },
        '_id',
      )
      .limit(BATCH)
      .lean();
    let sent = 0;
    for (const { _id } of candidates) {
      const task = await this.claimTask(_id, 'dueSoonNotifiedAt', now);
      if (!task) continue;
      await this.notifications.notify([task.assigneeId], {
        type: 'task_due_soon',
        title: `Sắp đến hạn: ${task.title}`,
        message: `Hạn chót ${formatDateTime(task.dueDate)}`,
        link: `/tasks/${task._id}`,
      });
      sent++;
    }
    return sent;
  }

  async remindOverdue(now = new Date()): Promise<number> {
    const candidates = await this.taskModel
      .find(
        {
          status: { $in: OPEN },
          // Chỉ cảnh báo việc mới quá hạn gần đây, tránh dồn hàng loạt thông báo cho việc tồn đọng lâu
          dueDate: { $lte: now, $gte: new Date(now.getTime() - OVERDUE_LOOKBACK_DAYS * 24 * HOUR) },
          overdueNotifiedAt: null,
        },
        '_id',
      )
      .limit(BATCH)
      .lean();
    let sent = 0;
    for (const { _id } of candidates) {
      const task = await this.claimTask(_id, 'overdueNotifiedAt', now);
      if (!task) continue;
      await this.notifications.notify([task.assigneeId, task.reporterId], {
        type: 'task_overdue',
        title: `Quá hạn: ${task.title}`,
        message: `Hạn chót ${formatDateTime(task.dueDate)}`,
        link: `/tasks/${task._id}`,
      });
      sent++;
    }
    return sent;
  }

  async remindPendingApprovals(now = new Date()): Promise<number> {
    const days = this.config.get<number>('reminders.pendingApprovalDays') ?? 2;
    const cutoff = new Date(now.getTime() - days * 24 * HOUR);
    const stale = {
      status: RequestStatus.PENDING,
      $or: [
        { lastReminderAt: { $lte: cutoff } },
        { lastReminderAt: null, updatedAt: { $lte: cutoff } },
      ],
    };
    const candidates = await this.requestModel.find(stale, '_id').limit(BATCH).lean();
    let sent = 0;
    for (const { _id } of candidates) {
      // timestamps: false để không làm thay đổi updatedAt (mốc tính thời gian chờ)
      const r = await this.requestModel.findOneAndUpdate(
        { _id, ...stale },
        { $set: { lastReminderAt: now } },
        { new: true, timestamps: false },
      );
      if (!r || !r.currentApproverIds.length) continue;
      await this.notifications.notify(r.currentApproverIds, {
        type: 'request_reminder',
        title: `Nhắc duyệt: đơn ${r.code} đang chờ bạn xử lý`,
        message: r.title,
        link: `/requests/${r._id}`,
      });
      sent++;
    }
    return sent;
  }

  private claimTask(id: Types.ObjectId, field: 'dueSoonNotifiedAt' | 'overdueNotifiedAt', now: Date) {
    return this.taskModel
      .findOneAndUpdate(
        { _id: id, [field]: null, status: { $in: OPEN } },
        { $set: { [field]: now } },
        { new: true, timestamps: false, projection: 'title dueDate assigneeId reporterId' },
      )
      .lean();
  }
}

@ApiTags('Reminders')
@ApiBearerAuth()
@Controller('reminders')
export class RemindersController {
  constructor(private readonly service: RemindersService) {}

  /** Chạy nhắc việc ngay (không chờ lịch mỗi giờ). */
  @Post('run')
  @Roles(Role.ADMIN)
  @HttpCode(200)
  run() {
    return this.service.runAll();
  }
}

@Module({
  imports: [TasksModule, WorkflowsModule, NotificationsModule],
  controllers: [RemindersController],
  providers: [RemindersService],
})
export class RemindersModule {}
