/**
 * test-match-cleanup-retention.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Unit tests for Open Match automatic cleanup and 10-day database retention.
 * Does NOT use mongodb-memory-server — all tests run in pure JS with mocks.
 * ─────────────────────────────────────────────────────────────────────────────
 */

let passed = 0;
let failed = 0;

function assert(condition, label) {
  if (condition) {
    console.log(`  ✅ PASS: ${label}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${label}`);
    failed++;
  }
}

// ─── Mock Match model helpers ─────────────────────────────────────────────────

function makeMatch(overrides = {}) {
  return {
    _id: 'match_' + Math.random().toString(36).slice(2),
    status: 'open',
    completedAt: null,
    startedAt: null,
    joinedPlayers: [],
    totalPlayers: 5,
    ...overrides,
  };
}

// Simulates the getMatches controller query: { status: 'open' }
function simulateGetMatches(matches) {
  return matches.filter((m) => m.status === 'open');
}

// Simulates the cleanup logic for started matches → completed
function simulateStartedMatchCleanup(matches, now = Date.now()) {
  const TEN_MINUTES_MS = 10 * 60 * 1000;
  const cutoff = new Date(now - TEN_MINUTES_MS);
  let count = 0;
  for (const m of matches) {
    if (m.status === 'started' && m.startedAt && new Date(m.startedAt) <= cutoff) {
      m.status = 'completed';
      m.completedAt = new Date(now);
      count++;
    }
  }
  return count;
}

// Simulates the 10-day retention deletion logic
function simulateRetentionCleanup(matches, now = Date.now()) {
  const TEN_DAYS_MS = 10 * 24 * 60 * 60 * 1000;
  const cutoff = new Date(now - TEN_DAYS_MS);
  const before = matches.length;
  const remaining = matches.filter(
    (m) => !(m.status === 'completed' && m.completedAt && new Date(m.completedAt) <= cutoff)
  );
  return { remaining, deleted: before - remaining.length };
}

// Simulates joinMatch guard
function simulateJoinMatch(match) {
  if (match.status === 'completed') return { ok: false, status: 400, message: 'Match already completed' };
  if (match.status === 'cancelled') return { ok: false, status: 400, message: 'Match is cancelled' };
  if (match.status === 'full') return { ok: false, status: 400, message: 'Match is full' };
  return { ok: true };
}

// Simulates startMatch guard
function simulateStartMatch(match) {
  if (match.status === 'completed') return { ok: false, status: 400, message: 'Match already completed' };
  if (match.status === 'cancelled') return { ok: false, status: 400, message: 'Match is cancelled' };
  return { ok: true };
}

// Simulates completeMatch (host-only)
function simulateCompleteMatch(match, requestUserId) {
  const hostId = (match.host?._id || match.host)?.toString();
  if (!hostId || hostId !== requestUserId) {
    return { ok: false, status: 403, message: 'Only the host can complete this match' };
  }
  if (match.status !== 'started') {
    return { ok: false, status: 400, message: 'Match is not in started state' };
  }
  match.status = 'completed';
  match.completedAt = new Date();
  return { ok: true, match };
}

// ─────────────────────────────────────────────────────────────────────────────
// TEST SUITE 1: Open Match listing
// ─────────────────────────────────────────────────────────────────────────────
console.log('\n📋 Suite 1: Open Match listing — completed matches must be excluded\n');

{
  const matches = [
    makeMatch({ status: 'open' }),
    makeMatch({ status: 'full' }),
    makeMatch({ status: 'started' }),
    makeMatch({ status: 'completed', completedAt: new Date() }),
    makeMatch({ status: 'cancelled' }),
  ];

  const visible = simulateGetMatches(matches);
  assert(visible.length === 1, 'Only 1 open match is returned');
  assert(visible[0].status === 'open', 'Returned match has status open');
  assert(!visible.some((m) => m.status === 'completed'), 'Completed match NOT in listing');
  assert(!visible.some((m) => m.status === 'cancelled'), 'Cancelled match NOT in listing');
  assert(!visible.some((m) => m.status === 'full'), 'Full match NOT in listing');
}

// ─────────────────────────────────────────────────────────────────────────────
// TEST SUITE 2: completedAt timestamp
// ─────────────────────────────────────────────────────────────────────────────
console.log('\n📋 Suite 2: completedAt timestamp is set on completion\n');

{
  const match = makeMatch({ status: 'started', startedAt: new Date(Date.now() - 15 * 60 * 1000), host: 'user_1' });

  // Via completeMatch controller
  const result = simulateCompleteMatch(match, 'user_1');
  assert(result.ok, 'completeMatch succeeds for host');
  assert(match.status === 'completed', 'Status set to completed');
  assert(match.completedAt instanceof Date, 'completedAt is a Date');
  assert(match.completedAt.getTime() <= Date.now(), 'completedAt is not in the future');
}

{
  const match = makeMatch({ status: 'started', host: 'user_1' });
  const result = simulateCompleteMatch(match, 'user_2');
  assert(!result.ok, 'Non-host cannot complete the match');
  assert(result.status === 403, 'Returns 403 for non-host');
  assert(match.status === 'started', 'Status unchanged after rejected completeMatch');
}

{
  const match = makeMatch({ status: 'open', host: 'user_1' });
  const result = simulateCompleteMatch(match, 'user_1');
  assert(!result.ok, 'Cannot complete a non-started match');
  assert(result.status === 400, 'Returns 400 for wrong status');
}

// ─────────────────────────────────────────────────────────────────────────────
// TEST SUITE 3: Started match auto-completion cleanup
// ─────────────────────────────────────────────────────────────────────────────
console.log('\n📋 Suite 3: Started match auto-completion (10-min timeout)\n');

{
  const now = Date.now();
  const matches = [
    makeMatch({ status: 'started', startedAt: new Date(now - 11 * 60 * 1000) }), // 11min ago → complete
    makeMatch({ status: 'started', startedAt: new Date(now - 5 * 60 * 1000) }),  // 5min ago  → keep
    makeMatch({ status: 'open' }),
    makeMatch({ status: 'full' }),
  ];

  const count = simulateStartedMatchCleanup(matches, now);
  assert(count === 1, 'Exactly 1 match auto-completed');
  assert(matches[0].status === 'completed', 'Stale started match → completed');
  assert(matches[0].completedAt instanceof Date, 'completedAt set on auto-complete');
  assert(matches[1].status === 'started', 'Recent started match untouched');
  assert(matches[2].status === 'open', 'Open match untouched by cleanup');
  assert(matches[3].status === 'full', 'Full match untouched by cleanup');
}

// ─────────────────────────────────────────────────────────────────────────────
// TEST SUITE 4: 10-day retention deletion
// ─────────────────────────────────────────────────────────────────────────────
console.log('\n📋 Suite 4: 10-day retention deletion logic\n');

{
  const now = Date.now();
  const TEN_DAYS = 10 * 24 * 60 * 60 * 1000;

  const matches = [
    // Should be DELETED
    makeMatch({ status: 'completed', completedAt: new Date(now - TEN_DAYS - 1000) }),    // 10d+1s ago
    makeMatch({ status: 'completed', completedAt: new Date(now - TEN_DAYS - 86400000) }), // 11 days ago

    // Should be KEPT
    makeMatch({ status: 'completed', completedAt: new Date(now - TEN_DAYS + 60000) }),   // 9d 23h 59m ago
    makeMatch({ status: 'completed', completedAt: new Date(now - 24 * 60 * 60 * 1000) }), // 1 day ago
    makeMatch({ status: 'open' }),
    makeMatch({ status: 'full' }),
    makeMatch({ status: 'started', startedAt: new Date() }),
    makeMatch({ status: 'cancelled' }),
    makeMatch({ status: 'completed', completedAt: null }), // null → keep (safe handling)
  ];

  const { remaining, deleted } = simulateRetentionCleanup(matches, now);
  assert(deleted === 2, `Deleted exactly 2 expired completed matches (got ${deleted})`);
  assert(remaining.length === 7, `7 records remain (got ${remaining.length})`);
  assert(!remaining.some((m) => m.status === 'completed' && m.completedAt && new Date(m.completedAt) <= new Date(now - TEN_DAYS)), 'No expired completed matches remain');
  assert(remaining.some((m) => m.status === 'open'), 'Open match preserved');
  assert(remaining.some((m) => m.status === 'full'), 'Full match preserved');
  assert(remaining.some((m) => m.status === 'started'), 'Started match preserved');
  assert(remaining.some((m) => m.status === 'cancelled'), 'Cancelled match preserved');
  assert(remaining.some((m) => m.status === 'completed' && m.completedAt === null), 'Completed match with null completedAt preserved (safe)');
}

// ─────────────────────────────────────────────────────────────────────────────
// TEST SUITE 5: Idempotent cleanup
// ─────────────────────────────────────────────────────────────────────────────
console.log('\n📋 Suite 5: Idempotent cleanup (safe to run multiple times)\n');

{
  const now = Date.now();
  const TEN_DAYS = 10 * 24 * 60 * 60 * 1000;

  let matches = [
    makeMatch({ status: 'completed', completedAt: new Date(now - TEN_DAYS - 1000) }),
    makeMatch({ status: 'open' }),
  ];

  // Run once
  const r1 = simulateRetentionCleanup(matches, now);
  matches = r1.remaining;
  assert(r1.deleted === 1, 'First run deletes 1 expired match');

  // Run again — nothing left to delete
  const r2 = simulateRetentionCleanup(matches, now);
  assert(r2.deleted === 0, 'Second run deletes 0 (idempotent)');
  assert(r2.remaining.length === 1, 'Only the open match remains after both runs');
}

// ─────────────────────────────────────────────────────────────────────────────
// TEST SUITE 6: joinMatch and startMatch reject completed matches
// ─────────────────────────────────────────────────────────────────────────────
console.log('\n📋 Suite 6: joinMatch / startMatch guard against completed matches\n');

{
  const completedMatch = makeMatch({ status: 'completed', completedAt: new Date() });
  const openMatch = makeMatch({ status: 'open' });

  const joinCompleted = simulateJoinMatch(completedMatch);
  assert(!joinCompleted.ok, 'joinMatch rejects completed match');
  assert(joinCompleted.status === 400, 'Returns 400 for join on completed');

  const joinOpen = simulateJoinMatch(openMatch);
  assert(joinOpen.ok, 'joinMatch allows open match');

  const startCompleted = simulateStartMatch(completedMatch);
  assert(!startCompleted.ok, 'startMatch rejects completed match');
  assert(startCompleted.status === 400, 'Returns 400 for start on completed');

  const startOpen = simulateStartMatch(openMatch);
  assert(startOpen.ok, 'startMatch allows open match');
}

// ─────────────────────────────────────────────────────────────────────────────
// RESULTS
// ─────────────────────────────────────────────────────────────────────────────
console.log('\n════════════════════════════════════════════════');
console.log(`  Results: ${passed} passed, ${failed} failed out of ${passed + failed} tests`);
console.log('════════════════════════════════════════════════\n');
if (failed > 0) process.exit(1);
