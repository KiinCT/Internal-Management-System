/** Nhãn tiếng Việt dùng khi xuất file (khớp với frontend/src/app/core/labels.ts). */
export const TASK_STATUS_LABELS: Record<string, string> = {
  todo: 'Cần làm',
  in_progress: 'Đang làm',
  review: 'Chờ duyệt',
  done: 'Hoàn thành',
  cancelled: 'Đã hủy',
};

export const PRIORITY_LABELS: Record<string, string> = {
  low: 'Thấp',
  medium: 'Trung bình',
  high: 'Cao',
  urgent: 'Khẩn cấp',
};

export const REQUEST_STATUS_LABELS: Record<string, string> = {
  pending: 'Chờ duyệt',
  approved: 'Đã duyệt',
  rejected: 'Từ chối',
  cancelled: 'Đã hủy',
};

export const WORKFLOW_TYPE_LABELS: Record<string, string> = {
  leave: 'Nghỉ phép',
  purchase: 'Mua sắm',
  advance: 'Tạm ứng',
  general: 'Chung',
};

export const ASSET_STATUS_LABELS: Record<string, string> = {
  available: 'Sẵn sàng',
  in_use: 'Đang sử dụng',
  maintenance: 'Bảo trì',
  retired: 'Thanh lý',
};

export function label(map: Record<string, string>, key?: string | null) {
  return key ? map[key] ?? key : '';
}
