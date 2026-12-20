import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model, Types } from 'mongoose';
import { formatDateTime } from '../../common/csv';
import { AuthUser } from '../../common/decorators';
import { PRIVILEGED_ROLES } from '../../common/enums';
import { NotificationsService } from '../notifications/notifications.module';
import {
  Booking,
  CreateBookingDto,
  CreateResourceDto,
  QueryBookingDto,
  Resource,
  UpdateBookingDto,
  UpdateResourceDto,
} from './booking.schema';

const MAX_RANGE_MS = 92 * 24 * 3600 * 1000;

@Injectable()
export class BookingsService {
  constructor(
    @InjectModel(Resource.name) private resourceModel: Model<Resource>,
    @InjectModel(Booking.name) private bookingModel: Model<Booking>,
    private readonly notifications: NotificationsService,
  ) {}

  listResources(all = false) {
    return this.resourceModel.find(all ? {} : { isActive: true }).sort({ name: 1 }).lean();
  }

  createResource(dto: CreateResourceDto) {
    return this.resourceModel.create(dto);
  }

  async updateResource(id: string, dto: UpdateResourceDto) {
    const r = await this.resourceModel.findByIdAndUpdate(id, dto, { new: true, runValidators: true });
    if (!r) throw new NotFoundException('Không tìm thấy tài nguyên');
    return r;
  }

  list(q: QueryBookingDto) {
    const from = new Date(q.from);
    const to = new Date(q.to);
    if (from >= to) throw new BadRequestException('Khoảng thời gian không hợp lệ');
    if (to.getTime() - from.getTime() > MAX_RANGE_MS) {
      throw new BadRequestException('Khoảng thời gian tối đa 3 tháng');
    }
    const filter: FilterQuery<Booking> = { start: { $lt: to }, end: { $gt: from } };
    if (q.resourceId) filter.resourceId = new Types.ObjectId(q.resourceId);
    return this.bookingModel
      .find(filter)
      .sort({ start: 1 })
      .populate('resourceId', 'name location')
      .populate('bookedBy', 'fullName email')
      .lean();
  }

  async create(user: AuthUser, dto: CreateBookingDto) {
    const start = new Date(dto.start);
    const end = new Date(dto.end);
    if (start >= end) throw new BadRequestException('Thời gian kết thúc phải sau thời gian bắt đầu');
    if (end < new Date()) throw new BadRequestException('Không thể đặt lịch trong quá khứ');
    const resource = await this.resourceModel.findOne({ _id: dto.resourceId, isActive: true });
    if (!resource) throw new NotFoundException('Không tìm thấy phòng/tài nguyên');

    await this.assertNoConflict(dto.resourceId, start, end);
    const booking = await this.bookingModel.create({ ...dto, start, end, bookedBy: user.sub });
    await this.notifications.notify(
      dto.attendeeIds ?? [],
      {
        type: 'booking_invite',
        title: `Mời họp: ${dto.title} tại ${resource.name}`,
        message: formatDateTime(start),
        link: '/bookings',
      },
      user.sub,
    );
    return booking;
  }

  /** Sửa lịch: chỉ người đặt (hoặc admin/giám đốc), lịch chưa kết thúc, không trùng lịch khác. */
  async update(user: AuthUser, id: string, dto: UpdateBookingDto) {
    const b = await this.getOwned(user, id, 'Chỉ người đặt mới được sửa lịch');
    if (b.end < new Date()) throw new BadRequestException('Không thể sửa lịch đã kết thúc');
    const start = dto.start ? new Date(dto.start) : b.start;
    const end = dto.end ? new Date(dto.end) : b.end;
    const resourceId = dto.resourceId ?? String(b.resourceId);
    if (start >= end) throw new BadRequestException('Thời gian kết thúc phải sau thời gian bắt đầu');
    if (end < new Date()) throw new BadRequestException('Không thể dời lịch về quá khứ');
    const resource = await this.resourceModel.findById(resourceId);
    if (!resource) throw new NotFoundException('Không tìm thấy phòng/tài nguyên');
    if (resourceId !== String(b.resourceId) && !resource.isActive) {
      throw new BadRequestException('Phòng/tài nguyên đã ngừng sử dụng');
    }
    await this.assertNoConflict(resourceId, start, end, b._id);

    const prevAttendees = new Set(b.attendeeIds.map(String));
    const timeChanged = start.getTime() !== b.start.getTime() || end.getTime() !== b.end.getTime();
    const resourceChanged = resourceId !== String(b.resourceId);
    b.set({ ...dto, start, end, resourceId });
    await b.save();

    const current = b.attendeeIds.map(String);
    const added = current.filter((x) => !prevAttendees.has(x));
    const kept = current.filter((x) => prevAttendees.has(x));
    const when = formatDateTime(start);
    await this.notifications.notify(
      added,
      { type: 'booking_invite', title: `Mời họp: ${b.title} tại ${resource.name}`, message: when, link: '/bookings' },
      user.sub,
    );
    if (timeChanged || resourceChanged) {
      // Báo người đã được mời trước đó khi lịch đổi giờ hoặc đổi phòng
      await this.notifications.notify(
        kept,
        { type: 'booking_updated', title: `Lịch họp thay đổi: ${b.title} tại ${resource.name}`, message: when, link: '/bookings' },
        user.sub,
      );
    }
    return b;
  }

  async remove(user: AuthUser, id: string) {
    const b = await this.getOwned(user, id, 'Chỉ người đặt mới được hủy lịch');
    await b.deleteOne();
    if (b.end > new Date()) {
      await this.notifications.notify(
        b.attendeeIds,
        { type: 'booking_cancelled', title: `Đã hủy lịch họp: ${b.title}`, message: formatDateTime(b.start), link: '/bookings' },
        user.sub,
      );
    }
    return { deleted: true };
  }

  private async getOwned(user: AuthUser, id: string, message: string) {
    const b = await this.bookingModel.findById(id);
    if (!b) throw new NotFoundException('Không tìm thấy lịch đặt');
    if (String(b.bookedBy) !== user.sub && !PRIVILEGED_ROLES.includes(user.role)) {
      throw new ForbiddenException(message);
    }
    return b;
  }

  /** [s1,e1) và [s2,e2) trùng nhau khi s1 < e2 && e1 > s2. */
  private async assertNoConflict(resourceId: string, start: Date, end: Date, excludeId?: Types.ObjectId) {
    const filter: FilterQuery<Booking> = { resourceId, start: { $lt: end }, end: { $gt: start } };
    if (excludeId) filter._id = { $ne: excludeId };
    const conflict = await this.bookingModel.findOne(filter).populate('bookedBy', 'fullName');
    if (conflict) {
      const who = (conflict.bookedBy as unknown as { fullName?: string })?.fullName ?? '';
      throw new ConflictException(`Trùng lịch với "${conflict.title}" (${who})`);
    }
  }
}
