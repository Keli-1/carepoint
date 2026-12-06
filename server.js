// CarePoint — hospital management: doctors, appointments, consultations, prescriptions, billing (Paystack). Run: node server.js
const { createApp, openDb, USERS_SQL, mountAuth, seedUser, need, fail, hashPassword, isEmail, publicUser } = require('./lib/core');
const paystack = require('./lib/paystack');
const images = require('./images.json');

const db = openDb(__dirname, USERS_SQL + `
CREATE TABLE IF NOT EXISTS departments (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, description TEXT, image TEXT);
CREATE TABLE IF NOT EXISTS doctors (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, department_id INTEGER REFERENCES departments(id),
  specialty TEXT NOT NULL, fee REAL NOT NULL DEFAULT 0, experience INTEGER DEFAULT 0, days TEXT DEFAULT 'Mon,Tue,Wed,Thu,Fri', active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS patients (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, phone TEXT, dob TEXT, gender TEXT,
  blood_group TEXT, allergies TEXT, address TEXT, emergency_contact TEXT);
CREATE TABLE IF NOT EXISTS appointments (id INTEGER PRIMARY KEY, patient_id INTEGER NOT NULL REFERENCES users(id), doctor_id INTEGER NOT NULL REFERENCES users(id),
  date TEXT NOT NULL, time TEXT NOT NULL, reason TEXT, status TEXT NOT NULL DEFAULT 'booked', diagnosis TEXT, notes TEXT,
  created_at TEXT DEFAULT (datetime('now')));
CREATE UNIQUE INDEX IF NOT EXISTS slot ON appointments(doctor_id, date, time) WHERE status != 'cancelled';
CREATE TABLE IF NOT EXISTS prescriptions (id INTEGER PRIMARY KEY, appointment_id INTEGER NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  drug TEXT NOT NULL, dosage TEXT, duration TEXT);
CREATE TABLE IF NOT EXISTS invoices (id INTEGER PRIMARY KEY, patient_id INTEGER NOT NULL REFERENCES users(id), appointment_id INTEGER REFERENCES appointments(id),
  description TEXT NOT NULL, amount REAL NOT NULL CHECK(amount > 0), status TEXT NOT NULL DEFAULT 'unpaid', method TEXT, payment_ref TEXT UNIQUE,
  paid_at TEXT, created_at TEXT DEFAULT (datetime('now')));
`);
const app = createApp({ dir: __dirname, name: 'CarePoint', port: 3003, images });
mountAuth(app, db, { roles: ['patient'] }); // public sign-up creates patients only
const SLOTS = []; for (let h = 9; h < 17; h++) for (const m of ['00', '30']) SLOTS.push(`${String(h).padStart(2, '0')}:${m}`);
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const today = () => new Date().toISOString().slice(0, 10);

const DOC = `SELECT u.id, u.name, u.email, u.avatar, u.bio, d.specialty, d.fee, d.experience, d.days, d.active, d.department_id, dp.name AS department
  FROM doctors d JOIN users u ON u.id = d.user_id LEFT JOIN departments dp ON dp.id = d.department_id`;
const APPT = `SELECT a.*, p.name AS patient_name, doc.name AS doctor_name, d.specialty FROM appointments a
  JOIN users p ON p.id = a.patient_id JOIN users doc ON doc.id = a.doctor_id JOIN doctors d ON d.user_id = a.doctor_id`;

// ----- public -----
app.get('/departments', () => db.all('SELECT dp.*, (SELECT COUNT(*) FROM doctors d WHERE d.department_id = dp.id AND d.active) AS doctors FROM departments dp ORDER BY name'));
app.get('/doctors', (req) => {
  const a = []; let w = ' WHERE d.active = 1';
  if (req.query.department) { w += ' AND d.department_id = ?'; a.push(req.query.department); }
  if (req.query.q) { w += ' AND (u.name LIKE ? OR d.specialty LIKE ?)'; a.push(`%${req.query.q}%`, `%${req.query.q}%`); }
  return db.all(DOC + w + ' ORDER BY u.name', ...a).map(({ email, ...d }) => d);
});
app.get('/doctors/:id/slots', (req) => {
  const date = req.query.date || today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(400, 'Bad date');
  const d = db.get(DOC + ' WHERE u.id = ?', req.params.id) || fail(404, 'Doctor not found');
  const day = DAYS[new Date(date + 'T12:00:00Z').getUTCDay()];
  if (!d.days.split(',').includes(day)) return { date, available: [], note: `${d.name} does not see patients on ${day}` };
  const taken = new Set(db.all("SELECT time FROM appointments WHERE doctor_id = ? AND date = ? AND status != 'cancelled'", d.id, date).map((r) => r.time));
  const nowHM = new Date().toTimeString().slice(0, 5);
  return { date, available: SLOTS.filter((s) => !taken.has(s) && (date > today() || (date === today() && s > nowHM))) };
});

// ----- patient -----
app.get('/me/profile', app.auth(), (req) => ({ ...publicUser(db.get('SELECT * FROM users WHERE id = ?', req.user.id)), ...(db.get('SELECT * FROM patients WHERE user_id = ?', req.user.id) || {}) }));
app.put('/me/profile', app.auth('patient'), (req) => {
  const b = req.body;
  db.run(`INSERT INTO patients (user_id, phone, dob, gender, blood_group, allergies, address, emergency_contact) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET phone=excluded.phone, dob=excluded.dob, gender=excluded.gender, blood_group=excluded.blood_group,
    allergies=excluded.allergies, address=excluded.address, emergency_contact=excluded.emergency_contact`,
    req.user.id, b.phone || '', b.dob || '', b.gender || '', b.blood_group || '', b.allergies || '', b.address || '', b.emergency_contact || '');
  if (b.name) db.run('UPDATE users SET name = ? WHERE id = ?', b.name, req.user.id);
  return { ok: true };
});
app.post('/appointments', app.auth('patient'), (req) => {
  const b = req.body; need(b, ['doctor_id', 'date', 'time']);
  if (!SLOTS.includes(b.time)) fail(400, 'Pick a valid time');
  if (b.date < today()) fail(400, 'Pick a date in the future');
  const d = db.get(DOC + ' WHERE u.id = ? AND d.active = 1', b.doctor_id) || fail(404, 'Doctor not found');
  if (!d.days.split(',').includes(DAYS[new Date(b.date + 'T12:00:00Z').getUTCDay()])) fail(400, `${d.name} is not available that day`);
  try {
    const r = db.run('INSERT INTO appointments (patient_id, doctor_id, date, time, reason) VALUES (?,?,?,?,?)', req.user.id, d.id, b.date, b.time, b.reason || '');
    return app.created(db.get(APPT + ' WHERE a.id = ?', r.lastInsertRowid));
  } catch (e) { if (String(e.message).includes('UNIQUE')) fail(409, 'That time was just taken. Pick another slot.'); throw e; }
});
app.get('/appointments', app.auth(), (req) => {
  const u = req.user; const a = []; let w = ' WHERE 1=1';
  if (u.role === 'patient') { w += ' AND a.patient_id = ?'; a.push(u.id); }
  if (u.role === 'doctor') { w += ' AND a.doctor_id = ?'; a.push(u.id); }
  if (req.query.date) { w += ' AND a.date = ?'; a.push(req.query.date); }
  if (req.query.status) { w += ' AND a.status = ?'; a.push(req.query.status); }
  return db.all(APPT + w + ' ORDER BY a.date DESC, a.time DESC LIMIT 300', ...a);
});
app.get('/appointments/:id', app.auth(), (req) => {
  const a = db.get(APPT + ' WHERE a.id = ?', req.params.id) || fail(404, 'Appointment not found');
  const u = req.user;
  if (u.role !== 'admin' && a.patient_id !== u.id && a.doctor_id !== u.id) fail(403, 'Not your appointment');
  a.prescriptions = db.all('SELECT * FROM prescriptions WHERE appointment_id = ?', a.id);
  a.patient = { ...publicUser(db.get('SELECT id, name, email FROM users WHERE id = ?', a.patient_id)), ...(db.get('SELECT * FROM patients WHERE user_id = ?', a.patient_id) || {}) };
  a.history = db.all(APPT + " WHERE a.patient_id = ? AND a.status = 'completed' AND a.id != ? ORDER BY a.date DESC LIMIT 5", a.patient_id, a.id);
  return a;
});
app.put('/appointments/:id/cancel', app.auth(), (req) => {
  const a = db.get('SELECT * FROM appointments WHERE id = ?', req.params.id) || fail(404, 'Appointment not found');
  if (req.user.role !== 'admin' && a.patient_id !== req.user.id && a.doctor_id !== req.user.id) fail(403, 'Not your appointment');
  if (!['booked', 'checked-in'].includes(a.status)) fail(409, 'This appointment can no longer be cancelled');
  db.run("UPDATE appointments SET status = 'cancelled' WHERE id = ?", a.id); return { ok: true };
});
app.put('/appointments/:id/check-in', app.auth('admin'), (req) => {
  db.run("UPDATE appointments SET status = 'checked-in' WHERE id = ? AND status = 'booked'", req.params.id); return { ok: true };
});
// doctor completes a consultation → prescriptions + invoice for the consultation fee
app.put('/appointments/:id/complete', app.auth('doctor'), (req) => {
  const a = db.get('SELECT * FROM appointments WHERE id = ?', req.params.id) || fail(404, 'Appointment not found');
  if (a.doctor_id !== req.user.id) fail(403, 'Not your appointment');
  if (!['booked', 'checked-in'].includes(a.status)) fail(409, 'This appointment is already closed');
  need(req.body, ['diagnosis']);
  const fee = db.get('SELECT fee FROM doctors WHERE user_id = ?', req.user.id).fee;
  db.tx(() => {
    db.run("UPDATE appointments SET status = 'completed', diagnosis = ?, notes = ? WHERE id = ?", req.body.diagnosis, req.body.notes || '', a.id);
    for (const p of (req.body.prescriptions || []).filter((p) => p.drug)) db.run('INSERT INTO prescriptions (appointment_id, drug, dosage, duration) VALUES (?,?,?,?)', a.id, p.drug, p.dosage || '', p.duration || '');
    if (fee > 0) db.run('INSERT INTO invoices (patient_id, appointment_id, description, amount) VALUES (?,?,?,?)', a.patient_id, a.id, `Consultation — ${req.user.name}`, fee);
  });
  return { ok: true };
});

// ----- billing -----
app.get('/invoices', app.auth(), (req) => {
  const base = 'SELECT i.*, u.name AS patient_name FROM invoices i JOIN users u ON u.id = i.patient_id';
  return req.user.role === 'admin' ? db.all(base + ' ORDER BY i.status DESC, i.id DESC') : db.all(base + ' WHERE i.patient_id = ? ORDER BY i.status DESC, i.id DESC', req.user.id);
});
app.post('/invoices', app.auth('admin'), (req) => {
  need(req.body, ['patient_id', 'description', 'amount']);
  const amt = Number(req.body.amount); if (!(amt > 0)) fail(400, 'Amount must be more than 0');
  db.get("SELECT id FROM users WHERE id = ? AND role = 'patient'", req.body.patient_id) || fail(404, 'Patient not found');
  const r = db.run('INSERT INTO invoices (patient_id, description, amount) VALUES (?,?,?)', req.body.patient_id, req.body.description, amt);
  return app.created(db.get('SELECT * FROM invoices WHERE id = ?', r.lastInsertRowid));
});
app.put('/invoices/:id/mark-paid', app.auth('admin'), (req) => {
  const method = ['cash', 'insurance', 'mobile money', 'card'].includes(req.body.method) ? req.body.method : 'cash';
  db.run("UPDATE invoices SET status = 'paid', method = ?, paid_at = datetime('now') WHERE id = ? AND status = 'unpaid'", method, req.params.id); return { ok: true };
});
app.post('/invoices/:id/pay', app.auth('patient'), async (req) => {
  const inv = db.get('SELECT i.*, u.email FROM invoices i JOIN users u ON u.id = i.patient_id WHERE i.id = ? AND i.patient_id = ?', req.params.id, req.user.id) || fail(404, 'Invoice not found');
  if (inv.status === 'paid') fail(409, 'This bill is already paid');
  const ref = paystack.newReference('CP');
  db.run('UPDATE invoices SET payment_ref = ? WHERE id = ?', ref, inv.id);
  const init = await paystack.initialize({ email: inv.email, amount: inv.amount, reference: ref, callbackPath: '/api/paystack/callback', metadata: { invoice_id: inv.id } });
  return { authorization_url: init.authorization_url };
});
paystack.mount(app, {
  settle(ref, tx) {
    const inv = db.get('SELECT * FROM invoices WHERE payment_ref = ?', ref); if (!inv) return null;
    if (Number(tx.amount) !== Math.round(inv.amount * 100)) { console.error('Amount mismatch', ref); return null; }
    db.run("UPDATE invoices SET status = 'paid', method = 'paystack', paid_at = datetime('now') WHERE id = ?", inv.id);
    return '/bills';
  },
  fallback: () => '/bills',
});

// ----- admin -----
app.get('/admin/stats', app.auth('admin'), () => ({
  patients: db.get("SELECT COUNT(*) n FROM users WHERE role = 'patient'").n,
  doctors: db.get('SELECT COUNT(*) n FROM doctors WHERE active = 1').n,
  today: db.get("SELECT COUNT(*) n FROM appointments WHERE date = ? AND status != 'cancelled'", today()).n,
  revenue: db.get("SELECT COALESCE(SUM(amount),0) n FROM invoices WHERE status = 'paid'").n,
  outstanding: db.get("SELECT COALESCE(SUM(amount),0) n FROM invoices WHERE status = 'unpaid'").n,
  byDept: db.all(`SELECT dp.name, COUNT(a.id) n FROM departments dp LEFT JOIN doctors d ON d.department_id = dp.id
    LEFT JOIN appointments a ON a.doctor_id = d.user_id AND a.status != 'cancelled' GROUP BY dp.id ORDER BY n DESC`),
}));
app.get('/admin/patients', app.auth('admin', 'doctor'), (req) => db.all(`SELECT u.id, u.name, u.email, u.created_at, p.phone, p.gender, p.blood_group, p.dob,
  (SELECT COUNT(*) FROM appointments a WHERE a.patient_id = u.id) AS visits FROM users u LEFT JOIN patients p ON p.user_id = u.id
  WHERE u.role = 'patient' ${req.query.q ? 'AND (u.name LIKE ? OR u.email LIKE ?)' : ''} ORDER BY u.name`, ...(req.query.q ? [`%${req.query.q}%`, `%${req.query.q}%`] : [])));
app.get('/admin/doctors', app.auth('admin'), () => db.all(DOC + ' ORDER BY d.active DESC, u.name'));
app.post('/admin/doctors', app.auth('admin'), (req) => {
  const b = req.body; need(b, ['name', 'email', 'password', 'specialty']);
  if (!isEmail(b.email)) fail(400, 'Enter a valid email');
  if (String(b.password).length < 6) fail(400, 'Password must be at least 6 characters');
  return app.created(db.tx(() => {
    const id = db.run("INSERT INTO users (name, email, password, role, avatar) VALUES (?,?,?,'doctor',?)", b.name, b.email, hashPassword(b.password), b.avatar ? app.saveUpload(b.avatar) : null).lastInsertRowid;
    db.run('INSERT INTO doctors (user_id, department_id, specialty, fee, experience, days) VALUES (?,?,?,?,?,?)', id, b.department_id || null, b.specialty, Number(b.fee) || 0, Number(b.experience) || 0, b.days || 'Mon,Tue,Wed,Thu,Fri');
    return { id: Number(id) };
  }));
});
app.put('/admin/doctors/:id', app.auth('admin'), (req) => {
  const b = req.body; db.get('SELECT 1 FROM doctors WHERE user_id = ?', req.params.id) || fail(404, 'Doctor not found');
  db.run(`UPDATE doctors SET department_id = COALESCE(?, department_id), specialty = COALESCE(?, specialty), fee = COALESCE(?, fee),
    days = COALESCE(?, days), active = COALESCE(?, active) WHERE user_id = ?`,
    b.department_id || null, b.specialty || null, b.fee !== undefined ? Number(b.fee) : null, b.days || null, b.active !== undefined ? (b.active ? 1 : 0) : null, req.params.id);
  return { ok: true };
});
app.post('/admin/departments', app.auth('admin'), (req) => {
  need(req.body, ['name']);
  return app.created({ id: Number(db.run('INSERT INTO departments (name, description) VALUES (?,?)', req.body.name, req.body.description || '').lastInsertRowid) });
});

// ----- seed -----
if (db.fresh) db.tx(() => {
  seedUser(db, 'Hospital Admin', 'admin@carepoint.test', 'password', 'admin');
  const dep = {};
  for (const [n, d, i] of [['General Medicine', 'Everyday illness, check-ups and referrals.', 'dept-general'], ['Cardiology', 'Heart and blood-pressure care.', 'dept-cardio'],
    ['Paediatrics', 'Care for babies, children and teens.', 'dept-paeds'], ['Surgery', 'Planned and emergency operations.', 'dept-surgery']])
    dep[n] = db.run('INSERT INTO departments (name, description, image) VALUES (?,?,?)', n, d, `/img/${i}.jpg`).lastInsertRowid;
  const docs = [
    ['Dr. Kofi Agyeman', 'doctor@carepoint.test', 'General Medicine', 'General Practitioner', 150, 9, 'Mon,Tue,Wed,Thu,Fri', 'doc-kofi'],
    ['Dr. Abena Sarpong', 'abena@carepoint.test', 'Cardiology', 'Cardiologist', 350, 14, 'Mon,Wed,Fri', 'doc-abena'],
    ['Dr. Selorm Kpodo', 'selorm@carepoint.test', 'Paediatrics', 'Paediatrician', 200, 7, 'Tue,Thu,Sat', 'doc-selorm'],
    ['Dr. Esi Quaye', 'esi@carepoint.test', 'Surgery', 'General Surgeon', 400, 12, 'Mon,Tue,Thu', 'doc-esi'],
    ['Dr. Nana Owusu', 'nana@carepoint.test', 'General Medicine', 'Family Physician', 150, 5, 'Mon,Tue,Wed,Thu,Fri,Sat', 'doc-nana'],
  ];
  const ids = docs.map(([n, e, dp, sp, fee, ex, days, img]) => {
    const id = seedUser(db, n, e, 'password', 'doctor', { avatar: `/img/${img}.jpg`, bio: `${sp} with ${ex} years of experience.` });
    db.run('INSERT INTO doctors (user_id, department_id, specialty, fee, experience, days) VALUES (?,?,?,?,?,?)', id, dep[dp], sp, fee, ex, days); return id;
  });
  const pt = seedUser(db, 'Adwoa Mensah', 'patient@carepoint.test', 'password', 'patient');
  db.run('INSERT INTO patients (user_id, phone, dob, gender, blood_group, allergies, address) VALUES (?,?,?,?,?,?,?)', pt, '024 555 0101', '1994-03-12', 'Female', 'O+', 'Penicillin', 'Ho, Volta Region');
  const past = new Date(Date.now() - 12 * 864e5).toISOString().slice(0, 10);
  const a = db.run("INSERT INTO appointments (patient_id, doctor_id, date, time, reason, status, diagnosis, notes) VALUES (?,?,?,?,?,'completed',?,?)",
    pt, ids[0], past, '10:00', 'Fever and headache', 'Uncomplicated malaria', 'Rest, fluids. Review in 1 week if no improvement.').lastInsertRowid;
  db.run('INSERT INTO prescriptions (appointment_id, drug, dosage, duration) VALUES (?,?,?,?)', a, 'Artemether-Lumefantrine', '4 tablets twice daily', '3 days');
  db.run('INSERT INTO prescriptions (appointment_id, drug, dosage, duration) VALUES (?,?,?,?)', a, 'Paracetamol 500mg', '2 tablets every 8 hours', '3 days');
  db.run("INSERT INTO invoices (patient_id, appointment_id, description, amount, status, method, paid_at) VALUES (?,?,?,?,'paid','cash',?)", pt, a, 'Consultation — Dr. Kofi Agyeman', 150, past);
  db.run('INSERT INTO invoices (patient_id, appointment_id, description, amount) VALUES (?,?,?,?)', pt, a, 'Laboratory — malaria RDT and full blood count', 85);
  const next = new Date(Date.now() + 2 * 864e5); while (![1, 3, 5].includes(next.getUTCDay())) next.setUTCDate(next.getUTCDate() + 1);
  db.run('INSERT INTO appointments (patient_id, doctor_id, date, time, reason) VALUES (?,?,?,?,?)', pt, ids[1], next.toISOString().slice(0, 10), '11:30', 'Blood pressure follow-up');
});

app.listen();
