import { ConfigService } from '@nestjs/config';
import { Model } from 'mongoose';
import { mockQuery, oid } from '../../test-utils/mock-model';
import { NotificationsService } from '../notifications/notifications.module';
import { Task } from '../tasks/schemas/task.schema';
import { WorkRequest } from '../workflows/schemas/workflow.schema';
import { RemindersService } from './reminders.module';

describe('RemindersService', () => {
  const now = new Date('2026-12-20T03:00:00Z');
  let taskModel: { find: jest.Mock; findOneAndUpdate: jest.Mock };
  let requestModel: { find: jest.Mock; findOneAndUpdate: jest.Mock };
  let notifications: { notify: jest.Mock };
  let service: RemindersService;

  beforeEach(() => {
    taskModel = { find: jest.fn(), findOneAndUpdate: jest.fn() };
    requestModel = { find: jest.fn(), findOneAndUpdate: jest.fn() };
    notifications = { notify: jest.fn().mockResolvedValue(undefined) };
    const cfg: Record<string, unknown> = {
      'reminders.enabled': true,
      'reminders.dueSoonHours': 24,
      'reminders.pendingApprovalDays': 2,
    };
    service = new RemindersService(
      taskModel as unknown as Model<Task>,
      requestModel as unknown as Model<WorkRequest>,
      notifications as unknown as NotificationsService,
      { get: (k: string) => cfg[k] } as ConfigService,
    );
  });

  describe('việc sắp đến hạn', () => {
    it('lọc đúng khoảng thời gian và chỉ việc chưa nhắc, có người thực hiện', async () => {
      taskModel.find.mockReturnValue(mockQuery([]));
      await service.remindDueSoon(now);
      const filter = taskModel.find.mock.calls[0][0];
      expect(filter.dueSoonNotifiedAt).toBeNull();
      expect(filter.assigneeId).toEqual({ $ne: null });
      expect(filter.status.$in).toEqual(['todo', 'in_progress', 'review']);
      expect(filter.dueDate.$gt).toEqual(now);
      expect(filter.dueDate.$lte).toEqual(new Date(now.getTime() + 24 * 3600 * 1000));
    });

    it('gửi cho người thực hiện của các việc nhận được, bỏ qua việc đã bị instance khác nhận', async () => {
      taskModel.find.mockReturnValue(mockQuery([{ _id: oid(1) }, { _id: oid(2) }]));
      taskModel.findOneAndUpdate
        .mockReturnValueOnce(
          mockQuery({ _id: oid(1), title: 'Viết báo cáo', assigneeId: oid(10), dueDate: now }),
        )
        .mockReturnValueOnce(mockQuery(null));

      await expect(service.remindDueSoon(now)).resolves.toBe(1);
      // Nhận bằng cập nhật có điều kiện field == null
      expect(taskModel.findOneAndUpdate.mock.calls[0][0]).toMatchObject({
        _id: oid(1),
        dueSoonNotifiedAt: null,
      });
      expect(taskModel.findOneAndUpdate.mock.calls[0][2]).toMatchObject({ timestamps: false });
      expect(notifications.notify).toHaveBeenCalledTimes(1);
      const [to, input] = notifications.notify.mock.calls[0];
      expect(to).toEqual([oid(10)]);
      expect(input).toMatchObject({ type: 'task_due_soon', link: `/tasks/${oid(1)}` });
    });
  });

  describe('việc quá hạn', () => {
    it('chỉ xét việc quá hạn trong 7 ngày gần đây, báo cả người thực hiện và người giao', async () => {
      taskModel.find.mockReturnValue(mockQuery([{ _id: oid(3) }]));
      taskModel.findOneAndUpdate.mockReturnValue(
        mockQuery({ _id: oid(3), title: 'Sửa lỗi', assigneeId: oid(10), reporterId: oid(11), dueDate: now }),
      );
      await expect(service.remindOverdue(now)).resolves.toBe(1);
      const filter = taskModel.find.mock.calls[0][0];
      expect(filter.overdueNotifiedAt).toBeNull();
      expect(filter.dueDate.$lte).toEqual(now);
      expect(filter.dueDate.$gte).toEqual(new Date(now.getTime() - 7 * 24 * 3600 * 1000));
      expect(notifications.notify.mock.calls[0][0]).toEqual([oid(10), oid(11)]);
      expect(notifications.notify.mock.calls[0][1].type).toBe('task_overdue');
    });
  });

  describe('đơn chờ duyệt quá lâu', () => {
    it('nhắc người duyệt hiện tại và không đổi updatedAt', async () => {
      requestModel.find.mockReturnValue(mockQuery([{ _id: oid(5) }]));
      requestModel.findOneAndUpdate.mockResolvedValue({
        _id: oid(5),
        code: 'REQ-1',
        title: 'Mua laptop',
        currentApproverIds: [oid(20), oid(21)],
      });
      await expect(service.remindPendingApprovals(now)).resolves.toBe(1);

      const cutoff = new Date(now.getTime() - 2 * 24 * 3600 * 1000);
      const filter = requestModel.find.mock.calls[0][0];
      expect(filter.status).toBe('pending');
      expect(filter.$or).toEqual([
        { lastReminderAt: { $lte: cutoff } },
        { lastReminderAt: null, updatedAt: { $lte: cutoff } },
      ]);
      expect(requestModel.findOneAndUpdate.mock.calls[0][1]).toEqual({ $set: { lastReminderAt: now } });
      expect(requestModel.findOneAndUpdate.mock.calls[0][2]).toMatchObject({ timestamps: false });
      expect(notifications.notify).toHaveBeenCalledWith(
        [oid(20), oid(21)],
        expect.objectContaining({ type: 'request_reminder', link: `/requests/${oid(5)}` }),
      );
    });
  });

  it('không chạy khi REMINDERS_ENABLED=false', async () => {
    const off = new RemindersService(
      taskModel as unknown as Model<Task>,
      requestModel as unknown as Model<WorkRequest>,
      notifications as unknown as NotificationsService,
      { get: () => false } as unknown as ConfigService,
    );
    await off.scheduled();
    expect(taskModel.find).not.toHaveBeenCalled();
  });
});
