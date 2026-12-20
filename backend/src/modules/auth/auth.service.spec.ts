import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { MailService } from '../mail/mail.module';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';

describe('AuthService - quên / đặt lại mật khẩu', () => {
  let users: jest.Mocked<Partial<UsersService>>;
  let mail: { send: jest.Mock };
  let service: AuthService;

  beforeEach(() => {
    users = {
      findByEmailWithSecrets: jest.fn(),
      setPasswordResetToken: jest.fn().mockResolvedValue(undefined),
      findByResetTokenHash: jest.fn(),
      setPassword: jest.fn().mockResolvedValue(undefined),
    };
    mail = { send: jest.fn().mockResolvedValue(true) };
    const config = { get: (k: string) => (k === 'appUrl' ? 'https://wms.example.com' : undefined) };
    service = new AuthService(
      users as unknown as UsersService,
      {} as JwtService,
      config as unknown as ConfigService,
      mail as unknown as MailService,
    );
  });

  it('email không tồn tại: vẫn trả success và không gửi mail', async () => {
    (users.findByEmailWithSecrets as jest.Mock).mockResolvedValue(null);
    await expect(service.forgotPassword('none@demo.com')).resolves.toEqual({ success: true });
    expect(mail.send).not.toHaveBeenCalled();
    expect(users.setPasswordResetToken).not.toHaveBeenCalled();
  });

  it('tài khoản bị khóa: không gửi mail', async () => {
    (users.findByEmailWithSecrets as jest.Mock).mockResolvedValue({ id: 'u1', isActive: false });
    await service.forgotPassword('locked@demo.com');
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('email hợp lệ: lưu hash của token, gửi link chứa token gốc, hết hạn sau 30 phút', async () => {
    (users.findByEmailWithSecrets as jest.Mock).mockResolvedValue({
      id: 'u1',
      email: 'dev1@demo.com',
      fullName: 'Dev 1',
      isActive: true,
    });
    const before = Date.now();
    await service.forgotPassword('dev1@demo.com');

    const [userId, tokenHash, expires] = (users.setPasswordResetToken as jest.Mock).mock.calls[0];
    expect(userId).toBe('u1');
    const sent = mail.send.mock.calls[0][0];
    expect(sent.to).toBe('dev1@demo.com');
    const token = /reset-password\?token=([a-f0-9]{64})/.exec(sent.text)?.[1];
    expect(token).toBeDefined();
    expect(sent.text).toContain('https://wms.example.com/reset-password?token=');
    // Chỉ lưu hash, không lưu token gốc
    expect(tokenHash).toBe(AuthService.hashToken(token!));
    expect(tokenHash).not.toBe(token);
    const ttl = (expires as Date).getTime() - before;
    expect(ttl).toBeGreaterThan(29 * 60 * 1000);
    expect(ttl).toBeLessThanOrEqual(30 * 60 * 1000 + 1000);
  });

  it('token sai hoặc hết hạn: báo lỗi', async () => {
    (users.findByResetTokenHash as jest.Mock).mockResolvedValue(null);
    await expect(
      service.resetPassword({ token: 'a'.repeat(64), newPassword: 'Moi@1234' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(users.setPassword).not.toHaveBeenCalled();
  });

  it('token đúng: tra cứu bằng hash và đặt mật khẩu mới đã băm', async () => {
    const token = 'b'.repeat(64);
    (users.findByResetTokenHash as jest.Mock).mockResolvedValue({ id: 'u1' });
    await expect(service.resetPassword({ token, newPassword: 'Moi@1234' })).resolves.toEqual({
      success: true,
    });
    expect(users.findByResetTokenHash).toHaveBeenCalledWith(AuthService.hashToken(token));
    const [id, hash] = (users.setPassword as jest.Mock).mock.calls[0];
    expect(id).toBe('u1');
    await expect(bcrypt.compare('Moi@1234', hash)).resolves.toBe(true);
  });
});
