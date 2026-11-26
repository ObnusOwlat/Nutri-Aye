const assert = require('node:assert/strict');
const request = require('supertest');
const { api, app, admin, sessionFor, seedNutrients, createIngredient, createPatient, createRecipe } = require('./helpers');
const googleOidc = require('../src/lib/google-oidc');
const portal = require('../src/repos/portal');

// Shared by the portal test files: a fake Google client (no test talks to Google), logins and fixtures.

// ---------- Google: a fake client, so no test talks to Google ----------

let nextProfile = null;
const fakeGoogle = {
    lastVerifier: null,
    generateAuthUrl: ({ state, code_challenge: challenge }) => `https://accounts.google.test/o/oauth2/auth?state=${state}&code_challenge=${challenge}`,
    getToken: async ({ code, codeVerifier }) => {
        if (code !== 'codigo-valido') throw new Error('invalid_grant');
        fakeGoogle.lastVerifier = codeVerifier;
        return { tokens: { id_token: 'id-token-simulado' } };
    },
    verifyIdToken: async () => ({ getPayload: () => nextProfile })
};
googleOidc.setClientForTests(fakeGoogle);

const cookieOf = (res, name) => {
    const found = (res.headers['set-cookie'] || []).find(c => c.startsWith(`${name}=`));
    return found ? found.split(';')[0] : null;
};

// Starts the login, then Google "returns" with the code. Returns the callback response and the portal cookie.
async function googleLogin(profile, { state: forcedState } = {}) {
    nextProfile = profile;
    const start = await request(app).get('/portal-api/auth/google');
    const oauthCookie = cookieOf(start, 'nutri_oauth');
    const state = forcedState ?? new URL(start.headers.location).searchParams.get('state');
    const callback = await request(app).get('/portal-api/auth/google/callback')
        .query({ code: 'codigo-valido', state }).set('Cookie', oauthCookie);
    return { callback, portalCookie: cookieOf(callback, 'nutri_pid') };
}

const enabledLogin = async (patientId, email, sub = `sub-${email}`) => {
    const res = await api().put(`/api/patients/${patientId}/portal`).send({ googleEmail: email });
    assert.equal(res.status, 200);
    // Gmail vouches for its own mailboxes; any other address needs its Workspace domain (hd)
    const hd = email.endsWith('@gmail.com') ? undefined : email.split('@')[1];
    const login = await googleLogin({ sub, email, email_verified: true, hd });
    assert.ok(login.portalCookie, 'el paciente habilitado tiene que poder entrar');
    return login.portalCookie;
};

const portalGet = (path, cookie) => request(app).get(path).set('Cookie', cookie || '');
const portalPut = (path, cookie, body) => request(app).put(path).set('Cookie', cookie || '').send(body);

// Day keys and dates as the portal computes them (local time of the server)
const TODAY = portal.todayIso();
const todayKey = portal.dayKeyOf(TODAY);
const shift = (n) => portal.addDays(TODAY, n);

const squat = { id: 'ej-sentadilla', kind: 'exercise', refId: '111', name: 'Sentadilla', activityId: 'pesas_general', sets: 4, reps: 12, weightKg: 40, restSec: 60, notes: 'NOTA-INTERNA-EJERCICIO' };
const walk = { id: 'ej-caminar', kind: 'activity', refId: 'caminar_rapido', name: 'Caminar rápido', activityId: 'caminar_rapido', minutes: 30, intensity: 'moderate' };

// A patient with one lunch and today's exercises, plus a consultorio's admin session
async function patientWithWeek(overrides = {}, session = admin) {
    seedNutrients();
    const ingredient = await createIngredient({ name: `Arroz ${Math.random()}` }, session);
    const recipe = await createRecipe(ingredient.id, { name: 'Arroz con verduras' }, session);
    const patient = await createPatient({ firstName: 'Ana', notes: 'NOTA-SECRETA-DE-CONSULTA', ...overrides }, session);
    const planner = (await api(session).post('/api/planner').send({ patientId: patient.id })).body.data;
    const put = await api(session).put(`/api/planner/${planner.id}`).send({
        meals: [{ day: todayKey, mealType: 'lunch', recipeId: recipe.id }],
        activityPlan: { [todayKey]: [squat, walk] }
    });
    assert.equal(put.status, 200);
    return { patient, recipe };
}

module.exports = {
    fakeGoogle, cookieOf, googleLogin, enabledLogin, portalGet, portalPut, patientWithWeek,
    TODAY, todayKey, shift, squat, walk, assert, api, app, admin, sessionFor, createPatient, createRecipe, createIngredient, seedNutrients
};
