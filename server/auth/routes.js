import { Router } from 'express';
import { SESSION_COOKIE, SESSION_MAX_AGE_SECONDS, normalizeEmail, hashPassword, validNewPassword, verifyPassword, newSessionToken, tokenHash, sessionCookie, clearSessionCookie } from './security.js';

function cookieValue(req) {
  const match = (req.headers.cookie || '').split(';').map(s=>s.trim()).find(s=>s.startsWith(SESSION_COOKIE+'='));
  const value = match?.slice(SESSION_COOKIE.length+1);
  return value && /^[a-f0-9]{64}$/.test(value) ? value : null;
}
export function secureRequest(req) {
  if (publicOrigin()) return publicOrigin().protocol === 'https:';
  // Only accept Synology's forwarded HTTPS scheme when the request came from
  // the explicitly configured reverse-proxy peer, not from arbitrary clients.
  if (req.secure) return true;
  const trustedPeer = process.env.TRUSTED_PROXY_IP;
  const peer = req.socket.remoteAddress?.replace(/^::ffff:/, '');
  return Boolean(trustedPeer && peer === trustedPeer &&
    req.get('x-forwarded-proto') === 'https');
}
export function publicOrigin() {
  const raw = process.env.APP_PUBLIC_URL;
  if (!raw) return null;
  const url = new URL(raw);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('APP_PUBLIC_URL must be an HTTP(S) origin without path, query or credentials');
  if (url.protocol === 'http:' && process.env.NODE_ENV === 'production' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) throw new Error('Production APP_PUBLIC_URL must use HTTPS');
  return url;
}
export function sameOrigin(req) {
  const origin = req.get('origin');
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    const configured = publicOrigin();
    if (configured) return parsed.origin === configured.origin;
    return parsed.host === req.get('host') && parsed.protocol === (secureRequest(req) ? 'https:' : 'http:');
  } catch { return false; }
}
async function currentUser(pool, req) {
  const token = cookieValue(req);
  if (!token) return null;
  const [rows] = await pool.execute(`SELECT u.id,u.email,u.display_name FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>UTC_TIMESTAMP() AND u.is_active=1 LIMIT 1`,[tokenHash(token)]);
  return rows[0] || null;
}
export function requireAuth(pool) {
  return async (req,res,next)=>{
    try {
      if (['POST','PUT','PATCH','DELETE'].includes(req.method) && !sameOrigin(req)) return res.status(403).json({error:'Origin not allowed'});
      req.user = await currentUser(pool,req);
      if (!req.user) return res.status(401).json({error:'Authentication required'});
      next();
    } catch(e) { next(e); }
  };
}
// Bounded, per-process rate limits. For multiple replicas use a shared database/Redis limiter.
const attempts = new Map();
function pruneAttempts(now=Date.now()) {
  for(const [key,value] of attempts) if(value.until<=now) attempts.delete(key);
  while(attempts.size>5000) attempts.delete(attempts.keys().next().value);
}
function blocked(key) {
  const now=Date.now(), record=attempts.get(key);
  if (!record || record.until<now) {attempts.delete(key);return false;}
  return record.count>=5;
}
function failed(key) {
  const now=Date.now(), record=attempts.get(key);
  attempts.set(key,!record||record.until<now?{count:1,until:now+15*60_000}:{count:record.count+1,until:record.until});
  pruneAttempts(now);
}
export function createAuthRouter(pool) {
  const router=Router();
  router.post('/login',async(req,res,next)=>{
    try {
      if(!sameOrigin(req)) return res.status(403).json({error:'Origin not allowed'});
      const email=normalizeEmail(req.body?.email), password=req.body?.password;
      if(!email||email.length>254||typeof password!=='string'||password.length>1024) return res.status(400).json({error:'Invalid login request'});
      const key='account:'+email; // account-level throttling, paired with an IP-based limit below
      const peer='ip:'+req.socket.remoteAddress; // never trust client-supplied forwarded IP headers
      if(blocked(key)||blocked(peer)) return res.status(429).json({error:'Too many attempts. Try again later.'});
      const [rows]=await pool.execute('SELECT id,email,display_name,password_hash FROM users WHERE email=? AND is_active=1 LIMIT 1',[email]);
      const user=rows[0];
      if(!user||!(await verifyPassword(user.password_hash,password))) {
        failed(key);
        failed(peer);
        return res.status(401).json({error:'Invalid email or password'});
      }
      attempts.delete(key);
      attempts.delete(peer);
      const token=newSessionToken();
      await pool.execute('INSERT INTO auth_sessions(user_id,token_hash,expires_at) VALUES(?,?,DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 DAY))',[user.id,tokenHash(token)]);
      res.setHeader('Set-Cookie',sessionCookie(token,secureRequest(req)));
      res.json({user:{id:user.id,email:user.email,display_name:user.display_name}});
    } catch(e) { next(e); }
  });
  router.get('/me',requireAuth(pool),async(req,res,next)=>{
    try {
      const [memberships]=await pool.execute('SELECT h.id AS household_id,h.name,m.role FROM household_memberships m JOIN households h ON h.id=m.household_id WHERE m.user_id=?',[req.user.id]);
      res.setHeader('Cache-Control','no-store');
      res.json({user:req.user,households:memberships});
    } catch(e) { next(e); }
  });
  router.post('/logout',requireAuth(pool),async(req,res,next)=>{
    try {
      const token=cookieValue(req);
      if(token) await pool.execute('UPDATE auth_sessions SET revoked_at=UTC_TIMESTAMP() WHERE token_hash=?',[tokenHash(token)]);
      res.setHeader('Set-Cookie',clearSessionCookie(secureRequest(req)));
      res.status(204).end();
    } catch(e) { next(e); }
  });

  router.post('/change-password',requireAuth(pool),async(req,res,next)=>{
    try {
      const {current_password:current,new_password:replacement}=req.body||{};
      if(typeof current!=='string'||typeof replacement!=='string'||!validNewPassword(replacement)||current===replacement)return res.status(400).json({error:'Invalid password change request'});
      const [rows]=await pool.execute('SELECT password_hash FROM users WHERE id=? AND is_active=1',[req.user.id]);
      if(!rows.length||!(await verifyPassword(rows[0].password_hash,current)))return res.status(403).json({error:'Current password is incorrect'});
      const newHash=await hashPassword(replacement);
      const conn=await pool.getConnection();
      try {
        await conn.beginTransaction();
        const [updated]=await conn.execute('UPDATE users SET password_hash=? WHERE id=? AND password_hash=? AND is_active=1',[newHash,req.user.id,rows[0].password_hash]);
        if(updated.affectedRows!==1){await conn.rollback();return res.status(409).json({error:'Account changed; please retry'})}
        await conn.execute('UPDATE auth_sessions SET revoked_at=UTC_TIMESTAMP() WHERE user_id=? AND revoked_at IS NULL',[req.user.id]);
        await conn.commit();
      }catch(e){await conn.rollback();throw e}finally{conn.release()}
      res.setHeader('Set-Cookie',clearSessionCookie(secureRequest(req)));
      res.setHeader('Cache-Control','no-store');
      res.json({message:'Password updated. Sign in again.'});
    }catch(e){next(e)}
  });
  return router;
}
