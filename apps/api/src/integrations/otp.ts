import { Logger } from '@nestjs/common';
import { APP_NAME } from '@campaign/shared';
import { createTransport, type Transporter } from 'nodemailer';
import type { Config } from '../core/config';

export const OTP_SENDER = Symbol('campaign.otpSender');

export interface OtpSender {
  /** Where codes can go. A phone number needs an SMS service, which there is none of yet. */
  readonly channels: { email: boolean; phone: boolean };
  /** Set when nothing is sent and every code is this one. */
  readonly fixedCode?: string;
  send(input: { identifier: string; code: string; minutes: number; requestId: string }): Promise<void>;
}

/** A developer's machine and the tests: one fixed code, nothing leaves the server. */
class FixedOtpSender implements OtpSender {
  readonly channels = { email: true, phone: true };
  private readonly logger = new Logger('OtpSender');

  constructor(readonly fixedCode: string) {}

  async send({ requestId }: { requestId: string }) {
    this.logger.log(`requestId=${requestId} Đã mô phỏng gửi OTP. Dùng mã DEV_OTP_CODE.`);
  }
}

export function otpEmail(code: string, minutes: number) {
  return {
    subject: `${code} là mã đăng nhập ${APP_NAME} của bạn`,
    text: `Mã đăng nhập của bạn: ${code}\n\nMã dùng được trong ${minutes} phút và chỉ dùng một lần. Đừng gửi mã này cho ai.\n\nNếu bạn không yêu cầu mã, hãy bỏ qua email này.\n\n${APP_NAME}`,
    html: `<!doctype html><html lang="vi"><body style="margin:0;padding:24px;font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#111">
<p style="margin:0 0 8px">Mã đăng nhập của bạn:</p>
<p style="margin:0 0 16px;font-size:30px;font-weight:700;letter-spacing:6px">${code}</p>
<p style="margin:0 0 16px">Mã dùng được trong ${minutes} phút và chỉ dùng một lần. Đừng gửi mã này cho ai.</p>
<p style="margin:0;color:#666">Nếu bạn không yêu cầu mã, hãy bỏ qua email này.<br>${APP_NAME}</p>
</body></html>`,
  };
}

/** Any provider's SMTP server. */
class SmtpOtpSender implements OtpSender {
  readonly channels = { email: true, phone: false };
  private readonly logger = new Logger('OtpSender');
  private readonly transport: Transporter;

  constructor(private readonly config: Config) {
    this.transport = createTransport({
      host: config.SMTP_HOST, port: config.SMTP_PORT,
      secure: config.SMTP_SECURITY === 'tls',
      requireTLS: config.SMTP_SECURITY === 'starttls',
      ignoreTLS: config.SMTP_SECURITY === 'none',
      auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASSWORD } : undefined,
      // Someone is waiting on the sign-in screen: give up well before the web server does.
      connectionTimeout: 8_000, greetingTimeout: 8_000, socketTimeout: 15_000,
    });
  }

  async send({ identifier, code, minutes, requestId }: { identifier: string; code: string; minutes: number; requestId: string }) {
    try {
      await this.transport.sendMail({ from: { name: APP_NAME, address: this.config.MAIL_FROM! }, to: { name: '', address: identifier }, ...otpEmail(code, minutes) });
    } catch (error) {
      // The mail server's reply can repeat the address, so only its codes are logged.
      const { code: reason, responseCode } = error as { code?: string; responseCode?: number };
      this.logger.error(`requestId=${requestId} Không gửi được email mã đăng nhập: ${reason ?? 'lỗi'} ${responseCode ?? ''}`.trim());
      throw error;
    }
  }
}

export function createOtpSender(config: Config): OtpSender {
  if (config.SMTP_HOST) return new SmtpOtpSender(config);
  // loadConfig refuses this already; a second lock, because a fixed code in production opens every account.
  if (config.NODE_ENV === 'production' || !config.DEV_OTP_CODE) throw new Error('Chưa cấu hình SMTP để gửi mã đăng nhập.');
  return new FixedOtpSender(config.DEV_OTP_CODE);
}
