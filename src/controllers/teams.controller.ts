import { Request, Response } from 'express';
import { FilterQuery, Types } from 'mongoose';
import { Team, ITeam } from '../models/Team';
import { User } from '../models/User';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { getPagination } from '../utils/pagination';
import { logActivity } from '../utils/activityLog';
import { computeTeamStats } from '../utils/teamStats';
import { CreateTeamInput, UpdateTeamInput } from '../validators/team.validators';

/** GET /api/teams */
export const listTeams = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, skip } = getPagination(req);
  const filter: FilterQuery<ITeam> = {};

  // Moderators only see their own team.
  // `?? null`, not the raw value: an undefined filter key is dropped by
  // Mongoose and would list every team for a moderator who has none.
  if (req.user!.role === 'moderator') {
    filter._id = req.user!.teamId ?? null;
  }

  const [items, total] = await Promise.all([
    Team.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('moderatorId', 'name avatarUrl'),
    Team.countDocuments(filter),
  ]);

  // Attach a per-team member count — small data scale, so a per-team query
  // is simpler and clear enough to not warrant an aggregation pipeline.
  const itemsWithCount = await Promise.all(
    items.map(async (team) => {
      const memberCount = await User.countDocuments({ teamId: team._id });
      return { ...team.toObject(), memberCount };
    })
  );

  sendPaginated(res, { items: itemsWithCount, page, limit, total, totalPages: Math.ceil(total / limit) || 1 });
});

/**
 * GET /api/teams/:id — includes the same task-completion stats
 * (memberCount/totalTasks/completedTasks/completionRate) the Overview
 * dashboard's Team Performance chart shows, so the Team Detail drawer isn't
 * limited to just a roster — see utils/teamStats.ts.
 */
export const getTeam = asyncHandler(async (req: Request, res: Response) => {
  const team = await Team.findById(req.params.id).populate('moderatorId', 'name avatarUrl');
  if (!team) throw ApiError.notFound('Team not found');
  if (req.user!.role === 'moderator' && String(team._id) !== String(req.user!.teamId)) {
    throw ApiError.forbidden('You can only view your own team');
  }
  const stats = await computeTeamStats(team._id);
  sendSuccess(res, { team: { ...team.toObject(), ...stats } }, 'Team fetched');
});

/** POST /api/teams — admin only. */
export const createTeam = asyncHandler(async (req: Request, res: Response) => {
  const { name, moderatorId } = req.body as CreateTeamInput;

  const existing = await Team.findOne({ name });
  if (existing) throw ApiError.conflict('A team with this name already exists');

  const team = await Team.create({ name, moderatorId: moderatorId || null });

  await logActivity(req.user!.id, 'team.create', `Team:${team._id}`, { name });

  sendSuccess(res, { team }, 'Team created successfully', 201);
});

/** PATCH /api/teams/:id — admin only. */
export const updateTeam = asyncHandler(async (req: Request, res: Response) => {
  const body = req.body as UpdateTeamInput;
  const team = await Team.findById(req.params.id);
  if (!team) throw ApiError.notFound('Team not found');

  if (body.name !== undefined) team.name = body.name;
  if (body.moderatorId !== undefined) {
    team.moderatorId = body.moderatorId ? new Types.ObjectId(body.moderatorId) : null;
  }

  await team.save();

  await logActivity(req.user!.id, 'team.update', `Team:${team._id}`, { fields: Object.keys(body) });

  sendSuccess(res, { team }, 'Team updated successfully');
});

/** DELETE /api/teams/:id — admin only. */
export const deleteTeam = asyncHandler(async (req: Request, res: Response) => {
  const team = await Team.findById(req.params.id);
  if (!team) throw ApiError.notFound('Team not found');

  const memberCount = await User.countDocuments({ teamId: team._id });
  if (memberCount > 0) {
    throw ApiError.badRequest("Reassign or remove this team's members before deleting it");
  }

  await team.deleteOne();

  await logActivity(req.user!.id, 'team.delete', `Team:${req.params.id}`, { name: team.name });

  sendSuccess(res, {}, 'Team deleted successfully');
});
