import { Injectable, Logger } from '@nestjs/common';

export const OTP_SENDER = Symbol('campaign.otpSender');

export interface OtpSender {
  send(input: { identifier: string; code: string; requestId: string }): Promise<void>;
}

@Injectable()
export class DevOtpSender implements OtpSender {
  private readonly logger = new Logger(DevOtpSender.name);

  async send({ requestId }: { requestId: string }) {
    this.logger.log(`requestId=${requestId} Đã mô phỏng gửi OTP. Dùng mã DEV_OTP_CODE.`);
  }
}
