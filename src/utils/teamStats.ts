import { Types } from 'mongoose';
import { Task } from '../models/Task';
import { User } from '../models/User';

export interface TeamStats {
  memberCount: number;
  totalTasks: number;
  completedTasks: number;
  completionRate: number;
}

/**
 * One team's task-completion snapshot — shared by dashboard.controller.ts's
 * team-performance breakdown (Overview's "Team Performance" chart) and
 * teams.controller.ts's getTeam (the Team Detail drawer), so a single team's
 * stats read identically wherever they're shown instead of two independent
 * (and inevitably drifting) copies of the same aggregation.
 */
export async function computeTeamStats(teamId: Types.ObjectId | string): Promise<TeamStats> {
  const memberIds = await User.find({ teamId }).distinct('_id');
  const [totalTasks, completedTasks] = await Promise.all([
    Task.countDocuments({ assignedTo: { $in: memberIds } }),
    Task.countDocuments({ assignedTo: { $in: memberIds }, status: 'done' }),
  ]);
  const completionRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 1000) / 10 : 0;
  return { memberCount: memberIds.length, totalTasks, completedTasks, completionRate };
}
