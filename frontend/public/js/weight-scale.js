// Vertical scale of a weight line, shared by the printed progress and the patient portal.
// At least 2 kg of range, and 15 % of margin so the points do not sit on the axis lines.
// Pure: takes numbers, returns the scale and the real minimum and maximum.
(function(root) {
    function weightScale(values) {
        const nums = values.filter(v => v != null && v !== '').map(Number).filter(Number.isFinite);
        if (!nums.length) return null;
        const min = Math.min(...nums), max = Math.max(...nums);
        let lo = min, hi = max;
        if (hi - lo < 2) { lo -= 1; hi += 1; }
        const margin = (hi - lo) * 0.15;
        return { lo: lo - margin, hi: hi + margin, min, max };
    }

    const api = { weightScale };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.WeightScale = api;
})(typeof window !== 'undefined' ? window : null);
