/**
 * Test e2e chạy với MongoDB thật, dùng database riêng (mặc định work_mgmt_e2e) và xóa sạch sau khi chạy.
 *   MONGODB_URI_E2E=mongodb://localhost:27017/work_mgmt_e2e npm run test:e2e
 */
process.env.MONGODB_URI = process.env.MONGODB_URI_E2E ?? 'mongodb://localhost:27017/work_mgmt_e2e';
process.env.JWT_ACCESS_SECRET ??= 'e2e_access_secret_at_least_32_characters__';
process.env.JWT_REFRESH_SECRET ??= 'e2e_refresh_secret_at_least_32_characters_';
process.env.REMINDERS_ENABLED = 'false'; // không để cron chạy chen vào test

import { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Connection } from 'mongoose';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { Role } from '../src/common/enums';
import { MailInput, MailService } from '../src/modules/mail/mail.module';
import { UsersService } from '../src/modules/users/users.service';

describe('API (e2e)', () => {
  let app: INestApplication;
  let conn: Connection;
  const sentMails: MailInput[] = [];
  let adminToken = '';
  let staffToken = '';
  let staffId = '';

  const login = async (email: string, password: string) => {
    return request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password });
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({ enabled: true, send: async (m: MailInput) => (sentMails.push(m), true) })
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    conn = app.get<Connection>(getConnectionToken());
    await conn.dropDatabase();

    const users = app.get(UsersService);
    await users.create({ email: 'admin@e2e.test', password: 'Admin@123', fullName: 'Admin', role: Role.ADMIN });
    const staff = await users.create({ email: 'staff@e2e.test', password: 'User@123', fullName: 'Nhân viên', role: Role.STAFF });
    staffId = staff.id;
    adminToken = (await login('admin@e2e.test', 'Admin@123')).body.accessToken;
    staffToken = (await login('staff@e2e.test', 'User@123')).body.accessToken;
  });

  afterAll(async () => {
    await conn?.dropDatabase();
    await app?.close();
  });

  const http_ = () => request(app.getHttpServer());

  it('GET /health báo kết nối database', async () => {
    const res = await http_().get('/api/v1/health').expect(200);
    expect(res.body).toMatchObject({ status: 'ok', database: 'connected' });
  });

  describe('quên / đặt lại mật khẩu', () => {
    it('email không tồn tại vẫn trả 200 và không gửi mail', async () => {
      sentMails.length = 0;
      await http_().post('/api/v1/auth/forgot-password').send({ email: 'none@e2e.test' }).expect(200);
      expect(sentMails).toHaveLength(0);
    });

    it('đặt lại bằng link trong email, token chỉ dùng được một lần', async () => {
      sentMails.length = 0;
      await http_().post('/api/v1/auth/forgot-password').send({ email: 'staff@e2e.test' }).expect(200);
      const token = /token=([a-f0-9]{64})/.exec(sentMails[0].text)![1];

      await http_()
        .post('/api/v1/auth/reset-password')
        .send({ token, newPassword: 'Moi@12345' })
        .expect(200);
      await http_()
        .post('/api/v1/auth/reset-password')
        .send({ token, newPassword: 'Khac@12345' })
        .expect(400);

      expect((await login('staff@e2e.test', 'User@123')).status).toBe(401);
      const ok = await login('staff@e2e.test', 'Moi@12345');
      expect(ok.status).toBe(200);
      staffToken = ok.body.accessToken;
    });

    it('admin cấp mật khẩu tạm: bật mustChangePassword, đổi mật khẩu thì tắt', async () => {
      await http_()
        .post(`/api/v1/users/${staffId}/reset-password`)
        .set('Authorization', `Bearer ${staffToken}`)
        .expect(403);
      const res = await http_()
        .post(`/api/v1/users/${staffId}/reset-password`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      const temp = res.body.temporaryPassword as string;
      expect(temp).toHaveLength(12);

      const logged = await login('staff@e2e.test', temp);
      expect(logged.body.user.mustChangePassword).toBe(true);
      await http_()
        .patch('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${logged.body.accessToken}`)
        .send({ currentPassword: temp, newPassword: 'User@123' })
        .expect(200);
      const again = await login('staff@e2e.test', 'User@123');
      expect(again.body.user.mustChangePassword).toBe(false);
      staffToken = again.body.accessToken;
    });
  });

  describe('xuất CSV', () => {
    it('cần đăng nhập', async () => {
      await http_().get('/api/v1/tasks/export').expect(401);
    });

    it('trả file CSV có BOM và tên file theo ngày', async () => {
      const res = await http_()
        .get('/api/v1/tasks/export')
        .set('Authorization', `Bearer ${adminToken}`)
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks).toString('utf8')));
        })
        .expect(200);
      expect(res.headers['content-type']).toContain('text/csv');
      expect(res.headers['content-disposition']).toMatch(/attachment; filename="cong-viec-\d{8}\.csv"/);
      expect((res.body as string).charCodeAt(0)).toBe(0xfeff);
      expect(res.body as string).toContain('Công việc,Trạng thái');
    });

    it.each(['/requests/export', '/assets/export', '/reports/overdue/export', '/reports/workload/export'])(
      '%s trả 200',
      async (path) => {
        await http_().get('/api/v1' + path).set('Authorization', `Bearer ${adminToken}`).expect(200);
      },
    );
  });

  it('chỉ admin được chạy nhắc việc thủ công', async () => {
    await http_().post('/api/v1/reminders/run').set('Authorization', `Bearer ${staffToken}`).expect(403);
    const res = await http_()
      .post('/api/v1/reminders/run')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(res.body).toEqual({ dueSoon: 0, overdue: 0, pendingApprovals: 0 });
  });

  it('thông báo: xóa của người khác trả 404', async () => {
    await http_()
      .delete('/api/v1/notifications/000000000000000000000001')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(404);
    const res = await http_()
      .delete('/api/v1/notifications/read')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(res.body).toEqual({ deleted: 0 });
  });

  describe('chấm công theo IP', () => {
    const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

    it('bật giới hạn IP cần có ít nhất một IP, IP sai định dạng bị từ chối', async () => {
      await http_().patch('/api/v1/attendance/settings').set(auth(staffToken)).send({ enforceIp: true }).expect(403);
      await http_().patch('/api/v1/attendance/settings').set(auth(adminToken)).send({ enforceIp: true }).expect(400);
      const bad = await http_()
        .patch('/api/v1/attendance/settings')
        .set(auth(adminToken))
        .send({ allowedIps: [{ value: '10.0.0.0/33' }] })
        .expect(400);
      expect(bad.body.message).toContain('10.0.0.0/33');
      await http_()
        .patch('/api/v1/attendance/settings')
        .set(auth(adminToken))
        .send({ workStart: '13:00', breakStart: '12:00' })
        .expect(400);
    });

    it('ngoài mạng văn phòng thì không chấm được', async () => {
      await http_()
        .patch('/api/v1/attendance/settings')
        .set(auth(adminToken))
        .send({ enforceIp: true, allowedIps: [{ value: '203.0.113.0/24', label: 'VP' }] })
        .expect(200);
      const today = await http_().get('/api/v1/attendance/today').set(auth(staffToken)).expect(200);
      expect(today.body).toMatchObject({ enforceIp: true, ipAllowed: false, ip: '127.0.0.1' });
      const res = await http_().post('/api/v1/attendance/check-in').set(auth(staffToken)).expect(403);
      expect(res.body.message).toContain('127.0.0.1');
    });

    it('nhân sự làm từ xa được chấm ở bất kỳ đâu', async () => {
      await http_()
        .patch('/api/v1/attendance/settings')
        .set(auth(adminToken))
        .send({ remoteUserIds: [staffId] })
        .expect(200);
      const today = await http_().get('/api/v1/attendance/today').set(auth(staffToken)).expect(200);
      expect(today.body).toMatchObject({ remote: true, ipAllowed: true });
      await http_()
        .patch('/api/v1/attendance/settings')
        .set(auth(adminToken))
        .send({ remoteUserIds: [] })
        .expect(200);
    });

    it('trong mạng văn phòng: vào ca 1 lần, ra ca được nhiều lần', async () => {
      await http_()
        .patch('/api/v1/attendance/settings')
        .set(auth(adminToken))
        .send({ allowedIps: [{ value: '127.0.0.1', label: 'Local' }, { value: '::1' }] })
        .expect(200);
      await http_().post('/api/v1/attendance/check-out').set(auth(staffToken)).expect(400);
      const ci = await http_().post('/api/v1/attendance/check-in').set(auth(staffToken)).expect(200);
      expect(ci.body).toMatchObject({ checkInIp: '127.0.0.1' });
      const dup = await http_().post('/api/v1/attendance/check-in').set(auth(staffToken)).expect(409);
      expect(dup.body.message).toContain('Bạn đã vào ca hôm nay');
      await http_().post('/api/v1/attendance/check-out').set(auth(staffToken)).expect(200);
      const co = await http_().post('/api/v1/attendance/check-out').set(auth(staffToken)).expect(200);
      expect(co.body.checkOutAt).toBeTruthy();
    });

    it('bảng công: nhân viên xem được công mình, không xem được bảng công chung', async () => {
      const month = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 7);
      const me = await http_().get(`/api/v1/attendance/month?month=${month}`).set(auth(staffToken)).expect(200);
      expect(me.body.days.length).toBeGreaterThanOrEqual(28);
      expect(me.body.totals).toBeDefined();
      await http_().get(`/api/v1/attendance/timesheet?month=${month}`).set(auth(staffToken)).expect(403);
      const sheet = await http_().get(`/api/v1/attendance/timesheet?month=${month}`).set(auth(adminToken)).expect(200);
      expect(sheet.body.rows.map((r: { user: { email: string } }) => r.user.email)).toContain('staff@e2e.test');
      const csv = await http_().get(`/api/v1/attendance/timesheet/export?month=${month}`).set(auth(adminToken)).expect(200);
      expect(csv.headers['content-disposition']).toContain(`bang-cong-${month}`);
    });

    it('admin sửa công phải có lý do và người được sửa nhận thông báo', async () => {
      const body = { userId: staffId, date: '2026-12-01', checkIn: '08:00', checkOut: '17:00', note: '' };
      await http_().put('/api/v1/attendance/records').set(auth(adminToken)).send(body).expect(400);
      await http_().put('/api/v1/attendance/records').set(auth(staffToken)).send({ ...body, note: 'x' }).expect(403);
      await http_()
        .put('/api/v1/attendance/records')
        .set(auth(adminToken))
        .send({ ...body, checkOut: '07:00', note: 'Quên chấm' })
        .expect(400);
      const ok = await http_()
        .put('/api/v1/attendance/records')
        .set(auth(adminToken))
        .send({ ...body, note: 'Quên chấm' })
        .expect(200);
      expect(ok.body).toMatchObject({ adjusted: true, adjustNote: 'Quên chấm' });
      const noti = await http_().get('/api/v1/notifications').set(auth(staffToken)).expect(200);
      const items = noti.body.data ?? noti.body.items ?? noti.body;
      expect(items.some((n: { type: string }) => n.type === 'attendance_adjusted')).toBe(true);
    });
  });
});
