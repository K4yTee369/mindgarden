
const mongoose = require('mongoose');

// Embedded Comment Schema
const CommentSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },

  author: {
    type: String,
    default: 'Anonymous',
    trim: true
  },

  isAnonymous: {
    type: Boolean,
    default: false
  },

  text: {
    type: String,
    required: true,
    trim: true
  },

  createdAt: {
    type: Date,
    default: Date.now
  }
});

// Main VoidPost Schema
const VoidPostSchema = new mongoose.Schema({
  id: {
    type: Number,
    unique: true,
    index: true
  },

  // Internal reference to the post creator
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    index: true
  },

  content: {
    type: String,
    default: '',
    trim: true
  },

  author: {
    type: String,
    default: 'Anonymous',
    trim: true
  },

  isAnonymous: {
    type: Boolean,
    default: false
  },

  // Legacy field retained for frontend compatibility
  tag: {
    type: String,
    default: 'General',
    trim: true
  },

  // Hashtag classification according to the report
  hashtags: {
    type: [String],
    default: [],
    index: true
  },

  // Base64 Data URLs
  images: [{
    type: String
  }],

  // Embedded comments
  comments: {
    type: [CommentSchema],
    default: []
  },

  status: {
    type: String,
    enum: [
      'pending',
      'approved',
      'ai_approved',
      'admin_approved',
      'rejected'
    ],
    default: 'approved'
  },

  createdAt: {
    type: Date,
    default: Date.now
  }
});

module.exports = mongoose.model('VoidPost', VoidPostSchema);
