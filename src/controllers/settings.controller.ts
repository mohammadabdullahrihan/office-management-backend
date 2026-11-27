import { Request, Response } from 'express';
import { Settings } from '../models/Settings';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/ApiResponse';
import { logActivity } from '../utils/activityLog';
import { UpdateSettingsInput } from '../validators/settings.validators';

/** Sane defaults returned when no Settings document exists yet — never 404s. */
const DEFAULT_SETTINGS = {
  officeLocation: { lat: 23.7808, lng: 90.2792 },
  geofenceRadiusMeters: 150,
  workingHours: { start: '09:00', end: '18:00' },
  holidays: [] as string[],
  timezone: 'Asia/Dhaka',
  leavePolicy: { casual: 10, sick: 10, earned: 15 },
  mileageRatePerKm: 10,
  escalationAfterDays: 2,
};

/**
 * GET /api/settings — any authenticated role. Returns the singleton
 * settings document, or defaults (without creating a document) on a
 * fresh install.
 */
export const getSettings = asyncHandler(async (_req: Request, res: Response) => {
  const settings = await Settings.findOne();
  sendSuccess(res, { settings: settings ?? DEFAULT_SETTINGS }, 'Settings fetched');
});

/**
 * PATCH /api/settings — admin only. Partial update; creates the singleton
 * document on first write if it doesn't exist yet (upsert).
 */
export const updateSettings = asyncHandler(async (req: Request, res: Response) => {
  const body = req.body as UpdateSettingsInput;

  const settings = await Settings.findOneAndUpdate(
    {},
    { $set: body },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  await logActivity(req.user!.id, 'settings.update', 'Settings', { fields: Object.keys(body) });

  sendSuccess(res, { settings }, 'Settings updated successfully');
});
