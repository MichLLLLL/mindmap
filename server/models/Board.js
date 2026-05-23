const mongoose = require('mongoose');

// ─── Sub-schemas ──────────────────────────────────────────────────────────────

// On utilise Mixed pour les cards afin de ne pas rejeter les champs inconnus
// (mediaSrc, mediaMime, folderTitle, tableData, etc. selon la version du client)
const connectionSchema = new mongoose.Schema({
  f: { type: String, required: true },
  t: { type: String, required: true }
}, { _id: false });

// ─── Board schema ─────────────────────────────────────────────────────────────

const boardSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true,
    maxlength: 80,
    default: 'Mon Board'
  },

  accessCode: {
    type: String,
    required: true,
    unique: true,
    uppercase: true,
    index: true
  },

  owner: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },

  members: [{
    user:     { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    role:     { type: String, enum: ['owner', 'editor'], default: 'editor' },
    joinedAt: { type: Date, default: Date.now }
  }],

  // Cards stockées comme tableau de Mixed — accepte tous les champs du client
  // sans rejeter les types inconnus (folder, media, etc.)
  cards: {
    type: [mongoose.Schema.Types.Mixed],
    default: []
  },

  connections: [connectionSchema],

  view: {
    scale: { type: Number, default: 1 },
    panX:  { type: Number, default: 100 },
    panY:  { type: Number, default: 80 }
  },

  cardCount:    { type: Number, default: 0 },
  todoN:        { type: Number, default: 0 },
  tableCounter: { type: Number, default: 0 },

  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

// Auto-update updatedAt
boardSchema.pre('save', function (next) {
  this.updatedAt = new Date();
  next();
});

// Utility: check if a user is a member or owner
boardSchema.methods.isMember = function (userId) {
  if (String(this.owner) === String(userId)) return true;
  return this.members.some(m => String(m.user) === String(userId));
};

// Snapshot envoyé au client lors du board:join
boardSchema.methods.toSnapshot = function () {
  // Convertit le tableau de cards en objet { [card.id]: card }
  const cardsMap = {};
  for (const c of this.cards) {
    if (c && c.id) cardsMap[c.id] = c;
  }

  return {
    version:      2,
    boardId:      String(this._id),
    name:         this.name,
    accessCode:   this.accessCode,
    view:         this.view,
    cardCount:    this.cardCount,
    todoN:        this.todoN,
    tableCounter: this.tableCounter,
    cards:        cardsMap,
    connections:  this.connections.map(c => ({ f: c.f, t: c.t }))
  };
};

module.exports = mongoose.model('Board', boardSchema);