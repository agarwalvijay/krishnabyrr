// Admin access control: customer tokens are refused on admin routes, and
// admin login is throttled after repeated wrong passwords.

import request from 'supertest';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';

import app from '../app';
import { createTestPool } from '../db/client';
import { closeRedis, getRedisClient } from '../redis';

const JWT_SECRET = process.env.JWT_SECRET as string;
let db: Pool;

async function cleanup() {
  await db.query(`DELETE FROM customers WHERE email LIKE '%@acl.test'`);
  const redis = await getRedisClient();
  const keys = await redis.keys('rl:*');
  if (keys.length) await redis.del(keys);
}

beforeAll(async () => { db = createTestPool(); await cleanup(); });
afterEach(cleanup);
afterAll(async () => { await cleanup(); await db.end(); await closeRedis(); });

describe('admin routes', () => {
  it('refuse a customer token', async () => {
    const { rows: [c] } = await db.query<{ id: string }>(
      `INSERT INTO customers (email, name) VALUES ('cust@acl.test', 'ACL Test') RETURNING id`);
    const token = jwt.sign({ id: c.id, email: null, name: 'T', phone: null, sub: 'customer' }, JWT_SECRET, { expiresIn: '1h' });
    const res = await request(app).get('/api/admin/dashboard').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
  });
});

describe('admin login throttling', () => {
  it('blocks an admin account after 10 failed passwords', async () => {
    for (let i = 0; i < 10; i++) {
      await request(app).post('/api/admin/auth/login')
        .send({ email: 'nobody-admin@acl.test', password: 'wrong-password' });
    }
    const blocked = await request(app).post('/api/admin/auth/login')
      .send({ email: 'nobody-admin@acl.test', password: 'wrong-password' });
    expect(blocked.status).toBe(429);
  }, 60_000);
});
