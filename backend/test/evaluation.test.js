const { test } = require('node:test');
const assert = require('node:assert/strict');
const { evaluateNutrition } = require('../src/lib/evaluation');
const { suggestedEnergy, mifflinResting } = require('../src/lib/energy');
// Ficticio:80kg,180cm,40años,20%grasa => MLG64kg. Referencias calculadas a mano.
const input = (extra = {}) => ({ evaluationDate: '2026-11-06', weightKg: 80, heightCm: 180, ageYears: 40, sex: 'male',
    bodyFat: { percent: 20, method: 'bioimpedance', measuredOn: '2026-11-06' }, waistCm: 90, hipCm: 100,
    activityFactor: 1.55, goal: { kind: 'maintain' }, reference: { bmi: 22, adjust25: true }, ...extra });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);

test('antropometría: unidades, MLG derivada, referencia elegida y ajuste25%', () => {
    const r = evaluateNutrition(input()).anthropometry;
    near(r.bmi.value, 24.691358024691358); near(r.waistHipRatio.value, 0.9);
    near(r.fatFreeMass.value, 64); assert.equal(r.fatFreeMass.derived, true);
    assert.equal(r.fatFreeMass.inputsUsed.bodyFat.method, 'bioimpedance');
    near(r.referenceWeight.value, 71.28); near(r.adjustedWeight.value, 73.46);
});

test('reposo y total: resultados manuales sin redondear antes de multiplicar', () => {
    const r = evaluateNutrition(input()).energy;
    // HB:66.473+1100.128+900.594-270.2=1796.995; MSJ:800+1125-200+5=1730.
    for (const [id, v] of Object.entries({ harris_benedict_original:1796.995, mifflin_st_jeor:1730,
        cunningham_1980:1908, tinsley_weight:1994, tinsley_ffm:1941.6 })) {
        assert.equal(r[id].status, 'ok'); near(r[id].restingKcal, v);
        near(r[id].totalKcal, v * 1.55); near(r[id].targetKcal, v * 1.55);
    }
    const female = evaluateNutrition(input({ sex:'female' })).energy;
    // HB:655.0955+765.072+332.928-187.024=1566.0715.
    near(female.harris_benedict_original.restingKcal,1566.0715); near(female.mifflin_st_jeor.restingKcal,1564);
});

test('kcal/kg es total directo; objetivo se aplica a TODAS las ecuaciones', () => {
    const r = evaluateNutrition(input({ goal:{kind:'lose',mode:'percent',value:20} })).energy;
    near(r.mifflin_st_jeor.totalKcal,2681.5); near(r.mifflin_st_jeor.targetKcal,2145.2);
    for (const [id,v] of [['kcal_kg_25',2000],['kcal_kg_30',2400],['kcal_kg_35',2800]]) {
        assert.equal(r[id].restingKcal,null); assert.equal(r[id].activityApplied,false);
        near(r[id].totalKcal,v); near(r[id].targetKcal,v*0.8);
    }
    const gain = evaluateNutrition(input({goal:{kind:'gain',mode:'kcal',value:300}})).energy;
    near(gain.mifflin_st_jeor.targetKcal,2981.5); near(gain.kcal_kg_30.targetKcal,2700);
});

test('faltantes no se convierten en cero ni bloquean ecuaciones independientes', () => {
    const r = evaluateNutrition(input({weightKg:undefined,bodyFat:undefined,ageYears:undefined,sex:'other',hipCm:undefined}));
    assert.equal(r.anthropometry.waistHipRatio.status,'missing_data');
    for (const e of Object.values(r.energy)) {
        assert.equal(e.status,'missing_data'); assert.equal(e.restingKcal,null); assert.equal(e.totalKcal,null); assert.ok(e.missing.length);
    }
    const noFat = evaluateNutrition(input({bodyFat:undefined}));
    assert.equal(noFat.energy.cunningham_1980.status,'missing_data'); assert.equal(noFat.energy.mifflin_st_jeor.status,'ok');
});

test('edad civil en la fecha evaluada y cuatro referencias sin cambiar peso de ecuaciones', () => {
    const r = evaluateNutrition(input({ageYears:undefined,dateOfBirth:'1986-11-07'}));
    assert.equal(r.ageYears,39); near(r.energy.mifflin_st_jeor.restingKcal,1735);
    for (const [bmi,v] of [[21,68.04],[21.5,69.66],[22,71.28],[23,74.52]]) {
        const a = evaluateNutrition(input({reference:{bmi,adjust25:false}}));
        near(a.anthropometry.referenceWeight.value,v); assert.equal(a.anthropometry.adjustedWeight.status,'not_requested');
        near(a.energy.mifflin_st_jeor.restingKcal,1730);
    }
});

test('meta muy baja avisa sin bloquear', () => {
    const e = evaluateNutrition(input({goal:{kind:'lose',mode:'percent',value:99}})).energy.mifflin_st_jeor;
    assert.equal(e.status,'ok'); assert.equal(e.lowTarget,true); assert.match(e.warnings.join(' '),/Meta muy baja/);
    const ok = evaluateNutrition(input({goal:{kind:'lose',mode:'percent',value:20}})).energy.mifflin_st_jeor;
    assert.equal(ok.lowTarget,undefined);
});

test('energía inválida explícita; no hay piso1200 ni redondeo oculto', () => {
    const bad = evaluateNutrition(input({goal:{kind:'lose',mode:'kcal',value:9999}})).energy;
    assert.equal(bad.mifflin_st_jeor.status,'invalid_result'); assert.equal(bad.mifflin_st_jeor.targetKcal,null); assert.equal(bad.mifflin_st_jeor.goalConflict,true); assert.match(bad.mifflin_st_jeor.warnings.join(' '),/cantidad que se resta/);
    const meta = evaluateNutrition(input({goal:{kind:'lose',mode:'kcal',value:2100}})).energy.kcal_kg_25;
    assert.equal(meta.status,'invalid_result'); assert.equal(meta.goalConflict,true); assert.match(meta.warnings.join(' '),/bajar 2100 kcal/);
    const low = evaluateNutrition(input({weightKg:40,heightCm:150,ageYears:80,sex:'female',activityFactor:1.2})).energy;
    near(low.mifflin_st_jeor.restingKcal,776.5); near(low.mifflin_st_jeor.targetKcal,931.8); assert.ok(low.mifflin_st_jeor.warnings.length);
});

test('Mifflin compartido conserva contrato previo y resultados tienen procedencia sin mutar entrada', () => {
    near(mifflinResting({weight:80,height:180,age:40,sex:'male'}),1730);
    assert.equal(suggestedEnergy({weight:80,height:180,age:40,sex:'male',activityLevel:'moderate',goal:'maintenance'}).kcal,2680);
    const data=input(), before=structuredClone(data), r=evaluateNutrition(data);
    assert.deepEqual(data,before);
    for (const e of [...Object.values(r.anthropometry),...Object.values(r.energy)]) assert.ok(e.name && e.version && e.source.url && e.inputsUsed && e.status);
});

test('todas las variantes de objetivo usan el total sin objetivo de cada ecuación', () => {
    const base=evaluateNutrition(input()).energy;
    for (const [goal,factor,delta] of [[{kind:'gain',mode:'percent',value:10},1.1,0],
        [{kind:'lose',mode:'kcal',value:100},1,-100]]) {
        const r=evaluateNutrition(input({goal})).energy;
        for (const id of Object.keys(r)) {
            near(r[id].totalKcal,base[id].totalKcal);
            near(r[id].targetKcal,base[id].totalKcal*factor+delta);
        }
    }
});

test('los cinco factores son visibles y no afectan el total directo kcal/kg', () => {
    for (const factor of [1.2,1.375,1.55,1.725,1.9]) {
        const r=evaluateNutrition(input({activityFactor:factor})).energy;
        near(r.mifflin_st_jeor.totalKcal,1730*factor); near(r.kcal_kg_30.totalKcal,2400);
    }
});

test('selección explícita no inventa dato, y medición anterior conserva fecha/método', () => {
    const r=evaluateNutrition(input({selectedEquation:'tinsley_ffm',bodyFat:undefined}));
    assert.equal(r.selected.id,'tinsley_ffm'); assert.equal(r.selected.status,'missing_data');
    const m=evaluateNutrition(input({bodyFat:{percent:20,method:'skinfolds',measuredOn:'2026-10-01'}}));
    assert.equal(m.energy.tinsley_ffm.inputsUsed.bodyFat.measuredOn,'2026-10-01');
    assert.equal(m.energy.tinsley_ffm.inputsUsed.bodyFat.method,'skinfolds');
});
