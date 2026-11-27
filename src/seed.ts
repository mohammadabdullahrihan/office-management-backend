/* eslint-disable no-console */
import mongoose, { Types } from 'mongoose';
import bcrypt from 'bcryptjs';
import { env, isDbConfigured } from './config/env';
import { User } from './models/User';
import { Team } from './models/Team';
import { Task } from './models/Task';
import { Attendance } from './models/Attendance';
import { Visit } from './models/Visit';
import { Notification } from './models/Notification';
import { ActivityLog } from './models/ActivityLog';
import { TaskComment } from './models/TaskComment';
import { LeaveRequest } from './models/LeaveRequest';
import { Property } from './models/Property';
import { TaskTemplate } from './models/TaskTemplate';
import { AttendanceCorrectionRequest } from './models/AttendanceCorrectionRequest';
import { ExpenseClaim } from './models/ExpenseClaim';
import { Settings } from './models/Settings';

const SALT_ROUNDS = 10;

// ---------------------------------------------------------------------------
// User roster — 1 admin, 2 moderators (one per team), 8 employees (4 per team)
// ---------------------------------------------------------------------------
const CREDENTIALS = [
  { role: 'admin', name: 'Ayesha Rahman', email: 'admin@fieldwise.app', password: 'Admin123!', team: null },
  { role: 'moderator', name: 'Tanvir Hasan', email: 'moderator.dhaka@fieldwise.app', password: 'Moderator123!', team: 'dhaka' },
  { role: 'moderator', name: 'Shirin Akter', email: 'moderator.ctg@fieldwise.app', password: 'Moderator123!', team: 'ctg' },
  { role: 'employee', name: 'Farhan Kabir', email: 'farhan@fieldwise.app', password: 'Employee123!', team: 'dhaka' },
  { role: 'employee', name: 'Nusrat Jahan', email: 'nusrat@fieldwise.app', password: 'Employee123!', team: 'dhaka' },
  { role: 'employee', name: 'Imran Chowdhury', email: 'imran@fieldwise.app', password: 'Employee123!', team: 'dhaka' },
  { role: 'employee', name: 'Rafiq Hasan', email: 'rafiq@fieldwise.app', password: 'Employee123!', team: 'dhaka' },
  { role: 'employee', name: 'Kamal Ahmed', email: 'kamal@fieldwise.app', password: 'Employee123!', team: 'ctg' },
  { role: 'employee', name: 'Sadia Islam', email: 'sadia@fieldwise.app', password: 'Employee123!', team: 'ctg' },
  { role: 'employee', name: 'Mahmudul Hasan', email: 'mahmudul@fieldwise.app', password: 'Employee123!', team: 'ctg' },
  { role: 'employee', name: 'Jannatul Ferdous', email: 'jannat@fieldwise.app', password: 'Employee123!', team: 'ctg' },
] as const;

// Dhaka landmarks (lat, lng) used for field check-ins / visits
const DHAKA_SITES = [
  { name: 'Gulshan Tower, Block C, Gulshan-2', lat: 23.7925, lng: 90.4078 },
  { name: 'Bashundhara R/A, Plot 42', lat: 23.8223, lng: 90.4265 },
  { name: 'Purbachal Sector 19', lat: 23.8759, lng: 90.3795 },
  { name: 'Uttara Sector 11, Apartment 4B', lat: 23.8759, lng: 90.3985 },
  { name: 'Mirpur DOHS, Plot 7', lat: 23.8258, lng: 90.3654 },
  { name: 'Banani Road 11', lat: 23.7937, lng: 90.4066 },
  { name: 'Dhanmondi Lake View, Road 8', lat: 23.7461, lng: 90.3742 },
];
const CTG_SITES = [
  { name: 'Khulshi Hillside Residency, Block A', lat: 22.3654, lng: 91.8072 },
  { name: 'Agrabad Commercial Plot 14', lat: 22.3247, lng: 91.8118 },
  { name: 'Halishahar Sea View Apartments', lat: 22.3298, lng: 91.7622 },
  { name: 'Nasirabad Housing Society, Road 3', lat: 22.3714, lng: 91.8203 },
];
const OFFICE_LOCATIONS = { dhaka: { lat: 23.8103, lng: 90.4125 }, ctg: { lat: 22.3569, lng: 91.7832 } };

const DHAKA_TASKS: Array<{ title: string; description: string; status: string; priority: string; deadline: number; tags: string[] }> = [
  { title: 'Site inspection — Gulshan Tower Block C', description: 'Structural inspection of the 12th floor before handover to the client.', status: 'todo', priority: 'high', deadline: 3, tags: ['inspection', 'gulshan'] },
  { title: 'Land survey — Purbachal Sector 19 plot review', description: 'Verify plot boundaries against the municipal survey map.', status: 'todo', priority: 'medium', deadline: 7, tags: ['survey', 'purbachal'] },
  { title: 'Elevator maintenance audit — Gulshan Tower', description: 'Annual compliance audit of both passenger elevators.', status: 'todo', priority: 'low', deadline: 12, tags: ['maintenance', 'gulshan'] },
  { title: 'Client handover — Bashundhara Plot 42', description: 'Final walkthrough and key handover with the buyer.', status: 'in_progress', priority: 'high', deadline: 2, tags: ['handover', 'bashundhara'] },
  { title: 'Interior finishing check — Uttara Sector 11 Apartment 4B', description: 'Confirm tiling and paintwork match the approved design spec.', status: 'in_progress', priority: 'medium', deadline: 5, tags: ['finishing', 'uttara'] },
  { title: 'Fire safety compliance walkthrough — Dhanmondi Lake View', description: 'Joint walkthrough with the fire department liaison.', status: 'in_progress', priority: 'high', deadline: 4, tags: ['compliance', 'dhanmondi'] },
  { title: 'Document verification — Mirpur DOHS Plot 7 title deed', description: 'Cross-check title deed documents with the land office records.', status: 'review', priority: 'high', deadline: 1, tags: ['legal', 'mirpur'] },
  { title: 'Utility connection follow-up — Banani Road 11 project', description: 'Coordinate with DESCO and WASA for utility connection approval.', status: 'review', priority: 'low', deadline: 4, tags: ['utilities', 'banani'] },
  { title: 'Landscaping sign-off — Purbachal Sector 19', description: 'Review completed landscaping against the approved plan.', status: 'review', priority: 'medium', deadline: 6, tags: ['landscaping', 'purbachal'] },
  { title: 'Foundation inspection sign-off — Ashulia Riverside Villas', description: 'Signed off by the site engineer after final foundation inspection.', status: 'done', priority: 'high', deadline: -2, tags: ['inspection', 'ashulia'] },
  { title: 'Sales agreement signing — Dhanmondi Lake View project', description: 'Buyer signed the sales agreement; documents filed.', status: 'done', priority: 'medium', deadline: -5, tags: ['sales', 'dhanmondi'] },
  { title: 'Pre-handover snag list — Gulshan Tower Block C', description: 'Snag list closed out; all items resolved before handover.', status: 'done', priority: 'medium', deadline: -8, tags: ['snag-list', 'gulshan'] },
];

const CTG_TASKS: Array<{ title: string; description: string; status: string; priority: string; deadline: number; tags: string[] }> = [
  { title: 'Site inspection — Khulshi Hillside Residency Block A', description: 'Hillside retaining wall inspection ahead of monsoon season.', status: 'todo', priority: 'high', deadline: 4, tags: ['inspection', 'khulshi'] },
  { title: 'Commercial plot valuation — Agrabad Plot 14', description: 'Prepare updated valuation report for the commercial plot.', status: 'todo', priority: 'medium', deadline: 9, tags: ['valuation', 'agrabad'] },
  { title: 'Sea-facing unit inspection — Halishahar', description: 'Check for salt corrosion on balcony railings.', status: 'in_progress', priority: 'medium', deadline: 6, tags: ['inspection', 'halishahar'] },
  { title: 'Client site visit — Nasirabad Housing Society', description: 'Accompany prospective buyer on a guided site visit.', status: 'in_progress', priority: 'low', deadline: 3, tags: ['sales', 'nasirabad'] },
  { title: 'Boundary wall approval — Khulshi Hillside Residency', description: 'Submit boundary wall design for municipal approval.', status: 'review', priority: 'medium', deadline: 5, tags: ['approval', 'khulshi'] },
  { title: 'Rental agreement renewal — Agrabad Commercial Plot 14', description: 'Renew the tenant rental agreement for another year.', status: 'done', priority: 'low', deadline: -3, tags: ['leasing', 'agrabad'] },
];

async function seed(): Promise<void> {
  if (!isDbConfigured()) {
    console.error(
      '[seed] ERROR: MONGODB_URI is not set. Configure it in your .env file before running the seed script.'
    );
    process.exit(1);
  }

  console.log('[seed] Connecting to MongoDB...');
  await mongoose.connect(env.mongodbUri);
  console.log(`[seed] Connected to database "${mongoose.connection.name}". Clearing existing collections...`);

  await Promise.all([
    User.deleteMany({}),
    Team.deleteMany({}),
    Task.deleteMany({}),
    TaskComment.deleteMany({}),
    Attendance.deleteMany({}),
    Visit.deleteMany({}),
    LeaveRequest.deleteMany({}),
    Notification.deleteMany({}),
    ActivityLog.deleteMany({}),
    Property.deleteMany({}),
    TaskTemplate.deleteMany({}),
    AttendanceCorrectionRequest.deleteMany({}),
    ExpenseClaim.deleteMany({}),
    Settings.deleteMany({}),
  ]);

  console.log('[seed] Creating teams...');
  const dhakaTeam = await Team.create({ name: 'Dhaka Field Team', moderatorId: null });
  const ctgTeam = await Team.create({ name: 'Chattogram Field Team', moderatorId: null });
  const teamByKey: Record<string, Types.ObjectId> = { dhaka: dhakaTeam._id, ctg: ctgTeam._id };

  console.log('[seed] Creating users...');
  const users = await Promise.all(
    CREDENTIALS.map(async (cred, index) => {
      const passwordHash = await bcrypt.hash(cred.password, SALT_ROUNDS);
      return User.create({
        name: cred.name,
        email: cred.email,
        phone: `+8801${700000000 + index}`,
        passwordHash,
        role: cred.role,
        teamId: cred.team ? teamByKey[cred.team] : null,
        status: 'active',
      });
    })
  );
  const [admin, modDhaka, modCtg, ...employees] = users;
  const dhakaEmployees = employees.filter((_, i) => CREDENTIALS[i + 3].team === 'dhaka');
  const ctgEmployees = employees.filter((_, i) => CREDENTIALS[i + 3].team === 'ctg');

  dhakaTeam.moderatorId = modDhaka._id;
  ctgTeam.moderatorId = modCtg._id;
  await Promise.all([dhakaTeam.save(), ctgTeam.save()]);

  console.log('[seed] Creating org settings (office location, holidays, leave policy, mileage rate)...');
  await Settings.create({
    officeLocation: OFFICE_LOCATIONS.dhaka,
    geofenceRadiusMeters: 150,
    workingHours: { start: '09:00', end: '18:00' },
    // A mix of past and future dates so both the admin's Settings list and
    // the employee's "Upcoming holidays" card (TodayPage) have something to
    // show, not just an empty state.
    holidays: [dateKey(daysFromNow(-20)), dateKey(daysFromNow(10)), dateKey(daysFromNow(25)), dateKey(daysFromNow(60))],
    leavePolicy: { casual: 10, sick: 10, earned: 15 },
    mileageRatePerKm: 10,
    escalationAfterDays: 2,
  });

  console.log('[seed] Creating properties...');
  const propertyDefs = [
    { tag: 'gulshan', title: 'Gulshan Tower, Block C', address: 'Gulshan-2, Dhaka', lat: 23.7925, lng: 90.4078, status: 'available', contactName: 'Kabir Uddin', contactPhone: '+8801711000001', notes: 'High-rise commercial tower, 12 floors.' },
    { tag: 'bashundhara', title: 'Bashundhara R/A, Plot 42', address: 'Bashundhara R/A, Dhaka', lat: 23.8223, lng: 90.4265, status: 'sold', contactName: 'Rehana Begum', contactPhone: '+8801711000002' },
    { tag: 'purbachal', title: 'Purbachal Sector 19 Plot', address: 'Purbachal, Dhaka', lat: 23.8759, lng: 90.3795, status: 'reserved' },
    { tag: 'uttara', title: 'Uttara Sector 11, Apartment 4B', address: 'Uttara, Dhaka', lat: 23.8759, lng: 90.3985, status: 'rented', contactName: 'Jamal Hossain', contactPhone: '+8801711000003' },
    { tag: 'dhanmondi', title: 'Dhanmondi Lake View, Road 8', address: 'Dhanmondi, Dhaka', lat: 23.7461, lng: 90.3742, status: 'available' },
    { tag: 'khulshi', title: 'Khulshi Hillside Residency, Block A', address: 'Khulshi, Chattogram', lat: 22.3654, lng: 91.8072, status: 'available', contactName: 'Faisal Karim', contactPhone: '+8801811000001' },
    { tag: 'agrabad', title: 'Agrabad Commercial Plot 14', address: 'Agrabad, Chattogram', lat: 22.3247, lng: 91.8118, status: 'rented' },
    { tag: 'halishahar', title: 'Halishahar Sea View Apartments', address: 'Halishahar, Chattogram', lat: 22.3298, lng: 91.7622, status: 'reserved' },
  ] as const;
  const properties = await Property.insertMany(
    propertyDefs.map(({ tag: _tag, ...p }) => ({ ...p, createdBy: admin._id }))
  );
  const propertyByTag = new Map<string, Types.ObjectId>(propertyDefs.map((def, i) => [def.tag, properties[i]._id]));

  console.log('[seed] Creating task templates...');
  await TaskTemplate.insertMany([
    {
      name: 'Site inspection checklist',
      title: 'Site inspection',
      description: 'Standard structural and safety inspection.',
      priority: 'high',
      tags: ['inspection'],
      checklist: [
        { text: 'Check structural integrity' },
        { text: 'Inspect electrical wiring' },
        { text: 'Check fire safety equipment' },
        { text: 'Photograph any defects' },
      ],
      createdBy: admin._id,
    },
    {
      name: 'Client handover checklist',
      title: 'Client handover',
      description: 'Final walkthrough and key handover with the buyer.',
      priority: 'medium',
      tags: ['handover'],
      checklist: [
        { text: 'Confirm down payment cheque with client' },
        { text: 'Collect signed handover form' },
        { text: 'Verify keys and access cards are ready' },
        { text: 'Schedule final walkthrough time' },
      ],
      createdBy: admin._id,
    },
    {
      name: 'Land survey checklist',
      title: 'Land survey',
      description: 'Verify plot boundaries against the municipal survey map.',
      priority: 'medium',
      tags: ['survey'],
      checklist: [
        { text: 'Verify plot boundaries' },
        { text: 'Cross-check municipal records' },
        { text: 'Mark boundary pillars' },
      ],
      createdBy: modDhaka._id,
    },
  ]);

  console.log('[seed] Creating tasks across both teams and all kanban statuses...');
  const dhakaCreated = await Task.insertMany(
    DHAKA_TASKS.map((t, i) => ({
      title: t.title,
      description: t.description,
      status: t.status,
      priority: t.priority,
      deadline: daysFromNow(t.deadline),
      assignedTo: assignFrom(dhakaEmployees, i),
      tags: t.tags,
      attachments: [],
      propertyId: propertyByTag.get(t.tags[1]) ?? null,
      createdBy: i % 3 === 0 ? admin._id : modDhaka._id,
    }))
  );
  const ctgCreated = await Task.insertMany(
    CTG_TASKS.map((t, i) => ({
      title: t.title,
      description: t.description,
      status: t.status,
      priority: t.priority,
      deadline: daysFromNow(t.deadline),
      assignedTo: assignFrom(ctgEmployees, i),
      tags: t.tags,
      attachments: [],
      propertyId: propertyByTag.get(t.tags[1]) ?? null,
      createdBy: i % 2 === 0 ? modCtg._id : admin._id,
    }))
  );
  const allTasks = [...dhakaCreated, ...ctgCreated];

  console.log('[seed] Creating a recurring task template with one already-generated instance...');
  const recurringTemplate = await Task.create({
    title: 'Weekly site safety walkthrough',
    description: 'Recurring walkthrough of all active sites to check safety compliance.',
    status: 'todo',
    priority: 'medium',
    assignedTo: [modDhaka._id],
    tags: ['safety', 'recurring'],
    createdBy: admin._id,
    recurrence: { frequency: 'weekly', interval: 1, nextRunAt: daysFromNow(3) },
  });
  await Task.create({
    title: recurringTemplate.title,
    description: recurringTemplate.description,
    status: 'done',
    priority: 'medium',
    assignedTo: [modDhaka._id],
    tags: recurringTemplate.tags,
    createdBy: admin._id,
    recurringParentId: recurringTemplate._id,
  });

  console.log('[seed] Adding checklists to a few tasks...');
  const clientHandoverChecklist = dhakaCreated[3]; // Client handover — Bashundhara Plot 42
  clientHandoverChecklist.checklist.push(
    { text: 'Confirm down payment cheque with client', done: true, createdAt: daysFromNow(-3) },
    { text: 'Collect signed handover form', done: true, createdAt: daysFromNow(-2) },
    { text: 'Verify keys and access cards are ready', done: false, createdAt: daysFromNow(-1) },
    { text: 'Schedule final walkthrough time', done: false, createdAt: daysFromNow(-1) }
  );
  await clientHandoverChecklist.save();

  const documentVerificationChecklist = dhakaCreated[6]; // Document verification — Mirpur DOHS Plot 7
  documentVerificationChecklist.checklist.push(
    { text: 'Cross-check mutation record with land office', done: true, createdAt: daysFromNow(-4) },
    { text: 'Re-verify flagged discrepancy', done: false, createdAt: daysFromNow(-1) },
    { text: 'Get sign-off from legal team', done: false, createdAt: daysFromNow(0) }
  );
  await documentVerificationChecklist.save();

  const boundaryWallChecklist = ctgCreated[4]; // Boundary wall approval — Khulshi Hillside Residency
  boundaryWallChecklist.checklist.push(
    { text: 'Prepare boundary wall design drawing', done: true, createdAt: daysFromNow(-6) },
    { text: 'Submit design to municipal office', done: true, createdAt: daysFromNow(-4) },
    { text: 'Follow up on approval status', done: false, createdAt: daysFromNow(-1) }
  );
  await boundaryWallChecklist.save();

  console.log('[seed] Creating task comments...');
  await TaskComment.insertMany([
    {
      taskId: dhakaCreated[3]._id, // Client handover — Bashundhara
      userId: modDhaka._id,
      text: 'Please confirm the client will bring the down payment cheque during handover.',
      mentions: [dhakaEmployees[0]._id],
    },
    {
      taskId: dhakaCreated[3]._id,
      userId: dhakaEmployees[0]._id,
      text: 'Confirmed — cheque and NID copy will be ready by Thursday morning.',
      mentions: [],
    },
    {
      taskId: dhakaCreated[6]._id, // Document verification — Mirpur DOHS
      userId: admin._id,
      text: 'Land office flagged a discrepancy in the mutation record — please re-verify before sign-off.',
      mentions: [dhakaEmployees[2]._id],
    },
    {
      taskId: ctgCreated[2]._id, // Sea-facing unit inspection — Halishahar
      userId: modCtg._id,
      text: 'Take close-up photos of any corrosion spots for the maintenance report.',
      mentions: [ctgEmployees[0]._id],
    },
  ]);

  console.log('[seed] Creating 14 days of attendance history...');
  const attendanceDocs: Array<Record<string, unknown>> = [];
  const allEmployeesWithTeam = [
    ...dhakaEmployees.map((u) => ({ user: u, team: 'dhaka' as const, sites: DHAKA_SITES })),
    ...ctgEmployees.map((u) => ({ user: u, team: 'ctg' as const, sites: CTG_SITES })),
  ];

  for (let dayOffset = 13; dayOffset >= 0; dayOffset--) {
    const day = daysFromNow(-dayOffset);
    const isWeekend = day.getDay() === 5 || day.getDay() === 6; // Fri/Sat weekend in Bangladesh
    if (isWeekend) continue;

    allEmployeesWithTeam.forEach(({ user, team, sites }, idx) => {
      // Roughly 1-in-8 chance of a genuine absence (no record at all) except today, to keep today's dashboard populated
      const skip = dayOffset !== 0 && (idx + dayOffset) % 8 === 0;
      if (skip) return;

      const isField = (idx + dayOffset) % 2 === 0;
      const late = (idx + dayOffset) % 5 === 0;
      const earlyCheckout = !late && (idx + dayOffset) % 7 === 0;
      const checkInHour = late ? 9 + (idx % 2) : 8;
      const checkInMinute = late ? 40 + (idx % 15) : 45 + (idx % 15);
      const checkIn = setHour(day, checkInHour, checkInMinute);
      const checkOutHour = earlyCheckout ? 15 : 18;
      const checkOut = dayOffset === 0 ? null : setHour(day, checkOutHour, 10 + (idx % 30));
      const site = sites[(idx + dayOffset) % sites.length];
      const office = OFFICE_LOCATIONS[team];

      attendanceDocs.push({
        userId: user._id,
        type: isField ? 'field' : 'office',
        checkIn,
        checkOut,
        checkInLocation: isField ? { lat: site.lat, lng: site.lng } : office,
        checkOutLocation: checkOut ? (isField ? { lat: site.lat, lng: site.lng } : office) : undefined,
        status: late ? 'late' : earlyCheckout ? 'early_checkout' : 'present',
      });
    });
  }
  await Attendance.insertMany(attendanceDocs);
  console.log(`[seed]   -> ${attendanceDocs.length} attendance records created.`);

  console.log('[seed] Creating site visits...');
  const visitDocs: Array<Record<string, unknown>> = [];
  const visitableTasks = allTasks.filter((t) => t.status !== 'todo');
  visitableTasks.forEach((task, i) => {
    const isDhaka = dhakaCreated.some((t) => t._id.equals(task._id));
    const sites = isDhaka ? DHAKA_SITES : CTG_SITES;
    const pool = isDhaka ? dhakaEmployees : ctgEmployees;
    const visitCount = 1 + (i % 3); // 1-3 visits per task
    for (let v = 0; v < visitCount; v++) {
      const site = sites[(i + v) % sites.length];
      const visitor = pool[(i + v) % pool.length];
      visitDocs.push({
        taskId: task._id,
        userId: visitor._id,
        lat: site.lat + (Math.random() - 0.5) * 0.002,
        lng: site.lng + (Math.random() - 0.5) * 0.002,
        address: site.name + (isDhaka ? ', Dhaka' : ', Chattogram'),
        note: VISIT_NOTES[(i + v) % VISIT_NOTES.length],
        imageUrl: '',
        timestamp: daysFromNow(-((i + v) % 10)),
        // Mirrors visits.controller.ts's createVisit — inherited from the
        // parent task, not independently chosen, so "visits per property"
        // stays consistent even for these directly-inserted seed rows.
        propertyId: task.propertyId ?? null,
      });
    }
  });
  const createdVisits = await Visit.insertMany(visitDocs);
  console.log(`[seed]   -> ${visitDocs.length} visits created.`);

  console.log('[seed] Creating attendance correction requests...');
  await AttendanceCorrectionRequest.insertMany([
    {
      userId: dhakaEmployees[1]._id,
      date: dateKey(daysFromNow(-2)),
      type: 'office',
      requestedCheckIn: setHour(daysFromNow(-2), 9, 0),
      reason: 'Forgot to check in — arrived on time.',
      status: 'pending',
    },
    {
      userId: ctgEmployees[2]._id,
      date: dateKey(daysFromNow(-5)),
      type: 'field',
      requestedCheckOut: setHour(daysFromNow(-5), 18, 0),
      reason: 'Phone died before check-out.',
      status: 'approved',
      reviewedBy: modCtg._id,
    },
    {
      userId: dhakaEmployees[3]._id,
      date: dateKey(daysFromNow(-8)),
      type: 'office',
      requestedCheckIn: setHour(daysFromNow(-8), 8, 45),
      reason: 'App crashed during check-in.',
      status: 'rejected',
      reviewedBy: modDhaka._id,
    },
  ]);

  console.log('[seed] Creating expense claims...');
  await ExpenseClaim.insertMany([
    {
      userId: dhakaEmployees[0]._id,
      taskId: dhakaCreated[0]._id,
      visitId: createdVisits.find((v) => String(v.taskId) === String(dhakaCreated[0]._id))?._id ?? null,
      category: 'mileage',
      distanceKm: 12,
      amount: 120,
      description: 'Travel to Gulshan Tower site',
      date: daysFromNow(-1),
      status: 'pending',
    },
    {
      userId: dhakaEmployees[2]._id,
      category: 'transport',
      amount: 250,
      description: 'CNG fare to the land office for document verification',
      date: daysFromNow(-4),
      status: 'approved',
      reviewedBy: modDhaka._id,
    },
    {
      userId: ctgEmployees[0]._id,
      taskId: ctgCreated[2]._id,
      visitId: createdVisits.find((v) => String(v.taskId) === String(ctgCreated[2]._id))?._id ?? null,
      category: 'mileage',
      distanceKm: 8,
      amount: 80,
      description: 'Travel to Halishahar site',
      date: daysFromNow(-2),
      status: 'pending',
    },
    {
      userId: ctgEmployees[1]._id,
      category: 'other',
      amount: 500,
      description: 'Printing survey documents',
      date: daysFromNow(-6),
      status: 'rejected',
      reviewedBy: modCtg._id,
    },
  ]);

  console.log('[seed] Creating leave requests...');
  await LeaveRequest.insertMany([
    {
      userId: dhakaEmployees[0]._id,
      startDate: daysFromNow(5),
      endDate: daysFromNow(7),
      reason: 'Family wedding out of town.',
      status: 'pending',
      type: 'casual',
    },
    {
      userId: dhakaEmployees[2]._id,
      startDate: daysFromNow(-10),
      endDate: daysFromNow(-9),
      reason: 'Medical appointment.',
      status: 'approved',
      reviewedBy: modDhaka._id,
      type: 'sick',
    },
    {
      userId: ctgEmployees[1]._id,
      startDate: daysFromNow(2),
      endDate: daysFromNow(2),
      reason: 'Personal errand — half-day needed.',
      status: 'pending',
      type: 'casual',
    },
    {
      userId: ctgEmployees[0]._id,
      startDate: daysFromNow(-20),
      endDate: daysFromNow(-18),
      reason: 'Overlapping with a critical client handover; requesting reschedule.',
      status: 'rejected',
      reviewedBy: modCtg._id,
      type: 'earned',
    },
    {
      userId: dhakaEmployees[3]._id,
      startDate: daysFromNow(14),
      endDate: daysFromNow(16),
      reason: 'Annual leave.',
      status: 'pending',
      type: 'earned',
    },
  ]);

  console.log('[seed] Creating notifications...');
  const notificationDocs: Array<Record<string, unknown>> = [];
  employees.forEach((u, i) => {
    notificationDocs.push(
      { userId: u._id, title: 'New task assigned', body: 'You were assigned a new task — check your board.', type: 'task_assigned', readStatus: i % 2 === 0, createdAt: daysFromNow(-1) },
      { userId: u._id, title: 'Deadline approaching', body: 'One of your tasks is due within 2 days.', type: 'deadline_reminder', readStatus: i % 3 === 0, createdAt: daysFromNow(-2) },
      { userId: u._id, title: "Don't forget to check in", body: 'You have not checked in yet today.', type: 'checkin_reminder', readStatus: true, createdAt: daysFromNow(-3) }
    );
  });
  notificationDocs.push(
    { userId: dhakaEmployees[0]._id, title: 'Mentioned in a comment', body: 'Tanvir Hasan mentioned you on "Client handover — Bashundhara Plot 42".', type: 'comment_mention', readStatus: false, createdAt: daysFromNow(0) },
    { userId: dhakaEmployees[0]._id, title: 'Leave request pending', body: 'Your leave request for Aug 31 – Sep 2 is awaiting approval.', type: 'leave_status', readStatus: false, createdAt: daysFromNow(-1) },
    { userId: dhakaEmployees[2]._id, title: 'Leave request approved', body: 'Your leave request has been approved by Tanvir Hasan.', type: 'leave_status', readStatus: true, createdAt: daysFromNow(-9) }
  );
  await Notification.insertMany(notificationDocs);
  console.log(`[seed]   -> ${notificationDocs.length} notifications created.`);

  console.log('[seed] Creating activity log entries...');
  await ActivityLog.insertMany([
    { actorId: admin._id, action: 'user.created', target: `User:${modDhaka._id}`, meta: { name: modDhaka.name }, timestamp: daysFromNow(-14) },
    { actorId: admin._id, action: 'user.created', target: `User:${modCtg._id}`, meta: { name: modCtg.name }, timestamp: daysFromNow(-14) },
    { actorId: modDhaka._id, action: 'task.created', target: `Task:${dhakaCreated[0]._id}`, meta: { title: dhakaCreated[0].title }, timestamp: daysFromNow(-6) },
    { actorId: modDhaka._id, action: 'task.status_changed', target: `Task:${dhakaCreated[9]._id}`, meta: { from: 'review', to: 'done' }, timestamp: daysFromNow(-2) },
    { actorId: dhakaEmployees[0]._id, action: 'attendance.check_in', target: `User:${dhakaEmployees[0]._id}`, meta: { type: 'field' }, timestamp: daysFromNow(0) },
    { actorId: dhakaEmployees[2]._id, action: 'leave.requested', target: `User:${dhakaEmployees[2]._id}`, meta: { days: 2 }, timestamp: daysFromNow(-10) },
    { actorId: modDhaka._id, action: 'leave.approved', target: `User:${dhakaEmployees[2]._id}`, meta: {}, timestamp: daysFromNow(-9) },
    { actorId: modCtg._id, action: 'task.created', target: `Task:${ctgCreated[0]._id}`, meta: { title: ctgCreated[0].title }, timestamp: daysFromNow(-4) },
    { actorId: ctgEmployees[0]._id, action: 'visit.created', target: `Task:${ctgCreated[2]._id}`, meta: {}, timestamp: daysFromNow(-1) },
    { actorId: admin._id, action: 'task.created', target: `Task:${dhakaCreated[3]._id}`, meta: { title: dhakaCreated[3].title }, timestamp: daysFromNow(-2) },
  ]);

  console.log('[seed] Seed complete!\n');
  console.log('==================================================');
  console.log(` Fieldwise — Seeded Login Credentials (db: ${mongoose.connection.name})`);
  console.log('==================================================');
  CREDENTIALS.forEach((cred) => {
    console.log(` ${cred.role.padEnd(10)} ${cred.email.padEnd(30)} ${cred.password}`);
  });
  console.log('==================================================');
  console.log(
    ` ${allTasks.length + 2} tasks (incl. 1 recurring template + 1 generated instance) · ${attendanceDocs.length} attendance records · ${visitDocs.length} visits · ` +
      `5 leave requests · 3 attendance corrections · 4 expense claims · ${properties.length} properties · 3 task templates · ` +
      `${notificationDocs.length} notifications · 2 teams · ${users.length} users`
  );
  console.log('==================================================\n');

  await mongoose.disconnect();
  process.exit(0);
}

const VISIT_NOTES = [
  'Walked the buyer through the final unit; minor paint touch-up requested.',
  'Cracks observed near the staircase; flagged for structural review.',
  'Boundary markers confirmed against the survey map.',
  'Client raised a concern about drainage near the north wall.',
  'Tiling and paintwork match the approved design spec.',
  'Utility connection pending final approval from DESCO.',
  'Photographed corrosion spots on the balcony railing for the report.',
  'Landscaping mostly complete; irrigation line still pending.',
];

function assignFrom<T>(pool: T[], index: number): T[] {
  if (pool.length === 0) return [];
  const primary = pool[index % pool.length];
  // Every third task gets a second assignee to exercise multi-assignee UI
  if (index % 3 === 0 && pool.length > 1) {
    const secondary = pool[(index + 1) % pool.length];
    return secondary === primary ? [primary] : [primary, secondary];
  }
  return [primary];
}

function daysFromNow(days: number): Date {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date;
}

function setHour(base: Date, hour: number, minute: number): Date {
  const date = new Date(base);
  date.setHours(hour, minute, 0, 0);
  return date;
}

/** "YYYY-MM-DD" in local time — matches Settings.holidays' and
 * AttendanceCorrectionRequest.date's plain-string convention. */
function dateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

seed().catch((error) => {
  console.error('[seed] Failed:', error);
  process.exit(1);
});
