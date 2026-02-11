// /backend/server.js
import express from 'express';
import cors from 'cors';
import webpush from 'web-push';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import admin from 'firebase-admin';
import crypto from 'crypto';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();

app.use(cors());
app.use(express.json());

// >>> NEW DEBUG: logger simple para todas las rutas /api/*
app.use((req, _res, next) => {
  if (req.path.startsWith('/api/')) {
    console.log(`[REQ] ${req.method} ${req.path}`);
  }
  next();
});

const {
  VAPID_PUBLIC_KEY,
  VAPID_PRIVATE_KEY,
  VAPID_SUBJECT = 'mailto:you@example.com',
  CRON_SECRET,
  FIREBASE_SA_JSON,
  FIREBASE_SA_JSON_B64,
  GOOGLE_APPLICATION_CREDENTIALS,
  FIREBASE_PROJECT_ID,
  RESET_BASE_URL,
  PORT = 3000,
} = process.env;

for (const k of ['VAPID_PUBLIC_KEY','VAPID_PRIVATE_KEY','VAPID_SUBJECT']) {
  if (!process.env[k]) console.warn(`[Config] Falta ${k} en variables de entorno`);
}

let firebaseReady = false;
let resolvedProjectId = FIREBASE_PROJECT_ID || null;
try {
  if (!admin.apps.length) {
    let credential = null;
    if (FIREBASE_SA_JSON_B64) {
      const json = JSON.parse(Buffer.from(FIREBASE_SA_JSON_B64, 'base64').toString('utf8'));
      credential = admin.credential.cert(json);
      resolvedProjectId = resolvedProjectId || json.project_id;
      admin.initializeApp({ credential, projectId: resolvedProjectId });
      console.log('[Firebase] Admin inicializado con FIREBASE_SA_JSON_B64.');
    } else if (FIREBASE_SA_JSON) {
      const json = JSON.parse(FIREBASE_SA_JSON);
      credential = admin.credential.cert(json);
      resolvedProjectId = resolvedProjectId || json.project_id;
      admin.initializeApp({ credential, projectId: resolvedProjectId });
      console.log('[Firebase] Admin inicializado con FIREBASE_SA_JSON.');
    } else {
      resolvedProjectId = resolvedProjectId || 'mirutinafitnessapp';
      admin.initializeApp({
        credential: admin.credential.applicationDefault(),
        projectId: resolvedProjectId,
      });
      console.log('[Firebase] Admin inicializado con applicationDefault().');
    }
  }
  firebaseReady = true;
} catch (e) {
  console.error('[Firebase] Error inicializando Admin:', e?.message);
  firebaseReady = false;
}
function getDbOrThrow() {
  if (!firebaseReady || !admin.apps.length) {
    const err = new Error('firestore_not_initialized :: Revisa credenciales/projectId');
    err.code = 'firestore_not_initialized';
    throw err;
  }
  return admin.firestore();
}

webpush.setVapidDetails(
  VAPID_SUBJECT || 'mailto:you@example.com',
  VAPID_PUBLIC_KEY || 'MISSING_PUBLIC',
  VAPID_PRIVATE_KEY || 'MISSING_PRIVATE'
);

function requireCronSecret(req, res, next) {
  if (CRON_SECRET && req.get('X-CRON-SECRET') !== CRON_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

const pad = (n) => String(n).padStart(2,'0');
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`; };
const monthKey = (d=new Date()) => `${d.getFullYear()}-${pad(d.getMonth()+1)}`;

const dailyStatus = new Map();
const monthlyStatus = new Map();

const docIdFromEndpoint = (endpoint) => crypto.createHash('sha256').update(endpoint).digest('hex');

async function saveSubscription(username, subscription) {
  const db = getDbOrThrow();
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    throw new Error('invalid_subscription');
  }
  const id = docIdFromEndpoint(subscription.endpoint);
  await db.collection('push_subscriptions').doc(id).set({
    username,
    endpoint: subscription.endpoint,
    p256dh: subscription.keys.p256dh,
    auth: subscription.keys.auth,
    created_at: admin.firestore.FieldValue.serverTimestamp(),
  }, { merge:true });
}
async function deleteSubscriptionByEndpoint(endpoint) {
  const db = getDbOrThrow();
  const snap = await db.collection('push_subscriptions').where('endpoint','==',endpoint).get();
  const batch = db.batch();
  snap.forEach(doc => batch.delete(doc.ref));
  await batch.commit();
}
async function getSubscriptionsByUser(username) {
  const db = getDbOrThrow();
  const snap = await db.collection('push_subscriptions').where('username','==',username).get();
  return snap.docs.map(d => d.data());
}
async function getAllSubscriptions() {
  const db = getDbOrThrow();
  const snap = await db.collection('push_subscriptions').get();
  return snap.docs.map(d => d.data());
}
async function getAllUsernamesFromSubscriptions() {
  const db = getDbOrThrow();
  const snap = await db.collection('push_subscriptions').select('username').get();
  const set = new Set();
  snap.forEach(doc => { const u = doc.data()?.username; if (u) set.add(u); });
  return Array.from(set);
}
async function notifyUser(username, payload) {
  const list = await getSubscriptionsByUser(username);
  for (const r of list) {
    const sub = { endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } };
    try { await webpush.sendNotification(sub, JSON.stringify(payload)); }
    catch(e){
      const code = e?.statusCode || e?.status || e?.code;
      if ([404,410].includes(code)) { try{ await deleteSubscriptionByEndpoint(r.endpoint); }catch{}; }
      else console.error('[Push] Error', code, e?.message);
    }
  }
}
async function notifyAll(payload) {
  const list = await getAllSubscriptions(); let ok=0, removed=0, total=list.length;
  for (const r of list) {
    const sub = { endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } };
    try { await webpush.sendNotification(sub, JSON.stringify(payload)); ok++; }
    catch(e){ const code=e?.statusCode||e?.status||e?.code; if([404,410].includes(code)){ try{await deleteSubscriptionByEndpoint(r.endpoint); removed++; }catch{} } else console.error('[Push] Error masivo', code, e?.message); }
  }
  return { total, delivered: ok, removed };
}

// ---------- DIAGNÓSTICO MÍNIMO ----------
// >>> NEW DEBUG: ping y echo
app.get('/api/ping', (_req, res) => { console.log('[PING]'); res.json({ ok:true, pong:true }); });
app.post('/api/_echo', (req, res) => { console.log('[ECHO]', req.body); res.json({ ok:true, body:req.body||null }); });
// ----------------------------------------

app.get('/api/vapidPublicKey', (_req, res)=> res.type('text/plain').send(VAPID_PUBLIC_KEY || ''));
app.post('/api/subscribe', async (req, res) => {
  try {
    let username, subscription;
    if (req.body?.endpoint) { subscription=req.body; username=(req.query.username || req.headers['x-username'] || 'anon').toString(); }
    else { username = req.body?.username || 'anon'; subscription = req.body?.subscription; }
    if (!username || !subscription?.endpoint) return res.status(400).json({ error: 'missing username or subscription' });
    await saveSubscription(username, subscription);
    res.json({ ok:true });
  } catch(e){ console.error('subscribe error', e?.message); res.status(500).json({ error:'subscribe_failed', message:e?.message }); }
});
app.post('/api/unsubscribe', async (req,res)=>{ try{
  const { endpoint } = req.body || {}; if (!endpoint) return res.status(400).json({ error:'missing endpoint' });
  await deleteSubscriptionByEndpoint(endpoint); res.json({ ok:true });
}catch(e){ res.status(500).json({ error:'unsubscribe_failed', message:e?.message }); }});

app.post('/api/status/daily', (req,res)=>{ const { username, date, done }=req.body||{}; if(!username||!date) return res.status(400).json({ error:'missing' }); dailyStatus.set(`${username}:${date}`, !!done); res.json({ ok:true }); });
app.post('/api/status/monthly',(req,res)=>{ const { username, month, done }=req.body||{}; if(!username||!month) return res.status(400).json({ error:'missing' }); monthlyStatus.set(`${username}:${month}`, !!done); res.json({ ok:true }); });

async function sendDailyReminders(){ const date=todayStr(); const users=await getAllUsernamesFromSubscriptions(); for (const u of users){ if (dailyStatus.get(`${u}:${date}`)) continue; await notifyUser(u,{type:'daily_reminder',title:'🏃 FitLife',body:'¿Aún no registraste tu hábito de hoy? Toca para completarlo.',url:'/today',tag:'fitlife-daily'}); } }
async function sendMonthlyReminders(){ const mk=monthKey(); const users=await getAllUsernamesFromSubscriptions(); for (const u of users){ if (monthlyStatus.get(`${u}:${mk}`)) continue; await notifyUser(u,{type:'monthly_summary',title:'📈 FitLife',body:'Tu resumen mensual está listo. ¡Dale un vistazo!',url:'/summary',tag:'fitlife-monthly'}); } }
app.post('/api/trigger/daily', requireCronSecret, async (_req,res)=>{ try{ await sendDailyReminders(); res.json({ ok:true }); }catch(e){ res.status(500).json({ ok:false, error:e?.message }); }});
app.post('/api/trigger/monthly', requireCronSecret, async (_req,res)=>{ try{ await sendMonthlyReminders(); res.json({ ok:true }); }catch(e){ res.status(500).json({ ok:false, error:e?.message }); }});
app.post('/api/trigger/broadcast', requireCronSecret, async (req,res)=>{ const payload=req.body?.payload||{type:'broadcast',title:'🔔 FitLife',body:'Mensaje para todos',url:'/',tag:'fitlife'}; try{ const stats=await notifyAll(payload); res.json({ ok:true, ...stats }); }catch(e){ res.status(500).json({ ok:false, error:e?.message }); }});

// --- Users / Auth (con protección de cambio de password) ---
app.post('/api/users', async (req, res) => {
  try{
    const { username, profile = {}, settings = {}, password } = req.body || {};
    console.log('[POST /api/users] body:', { username, hasPassword: Boolean(password) }); // >>> NEW DEBUG

    if (!username || typeof username !== 'string') {
      return res.status(400).json({ error:'invalid_username', message:'username requerido' });
    }
    if (typeof password !== 'undefined' && typeof password !== 'string') {
      return res.status(400).json({ error:'invalid_password', message:'password debe ser string' });
    }

    const db = getDbOrThrow();
    const ref = db.collection('users').doc(username);
    const before = await ref.get();
    const existed = before.exists;

    if (existed && typeof password === 'string' && password.length > 0) {
      return res.status(409).json({ ok:false, error:'password_change_not_allowed', message:'No se puede cambiar la contraseña desde /api/users.' });
    }

    const base = {
      profile: {
        email: (profile.email || '').trim(),
        displayName: profile.displayName || username,
        timezone: profile.timezone || 'UTC',
        createdAt: existed ? (before.data()?.profile?.createdAt || admin.firestore.FieldValue.serverTimestamp())
                           : admin.firestore.FieldValue.serverTimestamp(),
      },
      settings: settings || {},
    };

    if (!existed && typeof password === 'string' && password.length > 0) {
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = crypto.scryptSync(password, salt, 64).toString('hex');
      base.auth = { algo:'scrypt', salt, hash, updatedAt: admin.firestore.FieldValue.serverTimestamp() };
    }

    await ref.set(base, { merge:true });

    console.log('[POST /api/users] saved:', { username, created: !existed, updated: existed }); // >>> NEW DEBUG
    return res.json({ ok:true, created: !existed, updated: existed, passwordSet: !existed && !!password });
  }catch(e){
    console.error('users upsert', e);
    return res.status(500).json({ ok:false, error:'users_upsert_failed', message:e?.message || 'unknown', code:e?.code || 'unknown' });
  }
});

app.get('/api/users/:username', async (req,res)=>{ try{
  const db=getDbOrThrow(); const snap=await db.collection('users').doc(req.params.username).get();
  if(!snap.exists) return res.status(404).json({ error:'not_found' });
  res.json({ ok:true, data:snap.data() });
}catch(e){ res.status(500).json({ error:'users_get_failed', message:e?.message }); }});

app.post('/api/auth/login', async (req,res)=>{ try{
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error:'missing username/password' });
  const db=getDbOrThrow(); const snap=await db.collection('users').doc(username).get();
  if (!snap.exists) return res.status(401).json({ error:'invalid_credentials' });
  const data=snap.data(); const auth=data?.auth;
  if (!auth?.algo || auth.algo!=='scrypt' || !auth.salt || !auth.hash) return res.status(401).json({ error:'invalid_credentials' });
  const candidate=crypto.scryptSync(password, auth.salt, 64); const stored=Buffer.from(auth.hash,'hex');
  const ok=stored.length===candidate.length && crypto.timingSafeEqual(stored,candidate);
  if(!ok) return res.status(401).json({ error:'invalid_credentials' });
  res.json({ ok:true, profile:{ username, email:data?.profile?.email || '' } });
}catch(e){ res.status(500).json({ error:'login_failed', message:e?.message }); }});

// (Daily/Metrics/Reset) — sin cambios…

// Health + estáticos
app.get('/healthz', (_req,res)=>res.send('ok'));
const webRoot = path.join(__dirname, 'web');
if (!fs.existsSync(path.join(webRoot,'index.html'))) console.warn('[Static] NO se encontró /web/index.html');
app.use(express.static(webRoot));
app.get(['/service-worker.js','/sw.js'], (req,res)=>{ const c=[path.join(webRoot,'service-worker.js'), path.join(webRoot,'sw.js')]; const f=c.find(p=>fs.existsSync(p)); if(!f) return res.status(404).end('SW not found'); res.set('Service-Worker-Allowed','/'); res.type('application/javascript'); res.sendFile(f); });
app.get('*', (req,res)=> res.sendFile(path.join(webRoot,'index.html')));

app.listen(PORT, ()=> console.log(`FitLife server (Firebase) listening on :${PORT}`));
