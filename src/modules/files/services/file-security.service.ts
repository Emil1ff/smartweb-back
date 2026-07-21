import { BadRequestException, Injectable } from '@nestjs/common';

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/json',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

@Injectable()
export class FileSecurityService {
  inspect(file: Express.Multer.File, maxSize: number) {
    if (!file.buffer?.length)
      this.invalid('FILE_EMPTY', 'Uploaded file is empty.');
    if (file.size > maxSize)
      this.invalid('FILE_TOO_LARGE', `File size exceeds ${maxSize} bytes.`);
    if (!ALLOWED_MIME_TYPES.has(file.mimetype))
      this.invalid('FILE_MIME_NOT_ALLOWED', 'File MIME type is not allowed.');
    if (!this.magicMatches(file.mimetype, file.buffer))
      this.invalid(
        'FILE_SIGNATURE_INVALID',
        'File content does not match its MIME type.',
      );
    if (
      file.buffer
        .toString('latin1')
        .includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE')
    )
      this.invalid('FILE_MALWARE_DETECTED', 'Malware signature was detected.');
    return { provider: 'builtin-signature-v1', result: 'CLEAN' };
  }

  private magicMatches(mime: string, data: Buffer) {
    const starts = (...bytes: number[]) =>
      bytes.every((byte, index) => data[index] === byte);
    if (mime === 'image/jpeg') return starts(0xff, 0xd8, 0xff);
    if (mime === 'image/png')
      return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    if (mime === 'image/gif')
      return ['GIF87a', 'GIF89a'].includes(
        data.subarray(0, 6).toString('ascii'),
      );
    if (mime === 'image/webp')
      return (
        data.subarray(0, 4).toString('ascii') === 'RIFF' &&
        data.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    if (mime === 'application/pdf')
      return data.subarray(0, 5).toString('ascii') === '%PDF-';
    if (mime.includes('openxmlformats')) return starts(0x50, 0x4b, 0x03, 0x04);
    if (mime === 'application/json') {
      try {
        JSON.parse(data.toString('utf8'));
        return true;
      } catch {
        return false;
      }
    }
    return !data.includes(0);
  }

  private invalid(code: string, message: string): never {
    throw new BadRequestException({ code, message });
  }
}
