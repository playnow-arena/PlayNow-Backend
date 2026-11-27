const mongoose = require('mongoose');

const matchSchema = new mongoose.Schema({
  host: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  sport: { type: String, required: true },
  venue: { type: String, required: true },
  date: { type: String, required: true },
  time: { type: String, required: true },
  totalPlayers: { type: Number, required: true },
  joinedPlayers: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
  }],
  totalAmount: { type: Number, required: true },
  contactPhone: {
    type: String,
    required: true,
  },
  status: {
    type: String,
    enum: ['open', 'full', 'started', 'completed', 'cancelled'],
    default: 'open',
  },
  startedAt: {
    type: Date,
    default: null,
  },
  completedAt: {
    type: Date,
    default: null,
    index: true,
  },
  matchCode: {
    type: String,
    unique: true
  },
}, { timestamps: true });

// 10-Day Retention TTL Index:
// Automatically deletes matches exactly 10 days (864,000 seconds) after completion.
// Partial filter ensures only completed matches with a valid completedAt are targeted.
matchSchema.index(
  { completedAt: 1 },
  {
    expireAfterSeconds: 10 * 24 * 60 * 60, // 10 days in seconds
    partialFilterExpression: { status: 'completed' }
  }
);

module.exports = mongoose.model('Match', matchSchema);
