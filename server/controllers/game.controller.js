
const mongoose = require('mongoose');
const User = require('../models/User');
const GameScore = require('../models/GameScore');
const { GoogleGenerativeAI } = require('@google/generative-ai');

// ============================================================
// 1. GAME CONFIGURATION
// ============================================================

const validKeys = [
  'wordle',
  'game2',
  'game3',
  'game4',
  'game5'
];

const emptyGameStats = () => ({
  score: 0,
  played: 0,
  won: 0,
  currentStreak: 0,
  maxStreak: 0
});

const createEmptyGames = () =>
  Object.fromEntries(
    validKeys.map(key => [key, emptyGameStats()])
  );

// ============================================================
// 2. LEADERBOARD CONTROLLER
// ============================================================

// GET /api/games/leaderboard
const getLeaderboard = async (req, res) => {
  try {
    const requestedGame = req.query.game || 'total';

    const filter = validKeys.includes(requestedGame)
      ? requestedGame
      : 'total';

    let sortQuery = {
      totalScore: -1,
      totalWon: -1
    };

    // Sort by a particular game when requested
    if (filter !== 'total') {
      sortQuery = {
        [`games.${filter}.score`]: -1,
        totalScore: -1
      };
    }

    const players = await GameScore.find({
      totalPlayed: { $gt: 0 }
    })
      .sort(sortQuery)
      .limit(50)
      .lean();

    const leaderboard = players.map((player, index) => ({
      rank: index + 1,
      userId: player.userId,
      fullName: player.fullName,
      totalScore: player.totalScore,
      totalPlayed: player.totalPlayed,
      totalWon: player.totalWon,
      games: player.games,
      updatedAt: player.updatedAt
    }));

    return res.json({
      success: true,
      leaderboard
    });

  } catch (error) {
    console.error('Leaderboard Error:', error);

    return res.status(500).json({
      success: false,
      message: 'Lỗi tải bảng xếp hạng'
    });
  }
};

// ============================================================
// 3. PERSONAL GAME STATISTICS
// ============================================================

// GET /api/games/my-stats
const getMyStats = async (req, res) => {
  try {
    // Get user ID from verified JWT
    const uid = req.user.userId;

    const record = await GameScore.findOne({
      userId: uid
    }).lean();

    // Return an empty profile for a new player
    if (!record) {
      return res.json({
        success: true,
        profile: {
          userId: uid,
          totalScore: 0,
          totalPlayed: 0,
          totalWon: 0,
          rank: null,
          games: createEmptyGames()
        }
      });
    }

    // Count players with a higher total score
    const higherCount = await GameScore.countDocuments({
      totalPlayed: { $gt: 0 },
      totalScore: { $gt: record.totalScore }
    });

    return res.json({
      success: true,
      profile: {
        userId: record.userId,
        fullName: record.fullName,
        totalScore: record.totalScore,
        totalPlayed: record.totalPlayed,
        totalWon: record.totalWon,
        rank: record.totalPlayed > 0
          ? higherCount + 1
          : null,
        games: record.games
      }
    });

  } catch (error) {
    console.error('My Stats Error:', error);

    return res.status(500).json({
      success: false,
      message: 'Lỗi tải thông tin điểm'
    });
  }
};

// ============================================================
// 4. RECORD GAME SCORE
// ============================================================

// POST /api/games/score
const recordGameScore = async (req, res) => {
  try {
    const uid = req.user.userId;

    const {
      gameKey = 'wordle',
      won = false,
      points = 0
    } = req.body || {};

    // Validate game key
    if (!validKeys.includes(gameKey)) {
      return res.status(400).json({
        success: false,
        message: 'Mã game không hợp lệ'
      });
    }

    // Validate points
    const numericPoints = Number(points);

    if (
      !Number.isFinite(numericPoints) ||
      numericPoints < 0 ||
      numericPoints > 1000000
    ) {
      return res.status(400).json({
        success: false,
        message: 'Điểm số không hợp lệ'
      });
    }

    const didWin = won === true || won === 'true';

    // Always get player information from MongoDB.
    // Do not trust userId/fullName/email sent by the frontend.
    const user = await User.findById(uid)
      .select('fullName email');

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'User account no longer exists.'
      });
    }

    const displayName =
      user.fullName ||
      user.email?.split('@')[0] ||
      'Người chơi';

    // --------------------------------------------------------
    // Ensure that the player has a GameScore document.
    // The unique userId prevents duplicate player records.
    // --------------------------------------------------------

    const initialRecord = {
      userId: user._id,
      fullName: displayName,
      email: user.email || '',
      totalScore: 0,
      totalPlayed: 0,
      totalWon: 0,
      games: createEmptyGames(),
      createdAt: new Date(),
      updatedAt: new Date()
    };

    try {
      await GameScore.updateOne(
        { userId: user._id },
        { $setOnInsert: initialRecord },
        {
          upsert: true,
          timestamps: false
        }
      );
    } catch (insertError) {
      // Another simultaneous request may have created the record.
      if (insertError.code !== 11000) {
        throw insertError;
      }
    }

    // --------------------------------------------------------
    // Atomic score update for a single player's document.
    // --------------------------------------------------------

    const gamePrefix = `games.${gameKey}`;

    const currentValue = (field) => ({
      $ifNull: [`$${gamePrefix}.${field}`, 0]
    });

    // First stage: increment the selected game's statistics.
    const incrementPipeline = {
      $set: {
        fullName: displayName,
        email: user.email || '',

        [`${gamePrefix}.score`]: {
          $add: [
            currentValue('score'),
            numericPoints
          ]
        },

        [`${gamePrefix}.played`]: {
          $add: [
            currentValue('played'),
            1
          ]
        },

        [`${gamePrefix}.won`]: didWin
          ? {
              $add: [
                currentValue('won'),
                1
              ]
            }
          : currentValue('won'),

        [`${gamePrefix}.currentStreak`]: didWin
          ? {
              $add: [
                currentValue('currentStreak'),
                1
              ]
            }
          : 0,

        updatedAt: '$$NOW'
      }
    };

    // Second stage: update maxStreak and recalculate totals.
    const calculateTotalsPipeline = {
      $set: {
        [`${gamePrefix}.maxStreak`]: {
          $max: [
            currentValue('maxStreak'),
            `$${gamePrefix}.currentStreak`
          ]
        },

        totalScore: {
          $add: validKeys.map(key => ({
            $ifNull: [`$games.${key}.score`, 0]
          }))
        },

        totalPlayed: {
          $add: validKeys.map(key => ({
            $ifNull: [`$games.${key}.played`, 0]
          }))
        },

        totalWon: {
          $add: validKeys.map(key => ({
            $ifNull: [`$games.${key}.won`, 0]
          }))
        }
      }
    };

    
    const updatedRecord = await GameScore.findOneAndUpdate(
        { userId: user._id },
        [
            incrementPipeline,
            calculateTotalsPipeline
        ],
        {
            new: true,
            timestamps: false,
            updatePipeline: true
        }
    );


    if (!updatedRecord) {
      throw new Error('Unable to update player score record.');
    }

    // --------------------------------------------------------
    // Calculate the player's global ranking.
    // --------------------------------------------------------

    const higherCount = await GameScore.countDocuments({
      totalPlayed: { $gt: 0 },
      totalScore: { $gt: updatedRecord.totalScore }
    });

    return res.json({
      success: true,
      profile: {
        userId: updatedRecord.userId,
        fullName: updatedRecord.fullName,
        totalScore: updatedRecord.totalScore,
        totalPlayed: updatedRecord.totalPlayed,
        totalWon: updatedRecord.totalWon,
        rank: higherCount + 1,
        games: updatedRecord.games
      }
    });

  } catch (error) {
    console.error('Record Game Score Error:', error);

    return res.status(500).json({
      success: false,
      message: 'Không thể lưu điểm'
    });
  }
};

// ============================================================
// 5. WORDLE - AI WORD GENERATOR
// ============================================================

const FALLBACK_WORDS = {
  easy: [
    {
      word: 'SMILE',
      hint: 'Biểu cảm trên khuôn mặt khi bạn cảm thấy vui vẻ.',
      meaning: 'Nụ cười / Mỉm cười',
      topic: 'Cảm xúc'
    },
    {
      word: 'WATER',
      hint: 'Chất lỏng trong suốt không thể thiếu cho sự sống.',
      meaning: 'Nước',
      topic: 'Đời sống'
    },
    {
      word: 'DREAM',
      hint: 'Những hình ảnh xuất hiện khi bạn đang ngủ hoặc ước mơ.',
      meaning: 'Giấc mơ / Ước mơ',
      topic: 'Tâm trí'
    },
    {
      word: 'LIGHT',
      hint: 'Thứ giúp xua tan bóng tối.',
      meaning: 'Ánh sáng',
      topic: 'Thiên nhiên'
    },
    {
      word: 'HEART',
      hint: 'Cơ quan trong lồng ngực biểu tượng cho tình yêu.',
      meaning: 'Trái tim',
      topic: 'Cơ thể'
    },
    {
      word: 'MUSIC',
      hint: 'Giai điệu giúp sinh viên thư giãn sau giờ học.',
      meaning: 'Âm nhạc',
      topic: 'Giải trí'
    }
  ],

  medium: [
    {
      word: 'PEACE',
      hint: 'Trạng thái tâm hồn bình yên, không âu lo.',
      meaning: 'Sự bình yên / Hòa bình',
      topic: 'Tâm trạng'
    },
    {
      word: 'HAPPY',
      hint: 'Cảm xúc tích cực khi đạt điểm cao.',
      meaning: 'Hạnh phúc / Vui vẻ',
      topic: 'Cảm xúc'
    },
    {
      word: 'SLEEP',
      hint: 'Hoạt động nghỉ ngơi giúp phục hồi năng lượng sau ngày dài.',
      meaning: 'Giấc ngủ / Ngủ',
      topic: 'Sức khỏe'
    },
    {
      word: 'BLOOM',
      hint: 'Khoảnh khắc bông hoa bung tỏa cánh rực rỡ nhất.',
      meaning: 'Nở rộ (hoa)',
      topic: 'Thiên nhiên'
    },
    {
      word: 'FOCUS',
      hint: 'Trạng thái tập trung cao độ khi ôn thi.',
      meaning: 'Sự tập trung',
      topic: 'Học tập'
    },
    {
      word: 'GREEN',
      hint: 'Màu sắc của cây cối và khu vườn MindGarden.',
      meaning: 'Màu xanh lá',
      topic: 'Thiên nhiên'
    }
  ],

  hard: [
    {
      word: 'VIVID',
      hint: 'Tính từ miêu tả ký ức hoặc màu sắc cực kỳ sống động.',
      meaning: 'Sống động / Rõ nét',
      topic: 'Học thuật'
    },
    {
      word: 'AXIOM',
      hint: 'Một định đề hoặc chân lý hiển nhiên không cần chứng minh.',
      meaning: 'Tiên đề / Chân lý',
      topic: 'Khoa học'
    },
    {
      word: 'QUART',
      hint: 'Đơn vị đo dung tích chất lỏng trong hệ đo lường Anh - Mỹ.',
      meaning: 'Một phần tư ga-lông',
      topic: 'Đo lường'
    },
    {
      word: 'ROGUE',
      hint: 'Kẻ lừa đảo hoặc cá nhân hoạt động độc lập.',
      meaning: 'Kẻ sống ngoài vòng quy tắc',
      topic: 'Từ vựng nâng cao'
    },
    {
      word: 'ZESTY',
      hint: 'Tính từ chỉ hương vị đậm đà hoặc tràn đầy nhiệt huyết.',
      meaning: 'Hăng hái / Đậm đà',
      topic: 'Ẩm thực & Tính cách'
    }
  ]
};

const getNewWord = async (req, res) => {
  const difficulty = ['easy', 'medium', 'hard'].includes(
    req.query.difficulty
  )
    ? req.query.difficulty
    : 'medium';

  const topics = [
    'Đời sống sinh viên',
    'Thiên nhiên & Cây cối',
    'Cảm xúc & Chữa lành',
    'Công nghệ',
    'Ẩm thực',
    'Nghệ thuật',
    'Khoa học'
  ];

  const randomTopic =
    topics[Math.floor(Math.random() * topics.length)];

  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

  const randomLetter =
    alphabet[Math.floor(Math.random() * alphabet.length)];

  let difficultyRule = '';

  if (difficulty === 'easy') {
    difficultyRule =
      'Từ vựng cơ bản A1-A2, 5 chữ cái khác nhau hoàn toàn.';
  } else if (difficulty === 'medium') {
    difficultyRule =
      'Từ vựng thông dụng B1-B2, cho phép lặp chữ cái.';
  } else {
    difficultyRule =
      'Từ vựng nâng cao B2-C1 hoặc chứa chữ cái ít gặp V, Z, X, Q, J, K.';
  }

  try {
    const genAI = new GoogleGenerativeAI(
      process.env.GEMINI_API_KEY
    );

    const model = genAI.getGenerativeModel({
      model: 'gemini-3.6-flash'
    });

    const prompt = `
      Bạn là quản trò của game Wordle trên MindGarden.

      Tạo một từ tiếng Anh hợp lệ có đúng 5 chữ cái A-Z.

      Độ khó: ${difficulty.toUpperCase()}.
      Yêu cầu: ${difficultyRule}.

      Chủ đề: ${randomTopic}.
      Ưu tiên bắt đầu hoặc chứa chữ ${randomLetter}.

      Trả về JSON thuần túy theo cấu trúc:
      {
        "word": "FIVES",
        "hint": "Gợi ý bằng tiếng Việt",
        "meaning": "Nghĩa tiếng Việt",
        "topic": "${randomTopic}"
      }
    `;

    const result = await model.generateContent(prompt);

    let rawText = result.response.text().trim();

    rawText = rawText
      .replace(/```json/gi, '')
      .replace(/```/g, '')
      .trim();

    const parsedData = JSON.parse(rawText);

    const cleanWord = String(parsedData.word || '')
      .trim()
      .toUpperCase();

    if (/^[A-Z]{5}$/.test(cleanWord)) {
      return res.json({
        success: true,
        source: 'ai',
        word: cleanWord,
        hint: parsedData.hint ||
          'Hãy thử đoán các nguyên âm trước nhé!',
        meaning: parsedData.meaning ||
          'Từ vựng tiếng Anh thông dụng',
        topic: parsedData.topic || randomTopic
      });
    }

    throw new Error('AI generated an invalid word.');

  } catch (error) {
    console.warn(
      'Wordle AI fallback activated:',
      error.message
    );

    const list = FALLBACK_WORDS[difficulty];

    const fallbackItem =
      list[Math.floor(Math.random() * list.length)];

    return res.json({
      success: true,
      source: 'fallback',
      ...fallbackItem
    });
  }
};

// ============================================================
// 6. SONGLESS - MUSIC GUESSING GAME
// ============================================================

const MUSIC_ARTIST_SEEDS = {
  vpop: [
    'Sơn Tùng M-TP',
    'Đen Vâu',
    'Vũ.',
    'HIEUTHUHAI',
    'tlinh',
    'RPT MCK',
    'Hoàng Thùy Linh',
    'Soobin Hoàng Sơn',
    'Bích Phương',
    'Phan Mạnh Quỳnh',
    'JustaTee',
    'AMEE',
    'Wren Evans',
    'Low G'
  ],

  usuk: [
    'Taylor Swift',
    'The Weeknd',
    'Bruno Mars',
    'Twenty One Pilots',
    'Glass Animals',
    'Billie Eilish',
    'Coldplay',
    'Imagine Dragons',
    'Maroon 5',
    'Charlie Puth',
    'Ariana Grande',
    'Post Malone',
    'Dua Lipa',
    'Ed Sheeran',
    'Joji'
  ],

  kpop_indie: [
    'BTS',
    'BLACKPINK',
    'NewJeans',
    'TWICE',
    'IU',
    'keshi',
    'wave to earth',
    'Lauv',
    'LANY'
  ]
};

// In-memory cache for downloaded iTunes songs
const songPoolCache = {
  vpop: [],
  usuk: [],
  kpop_indie: [],
  loadedCategories: new Set()
};

const cleanTrackTitle = (rawTitle = '') => {
  return rawTitle
    .replace(
      /\s*\((?:feat\.|ft\.|with|from|official|remaster|acoustic|live)[^)]*\)/gi,
      ''
    )
    .replace(
      /\s*\[(?:feat\.|ft\.|remaster)[^\]]*\]/gi,
      ''
    )
    .trim();
};

// Download songs from iTunes API
const loadCategorySongs = async (category) => {
  if (
    songPoolCache.loadedCategories.has(category) &&
    songPoolCache[category].length > 0
  ) {
    return songPoolCache[category];
  }

  const artists = MUSIC_ARTIST_SEEDS[category] || [];
  const collected = [];
  const seenKeys = new Set();

  await Promise.allSettled(
    artists.map(async (artistName) => {
      const url =
        `https://itunes.apple.com/search?term=${encodeURIComponent(artistName)}&entity=song&limit=10`;

      const response = await fetch(url);

      if (!response.ok) {
        throw new Error(`iTunes HTTP ${response.status}`);
      }

      const data = await response.json();

      if (!Array.isArray(data.results)) return;

      for (const item of data.results) {
        if (
          !item.previewUrl ||
          !item.trackName ||
          !item.artistName
        ) {
          continue;
        }

        const title = cleanTrackTitle(item.trackName);
        const artist = item.artistName.trim();

        const uniqueKey =
          `${title.toLowerCase()}__${artist.toLowerCase()}`;

        if (!seenKeys.has(uniqueKey) && title.length > 1) {
          seenKeys.add(uniqueKey);

          collected.push({
            id: String(item.trackId),
            title,
            artist,
            displayLabel: `${title} - ${artist}`,
            previewUrl: item.previewUrl,
            artwork: (item.artworkUrl100 || '')
              .replace('100x100bb', '300x300bb'),
            album: item.collectionName || '',
            category
          });
        }
      }
    })
  );

  if (collected.length > 0) {
    songPoolCache[category] = collected;
    songPoolCache.loadedCategories.add(category);

    console.log(
      `[Songless] Loaded ${collected.length} songs for ${category}`
    );
  }

  return collected;
};

// GET /api/games/songless/new-round
const getNewSonglessRound = async (req, res) => {
  try {
    const category = req.query.category || 'all';

    let pool = [];

    if (category === 'all') {
      const [vpop, usuk, kpop] = await Promise.all([
        loadCategorySongs('vpop'),
        loadCategorySongs('usuk'),
        loadCategorySongs('kpop_indie')
      ]);

      pool = [...vpop, ...usuk, ...kpop];

    } else if (
      ['vpop', 'usuk', 'kpop_indie'].includes(category)
    ) {
      pool = await loadCategorySongs(category);

    } else {
      pool = await loadCategorySongs('usuk');
    }

    if (pool.length === 0) {
      return res.status(503).json({
        success: false,
        message: 'Không thể kết nối tới kho nhạc iTunes lúc này.'
      });
    }

    const randomTarget =
      pool[Math.floor(Math.random() * pool.length)];

    const catalog = pool.map(song => ({
      id: song.id,
      title: song.title,
      artist: song.artist,
      displayLabel: song.displayLabel
    }));

    return res.json({
      success: true,
      totalSongsInPool: pool.length,
      targetSong: randomTarget,
      catalog
    });

  } catch (error) {
    console.error('Songless Error:', error);

    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi tải bài hát'
    });
  }
};

// ============================================================
// 7. EXPORT CONTROLLER FUNCTIONS
// ============================================================

module.exports = {
  validKeys,
  getLeaderboard,
  getMyStats,
  recordGameScore,
  getNewWord,
  getNewSonglessRound
};
