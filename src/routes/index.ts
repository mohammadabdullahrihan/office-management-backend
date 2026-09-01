import { Router } from 'express';
import authRoutes from './auth.routes';
import usersRoutes from './users.routes';
import teamsRoutes from './teams.routes';
import tasksRoutes from './tasks.routes';
import attendanceRoutes from './attendance.routes';
import leaveRequestsRoutes from './leaveRequests.routes';
import dashboardRoutes from './dashboard.routes';
import reportsRoutes from './reports.routes';
import notificationsRoutes from './notifications.routes';
import uploadsRoutes from './uploads.routes';
import searchRoutes from './search.routes';
import settingsRoutes from './settings.routes';
import pushRoutes from './push.routes';
import activityLogsRoutes from './activityLogs.routes';
import cronRoutes from './cron.routes';

const router = Router();

router.use('/auth', authRoutes);
router.use('/uploads', uploadsRoutes);
router.use('/search', searchRoutes);
router.use('/settings', settingsRoutes);
router.use('/users', usersRoutes);
router.use('/teams', teamsRoutes);
router.use('/tasks', tasksRoutes);
router.use('/attendance', attendanceRoutes);
router.use('/leave-requests', leaveRequestsRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/reports', reportsRoutes);
router.use('/notifications', notificationsRoutes);
router.use('/push', pushRoutes);
router.use('/activity-logs', activityLogsRoutes);
router.use('/cron', cronRoutes);

export default router;
