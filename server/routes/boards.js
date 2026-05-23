const router      = require('express').Router();
const { nanoid }  = require('nanoid');
const Board       = require('../models/Board');
const { requireAuth } = require('../middleware/auth');

// ─── Helpers ─────────────────────────────────────────────────────────────────

function generateAccessCode() {
  // Format: ABC-1234  (easy to type)
  const alpha = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I/O to avoid confusion
  const nums  = '23456789';                  // no 0/1
  let code = '';
  for (let i = 0; i < 3; i++) code += alpha[Math.floor(Math.random() * alpha.length)];
  code += '-';
  for (let i = 0; i < 4; i++) code += nums[Math.floor(Math.random() * nums.length)];
  return code;
}

async function uniqueCode() {
  let code, exists;
  do {
    code = generateAccessCode();
    exists = await Board.exists({ accessCode: code });
  } while (exists);
  return code;
}

// ─── List my boards ───────────────────────────────────────────────────────────

router.get('/', requireAuth, async (req, res) => {
  try {
    const boards = await Board.find({
      $or: [
        { owner: req.user._id },
        { 'members.user': req.user._id }
      ]
    })
      .select('name accessCode owner createdAt updatedAt')
      .populate('owner', 'displayName avatar')
      .sort({ updatedAt: -1 });

    res.json({ boards });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Create a new board ───────────────────────────────────────────────────────

router.post('/', requireAuth, async (req, res) => {
  try {
    const code  = await uniqueCode();
    const board = await Board.create({
      name:       req.body.name || 'Nouveau Board',
      accessCode: code,
      owner:      req.user._id,
      members:    [{ user: req.user._id, role: 'owner' }]
    });
    res.status(201).json({ board: { id: board._id, name: board.name, accessCode: board.accessCode } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Join by access code ──────────────────────────────────────────────────────

router.post('/join', requireAuth, async (req, res) => {
  try {
    const code  = (req.body.code || '').toUpperCase().trim();
    const board = await Board.findOne({ accessCode: code });
    if (!board) return res.status(404).json({ error: 'Code invalide ou board introuvable' });

    // Add member if not already present
    const alreadyMember = board.members.some(m => String(m.user) === String(req.user._id));
    if (!alreadyMember) {
      board.members.push({ user: req.user._id, role: 'editor' });
      await board.save();
    }
    res.json({ board: { id: board._id, name: board.name, accessCode: board.accessCode } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Get board state (for initial load) ──────────────────────────────────────

router.get('/:id', requireAuth, async (req, res) => {
  try {
    const board = await Board.findById(req.params.id);
    if (!board) return res.status(404).json({ error: 'Board introuvable' });
    if (!board.isMember(req.user._id)) return res.status(403).json({ error: 'Accès refusé' });
    res.json({ board: board.toSnapshot() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Get board by access code (for invite links) ──────────────────────────────

router.get('/by-code/:code', requireAuth, async (req, res) => {
  try {
    const board = await Board.findOne({ accessCode: req.params.code.toUpperCase() });
    if (!board) return res.status(404).json({ error: 'Board introuvable' });

    // Auto-join
    const alreadyMember = board.isMember(req.user._id);
    if (!alreadyMember) {
      board.members.push({ user: req.user._id, role: 'editor' });
      await board.save();
    }
    res.json({ board: { id: board._id, name: board.name, accessCode: board.accessCode } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Rename board ─────────────────────────────────────────────────────────────

router.patch('/:id/name', requireAuth, async (req, res) => {
  try {
    const board = await Board.findById(req.params.id);
    if (!board) return res.status(404).json({ error: 'Board introuvable' });
    if (String(board.owner) !== String(req.user._id)) return res.status(403).json({ error: 'Seul le propriétaire peut renommer' });
    board.name = (req.body.name || 'Board').slice(0, 80);
    await board.save();
    res.json({ ok: true, name: board.name });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Delete board ─────────────────────────────────────────────────────────────

router.delete('/:id', requireAuth, async (req, res) => {
  try {
    const board = await Board.findById(req.params.id);
    if (!board) return res.status(404).json({ error: 'Board introuvable' });
    if (String(board.owner) !== String(req.user._id)) return res.status(403).json({ error: 'Seul le propriétaire peut supprimer' });
    await board.deleteOne();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
