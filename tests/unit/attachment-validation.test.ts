/**
 * 附件校验纯函数单元测试（S3-e）：MIME 白名单 / 大小上限 / 文件名净化 / 路径穿越防护 /
 * owner 归属 / 存储键生成 / Content-Disposition 响应头。不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import {
  ATTACHMENT_FILENAME_MAX,
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MIME_WHITELIST,
  ATTACHMENT_OWNER_TYPES,
  ATTACHMENT_STORAGE_KEY_MAX,
  buildStorageKey,
  detectAttachmentMime,
  formatContentDisposition,
  isAllowedContentType,
  isSafeStorageKey,
  isValidOwnerId,
  normalizeContentType,
  sanitizeFilename,
  sha256OfBuffer,
  validateAttachmentContent,
  validateAttachmentInput,
} from '../../server/shared/attachment-validation.js';
import { ERROR_CODES } from '../../server/shared/errors.js';

describe('attachment-validation：MIME 白名单与归一化', () => {
  it('白名单为 JPEG/PNG/WebP/PDF', () => {
    expect([...ATTACHMENT_MIME_WHITELIST]).toEqual(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
  });

  it('normalizeContentType 去参数、小写、去空白；非法输入返回空串', () => {
    expect(normalizeContentType('Image/PNG; charset=binary')).toBe('image/png');
    expect(normalizeContentType('  APPLICATION/PDF  ')).toBe('application/pdf');
    expect(normalizeContentType('text/html')).toBe('text/html');
    expect(normalizeContentType(null)).toBe('');
    expect(normalizeContentType(undefined)).toBe('');
    expect(normalizeContentType('')).toBe('');
  });

  it('isAllowedContentType 仅接受白名单（含带参数形式）', () => {
    for (const m of ATTACHMENT_MIME_WHITELIST) expect(isAllowedContentType(m)).toBe(true);
    expect(isAllowedContentType('image/png; charset=utf-8')).toBe(true);
    for (const bad of ['text/html', 'application/javascript', 'image/svg+xml', 'application/octet-stream', 'image/gif', '', null, undefined]) {
      expect(isAllowedContentType(bad), String(bad)).toBe(false);
    }
  });
});

describe('attachment-validation：文件名净化与路径穿越防护', () => {
  it('剥离路径（../、..\\、绝对路径）仅保留 basename', () => {
    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFilename('..\\..\\windows\\win.ini')).toBe('win.ini');
    expect(sanitizeFilename('/var/log/secret.pdf')).toBe('secret.pdf');
    expect(sanitizeFilename('C:\\Users\\x\\report.png')).toBe('report.png');
    expect(sanitizeFilename('a/b/c/photo.jpg')).toBe('photo.jpg');
  });

  it('去除控制字符与响应头注入字符，替换 <>:"|?* 为下划线', () => {
    expect(sanitizeFilename('evil\r\nX-Injected: 1.png')).toBe('evilX-Injected_ 1.png');
    expect(sanitizeFilename('a<b>c"d|e?f*g.png')).toBe('a_b_c_d_e_f_g.png');
    expect(sanitizeFilename('nul\u0000byte.pdf')).toBe('nulbyte.pdf');
  });

  it('折叠连续点并去除首尾点/空白；无效文件名返回空串', () => {
    expect(sanitizeFilename('...hidden...name.png')).toBe('hidden.name.png');
    expect(sanitizeFilename('  report.pdf  ')).toBe('report.pdf');
    expect(sanitizeFilename('...')).toBe('');
    expect(sanitizeFilename('   ')).toBe('');
    expect(sanitizeFilename('')).toBe('');
    expect(sanitizeFilename('\u0000\u0001')).toBe('');
  });

  it('NFKC 归一化全角字符与特殊符号', () => {
    expect(sanitizeFilename('影像科报告．pdf')).toBe('影像科报告.pdf');
    expect(sanitizeFilename('ｐｈｏｔｏ．ｐｎｇ')).toBe('photo.png');
  });

  it('超长文件名保留扩展名截断到 255 字符', () => {
    const long = `${'a'.repeat(400)}.pdf`;
    const out = sanitizeFilename(long);
    expect(out.length).toBe(ATTACHMENT_FILENAME_MAX);
    expect(out.endsWith('.pdf')).toBe(true);
    const noExt = sanitizeFilename('b'.repeat(400));
    expect(noExt.length).toBe(ATTACHMENT_FILENAME_MAX);
  });

  it('保留中文与常规字符', () => {
    expect(sanitizeFilename('2026年设备验收单 (最终版).pdf')).toBe('2026年设备验收单 (最终版).pdf');
  });
});

describe('attachment-validation：owner 归属、存储键与 Content-Disposition', () => {
  it('isValidOwnerId 校验格式与长度', () => {
    expect(isValidOwnerId('APR-00000000000000000000')).toBe(true);
    expect(isValidOwnerId('general')).toBe(true);
    expect(isValidOwnerId('EQ-123')).toBe(true);
    expect(isValidOwnerId('a.b:c-d_e')).toBe(true);
    expect(isValidOwnerId('')).toBe(false);
    expect(isValidOwnerId('  ')).toBe(false);
    expect(isValidOwnerId('../etc')).toBe(false);
    expect(isValidOwnerId('a/b')).toBe(false);
    expect(isValidOwnerId('x'.repeat(129))).toBe(false);
    expect(isValidOwnerId('-leading')).toBe(false);
    expect(isValidOwnerId('a b')).toBe(false);
  });

  it('isSafeStorageKey 拒绝路径穿越/反斜杠/控制字符/前后空白/超长', () => {
    expect(isSafeStorageKey('attachments/ATT-abc123/abc123-photo.png')).toBe(true);
    for (const bad of [
      '../secret',
      'attachments/../x',
      'attachments/./x',
      'attachments//x',
      '/attachments/x',
      'attachments\\x',
      'attachments/x\n',
      ' attachments/x',
      'attachments/x ',
      '',
      'a'.repeat(ATTACHMENT_STORAGE_KEY_MAX + 1),
    ]) {
      expect(isSafeStorageKey(bad), JSON.stringify(bad)).toBe(false);
    }
    expect(isSafeStorageKey('a'.repeat(ATTACHMENT_STORAGE_KEY_MAX))).toBe(true);
  });

  it('buildStorageKey 服务端生成：attachments/<ATT-id>/<hash16>-<净化文件名>，不含用户可控目录', () => {
    const hash = sha256OfBuffer(Buffer.from('hello'));
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    const key = buildStorageKey('ATT-abcdef1234567890abcd', hash, '../../evil name.png');
    expect(key).toBe(`attachments/ATT-abcdef1234567890abcd/${hash.slice(0, 16)}-evil name.png`);
    expect(isSafeStorageKey(key)).toBe(true);
    expect(key).not.toContain('..');
  });

  it('formatContentDisposition：attachment + ASCII 回退 + RFC 5987 UTF-8', () => {
    expect(formatContentDisposition('report.pdf')).toBe(`attachment; filename="report.pdf"; filename*=UTF-8''report.pdf`);
    const cn = formatContentDisposition('验收报告.pdf');
    expect(cn.startsWith('attachment; filename="')).toBe(true);
    expect(cn).toContain(`filename*=UTF-8''${encodeURIComponent('验收报告.pdf')}`);
    expect(cn).not.toContain('\r');
    expect(cn).not.toContain('\n');
    // 引号/换行被净化，无法注入额外响应头
    const injected = formatContentDisposition('a"\r\nX-Evil: 1.pdf');
    expect(injected).not.toMatch(/[\r\n]/);
    expect(injected.match(/"/g)?.length).toBe(2);
    expect(formatContentDisposition('')).toBe(`attachment; filename="file"; filename*=UTF-8''file`);
  });
});

describe('attachment-validation：内容魔数识别与 MIME 一致性（H-1）', () => {
  const samples: Array<[string, Buffer]> = [
    ['image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])],
    ['image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])],
    ['image/webp', Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 ', 'latin1')],
    ['application/pdf', Buffer.from('%PDF-1.7\n%âãÏÓ')],
  ];

  it('detectAttachmentMime 识别 JPEG/PNG/WebP/PDF 四类魔数；未知/过短/错位返回 null', () => {
    for (const [mime, buf] of samples) expect(detectAttachmentMime(buf), mime).toBe(mime);
    // 过短或签名不完整
    expect(detectAttachmentMime(Buffer.alloc(0))).toBeNull();
    expect(detectAttachmentMime(Buffer.from([0xff, 0xd8]))).toBeNull();
    expect(detectAttachmentMime(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(detectAttachmentMime(Buffer.from('RIFF1234WEB', 'latin1'))).toBeNull(); // 缺 P
    expect(detectAttachmentMime(Buffer.from('RIFF1234WAVE', 'latin1'))).toBeNull(); // WAVE 非 WEBP
    expect(detectAttachmentMime(Buffer.from('RIFF', 'latin1'))).toBeNull();
    expect(detectAttachmentMime(Buffer.from('%PDF', 'latin1'))).toBeNull(); // 缺 -
    expect(detectAttachmentMime(Buffer.from('GIF89a'))).toBeNull();
    expect(detectAttachmentMime(Buffer.from('<html><script>alert(1)</script>'))).toBeNull();
    expect(detectAttachmentMime(Buffer.from('PK\x03\x04zip', 'latin1'))).toBeNull();
  });

  it('validateAttachmentContent：内容与声明 MIME 一致通过；不一致或不可识别 → ATTACHMENT_TYPE_NOT_ALLOWED（field=file）', () => {
    for (const [mime, buf] of samples) {
      expect(validateAttachmentContent(buf, mime)).toBeNull();
      // 带参数声明同样归一化后比较
      expect(validateAttachmentContent(buf, `${mime}; charset=binary`)).toBeNull();
    }
    // 交叉不匹配（PNG 冒充 PDF / PDF 冒充 PNG / JPEG 冒充 WebP / WebP 冒充 JPEG）
    for (const [mime, buf] of samples) {
      for (const [other, _] of samples) {
        if (other === mime) continue;
        const f = validateAttachmentContent(buf, other);
        expect(f, `${mime} as ${other}`).not.toBeNull();
        expect(f?.code).toBe(ERROR_CODES.ATTACHMENT_TYPE_NOT_ALLOWED);
        expect(f?.field).toBe('file');
      }
    }
    // 非白名单内容（HTML/脚本/空）即使声明白名单也拒绝
    for (const content of ['', '<html><script>alert(1)</script>', 'plain text', 'GIF89a......']) {
      const f = validateAttachmentContent(Buffer.from(content), 'image/png');
      expect(f, JSON.stringify(content)).not.toBeNull();
      expect(f?.code).toBe(ERROR_CODES.ATTACHMENT_TYPE_NOT_ALLOWED);
    }
  });
});

describe('attachment-validation：validateAttachmentInput 统一校验', () => {
  const base = { filename: 'photo.png', contentType: 'image/png', sizeBytes: 1024 } as const;

  it('合法输入归一化：默认 general 归属 ownerId=general、sha256 可空', () => {
    const r = validateAttachmentInput(base);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toEqual({
      filename: 'photo.png',
      contentType: 'image/png',
      sizeBytes: 1024,
      ownerType: 'general',
      ownerId: 'general',
      sha256: null,
    });
    expect([...ATTACHMENT_OWNER_TYPES]).toEqual(['general', 'approval', 'equipment', 'workorder', 'notice']);
  });

  it('支持带参数 Content-Type 并归一化；支持非 general 归属与 sha256', () => {
    const r = validateAttachmentInput({
      filename: '报告.PDF',
      contentType: 'Application/PDF; charset=binary',
      sizeBytes: ATTACHMENT_MAX_BYTES,
      ownerType: 'approval',
      ownerId: 'APR-00000000000000000000',
      sha256: 'a'.repeat(64),
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.contentType).toBe('application/pdf');
    expect(r.value.ownerType).toBe('approval');
    expect(r.value.ownerId).toBe('APR-00000000000000000000');
    expect(r.value.sha256).toBe('a'.repeat(64));
  });

  it('MIME 不在白名单 → ATTACHMENT_TYPE_NOT_ALLOWED（field=contentType）', () => {
    for (const contentType of ['text/plain', 'text/html', 'image/svg+xml', 'application/zip', '']) {
      const r = validateAttachmentInput({ ...base, contentType });
      expect(r.ok).toBe(false);
      if (r.ok) continue;
      expect(r.code).toBe(ERROR_CODES.ATTACHMENT_TYPE_NOT_ALLOWED);
      expect(r.field).toBe('contentType');
    }
  });

  it('超过 10MB → ATTACHMENT_TOO_LARGE（field=sizeBytes）；0 字节合法', () => {
    const over = validateAttachmentInput({ ...base, sizeBytes: ATTACHMENT_MAX_BYTES + 1 });
    expect(over.ok).toBe(false);
    if (!over.ok) {
      expect(over.code).toBe(ERROR_CODES.ATTACHMENT_TOO_LARGE);
      expect(over.field).toBe('sizeBytes');
    }
    expect(validateAttachmentInput({ ...base, sizeBytes: 0 }).ok).toBe(true);
    const neg = validateAttachmentInput({ ...base, sizeBytes: -1 });
    expect(neg.ok).toBe(false);
    if (!neg.ok) expect(neg.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    const frac = validateAttachmentInput({ ...base, sizeBytes: 1.5 });
    expect(frac.ok).toBe(false);
    if (!frac.ok) expect(frac.code).toBe(ERROR_CODES.VALIDATION_ERROR);
  });

  it('无效文件名 → VALIDATION_ERROR（field=filename）', () => {
    for (const filename of ['', '...', '   ', '\u0000']) {
      const r = validateAttachmentInput({ ...base, filename });
      expect(r.ok, JSON.stringify(filename)).toBe(false);
      if (r.ok) continue;
      expect(r.code).toBe(ERROR_CODES.VALIDATION_ERROR);
      expect(r.field).toBe('filename');
    }
  });

  it('归属校验：未知 ownerType、非 general 缺 ownerId、非法 ownerId 均 VALIDATION_ERROR', () => {
    const badType = validateAttachmentInput({ ...base, ownerType: 'unknown' });
    expect(badType.ok).toBe(false);
    if (!badType.ok) expect(badType.field).toBe('ownerType');
    const missing = validateAttachmentInput({ ...base, ownerType: 'approval' });
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.code).toBe(ERROR_CODES.VALIDATION_ERROR);
      expect(missing.field).toBe('ownerId');
    }
    const badId = validateAttachmentInput({ ...base, ownerType: 'approval', ownerId: '../x' });
    expect(badId.ok).toBe(false);
    if (!badId.ok) expect(badId.field).toBe('ownerId');
    const generalBadId = validateAttachmentInput({ ...base, ownerType: 'general', ownerId: 'bad id' });
    expect(generalBadId.ok).toBe(false);
    if (!generalBadId.ok) expect(generalBadId.field).toBe('ownerId');
  });

  it('sha256 格式非法 → VALIDATION_ERROR（field=sha256）', () => {
    const r = validateAttachmentInput({ ...base, sha256: 'XYZ' });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe(ERROR_CODES.VALIDATION_ERROR);
      expect(r.field).toBe('sha256');
    }
    expect(validateAttachmentInput({ ...base, sha256: '' }).ok).toBe(true);
  });
});
