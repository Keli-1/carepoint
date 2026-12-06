const { api, html, toast, modal, money, date, formData, authView, actions, shell, requireUser } = UI;
const STATUS = { booked: 'info', 'checked-in': 'warn', completed: 'ok', cancelled: 'err' };
const sBadge = (s) => html`<span class="badge ${STATUS[s] || ''}">${s}</span>`;
const todayStr = () => new Date().toISOString().slice(0, 10);
const docCard = (d) => html`<div class="card doc">${d.avatar ? html`<img src="${d.avatar}" alt="">` : UI.avatar(d, 84)}
  <div><strong>${d.name}</strong><div class="muted small">${d.specialty} · ${d.department || ''}</div><div class="small">${d.experience} yrs · ${money(d.fee)} · ${d.days.replaceAll(',', ' ')}</div>
  <a class="btn sm primary mt" style="margin-top:8px" href="#/book/${d.id}">Book appointment</a></div></div>`;

async function home(_, q) {
  const [deps, docs] = await Promise.all([api('/departments'), api('/doctors')]);
  const u = UI.user; const dep = q.dep || '';
  const shown = dep ? docs.filter((d) => String(d.department_id ?? '') === dep || d.department === (deps.find((x) => String(x.id) === dep) || {}).name) : docs;
  return html`<section class="panel welcome"><div><span class="badge ok">Open Mon–Sat · 9am–5pm</span>
    <h1>${u ? html`Welcome back, ${u.name.split(' ')[0]}` : 'Care that starts with a simple booking.'}</h1>
    <p class="muted">See a specialist, track your visits and pay bills online with card or mobile money.</p>
    <div class="row"><a class="btn primary" href="#/doctors">Find a doctor</a>${u ? html`<a class="btn" href="#/appointments">My appointments</a>` : html`<a class="btn" href="#/register">Register as a patient</a>`}</div></div>
    <img src="/img/hero.jpg?w=900" alt="Doctor consulting a patient"></section>
  <section class="panel"><div class="panel__head"><h3>Departments</h3></div>
    <div class="table-wrap"><table><thead><tr><th>Name</th><th>Description</th><th>Doctors</th><th>ID</th></tr></thead><tbody>
    ${deps.map((d) => html`<tr><td><a class="row" style="gap:10px;color:inherit" href="#/doctors?department=${d.id}"><img class="dthumb" src="${d.image || '/img/hero.jpg'}" alt="">${d.name}</a></td><td class="muted">${d.description}</td><td>${d.doctors}</td><td>${d.id}</td></tr>`)}</tbody></table></div></section>
  <section class="panel"><div class="panel__head"><h3>Doctor roster</h3><a class="btn sm light" href="#/doctors">View all</a></div>
    <div class="tabs3"><a class="${!dep ? 'on' : ''}" href="#/">All</a>${deps.map((d) => html`<a class="${dep === String(d.id) ? 'on' : ''}" href="#/?dep=${d.id}">${d.name}</a>`)}</div>
    <div class="table-wrap"><table><thead><tr><th>Status</th><th>Doctor</th><th>Specialty</th><th>Department</th><th>Experience</th><th>Fee</th><th>Days</th><th></th></tr></thead><tbody>
    ${shown.map((d) => html`<tr><td><span class="dot-ok">Available</span></td><td><div class="row" style="gap:10px">${d.avatar ? html`<img class="dthumb round" src="${d.avatar}" alt="">` : UI.avatar(d, 32)}${d.name}</div></td><td>${d.specialty}</td><td>${d.department || '—'}</td><td>${d.experience} yrs</td><td>${money(d.fee)}</td><td class="small">${d.days.replaceAll(',', ' ')}</td><td class="right"><a class="btn sm primary" href="#/book/${d.id}">Book</a></td></tr>`)}</tbody></table></div>
    <div class="panel__foot muted small">Showing ${shown.length} of ${docs.length} doctors</div></section>`;
}
async function doctors(_, q) {
  const [deps, docs] = await Promise.all([api('/departments'), api('/doctors?' + new URLSearchParams(q))]);
  return html`<h1>Doctors</h1><div class="row mb"><a class="chip ${!q.department ? 'on' : ''}" href="#/doctors">All</a>${deps.map((d) => html`<a class="chip ${q.department == d.id ? 'on' : ''}" href="#/doctors?department=${d.id}">${d.name}</a>`)}</div>
  ${docs.length ? html`<div class="grid" style="--min:320px">${docs.map(docCard)}</div>` : html`<div class="empty">No doctors in this department yet.</div>`}`;
}

async function book({ id }, _, el) {
  const u = requireUser();
  if (u.role !== 'patient') throw new Error('Only patient accounts can book appointments');
  const d = (await api('/doctors')).find((x) => x.id === +id) || (() => { throw new Error('Doctor not found'); })();
  let chosen = null;
  el.innerHTML = String(html`<p><a href="#/doctors">← Doctors</a></p><div class="cols-2"><section class="card stack">
    <h1 style="margin:0">Book with ${d.name}</h1><p class="muted" style="margin:0">${d.specialty} · consultation ${money(d.fee)} · sees patients ${d.days.replaceAll(',', ', ')}</p>
    <label>Date<input type="date" id="date" min="${todayStr()}" value="${todayStr()}"></label><div><strong class="small">Available times</strong><div id="slots" class="slots mt"></div></div>
    <label>Reason for visit<textarea id="reason" placeholder="Briefly describe your symptoms"></textarea></label><button class="btn primary" id="go" disabled>Confirm booking</button></section>
    <aside>${docCard(d)}</aside></div>`);
  const slotsEl = el.querySelector('#slots'), dateEl = el.querySelector('#date'), go = el.querySelector('#go');
  async function loadSlots() {
    chosen = null; go.disabled = true; slotsEl.innerHTML = '<span class="muted small">Loading…</span>';
    const r = await api(`/doctors/${id}/slots?date=${dateEl.value}`);
    slotsEl.innerHTML = r.available.length ? r.available.map((s) => `<button type="button" data-t="${s}">${s}</button>`).join('') : `<p class="muted small">${UI.esc(r.note || 'No free times on this day. Try another date.')}</p>`;
  }
  slotsEl.onclick = (e) => { const b = e.target.closest('[data-t]'); if (!b) return; slotsEl.querySelectorAll('button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); chosen = b.dataset.t; go.disabled = false; };
  dateEl.onchange = loadSlots;
  go.onclick = async () => {
    go.disabled = true;
    try { await api.post('/appointments', { doctor_id: d.id, date: dateEl.value, time: chosen, reason: el.querySelector('#reason').value }); toast('Appointment booked'); location.hash = '#/appointments'; }
    catch (e) { toast(e.message, 'err'); loadSlots(); }
  };
  loadSlots();
}

async function appointments(_, q, el) {
  const u = requireUser();
  const list = await api('/appointments?' + new URLSearchParams(q));
  const upcoming = list.filter((a) => ['booked', 'checked-in'].includes(a.status)).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const past = list.filter((a) => !['booked', 'checked-in'].includes(a.status));
  const row = (a) => html`<tr><td><b>${date(a.date)}</b><div class="muted small">${a.time}</div></td>
    <td>${u.role === 'patient' ? html`${a.doctor_name}<div class="muted small">${a.specialty}</div>` : html`${a.patient_name}<div class="muted small">${a.reason || '—'}</div>`}</td>
    ${u.role === 'admin' ? html`<td>${a.doctor_name}</td>` : ''}<td>${sBadge(a.status)}</td>
    <td class="right"><a class="btn sm" href="#/appointment/${a.id}">${u.role === 'doctor' && ['booked', 'checked-in'].includes(a.status) ? 'Start consult' : 'Open'}</a>
      ${u.role === 'admin' && a.status === 'booked' ? html` <button class="btn sm" data-act="checkin" data-id="${a.id}">Check in</button>` : ''}
      ${['booked', 'checked-in'].includes(a.status) ? html` <button class="btn sm ghost danger" data-act="cancel" data-id="${a.id}">Cancel</button>` : ''}</td></tr>`;
  const table = (rows) => html`<div class="card flush table-wrap"><table><thead><tr><th>When</th><th>${u.role === 'patient' ? 'Doctor' : 'Patient'}</th>${u.role === 'admin' ? html`<th>Doctor</th>` : ''}<th>Status</th><th></th></tr></thead><tbody>${rows.map(row)}</tbody></table></div>`;
  el.innerHTML = String(html`<div class="row between mb"><h1 style="margin:0">Appointments</h1>
    <div class="row">${u.role !== 'patient' ? html`<input type="date" aria-label="Filter by date" value="${q.date || ''}" onchange="location.hash='#/appointments'+(this.value?'?date='+this.value:'')"><a class="btn sm" href="#/appointments?date=${todayStr()}">Today</a>` : html`<a class="btn primary" href="#/doctors">+ Book</a>`}</div></div>
  <h3>Upcoming (${upcoming.length})</h3>${upcoming.length ? table(upcoming) : html`<p class="muted">Nothing scheduled.</p>`}
  <h3 class="mt">History</h3>${past.length ? table(past) : html`<p class="muted">No past appointments.</p>`}`);
  actions(el, {
    cancel: async (b) => { if (!confirm('Cancel this appointment?')) return; await api.put(`/appointments/${b.dataset.id}/cancel`); toast('Appointment cancelled'); appointments(_, q, el); },
    checkin: async (b) => { await api.put(`/appointments/${b.dataset.id}/check-in`); toast('Patient checked in'); appointments(_, q, el); },
  });
}

async function appointment({ id }, _, el) {
  const u = requireUser(); const a = await api('/appointments/' + id); const p = a.patient;
  const open = ['booked', 'checked-in'].includes(a.status);
  el.innerHTML = String(html`<p><a href="#/appointments">← Appointments</a></p>
  <div class="row between"><h1 style="margin:0">${date(a.date)} at ${a.time}</h1>${sBadge(a.status)}</div><p class="muted">${a.doctor_name} (${a.specialty}) with ${a.patient_name}</p>
  <div class="cols-2"><section class="stack">
    <div class="card"><h3>Reason for visit</h3><p style="margin:0">${a.reason || 'Not given'}</p></div>
    ${a.status === 'completed' ? html`<div class="card"><h3>Diagnosis</h3><p>${a.diagnosis}</p>${a.notes ? html`<h3>Doctor's notes</h3><p>${a.notes}</p>` : ''}
      <h3>Prescription</h3>${a.prescriptions.length ? html`<table><thead><tr><th>Medicine</th><th>Dosage</th><th>Duration</th></tr></thead><tbody>${a.prescriptions.map((r) => html`<tr><td>${r.drug}</td><td>${r.dosage}</td><td>${r.duration}</td></tr>`)}</tbody></table>` : html`<p class="muted">None</p>`}
      <button class="btn sm mt" onclick="print()">Print</button></div>` : ''}
    ${u.role === 'doctor' && open ? html`<form class="card stack" id="consult"><h3 style="margin:0">Consultation</h3>
      <label>Diagnosis<input name="diagnosis" required></label><label>Notes<textarea name="notes"></textarea></label>
      <div><strong class="small">Prescription</strong><div id="rx" class="stack mt"></div><button type="button" class="btn sm mt" data-act="addRx">+ Add medicine</button></div>
      <button class="btn primary">Complete visit &amp; bill patient</button></form>` : ''}
  </section><aside class="card" style="align-self:start"><h3>Patient</h3><dl class="kv">
    ${[['Name', p.name], ['Email', p.email], ['Phone', p.phone], ['Date of birth', p.dob], ['Gender', p.gender], ['Blood group', p.blood_group], ['Allergies', p.allergies], ['Address', p.address]].map(([k, v]) => html`<dt>${k}</dt><dd>${v || '—'}</dd>`)}</dl>
    ${a.history.length && u.role !== 'patient' ? html`<h3 class="mt">Past visits</h3>${a.history.map((h) => html`<p class="small"><a href="#/appointment/${h.id}">${date(h.date)}</a> · ${h.diagnosis}</p>`)}` : ''}</aside></div>`);
  const rx = el.querySelector('#rx');
  const addRx = () => rx.insertAdjacentHTML('beforeend', '<div class="rx"><input placeholder="Medicine" data-f="drug" aria-label="Medicine"><input placeholder="Dosage" data-f="dosage" aria-label="Dosage"><input placeholder="Duration" data-f="duration" aria-label="Duration"><button type="button" class="btn sm ghost" onclick="this.parentElement.remove()" aria-label="Remove">×</button></div>');
  if (rx) addRx();
  actions(el, { addRx });
  el.querySelector('#consult')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const prescriptions = [...rx.children].map((r) => Object.fromEntries([...r.querySelectorAll('[data-f]')].map((i) => [i.dataset.f, i.value.trim()])));
    try { await api.put(`/appointments/${id}/complete`, { ...formData(e.target), prescriptions }); toast('Visit completed and invoice created'); appointment({ id }, _, el); } catch (err) { toast(err.message, 'err'); }
  });
}

async function bills(_, q, el) {
  const u = requireUser('patient', 'admin');
  if (q.payment === 'success') toast('Payment received — thank you'); else if (q.payment === 'failed') toast('Payment was not completed', 'err');
  const [list, pay] = await Promise.all([api('/invoices'), api('/paystack/config')]);
  const due = list.filter((i) => i.status === 'unpaid').reduce((s, i) => s + i.amount, 0);
  el.innerHTML = String(html`<div class="row between mb"><h1 style="margin:0">Bills</h1>${u.role === 'admin' ? html`<button class="btn primary" data-act="new">+ New invoice</button>` : ''}</div>
  <div class="grid mb" style="--min:200px"><div class="card stat"><span>Outstanding</span><b>${money(due)}</b></div><div class="card stat"><span>Paid</span><b>${money(list.filter((i) => i.status === 'paid').reduce((s, i) => s + i.amount, 0))}</b></div></div>
  ${u.role === 'patient' && !pay.enabled && due ? html`<p class="card small">Online payment is not switched on yet. Please pay at the cashier.</p>` : ''}
  ${list.length ? html`<div class="card flush table-wrap"><table><thead><tr><th>#</th>${u.role === 'admin' ? html`<th>Patient</th>` : ''}<th>Description</th><th>Date</th><th>Amount</th><th>Status</th><th></th></tr></thead><tbody>
    ${list.map((i) => html`<tr><td>${i.id}</td>${u.role === 'admin' ? html`<td>${i.patient_name}</td>` : ''}<td>${i.description}</td><td>${date(i.created_at)}</td><td>${money(i.amount)}</td>
      <td>${i.status === 'paid' ? html`<span class="badge ok">Paid · ${i.method}</span>` : html`<span class="badge warn">Unpaid</span>`}</td>
      <td class="right">${i.status === 'unpaid' ? (u.role === 'patient' ? (pay.enabled ? html`<button class="btn sm primary" data-act="pay" data-id="${i.id}">Pay now</button>` : '') : html`<button class="btn sm" data-act="mark" data-id="${i.id}">Record payment</button>`) : ''}</td></tr>`)}</tbody></table></div>`
    : html`<div class="empty">No bills yet.</div>`}`);
  actions(el, {
    pay: async (b) => { b.disabled = true; const r = await api.post(`/invoices/${b.dataset.id}/pay`); toast('Redirecting to Paystack…'); location.href = r.authorization_url; },
    mark: (b) => modal(`<form id="mf" class="stack"><h2>Record payment</h2><label>Method<select name="method"><option>cash</option><option>mobile money</option><option>card</option><option>insurance</option></select></label><button class="btn primary">Mark as paid</button></form>`,
      { onMount: (m, close) => m.querySelector('#mf').onsubmit = async (e) => { e.preventDefault(); await api.put(`/invoices/${b.dataset.id}/mark-paid`, formData(e.target)); close(); toast('Payment recorded'); bills(_, {}, el); } }),
    new: async () => {
      const pts = await api('/admin/patients');
      modal(String(html`<form id="inv" class="stack"><h2>New invoice</h2><label>Patient<select name="patient_id">${pts.map((p) => html`<option value="${p.id}">${p.name} (${p.email})</option>`)}</select></label>
        <label>Description<input name="description" required placeholder="e.g. X-ray, pharmacy"></label><label>Amount (GHS)<input name="amount" type="number" min="1" step="0.01" required></label><button class="btn primary">Create invoice</button></form>`),
      { onMount: (m, close) => m.querySelector('#inv').onsubmit = async (e) => { e.preventDefault(); try { await api.post('/invoices', formData(e.target)); close(); toast('Invoice created'); bills(_, {}, el); } catch (err) { toast(err.message, 'err'); } } });
    },
  });
}

async function admin(_, __, el) {
  requireUser('admin');
  const [s, docs, deps] = await Promise.all([api('/admin/stats'), api('/admin/doctors'), api('/departments')]);
  const max = Math.max(1, ...s.byDept.map((d) => d.n));
  el.innerHTML = String(html`<h1>Admin dashboard</h1>
  <div class="grid mb" style="--min:170px">${[['Patients', s.patients], ['Active doctors', s.doctors], ['Appointments today', s.today], ['Revenue collected', money(s.revenue)], ['Outstanding bills', money(s.outstanding)]].map(([k, v]) => html`<div class="card stat"><span>${k}</span><b>${v}</b></div>`)}</div>
  <div class="cols-2"><section><div class="row between"><h2>Doctors</h2><div class="row"><button class="btn sm" data-act="dept">+ Department</button><button class="btn sm primary" data-act="addDoc">+ Add doctor</button></div></div>
    <div class="card flush table-wrap"><table><thead><tr><th>Doctor</th><th>Department</th><th>Fee</th><th>Days</th><th></th></tr></thead><tbody>
    ${docs.map((d) => html`<tr style="${d.active ? '' : 'opacity:.5'}"><td><div class="row">${UI.avatar(d, 34)}<div>${d.name}<div class="muted small">${d.email}</div></div></div></td><td>${d.department || '—'}<div class="muted small">${d.specialty}</div></td><td>${money(d.fee)}</td><td class="small">${d.days}</td>
      <td class="right"><button class="btn sm" data-act="toggle" data-id="${d.id}" data-v="${d.active ? 0 : 1}">${d.active ? 'Deactivate' : 'Activate'}</button></td></tr>`)}</tbody></table></div></section>
  <aside class="card" style="align-self:start"><h3>Appointments by department</h3><div class="bars">${s.byDept.map((d) => html`<div><span>${d.name}</span><span class="bar"><i style="width:${(d.n / max) * 100}%"></i></span><b>${d.n}</b></div>`)}</div></aside></div>`);
  const reload = () => admin(_, __, el);
  actions(el, {
    toggle: async (b) => { await api.put('/admin/doctors/' + b.dataset.id, { active: b.dataset.v === '1' }); reload(); },
    dept: () => modal(`<form id="df" class="stack"><h2>New department</h2><label>Name<input name="name" required></label><label>Description<textarea name="description"></textarea></label><button class="btn primary">Save</button></form>`,
      { onMount: (m, close) => m.querySelector('#df').onsubmit = async (e) => { e.preventDefault(); try { await api.post('/admin/departments', formData(e.target)); close(); toast('Department added'); reload(); } catch (err) { toast(err.message, 'err'); } } }),
    addDoc: () => modal(String(html`<form id="nd" class="stack"><h2>Add doctor</h2><label>Full name<input name="name" required></label><label>Login email<input name="email" type="email" required></label><label>Temporary password<input name="password" required minlength="6"></label>
      <div class="row"><label class="grow">Department<select name="department_id">${deps.map((d) => html`<option value="${d.id}">${d.name}</option>`)}</select></label><label class="grow">Specialty<input name="specialty" required></label></div>
      <div class="row"><label class="grow">Fee (GHS)<input name="fee" type="number" min="0" value="150"></label><label class="grow">Experience (yrs)<input name="experience" type="number" min="0" value="1"></label></div>
      <label>Working days<input name="days" value="Mon,Tue,Wed,Thu,Fri"></label><button class="btn primary">Create doctor account</button></form>`),
    { onMount: (m, close) => m.querySelector('#nd').onsubmit = async (e) => { e.preventDefault(); try { await api.post('/admin/doctors', formData(e.target)); close(); toast('Doctor added'); reload(); } catch (err) { toast(err.message, 'err'); } } }),
  });
}

async function patients(_, q) {
  requireUser('admin', 'doctor');
  const list = await api('/admin/patients?' + new URLSearchParams(q));
  return html`<div class="row between mb"><h1 style="margin:0">Patients</h1><form onsubmit="event.preventDefault();location.hash='#/patients?q='+encodeURIComponent(this.q.value)"><input name="q" placeholder="Search name or email" value="${q.q || ''}" aria-label="Search patients"></form></div>
  <div class="card flush table-wrap"><table><thead><tr><th>Name</th><th>Phone</th><th>Gender</th><th>Blood</th><th>Visits</th><th>Registered</th></tr></thead><tbody>
  ${list.map((p) => html`<tr><td>${p.name}<div class="muted small">${p.email}</div></td><td>${p.phone || '—'}</td><td>${p.gender || '—'}</td><td>${p.blood_group || '—'}</td><td>${p.visits}</td><td>${date(p.created_at)}</td></tr>`)}</tbody></table></div>`;
}

async function profile(_, __, el) {
  const u = requireUser(); const p = await api('/me/profile');
  if (u.role !== 'patient') return html`<section class="auth-card card row">${UI.avatar(p, 56)}<div><h2 style="margin:0">${p.name}</h2><span class="muted">${p.email}</span> <span class="badge info">${p.role}</span></div></section>`;
  el.innerHTML = String(html`<form class="card stack" id="pf" style="max-width:640px;margin:auto"><h1>My medical profile</h1>
    <label>Full name<input name="name" value="${p.name}"></label>
    <div class="row"><label class="grow">Phone<input name="phone" value="${p.phone || ''}"></label><label class="grow">Date of birth<input name="dob" type="date" value="${p.dob || ''}"></label></div>
    <div class="row"><label class="grow">Gender<select name="gender">${['', 'Female', 'Male', 'Other'].map((g) => html`<option ${p.gender === g ? 'selected' : ''}>${g}</option>`)}</select></label>
      <label class="grow">Blood group<select name="blood_group">${['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((g) => html`<option ${p.blood_group === g ? 'selected' : ''}>${g}</option>`)}</select></label></div>
    <label>Allergies<input name="allergies" value="${p.allergies || ''}" placeholder="e.g. Penicillin"></label><label>Address<input name="address" value="${p.address || ''}"></label>
    <label>Emergency contact<input name="emergency_contact" value="${p.emergency_contact || ''}"></label><button class="btn primary">Save profile</button></form>`);
  el.querySelector('#pf').onsubmit = async (e) => { e.preventDefault(); try { await api.put('/me/profile', formData(e.target)); toast('Profile saved'); } catch (err) { toast(err.message, 'err'); } };
}

const landing = () => ({ admin: '#/admin', doctor: '#/appointments' }[UI.user.role] || '#/appointments');
UI.router({
  '/': home, '/doctors': doctors, '/book/:id': book, '/appointments': appointments, '/appointment/:id': appointment, '/bills': bills, '/admin': admin, '/patients': patients, '/profile': profile,
  '/login': () => authView({ title: 'Sign in to CarePoint', demo: [{ label: 'Patient', email: 'patient@carepoint.test' }, { label: 'Doctor', email: 'doctor@carepoint.test' }, { label: 'Admin', email: 'admin@carepoint.test' }], onDone: () => (location.hash = landing()) }),
  '/register': () => authView({ mode: 'register', onDone: () => (location.hash = '#/profile') }),
}, { before: shell });
