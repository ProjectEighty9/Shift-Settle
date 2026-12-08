/* Shift & Settle office panel. All data is protected in the database (office list + row security);
   this file only draws it. Customer text is always set with textContent, never as HTML. */
(function () {
'use strict';
if (window.top !== window.self) { document.documentElement.textContent = ''; return; }

var SUPABASE_URL = 'https://dgmmpdjtuqchhjhctkxq.supabase.co';
var SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRnbW1wZGp0dXFjaGhqaGN0a3hxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY3NTI5MDksImV4cCI6MjExMjMyODkwOX0.3pJ-EgPCBv691pUkjBHPigSlbOyCNu_Eqr7Di7iijeI';
var db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

var STATUSES = ['new', 'quoted', 'confirmed', 'completed', 'cancelled'];
var TYPES = ['Flat move', 'House move', 'Office move', 'Shop move', 'Artwork or antiques', 'Single item'];
var state = { tab: 'bookings', filter: 'new', search: '', bookings: [], crew: [], vans: [], month: null, user: null };

/* ---------- small helpers ---------- */
function $(id) { return document.getElementById(id); }
function h(tag, props) {
  var n = document.createElement(tag);
  Object.keys(props || {}).forEach(function (k) {
    var v = props[k];
    if (v === null || v === undefined || v === false) return;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled') n[k] = v;
    else n.setAttribute(k, v);
  });
  for (var i = 2; i < arguments.length; i++) add(n, arguments[i]);
  // a select's value only sticks once its options exist
  if (tag === 'select' && props && props.value !== undefined) n.value = props.value;
  return n;
}
function add(parent, child) {
  if (child === null || child === undefined || child === false) return;
  if (Array.isArray(child)) { child.forEach(function (c) { add(parent, c); }); return; }
  parent.appendChild(typeof child === 'object' ? child : document.createTextNode(String(child)));
}
function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }
function pad(n) { return String(n).padStart(2, '0'); }
function isoDay(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function parseDay(s) { var p = String(s).split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
function niceDay(s) { return s ? parseDay(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : 'No date'; }
function niceWhen(s) { return new Date(s).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
function money(v) { return v === null || v === undefined || v === '' ? '' : '£' + Number(v).toLocaleString('en-GB', { maximumFractionDigits: 2 }); }
function num(v) { return v === '' || v === null ? null : Number(v); }
function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
function received(b) {
  var dep = b.deposit_paid ? Number(b.deposit_amount || 0) : 0;
  return b.balance_paid ? Math.max(Number(b.quote_amount || 0), dep) : dep;
}
function waNumber(phone) {
  var raw = String(phone || '').trim(), d = raw.replace(/\D/g, '');
  if (raw.charAt(0) !== '+') {
    if (d.slice(0, 2) === '00') d = d.slice(2);
    else if (d.charAt(0) === '0') d = '44' + d.slice(1);
  }
  return d.length >= 10 ? d : '';
}
function fail(error) {
  var b = $('banner');
  b.textContent = 'Something went wrong: ' + (error && error.message ? error.message : error);
  b.hidden = false;
}
function ok() { $('banner').hidden = true; }

/* ---------- sign in ---------- */
var loginForm = $('login-form'), loginMsg = $('login-msg');
function say(text, kind) { loginMsg.textContent = text; loginMsg.className = 'msg' + (kind ? ' ' + kind : ''); }

loginForm.addEventListener('submit', function (e) {
  e.preventDefault();
  var email = loginForm.elements.email.value.trim().toLowerCase();
  var btn = loginForm.querySelector('button[type=submit]');
  btn.disabled = true; say('Sending…');
  db.auth.signInWithOtp({ email: email, options: { emailRedirectTo: location.origin + location.pathname } }).then(function (res) {
    btn.disabled = false;
    if (res.error) {
      // Supabase allows one sign-in email a minute; the earlier one still works, so offer its code.
      if (/only request this after/i.test(res.error.message)) {
        $('code-row').hidden = false;
        say('A sign-in email was sent less than a minute ago. Use that one, or wait a minute and try again.', 'bad');
      } else say(res.error.message, 'bad');
      return;
    }
    $('code-row').hidden = false;
    say('Check your email (and spam) and open the link on this device.', 'good');
  });
});
$('code-btn').addEventListener('click', function () {
  var email = loginForm.elements.email.value.trim().toLowerCase();
  var code = loginForm.elements.code.value.trim();
  if (!email || !code) { say('Enter your email and the code.', 'bad'); return; }
  db.auth.verifyOtp({ email: email, token: code, type: 'email' }).then(function (res) {
    if (res.error) say(res.error.message, 'bad');
  });
});
$('out-btn').addEventListener('click', function () { db.auth.signOut(); });

function showLogin(message) {
  closeDrawer(true);
  state.bookings = []; state.crew = []; state.vans = [];
  clear($('view'));
  $('app').hidden = true; $('login').hidden = false;
  if (message) say(message, 'bad');
}
var refused = '';
function onSession(session) {
  var email = session && session.user ? session.user.email : null;
  if (!email) { state.user = null; showLogin(refused); refused = ''; return; }
  if (state.user === email) return;
  state.user = email;
  db.rpc('is_office').then(function (res) {
    if (res.error || res.data !== true) {
      state.user = null;
      refused = 'That email is not set up for office access.';
      db.auth.signOut();
      return;
    }
    $('login').hidden = true; $('app').hidden = false;
    load();
  });
}
// deferred so database calls never run inside the auth callback itself
db.auth.onAuthStateChange(function (_event, session) { setTimeout(function () { onSession(session); }, 0); });

/* ---------- data ---------- */
function load() {
  return Promise.all([
    db.from('bookings').select('*').order('created_at', { ascending: false }).limit(1000),
    db.from('crew').select('*').order('name'),
    db.from('vans').select('*').order('name')
  ]).then(function (res) {
    var bad = res.filter(function (r) { return r.error; })[0];
    if (bad) { fail(bad.error); return; }
    ok();
    state.bookings = res[0].data; state.crew = res[1].data; state.vans = res[2].data;
    render();
  }).catch(fail);
}
setInterval(function () {
  var typing = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  if (state.user && $('drawer').hidden && !typing && !document.hidden) load();
}, 60000);

/* ---------- views ---------- */
$('tabs').addEventListener('click', function (e) {
  var t = e.target.getAttribute('data-tab');
  if (!t) return;
  state.tab = t;
  Array.prototype.forEach.call($('tabs').children, function (b) { b.classList.toggle('on', b === e.target); });
  render();
});
function render() {
  var view = $('view'); clear(view);
  var fresh = state.bookings.filter(function (b) { return b.status === 'new'; }).length;
  document.title = (fresh ? '(' + fresh + ') ' : '') + 'Office · Shift & Settle';
  ({ bookings: viewBookings, calendar: viewCalendar, team: viewTeam, stats: viewStats })[state.tab](view);
}

function viewBookings(view) {
  var list = h('div', { class: 'list' });
  var chips = STATUSES.concat('all').map(function (s) {
    var count = s === 'all' ? state.bookings.length : state.bookings.filter(function (b) { return b.status === s; }).length;
    return h('button', { class: 'chip' + (state.filter === s ? ' on' : ''), type: 'button',
      onclick: function () { state.filter = s; render(); } }, cap(s) + ' ' + count);
  });
  var search = h('input', { class: 'search', type: 'search', placeholder: 'Search name, phone, postcode, job', value: state.search,
    'aria-label': 'Search bookings', oninput: function () { state.search = search.value; fill(); } });
  add(view, [h('div', { class: 'filters' }, chips, search), list]);

  function fill() {
    clear(list);
    var q = state.search.trim().toLowerCase();
    var rows = state.bookings.filter(function (b) {
      if (q) {
        return [b.job_number, b.customer_name, b.customer_phone, b.customer_email, b.from_address, b.to_address, b.items]
          .join(' ').toLowerCase().indexOf(q) !== -1;
      }
      return state.filter === 'all' || b.status === state.filter;
    });
    if (state.filter === 'confirmed' && !q) rows.sort(function (a, b) { return String(a.move_date || '9999').localeCompare(String(b.move_date || '9999')); });
    if (!rows.length) { add(list, h('div', { class: 'empty', text: q ? 'Nothing matches that search.' : 'No ' + (state.filter === 'all' ? '' : state.filter + ' ') + 'bookings.' })); return; }
    add(list, h('div', { class: 'row head' }, ['Job', 'Customer', 'Move date', 'Route', 'Status', 'Price'].map(function (t) { return h('span', { text: t }); })));
    rows.forEach(function (b) {
      add(list, h('button', { class: 'row', type: 'button', onclick: function () { openBooking(b); } },
        h('span', null, h('strong', { text: b.job_number }), h('small', { text: niceWhen(b.created_at) })),
        h('span', null, b.customer_name, h('small', { text: b.customer_phone })),
        h('span', null, niceDay(b.move_date), h('small', { text: b.job_type })),
        h('span', { text: (b.from_address || '?') + ' → ' + (b.to_address || '?') }),
        h('span', null, h('span', { class: 'tag s-' + b.status, text: b.status })),
        h('span', null, money(b.quote_amount) || '—', b.customer_budget ? h('small', { text: 'asked ' + money(b.customer_budget) }) : null)));
    });
  }
  fill();
}

// same van or same person booked twice on one day
function clashes(jobs) {
  var seen = {}, out = [];
  jobs.forEach(function (b) {
    (b.van_id ? [b.van_id] : []).concat(b.crew_ids || []).forEach(function (id) {
      if (seen[id] && out.indexOf(id) === -1) out.push(id);
      seen[id] = true;
    });
  });
  return out;
}
function nameOf(id) {
  var x = state.crew.concat(state.vans).filter(function (r) { return r.id === id; })[0];
  return x ? x.name : '?';
}
function viewCalendar(view) {
  var today = new Date();
  var m = state.month || (state.month = new Date(today.getFullYear(), today.getMonth(), 1));
  function move(step) { state.month = new Date(m.getFullYear(), m.getMonth() + step, 1); render(); }
  var grid = h('div', { class: 'cal' });
  ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].forEach(function (d) { add(grid, h('div', { class: 'dow', text: d })); });
  var lead = (m.getDay() + 6) % 7;
  var days = Math.ceil((lead + new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate()) / 7) * 7;
  for (var i = 0; i < days; i++) {
    var d = new Date(m.getFullYear(), m.getMonth(), 1 - lead + i), iso = isoDay(d);
    var jobs = state.bookings.filter(function (b) { return b.move_date === iso && b.status !== 'cancelled'; })
      .sort(function (a, b) { return String(a.start_time || '99').localeCompare(String(b.start_time || '99')); });
    var bad = clashes(jobs);
    add(grid, h('div', { class: 'day' + (d.getMonth() !== m.getMonth() ? ' other' : '') + (iso === isoDay(today) ? ' today' : '') },
      h('div', { class: 'num', text: d.getDate() }),
      bad.length ? h('div', { class: 'clash', title: bad.map(nameOf).join(', '), text: 'Double-booked' }) : null,
      jobs.map(jobButton)));
  }
  add(view, [h('div', { class: 'cal-head' },
    h('h2', { text: m.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) }),
    h('button', { class: 'btn small', type: 'button', onclick: function () { move(-1); } }, '← Previous'),
    h('button', { class: 'btn small', type: 'button', onclick: function () { state.month = null; render(); } }, 'Today'),
    h('button', { class: 'btn small', type: 'button', onclick: function () { move(1); } }, 'Next →')), grid]);
}
function jobButton(b) {
  return h('button', { class: 'job s-' + b.status, type: 'button', title: b.job_number + ' ' + b.customer_name + ' (' + b.status + ')',
    onclick: function () { openBooking(b); } }, (b.start_time ? b.start_time.slice(0, 5) + ' ' : '') + b.customer_name);
}

function viewTeam(view) {
  function block(title, table, rows, secondKey, secondLabel) {
    var form = h('form', { class: 'two', onsubmit: function (e) {
      e.preventDefault();
      var rec = { name: form.elements.name.value.trim() };
      rec[secondKey] = form.elements.second.value.trim();
      if (!rec.name) return;
      db.from(table).insert(rec).then(function (res) { if (res.error) fail(res.error); else load(); });
    } },
      h('label', null, 'Name', h('input', { name: 'name', required: 'required', maxlength: 120 })),
      h('label', null, secondLabel, h('input', { name: 'second', maxlength: 20 })),
      h('div', null, h('button', { class: 'btn primary', type: 'submit' }, 'Add')));
    return h('section', { class: 'panel' }, h('h2', { text: title }), form,
      rows.map(function (r) {
        return h('div', { class: 'item' + (r.active ? '' : ' off') },
          h('span', { text: r.name + (r[secondKey] ? ' · ' + r[secondKey] : '') }),
          h('button', { class: 'btn small', type: 'button', onclick: function () {
            db.from(table).update({ active: !r.active }).eq('id', r.id).then(function (res) { if (res.error) fail(res.error); else load(); });
          } }, r.active ? 'Set inactive' : 'Set active'));
      }));
  }
  add(view, h('div', { class: 'cols' },
    block('Crew', 'crew', state.crew, 'phone', 'Phone'),
    block('Vans', 'vans', state.vans, 'registration', 'Registration')));
}

function viewStats(view) {
  var all = state.bookings, now = new Date();
  var monthOf = function (d) { d = new Date(d); return d.getFullYear() + '-' + pad(d.getMonth() + 1); };
  var won = all.filter(function (b) { return b.status === 'confirmed' || b.status === 'completed'; });
  var decided = won.length + all.filter(function (b) { return b.status === 'cancelled'; }).length;
  var sum = function (rows, f) { return rows.reduce(function (t, b) { return t + Number(f(b) || 0); }, 0); };
  var booked = sum(won, function (b) { return b.quote_amount; });
  var owed = sum(won, function (b) { return Math.max(0, Number(b.quote_amount || 0) - received(b)); });
  var tile = function (value, label) { return h('div', { class: 'tile' }, h('b', { text: value }), h('span', { text: label })); };

  function bars(title, pairs) {
    var max = Math.max.apply(null, pairs.map(function (p) { return p[1]; }).concat(1));
    return h('section', { class: 'panel' }, h('h3', { text: title }), pairs.map(function (p) {
      var i = h('i'); i.style.width = (p[1] / max * 100) + '%';
      return h('div', { class: 'bar' }, h('span', { text: p[0] }), h('span', null, i), h('span', { text: p[1] }));
    }));
  }
  var months = [];
  for (var k = 5; k >= 0; k--) {
    var d = new Date(now.getFullYear(), now.getMonth() - k, 1);
    months.push([d.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }),
      all.filter(function (b) { return monthOf(b.created_at) === monthOf(d); }).length]);
  }
  var countBy = function (field) {
    var c = {};
    all.forEach(function (b) { var v = b[field] || 'Not set'; c[v] = (c[v] || 0) + 1; });
    return Object.keys(c).map(function (key) { return [cap(key), c[key]]; }).sort(function (a, b) { return b[1] - a[1]; });
  };
  add(view, [h('div', { class: 'tiles' },
    tile(all.filter(function (b) { return monthOf(b.created_at) === monthOf(now); }).length, 'Enquiries this month'),
    tile(won.length, 'Jobs won (confirmed + completed)'),
    tile(decided ? Math.round(won.length / decided * 100) + '%' : '—', 'Won, of won + cancelled'),
    tile(money(booked), 'Value of jobs won'),
    tile(money(sum(all, received)), 'Money received'),
    tile(money(owed), 'Still to collect'),
    tile(won.length ? money(Math.round(booked / won.length)) : '—', 'Average job')),
    h('div', { class: 'cols' }, bars('Enquiries by month', months), bars('Type of move', countBy('job_type')), bars('Where they came from', countBy('source')))]);
}

/* ---------- booking drawer ---------- */
var dirty = false, closeArmed = false;
function closeDrawer(force) {
  if (!force && dirty && !closeArmed) {
    closeArmed = true;
    var c = $('close-btn'); if (c) c.textContent = 'Discard changes?';
    return;
  }
  dirty = false; closeArmed = false;
  $('drawer').hidden = true; $('shade').hidden = true; clear($('drawer'));
}
$('shade').addEventListener('click', function () { closeDrawer(); });
document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('drawer').hidden) closeDrawer(); });
$('new-btn').addEventListener('click', function () { openBooking(null); });

function openBooking(b) {
  var isNew = !b;
  var rec = b || { source: 'phone', status: 'new', crew_ids: [], customer_name: '', customer_phone: '', from_address: '', to_address: '', items: '', notes: '', job_type: TYPES[0] };
  var drawer = $('drawer'); clear(drawer); dirty = false; closeArmed = false;
  var f = {};
  function input(key, label, props) {
    var el = h('input', Object.assign({ value: rec[key] === null || rec[key] === undefined ? '' : rec[key] }, props || {}));
    f[key] = el; return h('label', null, label, el);
  }
  function area(key, label, rows) { var el = h('textarea', { rows: rows, value: rec[key] || '' }); f[key] = el; return h('label', null, label, el); }
  function select(key, label, options, current) {
    var el = h('select', null, options.map(function (o) { return h('option', { value: o[0], text: o[1] }); }));
    el.value = current || options[0][0]; f[key] = el; return h('label', null, label, el);
  }
  function tick(key, label) { var el = h('input', { type: 'checkbox', checked: !!rec[key] }); f[key] = el; return h('label', { class: 'check' }, el, label); }

  var types = TYPES.indexOf(rec.job_type) === -1 && rec.job_type ? [rec.job_type].concat(TYPES) : TYPES;
  var crewBoxes = state.crew.filter(function (c) { return c.active || rec.crew_ids.indexOf(c.id) !== -1; }).map(function (c) {
    var el = h('input', { type: 'checkbox', checked: rec.crew_ids.indexOf(c.id) !== -1, value: c.id });
    return { input: el, node: h('label', { class: 'check' }, el, c.name) };
  });
  var vanOptions = [['', 'No van yet']].concat(state.vans.filter(function (v) { return v.active || v.id === rec.van_id; })
    .map(function (v) { return [v.id, v.name + (v.registration ? ' · ' + v.registration : '')]; }));
  var warn = h('p', { class: 'warn', role: 'alert', hidden: 'hidden' });
  var saveMsg = h('p', { class: 'msg', role: 'status' });
  var saveBtn = h('button', { class: 'btn primary', type: 'submit' }, isNew ? 'Create booking' : 'Save changes');

  var form = h('form', { novalidate: 'novalidate' },
    h('div', { class: 'two' },
      select('status', 'Status', STATUSES.map(function (s) { return [s, cap(s)]; }), rec.status),
      select('source', 'Came from', [['website', 'Website'], ['phone', 'Phone'], ['whatsapp', 'WhatsApp'], ['office', 'Office']], rec.source)),
    h('h3', { class: 'd-sec', text: 'Customer' }),
    h('div', { class: 'two' },
      input('customer_name', 'Name', { maxlength: 120 }),
      input('customer_phone', 'Phone', { type: 'tel', maxlength: 40 })),
    input('customer_email', 'Email', { type: 'email', maxlength: 200 }),
    h('h3', { class: 'd-sec', text: 'The move' }),
    h('div', { class: 'two' },
      input('from_address', 'From', { maxlength: 300 }),
      input('to_address', 'To', { maxlength: 300 }),
      input('move_date', 'Date', { type: 'date' }),
      input('start_time', 'Start time', { type: 'time', value: rec.start_time ? rec.start_time.slice(0, 5) : '' })),
    select('job_type', 'Type of move', types.map(function (t) { return [t, t]; }), rec.job_type),
    area('items', 'What is moving', 3),
    h('h3', { class: 'd-sec', text: 'Quote and payments' }),
    rec.customer_budget ? h('p', { class: 'msg', text: 'Customer’s budget or price: ' + money(rec.customer_budget) }) : null,
    h('div', { class: 'two' },
      input('quote_amount', 'Our price (£)', { type: 'number', min: 0, step: '0.01' }),
      input('deposit_amount', 'Deposit (£)', { type: 'number', min: 0, step: '0.01' })),
    tick('deposit_paid', 'Deposit paid'), tick('balance_paid', 'Paid in full'),
    h('h3', { class: 'd-sec', text: 'Crew and van' }),
    crewBoxes.length ? h('div', null, crewBoxes.map(function (c) { return c.node; })) : h('p', { class: 'msg', text: 'Add your crew in the “Crew & vans” tab.' }),
    select('van_id', 'Van', vanOptions, rec.van_id || ''),
    warn,
    area('notes', 'Office notes (customers never see these)', 3),
    h('div', { class: 'actions' }, saveBtn), saveMsg);

  function chosenCrew() { return crewBoxes.filter(function (c) { return c.input.checked; }).map(function (c) { return c.input.value; }); }
  function checkClash() {
    var mine = chosenCrew().concat(f.van_id.value ? [f.van_id.value] : []);
    var hit = [];
    state.bookings.forEach(function (o) {
      if (o.id === rec.id || !o.move_date || o.move_date !== f.move_date.value || o.status === 'cancelled' || o.status === 'completed') return;
      mine.forEach(function (id) {
        if (id === o.van_id || (o.crew_ids || []).indexOf(id) !== -1) hit.push(nameOf(id) + ' is also on ' + o.job_number);
      });
    });
    warn.textContent = hit.join('. ');
    warn.hidden = !hit.length;
  }
  function changed() { dirty = true; closeArmed = false; saveMsg.textContent = ''; checkClash(); }
  form.addEventListener('input', changed);
  form.addEventListener('change', changed);

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var name = f.customer_name.value.trim();
    var tell = function (t, k) { saveMsg.textContent = t; saveMsg.className = 'msg ' + (k || ''); };
    if (!name) { tell('Add the customer’s name first.', 'bad'); f.customer_name.focus(); return; }
    var data = {
      status: f.status.value, source: f.source.value, customer_name: name,
      customer_phone: f.customer_phone.value.trim(), customer_email: f.customer_email.value.trim() || null,
      from_address: f.from_address.value.trim(), to_address: f.to_address.value.trim(),
      move_date: f.move_date.value || null, start_time: f.start_time.value || null,
      job_type: f.job_type.value, items: f.items.value.trim(),
      quote_amount: num(f.quote_amount.value), deposit_amount: num(f.deposit_amount.value),
      deposit_paid: f.deposit_paid.checked, balance_paid: f.balance_paid.checked,
      crew_ids: chosenCrew(), van_id: f.van_id.value || null, notes: f.notes.value.trim()
    };
    saveBtn.disabled = true; tell('Saving…');
    var query = isNew ? db.from('bookings').insert(data) : db.from('bookings').update(data).eq('id', rec.id);
    query.select().single().then(function (res) {
      saveBtn.disabled = false;
      if (res.error) { tell(res.error.message, 'bad'); return; }
      dirty = false;
      load().then(function () { openBooking(res.data); });
    });
  });

  var close = h('button', { class: 'btn small', type: 'button', id: 'close-btn', onclick: function () { closeDrawer(); } }, 'Close');
  add(drawer, [h('div', { class: 'd-head' }, h('h2', { text: isNew ? 'New booking' : rec.job_number + ' · ' + rec.customer_name }),
    isNew ? null : h('span', { class: 'tag s-' + rec.status, text: rec.status }), close), form]);
  if (!isNew) messaging(drawer, rec);
  checkClash();
  drawer.hidden = false; $('shade').hidden = false; drawer.scrollTop = 0;
}

/* ---------- messages to the customer ---------- */
var TEMPLATES = {
  quote: ['Quote', 'Your price from Shift & Settle', function (v) {
    return 'Hi ' + v.first + ', thanks for your enquiry with Shift & Settle. Our price for your move from ' + v.from + ' to ' + v.to + ' on ' + v.date + ' is ' + v.price + '. Would you like us to book you in?'; }],
  confirm: ['Booking confirmation', 'Your booking with Shift & Settle', function (v) {
    return 'Hi ' + v.first + ', you are booked in with Shift & Settle (' + v.job + ').\nDate: ' + v.date + v.time + '\nFrom: ' + v.from + '\nTo: ' + v.to + '\nPrice: ' + v.price + v.deposit + '\nAny questions, just reply.'; }],
  reminder: ['Reminder', 'Your move is coming up', function (v) {
    return 'Hi ' + v.first + ', a reminder that we are moving you on ' + v.date + v.time + '. Please let us know about parking and access. Shift & Settle'; }],
  onway: ['On our way', 'We are on our way', function (v) {
    return 'Hi ' + v.first + ', our team is on the way to ' + v.from + '. Shift & Settle'; }],
  balance: ['Balance due', 'Balance for your move', function (v) {
    return 'Hi ' + v.first + ', the balance for job ' + v.job + ' is ' + v.balance + '. Thank you, Shift & Settle'; }],
  thanks: ['Thank you', 'Thank you from Shift & Settle', function (v) {
    return 'Hi ' + v.first + ', thank you for choosing Shift & Settle. If you were happy with your move, we would love to hear how it went.'; }],
  custom: ['Write your own', 'Shift & Settle', function (v) { return 'Hi ' + v.first + ', '; }]
};
function values(b) {
  var priced = b.quote_amount !== null && b.quote_amount !== undefined;
  return {
    first: String(b.customer_name || '').trim().split(/\s+/)[0] || 'there',
    job: b.job_number, from: b.from_address || 'your address', to: b.to_address || 'the new address',
    date: b.move_date ? niceDay(b.move_date) : 'your chosen date',
    time: b.start_time ? ' at ' + b.start_time.slice(0, 5) : '',
    price: priced ? money(b.quote_amount) : '£___',
    deposit: b.deposit_amount ? '\nDeposit: ' + money(b.deposit_amount) + (b.deposit_paid ? ' (received, thank you)' : '') : '',
    balance: priced ? money(Math.max(0, Number(b.quote_amount) - received(b))) : '£___'
  };
}

function messaging(drawer, b) {
  var status = h('p', { class: 'msg', role: 'status' });
  var tell = function (t, k) { status.textContent = t; status.className = 'msg ' + (k || ''); };
  var pick = h('select', null, Object.keys(TEMPLATES).map(function (k) { return h('option', { value: k, text: TEMPLATES[k][0] }); }));
  var subject = h('input', { maxlength: 200 });
  var body = h('textarea', { rows: 6, maxlength: 5000 });
  var log = h('ul', { class: 'log' });
  function fillTemplate() { var t = TEMPLATES[pick.value]; subject.value = t[1]; body.value = t[2](values(b)); }
  pick.value = b.status === 'confirmed' ? 'confirm' : b.status === 'completed' ? 'thanks' : 'quote';
  pick.addEventListener('change', fillTemplate); fillTemplate();

  function history() {
    db.rpc('refresh_email_status', { p_booking: b.id }).then(function () {
      return db.from('booking_events').select('*').eq('booking_id', b.id).order('created_at', { ascending: false });
    }).then(function (res) {
      clear(log);
      if (res.error) { add(log, h('li', { text: res.error.message })); return; }
      if (!res.data.length) { add(log, h('li', { text: 'Nothing yet.' })); return; }
      var label = { whatsapp: 'WhatsApp opened', email: 'Email', note: 'Note', status: 'Status', system: 'System' };
      var delivery = { queued: 'sending', sent: 'accepted for delivery', failed: 'FAILED to send' };
      res.data.forEach(function (ev) {
        add(log, h('li', null, h('small', { text: niceWhen(ev.created_at) + ' · ' + label[ev.kind] + (ev.delivery ? ' · ' + delivery[ev.delivery] : '') }), ev.body));
      });
    });
  }
  function record(kind, text) {
    db.from('booking_events').insert({ booking_id: b.id, kind: kind, body: text.slice(0, 6000) }).then(function (res) {
      if (res.error) tell(res.error.message, 'bad'); else history();
    });
  }

  var phone = waNumber(b.customer_phone);
  var waBtn = h('button', { class: 'btn wa', type: 'button', disabled: !phone, onclick: function () {
    if (!body.value.trim()) return;
    window.open('https://wa.me/' + phone + '?text=' + encodeURIComponent(body.value), '_blank', 'noopener');
    record('whatsapp', body.value);
    tell('WhatsApp opened. Press send there.', 'good');
  } }, 'Open in WhatsApp');
  var mailBtn = h('button', { class: 'btn', type: 'button', disabled: !b.customer_email, onclick: function () {
    if (!body.value.trim() || !subject.value.trim()) return;
    mailBtn.disabled = true; tell('Sending…');
    db.rpc('send_customer_email', { p_booking: b.id, p_subject: subject.value, p_body: body.value }).then(function (res) {
      mailBtn.disabled = false;
      if (res.error && res.error.message.indexOf('EMAIL_NOT_SET_UP') !== -1) {
        location.href = 'mailto:' + encodeURIComponent(b.customer_email).replace('%40', '@') + '?subject=' + encodeURIComponent(subject.value) + '&body=' + encodeURIComponent(body.value);
        record('note', 'Opened in your email app (sending from the panel is not set up yet): ' + subject.value + '\n\n' + body.value);
        tell('Sending from the panel is not set up yet, so I opened your email app.');
        return;
      }
      if (res.error) { tell(res.error.message, 'bad'); return; }
      tell('Email handed over. Its result shows in the history below.', 'good');
      history(); setTimeout(history, 4000);
    });
  } }, 'Send email');

  var note = h('input', { maxlength: 1000, placeholder: 'e.g. Called, no answer', 'aria-label': 'Add a note to the history' });
  add(drawer, [
    h('h3', { class: 'd-sec', text: 'Message the customer' }),
    h('p', { class: 'msg', text: 'Messages use the saved details, so save any changes first.' }),
    h('label', null, 'Message', pick),
    h('label', null, 'Email subject', subject),
    h('label', null, 'Text', body),
    h('div', { class: 'actions' }, waBtn, mailBtn,
      b.customer_phone ? h('a', { class: 'btn', href: 'tel:' + b.customer_phone.replace(/[^\d+]/g, '') }, 'Call') : null),
    status,
    h('h3', { class: 'd-sec', text: 'History' }),
    h('div', { class: 'actions' }, note, h('button', { class: 'btn small', type: 'button', onclick: function () {
      if (note.value.trim()) { record('note', note.value.trim()); note.value = ''; }
    } }, 'Add note')),
    log
  ]);
  history();
}
})();
