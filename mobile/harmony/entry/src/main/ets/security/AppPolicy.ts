// This module is used by the ArkTS app and the Node policy tests.
export const HOME_URL: string = 'https://lazyfrog.cn/';
export const MAX_IMAGE_BYTES: number = 2 * 1024 * 1024;
export const MAX_JSON_BYTES: number = 10 * 1024 * 1024;
export const MAX_IMAGE_PIXELS: number = 16 * 1024 * 1024;

function hasUnsafeCharacters(value: string): boolean {
  return /[\u0000-\u0020\u007f\\]/.test(value);
}

export function isTrustedUrl(value: string): boolean {
  return !hasUnsafeCharacters(value) && /^https:\/\/lazyfrog\.cn(?::443)?(?:[/?#]|$)/i.test(value);
}

export function isImageDataUrl(value: string): boolean {
  // SVG and arbitrary HTML data URLs cannot reach the native save operation.
  return value.length <= Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 64 &&
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(value);
}

export function isAllowedDownloadUrl(value: string): boolean {
  return isTrustedUrl(value) || isImageDataUrl(value) ||
    (value.startsWith('blob:') && isTrustedUrl(value.substring(5)));
}

export function isExternalLink(value: string): boolean {
  if (hasUnsafeCharacters(value) || /%0[ad]/i.test(value) || value.length > 4096) {
    return false;
  }
  // No arbitrary intent/app schemes; the system handles only these four schemes.
  if (/^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(value)) {
    return true;
  }
  return /^tel:\+?[0-9()\-]{3,32}$/i.test(value) ||
    /^mailto:[^@?&#]+@[^@?&#]+$/i.test(value);
}

export function downloadExtension(mime: string): string {
  const type: string = mime.split(';')[0].trim().toLowerCase();
  if (type === 'image/png') { return 'png'; }
  if (type === 'image/jpeg') { return 'jpg'; }
  if (type === 'image/webp') { return 'webp'; }
  if (type === 'application/json') { return 'json'; }
  return '';
}

export function downloadLimit(extension: string): number {
  if (extension === 'json') { return MAX_JSON_BYTES; }
  if (extension === 'png' || extension === 'jpg' || extension === 'webp') { return MAX_IMAGE_BYTES; }
  return 0;
}

export function isAllowedSize(bytes: number, extension: string): boolean {
  return Number.isInteger(bytes) && bytes > 0 && bytes <= downloadLimit(extension);
}

export function validImageDimensions(width: number, height: number): boolean {
  return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 &&
    width <= 8192 && height <= 8192 && width * height <= MAX_IMAGE_PIXELS;
}

export function hasImageSignature(header: Uint8Array, extension: string): boolean {
  if (extension === 'png') {
    return header.length >= 8 && header[0] === 137 && header[1] === 80 && header[2] === 78 &&
      header[3] === 71 && header[4] === 13 && header[5] === 10 && header[6] === 26 && header[7] === 10;
  }
  if (extension === 'jpg') {
    return header.length >= 3 && header[0] === 255 && header[1] === 216 && header[2] === 255;
  }
  if (extension === 'webp') {
    return header.length >= 12 && header[0] === 82 && header[1] === 73 && header[2] === 70 &&
      header[3] === 70 && header[8] === 87 && header[9] === 69 && header[10] === 66 && header[11] === 80;
  }
  return false;
}
