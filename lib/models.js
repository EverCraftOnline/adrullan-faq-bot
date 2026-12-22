// Claude models the bot calls. Keep every model ID here so a retirement is a one-line change.
// ANTHROPIC_MODEL / ANTHROPIC_FALLBACK_MODEL in .env override them.
module.exports = {
  PRIMARY_MODEL: process.env.ANTHROPIC_MODEL || 'claude-opus-5-5',
  FALLBACK_MODEL: process.env.ANTHROPIC_FALLBACK_MODEL || 'claude-sonnet-5-5'
};
