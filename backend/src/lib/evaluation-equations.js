// Versiones explícitas: no confundir reposo estimado con energía total ni con una prescripción.
const { mifflinResting } = require('./energy');
const source = (citation, url) => ({ citation, url });
const hb = source('Harris y Benedict, 1918/1919, ecuaciones originales', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC1091498/');
hb.coefficientsVerifiedAt = 'https://pmc.ncbi.nlm.nih.gov/articles/PMC4536756/';
const tinsley = source('Tinsley et al., 2019;44:397–406; DOI 10.1139/apnm-2018-0412', 'https://pubmed.ncbi.nlm.nih.gov/30240568/');
const rule = source('Convención profesional 25/30/35 kcal/kg; ESPEN2022 orienta30 en mayores, ajustable',
    'https://2022.espen.org/files/ESPEN-Guidelines/ESPEN_practical_guideline_Clinical_nutrition_and_hydration_in_geriatrics.pdf');
const dimensions = ['weightKg', 'heightCm', 'ageYears', 'sex'];
const EQUATIONS = {
    harris_benedict_original: {
        name: 'Harris-Benedict original', version: '1919-original-full-coefficients-v1', source: hb,
        requires: dimensions, basis: 'resting', formula: 'M:66.473+13.7516P+5.0033H-6.755A; F:655.0955+9.5634P+1.8496H-4.6756A',
        warnings: ['Ecuación histórica de adultos; no es la revisión de Roza-Shizgal 1984.'],
        calculate: p => p.sex === 'male' ? 66.473 + 13.7516*p.weightKg + 5.0033*p.heightCm - 6.755*p.ageYears
            : 655.0955 + 9.5634*p.weightKg + 1.8496*p.heightCm - 4.6756*p.ageYears
    },
    mifflin_st_jeor: {
        name: 'Mifflin-St Jeor simplificada', version: '1990-simplified-v1',
        source: source('Mifflin et al.,1990;51:241–247; DOI 10.1093/ajcn/51.2.241', 'https://pubmed.ncbi.nlm.nih.gov/2305711/'),
        requires: dimensions, basis: 'resting', formula: '10P+6.25H-5A+(M:5,F:-161)',
        warnings: ['Publicada en adultos sanos de 19–78 años; verificar aplicabilidad individual.'],
        calculate: p => mifflinResting({ sex:p.sex, age:p.ageYears, weight:p.weightKg, height:p.heightCm })
    },
    cunningham_1980: {
        name: 'Cunningham 1980', version: '1980-lbm-500-22-v1',
        source: source('Cunningham,1980;33:2372–2374; DOI 10.1093/ajcn/33.11.2372', 'https://pubmed.ncbi.nlm.nih.gov/7435418/'),
        requires: ['fatFreeMassKg'], basis: 'resting', formula: '500+22MLG',
        warnings: ['El original usa LBM estimada; acá se aproxima con MLG derivada de grasa%, no medida independiente.'],
        calculate: p => 500 + 22*p.fatFreeMassKg
    },
    tinsley_weight: {
        name: 'Tinsley por peso', version: '2019-weight-24.8-10-v1', source: tinsley,
        requires: ['weightKg'], basis: 'resting', formula: '24.8P+10',
        warnings: ['Desarrollada en 27 atletas de físico muscular; no validación universal.'],
        calculate: p => 24.8*p.weightKg + 10
    },
    tinsley_ffm: {
        name: 'Tinsley por MLG', version: '2019-ffm-25.9-284-v1', source: tinsley,
        requires: ['fatFreeMassKg'], basis: 'resting', formula: '25.9MLG+284',
        warnings: ['Estudio con MLG por DXA; acá derivada de grasa% y dependiente del método de medición.'],
        calculate: p => 25.9*p.fatFreeMassKg + 284
    },
    ...Object.fromEntries([25,30,35].map(k => [`kcal_kg_${k}`, {
        name: `Regla práctica ${k}kcal/kg`, version: `professional-total-${k}-v1`, source: rule,
        requires: ['weightKg'], basis: 'total_rule', formula: `${k}P`,
        warnings: ['Total orientativo elegido por la profesional; no mide reposo ni se multiplica otra vez por actividad.',
            'ESPEN respalda 30 como guía geriátrica ajustable, no toda la tabla como regla universal.'],
        calculate: p => k*p.weightKg
    }]))
};
const EQUATION_IDS = Object.keys(EQUATIONS);
module.exports = { EQUATIONS, EQUATION_IDS };
