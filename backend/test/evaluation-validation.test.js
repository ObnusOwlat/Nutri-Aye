const { test } = require('node:test');
const assert = require('node:assert/strict');
const { evaluationInput } = require('../src/validation/evaluation');
const { evaluateNutrition } = require('../src/lib/evaluation');
const base={evaluationDate:'2026-11-06',activityFactor:1.2,goal:{kind:'maintain'},reference:{bmi:22,adjust25:false}};
const rejects = extra => assert.equal(evaluationInput.safeParse({...base,...extra}).success,false,JSON.stringify(extra));
test('números estrictos, unidades y límites técnicos', () => {
    for (const weightKg of [0,-1,501,'80',true,NaN,Infinity]) rejects({weightKg});
    for (const heightCm of [0,1.8,251,'180']) rejects({heightCm});
    for (const ageYears of [0,17,121,40.5,'40']) rejects({ageYears});
    for (const activityFactor of [0,1.3,'1.55',2]) rejects({activityFactor});
    rejects({waistCm:0}); rejects({hipCm:0}); rejects({wristCm:17});
    assert.equal(evaluationInput.safeParse({...base,weightKg:80,heightCm:180,ageYears:18}).success,true);
});
test('fechas reales y adultas; edad o nacimiento sin ambigüedad', () => {
    for (const evaluationDate of ['2026-02-30','06/11/2026']) rejects({evaluationDate});
    for (const dateOfBirth of ['2027-01-01','2010-01-01','1800-01-01','1986-02-30']) rejects({dateOfBirth});
    rejects({dateOfBirth:'1986-11-06',ageYears:40});
});
test('grasa imposible, método o fecha ausentes y fecha posterior no se aceptan', () => {
    for (const percent of [-1,0,100,101,NaN]) rejects({bodyFat:{percent,method:'skinfolds',measuredOn:base.evaluationDate}});
    rejects({bodyFat:{percent:20}}); rejects({bodyFat:{percent:20,method:'other',measuredOn:base.evaluationDate}});
    rejects({bodyFat:{percent:20,method:'bioimpedance',measuredOn:'2026-11-07'}});
    assert.equal(evaluationInput.safeParse({...base,bodyFat:{percent:20,method:'other',methodDetail:'Método ficticio',measuredOn:base.evaluationDate}}).success,true);
});
test('objetivo/referencia explícitos; campos incompatibles rechazados y módulo puro valida', () => {
    rejects({goal:{kind:'lose'}}); rejects({goal:{kind:'lose',mode:'percent',value:100}});
    rejects({goal:{kind:'gain',mode:'kcal',value:-100}}); rejects({goal:{kind:'maintain',mode:'percent',value:10}});
    rejects({reference:{bmi:25,adjust25:false}}); rejects({activityFactor:undefined}); rejects({reference:undefined});
    rejects({selectedEquation:'curreri'}); assert.throws(()=>evaluateNutrition({...base,heightCm:1.8}));
});

test('el esquema se conecta al validate existente sin montar rutas ni base', () => {
    const { validate }=require('../src/validation');
    let problem;
    validate(evaluationInput)({body:{...base,weightKg:'80'}},{},err=>{problem=err;});
    assert.equal(problem.status,400);
    let passed=false;
    const req={body:{...base,weightKg:80}};
    validate(evaluationInput)(req,{},err=>{assert.equal(err,undefined);passed=true;});
    assert.equal(passed,true); assert.equal(req.body.weightKg,80);
});

test('el módulo de cálculos no carga conexiones ni repositorios', () => {
    const { execFileSync }=require('node:child_process');
    const output=execFileSync(process.execPath,['-e',`require('./src/lib/evaluation');
        const bad=Object.keys(require.cache).filter(p=>p.includes('/db/connection')||p.includes('/repos/'));
        if(bad.length)throw new Error('Dependencia de persistencia');console.log('pure');`],{cwd:require('node:path').join(__dirname,'..'),encoding:'utf8'});
    assert.equal(output.trim(),'pure');
});
