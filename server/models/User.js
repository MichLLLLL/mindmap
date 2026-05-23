const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  googleId:    { type: String, sparse: true, index: true },
  email:       { type: String, required: true, unique: true, lowercase: true },
  displayName: { type: String, required: true },
  avatar:      { type: String, default: '' },
  createdAt:   { type: Date, default: Date.now },
  lastSeen:    { type: Date, default: Date.now }
});

userSchema.methods.toPublic = function () {
  return {
    id:          this._id,
    displayName: this.displayName,
    email:       this.email,
    avatar:      this.avatar
  };
};

module.exports = mongoose.model('User', userSchema);
