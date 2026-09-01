import request from 'supertest';
import { app, createUser, authHeader } from './helpers';
import { WebAuthnCredential } from '../src/models/WebAuthnCredential';

// Full register/login *ceremonies* (verifyRegistration/verifyLogin) need a
// real authenticator keypair simulating @simplewebauthn/browser's client-side
// crypto — out of scope for an integration suite. What's covered here is
// everything reachable without that: options generation, the credential
// list/delete CRUD, and login-options' account-state branches — each backed
// by a WebAuthnCredential row created directly via the model (bypassing the
// registration ceremony), the same shortcut the rest of this suite takes for
// any state that would otherwise need a full prior flow to set up.

describe('POST /api/auth/webauthn/register/options', () => {
  it('generates registration options for the signed-in user', async () => {
    const { accessToken, user } = await createUser();
    const res = await request(app)
      .post('/api/auth/webauthn/register/options')
      .set(...authHeader(accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data.options.user.name).toBe(user.email);
  });

  it('rejects an unauthenticated request', async () => {
    const res = await request(app).post('/api/auth/webauthn/register/options');
    expect(res.status).toBe(401);
  });
});

describe('GET /api/auth/webauthn/credentials', () => {
  it('lists only the signed-in user’s own credentials', async () => {
    const { accessToken, user } = await createUser();
    const { user: other } = await createUser();
    await WebAuthnCredential.create({
      userId: user._id,
      credentialId: 'cred-mine',
      publicKey: 'pk',
      deviceType: 'singleDevice',
      label: 'Chrome on macOS',
    });
    await WebAuthnCredential.create({
      userId: other._id,
      credentialId: 'cred-other',
      publicKey: 'pk',
      deviceType: 'singleDevice',
      label: 'Someone else',
    });

    const res = await request(app).get('/api/auth/webauthn/credentials').set(...authHeader(accessToken));
    expect(res.body.data.credentials).toHaveLength(1);
    expect(res.body.data.credentials[0].label).toBe('Chrome on macOS');
  });
});

describe('DELETE /api/auth/webauthn/credentials/:id', () => {
  it('removes the caller’s own credential', async () => {
    const { accessToken, user } = await createUser();
    const cred = await WebAuthnCredential.create({
      userId: user._id,
      credentialId: 'cred-to-delete',
      publicKey: 'pk',
      deviceType: 'singleDevice',
      label: 'My phone',
    });

    const res = await request(app).delete(`/api/auth/webauthn/credentials/${cred._id}`).set(...authHeader(accessToken));
    expect(res.status).toBe(200);
    expect(await WebAuthnCredential.findById(cred._id)).toBeNull();
  });

  it('404s someone else’s credential rather than deleting it', async () => {
    const { accessToken } = await createUser();
    const { user: other } = await createUser();
    const cred = await WebAuthnCredential.create({
      userId: other._id,
      credentialId: 'not-yours',
      publicKey: 'pk',
      deviceType: 'singleDevice',
      label: 'Their device',
    });

    const res = await request(app).delete(`/api/auth/webauthn/credentials/${cred._id}`).set(...authHeader(accessToken));
    expect(res.status).toBe(404);
    expect(await WebAuthnCredential.findById(cred._id)).not.toBeNull();
  });
});

describe('POST /api/auth/webauthn/login/options', () => {
  it('rejects an unknown email', async () => {
    const res = await request(app).post('/api/auth/webauthn/login/options').send({ email: 'nobody@fieldwise.test' });
    expect(res.status).toBe(401);
  });

  it('rejects an account with no biometric credentials registered', async () => {
    const { email } = await createUser();
    const res = await request(app).post('/api/auth/webauthn/login/options').send({ email });
    expect(res.status).toBe(401);
  });

  it('generates login options for an account with a registered credential', async () => {
    const { user, email } = await createUser();
    await WebAuthnCredential.create({
      userId: user._id,
      credentialId: 'cred-for-login',
      publicKey: 'pk',
      deviceType: 'singleDevice',
      label: 'Registered device',
    });

    const res = await request(app).post('/api/auth/webauthn/login/options').send({ email });
    expect(res.status).toBe(200);
    expect(res.body.data.options.allowCredentials?.[0]?.id).toBe('cred-for-login');
  });
});
