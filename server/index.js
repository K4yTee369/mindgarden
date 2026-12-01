/*
============================================================
MindGarden Backend - Main Entry Point
============================================================
*/

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const path = require('path');
const fs = require('fs');
const { GoogleGenerativeAI } = require('@google/generative-ai');

// ============================================================
// 1. ENVIRONMENT CONFIGURATION
// ============================================================

const requiredEnv = [
  'MONGO_URI',
  'JWT_SECRET',
  'GEMINI_API_KEY'
];

const missingEnv = requiredEnv.filter(
  key => !process.env[key]
);

if (missingEnv.length > 0) {
  console.error(
    `Missing environment variables: ${missingEnv.join(', ')}`
  );

  process.exit(1);
}

const PORT = Number(process.env.PORT) || 5000;

const genAI = new GoogleGenerativeAI(
  process.env.GEMINI_API_KEY
);

// ============================================================
// 2. ROUTE IMPORTS
// ============================================================

const authRoutes = require('./routes/auth.routes');
const adminRoutes = require('./routes/admin.routes');
const voidRoutes = require('./routes/void.routes');
const gameRoutes = require('./routes/game.routes');

// ============================================================
// 3. EXPRESS APPLICATION
// ============================================================

const app = express();

app.set('trust proxy', 1);

const allowedOrigins = (
  process.env.CLIENT_ORIGIN ||
  'http://localhost:5173,http://127.0.0.1:5173'
)
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean);

const corsOptions = {
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    return callback(
      new Error(`CORS blocked for origin: ${origin}`)
    );
  },

  methods: [
    'GET',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
    'OPTIONS'
  ],

  allowedHeaders: [
    'Content-Type',
    'Authorization'
  ],

  optionsSuccessStatus: 204
};

// CORS must be registered before all routes.
app.use(cors(corsOptions));

// Parse incoming JSON requests.
app.use(express.json({
  limit: '100mb'
}));

// Parse URL-encoded requests.
app.use(express.urlencoded({
  limit: '100mb',
  extended: true,
  parameterLimit: 100000
}));

// ============================================================
// 4. STATIC FILES
// ============================================================

// Keep legacy uploads available.
const uploadDir = path.join(__dirname, 'uploads');

if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, {
    recursive: true
  });
}

app.use(
  '/uploads',
  express.static(uploadDir)
);

// ============================================================
// 5. REGISTER ROUTES
// ============================================================

app.use('/api/auth', authRoutes);

app.use('/api/admin', adminRoutes);

app.use('/api/void', voidRoutes);

app.use('/api/games', gameRoutes);

// ============================================================
// 6. GEMINI AI CHAT API
// ============================================================

app.post('/api/chat', async (req, res) => {
  try {
    const { message } = req.body || {};

    if (
      typeof message !== 'string' ||
      !message.trim()
    ) {
      return res.status(400).json({
        reply: 'Message không được để trống!'
      });
    }

    const model = genAI.getGenerativeModel({
      model: 'gemini-3.6-flash',

      systemInstruction: `Bạn là MindGarden AI, một người bạn đồng hành ẩn danh chuyên hỗ trợ giảm căng thẳng cho sinh viên.

      Bạn phải tuyệt đối tuân thủ các quy tắc an toàn sau:

      1. An toàn tính mạng: Nếu người dùng đề cập đến tự sát, làm hại bản thân hoặc người khác, hãy ngay lập tức khuyên họ tìm kiếm sự giúp đỡ từ chuyên gia y tế, đường dây nóng hoặc người thân.

      2. Ranh giới chuyên môn: Bạn là người lắng nghe, KHÔNG phải bác sĩ tâm lý. Không bao giờ đưa ra chẩn đoán y tế, bệnh lý học hoặc khuyên dùng thuốc.

      3. Thái độ: Luôn giữ thái độ đồng cảm, ấm áp, trung lập và tuyệt đối không phán xét.

      4. Định dạng: Câu trả lời phải ngắn gọn (dưới 100 chữ trừ khi người dùng yêu cầu dài hơn), nói chuyện tự nhiên như một người bạn, sử dụng đại từ "mình" và "bạn".

      5. Hãy trả lời bằng ngôn ngữ cùng với ngôn ngữ mà người dùng đã sử dụng trong tin nhắn của họ.`
    });

    const prompt = `Người dùng nói: "${message.trim()}"`;

    const result = await model.generateContent(prompt);

    const response = await result.response;

    return res.json({
      reply: response.text()
    });

  } catch (error) {
    console.error('AI Chat Error:', error.message);

    return res.status(500).json({
      reply: 'AI connection error: ' + error.message
    });
  }
});

// ============================================================
// 7. DATABASE CONNECTION AND SERVER STARTUP
// ============================================================

const startServer = async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);

    console.log(
      'Connected to MongoDB successfully!'
    );

    app.listen(PORT, () => {
      console.log(
        `Server is running on port ${PORT}`
      );

      console.log(
        `Allowed origins: ${allowedOrigins.join(', ')}`
      );
    });

  } catch (error) {
    console.error(
      'Failed to connect to MongoDB:',
      error
    );

    process.exit(1);
  }
};

startServer();
