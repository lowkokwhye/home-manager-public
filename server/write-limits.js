const limits = Object.freeze({
  'announcement-comments': 20,
  shopping: 60,
});

// One row per account and scope. PostgreSQL serializes conflicting UPSERTs,
// so concurrent requests and separate serverless instances share the budget.
const consume = `
INSERT INTO household_write_limits AS budget (user_id, scope, reset_at, request_count)
VALUES (?, ?, statement_timestamp() + INTERVAL '60 seconds', 1)
ON CONFLICT (user_id, scope) DO UPDATE
SET reset_at = CASE
      WHEN budget.reset_at <= statement_timestamp() THEN EXCLUDED.reset_at
      ELSE budget.reset_at END,
    request_count = CASE
      WHEN budget.reset_at <= statement_timestamp() THEN 1
      ELSE budget.request_count + 1 END
WHERE budget.reset_at <= statement_timestamp() OR budget.request_count < ?`;

export function limitHouseholdWrites(pool, scope) {
  if (!Object.hasOwn(limits, scope)) throw new Error('Unknown write rate limit');
  return async (req, res, next) => {
    try {
      const [result] = await pool.execute(consume, [req.user.id, scope, limits[scope]]);
      if (result.affectedRows === 1) return next();
      return res.set('Retry-After', '60').status(429).json({
        error: 'Too many changes in a short time. Please try again in a minute.',
      });
    } catch (error) {
      return next(error);
    }
  };
}
