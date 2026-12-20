export default () => ({
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: parseInt(process.env.PORT ?? '3000', 10),
  apiPrefix: process.env.API_PREFIX ?? 'api/v1',
  /**
   * Giá trị 'trust proxy' của Express, để lấy đúng IP người dùng khi chạy sau nginx / load balancer
   * (vd: 'loopback', '1', '10.0.0.0/8'). Để trống khi backend nhận kết nối trực tiếp.
   */
  trustProxy: process.env.TRUST_PROXY ?? '',
  corsOrigin: (process.env.CORS_ORIGIN ?? 'http://localhost:4200').split(','),
  mongodbUri:
    process.env.MONGODB_URI ?? 'mongodb://localhost:27017/work_mgmt',
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET,
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN ?? '15m',
    refreshSecret: process.env.JWT_REFRESH_SECRET,
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? '7d',
  },
  /** URL frontend, dùng để tạo link trong email (vd: link đặt lại mật khẩu). */
  appUrl: (process.env.APP_URL ?? 'http://localhost:4200').replace(/\/+$/, ''),
  mail: {
    host: process.env.SMTP_HOST ?? '',
    port: parseInt(process.env.SMTP_PORT ?? '587', 10),
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER ?? '',
    pass: process.env.SMTP_PASS ?? '',
    from: process.env.MAIL_FROM ?? 'WMS <no-reply@localhost>',
  },
  reminders: {
    enabled: process.env.REMINDERS_ENABLED !== 'false',
    dueSoonHours: parseInt(process.env.REMINDER_DUE_SOON_HOURS ?? '24', 10),
    pendingApprovalDays: parseInt(process.env.REMINDER_PENDING_DAYS ?? '2', 10),
  },
  upload: {
    dir: process.env.UPLOAD_DIR ?? 'uploads',
    maxFileSizeMb: parseInt(process.env.MAX_FILE_SIZE_MB ?? '10', 10),
  },
});

/** Kiểm tra biến môi trường bắt buộc khi khởi động. */
export function validateEnv(config: Record<string, unknown>) {
  const required = ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'];
  const missing = required.filter((k) => !config[k]);
  if (missing.length) {
    throw new Error(`Thiếu biến môi trường: ${missing.join(', ')}`);
  }
  return config;
}
