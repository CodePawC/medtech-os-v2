/** adapters 公开入口：业务模块只能经此调用外部能力（S1 仅骨架，不装 livekit/minio SDK）。 */

export interface AdapterHealth {
  readonly name: string;
  readonly configured: boolean;
}

/** S1：外部适配器均未接入；返回未配置状态，调用方据此降级。 */
export function adapterStatus(): readonly AdapterHealth[] {
  return [
    { name: 'livekit', configured: false },
    { name: 'minio', configured: false },
    { name: 'notification', configured: false },
    { name: 'pda-api', configured: false },
  ];
}
