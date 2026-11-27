const Notification = require('./models/Notification');
const Match = require('./models/Match');
const { recoverOrphanedSlots } = require('./utils/slotRecoveryService');
const { recoverCancelledBookings } = require('./utils/cancellationRecoveryService');

// Runs daily (every 24 hours) to delete notifications older than 90 days
const initAutoCleanup = () => {
  let recoveryRunning = false;
  const bookingRecoveryJob = async () => {
    if (recoveryRunning) return;
    recoveryRunning = true;
    try {
      await recoverOrphanedSlots();
      await recoverCancelledBookings();
    } catch (err) {
      console.error('❌ [CLEANUP] Booking recovery failed:', err.message);
    } finally {
      recoveryRunning = false;
    }
  };

  bookingRecoveryJob();
  setInterval(bookingRecoveryJob, 60 * 1000);
  console.log('⏰ [CLEANUP] Booking and slot recovery scheduled (runs every 60 seconds).');

  // --- Existing: Notification cleanup ---
  const notificationCleanupJob = async () => {
    try {
      const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
      const result = await Notification.deleteMany({
        createdAt: { $lt: ninetyDaysAgo }
      });
      console.log(`🧹 [CLEANUP] Notification Auto Cleanup finished. Deleted ${result.deletedCount} notifications older than 90 days.`);
    } catch (err) {
      console.error('❌ [CLEANUP] Notification Auto Cleanup failed:', err.message);
    }
  };

  // Run immediately on boot
  notificationCleanupJob();

  // Run every 24 hours
  setInterval(notificationCleanupJob, 24 * 60 * 60 * 1000);
  console.log('⏰ [CLEANUP] Notification Auto Cleanup job scheduled (runs every 24 hours).');

  // --- Started match cleanup: auto-complete after 10 minutes ---
  const TEN_MINUTES_MS = 10 * 60 * 1000;

  const startedMatchCleanupJob = async () => {
    try {
      const cutoff = new Date(Date.now() - TEN_MINUTES_MS);
      // Transition started matches older than 10 minutes to 'completed'
      // so they are retained for 10 days then automatically purged.
      const result = await Match.updateMany(
        {
          status: 'started',
          startedAt: { $lte: cutoff }
        },
        { $set: { status: 'completed', completedAt: new Date() } }
      );
      if (result.modifiedCount > 0) {
        console.log(`🧹 [CLEANUP] Started Match Cleanup: auto-completed ${result.modifiedCount} started match(es) older than 10 minutes.`);
      }
    } catch (err) {
      console.error('❌ [CLEANUP] Started Match Cleanup failed:', err.message);
    }
  };

  // Run immediately on boot (handles server restart recovery)
  startedMatchCleanupJob();

  // Run every minute to catch matches within ~10s of the 10-minute window
  setInterval(startedMatchCleanupJob, 60 * 1000);
  console.log('⏰ [CLEANUP] Started Match Cleanup job scheduled (runs every 60 seconds).');

  // --- Completed match retention: permanently delete after 10 days ---
  const TEN_DAYS_MS = 10 * 24 * 60 * 60 * 1000;

  const completedMatchRetentionCleanupJob = async () => {
    try {
      const cutoff = new Date(Date.now() - TEN_DAYS_MS);
      const result = await Match.deleteMany({
        status: 'completed',
        completedAt: { $lte: cutoff, $ne: null }
      });
      if (result.deletedCount > 0) {
        console.log(`🧹 [CLEANUP] Completed Match Retention: permanently deleted ${result.deletedCount} match(es) completed more than 10 days ago.`);
      }
    } catch (err) {
      console.error('❌ [CLEANUP] Completed Match Retention cleanup failed:', err.message);
    }
  };

  // Run immediately on boot to handle any stale records surviving a Render sleep/restart
  completedMatchRetentionCleanupJob();

  // Run hourly as a secondary safety net while the server is awake
  setInterval(completedMatchRetentionCleanupJob, 60 * 60 * 1000);
  console.log('⏰ [CLEANUP] Completed Match Retention job scheduled (runs every hour).');
};

module.exports = { initAutoCleanup };
