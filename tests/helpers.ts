import bcrypt from 'bcryptjs';
import { createApp } from '../src/app';
import { User, Role } from '../src/models/User';
import { Team } from '../src/models/Team';
import { signAccessToken } from '../src/utils/jwt';

/** Fresh Express app instance for supertest — no server.listen(), supertest binds an ephemeral port itself. */
export const app = createApp();

let counter = 0;
/** Guarantees a unique email per call within a test run, even across many `createUser()` calls in one test. */
function uniqueEmail(prefix: string): string {
  counter += 1;
  return `${prefix}.${Date.now()}.${counter}@fieldwise.test`;
}

interface CreateUserOptions {
  role?: Role;
  name?: string;
  email?: string;
  password?: string;
  teamId?: string | null;
  status?: 'active' | 'inactive';
}

/** Creates a user directly via the model (bypassing the API) and returns both the doc and a ready-to-use access token. */
export async function createUser(options: CreateUserOptions = {}) {
  const {
    role = 'employee',
    name = `Test ${role}`,
    email = uniqueEmail(role),
    password = 'Password123!',
    teamId = null,
    status = 'active',
  } = options;

  const passwordHash = await bcrypt.hash(password, 10);
  const user = await User.create({ name, email, passwordHash, role, teamId, status });

  const accessToken = signAccessToken({
    sub: user._id.toString(),
    role: user.role,
    teamId: user.teamId ? user.teamId.toString() : null,
  });

  return { user, accessToken, password, email };
}

export async function createTeam(moderatorId: string, name = 'Test Team') {
  return Team.create({ name, moderatorId });
}

export function authHeader(token: string): [string, string] {
  return ['Authorization', `Bearer ${token}`];
}
