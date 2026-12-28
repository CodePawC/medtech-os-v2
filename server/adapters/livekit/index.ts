/** LiveKit 适配器公开入口（S1 占位）：只暴露 token/webhook/Egress 接口形状，S5 接入实现。 */

export interface LiveKitTokenRequest {
  readonly roomName: string;
  readonly identity: string;
  readonly canPublishAudio: boolean;
  readonly canPublishVideo: boolean;
}

export interface LiveKitAdapter {
  readonly configured: boolean;
  createToken(req: LiveKitTokenRequest): Promise<string>;
}

export const livekitAdapter: LiveKitAdapter = {
  configured: false,
  async createToken(): Promise<string> {
    throw new Error('LIVEKIT_NOT_CONFIGURED');
  },
};
