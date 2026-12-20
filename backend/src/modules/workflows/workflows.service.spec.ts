import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { Model, Types } from 'mongoose';
import { AuthUser } from '../../common/decorators';
import { ApproverType, RequestStatus, Role } from '../../common/enums';
import { mockQuery, oid } from '../../test-utils/mock-model';
import { NotificationsService } from '../notifications/notifications.module';
import { User } from '../users/schemas/user.schema';
import { StepStatus, WorkflowTemplate, WorkRequest } from './schemas/workflow.schema';
import { WorkflowsService } from './workflows.service';

const id = (n: number) => new Types.ObjectId(oid(n));
const requester: AuthUser = { sub: oid(1), email: 'nv@demo.com', role: Role.STAFF };
const manager: AuthUser = { sub: oid(2), email: 'ql@demo.com', role: Role.MANAGER };
const director: AuthUser = { sub: oid(3), email: 'gd@demo.com', role: Role.DIRECTOR };

/** Đơn 2 bước: quản lý (oid 2) -> giám đốc (oid 3). */
function pendingRequest(currentStep = 0) {
  const steps = [
    { order: 1, name: 'Quản lý', approverIds: [id(2)], status: currentStep === 0 ? StepStatus.PENDING : StepStatus.APPROVED },
    { order: 2, name: 'Giám đốc', approverIds: [id(3)], status: currentStep === 1 ? StepStatus.PENDING : StepStatus.WAITING },
  ];
  return {
    _id: id(100),
    id: oid(100),
    code: 'REQ-1',
    title: 'Mua laptop',
    status: RequestStatus.PENDING,
    requesterId: id(1),
    currentStep,
    currentApproverIds: steps[currentStep].approverIds,
    steps,
    toObject() {
      return { steps: this.steps.map((s) => ({ ...s })) };
    },
  };
}

describe('WorkflowsService', () => {
  let templateModel: { findById: jest.Mock; deleteOne: jest.Mock; create: jest.Mock };
  let requestModel: {
    findById: jest.Mock;
    findOneAndUpdate: jest.Mock;
    countDocuments: jest.Mock;
    create: jest.Mock;
  };
  let userModel: { findById: jest.Mock; find: jest.Mock };
  let notifications: { notify: jest.Mock };
  let service: WorkflowsService;

  beforeEach(() => {
    templateModel = { findById: jest.fn(), deleteOne: jest.fn(), create: jest.fn() };
    requestModel = {
      findById: jest.fn(),
      findOneAndUpdate: jest.fn(),
      countDocuments: jest.fn(),
      create: jest.fn((doc) => Promise.resolve({ ...doc, id: oid(100) })),
    };
    userModel = { findById: jest.fn(), find: jest.fn() };
    notifications = { notify: jest.fn().mockResolvedValue(undefined) };
    service = new WorkflowsService(
      templateModel as unknown as Model<WorkflowTemplate>,
      requestModel as unknown as Model<WorkRequest>,
      userModel as unknown as Model<User>,
      notifications as unknown as NotificationsService,
    );
  });

  describe('duyệt đơn', () => {
    it('duyệt bước 1 chuyển sang bước 2 và báo người duyệt tiếp theo', async () => {
      requestModel.findById.mockResolvedValue(pendingRequest(0));
      requestModel.findOneAndUpdate.mockImplementation((_f, u) =>
        Promise.resolve({ ...pendingRequest(1), ...u.$set }),
      );
      await service.approve(manager, oid(100), 'Đồng ý');

      const [filter, update] = requestModel.findOneAndUpdate.mock.calls[0];
      // Cập nhật có điều kiện chống xử lý trùng
      expect(filter).toMatchObject({ status: 'pending', currentStep: 0 });
      expect(String(filter.currentApproverIds)).toBe(oid(2));
      expect(update.$set.currentStep).toBe(1);
      expect(update.$set.status).toBe('pending');
      expect(update.$set.steps[0]).toMatchObject({ status: 'approved', comment: 'Đồng ý' });
      expect(update.$set.steps[1].status).toBe('pending');
      expect(update.$set.currentApproverIds.map(String)).toEqual([oid(3)]);
      expect(notifications.notify.mock.calls[0][1].type).toBe('request_pending');
    });

    it('duyệt bước cuối thì đơn hoàn tất và báo người tạo', async () => {
      requestModel.findById.mockResolvedValue(pendingRequest(1));
      requestModel.findOneAndUpdate.mockImplementation((_f, u) =>
        Promise.resolve({ ...pendingRequest(1), ...u.$set }),
      );
      await service.approve(director, oid(100));
      const update = requestModel.findOneAndUpdate.mock.calls[0][1];
      expect(update.$set).toMatchObject({ status: 'approved', currentStep: -1, currentApproverIds: [] });
      expect(update.$set.completedAt).toBeInstanceOf(Date);
      expect(notifications.notify.mock.calls[0][1].type).toBe('request_approved');
      expect(String(notifications.notify.mock.calls[0][0][0])).toBe(oid(1));
    });

    it('người không phải người duyệt bước hiện tại bị chặn', async () => {
      requestModel.findById.mockResolvedValue(pendingRequest(0));
      await expect(service.approve(director, oid(100))).rejects.toBeInstanceOf(ForbiddenException);
      expect(requestModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('đơn đã xử lý thì không duyệt được nữa', async () => {
      requestModel.findById.mockResolvedValue({ ...pendingRequest(0), status: RequestStatus.APPROVED });
      await expect(service.approve(manager, oid(100))).rejects.toBeInstanceOf(BadRequestException);
    });

    it('hai người xử lý cùng lúc: người sau nhận lỗi xung đột', async () => {
      requestModel.findById.mockResolvedValue(pendingRequest(0));
      requestModel.findOneAndUpdate.mockResolvedValue(null);
      await expect(service.approve(manager, oid(100))).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('từ chối đơn', () => {
    it('bắt buộc nhập lý do', async () => {
      await expect(service.reject(manager, oid(100), '  ')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('từ chối kết thúc đơn và báo người tạo kèm lý do', async () => {
      requestModel.findById.mockResolvedValue(pendingRequest(0));
      requestModel.findOneAndUpdate.mockImplementation((_f, u) =>
        Promise.resolve({ ...pendingRequest(0), ...u.$set }),
      );
      await service.reject(manager, oid(100), 'Vượt ngân sách');
      const update = requestModel.findOneAndUpdate.mock.calls[0][1];
      expect(update.$set).toMatchObject({ status: 'rejected', currentStep: -1 });
      expect(update.$set.steps[0]).toMatchObject({ status: 'rejected', comment: 'Vượt ngân sách' });
      expect(notifications.notify.mock.calls[0][1]).toMatchObject({
        type: 'request_rejected',
        message: 'Vượt ngân sách',
      });
    });
  });

  describe('tạo đơn', () => {
    const template = {
      _id: id(60),
      name: 'Mua sắm',
      type: 'purchase',
      isActive: true,
      formFields: [{ key: 'amount', label: 'Số tiền', type: 'number', required: true, options: [] }],
      steps: [
        { order: 1, name: 'Quản lý', approverType: ApproverType.MANAGER },
        { order: 2, name: 'Giám đốc', approverType: ApproverType.ROLE, approverRole: Role.DIRECTOR, minAmount: 10_000_000 },
      ],
    };

    beforeEach(() => {
      templateModel.findById.mockResolvedValue(template);
      userModel.findById.mockResolvedValue({ managerId: id(2), departmentId: null });
      userModel.find.mockImplementation((filter) => {
        if (filter.role === Role.DIRECTOR) return mockQuery([{ _id: id(3) }]);
        // Lọc user active: trả lại đúng danh sách được hỏi
        return mockQuery((filter._id.$in as Types.ObjectId[]).map((x) => ({ _id: x })));
      });
    });

    it('số tiền nhỏ hơn ngưỡng thì bỏ qua bước giám đốc', async () => {
      await service.createRequest(requester, { templateId: oid(60), title: 'Mua chuột', formData: { amount: '500000' } });
      const doc = requestModel.create.mock.calls[0][0];
      expect(doc.formData.amount).toBe(500000);
      expect(doc.steps.map((s: { status: string }) => s.status)).toEqual(['pending', 'skipped']);
      expect(doc.currentApproverIds.map(String)).toEqual([oid(2)]);
    });

    it('số tiền từ ngưỡng trở lên thì cần cả giám đốc duyệt', async () => {
      await service.createRequest(requester, { templateId: oid(60), title: 'Mua laptop', formData: { amount: 25_000_000 } });
      const doc = requestModel.create.mock.calls[0][0];
      expect(doc.steps.map((s: { status: string }) => s.status)).toEqual(['pending', 'waiting']);
    });

    it('thiếu trường bắt buộc thì báo lỗi', async () => {
      await expect(
        service.createRequest(requester, { templateId: oid(60), title: 'x', formData: {} }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('không tự duyệt đơn của chính mình', async () => {
      // Người tạo là giám đốc: bước theo vai trò giám đốc phải loại chính họ ra
      userModel.findById.mockResolvedValue({ managerId: id(2), departmentId: null });
      await service.createRequest(director, { templateId: oid(60), title: 'Mua server', formData: { amount: 50_000_000 } });
      const doc = requestModel.create.mock.calls[0][0];
      expect(doc.steps[1].status).toBe('skipped');
      expect(doc.steps[1].approverIds).toEqual([]);
    });

    it('mẫu đã ngừng sử dụng thì không tạo được đơn', async () => {
      templateModel.findById.mockResolvedValue({ ...template, isActive: false });
      await expect(
        service.createRequest(requester, { templateId: oid(60), title: 'x', formData: { amount: 1 } }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('xóa mẫu quy trình', () => {
    it('mẫu đã có đơn thì không cho xóa', async () => {
      templateModel.findById.mockResolvedValue({ _id: id(60) });
      requestModel.countDocuments.mockResolvedValue(3);
      await expect(service.removeTemplate(oid(60))).rejects.toBeInstanceOf(ConflictException);
      expect(templateModel.deleteOne).not.toHaveBeenCalled();
    });

    it('mẫu chưa có đơn thì xóa được', async () => {
      templateModel.findById.mockResolvedValue({ _id: id(60) });
      requestModel.countDocuments.mockResolvedValue(0);
      await expect(service.removeTemplate(oid(60))).resolves.toEqual({ deleted: true });
      expect(templateModel.deleteOne).toHaveBeenCalledWith({ _id: oid(60) });
    });
  });
});
