import { Role } from '../models/User';

export interface AuthenticatedUser {
  id: string;
  role: Role;
  teamId: string | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export {};
