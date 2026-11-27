import { z } from 'zod';

const hhmmRegex = /^([01]\d|2[0-3]):([0-5]\d)$/;
const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

export const updateSettingsSchema = z.object({
  officeLocation: z
    .object({
      lat: z.number({ invalid_type_error: 'lat must be a number' }),
      lng: z.number({ invalid_type_error: 'lng must be a number' }),
    })
    .optional(),
  geofenceRadiusMeters: z
    .number({ invalid_type_error: 'geofenceRadiusMeters must be a number' })
    .positive('geofenceRadiusMeters must be positive')
    .optional(),
  workingHours: z
    .object({
      start: z.string().regex(hhmmRegex, 'start must be in HH:mm format'),
      end: z.string().regex(hhmmRegex, 'end must be in HH:mm format'),
    })
    .optional(),
  holidays: z
    .array(z.string().regex(isoDateRegex, 'holidays entries must be YYYY-MM-DD'))
    .optional(),
  timezone: z
    .string()
    .refine((tz) => Intl.supportedValuesOf('timeZone').includes(tz), 'timezone must be a valid IANA timezone, e.g. Asia/Dhaka')
    .optional(),
  leavePolicy: z
    .object({
      casual: z.number().nonnegative(),
      sick: z.number().nonnegative(),
      earned: z.number().nonnegative(),
    })
    .optional(),
  mileageRatePerKm: z.number().nonnegative().optional(),
  escalationAfterDays: z.number().int().positive().optional(),
});

export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;
