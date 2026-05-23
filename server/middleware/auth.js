const jwt = require('jsonwebtoken');
const User = require('../models/User');

// ─── Sign / verify JWT ────────────────────────────────────────────────────────

function signToken(userId) {
  return jwt.sign({ sub: userId }, process.env.JWT_SECRET, { expiresIn: '30d' });
}

async function verifyToken(token) {
  const payload = jwt.verify(token, process.env.JWT_SECRET);
  return User.findById(payload.sub);
}

// ─── Express middleware ───────────────────────────────────────────────────────

async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token  = header.startsWith('Bearer ') ? header.slice(7) : req.cookies?.token;
    if (!token) return res.status(401).json({ error: 'Non authentifié' });
    req.user = await verifyToken(token);
    if (!req.user) return res.status(401).json({ error: 'Session expirée' });
    next();
  } catch {
    res.status(401).json({ error: 'Token invalide' });
  }
}

// ─── Socket.io middleware ─────────────────────────────────────────────────────

async function socketAuth(socket, next) {
  try {
    const token = socket.handshake.auth?.token || socket.handshake.headers?.authorization?.slice(7);
    if (!token) return next(new Error('Non authentifié'));
    const user = await verifyToken(token);
    if (!user) return next(new Error('Session expirée'));
    socket.user = user;
    next();
  } catch {
    next(new Error('Token invalide'));
  }
}

module.exports = { signToken, verifyToken, requireAuth, socketAuth };
