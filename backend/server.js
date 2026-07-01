const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const { convertPDFToCSV } = require('./utils');
require('dotenv').config();

const app = express();

// Middleware
app.use(cors({
  origin: [
    process.env.FRONTEND_URL || 'http://localhost:5173',
    'http://localhost:8080',
    'http://localhost:3000'
  ],
  credentials: true
}));
app.use(express.json());

// Configure multer for file uploads
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});

// MongoDB connection
mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/expense_tracker')
  .then(() => console.log('MongoDB connected'))
  .catch(err => console.error('MongoDB connection error:', err));

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-this';

// ─── SCHEMAS ─────────────────────────────────────────────────────────────────

const userSchema = new mongoose.Schema({
  email:         { type: String, required: true, unique: true },
  password_hash: { type: String, required: true },
  name:          { type: String, required: true }
}, { timestamps: true });

const expenseSchema = new mongoose.Schema({
  user_id:      { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  date:         { type: Date, required: true },
  category:     { type: String, required: true },
  amount:       { type: Number, required: true },
  payment_mode: { type: String, required: true },
  description:  { type: String }
}, { timestamps: true });

const User    = mongoose.model('User', userSchema);
const Expense = mongoose.model('Expense', expenseSchema);

// ─── HELPERS ─────────────────────────────────────────────────────────────────

const formatDateLocal = (date) => {
  const d = new Date(date);
  const year  = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day   = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const authenticate = async (req, res, next) => {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token) return res.status(401).json({ message: 'Authentication required' });
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.userId = decoded.userId;
    next();
  } catch {
    res.status(401).json({ message: 'Invalid token' });
  }
};

// ─── HEALTH ──────────────────────────────────────────────────────────────────

app.get('/api/health', async (req, res) => {
  try {
    await mongoose.connection.db.admin().ping();
    res.json({ status: 'OK', message: 'MongoDB connected' });
  } catch {
    res.status(500).json({ status: 'ERROR', message: 'Database connection failed' });
  }
});

// ─── AUTH ─────────────────────────────────────────────────────────────────────

app.post('/api/auth/register', async (req, res) => {
  try {
    const { email, password, name } = req.body;
    if (!email || !password || !name)
      return res.status(400).json({ message: 'All fields are required' });

    const hashedPassword = await bcrypt.hash(password, 10);
    const user = await User.create({ email, password_hash: hashedPassword, name });
    const token = jwt.sign({ userId: user._id }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ user: { id: user._id, email: user.email, name: user.name }, token });
  } catch (error) {
    if (error.code === 11000)
      return res.status(400).json({ message: 'Email already registered' });
    res.status(500).json({ message: 'Server error' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password)
      return res.status(400).json({ message: 'Email and password are required' });

    const user = await User.findOne({ email });
    if (!user) return res.status(401).json({ message: 'Invalid credentials' });

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) return res.status(401).json({ message: 'Invalid credentials' });

    const token = jwt.sign({ userId: user._id }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ user: { id: user._id, email: user.email, name: user.name }, token });
  } catch {
    res.status(500).json({ message: 'Server error' });
  }
});

app.get('/api/auth/me', authenticate, async (req, res) => {
  try {
    const user = await User.findById(req.userId).select('-password_hash');
    if (!user) return res.status(404).json({ message: 'User not found' });
    res.json({ id: user._id, email: user.email, name: user.name });
  } catch {
    res.status(500).json({ message: 'Server error' });
  }
});

// ─── EXPENSES ─────────────────────────────────────────────────────────────────

const formatExpense = (doc) => ({
  id:          doc._id,
  userId:      doc.user_id,
  date:        formatDateLocal(doc.date),
  category:    doc.category,
  amount:      doc.amount,
  paymentMode: doc.payment_mode,
  description: doc.description,
  createdAt:   doc.createdAt,
  updatedAt:   doc.updatedAt
});

app.get('/api/expenses', authenticate, async (req, res) => {
  try {
    const { startDate, endDate, category, paymentMode } = req.query;
    const filter = { user_id: req.userId };
    if (startDate && endDate) filter.date = { $gte: new Date(startDate), $lte: new Date(endDate) };
    if (category)    filter.category     = category;
    if (paymentMode) filter.payment_mode = paymentMode;

    const expenses = await Expense.find(filter).sort({ date: -1 });
    res.json(expenses.map(formatExpense));
  } catch {
    res.status(500).json({ message: 'Server error' });
  }
});

app.get('/api/expenses/:id', authenticate, async (req, res) => {
  try {
    const expense = await Expense.findOne({ _id: req.params.id, user_id: req.userId });
    if (!expense) return res.status(404).json({ message: 'Expense not found' });
    res.json(formatExpense(expense));
  } catch {
    res.status(500).json({ message: 'Server error' });
  }
});

app.post('/api/expenses', authenticate, async (req, res) => {
  try {
    const { date, category, amount, paymentMode, description } = req.body;
    if (!date || !category || !amount || !paymentMode)
      return res.status(400).json({ message: 'Date, category, amount, and payment mode are required' });

    const expense = await Expense.create({
      user_id: req.userId, date, category, amount, payment_mode: paymentMode, description
    });
    res.status(201).json(formatExpense(expense));
  } catch {
    res.status(500).json({ message: 'Server error' });
  }
});

app.put('/api/expenses/:id', authenticate, async (req, res) => {
  try {
    const { date, category, amount, paymentMode, description } = req.body;
    const expense = await Expense.findOneAndUpdate(
      { _id: req.params.id, user_id: req.userId },
      { date, category, amount, payment_mode: paymentMode, description },
      { new: true }
    );
    if (!expense) return res.status(404).json({ message: 'Expense not found' });
    res.json(formatExpense(expense));
  } catch {
    res.status(500).json({ message: 'Server error' });
  }
});

app.delete('/api/expenses/:id', authenticate, async (req, res) => {
  try {
    const result = await Expense.findOneAndDelete({ _id: req.params.id, user_id: req.userId });
    if (!result) return res.status(404).json({ message: 'Expense not found' });
    res.json({ success: true });
  } catch {
    res.status(500).json({ message: 'Server error' });
  }
});

// ─── STATS ────────────────────────────────────────────────────────────────────

app.get('/api/stats/payment-modes', authenticate, async (req, res) => {
  try {
    const rows = await Expense.aggregate([
      { $match: { user_id: new mongoose.Types.ObjectId(req.userId) } },
      { $group: { _id: '$payment_mode', total: { $sum: '$amount' } } }
    ]);
    const result = { UPI: 0, Cash: 0 };
    rows.forEach(r => { result[r._id] = r.total; });
    res.json(result);
  } catch {
    res.status(500).json({ message: 'Server error' });
  }
});

app.get('/api/stats/categories', authenticate, async (req, res) => {
  try {
    const rows = await Expense.aggregate([
      { $match: { user_id: new mongoose.Types.ObjectId(req.userId) } },
      { $group: { _id: '$category', total: { $sum: '$amount' } } }
    ]);
    const result = {};
    rows.forEach(r => { result[r._id] = r.total; });
    res.json(result);
  } catch {
    res.status(500).json({ message: 'Server error' });
  }
});

app.get('/api/stats/monthly-trend', authenticate, async (req, res) => {
  try {
    const months = parseInt(req.query.months) || 6;
    const rows = await Expense.aggregate([
      { $match: { user_id: new mongoose.Types.ObjectId(req.userId) } },
      { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$date' } }, amount: { $sum: '$amount' } } },
      { $sort: { _id: -1 } },
      { $limit: months }
    ]);
    res.json(rows.map(r => ({ month: r._id, amount: r.amount })));
  } catch {
    res.status(500).json({ message: 'Server error' });
  }
});

app.get('/api/stats/summary', authenticate, async (req, res) => {
  try {
    const [totalResult, paymentModes, categories] = await Promise.all([
      Expense.aggregate([
        { $match: { user_id: new mongoose.Types.ObjectId(req.userId) } },
        { $group: { _id: null, total: { $sum: '$amount' } } }
      ]),
      Expense.aggregate([
        { $match: { user_id: new mongoose.Types.ObjectId(req.userId) } },
        { $group: { _id: '$payment_mode', total: { $sum: '$amount' } } }
      ]),
      Expense.aggregate([
        { $match: { user_id: new mongoose.Types.ObjectId(req.userId) } },
        { $group: { _id: '$category', total: { $sum: '$amount' } } }
      ])
    ]);

    const result = { totalExpenses: totalResult[0]?.total || 0, upiTotal: 0, cashTotal: 0, categoryTotals: {} };
    paymentModes.forEach(r => {
      if (r._id === 'UPI')  result.upiTotal  = r.total;
      if (r._id === 'Cash') result.cashTotal = r.total;
    });
    categories.forEach(r => { result.categoryTotals[r._id] = r.total; });
    res.json(result);
  } catch {
    res.status(500).json({ message: 'Server error' });
  }
});

// ─── FILE UPLOAD ──────────────────────────────────────────────────────────────

app.post('/api/upload/bank-statement', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'No file uploaded' });
    const fileName = req.file.originalname.toLowerCase();

    let csvContent = '';
    if (fileName.endsWith('.pdf')) {
      csvContent = await convertPDFToCSV(req.file.buffer);
    } else if (fileName.endsWith('.csv')) {
      csvContent = req.file.buffer.toString('utf8');
    } else {
      return res.status(400).json({ message: 'Only CSV and PDF files are supported' });
    }

    res.json({ success: true, csvContent, originalFileName: req.file.originalname, fileType: fileName.endsWith('.pdf') ? 'PDF' : 'CSV' });
  } catch (error) {
    res.status(500).json({ message: `File processing failed: ${error.message}` });
  }
});

// ─── START ────────────────────────────────────────────────────────────────────

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`Frontend URL: ${process.env.FRONTEND_URL || 'http://localhost:5173'}`);
});
