import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Model, Types } from 'mongoose';
import { AuthUser } from '../../common/decorators';
import { Role } from '../../common/enums';
import { mockQuery, oid } from '../../test-utils/mock-model';
import { NotificationsService } from '../notifications/notifications.module';
import { Booking, Resource } from './booking.schema';
import { BookingsService } from './bookings.service';

const HOUR = 3600 * 1000;
const owner: AuthUser = { sub: oid(1), email: 'a@demo.com', role: Role.STAFF };
const other: AuthUser = { sub: oid(2), email: 'b@demo.com', role: Role.STAFF };
const admin: AuthUser = { sub: oid(3), email: 'c@demo.com', role: Role.ADMIN };

function makeBooking(overrides: Partial<Record<string, unknown>> = {}) {
  const start = new Date(Date.now() + 24 * HOUR);
  const b: Record<string, unknown> = {
    _id: new Types.ObjectId(oid(100)),
    resourceId: new Types.ObjectId(oid(50)),
    title: 'Họp tuần',
    start,
    end: new Date(start.getTime() + HOUR),
    bookedBy: new Types.ObjectId(oid(1)),
    attendeeIds: [new Types.ObjectId(oid(7))],
    ...overrides,
  };
  b.set = jest.fn((v: Record<string, unknown>) => {
    Object.assign(b, v);
    if (v.attendeeIds) b.attendeeIds = (v.attendeeIds as string[]).map((x) => new Types.ObjectId(x));
  });
  b.save = jest.fn().mockResolvedValue(b);
  b.deleteOne = jest.fn().mockResolvedValue(undefined);
  return b;
}

describe('BookingsService', () => {
  let bookingModel: { findById: jest.Mock; findOne: jest.Mock };
  let resourceModel: { findById: jest.Mock };
  let notifications: { notify: jest.Mock };
  let service: BookingsService;

  beforeEach(() => {
    bookingModel = { findById: jest.fn(), findOne: jest.fn().mockReturnValue(mockQuery(null)) };
    resourceModel = { findById: jest.fn().mockResolvedValue({ name: 'Phòng A', isActive: true }) };
    notifications = { notify: jest.fn().mockResolvedValue(undefined) };
    service = new BookingsService(
      resourceModel as unknown as Model<Resource>,
      bookingModel as unknown as Model<Booking>,
      notifications as unknown as NotificationsService,
    );
  });

  describe('sửa lịch', () => {
    it('người khác không được sửa', async () => {
      bookingModel.findById.mockResolvedValue(makeBooking());
      await expect(service.update(other, oid(100), { title: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('admin được sửa lịch của người khác', async () => {
      bookingModel.findById.mockResolvedValue(makeBooking());
      await expect(service.update(admin, oid(100), { title: 'Đổi tên' })).resolves.toBeDefined();
    });

    it('không sửa lịch đã kết thúc', async () => {
      const past = new Date(Date.now() - 2 * HOUR);
      bookingModel.findById.mockResolvedValue(makeBooking({ start: past, end: new Date(past.getTime() + HOUR) }));
      await expect(service.update(owner, oid(100), { title: 'x' })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('giờ kết thúc phải sau giờ bắt đầu', async () => {
      const b = makeBooking();
      bookingModel.findById.mockResolvedValue(b);
      await expect(
        service.update(owner, oid(100), { end: new Date((b.start as Date).getTime() - HOUR).toISOString() }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('kiểm tra trùng lịch nhưng loại trừ chính lịch đang sửa', async () => {
      const b = makeBooking();
      bookingModel.findById.mockResolvedValue(b);
      const newStart = new Date((b.start as Date).getTime() + 2 * HOUR);
      await service.update(owner, oid(100), {
        start: newStart.toISOString(),
        end: new Date(newStart.getTime() + HOUR).toISOString(),
      });
      const filter = bookingModel.findOne.mock.calls[0][0];
      expect(filter._id).toEqual({ $ne: b._id });
      expect(String(filter.resourceId)).toBe(oid(50));
      expect(filter.start.$lt).toEqual(new Date(newStart.getTime() + HOUR));
      expect(filter.end.$gt).toEqual(newStart);
    });

    it('trùng với lịch khác thì báo xung đột', async () => {
      bookingModel.findById.mockResolvedValue(makeBooking());
      bookingModel.findOne.mockReturnValue(mockQuery({ title: 'Họp khác', bookedBy: { fullName: 'B' } }));
      await expect(service.update(owner, oid(100), { title: 'x' })).rejects.toBeInstanceOf(ConflictException);
    });

    it('mời người mới và báo người cũ khi đổi giờ', async () => {
      const b = makeBooking();
      bookingModel.findById.mockResolvedValue(b);
      const newStart = new Date((b.start as Date).getTime() + 3 * HOUR);
      await service.update(owner, oid(100), {
        start: newStart.toISOString(),
        end: new Date(newStart.getTime() + HOUR).toISOString(),
        attendeeIds: [oid(7), oid(8)],
      });
      const calls = notifications.notify.mock.calls;
      const invite = calls.find((c) => c[1].type === 'booking_invite');
      const changed = calls.find((c) => c[1].type === 'booking_updated');
      expect(invite?.[0]).toEqual([oid(8)]);
      expect(changed?.[0]).toEqual([oid(7)]);
    });

    it('chỉ đổi tiêu đề thì không gửi thông báo thay đổi', async () => {
      bookingModel.findById.mockResolvedValue(makeBooking());
      await service.update(owner, oid(100), { title: 'Họp tuần (sửa)' });
      expect(notifications.notify.mock.calls.find((c) => c[1].type === 'booking_updated')).toBeUndefined();
    });
  });

  describe('hủy lịch', () => {
    it('báo cho người tham dự khi hủy lịch sắp tới', async () => {
      const b = makeBooking();
      bookingModel.findById.mockResolvedValue(b);
      await service.remove(owner, oid(100));
      expect(b.deleteOne).toHaveBeenCalled();
      expect(notifications.notify.mock.calls[0][1].type).toBe('booking_cancelled');
    });

    it('người khác không được hủy', async () => {
      bookingModel.findById.mockResolvedValue(makeBooking());
      await expect(service.remove(other, oid(100))).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});
