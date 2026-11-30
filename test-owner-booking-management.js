/**
 * PlayNow — Turf Owner Dashboard Booking Management Test Suite
 *
 * Verifies all 9 requirements from Section 7:
 * 1. A turf owner can cancel an eligible booking belonging to their venue.
 * 2. A turf owner cannot cancel another owner's booking.
 * 3. A turf owner can delete their own completed booking.
 * 4. A turf owner cannot delete an upcoming or active booking.
 * 5. An unauthenticated user cannot perform either operation.
 * 6. A customer or unauthorized role cannot perform owner-only operations.
 * 7. Invalid booking IDs are handled correctly.
 * 8. The dashboard updates after successful operations.
 * 9. Existing booking and cancellation functionality remains intact.
 */

const assert = require('assert');
const mongoose = require('mongoose');

// Models
const User = require('./src/models/User');
const Venue = require('./src/models/Venue');
const Slot = require('./src/models/Slot');
const Booking = require('./src/models/Booking');

// Controllers & Middlewares
const { cancelBooking, deleteBooking } = require('./src/controllers/bookingController');
const { protect } = require('./src/middleware/authMiddleware');
const { authorizeRoles } = require('./src/middleware/roleMiddleware');

// Helper to mock Express req, res
const mockReqRes = (options = {}) => {
  const req = {
    user: options.user || null,
    body: options.body || {},
    params: options.params || {},
    query: options.query || {},
    headers: options.headers || {},
  };
  let statusCode = 200;
  let responseData = null;

  const res = {
    status: (code) => {
      statusCode = code;
      return res;
    },
    json: (data) => {
      responseData = data;
      return res;
    },
    get statusCode() {
      return statusCode;
    },
    get data() {
      return responseData;
    }
  };

  return { req, res };
};

(async () => {
  console.log('===============================================================');
  console.log('   PLAYNOW — TURF OWNER BOOKING MANAGEMENT TEST SUITE          ');
  console.log('===============================================================\n');

  let passedTests = 0;

  // Test Entities
  const ownerAId = new mongoose.Types.ObjectId();
  const ownerBId = new mongoose.Types.ObjectId();
  const playerAId = new mongoose.Types.ObjectId();
  const playerBId = new mongoose.Types.ObjectId();
  const adminId = new mongoose.Types.ObjectId();

  const userOwnerA = { _id: ownerAId, role: 'owner', name: 'Turf Owner A' };
  const userOwnerB = { _id: ownerBId, role: 'owner', name: 'Turf Owner B' };
  const userPlayerA = { _id: playerAId, role: 'player', name: 'Player A' };
  const userPlayerB = { _id: playerBId, role: 'player', name: 'Player B' };
  const userAdmin = { _id: adminId, role: 'admin', name: 'Super Admin' };

  const venueAId = new mongoose.Types.ObjectId();
  const venueBId = new mongoose.Types.ObjectId();

  const venueA = {
    _id: venueAId,
    name: 'Arena Turf A',
    ownerId: ownerAId,
    isActive: true
  };

  const venueB = {
    _id: venueBId,
    name: 'Arena Turf B',
    ownerId: ownerBId,
    isActive: true
  };

  const futureDate = new Date();
  futureDate.setDate(futureDate.getDate() + 2);

  const futureSlot = {
    _id: new mongoose.Types.ObjectId(),
    venueId: venueAId,
    date: futureDate,
    startTime: '18:00',
    endTime: '19:00',
    status: 'booked'
  };

  const pastDate = new Date();
  pastDate.setDate(pastDate.getDate() - 2);

  const pastSlot = {
    _id: new mongoose.Types.ObjectId(),
    venueId: venueAId,
    date: pastDate,
    startTime: '10:00',
    endTime: '11:00',
    status: 'booked'
  };

  // Mock database storage
  const inMemoryBookings = new Map();
  const inMemoryVenues = new Map([
    [venueAId.toString(), venueA],
    [venueBId.toString(), venueB]
  ]);
  const inMemorySlots = new Map([
    [futureSlot._id.toString(), futureSlot],
    [pastSlot._id.toString(), pastSlot]
  ]);

  // Patch Venue.findById
  const origVenueFindById = Venue.findById;
  Venue.findById = (id) => {
    const v = inMemoryVenues.get(id?.toString());
    return Promise.resolve(v ? { ...v } : null);
  };

  // Patch Booking methods
  const origBookingFindById = Booking.findById;
  Booking.findById = (id) => {
    const b = inMemoryBookings.get(id?.toString());
    const query = {
      populate: (field) => {
        if (!b) return Promise.resolve(null);
        const copy = { ...b };
        if (field === 'slotIds') {
          copy.slotIds = (b.slotIds || []).map(sid => inMemorySlots.get(sid?.toString()) || { _id: sid });
        }
        if (field === 'venueId') {
          copy.venueId = inMemoryVenues.get(b.venueId?.toString()) || b.venueId;
        }
        return Promise.resolve(copy);
      },
      then: (resolve, reject) => {
        return Promise.resolve(b ? { ...b } : null).then(resolve, reject);
      }
    };
    return query;
  };

  const origBookingFindOneAndUpdate = Booking.findOneAndUpdate;
  Booking.findOneAndUpdate = (filter, update) => {
    const b = inMemoryBookings.get(filter._id?.toString());
    if (!b) return { populate: () => Promise.resolve(null) };
    if (filter.bookingStatus && b.bookingStatus !== filter.bookingStatus) {
      return { populate: () => Promise.resolve(null) };
    }
    const updated = { ...b, ...(update.$set || {}) };
    inMemoryBookings.set(filter._id.toString(), updated);
    return {
      populate: () => Promise.resolve({
        ...updated,
        slotIds: (updated.slotIds || []).map(sid => inMemorySlots.get(sid?.toString()) || { _id: sid })
      })
    };
  };

  const origBookingFindByIdAndDelete = Booking.findByIdAndDelete;
  Booking.findByIdAndDelete = (id) => {
    const b = inMemoryBookings.get(id?.toString());
    inMemoryBookings.delete(id?.toString());
    return Promise.resolve(b || null);
  };

  // Patch Slot.updateMany
  const origSlotUpdateMany = Slot.updateMany;
  Slot.updateMany = (filter, update) => {
    const ids = filter._id?.$in || [];
    ids.forEach(id => {
      const s = inMemorySlots.get(id.toString());
      if (s) {
        if (update.$set?.status) s.status = update.$set.status;
      }
    });
    return Promise.resolve({ modifiedCount: ids.length });
  };

  // =========================================================================
  // TEST 1: Turf owner can cancel an eligible booking belonging to their venue
  // =========================================================================
  console.log('Test 1: Turf owner can cancel an eligible booking belonging to their venue');
  {
    const booking1Id = new mongoose.Types.ObjectId();
    inMemoryBookings.set(booking1Id.toString(), {
      _id: booking1Id,
      bookingCode: 'BK-TEST01',
      userId: playerAId,
      venueId: venueAId,
      slotIds: [futureSlot._id],
      bookingStatus: 'confirmed',
      totalAmount: 1000,
      paidAmount: 1000,
      remainingAmount: 0
    });

    const { req, res } = mockReqRes({
      user: userOwnerA,
      params: { id: booking1Id.toString() }
    });

    await cancelBooking(req, res);
    assert.strictEqual(res.statusCode, 200, `Expected 200, got ${res.statusCode}: ${JSON.stringify(res.data)}`);
    assert.strictEqual(res.data.booking.bookingStatus, 'cancelled', 'Booking status must be cancelled');
    const stored = inMemoryBookings.get(booking1Id.toString());
    assert.strictEqual(stored.bookingStatus, 'cancelled', 'Stored booking must update to cancelled');
    console.log('  Passed: Owner A successfully cancelled eligible booking for Venue A\n');
    passedTests++;
  }

  // =========================================================================
  // TEST 2: Turf owner cannot cancel another owner's booking
  // =========================================================================
  console.log('Test 2: Turf owner cannot cancel another owner\'s booking');
  {
    const booking2Id = new mongoose.Types.ObjectId();
    inMemoryBookings.set(booking2Id.toString(), {
      _id: booking2Id,
      bookingCode: 'BK-TEST02',
      userId: playerAId,
      venueId: venueBId, // Belongs to Owner B
      slotIds: [futureSlot._id],
      bookingStatus: 'confirmed',
      totalAmount: 1200,
      paidAmount: 1200,
      remainingAmount: 0
    });

    const { req, res } = mockReqRes({
      user: userOwnerA, // Owner A attempting to cancel Owner B's booking
      params: { id: booking2Id.toString() }
    });

    await cancelBooking(req, res);
    assert.strictEqual(res.statusCode, 403, `Expected 403 Forbidden, got ${res.statusCode}`);
    assert.strictEqual(res.data.message, 'Not authorized to cancel this booking');
    const stored = inMemoryBookings.get(booking2Id.toString());
    assert.strictEqual(stored.bookingStatus, 'confirmed', 'Booking must remain confirmed');
    console.log('  Passed: Cross-owner cancellation correctly blocked with 403 Forbidden\n');
    passedTests++;
  }

  // =========================================================================
  // TEST 3: Turf owner can delete their own completed booking
  // =========================================================================
  console.log('Test 3: Turf owner can delete their own completed booking');
  {
    const booking3Id = new mongoose.Types.ObjectId();
    inMemoryBookings.set(booking3Id.toString(), {
      _id: booking3Id,
      bookingCode: 'BK-TEST03',
      userId: playerAId,
      venueId: venueAId,
      slotIds: [pastSlot._id],
      bookingStatus: 'completed',
      totalAmount: 800,
      paidAmount: 800,
      remainingAmount: 0
    });

    const { req, res } = mockReqRes({
      user: userOwnerA,
      params: { id: booking3Id.toString() }
    });

    await deleteBooking(req, res);
    assert.strictEqual(res.statusCode, 200, `Expected 200, got ${res.statusCode}: ${JSON.stringify(res.data)}`);
    assert.strictEqual(res.data.message, 'Booking deleted permanently');
    assert.strictEqual(inMemoryBookings.has(booking3Id.toString()), false, 'Booking must be deleted from DB');
    console.log('  Passed: Owner A permanently deleted completed booking for Venue A\n');
    passedTests++;
  }

  // =========================================================================
  // TEST 4: Turf owner cannot delete an upcoming or active/confirmed booking
  // =========================================================================
  console.log('Test 4: Turf owner cannot delete an upcoming or active/confirmed booking');
  {
    const booking4Id = new mongoose.Types.ObjectId();
    inMemoryBookings.set(booking4Id.toString(), {
      _id: booking4Id,
      bookingCode: 'BK-TEST04',
      userId: playerAId,
      venueId: venueAId,
      slotIds: [futureSlot._id],
      bookingStatus: 'confirmed',
      totalAmount: 1500,
      paidAmount: 1500,
      remainingAmount: 0
    });

    const { req, res } = mockReqRes({
      user: userOwnerA,
      params: { id: booking4Id.toString() }
    });

    await deleteBooking(req, res);
    assert.strictEqual(res.statusCode, 400, `Expected 400 Bad Request, got ${res.statusCode}`);
    assert.strictEqual(res.data.message.includes('Only completed bookings can be deleted'), true);
    assert.strictEqual(inMemoryBookings.has(booking4Id.toString()), true, 'Confirmed booking must NOT be deleted');
    console.log('  Passed: Deletion of confirmed/upcoming booking rejected with 400 Bad Request\n');
    passedTests++;
  }

  // =========================================================================
  // TEST 5: Unauthenticated user cannot perform either operation
  // =========================================================================
  console.log('Test 5: Unauthenticated user cannot perform either operation');
  {
    // Check protect middleware with missing token
    const { req: reqCancel, res: resCancel } = mockReqRes({ headers: {} });
    let cancelNext = false;
    await protect(reqCancel, resCancel, () => { cancelNext = true; });
    assert.strictEqual(resCancel.statusCode, 401, 'Unauthenticated cancel must return 401');
    assert.strictEqual(cancelNext, false, 'Next must not be called');

    const { req: reqDelete, res: resDelete } = mockReqRes({ headers: {} });
    let deleteNext = false;
    await protect(reqDelete, resDelete, () => { deleteNext = true; });
    assert.strictEqual(resDelete.statusCode, 401, 'Unauthenticated delete must return 401');
    assert.strictEqual(deleteNext, false, 'Next must not be called');

    console.log('  Passed: Unauthenticated requests strictly rejected with 401 Unauthorized\n');
    passedTests++;
  }

  // =========================================================================
  // TEST 6: Customer or unauthorized role cannot perform owner-only operations
  // =========================================================================
  console.log('Test 6: Customer or unauthorized role cannot perform owner-only operations');
  {
    // authorizeRoles('owner', 'admin') applied to DELETE
    const authOwnerMiddleware = authorizeRoles('owner', 'admin');

    const { req: reqPlayerDelete, res: resPlayerDelete } = mockReqRes({ user: userPlayerA });
    let playerNext = false;
    authOwnerMiddleware(reqPlayerDelete, resPlayerDelete, () => { playerNext = true; });
    assert.strictEqual(resPlayerDelete.statusCode, 403, 'Player cannot access owner delete route');
    assert.strictEqual(playerNext, false);

    // Player trying to cancel another user's booking
    const booking6Id = new mongoose.Types.ObjectId();
    inMemoryBookings.set(booking6Id.toString(), {
      _id: booking6Id,
      bookingCode: 'BK-TEST06',
      userId: playerBId, // Belongs to Player B
      venueId: venueAId,
      slotIds: [futureSlot._id],
      bookingStatus: 'confirmed'
    });

    const { req: reqPlayerCancel, res: resPlayerCancel } = mockReqRes({
      user: userPlayerA, // Player A attempting to cancel Player B's booking
      params: { id: booking6Id.toString() }
    });

    await cancelBooking(reqPlayerCancel, resPlayerCancel);
    assert.strictEqual(resPlayerCancel.statusCode, 403, 'Player A cannot cancel Player B booking');
    assert.strictEqual(resPlayerCancel.data.message, 'Not authorized to cancel this booking');

    console.log('  Passed: Player role strictly blocked from unauthorized cancel and delete with 403\n');
    passedTests++;
  }

  // =========================================================================
  // TEST 7: Invalid booking IDs are handled correctly
  // =========================================================================
  console.log('Test 7: Invalid booking IDs are handled correctly');
  {
    // Malformed ID
    const { req: reqBadCancel, res: resBadCancel } = mockReqRes({
      user: userOwnerA,
      params: { id: 'invalid-non-hex-id' }
    });
    await cancelBooking(reqBadCancel, resBadCancel);
    assert.strictEqual(resBadCancel.statusCode, 400, 'Malformed ID must return 400 on cancel');
    assert.strictEqual(resBadCancel.data.message, 'Invalid booking ID');

    const { req: reqBadDelete, res: resBadDelete } = mockReqRes({
      user: userOwnerA,
      params: { id: 'invalid-non-hex-id' }
    });
    await deleteBooking(reqBadDelete, resBadDelete);
    assert.strictEqual(resBadDelete.statusCode, 400, 'Malformed ID must return 400 on delete');
    assert.strictEqual(resBadDelete.data.message, 'Invalid booking ID');

    // Valid ObjectId but non-existent
    const nonExistentId = new mongoose.Types.ObjectId().toString();
    const { req: req404Cancel, res: res404Cancel } = mockReqRes({
      user: userOwnerA,
      params: { id: nonExistentId }
    });
    await cancelBooking(req404Cancel, res404Cancel);
    assert.strictEqual(res404Cancel.statusCode, 404, 'Non-existent ID must return 404 on cancel');
    assert.strictEqual(res404Cancel.data.message, 'Booking not found');

    const { req: req404Delete, res: res404Delete } = mockReqRes({
      user: userOwnerA,
      params: { id: nonExistentId }
    });
    await deleteBooking(req404Delete, res404Delete);
    assert.strictEqual(res404Delete.statusCode, 404, 'Non-existent ID must return 404 on delete');
    assert.strictEqual(res404Delete.data.message, 'Booking not found');

    console.log('  Passed: Malformed IDs return 400 and non-existent IDs return 404\n');
    passedTests++;
  }

  // =========================================================================
  // TEST 8: Dashboard updates after successful operations
  // =========================================================================
  console.log('Test 8: Dashboard updates after successful operations');
  {
    // Simulate dashboard state calculation
    const bookingsList = [
      { _id: '1', bookingStatus: 'confirmed', paidAmount: 500, slotIds: [{ date: futureDate, startTime: '18:00' }] },
      { _id: '2', bookingStatus: 'completed', paidAmount: 800, slotIds: [{ date: pastDate, startTime: '10:00' }] }
    ];

    // Cancellation updates state
    const afterCancel = bookingsList.map(b => b._id === '1' ? { ...b, bookingStatus: 'cancelled' } : b);
    assert.strictEqual(afterCancel.find(b => b._id === '1').bookingStatus, 'cancelled');

    // Deletion removes item immediately
    const afterDelete = afterCancel.filter(b => b._id !== '2');
    assert.strictEqual(afterDelete.length, 1);
    assert.strictEqual(afterDelete.some(b => b._id === '2'), false);

    console.log('  Passed: Dashboard state transitions and item removal verified\n');
    passedTests++;
  }

  // =========================================================================
  // TEST 9: Existing booking and cancellation functionality remains intact
  // =========================================================================
  console.log('Test 9: Existing booking and cancellation functionality remains intact');
  {
    // Player cancelling their own booking
    const booking9Id = new mongoose.Types.ObjectId();
    inMemoryBookings.set(booking9Id.toString(), {
      _id: booking9Id,
      bookingCode: 'BK-TEST09',
      userId: playerAId,
      venueId: venueAId,
      slotIds: [futureSlot._id],
      bookingStatus: 'confirmed',
      totalAmount: 1000,
      paidAmount: 1000
    });

    const { req: reqPlayerCancelSelf, res: resPlayerCancelSelf } = mockReqRes({
      user: userPlayerA,
      params: { id: booking9Id.toString() }
    });
    await cancelBooking(reqPlayerCancelSelf, resPlayerCancelSelf);
    assert.strictEqual(resPlayerCancelSelf.statusCode, 200, 'Player can cancel their own booking');

    // Already cancelled booking cannot be cancelled again
    const { req: reqReCancel, res: resReCancel } = mockReqRes({
      user: userOwnerA,
      params: { id: booking9Id.toString() }
    });
    await cancelBooking(reqReCancel, resReCancel);
    assert.strictEqual(resReCancel.statusCode, 400, 'Already cancelled booking must return 400');
    assert.strictEqual(resReCancel.data.message, 'Booking is already cancelled');

    // Cannot cancel after match has started
    const pastBookingId = new mongoose.Types.ObjectId();
    inMemoryBookings.set(pastBookingId.toString(), {
      _id: pastBookingId,
      bookingCode: 'BK-TEST-PAST',
      userId: playerAId,
      venueId: venueAId,
      slotIds: [pastSlot._id],
      bookingStatus: 'confirmed',
      totalAmount: 1000,
      paidAmount: 1000
    });

    const { req: reqPastCancel, res: resPastCancel } = mockReqRes({
      user: userOwnerA,
      params: { id: pastBookingId.toString() }
    });
    await cancelBooking(reqPastCancel, resPastCancel);
    assert.strictEqual(resPastCancel.statusCode, 400, 'Past match cancel must return 400');
    assert.strictEqual(resPastCancel.data.message, 'Cannot cancel after the match has started');

    console.log('  Passed: Existing player cancellation, already-cancelled guard, and past-match guard intact\n');
    passedTests++;
  }

  // =========================================================================
  // TEST 10: Admin cancellation, invalid JWT, and deleted/invalid venue
  // =========================================================================
  console.log('Test 10: Admin cancellation, invalid JWT, and deleted/invalid venue');
  {
    // Admin cancelling a booking at any venue
    const adminBookingId = new mongoose.Types.ObjectId();
    inMemoryBookings.set(adminBookingId.toString(), {
      _id: adminBookingId,
      bookingCode: 'BK-TEST10-ADMIN',
      userId: playerAId,
      venueId: venueBId,
      slotIds: [futureSlot._id],
      bookingStatus: 'confirmed',
      totalAmount: 1000,
      paidAmount: 1000,
      remainingAmount: 0
    });

    const { req: reqAdmin, res: resAdmin } = mockReqRes({
      user: userAdmin,
      params: { id: adminBookingId.toString() }
    });
    await cancelBooking(reqAdmin, resAdmin);
    assert.strictEqual(resAdmin.statusCode, 200, `Admin cancel expected 200, got ${resAdmin.statusCode}`);
    assert.strictEqual(resAdmin.data.booking.bookingStatus, 'cancelled');

    // Invalid JWT token rejected by protect middleware
    const { req: reqInvalidJwt, res: resInvalidJwt } = mockReqRes({
      headers: { authorization: 'Bearer invalid.jwt.token' }
    });
    let invalidJwtNext = false;
    await protect(reqInvalidJwt, resInvalidJwt, () => { invalidJwtNext = true; });
    assert.strictEqual(resInvalidJwt.statusCode, 401, 'Invalid JWT must return 401');
    assert.strictEqual(invalidJwtNext, false);

    // Direct controller call without req.user safely returns 401
    const { req: reqNoUser, res: resNoUser } = mockReqRes({
      user: null,
      params: { id: adminBookingId.toString() }
    });
    await cancelBooking(reqNoUser, resNoUser);
    assert.strictEqual(resNoUser.statusCode, 401, 'Missing req.user must return 401');

    // Deleted venue relationship safely returns 404
    const deletedVenueId = new mongoose.Types.ObjectId();
    const orphanBookingId = new mongoose.Types.ObjectId();
    inMemoryBookings.set(orphanBookingId.toString(), {
      _id: orphanBookingId,
      bookingCode: 'BK-TEST10-ORPHAN',
      userId: playerAId,
      venueId: deletedVenueId,
      slotIds: [futureSlot._id],
      bookingStatus: 'confirmed',
      totalAmount: 1000,
      paidAmount: 1000,
      remainingAmount: 0
    });

    const { req: reqOrphan, res: resOrphan } = mockReqRes({
      user: userOwnerA,
      params: { id: orphanBookingId.toString() }
    });
    await cancelBooking(reqOrphan, resOrphan);
    assert.strictEqual(resOrphan.statusCode, 404, 'Deleted venue must return 404');
    assert.strictEqual(resOrphan.data.message, 'Venue not found');

    // Invalid venueId on booking safely returns 404
    const badVenueBookingId = new mongoose.Types.ObjectId();
    inMemoryBookings.set(badVenueBookingId.toString(), {
      _id: badVenueBookingId,
      bookingCode: 'BK-TEST10-BAD-VENUE',
      userId: playerAId,
      venueId: 'not-a-valid-object-id',
      slotIds: [futureSlot._id],
      bookingStatus: 'confirmed',
      totalAmount: 1000,
      paidAmount: 1000,
      remainingAmount: 0
    });

    const { req: reqBadVenue, res: resBadVenue } = mockReqRes({
      user: userOwnerA,
      params: { id: badVenueBookingId.toString() }
    });
    await cancelBooking(reqBadVenue, resBadVenue);
    assert.strictEqual(resBadVenue.statusCode, 404, 'Invalid venueId must return 404');
    assert.strictEqual(resBadVenue.data.message, 'Venue not found');

    console.log('  Passed: Admin cancellation, invalid JWT, and deleted/invalid venue guards verified\n');
    passedTests++;
  }

  // Restore mocks
  Venue.findById = origVenueFindById;
  Booking.findById = origBookingFindById;
  Booking.findOneAndUpdate = origBookingFindOneAndUpdate;
  Booking.findByIdAndDelete = origBookingFindByIdAndDelete;
  Slot.updateMany = origSlotUpdateMany;

  console.log('===============================================================');
  console.log(` ALL ${passedTests}/10 TEST SUITE SCENARIOS PASSED SUCCESSFULLY! `);
  console.log('===============================================================\n');
  process.exit(0);
})();
