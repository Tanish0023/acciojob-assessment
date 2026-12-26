import { EventEmitter } from 'events';
import Redis from 'ioredis';
import type { WsServerMessage } from '@krikbuzz/shared';
import { getEnv } from '../config/env';
import { logger } from './logger';

const MATCH_CHANNEL_PREFIX = 'krikbuzz:match:';
const MATCH_CHANNEL_SUFFIX = ':events';
const MATCH_CHANNEL_PATTERN = `${MATCH_CHANNEL_PREFIX}*${MATCH_CHANNEL_SUFFIX}`;

const localEmitter = new EventEmitter();
localEmitter.setMaxListeners(100);

let pubClient: Redis | null = null;
let subClient: Redis | null = null;
let pubConnected = false;
let subConnected = false;

function buildRedisClient(name: string): Redis {
  const env = getEnv();
  const client = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
    lazyConnect: true,
    retryStrategy: (times) => Math.min(times * 500, 5000),
  });

  client.on('error', (err) => {
    logger.warn({ client: name, err: err.message }, 'redis_client_error');
  });

  return client;
}

export function getMatchChannel(matchId: string): string {
  return `${MATCH_CHANNEL_PREFIX}${matchId}${MATCH_CHANNEL_SUFFIX}`;
}

export function isRedisReady(): boolean {
  return pubConnected && subConnected;
}

export async function initRedisPubSub(): Promise<void> {
  if (!pubClient) {
    pubClient = buildRedisClient('publisher');
    pubClient.on('ready', () => {
      pubConnected = true;
      logger.info('Redis publisher connected');
    });
    pubClient.on('close', () => {
      pubConnected = false;
    });
    pubClient.on('end', () => {
      pubConnected = false;
    });
    try {
      await pubClient.connect();
    } catch (err) {
      logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'Redis publisher initial connection failed; using local fallback until reconnected',
      );
    }
  }

  if (!subClient) {
    subClient = buildRedisClient('subscriber');
    subClient.on('ready', async () => {
      subConnected = true;
      logger.info('Redis subscriber connected');
      try {
        await subClient?.psubscribe(MATCH_CHANNEL_PATTERN);
      } catch (err) {
        logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Redis psubscribe failed',
        );
      }
    });
    subClient.on('close', () => {
      subConnected = false;
    });
    subClient.on('end', () => {
      subConnected = false;
    });
    subClient.on('pmessage', (_pattern, channel, message) => {
      const matchId = channel.slice(
        MATCH_CHANNEL_PREFIX.length,
        channel.length - MATCH_CHANNEL_SUFFIX.length,
      );
      try {
        const event = JSON.parse(message) as WsServerMessage;
        localEmitter.emit(matchId, event);
      } catch (err) {
        logger.warn(
          { channel, err: err instanceof Error ? err.message : String(err) },
          'Invalid JSON on Redis match channel',
        );
      }
    });

    try {
      await subClient.connect();
    } catch (err) {
      logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'Redis subscriber initial connection failed; using local fallback until reconnected',
      );
    }
  }
}

export async function publishMatchEvent(matchId: string, event: WsServerMessage): Promise<void> {
  if (pubClient && pubConnected) {
    try {
      await pubClient.publish(getMatchChannel(matchId), JSON.stringify(event));
      if (!subConnected) {
        localEmitter.emit(matchId, event);
      }
      return;
    } catch (err) {
      logger.warn(
        { matchId, err: err instanceof Error ? err.message : String(err) },
        'Redis publish failed; falling back to local emitter',
      );
    }
  }

  localEmitter.emit(matchId, event);
}

export function onMatchEvent(
  matchId: string,
  listener: (event: WsServerMessage) => void,
): () => void {
  localEmitter.on(matchId, listener);
  return () => {
    localEmitter.off(matchId, listener);
  };
}

const RELEASE_LOCK_SCRIPT = `
  if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
  else
    return 0
  end
`;

const RENEW_LOCK_SCRIPT = `
  if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("pexpire", KEYS[1], ARGV[2])
  else
    return 0
  end
`;

export async function acquireDistributedLock(
  key: string,
  ownerId: string,
  ttlMs: number,
): Promise<boolean> {
  if (!pubClient || !pubConnected) {
    // Graceful degradation if Redis is temporarily unavailable
    return true;
  }
  try {
    const res = await pubClient.set(key, ownerId, 'PX', ttlMs, 'NX');
    return res === 'OK';
  } catch {
    return false;
  }
}

export async function renewDistributedLock(
  key: string,
  ownerId: string,
  ttlMs: number,
): Promise<boolean> {
  if (!pubClient || !pubConnected) {
    return true;
  }
  try {
    const res = await pubClient.eval(RENEW_LOCK_SCRIPT, 1, key, ownerId, String(ttlMs));
    return Number(res) === 1;
  } catch {
    return false;
  }
}

export async function releaseDistributedLock(key: string, ownerId: string): Promise<void> {
  if (!pubClient || !pubConnected) {
    return;
  }
  try {
    await pubClient.eval(RELEASE_LOCK_SCRIPT, 1, key, ownerId);
  } catch {
    // Best-effort release
  }
}

const RATE_LIMIT_SCRIPT = `
  local current = redis.call("incr", KEYS[1])
  if current == 1 then
    redis.call("pexpire", KEYS[1], ARGV[1])
  end
  local ttl = redis.call("pttl", KEYS[1])
  return {current, ttl}
`;

export async function checkChatRateLimit(
  matchId: string,
  userId: string,
  maxRequests: number,
  windowMs: number,
): Promise<{ allowed: boolean; count: number; ttlMs: number }> {
  if (!pubClient || !pubConnected) {
    return { allowed: true, count: 1, ttlMs: windowMs };
  }

  const key = `krikbuzz:ratelimit:chat:${matchId}:${userId}`;
  const res = (await pubClient.eval(
    RATE_LIMIT_SCRIPT,
    1,
    key,
    String(windowMs),
  )) as [number, number];

  const count = Number(res[0]);
  const ttlMs = Math.max(0, Number(res[1]));
  return {
    allowed: count <= maxRequests,
    count,
    ttlMs,
  };
}

export async function closeRedisPubSub(): Promise<void> {
  pubConnected = false;
  subConnected = false;
  await Promise.allSettled([
    pubClient ? pubClient.quit() : Promise.resolve(),
    subClient ? subClient.quit() : Promise.resolve(),
  ]);
  pubClient = null;
  subClient = null;
}
