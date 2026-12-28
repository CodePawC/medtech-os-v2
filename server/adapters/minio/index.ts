/** MinIO 适配器公开入口（S1 占位）：预签名上传/下载接口形状，S3 附件模块接入。 */

export interface MinioAdapter {
  readonly configured: boolean;
  presignPut(objectKey: string, expiresSeconds: number): Promise<string>;
  presignGet(objectKey: string, expiresSeconds: number): Promise<string>;
}

export const minioAdapter: MinioAdapter = {
  configured: false,
  async presignPut(): Promise<string> {
    throw new Error('MINIO_NOT_CONFIGURED');
  },
  async presignGet(): Promise<string> {
    throw new Error('MINIO_NOT_CONFIGURED');
  },
};
