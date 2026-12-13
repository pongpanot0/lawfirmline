// Local integration only. Run after seed-e2e.cjs, with its fixture path as the first argument.
const assert = require('node:assert/strict');
const f = JSON.parse(require('node:fs').readFileSync(process.argv[2], 'utf8'));
assert.ok(f.users.owner.email.endsWith('@example.test'));
const { PrismaClient } = require('../../api/src/generated/prisma');
const db = new PrismaClient(),
  mark = 'scope' + Date.now();
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.pathname, '/samnuan_mobile_e2e');
let second, creator;
const ids = [];
async function run() {
  const auth = await fetch('http://127.0.0.1:3101/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: f.users.owner.email, password: f.password }),
  }).then((r) => r.json());
  assert.equal(auth.user.firmId, f.firmId);
  assert.equal(auth.user.id, f.users.owner.id);
  const call = (path, method = 'GET', body) =>
    fetch('http://127.0.0.1:3101' + path, {
      method,
      headers: { Authorization: 'Bearer ' + auth.accessToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  second = await db.firm.create({
    data: { name: 'Synthetic second office', slug: mark, trialEndAt: new Date(Date.now() + 86400000) },
  });
  creator = await db.user.create({
    data: {
      firstName: 'Synthetic',
      lastName: 'Dual member',
      email: mark + '@example.test',
      passwordHash: 'disabled',
      role: 'LAWYER',
    },
  });
  await db.firmMember.createMany({
    data: [second.id, f.firmId].map((firmId) => ({ firmId, userId: creator.id, role: 'LAWYER' })),
  });
  for (const [i, firmId] of [f.firmId, second.id, null].entries()) {
    const t = await db.task.create({
      data: {
        title: mark + i,
        createdById: creator.id,
        assigneeId: creator.id,
        firmId,
        status: 'PENDING_REVIEW',
        reviewerId: f.users.owner.id,
      },
    });
    ids.push(t.id);
    const file = await db.taskAttachment.create({
      data: {
        taskId: t.id,
        filename: mark + i + '.txt',
        size: 7,
        storagePath: 'test-only/' + mark + i,
        mimeType: 'text/plain',
        uploadedById: creator.id,
      },
    });
    if (i) {
      assert.equal((await call('/tasks/' + t.id)).status, 404);
      assert.equal((await call('/tasks/' + t.id + '/attachments/' + file.id + '/download')).status, 404);
      assert.equal((await call('/todos/' + t.id + '/accept', 'POST', {})).status, 404);
      assert.equal(
        (await call('/todos/' + t.id + '/reject', 'POST', { reason: 'Return for revision' })).status,
        404,
      );
      assert.equal((await db.task.findUniqueOrThrow({ where: { id: t.id } })).status, 'PENDING_REVIEW');
    } else assert.equal((await call('/tasks/' + t.id)).status, 200);
  }
  // Leaving the second firm must not make the first office inherit a task without an office.
  await db.firmMember.deleteMany({ where: { userId: creator.id, firmId: second.id } });
  assert.equal((await call('/tasks/' + ids[2])).status, 404);
  assert.equal((await call('/todos/' + ids[2] + '/accept', 'POST', {})).status, 404);
  const results = await call('/documents/files?q=' + mark).then((r) => r.json());
  assert.deepEqual(
    results.items.map((row) => row.task.id),
    [ids[0]],
  );
  const reviews = await call('/todos?view=review').then((r) => r.json());
  assert.deepEqual(
    reviews.filter((t) => ids.includes(t.id)).map((t) => t.id),
    [ids[0]],
  );
  console.log(
    'PASS owner: explicit local office only, dual-member creator, foreign and ambiguous legacy rows hidden in review queue / filename search / download / approve / return',
  );
}
run()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.task.deleteMany({ where: { id: { in: ids } } });
    if (creator) {
      await db.firmMember.deleteMany({ where: { userId: creator.id } });
      await db.user.delete({ where: { id: creator.id } });
    }
    if (second) await db.firm.delete({ where: { id: second.id } });
    await db.$disconnect();
  });
