/** 集成测试用附件内容魔数构造器（H-1 魔数校验：合法内容 = 魔数头 + 任意负载）。 */

export const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
export const PDF_MAGIC = Buffer.from('%PDF-', 'latin1');
export const WEBP_MAGIC = Buffer.from('RIFF\x10\x00\x00\x00WEBP', 'latin1');

export const pngContent = (text: string | Buffer): Buffer => Buffer.concat([PNG_MAGIC, Buffer.isBuffer(text) ? text : Buffer.from(text)]);
export const jpegContent = (text: string | Buffer): Buffer => Buffer.concat([JPEG_MAGIC, Buffer.isBuffer(text) ? text : Buffer.from(text)]);
export const pdfContent = (text: string | Buffer): Buffer => Buffer.concat([PDF_MAGIC, Buffer.isBuffer(text) ? text : Buffer.from(text)]);
export const webpContent = (text: string | Buffer): Buffer => Buffer.concat([WEBP_MAGIC, Buffer.isBuffer(text) ? text : Buffer.from(text)]);
