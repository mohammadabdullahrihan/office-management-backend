import { Request, Response } from 'express';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import type {
  AuthenticationResponseJSON,
  AuthenticatorTransportFuture,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { User } from '../models/User';
import { WebAuthnCredential } from '../models/WebAuthnCredential';
import { env } from '../config/env';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { logActivity } from '../utils/activityLog';
import { signAccessToken, signRefreshToken } from '../utils/jwt';
import { describeUserAgent } from '../utils/userAgent';
import { setChallenge, takeChallenge } from '../services/webauthnChallengeStore';

const regChallengeKey = (userId: string) => `reg:${userId}`;
const loginChallengeKey = (email: string) => `login:${email.toLowerCase()}`;

/**
 * POST /api/auth/webauthn/register/options — authenticated. Starts a
 * "register this device" ceremony for the *current* user (adding a
 * biometric credential to an existing account — this is never how a new
 * account is created, only how a signed-in user later enables passkey
 * login on a device).
 */
export const getRegistrationOptions = asyncHandler(async (req: Request, res: Response) => {
  const user = await User.findById(req.user!.id);
  if (!user) throw ApiError.notFound('User not found');

  const existing = await WebAuthnCredential.find({ userId: user._id }).lean();

  const options = await generateRegistrationOptions({
    rpName: env.webauthnRpName,
    rpID: env.webauthnRpId,
    userName: user.email,
    userDisplayName: user.name,
    attestationType: 'none',
    excludeCredentials: existing.map((c) => ({
      id: c.credentialId,
      transports: c.transports as AuthenticatorTransportFuture[],
    })),
    authenticatorSelection: {
      residentKey: 'preferred',
      userVerification: 'preferred',
    },
  });

  setChallenge(regChallengeKey(user._id.toString()), options.challenge);

  sendSuccess(res, { options }, 'Registration options generated');
});

/**
 * POST /api/auth/webauthn/register/verify — authenticated. Body:
 * `{ response }` — the RegistrationResponseJSON from
 * `@simplewebauthn/browser`'s `startRegistration()`. On success, stores a
 * new WebAuthnCredential row for the current user.
 */
export const verifyRegistration = asyncHandler(async (req: Request, res: Response) => {
  const response = req.body?.response as RegistrationResponseJSON | undefined;
  if (!response) throw ApiError.badRequest('response is required');

  const userId = req.user!.id;
  const expectedChallenge = takeChallenge(regChallengeKey(userId));
  if (!expectedChallenge) {
    throw ApiError.badRequest('Registration ceremony expired or was never started. Please try again.');
  }

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response,
      expectedChallenge,
      expectedOrigin: env.webauthnOrigin,
      expectedRPID: env.webauthnRpId,
    });
  } catch (err) {
    throw ApiError.badRequest(err instanceof Error ? err.message : 'Registration verification failed');
  }

  if (!verification.verified || !verification.registrationInfo) {
    throw ApiError.badRequest('Registration could not be verified');
  }

  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;

  const alreadyRegistered = await WebAuthnCredential.findOne({ credentialId: credential.id });
  if (alreadyRegistered) {
    throw ApiError.conflict('This device/authenticator is already registered');
  }

  await WebAuthnCredential.create({
    userId,
    credentialId: credential.id,
    publicKey: isoBase64URL.fromBuffer(credential.publicKey),
    counter: credential.counter,
    deviceType: credentialDeviceType,
    backedUp: credentialBackedUp,
    transports: credential.transports ?? [],
    label: describeUserAgent(req.headers['user-agent']),
  });

  await logActivity(userId, 'auth.webauthn_register', `User:${userId}`);

  sendSuccess(res, {}, 'Biometric login enabled for this device', 201);
});

/** GET /api/auth/webauthn/credentials — authenticated. Lists the current user's registered devices. */
export const listCredentials = asyncHandler(async (req: Request, res: Response) => {
  const credentials = await WebAuthnCredential.find({ userId: req.user!.id })
    .select('_id label createdAt lastUsedAt')
    .sort({ createdAt: -1 });

  sendSuccess(res, { credentials }, 'Biometric credentials fetched');
});

/** DELETE /api/auth/webauthn/credentials/:id — authenticated, own credentials only. */
export const deleteCredential = asyncHandler(async (req: Request, res: Response) => {
  const result = await WebAuthnCredential.deleteOne({ _id: req.params.id, userId: req.user!.id });
  if (result.deletedCount === 0) {
    throw ApiError.notFound('Credential not found');
  }

  await logActivity(req.user!.id, 'auth.webauthn_remove', `User:${req.user!.id}`);

  sendSuccess(res, {}, 'Credential removed');
});

/**
 * POST /api/auth/webauthn/login/options — public. Body: `{ email }`.
 * Starts a login ceremony scoped to that account's registered credentials
 * (email-first, not usernameless/discoverable — keeps the login page's
 * existing "enter email" step, just swaps password entry for a biometric
 * prompt on the next step).
 */
export const getLoginOptions = asyncHandler(async (req: Request, res: Response) => {
  const email = String(req.body?.email ?? '').toLowerCase().trim();
  if (!email) throw ApiError.badRequest('email is required');

  const user = await User.findOne({ email });
  if (!user || user.status !== 'active') {
    throw ApiError.unauthorized('Invalid email or no biometric login set up for this account');
  }

  const credentials = await WebAuthnCredential.find({ userId: user._id }).lean();
  if (credentials.length === 0) {
    throw ApiError.unauthorized('No biometric login set up for this account yet');
  }

  const options = await generateAuthenticationOptions({
    rpID: env.webauthnRpId,
    userVerification: 'preferred',
    allowCredentials: credentials.map((c) => ({
      id: c.credentialId,
      transports: c.transports as AuthenticatorTransportFuture[],
    })),
  });

  setChallenge(loginChallengeKey(email), options.challenge);

  sendSuccess(res, { options }, 'Authentication options generated');
});

/**
 * POST /api/auth/webauthn/login/verify — public. Body: `{ email, response }`.
 * On success, issues the same `{accessToken, refreshToken, user}` shape as
 * `POST /api/auth/login` — the frontend's login flow treats this branch
 * identically to a password login once it gets a token pair back.
 */
export const verifyLogin = asyncHandler(async (req: Request, res: Response) => {
  const email = String(req.body?.email ?? '').toLowerCase().trim();
  const response = req.body?.response as AuthenticationResponseJSON | undefined;
  if (!email || !response) throw ApiError.badRequest('email and response are required');

  const user = await User.findOne({ email });
  if (!user || user.status !== 'active') {
    throw ApiError.unauthorized('Invalid email or password');
  }

  const expectedChallenge = takeChallenge(loginChallengeKey(email));
  if (!expectedChallenge) {
    throw ApiError.badRequest('Login ceremony expired or was never started. Please try again.');
  }

  const stored = await WebAuthnCredential.findOne({ userId: user._id, credentialId: response.id });
  if (!stored) {
    throw ApiError.unauthorized('This device is not registered for biometric login on this account');
  }

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: env.webauthnOrigin,
      expectedRPID: env.webauthnRpId,
      credential: {
        id: stored.credentialId,
        publicKey: isoBase64URL.toBuffer(stored.publicKey),
        counter: stored.counter,
        transports: stored.transports as AuthenticatorTransportFuture[],
      },
    });
  } catch (err) {
    throw ApiError.unauthorized(err instanceof Error ? err.message : 'Biometric verification failed');
  }

  if (!verification.verified) {
    throw ApiError.unauthorized('Biometric verification failed');
  }

  stored.counter = verification.authenticationInfo.newCounter;
  stored.lastUsedAt = new Date();
  await stored.save();

  const accessToken = signAccessToken({
    sub: user._id.toString(),
    role: user.role,
    teamId: user.teamId ? user.teamId.toString() : null,
  });
  const refreshToken = signRefreshToken({ sub: user._id.toString() });

  await logActivity(user._id, 'auth.login_webauthn', `User:${user._id}`);

  sendSuccess(res, { accessToken, refreshToken, user: user.toJSON() }, 'Login successful');
});
