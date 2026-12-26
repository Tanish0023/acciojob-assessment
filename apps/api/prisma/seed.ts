import 'dotenv/config';
import bcrypt from 'bcrypt';
import { PrismaClient, MatchStatus, UserRole } from '@prisma/client';

const prisma = new PrismaClient();
const BCRYPT_SALT_ROUNDS = 12;

async function main(): Promise<void> {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;
  const adminName = process.env.ADMIN_NAME?.trim() || 'Krikbuzz Admin';

  if (!adminEmail || !adminPassword) {
    throw new Error(
      'ADMIN_EMAIL and ADMIN_PASSWORD environment variables must be set before running the seed script.',
    );
  }

  if (adminPassword.length < 8) {
    throw new Error('ADMIN_PASSWORD must be at least 8 characters long.');
  }

  const passwordHash = await bcrypt.hash(adminPassword, BCRYPT_SALT_ROUNDS);

  const admin = await prisma.user.upsert({
    where: { email: adminEmail },
    update: {
      name: adminName,
      passwordHash,
      role: UserRole.ADMIN,
    },
    create: {
      name: adminName,
      email: adminEmail,
      passwordHash,
      role: UserRole.ADMIN,
    },
  });

  const demoMatch = await prisma.match.upsert({
    where: { id: 'demo' },
    update: {
      name: 'India vs Australia — Demo T20I',
      status: MatchStatus.LIVE,
      currentInnings: 1,
    },
    create: {
      id: 'demo',
      name: 'India vs Australia — Demo T20I',
      status: MatchStatus.LIVE,
      currentInnings: 1,
    },
  });

  const innings1 = await prisma.innings.upsert({
    where: {
      matchId_inningsNumber: {
        matchId: demoMatch.id,
        inningsNumber: 1,
      },
    },
    update: {
      battingTeam: 'India',
      bowlingTeam: 'Australia',
    },
    create: {
      matchId: demoMatch.id,
      inningsNumber: 1,
      battingTeam: 'India',
      bowlingTeam: 'Australia',
    },
  });

  const innings2 = await prisma.innings.upsert({
    where: {
      matchId_inningsNumber: {
        matchId: demoMatch.id,
        inningsNumber: 2,
      },
    },
    update: {
      battingTeam: 'Australia',
      bowlingTeam: 'India',
    },
    create: {
      matchId: demoMatch.id,
      inningsNumber: 2,
      battingTeam: 'Australia',
      bowlingTeam: 'India',
    },
  });

  console.log(
    JSON.stringify({
      level: 'info',
      message: 'Database seeded successfully',
      adminId: admin.id,
      matchId: demoMatch.id,
      inningsIds: [innings1.id, innings2.id],
    }),
  );
}

main()
  .catch((error) => {
    console.error(
      JSON.stringify({
        level: 'error',
        message: 'Database seed failed',
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
