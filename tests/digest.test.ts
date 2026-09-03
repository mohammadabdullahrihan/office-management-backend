import { createUser, createTeam } from './helpers';
import { Task } from '../src/models/Task';
import * as emailService from '../src/services/email';
import { runWeeklyDigest } from '../src/services/digest';

describe('runWeeklyDigest()', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('does not throw when SMTP is unconfigured (graceful no-op)', async () => {
    await createUser({ role: 'admin' });
    await expect(runWeeklyDigest()).resolves.toBeUndefined();
  });

  it('emails every active admin/moderator but not employees or inactive admins', async () => {
    // digest.ts does `import { sendEmail } from './email'`, which ts-jest's
    // CommonJS output turns into a live `email_1.sendEmail(...)` property
    // access at call time (not a destructured copy at import time) — so
    // spying on the module's own export here is observed by digest.ts
    // without needing to re-import it fresh.
    const sendEmailSpy = jest.spyOn(emailService, 'sendEmail').mockResolvedValue(undefined);
    const { user: admin } = await createUser({ role: 'admin' });
    const team = await createTeam('000000000000000000000000');
    const { user: moderator } = await createUser({ role: 'moderator', teamId: team._id.toString() });
    await createUser({ role: 'employee' });
    await createUser({ role: 'admin', status: 'inactive' });

    await runWeeklyDigest();

    const emailedAddresses = sendEmailSpy.mock.calls.map((call) => call[0].to);
    expect(emailedAddresses).toEqual(expect.arrayContaining([admin.email, moderator.email]));
    expect(emailedAddresses).toHaveLength(2);
  });

  it("includes the recipient's overdue task count in the email body", async () => {
    const sendEmailSpy = jest.spyOn(emailService, 'sendEmail').mockResolvedValue(undefined);
    const { user: admin } = await createUser({ role: 'admin' });
    const { user: employee } = await createUser({ role: 'employee' });
    await Task.create({
      title: 'Overdue',
      status: 'in_progress',
      deadline: new Date(Date.now() - 24 * 60 * 60 * 1000),
      assignedTo: [employee._id],
      createdBy: admin._id,
    });

    await runWeeklyDigest();

    const adminCall = sendEmailSpy.mock.calls.find((call) => call[0].to === admin.email);
    expect(adminCall?.[0].html).toContain('Tasks currently overdue');
    expect(adminCall?.[0].html).toMatch(/>1<\/td>/);
  });
});
