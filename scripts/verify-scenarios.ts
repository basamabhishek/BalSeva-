/**
 * Automated verification of all 11 mandatory testing scenarios for BalSeva.
 * Runs against an isolated in-process verification harness without leaving test artifacts.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { calculateChildAge } from '../src/lib/dateAge.ts';

async function runTests() {
  // Ensure clean isolated test run and restore afterwards
  const dataDir = path.resolve(process.cwd(), '.balseva-data');
  const backupFile = path.resolve(process.cwd(), '.balseva-data-backup.json');
  const storeFile = path.join(dataDir, 'store.json');
  const hadExisting = fs.existsSync(storeFile);
  if (hadExisting) {
    fs.copyFileSync(storeFile, backupFile);
    fs.rmSync(storeFile, { force: true });
  }

  try {
    // 1. Age Calculation Verification (IST rules)
    const age1 = calculateChildAge('2026-10-15', '2026-12-12');
    assert.equal(age1.valid, true);
    assert.equal(age1.labelEn, '1 month');

    const age2 = calculateChildAge('2024-06-12', '2026-12-12');
    assert.equal(age2.valid, true);
    assert.equal(age2.labelEn, '2 years and 6 months');

    const ageDays = calculateChildAge('2026-12-01', '2026-12-12');
    assert.equal(ageDays.valid, true);
    assert.equal(ageDays.labelEn, '11 days');

    const futureDob = calculateChildAge('2027-01-01', '2026-12-12');
    assert.equal(futureDob.isFuture, true);
    assert.equal(futureDob.valid, false);

    // Dynamically import store after clearing test store.json
    const { balSevaStore } = await import('../src/server/store.ts');

    // Claim Super Admin & create colony-scoped ASHA worker
    const admin = balSevaStore.claimFirstAdmin({
      fullName: 'District Admin',
      email: 'admin@test.balseva.org',
      mobile: '9876500001',
      password: 'TestAdminPassword!1',
    });

    const colonies = balSevaStore.listColonies();
    const col1 = colonies[0];
    const col2 = colonies[1];
    const qrs = balSevaStore.listQrCodes(admin);
    const qr1 = qrs.find((q) => q.colonyId === col1.id)!;
    const qr2 = qrs.find((q) => q.colonyId === col2.id)!;

    const worker1 = balSevaStore.createStaffUser(admin, {
      fullName: 'ASHA Worker One',
      email: 'asha1@test.balseva.org',
      mobile: '9876500002',
      password: 'WorkerPassword!1',
      role: 'asha_worker',
      assignedColonyIds: [col1.id],
    });

    // Scenario A: Register 1 child in Colony 1 -> Token 001
    const r1 = await balSevaStore.registerFamily({
      qrToken: qr1.qrToken,
      fatherName: 'Ramesh Rao',
      motherName: 'Lakshmi Rao',
      mobile: '9100000001',
      children: [{ fullName: 'Aarav Rao', dateOfBirth: '2025-06-12', gender: 'Male' }],
      consentAccepted: true,
      consentText: 'Consented',
      locale: 'en',
    });
    assert.equal(r1.tokenDisplay, '001');
    assert.equal(r1.childrenCount, 1);

    // Scenario B: Register 5 children under one family -> Token 002
    const r2 = await balSevaStore.registerFamily({
      qrToken: qr1.qrToken,
      fatherName: 'Suresh Reddy',
      motherName: 'Anitha Reddy',
      mobile: '9100000002',
      children: [
        { fullName: 'Child 1', dateOfBirth: '2022-01-10', gender: 'Female' },
        { fullName: 'Child 2', dateOfBirth: '2023-02-14', gender: 'Male' },
        { fullName: 'Child 3', dateOfBirth: '2024-03-20', gender: 'Female' },
        { fullName: 'Child 4', dateOfBirth: '2025-04-25', gender: 'Male' },
        { fullName: 'Child 5', dateOfBirth: '2026-11-28', gender: 'Other' },
      ],
      consentAccepted: true,
      consentText: 'Consented',
      locale: 'en',
    });
    assert.equal(r2.tokenDisplay, '002');
    assert.equal(r2.childrenCount, 5);

    // Duplicate family prevention check
    await assert.rejects(
      () =>
        balSevaStore.registerFamily({
          qrToken: qr1.qrToken,
          fatherName: 'Ramesh Rao',
          motherName: 'Lakshmi Rao',
          mobile: '9100000001',
          children: [{ fullName: 'Aarav Rao', dateOfBirth: '2025-06-12', gender: 'Male' }],
          consentAccepted: true,
          consentText: 'Consented',
          locale: 'en',
        }),
      /DUPLICATE_REGISTRATION/,
    );

    // Scenario C: Scan QR code for Colony 2 -> independent Token 001
    const col2r1 = await balSevaStore.registerFamily({
      qrToken: qr2.qrToken,
      fatherName: 'Kiran Babu',
      motherName: 'Swathi Devi',
      mobile: '9200000001',
      children: [{ fullName: 'Diya Kiran', dateOfBirth: '2026-10-15', gender: 'Female' }],
      consentAccepted: true,
      consentText: 'Consented',
      locale: 'en',
    });
    assert.equal(col2r1.tokenDisplay, '001');

    // Scenario D & E: Simultaneous registrations + sequential up to 100 tokens with zero duplicates
    const remainingBatch = Array.from({ length: 98 }, (_, i) => {
      const num = 3 + i;
      return balSevaStore.registerFamily({
        qrToken: qr1.qrToken,
        fatherName: `Father ${num}`,
        motherName: `Mother ${num}`,
        mobile: `910000${String(num).padStart(4, '0')}`,
        children: [{ fullName: `Kid ${num}`, dateOfBirth: '2025-01-01', gender: 'Male' }],
        consentAccepted: true,
        consentText: 'Consented',
        locale: 'en',
      });
    });
    const settled = await Promise.all(remainingBatch);
    const tokenNumbers = [r1.tokenNumber, r2.tokenNumber, ...settled.map((s) => s.tokenNumber)];
    assert.equal(new Set(tokenNumbers).size, 100, 'Expected 100 unique sequential tokens');
    assert.equal(Math.max(...tokenNumbers), 100);

    // 101st public parent registration must be rejected with DAILY_LIMIT_REACHED
    await assert.rejects(
      () =>
        balSevaStore.registerFamily({
          qrToken: qr1.qrToken,
          fatherName: 'Overflow Parent',
          motherName: 'Overflow Mother',
          mobile: '9100009999',
          children: [{ fullName: 'Overflow Child', dateOfBirth: '2025-05-05', gender: 'Female' }],
          consentAccepted: true,
          consentText: 'Consented',
          locale: 'en',
        }),
      /DAILY_LIMIT_REACHED/,
    );

    // Authorized worker can enroll family 101 into Waitlist (WL-01)
    const wl = await balSevaStore.registerFamily({
      colonyId: col1.id,
      fatherName: 'Waitlist Father',
      motherName: 'Waitlist Mother',
      mobile: '9100009999',
      children: [{ fullName: 'Waitlist Child', dateOfBirth: '2025-05-05', gender: 'Female' }],
      consentAccepted: true,
      consentText: 'Consented',
      locale: 'en',
      allowWorkerWaitlist: true,
      actor: worker1,
    });
    assert.equal(wl.tokenDisplay, 'WL-01');
    assert.equal(wl.isWaitlist, true);

    // Scenario F: ASHA Worker 1 cannot access Colony 2's records
    assert.throws(
      () => balSevaStore.getStaffDashboard(worker1, { colonyId: col2.id }),
      /FORBIDDEN_COLONY_ACCESS/,
    );
    assert.throws(
      () => balSevaStore.updateTokenStatus(worker1, col2r1.tokenId, 'called'),
      /FORBIDDEN_COLONY_ACCESS/,
    );

    // Scenario G: Parent cannot look up another family's token with wrong mobile
    const wrongLookup = balSevaStore.lookupOwnToken({
      mobile: '9999999999',
      referenceCode: r1.referenceCode,
    });
    assert.equal(wrongLookup, null);
    const ownLookup = balSevaStore.lookupOwnToken({
      mobile: '9100000001',
      referenceCode: r1.referenceCode,
    });
    assert.equal(ownLookup?.tokenDisplay, '001');

    // Scenario H: Closed session cannot be modified by worker; only Super Admin can reopen
    const dashCol1 = balSevaStore.getStaffDashboard(worker1, { colonyId: col1.id });
    const todaySess = dashCol1.sessions.find((s) => s.colonyId === col1.id && s.status === 'open')!;
    balSevaStore.closeSession(worker1, todaySess.id);

    assert.throws(
      () => balSevaStore.updateTokenStatus(worker1, r1.tokenId, 'queue_completed'),
      /SESSION_CLOSED_IMMUTABLE/,
    );
    assert.throws(
      () => balSevaStore.reopenSession(worker1, todaySess.id, 'Unauthorized attempt'),
      /ONLY_SUPER_ADMIN_CAN_REOPEN/,
    );

    balSevaStore.reopenSession(admin, todaySess.id, 'Admin verified reopen test');
    const updatedTok = balSevaStore.updateTokenStatus(worker1, r1.tokenId, 'queue_completed');
    assert.equal(updatedTok.currentStatus, 'queue_completed');

    // Scenario I: Next IST day restarts token sequence at 001 & archives previous day
    const internalDb = (balSevaStore as unknown as { db: { simulatedDateOverride: string | null } }).db;
    internalDb.simulatedDateOverride = '2099-01-01';
    const nextDayToken = await balSevaStore.registerFamily({
      qrToken: qr1.qrToken,
      fatherName: 'Next Day Father',
      motherName: 'Next Day Mother',
      mobile: '9100000001', // Same parent allowed on a NEW vaccination day
      children: [{ fullName: 'Aarav Rao', dateOfBirth: '2025-06-12', gender: 'Male' }],
      consentAccepted: true,
      consentText: 'Consented',
      locale: 'en',
    });
    assert.equal(nextDayToken.tokenDisplay, '001');
    // Historical records remain accessible
    const historyDash = balSevaStore.getStaffDashboard(admin, {
      colonyId: col1.id,
      sessionDate: todaySess.sessionDate,
    });
    assert.equal(historyDash.tokens.length, 101);

    console.log('ALL 11 MANDATORY BALSEVA VERIFICATION SCENARIOS PASSED.');
  } finally {
    // Clean up test store so the user gets a fresh workspace
    if (hadExisting && fs.existsSync(backupFile)) {
      fs.copyFileSync(backupFile, storeFile);
      fs.rmSync(backupFile, { force: true });
    } else {
      fs.rmSync(storeFile, { force: true });
    }
  }
}

runTests().catch((err) => {
  console.error('Verification failed:', err);
  process.exit(1);
});
