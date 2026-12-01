
const express = require('express');
const router = express.Router();

const {
  getLeaderboard,
  getMyStats,
  recordGameScore,
  getNewWord,
  getNewSonglessRound
} = require('../controllers/game.controller');

const {
  authenticate
} = require('../middleware/auth.middleware');

// Wordle
router.get('/wordle/new-word', getNewWord);

// Songless
router.get('/songless/new-round', getNewSonglessRound);

// Global leaderboard
router.get('/leaderboard', getLeaderboard);

// Personal statistics - requires login
router.get('/my-stats', authenticate, getMyStats);

// Record score - requires login
router.post('/score', authenticate, recordGameScore);

module.exports = router;
