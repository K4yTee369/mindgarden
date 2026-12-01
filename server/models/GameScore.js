
const mongoose = require('mongoose');

// Statistics for an individual mini-game
const GameStatSchema = new mongoose.Schema({
  score: {
    type: Number,
    default: 0,
    min: 0
  },
  played: {
    type: Number,
    default: 0,
    min: 0
  },
  won: {
    type: Number,
    default: 0,
    min: 0
  },
  currentStreak: {
    type: Number,
    default: 0,
    min: 0
  },
  maxStreak: {
    type: Number,
    default: 0,
    min: 0
  }
}, { _id: false });

// Main GameScore Schema
const GameScoreSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    unique: true,
    index: true
  },

  fullName: {
    type: String,
    required: true,
    trim: true
  },

  email: {
    type: String,
    default: ''
  },

  totalScore: {
    type: Number,
    default: 0,
    min: 0
  },

  totalPlayed: {
    type: Number,
    default: 0,
    min: 0
  },

  totalWon: {
    type: Number,
    default: 0,
    min: 0
  },

  // Embedded Game Vault: five games
  games: {
    wordle: {
      type: GameStatSchema,
      default: () => ({})
    },
    game2: {
      type: GameStatSchema,
      default: () => ({})
    },
    game3: {
      type: GameStatSchema,
      default: () => ({})
    },
    game4: {
      type: GameStatSchema,
      default: () => ({})
    },
    game5: {
      type: GameStatSchema,
      default: () => ({})
    }
  }
}, {
  timestamps: true,

  // Preserve existing PlayerScore MongoDB collection
  collection: 'playerscores'
});

// Export GameScore model
module.exports =
  mongoose.models.GameScore ||
  mongoose.model('GameScore', GameScoreSchema, 'playerscores');
