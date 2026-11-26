const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { SMTPServer } = require('smtp-server');
const { simpleParser } = require('mailparser');
const { createMailer } = require('../src/lib/mailer');

// SMTP falso local: acepta cualquier usuario, guarda lo recibido. Su certificado es autofirmado.
let server, port;
let received = [];
let logged = [];
const log = { info: (...a) => logged.push(a), warn: (...a) => logged.push(a), error: (...a) => logged.push(a) };
const SECRET = 'clave-app-xyz-12345';

before(async () => {
    server = new SMTPServer({
        authOptional: false,
        onAuth(auth, session, cb) {
            if (auth.password !== SECRET) return cb(new Error('Credenciales inválidas'));
            cb(null, { user: auth.username });
        },
        onData(stream, session, cb) {
            simpleParser(stream).then(m => { received.push(m); cb(); }, cb);
        }
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    port = server.server.address().port;
});
after(() => new Promise(r => server.close(r)));

const cfg = (extra = {}) => ({
    SMTP_HOST: '127.0.0.1', SMTP_PORT: port, SMTP_USER: 'aviso@ejemplo.test', SMTP_PASS: SECRET,
    MAIL_FROM: 'Nutri Aye <aviso@ejemplo.test>', MAIL_ALLOW_ONLY: '', ...extra
});
const make = (extra, opts = {}) => createMailer(cfg(extra), { logger: log, tlsOptions: { rejectUnauthorized: false }, timeoutMs: 1500, ...opts });
const reset = () => { received = []; logged = []; };

test('envía un correo por STARTTLS y devuelve ok', async () => {
    reset();
    const r = await make().send({ to: 'paciente@ejemplo.test', subject: 'Turno', text: 'Mañana a las 9.' });
    assert.equal(r.ok, true);
    assert.equal(received.length, 1);
    assert.equal(received[0].subject, 'Turno');
    assert.equal(received[0].to.text, 'paciente@ejemplo.test');
    assert.match(received[0].from.text, /aviso@ejemplo.test/);
});

test('sin configuración no envía, lo informa y no lanza', async () => {
    reset();
    const m = createMailer({ SMTP_HOST: '', SMTP_PORT: 587, SMTP_USER: '', SMTP_PASS: '', MAIL_FROM: '', MAIL_ALLOW_ONLY: '' }, { logger: log });
    assert.equal(m.configured, false);
    const r = await m.send({ to: 'a@ejemplo.test', subject: 's', text: 't' });
    assert.deepEqual([r.ok, r.reason], [false, 'no_configurado']);
    assert.equal(received.length, 0);
});

test('con MAIL_ALLOW_ONLY rechaza a cualquier otro destinatario', async () => {
    reset();
    const m = make({ MAIL_ALLOW_ONLY: 'ariel@ejemplo.test, Otra@Ejemplo.test' });
    const fuera = await m.send({ to: 'paciente@ejemplo.test', subject: 's', text: 't' });
    assert.deepEqual([fuera.ok, fuera.reason], [false, 'destinatario_no_permitido']);
    const mezcla = await m.send({ to: ['ariel@ejemplo.test', 'paciente@ejemplo.test'], subject: 's', text: 't' });
    assert.equal(mezcla.ok, false);
    assert.equal(received.length, 0);
    const dentro = await m.send({ to: 'otra@ejemplo.test', subject: 's', text: 't' });
    assert.equal(dentro.ok, true);
    assert.equal(received.length, 1);
});

test('servidor caído: devuelve el error sin lanzar', async () => {
    reset();
    const r = await make({ SMTP_PORT: 1 }).send({ to: 'a@ejemplo.test', subject: 's', text: 't' });
    assert.deepEqual([r.ok, r.reason], [false, 'fallo_envio']);
    assert.ok(r.error);
});

test('servidor que no responde: corta por tiempo de espera', async () => {
    reset();
    const mudo = require('node:net').createServer(() => { /* acepta y calla */ });
    await new Promise(r => mudo.listen(0, '127.0.0.1', r));
    const t0 = Date.now();
    const r = await make({ SMTP_PORT: mudo.address().port }, { timeoutMs: 400 }).send({ to: 'a@ejemplo.test', subject: 's', text: 't' });
    mudo.close();
    assert.equal(r.ok, false);
    assert.ok(Date.now() - t0 < 4000);
});

test('exige TLS: no hace AUTH ni DATA contra un servidor sin STARTTLS', async () => {
    reset();
    let auth = 0, data = 0;
    const plano = new SMTPServer({
        disabledCommands: ['STARTTLS'], allowInsecureAuth: true,
        onAuth(a, ss, cb) { auth++; cb(null, { user: a.username }); },
        onData(s, ss, cb) { data++; s.resume(); s.on('end', cb); }
    });
    await new Promise(r => plano.listen(0, '127.0.0.1', r));
    const r = await make({ SMTP_PORT: plano.server.address().port }).send({ to: 'a@ejemplo.test', subject: 's', text: 't' });
    await new Promise(r2 => plano.close(r2));
    assert.equal(r.ok, false);
    assert.equal(r.error, 'ETLS');
    assert.deepEqual([auth, data], [0, 0]);
});

test('MAIL_ALLOW_ONLY cargada pero sin direcciones válidas rechaza todo envío', async () => {
    for (const valor of [',', ' , , ', 'no-es-direccion', ';']) {
        reset();
        const r = await make({ MAIL_ALLOW_ONLY: valor }).send({ to: 'fuera@ejemplo.test', subject: 's', text: 't' });
        assert.deepEqual([r.ok, r.reason], [false, 'destinatario_no_permitido'], `valor "${valor}"`);
        assert.equal(received.length, 0);
    }
});

test('MAIL_ALLOW_ONLY vacía no restringe; con separadores extra sí filtra', async () => {
    reset();
    assert.equal((await make({ MAIL_ALLOW_ONLY: '' }).send({ to: 'x@ejemplo.test', subject: 's', text: 't' })).ok, true);
    const m = make({ MAIL_ALLOW_ONLY: ' ariel@ejemplo.test ,, ' });
    assert.equal((await m.send({ to: 'fuera@ejemplo.test', subject: 's', text: 't' })).ok, false);
    assert.equal((await m.send({ to: 'ariel@ejemplo.test', subject: 's', text: 't' })).ok, true);
});

test('ni la clave ni el cuerpo van al log, ni en éxito ni en fallo', async () => {
    reset();
    const cuerpo = 'CUERPO-SECRETO-777';
    await make().send({ to: 'a@ejemplo.test', subject: 'asunto-secreto', text: cuerpo });
    await make({ SMTP_PASS: 'clave-equivocada-999' }).send({ to: 'a@ejemplo.test', subject: 'asunto-secreto', text: cuerpo });
    await make({ SMTP_PORT: 1 }).send({ to: 'a@ejemplo.test', subject: 'asunto-secreto', text: cuerpo });
    const todo = JSON.stringify(logged);
    for (const s of [SECRET, 'clave-equivocada-999', cuerpo, 'asunto-secreto', 'a@ejemplo.test', 'aviso@ejemplo.test']) assert.ok(!todo.includes(s), `el log contiene ${s}`);
    assert.ok(logged.length > 0);
});
