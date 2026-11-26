/**
 * state/planner-activity.js - Physical activity of the week being edited, and the grid's mode (meals or activity).
 * Each change goes through the planner's week (state/planner.js): a template's week is saved there and the change emitted.
 * Loaded right after state/planner.js.
 */

Object.assign(State, (function() {
    const S = State;
    const P = S._planner;
    let mode = 'meals';   // the grid shows 'meals' or 'activity'
    const { changeActivity, emptyActivity } = P;

    const newActivityId = () => `act-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const addActivity = (day, item) => (S.DAYS.includes(day)
        ? changeActivity(a => { a[day].push({ ...item, id: newActivityId() }); }) : false);
    const updateActivity = (day, id, changes) => changeActivity(a => {
        a[day] = a[day].map(i => (i.id === id ? { ...i, ...changes, id } : i));
    });
    const removeActivity = (day, id) => changeActivity(a => { a[day] = a[day].filter(i => i.id !== id); });
    // Another day or position: drag & drop inside the grid
    const moveActivity = (fromDay, id, toDay, beforeId = null) => changeActivity(a => {
        const item = a[fromDay].find(i => i.id === id);
        if (!item) return;
        a[fromDay] = a[fromDay].filter(i => i.id !== id);
        const index = beforeId ? a[toDay].findIndex(i => i.id === beforeId) : -1;
        if (index === -1) a[toDay].push(item); else a[toDay].splice(index, 0, item);
    });
    const clearActivityPlan = () => changeActivity(a => { Object.assign(a, emptyActivity()); });
    // A routine replaces the week's activity (new item ids: days never share one)
    const replaceActivityPlan = (plan) => changeActivity(a => {
        Object.assign(a, emptyActivity());
        for (const [day, items] of Object.entries(plan || {})) {
            if (S.DAYS.includes(day)) a[day] = items.map(i => ({ ...i, id: newActivityId() }));
        }
    });
    // Items of one routine session added at the end of a day
    const appendDayActivities = (day, items) => (S.DAYS.includes(day)
        ? changeActivity(a => { a[day].push(...items.map(i => ({ ...i, id: newActivityId() }))); }) : false);
    // Routines stack: one more routine goes after what each day already has
    const appendActivityPlan = (plan) => changeActivity(a => {
        for (const [day, items] of Object.entries(plan || {})) {
            if (S.DAYS.includes(day)) a[day].push(...items.map(i => ({ ...i, id: newActivityId() })));
        }
    });

    const getMode = () => mode;
    function setMode(next) {
        mode = next === 'activity' ? 'activity' : 'meals';
        S.emit('plannerMode:changed', mode);
    }

    return { addActivity, updateActivity, removeActivity, moveActivity, clearActivityPlan, replaceActivityPlan, appendActivityPlan, appendDayActivities, getMode, setMode };
})());
