const express = require('express');
const path = require('path');
const cookieParser = require('cookie-parser');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const yahooFinance = require('yahoo-finance2').default;

const app = express();
const port = 3000;

const SECRET = 'your_secret_key'; // Use a strong secret in production

app.use(express.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

// MongoDB connection
mongoose.connect('mongodb://localhost:27017/traderpoll', { useNewUrlParser: true, useUnifiedTopology: true })
  .then(() => console.log('Connected to MongoDB!'))
  .catch((err) => console.error('MongoDB connection error:', err));

// Schemas and Models
const userSchema = new mongoose.Schema({
  username: { type: String, unique: true, required: true },
  password: { type: String, required: true }
});
const User = mongoose.model('User', userSchema);

const voteSchema = new mongoose.Schema({
  userId: String,
  index: { type: String, required: true },
  sentiment: { type: String, enum: ['up', 'down', 'flat'], required: true }
});
const Vote = mongoose.model('Vote', voteSchema);

// JWT auth middleware
function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader) return res.status(401).json({ success: false, message: 'No token' });

  const token = authHeader.replace('Bearer ', '');
  try {
    req.user = jwt.verify(token, SECRET);
    next();
  } catch {
    res.status(401).json({ success: false, message: 'Invalid token' });
  }
}

// Signup endpoint
app.post('/signup', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password)
    return res.status(400).json({ success: false, message: 'Username and password required' });
  try {
    const hash = await bcrypt.hash(password, 10);
    await User.create({ username, password: hash });
    res.json({ success: true, message: 'User created' });
  } catch (err) {
    res.status(400).json({ success: false, message: 'User creation failed (maybe username taken)' });
  }
});

// Login endpoint
app.post('/login', async (req, res) => {
  const { username, password } = req.body;
  const user = await User.findOne({ username });
  if (!user) return res.status(400).json({ success: false, message: 'Invalid credentials' });

  const valid = await bcrypt.compare(password, user.password);
  if (!valid) return res.status(400).json({ success: false, message: 'Invalid credentials' });

  const token = jwt.sign({ userId: user._id, username: user.username }, SECRET, { expiresIn: '1d' });
  res.json({ success: true, token });
});

// Vote endpoint
app.post('/vote', authMiddleware, async (req, res) => {
  const { sentiment, index } = req.body;
  const userId = req.user.userId;

  if (!['up', 'down', 'flat'].includes(sentiment) || !index) {
    return res.status(400).json({ success: false, message: 'Invalid sentiment or missing index' });
  }

  try {
    await Vote.findOneAndUpdate(
      { userId, index },
      { sentiment, index },
      { upsert: true, new: true }
    );

    const counts = await Vote.aggregate([
      { $match: { index } },
      { $group: { _id: '$sentiment', count: { $sum: 1 } } }
    ]);

    const voteTotals = { up: 0, down: 0, flat: 0 };
    counts.forEach(c => {
      voteTotals[c._id] = c.count;
    });

    res.json({ success: true, votes: voteTotals, userSentiment: sentiment });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Database error' });
  }
});

// Results endpoint
app.get('/results', authMiddleware, async (req, res) => {
  const index = req.query.index;
  if (!index) return res.status(400).json({ success: false, message: 'Index required' });

  try {
    const counts = await Vote.aggregate([
      { $match: { index } },
      { $group: { _id: '$sentiment', count: { $sum: 1 } } }
    ]);
    const voteTotals = { up: 0, down: 0, flat: 0 };
    counts.forEach(c => voteTotals[c._id] = c.count);
    res.json(voteTotals);
  } catch {
    res.status(500).json({ success: false, message: 'Database error' });
  }
});

// My vote endpoint
app.get('/myvote', authMiddleware, async (req, res) => {
  const userId = req.user.userId;
  const index = req.query.index;
  if (!index) return res.status(400).json({ sentiment: null, message: 'Index required' });

  try {
    const vote = await Vote.findOne({ userId, index });
    res.json({ sentiment: vote ? vote.sentiment : null });
  } catch {
    res.status(500).json({ sentiment: null });
  }
});

// Spot price fetch from Yahoo Finance
app.get('/indexPrice', authMiddleware, async (req, res) => {
  const index = req.query.index;

  const symbols = {
    'Nifty': '^NSEI',
    'Sensex': '^BSESN',
    'S&P500': '^GSPC',
    'Nasdaq': '^IXIC',
    'DAX': '^GDAXI',
    'Gold': 'GC=F',
    'BTC': 'BTC-USD'
  };

  const symbol = symbols[index];
  if (!symbol) return res.status(400).json({ price: null, message: 'Unsupported index' });

  try {
    const quote = await yahooFinance.quote(symbol);
    console.log('Yahoo Finance quote:', quote);
    const price = quote.regularMarketPrice || quote.ask || quote.bid || null;
    res.json({ price });
  } catch (err) {
    console.error('Yahoo Finance error:', err.message);
    res.status(500).json({ price: null, message: 'Error fetching price', detail: err.message });
  }
});

// Serve static files and run server
app.listen(port, () => {
  console.log(`PulseQuest backend running at http://localhost:${port}`);
});