import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import { UserRole } from '@prisma/client';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

const app = createApp();

describe('Krikbuzz Live API - Phase 1', () => {
  const testPrefix = `test_${Date.now()}`;
  const fanEmail = `${testPrefix}_fan@example.com`;
  const fanPassword = 'Password123!';
  const adminEmail = `${testPrefix}_admin@example.com`;
  const adminPassword = 'AdminPassword123!';

  let fanToken = '';
  let adminToken = '';

  beforeAll(async () => {
    await prisma.$connect();

    const adminHash = await bcrypt.hash(adminPassword, 10);
    await prisma.user.create({
      data: {
        name: 'Test Admin',
        email: adminEmail,
        passwordHash: adminHash,
        role: UserRole.ADMIN,
      },
    });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: {
        email: { in: [fanEmail, adminEmail] },
      },
    });
    await prisma.$disconnect();
  });

  describe('GET /api/health', () => {
    it('returns { status: "ok" } with HTTP 200', async () => {
      const res = await request(app).get('/api/health');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: 'ok' });
    });
  });

  describe('Authentication & Authorization', () => {
    it('POST /api/auth/signup registers a new FAN user and omits passwordHash', async () => {
      const res = await request(app).post('/api/auth/signup').send({
        email: fanEmail,
        password: fanPassword,
        name: 'Test Fan',
      });

      expect(res.status).toBe(201);
      expect(typeof res.body.token).toBe('string');
      expect(res.body.user).toMatchObject({
        email: fanEmail,
        name: 'Test Fan',
        role: 'FAN',
      });
      expect(res.body.user.passwordHash).toBeUndefined();
      fanToken = res.body.token;
    });

    it('POST /api/auth/signup rejects attempts to pass role=ADMIN', async () => {
      const res = await request(app).post('/api/auth/signup').send({
        email: `${testPrefix}_hack@example.com`,
        password: fanPassword,
        name: 'Attacker',
        role: 'ADMIN',
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('POST /api/auth/signup returns 409 Conflict for duplicate email', async () => {
      const res = await request(app).post('/api/auth/signup').send({
        email: fanEmail,
        password: fanPassword,
        name: 'Duplicate Fan',
      });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('CONFLICT');
    });

    it('POST /api/auth/login authenticates valid credentials and returns JWT', async () => {
      const res = await request(app).post('/api/auth/login').send({
        email: fanEmail,
        password: fanPassword,
      });

      expect(res.status).toBe(200);
      expect(typeof res.body.token).toBe('string');
      expect(res.body.user).toMatchObject({
        email: fanEmail,
        name: 'Test Fan',
        role: 'FAN',
      });
      expect(res.body.user.passwordHash).toBeUndefined();
    });

    it('POST /api/auth/login returns 401 for invalid password or unknown email', async () => {
      const wrongPass = await request(app).post('/api/auth/login').send({
        email: fanEmail,
        password: 'WrongPassword!',
      });
      expect(wrongPass.status).toBe(401);
      expect(wrongPass.body.error.code).toBe('UNAUTHORIZED');

      const unknownEmail = await request(app).post('/api/auth/login').send({
        email: 'nobody@example.com',
        password: fanPassword,
      });
      expect(unknownEmail.status).toBe(401);
      expect(unknownEmail.body.error.code).toBe('UNAUTHORIZED');
    });

    it('GET /api/auth/me returns 401 when unauthenticated or token is invalid', async () => {
      const noHeader = await request(app).get('/api/auth/me');
      expect(noHeader.status).toBe(401);

      const badToken = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Bearer invalid.jwt.token');
      expect(badToken.status).toBe(401);

      const validRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${fanToken}`);
      expect(validRes.status).toBe(200);
      expect(validRes.body.user.email).toBe(fanEmail);
    });

    it('GET /api/auth/admin-check enforces ADMIN role authorization', async () => {
      const fanAttempt = await request(app)
        .get('/api/auth/admin-check')
        .set('Authorization', `Bearer ${fanToken}`);
      expect(fanAttempt.status).toBe(403);
      expect(fanAttempt.body.error.code).toBe('FORBIDDEN');

      const adminLogin = await request(app).post('/api/auth/login').send({
        email: adminEmail,
        password: adminPassword,
      });
      expect(adminLogin.status).toBe(200);
      adminToken = adminLogin.body.token;

      const adminAttempt = await request(app)
        .get('/api/auth/admin-check')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(adminAttempt.status).toBe(200);
      expect(adminAttempt.body).toEqual({ authorized: true, role: 'ADMIN' });
    });

    it('POST /api/matches/demo/simulate enforces ADMIN role and records a ball', async () => {
      const unauth = await request(app).post('/api/matches/demo/simulate').send({});
      expect(unauth.status).toBe(401);

      const fanAttempt = await request(app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({});
      expect(fanAttempt.status).toBe(403);

      const adminAttempt = await request(app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ runs: 4, batsman: 'Virat Kohli', bowler: 'Pat Cummins' });
      expect(adminAttempt.status).toBe(201);
      expect(adminAttempt.body.success).toBe(true);
      expect(adminAttempt.body.event.type).toBe('ball');
      expect(adminAttempt.body.event.ball.runs).toBe(4);
    });
  });

  describe('Readiness Endpoint', () => {
    it('GET /api/ready returns database and redis status', async () => {
      const res = await request(app).get('/api/ready');
      expect(res.status).toBe(200);
      expect(res.body.checks.database).toBe('up');
    });
  });

  describe('Foundational Match Endpoints', () => {
    it('GET /api/matches returns available matches including seeded demo match', async () => {
      const res = await request(app).get('/api/matches');
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.matches)).toBe(true);
      const demo = res.body.matches.find((m: { id: string }) => m.id === 'demo');
      expect(demo).toBeDefined();
      expect(demo.status).toBe('LIVE');
    });

    it('GET /api/matches/demo/balls?since=0 returns { balls: [...] }', async () => {
      const res = await request(app).get('/api/matches/demo/balls?since=0');
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.balls)).toBe(true);
    });

    it('GET /api/matches/nonexistent/balls returns 404', async () => {
      const res = await request(app).get('/api/matches/nonexistent/balls?since=0');
      expect(res.status).toBe(404);
    });
  });
});
