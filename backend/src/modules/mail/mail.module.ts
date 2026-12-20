import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';

export interface MailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/**
 * Gửi email qua SMTP. Khi chưa cấu hình SMTP_HOST (môi trường dev),
 * nội dung email chỉ được ghi ra log để có thể thử các luồng như quên mật khẩu.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: nodemailer.Transporter | null;
  private readonly from: string;

  constructor(config: ConfigService) {
    const host = config.get<string>('mail.host');
    this.from = config.get<string>('mail.from') ?? 'WMS <no-reply@localhost>';
    this.transporter = host
      ? nodemailer.createTransport({
          host,
          port: config.get<number>('mail.port'),
          secure: config.get<boolean>('mail.secure'),
          auth: config.get<string>('mail.user')
            ? { user: config.get<string>('mail.user'), pass: config.get<string>('mail.pass') }
            : undefined,
        })
      : null;
  }

  get enabled() {
    return !!this.transporter;
  }

  /** Không ném lỗi ra ngoài: gửi mail thất bại không được làm hỏng nghiệp vụ chính. */
  async send(input: MailInput): Promise<boolean> {
    if (!this.transporter) {
      this.logger.warn(`[SMTP chưa cấu hình] To: ${input.to} | ${input.subject}\n${input.text}`);
      return false;
    }
    try {
      await this.transporter.sendMail({ from: this.from, ...input });
      return true;
    } catch (e) {
      this.logger.error(`Gửi email tới ${input.to} thất bại: ${(e as Error).message}`);
      return false;
    }
  }
}

@Global()
@Module({
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
