// The weight the calculations use (energy, protein per kg, exercise): the newest measurement of the
// consultorio. What the patient writes from the portal is shown in the charts, but it does not feed the numbers.
// Mirrored in frontend/public/js/state/patients.js (calcWeightOf): change both together.
const calcWeightOf = (metrics) => metrics.find(m => m.weight != null && m.source !== 'portal')?.weight ?? null;

module.exports = { calcWeightOf };
