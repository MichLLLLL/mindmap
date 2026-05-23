require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const express    = require('express');
const http       = require('http');
const { Server } = require('socket.io');
const mongoose   = require('mongoose');
const session    = require('express-session');
const MongoStore = require('connect-mongo');
const passport   = require('passport');
const cors       = require('cors');
const helmet     = require('helmet');
const morgan     = require('morgan');
const cookieParser = require('cookie-parser');
const path       = require('path');

const app    = express();
const server = http.createServer(app);
const io     = new Server(server, {
  cors: { origin: process.env.APP_URL, credentials: true }
});

// ── Middlewares ──────────────────────────────────────────
app.use(helmet({ contentSecurityPolicy: false })); // false pour autoriser les scripts inline du HTML
app.use(morgan('dev'));
app.use(cors({ origin: process.env.APP_URL, credentials: true }));
app.use(express.json());
app.use(cookieParser());
app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  store: MongoStore.create({ mongoUrl: process.env.MONGODB_URI }),
  cookie: { secure: process.env.NODE_ENV === 'production', maxAge: 30 * 24 * 60 * 60 * 1000 }
}));
app.use(passport.initialize());
app.use(passport.session());

// ── Routes API ──────────────────────────────────────────
app.use('/auth',   require('./routes/auth'));
app.use('/api/boards', require('./routes/boards'));

// ── Fichiers statiques ──────────────────────────────────
app.use(express.static(path.join(__dirname, '../client/public')));

// ── Route /app → app.html (protégé côté client par token) ──
app.get('/dashboard', (req, res) => {
  res.sendFile(path.join(__dirname, '../client/public/dashboard.html'));
});

app.get('/app', (req, res) => {
  res.sendFile(path.join(__dirname, '../client/public/app.html'));
});

// ── Fallback SPA ──────────────────────────────────────────
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../client/public/index.html'));
});

// ── Socket.io ─────────────────────────────────────────────
require('./socket')(io);

// ── MongoDB + démarrage ────────────────────────────────────
mongoose.connect(process.env.MONGODB_URI)
  .then(() => {
    console.log('✅ MongoDB connecté');
    server.listen(process.env.PORT || 3000, () =>
      console.log(`🚀 Serveur sur http://localhost:${process.env.PORT || 3000}`)
    );
  })
  .catch(err => { console.error('❌ MongoDB erreur:', err); process.exit(1); });