const router    = require('express').Router();
const passport  = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const User      = require('../models/User');
const { signToken } = require('../middleware/auth');

// ─── Passport Google Strategy ─────────────────────────────────────────────────

passport.use(new GoogleStrategy(
  {
    clientID:     process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    callbackURL:  `${process.env.APP_URL}/auth/google/callback`
  },
  async (accessToken, refreshToken, profile, done) => {
    try {
      // Upsert user
      let user = await User.findOne({ googleId: profile.id });
      if (!user) {
        // Check if email already registered
        user = await User.findOne({ email: profile.emails[0].value });
        if (user) {
          user.googleId = profile.id;
          user.avatar   = profile.photos?.[0]?.value || '';
        } else {
          user = new User({
            googleId:    profile.id,
            email:       profile.emails[0].value,
            displayName: profile.displayName,
            avatar:      profile.photos?.[0]?.value || ''
          });
        }
      }
      user.lastSeen = new Date();
      await user.save();
      done(null, user);
    } catch (err) {
      done(err);
    }
  }
));

// ─── Routes ───────────────────────────────────────────────────────────────────

// Kick off Google login
router.get('/google', passport.authenticate('google', {
  scope: ['profile', 'email'],
  session: false
}));

// Google callback
router.get('/google/callback',
  passport.authenticate('google', { session: false, failureRedirect: '/?error=auth_failed' }),
  (req, res) => {
    const token = signToken(req.user._id);
    // Redirect to frontend with token in query (the client stores it in localStorage)
    res.redirect(`/dashboard?token=${token}`);
  }
);

// Current user info (called by frontend on load)
router.get('/me', async (req, res) => {
  try {
    const header = req.headers.authorization || '';
    const token  = header.startsWith('Bearer ') ? header.slice(7) : req.cookies?.token;
    if (!token) return res.json({ user: null });
    const jwt = require('jsonwebtoken');
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(payload.sub);
    res.json({ user: user ? user.toPublic() : null });
  } catch {
    res.json({ user: null });
  }
});

// Logout (client just deletes the token, but we expose the endpoint for clarity)
router.post('/logout', (_req, res) => res.json({ ok: true }));

module.exports = router;
