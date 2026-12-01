const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');

const {
  getApprovedPosts,
  createPost,
  addComment
} = require('../controllers/void.controller');

const { authenticate } = require('../middleware/auth.middleware');

const router = express.Router();

// Configure image upload using memory storage
const upload = multer({
  storage: multer.memoryStorage(),

  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 4
  },

  fileFilter: (req, file, cb) => {
    if (!file.mimetype.startsWith('image/')) {
      return cb(new Error('Only image files are allowed.'));
    }

    cb(null, true);
  }
});

// Handle Multer errors with JSON responses
const uploadImages = (req, res, next) => {
  upload.array('images', 4)(req, res, (error) => {
    if (!error) {
      return next();
    }

    const message = error.code === 'LIMIT_FILE_SIZE'
      ? 'Mỗi hình ảnh không được vượt quá 10MB.'
      : error.code === 'LIMIT_UNEXPECTED_FILE'
        ? 'Mỗi bài viết chỉ được gửi tối đa 4 hình ảnh.'
        : error.message;

    return res.status(400).json({
      success: false,
      message
    });
  });
};

// Rate limit for post creation
const voidPostLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: {
    success: false,
    message: 'Bạn đã đăng quá nhiều bài. Vui lòng thử lại sau 15 phút!'
  },
  standardHeaders: true,
  legacyHeaders: false
});

// GET /api/void
router.get('/', authenticate, getApprovedPosts);

// POST /api/void
router.post(
  '/',
  authenticate,
  voidPostLimiter,
  uploadImages,
  createPost
);

// POST /api/void/:id/comment
router.post(
  '/:id/comment',
  authenticate,
  addComment
);

// Preserve the plural endpoint for compatibility
router.post(
  '/:id/comments',
  authenticate,
  addComment
);

module.exports = router;
