// La misma edad civil que usa la pantalla, con hoy en la zona del consultorio (no en la del servidor).
const { ageOn, today } = require('../../../frontend/public/js/civil-date');
const { APP_TZ } = require('../config');

function ageOf(dateOfBirth, now = new Date()) {
    return ageOn(dateOfBirth, today(now, APP_TZ));
}

module.exports = { ageOf };
