/** civil-date.js - Fechas de calendario y edad, compartidas por navegador y servidor. Sin interpretar un nacimiento como instante UTC. */
(function(root) {
    const pad = (n) => String(n).padStart(2, '0');

    // El navegador usa su calendario local; el servidor puede indicar la zona del consultorio.
    function today(now = new Date(), timeZone) {
        if (Number.isNaN(now.getTime())) return null;
        if (timeZone) {
            const parts = new Intl.DateTimeFormat('en', {
                timeZone, year: 'numeric', month: '2-digit', day: '2-digit'
            }).formatToParts(now);
            const fields = Object.fromEntries(parts.map(p => [p.type, p.value]));
            return `${fields.year}-${fields.month}-${fields.day}`;
        }
        return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    }

    // Acepta la fecha ISO o su parte de fecha si el dato legado incluye hora.
    function datePart(value) {
        if (typeof value !== 'string') return null;
        const part = value.slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(part) || (value.length > 10 && value[10] !== 'T')) return null;
        const [year, month, day] = part.split('-').map(Number);
        const probe = new Date(0);
        probe.setUTCFullYear(year, month - 1, day);
        if (year < 1 || probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
        return part;
    }

    // Edad cumplida en una fecha civil explícita. El 29/2 cumple el 1/3 en años no bisiestos.
    function ageOn(dateOfBirth, on = today()) {
        const birth = datePart(dateOfBirth), current = datePart(on);
        if (!birth || !current || birth > current) return null;
        return Number(current.slice(0, 4)) - Number(birth.slice(0, 4)) - (current.slice(5) < birth.slice(5) ? 1 : 0);
    }

    const api = { today, ageOn };
    root.CivilDate = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
