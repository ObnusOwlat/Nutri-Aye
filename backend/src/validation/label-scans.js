// Label photos: the upload, the density chosen for a liquid, and the ingredient a scan became
const { z, requiredText } = require('./index');

const labelScanCreate = z.object({
    photo: z.string().min(100).max(8000000),       // base64 of the reduced photo, without the data: prefix
    mediaType: z.enum(['image/jpeg', 'image/png', 'image/webp'])
});

const labelScanDraft = z.object({
    densityGPerMl: z.coerce.number().positive().max(3).nullish()
});

const labelScanApply = z.object({
    ingredientId: requiredText(64)
});

module.exports = { labelScanCreate, labelScanDraft, labelScanApply };
