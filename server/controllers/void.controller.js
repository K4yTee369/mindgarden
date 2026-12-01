const mongoose = require('mongoose');
const User = require('../models/User');
const VoidPost = require('../models/VoidPost');
const Counter = require('../models/Counter');

const cleanTag = (value) => {
  if (!value) return 'General';

  return String(value)
    .trim()
    .replace(/^#+/, '')
    .trim() || 'General';
};

const toBoolean = (value) => {
  return value === true ||
    String(value).toLowerCase() === 'true' ||
    String(value) === '1';
};

// Hide internal identity when returning public posts
const serializePublicComment = (comment) => {
  const result = comment.toObject
    ? comment.toObject()
    : { ...comment };

  delete result.userId;

  if (result.isAnonymous) {
    result.author = 'Anonymous';
  }

  return result;
};

const serializePublicPost = (post) => {
  const result = post.toObject
    ? post.toObject()
    : { ...post };

  delete result.userId;

  if (result.isAnonymous) {
    result.author = 'Anonymous';
  }

  result.comments = (result.comments || [])
    .map(serializePublicComment);

  return result;
};

// 1. GET: Retrieve approved posts
const getApprovedPosts = async (req, res) => {
  try {
    const posts = await VoidPost.find({
      status: {
        $in: [
          'approved',
          'ai_approved',
          'admin_approved'
        ]
      }
    })
      .sort({ createdAt: -1 })
      .limit(50);

    res.json(posts.map(serializePublicPost));

  } catch (error) {
    console.error('Get Void Posts Error:', error);

    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// 2. POST: Create a new post
const createPost = async (req, res) => {
  try {
    const content = String(req.body.content || '').trim();
    const files = req.files || [];

    if (!content && files.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Bài viết phải có nội dung hoặc hình ảnh.'
      });
    }

    // Always obtain identity from the verified JWT user
    const user = await User.findById(req.user.userId)
      .select('fullName email');

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'User account no longer exists.'
      });
    }

    const isAnonymous = toBoolean(req.body.isAnonymous);

    // Support both the current tag field and a future hashtags array
    const rawTags = Array.isArray(req.body.hashtags)
      ? req.body.hashtags
      : [req.body.tag];

    const hashtags = [
      ...new Set(
        rawTags
          .map(cleanTag)
          .filter(Boolean)
      )
    ];

    if (hashtags.length === 0) {
      hashtags.push('General');
    }

    const primaryTag = hashtags[0];

    let finalStatus = 'ai_approved';

    // AI content moderation
    if (content.length > 0 || files.length > 0) {
      try {
        const {
          GoogleGenerativeAI,
          HarmCategory,
          HarmBlockThreshold
        } = require('@google/generative-ai');

        const genAI = new GoogleGenerativeAI(
          process.env.GEMINI_API_KEY
        );

        const model = genAI.getGenerativeModel({
          model: 'gemini-3.8-flash',

          safetySettings: [
            {
              category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT,
              threshold: HarmBlockThreshold.BLOCK_NONE
            },
            {
              category: HarmCategory.HARM_CATEGORY_HATE_SPEECH,
              threshold: HarmBlockThreshold.BLOCK_NONE
            },
            {
              category: HarmCategory.HARM_CATEGORY_HARASSMENT,
              threshold: HarmBlockThreshold.BLOCK_NONE
            },
            {
              category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT,
              threshold: HarmBlockThreshold.BLOCK_NONE
            }
          ]
        });

        const aiPrompt = [
          `Bạn là chuyên gia kiểm duyệt nội dung cho mạng xã hội sinh viên.

Nhiệm vụ của bạn là kiểm tra toàn bộ văn bản và hình ảnh.

Trả về duy nhất "flagged" nếu có nội dung:
1. Khiêu dâm hoặc khỏa thân.
2. Bạo lực, máu me, tự hại hoặc đe dọa.
3. Ma túy, chất cấm hoặc đánh bạc.
4. Chửi thề, lăng mạ, phân biệt đối xử.
5. Nội dung cực đoan hoặc tuyên truyền cực đoan.

Nếu nội dung an toàn, chỉ trả về "clean".
Nếu không chắc chắn, trả về "flagged".

Nội dung người dùng:
"${content || 'Không có chữ'}"`
        ];

        // Attach image data to Gemini request
        for (const file of files) {
          aiPrompt.push({
            inlineData: {
              data: file.buffer.toString('base64'),
              mimeType: file.mimetype
            }
          });
        }

        const result = await model.generateContent(aiPrompt);

        const aiResponse = (
          await result.response.text()
        ).trim().toLowerCase();

        console.log('[AI Moderation Result]:', aiResponse);

        if (
          aiResponse.includes('flagged') ||
          !aiResponse.includes('clean')
        ) {
          finalStatus = 'pending';
        }

      } catch (aiError) {
        console.error(
          'AI moderation failed. Manual review required:',
          aiError.message
        );

        // Fail closed: send uncertain content for manual review
        finalStatus = 'pending';
      }
    }

    // Convert uploaded images into MongoDB Data URLs
    const imageUrls = files.map((file) => {
      const base64Data = file.buffer.toString('base64');

      return `data:${file.mimetype};base64,${base64Data}`;
    });

    // Generate sequential post ID
    const counter = await Counter.findOneAndUpdate(
      { _id: 'void_post_id' },
      { $inc: { seq: 1 } },
      {
        new: true,
        upsert: true,
        setDefaultsOnInsert: true
      }
    );

    const newPost = new VoidPost({
      id: counter.seq,
      userId: user._id,
      content,
      author: user.fullName || user.email.split('@')[0],
      isAnonymous,
      tag: primaryTag,
      hashtags,
      images: imageUrls,
      status: finalStatus
    });

    await newPost.save();

    if (finalStatus === 'pending') {
      return res.status(201).json({
        success: true,
        status: 'pending',
        message:
          'Bài viết đang được xem xét và chờ quản trị viên phê duyệt.',
        post: null
      });
    }

    res.status(201).json({
      success: true,
      status: finalStatus,
      message: 'Sent to the void!',
      post: serializePublicPost(newPost)
    });

  } catch (error) {
    console.error('Void Submission Error:', error);

    res.status(500).json({
      success: false,
      message: 'Server Error: ' + error.message
    });
  }
};

// Find a post using MongoDB ObjectId or sequential numeric ID
const findPostByParam = async (paramId) => {
  if (mongoose.Types.ObjectId.isValid(paramId)) {
    const post = await VoidPost.findById(paramId);

    if (post) return post;
  }

  if (/^\d+$/.test(paramId)) {
    return VoidPost.findOne({
      id: Number(paramId)
    });
  }

  return null;
};

// 3. POST: Add a comment
const addComment = async (req, res) => {
  try {
    const commentText = String(
      req.body.text || req.body.content || ''
    ).trim();

    if (!commentText) {
      return res.status(400).json({
        success: false,
        message: 'Bình luận không được để trống.'
      });
    }

    if (commentText.length > 2000) {
      return res.status(400).json({
        success: false,
        message: 'Bình luận không được vượt quá 2000 ký tự.'
      });
    }

    const post = await findPostByParam(req.params.id);

    if (!post) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy bài viết'
      });
    }

    const user = await User.findById(req.user.userId)
      .select('fullName email');

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'User account no longer exists.'
      });
    }

    const isAnonymous = toBoolean(req.body.isAnonymous);

    const newComment = {
      userId: user._id,
      author: user.fullName || user.email.split('@')[0],
      isAnonymous,
      text: commentText,
      createdAt: new Date()
    };

    post.comments.push(newComment);

    await post.save();

    const savedComment = post.comments[
      post.comments.length - 1
    ];

    res.json({
      success: true,
      message: 'Bình luận thành công',
      comment: serializePublicComment(savedComment),
      post: serializePublicPost(post)
    });

  } catch (error) {
    console.error('Add Comment Error:', error);

    res.status(500).json({
      success: false,
      message: 'Server Error: ' + error.message
    });
  }
};

module.exports = {
  getApprovedPosts,
  createPost,
  addComment
};
