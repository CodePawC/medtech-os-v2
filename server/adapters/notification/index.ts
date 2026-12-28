/** 通知适配器公开入口（S1 占位）：站内通知/联动投递，S3 通知模块接入。 */

export interface NotificationMessage {
  readonly recipientId: string;
  readonly title: string;
  readonly body: string;
}

export interface NotificationAdapter {
  readonly configured: boolean;
  send(msg: NotificationMessage): Promise<void>;
}

export const notificationAdapter: NotificationAdapter = {
  configured: false,
  async send(): Promise<void> {
    throw new Error('NOTIFICATION_NOT_CONFIGURED');
  },
};
