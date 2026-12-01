const { test } = require('node:test');
const assert = require('node:assert/strict');
const policy = require('../entry/src/main/ets/security/AppPolicy.ts');

for (const url of [
  'https://lazyfrog.cn/', 'https://lazyfrog.cn', 'https://LAZYFROG.CN:443/#/mine',
  'https://lazyfrog.cn/api/export?x=1', 'https://lazyfrog.cn/#/login'
]) {
  test(`trusted website: ${url}`, () => assert.equal(policy.isTrustedUrl(url), true));
}

for (const url of [
  'http://lazyfrog.cn/', 'https://lazyfrog.cn.evil.test/', 'https://lazyfrog.cn@evil.test/',
  'https://evil.test@lazyfrog.cn/', 'https://lazyfrog.cn:444/', 'https://lazyfrog.cn./',
  'https://lazyfrog%2ecn/', 'https://lazyfrog.cn%2f.evil.test/', 'https://lazyfrog.cn\\@evil.test/',
  ' https://lazyfrog.cn/', 'https://lazyfrog.cn/\nfoo', '//lazyfrog.cn/',
  'file:///data/app/a.html', 'javascript:alert(1)', 'data:text/html,hi', 'about:blank',
  'https://www.lazyfrog.cn/', 'https://lazyfrog.cn\u0000.evil.test/'
]) {
  test(`reject untrusted origin: ${JSON.stringify(url)}`, () => assert.equal(policy.isTrustedUrl(url), false));
}

test('download data, blob and web origins', () => {
  for (const url of ['data:image/png;base64,iVBORw==', 'data:image/jpeg;base64,/9j/',
    'data:image/webp;base64,UklGRg==', 'blob:https://lazyfrog.cn/id', 'https://lazyfrog.cn/api/export']) {
    assert.equal(policy.isAllowedDownloadUrl(url), true, url);
  }
  for (const url of ['data:image/svg+xml;base64,AAAA', 'data:text/html;base64,AAAA',
    'data:image/png,AAAA', 'data:image/png;base64,%%%!', 'blob:null/id',
    'blob:https://lazyfrog.cn.evil.test/id', 'blob:http://lazyfrog.cn/id',
    'https://other.test/photo.png', 'data:application/json;base64,AAAA']) {
    assert.equal(policy.isAllowedDownloadUrl(url), false, url);
  }
});

test('bound inline image input before allocating a native download', () => {
  assert.equal(policy.isImageDataUrl('data:image/png;base64,' + 'A'.repeat(3 * 1024 * 1024)), false);
});

test('external links are restricted to browser, phone and mail handlers', () => {
  for (const url of ['https://example.com/a?q=x', 'http://example.com/', 'tel:+8613800000000', 'mailto:a@example.com']) {
    assert.equal(policy.isExternalLink(url), true, url);
  }
  for (const url of ['intent://evil#Intent;end', 'weixin://', 'file:///tmp/a', 'javascript:alert(1)',
    'https://user@evil.test/', 'tel:123;999', 'mailto:a@example.com?bcc=b@evil.test',
    'mailto:a@example.com%0D%0ABcc:b@evil.test', 'https://a.test/\n', 'https://a.test/\\x']) {
    assert.equal(policy.isExternalLink(url), false, url);
  }
});

test('only explicit image and JSON MIME types are saved', () => {
  assert.equal(policy.downloadExtension('IMAGE/PNG; charset=binary'), 'png');
  assert.equal(policy.downloadExtension('image/jpeg'), 'jpg');
  assert.equal(policy.downloadExtension('image/webp'), 'webp');
  assert.equal(policy.downloadExtension('application/json'), 'json');
  for (const type of ['text/html', 'image/svg+xml', 'application/octet-stream', 'image/gif', '']) {
    assert.equal(policy.downloadExtension(type), '');
  }
});

test('download size boundaries reject empty, oversize and unknown files', () => {
  assert.equal(policy.isAllowedSize(policy.MAX_IMAGE_BYTES, 'png'), true);
  assert.equal(policy.isAllowedSize(policy.MAX_IMAGE_BYTES + 1, 'png'), false);
  assert.equal(policy.isAllowedSize(policy.MAX_JSON_BYTES, 'json'), true);
  assert.equal(policy.isAllowedSize(policy.MAX_JSON_BYTES + 1, 'json'), false);
  for (const size of [0, -1, NaN, Infinity, 1.5]) {
    assert.equal(policy.isAllowedSize(size, 'jpg'), false);
  }
  assert.equal(policy.isAllowedSize(1, 'svg'), false);
});

test('image dimensions are bounded before saving', () => {
  assert.equal(policy.validImageDimensions(1024, 1024), true);
  assert.equal(policy.validImageDimensions(4096, 4096), true);
  for (const pair of [[0, 1], [1, 0], [-1, 1], [8193, 1], [8192, 8192], [Infinity, 1], [0.5, 2]]) {
    assert.equal(policy.validImageDimensions(...pair), false);
  }
});

test('image content must match its declared type', () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const jpg = new Uint8Array([255, 216, 255]);
  const webp = new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80]);
  assert.equal(policy.hasImageSignature(png, 'png'), true);
  assert.equal(policy.hasImageSignature(jpg, 'jpg'), true);
  assert.equal(policy.hasImageSignature(webp, 'webp'), true);
  assert.equal(policy.hasImageSignature(png, 'jpg'), false);
  assert.equal(policy.hasImageSignature(new Uint8Array([137, 80]), 'png'), false);
  assert.equal(policy.hasImageSignature(new Uint8Array(Buffer.from('<svg>image</svg>')), 'png'), false);
  assert.equal(policy.hasImageSignature(new Uint8Array(Buffer.from('GIF89a')), 'png'), false);
});
