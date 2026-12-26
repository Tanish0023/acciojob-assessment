import { Router } from 'express';
import bcrypt from 'bcrypt';
import { UserRole } from '@prisma/client';
import { LoginSchema, SignupSchema, type AuthResponse, type UserPublic } from '@krikbuzz/shared';
import { prisma } from '../lib/prisma';
import { ConflictError, UnauthorizedError } from '../lib/errors';
import { validate } from '../middleware/validate';
import {
  clearAuthCookie,
  requireAuth,
  requireRole,
  setAuthCookie,
  signAuthToken,
} from '../middleware/auth';

export const authRouter = Router();

const BCRYPT_SALT_ROUNDS = 12;

function toPublicUser(user: {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}): UserPublic {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  };
}

authRouter.post('/signup', validate({ body: SignupSchema }), async (req, res, next) => {
  try {
    const { email, password, name } = req.body as {
      email: string;
      password: string;
      name: string;
    };

    const existingUser = await prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });

    if (existingUser) {
      throw new ConflictError('An account with this email already exists');
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);

    const createdUser = await prisma.user.create({
      data: {
        name,
        email,
        passwordHash,
        role: UserRole.FAN,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
      },
    });

    const token = signAuthToken({
      sub: createdUser.id,
      email: createdUser.email,
      role: createdUser.role,
    });

    const response: AuthResponse = {
      token,
      user: toPublicUser(createdUser),
    };

    setAuthCookie(res, token);
    res.status(201).json(response);
  } catch (error) {
    next(error);
  }
});

authRouter.post('/login', validate({ body: LoginSchema }), async (req, res, next) => {
  try {
    const { email, password } = req.body as {
      email: string;
      password: string;
    };

    const user = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        name: true,
        email: true,
        passwordHash: true,
        role: true,
      },
    });

    if (!user) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const passwordMatches = await bcrypt.compare(password, user.passwordHash);
    if (!passwordMatches) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const token = signAuthToken({
      sub: user.id,
      email: user.email,
      role: user.role,
    });

    const response: AuthResponse = {
      token,
      user: toPublicUser(user),
    };

    setAuthCookie(res, token);
    res.status(200).json(response);
  } catch (error) {
    next(error);
  }
});

authRouter.post('/logout', (_req, res) => {
  clearAuthCookie(res);
  res.status(200).json({ success: true });
});

authRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.sub },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        createdAt: true,
      },
    });

    if (!user) {
      throw new UnauthorizedError('User account no longer exists');
    }

    res.status(200).json({
      user: {
        ...toPublicUser(user),
        createdAt: user.createdAt.toISOString(),
      },
    });
  } catch (error) {
    next(error);
  }
});

authRouter.get('/admin-check', requireAuth, requireRole('ADMIN'), (req, res) => {
  res.status(200).json({
    authorized: true,
    role: req.user!.role,
  });
});
