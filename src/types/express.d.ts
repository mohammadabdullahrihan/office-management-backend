import { Role } from '../models/User';

export interface AuthenticatedUser {
  id: string;
  role: Role;
  teamId: string | null;
  /** The token says the user must change a temporary password first (P7-1). */
  mustChangePassword?: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export {};
