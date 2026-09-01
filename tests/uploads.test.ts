import fs from 'fs';
import path from 'path';
import request from 'supertest';
import { app, createUser, authHeader } from './helpers';

// Test env leaves CLOUDINARY_URL unset (see tests/setupEnv.ts), so
// saveUpload() takes the local-disk branch — see src/services/storage.ts.
// Real files land under <project-root>/uploads (already gitignored); this
// suite cleans up its own writes in afterAll rather than relying on that.
const UPLOAD_DIR = path.join(__dirname, '../uploads');
const writtenBefore = new Set(fs.existsSync(UPLOAD_DIR) ? fs.readdirSync(UPLOAD_DIR) : []);

afterAll(() => {
  if (!fs.existsSync(UPLOAD_DIR)) return;
  for (const name of fs.readdirSync(UPLOAD_DIR)) {
    if (!writtenBefore.has(name)) fs.unlinkSync(path.join(UPLOAD_DIR, name));
  }
});

describe('POST /api/uploads', () => {
  it('saves an image and returns a usable URL', async () => {
    const { accessToken } = await createUser();
    const res = await request(app)
      .post('/api/uploads')
      .set(...authHeader(accessToken))
      .attach('file', Buffer.from('fake-png-bytes'), { filename: 'site-photo.png', contentType: 'image/png' });

    expect(res.status).toBe(201);
    expect(res.body.data.url).toEqual(expect.stringContaining('/uploads/'));
    expect(res.body.data.mimeType).toBe('image/png');
  });

  it('rejects an unsupported file type', async () => {
    const { accessToken } = await createUser();
    const res = await request(app)
      .post('/api/uploads')
      .set(...authHeader(accessToken))
      .attach('file', Buffer.from('#!/bin/sh\necho hi'), { filename: 'script.sh', contentType: 'application/x-sh' });

    expect(res.status).toBe(415);
  });

  it('rejects a request with no file attached', async () => {
    const { accessToken } = await createUser();
    const res = await request(app)
      .post('/api/uploads')
      .set(...authHeader(accessToken))
      .field('note', 'no file here');
    expect(res.status).toBe(400);
  });

  it('rejects an unauthenticated request', async () => {
    const res = await request(app)
      .post('/api/uploads')
      .attach('file', Buffer.from('bytes'), { filename: 'photo.png', contentType: 'image/png' });
    expect(res.status).toBe(401);
  });
});
