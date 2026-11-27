import { createUser } from './helpers';
import { Task } from '../src/models/Task';
import { ActivityLog } from '../src/models/ActivityLog';
import { Notification } from '../src/models/Notification';
import { Settings } from '../src/models/Settings';
import { checkOverdueEscalation, checkRecurringTasks } from '../src/services/reminders';

describe('checkOverdueEscalation()', () => {
  it('escalates a task overdue by more than the threshold to every admin', async () => {
    const { user: admin } = await createUser({ role: 'admin' });
    const { user: employee } = await createUser({ role: 'employee' });
    const now = new Date('2026-03-10T12:00:00Z');
    const task = await Task.create({
      title: 'Overdue task',
      status: 'in_progress',
      deadline: new Date('2026-03-07T12:00:00Z'), // 3 days before `now`
      assignedTo: [employee._id],
      createdBy: employee._id,
    });

    await checkOverdueEscalation(now);

    const refreshed = await Task.findById(task._id);
    expect(refreshed?.escalatedAt).not.toBeNull();

    const notifs = await Notification.find({ userId: admin._id, type: 'task_escalated' });
    expect(notifs).toHaveLength(1);
  });

  it('does not escalate a task overdue by less than the threshold', async () => {
    const { user: employee } = await createUser({ role: 'employee' });
    await createUser({ role: 'admin' });
    const now = new Date('2026-03-10T12:00:00Z');
    const task = await Task.create({
      title: 'Barely overdue',
      status: 'in_progress',
      deadline: new Date('2026-03-09T12:00:00Z'), // 1 day before `now`
      assignedTo: [employee._id],
      createdBy: employee._id,
    });

    await checkOverdueEscalation(now);

    const refreshed = await Task.findById(task._id);
    expect(refreshed?.escalatedAt).toBeNull();
  });

  it('does not re-escalate a task that was already escalated', async () => {
    const { user: admin } = await createUser({ role: 'admin' });
    const { user: employee } = await createUser({ role: 'employee' });
    const now = new Date('2026-03-10T12:00:00Z');
    await Task.create({
      title: 'Already escalated',
      status: 'in_progress',
      deadline: new Date('2026-03-01T12:00:00Z'),
      assignedTo: [employee._id],
      createdBy: employee._id,
      escalatedAt: new Date('2026-03-04T00:00:00Z'),
    });

    await checkOverdueEscalation(now);

    const notifs = await Notification.find({ userId: admin._id, type: 'task_escalated' });
    expect(notifs).toHaveLength(0);
  });

  it('does not escalate a task that is already done', async () => {
    const { user: admin } = await createUser({ role: 'admin' });
    const { user: employee } = await createUser({ role: 'employee' });
    const now = new Date('2026-03-10T12:00:00Z');
    await Task.create({
      title: 'Done late, but done',
      status: 'done',
      deadline: new Date('2026-03-01T12:00:00Z'),
      assignedTo: [employee._id],
      createdBy: employee._id,
    });

    await checkOverdueEscalation(now);

    const notifs = await Notification.find({ userId: admin._id, type: 'task_escalated' });
    expect(notifs).toHaveLength(0);
  });

  it('honors a custom Settings.escalationAfterDays instead of the 2-day default', async () => {
    await Settings.create({ escalationAfterDays: 5 });
    const { user: admin } = await createUser({ role: 'admin' });
    const { user: employee } = await createUser({ role: 'employee' });
    const now = new Date('2026-03-10T12:00:00Z');
    // 3 days overdue — would escalate under the 2-day default, but not yet under a 5-day threshold.
    await Task.create({
      title: 'Overdue but under the custom threshold',
      status: 'in_progress',
      deadline: new Date('2026-03-07T12:00:00Z'),
      assignedTo: [employee._id],
      createdBy: employee._id,
    });

    await checkOverdueEscalation(now);

    const notifs = await Notification.find({ userId: admin._id, type: 'task_escalated' });
    expect(notifs).toHaveLength(0);
  });
});

describe('checkRecurringTasks()', () => {
  it('generates a new task instance from a due daily template and notifies assignees', async () => {
    const { user: employee } = await createUser({ role: 'employee' });
    const { user: admin } = await createUser({ role: 'admin' });
    const now = new Date('2026-03-10T09:00:00');
    const template = await Task.create({
      title: 'Weekly site inspection',
      status: 'todo',
      assignedTo: [employee._id],
      createdBy: admin._id,
      recurrence: { frequency: 'daily', interval: 1, nextRunAt: new Date('2026-03-10T08:00:00') },
    });

    await checkRecurringTasks(now);

    const generated = await Task.findOne({ recurringParentId: template._id });
    expect(generated).not.toBeNull();
    expect(generated?.title).toBe('Weekly site inspection');
    expect(generated?.recurrence).toBeNull();

    const refreshedTemplate = await Task.findById(template._id);
    expect(refreshedTemplate?.recurrence?.nextRunAt.toISOString()).toBe(new Date('2026-03-11T08:00:00').toISOString());

    const notifs = await Notification.find({ userId: employee._id, type: 'task_assigned' });
    expect(notifs).toHaveLength(1);

    const activity = await ActivityLog.find({ target: `Task:${generated?._id}`, action: 'task.recurring.generate' });
    expect(activity).toHaveLength(1);
  });

  it('does not generate a new instance before nextRunAt arrives', async () => {
    const { user: employee } = await createUser({ role: 'employee' });
    const { user: admin } = await createUser({ role: 'admin' });
    const now = new Date('2026-03-10T09:00:00');
    const template = await Task.create({
      title: 'Monthly report',
      status: 'todo',
      assignedTo: [employee._id],
      createdBy: admin._id,
      recurrence: { frequency: 'monthly', interval: 1, nextRunAt: new Date('2026-04-01T00:00:00') },
    });

    await checkRecurringTasks(now);

    const generated = await Task.findOne({ recurringParentId: template._id });
    expect(generated).toBeNull();
  });

  it('does not generate a new instance once past its endDate', async () => {
    const { user: employee } = await createUser({ role: 'employee' });
    const { user: admin } = await createUser({ role: 'admin' });
    const now = new Date('2026-03-10T09:00:00');
    const template = await Task.create({
      title: 'Ended recurring task',
      status: 'todo',
      assignedTo: [employee._id],
      createdBy: admin._id,
      recurrence: {
        frequency: 'weekly',
        interval: 1,
        nextRunAt: new Date('2026-03-09T00:00:00'),
        endDate: new Date('2026-03-01T00:00:00'),
      },
    });

    await checkRecurringTasks(now);

    const generated = await Task.findOne({ recurringParentId: template._id });
    expect(generated).toBeNull();
  });

  it('a generated instance never itself becomes a template (no recurringParentId chaining)', async () => {
    const { user: employee } = await createUser({ role: 'employee' });
    const { user: admin } = await createUser({ role: 'admin' });
    const now = new Date('2026-03-10T09:00:00');
    const template = await Task.create({
      title: 'Daily check',
      status: 'todo',
      assignedTo: [employee._id],
      createdBy: admin._id,
      recurrence: { frequency: 'daily', interval: 1, nextRunAt: new Date('2026-03-10T00:00:00') },
    });
    await checkRecurringTasks(now);
    const generated = await Task.findOne({ recurringParentId: template._id });

    // Running the check again immediately must not treat the generated
    // instance as a template (it has no `recurrence` field at all).
    await checkRecurringTasks(now);
    const grandchild = await Task.findOne({ recurringParentId: generated?._id });
    expect(grandchild).toBeNull();
  });
});
